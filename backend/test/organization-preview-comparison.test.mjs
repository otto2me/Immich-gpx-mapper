import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { collectOrganizationPreviewComparison, resolveOrganizationPreviewComparison } from "../dist/organization-preview-comparison.js";
import { buildOrganizationMovePreview, collectOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { saveOrganizationMovePreview } from "../dist/organization-preview-store.js";
import { openDatabase } from "../dist/database.js";
import { registerAccessRoutes } from "../dist/access.js";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { registerAdminRoutes } from "../dist/admin.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { api, parseOrganizationPreviewComparison } from "../../frontend/src/lib/api.ts";
import { previewFixture, albumId, assetId, otherAssetId } from "./organization-preview-fixture.mjs";
import { login, registerTestAuth, testConfig } from "./support.mjs";

function fixtures(differentTarget = false, skipped = false) {
  const { inspection, folder } = previewFixture();
  const first = buildOrganizationMovePreview(inspection, folder);
  const secondInspection = structuredClone(inspection);
  secondInspection.albumId = otherAssetId;
  secondInspection.evidence.albums[0].albumId = otherAssetId;
  if (differentTarget) {
    secondInspection.selection.segments = ["different"];
    for (const path of secondInspection.result.targets.paths) path.immichPath = path.immichPath.replace("/target/", "/different/");
  }
  return [first, buildOrganizationMovePreview(secondInspection, folder, skipped ? [assetId] : [])];
}
const references = (previews) => previews.map((preview) => ({ albumId: preview.albumId, expectedRevision: preview.revision }));
const collect = (previews, maxBytes = 104, onRead = () => {}, signal) =>
  collectOrganizationPreviewComparison({}, {}, "synthetic-key", "3.3.5", previews, maxBytes, signal, async (...args) => {
    await onRead(args);
    return structuredClone(previews.find((preview) => preview.albumId === args[4]));
  });

test("comparison deduplicates canonical targets, reports different targets and does not interpret local skips as global decisions", async () => {
  const same = fixtures();
  same[1].selection.rootId = "alias";
  const budgets = [];
  const result = await collect(same, 104, (args) => { assert.equal(args[6], 104); budgets.push(args[11]); });
  assert.deepEqual(budgets, [104, 78, 52, 26]);
  assert.equal(result.assetCount, 1);
  assert.equal(result.assignmentCount, 1);
  assert.deepEqual(result.conflicts, []);
  assert.ok(!("checksPassed" in result));
  const different = fixtures(true, true);
  const conflict = await collect(different);
  assert.equal(conflict.assignmentCount, 2);
  assert.deepEqual(conflict.conflicts, [{ assetId, targets: [
    { targetId: "/external/different", albumIds: [otherAssetId] },
    { targetId: "/external/target", albumIds: [albumId] }
  ] }]);
  assert.deepEqual((await collect([...different].reverse())).conflicts, conflict.conflicts);
});

test("real preview collector keeps configured snapshot limits stable while consuming a shared read budget", async () => {
  const { inspection, folder } = previewFixture();
  const config = { organizationRoots: [], organizationSourceMappings: [], immichApiUrl: "http://synthetic" };
  const secondInspection = structuredClone(inspection);
  secondInspection.albumId = otherAssetId;
  secondInspection.evidence.albums[0].albumId = otherAssetId;
  const inspections = [inspection, secondInspection];
  const budgets = [];
  const collector = (...args) => collectOrganizationMovePreview(...args.slice(0, 8), args[8],
    async (_config, _postgres, _key, _version, id, _selection, readLimit) => {
      budgets.push(readLimit);
      return structuredClone(inspections.find((item) => item.albumId === id));
    }, async () => folder, args[11] ?? args[6]);
  const previews = [];
  for (const item of inspections) previews.push(await collector(config, {}, "key", "3.3.5", item.albumId, item.selection, 104, []));
  budgets.length = 0;
  const result = await collectOrganizationPreviewComparison(config, {}, "key", "3.3.5", previews, 104, undefined, collector);
  assert.deepEqual(budgets, [104, 78, 52, 26]);
  assert.deepEqual(result.previews.map((preview) => preview.revision), previews.map((preview) => preview.revision));
  assert.equal(result.assignmentCount, 1);
});

test("comparison rejects stale first and second passes, source disagreement, aborted reads and exact global budget overflows", async () => {
  const previews = fixtures();
  let calls = 0;
  await assert.rejects(collect(previews, 103, () => calls++), /Leselimit/);
  assert.equal(calls, 0);
  await assert.rejects(collect([previews[0], previews[0]]), /unterschiedliche/);
  for (const at of [1, 3]) {
    let count = 0;
    await assert.rejects(collectOrganizationPreviewComparison({}, {}, "key", "3.3.5", previews, 104, undefined,
      async (...args) => {
        const preview = structuredClone(previews.find((item) => item.albumId === args[4]));
        if (++count === at) preview.snapshotId = "c".repeat(64);
        return preview;
      }), /veraltet/);
  }
  const inconsistent = fixtures();
  inconsistent[1].assets[0].files[0].sha256 = "c".repeat(64);
  await assert.rejects(collect(inconsistent), /widersprüchliche Quellevidenz/);
  const aborted = new AbortController();
  calls = 0;
  await assert.rejects(collect(previews, 104, () => { calls++; aborted.abort(); }, aborted.signal), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("comparison enforces exactly 1000 total file assignments including duplicated assets", async () => {
  const previews = fixtures();
  const assets = Array.from({ length: 500 }, () => {
    const id = randomUUID();
    const asset = structuredClone(previews[0].assets[0]);
    asset.assetId = id;
    asset.files = [{ ...asset.files[0], stepId: `original:${id}`, size: 0 }];
    return asset;
  });
  for (const preview of previews) preview.assets = structuredClone(assets);
  assert.equal((await collect(previews, 1)).assetCount, 500);
  previews[1].assets.push({ ...structuredClone(assets[0]), assetId: randomUUID() });
  let reads = 0;
  await assert.rejects(collect(previews, 1, () => reads++), /1000/);
  assert.equal(reads, 0);
});

test("frontend comparison validates exact versions, counts, conflict targets and request binding", async () => {
  const previews = fixtures(true);
  const result = await collect(previews);
  const refs = references(previews);
  assert.deepEqual(parseOrganizationPreviewComparison(result, refs), result);
  for (const value of [
    null, {}, { ...result, assetCount: 2 }, { ...result, assignmentCount: 1 }, { ...result, conflicts: [] },
    { ...result, previews: [previews[0], previews[0]] },
    { ...result, conflicts: [{ ...result.conflicts[0], targets: result.conflicts[0].targets.slice(0, 1) }] }
  ]) assert.throws(() => parseOrganizationPreviewComparison(value, refs), /Ungültige/);
  assert.throws(() => parseOrganizationPreviewComparison(result, [{ ...refs[0], expectedRevision: "c".repeat(64) }, refs[1]]), /Ungültige/);
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, options) => {
      assert.deepEqual(JSON.parse(options.body), { previews: refs });
      return Response.json(result);
    };
    assert.deepEqual(await api.organizationPreviewComparison(refs), result);
  } finally { globalThis.fetch = originalFetch; }
});

test("global decisions require the exact comparison, offered target and conflict membership", async () => {
  const previews = fixtures(true);
  const comparison = await collect(previews);
  const conflict = comparison.conflicts[0];
  const decision = { assetId, action: "move", targetId: "/external/target", expectedTargets: conflict.targets };
  const resolve = (decisions, expected = comparison.comparisonId) =>
    resolveOrganizationPreviewComparison(comparison, expected, decisions);
  const result = resolve([decision]);
  assert.equal(result.moves.length, 1);
  assert.deepEqual(result.moves[0].albumIds, [albumId, otherAssetId].sort());
  assert.equal(result.fileCount, 2);
  assert.equal(result.requiredBytes, "26");
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.conflicts, []);
  assert.ok(!("checksPassed" in result));
  const skip = resolve([{ assetId, action: "skip", expectedTargets: conflict.targets }]);
  assert.deepEqual(skip.skipped, [assetId]);
  assert.equal(skip.fileCount, 0);
  assert.equal(skip.requiredBytes, "0");
  assert.deepEqual(skip.moves, []);
  assert.equal(resolve([]).conflicts.length, 1);
  assert.throws(() => resolve([decision], "c".repeat(64)), { statusCode: 409 });
  for (const decisions of [[decision, decision], [{ ...decision, targetId: "/external/unoffered" }],
    [{ ...decision, assetId: otherAssetId }], [{ ...decision, expectedTargets: conflict.targets.slice(0, 1) }]]) {
    assert.throws(() => resolve(decisions), { statusCode: 400 });
  }
  assert.equal((await collect([...previews].reverse())).comparisonId, comparison.comparisonId);
});

test("global resolution recalculates active file collisions and retains occupied or library blockers", async () => {
  const previews = fixtures();
  const second = previews[1].assets[0];
  second.assetId = otherAssetId;
  second.files[0].stepId = `original:${otherAssetId}`;
  second.files[1].sidecarId = "88888888-8888-4888-8888-888888888888";
  second.files[1].stepId = "sidecar:88888888-8888-4888-8888-888888888888";
  for (const preview of previews) for (const file of preview.assets[0].files) file.blockers = ["target_name_collision"];
  previews[0].assets[0].files[0].blockers.push("target_occupied");
  const comparison = await collect(previews);
  const resolved = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, []);
  assert.equal(resolved.fileCount, 4);
  assert.equal(resolved.requiredBytes, "52");
  assert.equal(resolved.blockers.length, 4);
  assert.ok(resolved.blockers.every((blocker) => blocker.reasons.includes("target_name_collision")));
  assert.ok(resolved.blockers[0].reasons.includes("target_occupied"));
  const different = fixtures(true);
  different[1].assets[0].files[0].blockers = ["target_library_change"];
  different[0].assets[0].files[0].blockers = ["target_name_collision"];
  const compared = await collect(different);
  const conflict = compared.conflicts[0];
  const result = resolveOrganizationPreviewComparison(compared, compared.comparisonId,
    [{ assetId, action: "move", targetId: "/external/target", expectedTargets: conflict.targets }]);
  assert.deepEqual(result.blockers, []);
  const blocked = resolveOrganizationPreviewComparison(compared, compared.comparisonId,
    [{ assetId, action: "move", targetId: "/external/different", expectedTargets: conflict.targets }]);
  assert.deepEqual(blocked.blockers[0].reasons, ["target_library_change"]);
});

test("global resolution does not split Live-Photo pairs across targets or skip only half", async () => {
  const previews = fixtures(true);
  const pairId = "88888888-8888-4888-8888-888888888888";
  for (const preview of previews) {
    const image = preview.assets[0];
    image.livePhotoVideoId = pairId;
    const video = structuredClone(image);
    video.assetId = pairId;
    video.livePhotoVideoId = null;
    video.files = [{ ...video.files[0], stepId: `original:${pairId}`,
      sourcePath: "/external/a/pair.mov", targetPath: image.files[0].targetPath.replace("photo.jpg", "pair.mov") }];
    preview.assets.push(video);
  }
  const comparison = await collect(previews, 140);
  const decisions = comparison.conflicts.map((conflict) => ({
    assetId: conflict.assetId, action: "move", targetId: "/external/target", expectedTargets: conflict.targets
  }));
  assert.equal(resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, decisions).moves.length, 2);
  assert.throws(() => resolveOrganizationPreviewComparison(comparison, comparison.comparisonId,
    [decisions[0], { ...decisions[1], targetId: "/external/different" }]), { statusCode: 400 });
  assert.throws(() => resolveOrganizationPreviewComparison(comparison, comparison.comparisonId,
    [{ ...decisions[0], action: "skip" }]), { statusCode: 400 });
  assert.deepEqual(resolveOrganizationPreviewComparison(comparison, comparison.comparisonId,
    decisions.map(({ assetId, expectedTargets }) => ({ assetId, expectedTargets, action: "skip" }))).skipped, [assetId, pairId]);
});

test("frontend binds resolved decisions and exact active counts or blockers to the request", async () => {
  const previews = fixtures(true);
  const comparison = await collect(previews);
  const decisions = [{ assetId, action: "move", targetId: "/external/target", expectedTargets: comparison.conflicts[0].targets }];
  const choices = { expectedComparisonId: comparison.comparisonId, decisions };
  const response = { ...comparison, resolution: resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, decisions) };
  assert.deepEqual(parseOrganizationPreviewComparison(response, references(previews), choices), response);
  for (const changed of [{ ...response, comparisonId: "c".repeat(64) },
    { ...response, resolution: { ...response.resolution, requiredBytes: "0" } },
    { ...response, resolution: { ...response.resolution, decisions: [] } },
    { ...response, resolution: { ...response.resolution, blockers: [{ assetId, stepId: "wrong", targetPath: "/external/target", reasons: [] }] } }]) {
    assert.throws(() => parseOrganizationPreviewComparison(changed, references(previews), choices), /Ungültige/);
  }
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, options) => {
      assert.deepEqual(JSON.parse(options.body), { previews: references(previews), ...choices });
      return Response.json(response);
    };
    assert.deepEqual(await api.organizationPreviewComparison(references(previews), choices), response);
  } finally { globalThis.fetch = originalFetch; }
});

test("admin comparison API reads only own revisions and rechecks roles, keys, operations and stored changes without persisting a plan", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-preview-comparison-"));
  const config = testConfig(root, {
    organizationRoots: [{ id: "fixture", label: "Fixture", path: "/private-host-path" }],
    organizationSourceMappings: [{ immichPrefix: "/external", rootId: "fixture", segments: [] }],
    organizationPostgres: { connection: { kind: "tcp", hostname: "fixture-db" }, port: 5432,
      database: "fixture", user: "fixture_reader", passwordFile: "/run/secrets/fixture" }
  });
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(root);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const previews = fixtures(true);
  const url = "/api/admin/album-organization/preview-comparison";
  const payload = { previews: references(previews) };
  let onRead = () => {};
  let reads = 0;
  let unsupported = false;
  const gate = { unresolved: () => false };
  globalThis.fetch = async () => Response.json({ major: 3, minor: unsupported ? 4 : 3, patch: unsupported ? 0 : 5 });
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, gate, undefined, async () => ({}),
      undefined, undefined, async (...args) => {
        reads++;
        await onRead(args);
        return structuredClone(previews.find((preview) => preview.albumId === args[4]));
      });
    await registerAdminRoutes(app, database, config, operations);
    assert.equal((await app.inject({ method: "POST", url, payload })).statusCode, 401);
    const headers = await login(app);
    await app.inject({ method: "POST", url: "/api/users", headers, payload: { username: "member", password: "MemberPassword123!" } });
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({ method: "POST", url, headers: member, payload })).statusCode, 403);
    for (const invalid of [{}, { previews: [] }, { previews: [payload.previews[0], payload.previews[0]] },
      { previews: [payload.previews[0], { albumId: otherAssetId, expectedRevision: "bad" }] }]) {
      assert.equal((await app.inject({ method: "POST", url, headers, payload: invalid })).statusCode, 400);
    }
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    assert.equal(reads, 0);
    for (const preview of previews) saveOrganizationMovePreview(database, encryptionKey, admin.id, preview, null);
    database.prepare("DELETE FROM app_settings WHERE key = 'backup_state'").run();
    const before = database.prepare("SELECT * FROM organization_previews ORDER BY album_id").all();
    const response = await app.inject({ method: "POST", url, headers, payload });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.json().conflicts.length, 1);
    assert.equal(reads, 4);
    assert.ok(!response.body.includes("/private-host-path"));
    assert.ok(!response.body.includes(config.legacyImmichApiKey));
    assert.deepEqual(database.prepare("SELECT * FROM organization_previews ORDER BY album_id").all(), before);
    assert.equal((await app.inject({ method: "GET", url: "/api/settings", headers })).json().backup.dirty, false);
    const comparison = response.json();
    const decisions = [{ assetId, action: "move", targetId: "/external/target", expectedTargets: comparison.conflicts[0].targets }];
    const decisionPayload = { ...payload, expectedComparisonId: comparison.comparisonId, decisions };
    const resolved = await app.inject({ method: "POST", url, headers, payload: decisionPayload });
    assert.equal(resolved.statusCode, 200, resolved.body);
    assert.equal(resolved.json().resolution.moves.length, 1);
    assert.equal(resolved.json().resolution.conflicts.length, 0);
    assert.deepEqual(database.prepare("SELECT * FROM organization_previews ORDER BY album_id").all(), before);
    assert.equal((await app.inject({ method: "GET", url: "/api/settings", headers })).json().backup.dirty, false);
    assert.equal((await app.inject({ method: "POST", url, headers,
      payload: { ...decisionPayload, expectedComparisonId: "c".repeat(64) } })).statusCode, 409);
    for (const invalid of [{ ...decisionPayload, expectedComparisonId: null },
      { ...payload, expectedComparisonId: comparison.comparisonId }, { ...decisionPayload, decisions: null },
      { ...decisionPayload, decisions: [decisions[0], decisions[0]] },
      { ...decisionPayload, decisions: [{ ...decisions[0], targetId: "/external/not-offered" }] },
      { ...decisionPayload, decisions: [{ ...decisions[0], expectedTargets: null }] }]) {
      assert.equal((await app.inject({ method: "POST", url, headers, payload: invalid })).statusCode, 400);
    }
    database.prepare("UPDATE users SET role = 'admin' WHERE username = 'member'").run();
    assert.equal((await app.inject({ method: "POST", url, headers: member, payload })).statusCode, 409);
    unsupported = true;
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    unsupported = false;
    onRead = () => { gate.unresolved = () => true; };
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    gate.unresolved = () => false;
    onRead = () => database.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 403);
    database.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
    const key = database.prepare("SELECT immich_api_key FROM users WHERE id = ?").get(admin.id).immich_api_key;
    onRead = () => database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    database.prepare("UPDATE users SET immich_api_key = ? WHERE id = ?").run(key, admin.id);
    let deleted = false;
    onRead = () => {
      if (!deleted) database.prepare("DELETE FROM organization_previews WHERE album_id = ?").run(albumId);
      deleted = true;
    };
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});
