import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { openDatabase } from "../dist/database.js";
import { registerAccessRoutes } from "../dist/access.js";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { registerAdminRoutes } from "../dist/admin.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { sourceExclusionPreviews } from "./organization-exclusion-fixture.mjs";
import { assetId, otherAssetId } from "./organization-preview-fixture.mjs";
import { refreshOrganizationSourceExclusions } from "../dist/organization-source-exclusion-refresh.js";
import { buildOrganizationPreviewComparison } from "../dist/organization-preview-comparison.js";
import { saveOrganizationMovePreview, saveOrganizationMovePreviewBatch, readOrganizationMovePreview } from "../dist/organization-preview-store.js";
import { api } from "../../frontend/src/lib/api.ts";
import { login, registerTestAuth, testConfig } from "./support.mjs";

const refs = previews => previews.map(preview => ({ albumId: preview.albumId, expectedRevision: preview.revision }));
const evidence = () => ({
  revision: "f".repeat(64), fingerprints: [{ size: 9 }], sidecarFingerprints: [{ size: 17 }],
  eligibility: { assets: [{ assetId, state: "eligible", reasons: [] },
    { assetId: otherAssetId, state: "blocked", reasons: ["offline_asset"] }] }
});

test("global exclusion refresh rechecks all albums under one exact budget and rejects healed/additional blockers before persistence", async () => {
  const before = sourceExclusionPreviews();
  const unchanged = structuredClone(before);
  const fresh = sourceExclusionPreviews(true);
  const comparison = buildOrganizationPreviewComparison(before);
  let calls = 0;
  const collectPreview = async (...args) => {
    calls++;
    assert.deepEqual(args[12], { revision: "f".repeat(64),
      decisions: [{ assetId: otherAssetId, action: "skip", expectedReasons: ["offline_asset"] }] });
    return structuredClone(fresh.find(preview => preview.albumId === args[4]));
  };
  const run = (budget = 156, collectEvidence = async () => evidence(), confirmed = [otherAssetId]) =>
    refreshOrganizationSourceExclusions({}, {}, "synthetic", "3.3.5", before, comparison.comparisonId,
      confirmed, budget, undefined, collectEvidence, collectPreview);
  const result = await run();
  assert.equal(calls, 6);
  assert.equal(result.sourceExclusionsRequireRefresh, undefined);
  assert.deepEqual(result.resolution.confirmedSourceExclusions, [otherAssetId]);
  assert.deepEqual(result.resolution.pendingSourceExclusions, []);
  await assert.rejects(run(155), { statusCode: 422 });
  await assert.rejects(run(156, async () => {
    const changed = evidence(); changed.eligibility.assets[1] = { assetId: otherAssetId, state: "eligible", reasons: [] }; return changed;
  }), { statusCode: 409 });
  await assert.rejects(run(156, async () => {
    const changed = evidence(); changed.eligibility.assets[1].reasons = ["trashed_asset"]; return changed;
  }), { statusCode: 409 });
  await assert.rejects(run(156, async () => {
    const changed = evidence(); changed.eligibility.assets[0] = { assetId, state: "blocked", reasons: ["trashed_asset"] }; return changed;
  }), { statusCode: 409 });
  await assert.rejects(run(156, undefined, []), { statusCode: 409 });
  assert.deepEqual(before, unchanged);
});

test("batch preview CAS rolls back every earlier album when a later expected revision fails", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-exclusion-batch-"));
  const database = await openDatabase(testConfig(root));
  const key = Buffer.alloc(32, 4);
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const old = sourceExclusionPreviews(), fresh = sourceExclusionPreviews(true, true);
    assert.notEqual(fresh[0].revision, old[0].revision);
    for (const preview of old) saveOrganizationMovePreview(database, key, "admin", preview, null);
    const expected = new Map(old.map(preview => [preview.albumId, preview.revision]));
    expected.set(old[1].albumId, "0".repeat(64));
    assert.throws(() => saveOrganizationMovePreviewBatch(database, key, "admin", fresh, expected), { statusCode: 409 });
    for (const preview of old) assert.deepEqual(readOrganizationMovePreview(database, key, "admin", preview.albumId), preview);
    expected.set(old[1].albumId, old[1].revision);
    saveOrganizationMovePreviewBatch(database, key, "admin", fresh, expected);
    for (const preview of fresh) assert.deepEqual(readOrganizationMovePreview(database, key, "admin", preview.albumId), preview);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("preview/plan API binds source selections, rejects mixed confirmation and atomically refreshes all selected previews", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-exclusion-api-"));
  const config = testConfig(root, {
    organizationRoots: [{ id: "fixture", label: "Fixture", path: "/synthetic" }],
    organizationSourceMappings: [{ immichPrefix: "/external", rootId: "fixture", segments: [] }],
    organizationPostgres: { connection: { kind: "tcp", hostname: "synthetic-db" }, port: 5432,
      database: "fixture", user: "fixture_reader", passwordFile: "/run/secrets/synthetic" }
  });
  const database = await openDatabase(config), operations = await OrganizationOperations.open(root), app = Fastify();
  const originalFetch = globalThis.fetch;
  let freshMode = false, fail = false, gateClosed = false, closeGateOnCollect = false, reads = 0;
  const mixed = sourceExclusionPreviews(), fresh = sourceExclusionPreviews(true);
  const comparison = buildOrganizationPreviewComparison(mixed);
  const sourceSelection = { revision: "f".repeat(64),
    decisions: [{ assetId: otherAssetId, action: "skip", expectedReasons: ["offline_asset"] }] };
  const comparisonUrl = "/api/admin/album-organization/preview-comparison";
  const refreshUrl = "/api/admin/album-organization/source-exclusions";
  const previewUrl = `/api/admin/album-organization/albums/${mixed[0].albumId}/preview`;
  globalThis.fetch = async () => Response.json({ major: 3, minor: 3, patch: 5 });
  try {
    const { encryptionKey, admin } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, { unresolved: () => gateClosed }, undefined,
      async () => ({ compatible: true, checked: "asset_file, asset, library" }), async () => evidence(), undefined,
      async (...args) => {
        reads++;
        if (fail || args[12] && args[12].revision !== sourceSelection.revision) {
          throw Object.assign(new Error("Quellrevision veraltet"), { statusCode: 409 });
        }
        const preview = structuredClone((freshMode ? fresh : mixed).find(item => item.albumId === args[4]));
        if (preview.sourceExclusions) assert.deepEqual(args[12], sourceSelection);
        if (args[7]?.length) {
          preview.skippedAssetIds = [...args[7]];
          preview.assets[0].skipped = true; preview.activeFileCount = 0; preview.requiredBytes = "0";
          const { createHash } = await import("node:crypto");
          preview.revision = createHash("sha256").update(JSON.stringify({ snapshotId: preview.snapshotId,
            skippedAssetIds: preview.skippedAssetIds })).digest("hex");
        }
        if (closeGateOnCollect) gateClosed = true;
        return preview;
      }, async () => evidence());
    await registerAdminRoutes(app, database, config, operations);
    for (const url of [refreshUrl, comparisonUrl]) assert.equal((await app.inject({ method: "POST", url })).statusCode, 401);
    const headers = await login(app);
    await app.inject({ method: "POST", url: "/api/users", headers, payload: { username: "member", password: "MemberPassword123!" } });
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({ method: "POST", url: refreshUrl, headers: member })).statusCode, 403);
    const initial = await app.inject({ method: "POST", url: previewUrl, headers,
      payload: { ...mixed[0].selection, expectedRevision: null, sourceSelection } });
    assert.equal(initial.statusCode, 200, initial.body);
    assert.deepEqual(initial.json().preview, mixed[0]);
    assert.deepEqual((await app.inject({ method: "GET", url: previewUrl, headers })).json().preview, mixed[0]);
    assert.equal((await app.inject({ method: "PUT", url: previewUrl, headers,
      payload: { expectedRevision: mixed[0].revision, skippedAssetIds: [], sourceSelection } })).statusCode, 400);
    const updated = await app.inject({ method: "PUT", url: previewUrl, headers,
      payload: { expectedRevision: mixed[0].revision, skippedAssetIds: [] } });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.deepEqual(updated.json().preview.sourceExclusions, mixed[0].sourceExclusions);
    assert.equal((await app.inject({ method: "POST", url: previewUrl, headers, payload: {
      ...mixed[0].selection, expectedRevision: mixed[0].revision, sourceSelection: { ...sourceSelection, revision: "e".repeat(64) }
    } })).statusCode, 409);
    saveOrganizationMovePreview(database, encryptionKey, admin.id, mixed[1], null);
    const beforeReads = reads;
    const stored = await app.inject({ method: "POST", url: comparisonUrl, headers, payload: { previews: refs(mixed) } });
    assert.equal(stored.statusCode, 200, stored.body);
    assert.equal(stored.json().sourceExclusionsRequireRefresh, true);
    assert.equal(reads, beforeReads);
    const payload = { previews: refs(mixed), expectedComparisonId: comparison.comparisonId, decisions: [],
      confirmedSourceExclusions: [otherAssetId] };
    assert.equal((await app.inject({ method: "POST", url: comparisonUrl, headers, payload })).statusCode, 409);
    assert.equal((await app.inject({ method: "POST", url: refreshUrl, headers,
      payload: { ...payload, confirmedSourceExclusions: [assetId] } })).statusCode, 409);
    freshMode = true; fail = true;
    assert.equal((await app.inject({ method: "POST", url: refreshUrl, headers, payload })).statusCode, 409);
    for (const preview of mixed) assert.deepEqual(readOrganizationMovePreview(database, encryptionKey, admin.id, preview.albumId), preview);
    fail = false; gateClosed = true;
    assert.equal((await app.inject({ method: "POST", url: refreshUrl, headers, payload })).statusCode, 409);
    gateClosed = false;
    closeGateOnCollect = true;
    assert.equal((await app.inject({ method: "POST", url: refreshUrl, headers, payload })).statusCode, 409);
    for (const preview of mixed) assert.deepEqual(readOrganizationMovePreview(database, encryptionKey, admin.id, preview.albumId), preview);
    closeGateOnCollect = false; gateClosed = false;
    const refreshed = await app.inject({ method: "POST", url: refreshUrl, headers, payload });
    assert.equal(refreshed.statusCode, 200, refreshed.body);
    assert.equal(refreshed.headers["cache-control"], "no-store");
    for (const preview of fresh) assert.deepEqual(readOrganizationMovePreview(database, encryptionKey, admin.id, preview.albumId), preview);
    assert.deepEqual(refreshed.json().resolution.confirmedSourceExclusions, [otherAssetId]);
    assert.equal((await app.inject({ method: "POST", url: refreshUrl, headers, payload })).statusCode, 409);
    const checked = refreshed.json();
    const planPayload = { previews: refs(fresh), expectedComparisonId: checked.comparisonId, decisions: [],
      confirmedSourceExclusions: [otherAssetId], expectedPlanRevision: null };
    const saved = await app.inject({ method: "POST", url: "/api/admin/album-organization/plans", headers, payload: planPayload });
    assert.equal(saved.statusCode, 200, saved.body);
    const plan = saved.json().plan;
    const loaded = await app.inject({ method: "GET", url: `/api/admin/album-organization/plans?albumIds=${encodeURIComponent(JSON.stringify(fresh.map(p => p.albumId)))}`, headers });
    assert.deepEqual(loaded.json().plan, plan);
    assert.equal((await app.inject({ method: "POST", url: "/api/admin/album-organization/plans", headers, payload: planPayload })).statusCode, 409);
    assert.equal((await app.inject({ method: "GET", url: "/api/settings", headers })).json().backup.dirty, true);
  } finally {
    globalThis.fetch = originalFetch; await app.close(); operations.close(); database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("frontend partial preview and global refresh adapters bind exact requested source reasons and album scope", async () => {
  const originalFetch = globalThis.fetch;
  const previews = sourceExclusionPreviews(true), preview = previews[0];
  const partial = { albumId: preview.albumId, revision: "f".repeat(64), ready: true, partial: true,
    counts: { eligible: 1 }, skipGroups: [[otherAssetId]],
    eligibility: [{ assetId, state: "eligible", reasons: [] }, { assetId: otherAssetId, state: "skipped", reasons: ["offline_asset"] }] };
  try {
    let requestBody;
    globalThis.fetch = async (_url, options) => { requestBody = JSON.parse(options.body); return Response.json({ preview }); };
    assert.deepEqual(await api.createOrganizationMovePreview(preview.albumId, preview.selection, null, partial), preview);
    assert.deepEqual(requestBody.sourceSelection.decisions, [{ assetId: otherAssetId, action: "skip", expectedReasons: ["offline_asset"] }]);
    const wrongReason = structuredClone(preview); wrongReason.sourceExclusions.assets[0].reasons = ["trashed_asset"];
    globalThis.fetch = async () => Response.json({ preview: wrongReason });
    await assert.rejects(api.createOrganizationMovePreview(preview.albumId, preview.selection, null, partial), /Quell-Ausschlüsse/);
    const comparison = buildOrganizationPreviewComparison(previews);
    const { resolveOrganizationPreviewComparison } = await import("../dist/organization-preview-comparison.js");
    const response = { ...comparison, resolution: resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [], [otherAssetId]) };
    globalThis.fetch = async () => Response.json(response);
    assert.deepEqual(await api.refreshOrganizationSourceExclusions(refs(sourceExclusionPreviews()), {
      expectedComparisonId: "a".repeat(64), decisions: [], confirmedSourceExclusions: [otherAssetId]
    }), response);
    await assert.rejects(api.refreshOrganizationSourceExclusions(refs(previews), {
      expectedComparisonId: comparison.comparisonId, decisions: [], confirmedSourceExclusions: []
    }), /Ungültige/);
  } finally { globalThis.fetch = originalFetch; }
});
