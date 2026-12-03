import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { collectOrganizationPreviewComparison, resolveOrganizationPreviewComparison, buildOrganizationPreviewComparison } from "../dist/organization-preview-comparison.js";
import { organizationPlanId, readOrganizationPlan, saveOrganizationPlan, deleteOrganizationPlan } from "../dist/organization-plan-store.js";
import { encryptSecret } from "../dist/crypto.js";
import { buildOrganizationMovePreview, collectOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { readOrganizationMovePreview, saveOrganizationMovePreview } from "../dist/organization-preview-store.js";
import { openDatabase } from "../dist/database.js";
import { registerAccessRoutes } from "../dist/access.js";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { registerAdminRoutes } from "../dist/admin.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { api, parseOrganizationPreviewComparison, parseOrganizationPlan } from "../../frontend/src/lib/api.ts";
import { previewFixture, albumId, assetId, otherAssetId } from "./organization-preview-fixture.mjs";
import { login, registerTestAuth, testConfig } from "./support.mjs";
import { link, mkdir, writeFile } from "node:fs/promises";
import { fingerprintOrganizationAssetSources } from "../dist/organization-source-fingerprints.js";
import { inspectOrganizationPreviewFolder } from "../dist/organization-folders.js";
import { organizationFilesystemIdentityId } from "../dist/organization-directory-identity.js";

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

function withIdentities(previews) {
  for (const preview of previews) preview.filesystem = {
    targetId: (preview.selection.segments.includes("different") ? "e" : "d").repeat(64),
    sources: preview.assets.flatMap(asset => asset.files.map((file, i) => ({
      stepId: file.stepId, fileId: String(i + 1).repeat(64), parentId: "f".repeat(64)
    }))).sort((a, b) => a.stepId.localeCompare(b.stepId))
  };
  return previews;
}

function withDevices(previews) {
  withIdentities(previews);
  for (const preview of previews) preview.filesystem.targetDeviceId = "a".repeat(64);
  return previews;
}

function capacityFixtures() {
  const previews = withDevices(fixtures(true));
  const second = previews[1].assets[0];
  second.assetId = otherAssetId;
  for (const [index, file] of second.files.entries()) {
    const source = previews[1].filesystem.sources.find(source => source.stepId === file.stepId);
    if (file.kind === "original") file.stepId = `original:${otherAssetId}`;
    else { file.sidecarId = "77777777-7777-4777-8777-777777777777"; file.stepId = `sidecar:${file.sidecarId}`; }
    file.sourcePath = file.sourcePath.replace("/a/", "/b/");
    Object.assign(source, { stepId: file.stepId, fileId: String(index + 3).repeat(64), parentId: "c".repeat(64) });
  }
  return previews;
}

function resolve(previews, decisions = []) {
  const comparison = buildOrganizationPreviewComparison(previews);
  const resolution = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, decisions);
  const parsed = parseOrganizationPreviewComparison({ ...comparison, resolution }, references(previews),
    { expectedComparisonId: comparison.comparisonId, decisions });
  assert.deepEqual(parsed.resolution, resolution);
  return { comparison, resolution };
}

function poolFixtures(groups) {
  const hash = value => createHash("sha256").update(value).digest("hex");
  return groups.map(([device, pool], index) => {
    const preview = capacityFixtures()[0];
    const id = `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    preview.albumId = id;
    preview.selection = { rootId: `root-${index}`, segments: [`target-${index}`] };
    preview.availableBytes = "1000";
    preview.assets[0].assetId = id;
    for (const file of preview.assets[0].files) {
      if (file.kind === "sidecar") file.sidecarId = `20000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      file.stepId = `${file.kind}:${file.kind === "original" ? id : file.sidecarId}`;
      file.sourcePath = `/external/source-${index}/${file.sourcePath.split("/").at(-1)}`;
      file.targetPath = `/external/target-${index}/${file.targetPath.split("/").at(-1)}`;
    }
    preview.filesystem = { targetId: hash(`target-${index}`), targetDeviceId: device.repeat(64),
      ...(pool !== undefined ? { capacityPoolId: pool.repeat(64) } : {}),
      sources: preview.assets[0].files.map(file => ({
        stepId: file.stepId, fileId: hash(file.stepId), parentId: hash(`parent-${index}`)
      })).sort((a, b) => a.stepId.localeCompare(b.stepId)) };
    return preview;
  });
}

test("configured NAS pools sum distinct device requirements with exact boundaries and minimum observations", () => {
  const previews = poolFixtures([["b", "f"], ["a", "f"]]);
  for (const free of ["51", "52", "53"]) {
    previews[1].availableBytes = free;
    const { resolution } = resolve(previews);
    assert.equal(resolution.requiredBytes, "52");
    assert.deepEqual(resolution.capacity.filesystems, [{
      filesystemId: "a".repeat(64), requiredBytes: "52", availableBytes: free, sufficient: BigInt(free) >= 52n
    }]);
    assert.equal(resolution.capacity.sufficient, BigInt(free) >= 52n);
    assert.equal(previews.every(preview => preview.capacitySufficient), true);
    assert.deepEqual(resolve([...previews].reverse()).resolution.capacity, resolution.capacity);
  }
  const independent = poolFixtures([["b", "e"], ["a", "f"]]);
  assert.equal(resolve(independent).resolution.capacity.filesystems.length, 2);
  const sameDevice = poolFixtures([["a", "e"], ["a", "f"]]);
  assert.equal(resolve(sameDevice).resolution.capacity.filesystems.length, 1);
});

test("pool and device joins are transitive, order-independent, conservative for unlabelled targets and use exact BigInts", () => {
  const previews = poolFixtures([["d", "e"], ["c", "e"], ["c", "f"], ["b", "f"], ["b", undefined]]);
  const expected = resolve(previews).resolution.capacity;
  assert.equal(expected.filesystems.length, 1);
  assert.equal(expected.filesystems[0].filesystemId, "b".repeat(64));
  assert.equal(expected.filesystems[0].requiredBytes, "130");
  for (const order of [[4, 3, 2, 1, 0], [1, 4, 0, 3, 2], [2, 0, 4, 1, 3]]) {
    assert.deepEqual(resolve(order.map(index => previews[index])).resolution.capacity, expected);
  }
  for (const preview of previews) {
    for (const file of preview.assets[0].files) file.size = Number.MAX_SAFE_INTEGER;
    preview.requiredBytes = (2n * BigInt(Number.MAX_SAFE_INTEGER)).toString();
    preview.availableBytes = (10n * BigInt(Number.MAX_SAFE_INTEGER)).toString();
  }
  const capacity = resolve(previews).resolution.capacity;
  assert.equal(capacity.filesystems[0].requiredBytes, (10n * BigInt(Number.MAX_SAFE_INTEGER)).toString());
  assert.equal(capacity.sufficient, true);
});

test("inconsistent root or directory pool bindings and forged pool capacities are refused by server and frontend", () => {
  const previews = poolFixtures([["b", "f"], ["a", "f"]]);
  previews[1].availableBytes = "51";
  const { comparison, resolution } = resolve(previews);
  const forged = structuredClone(resolution);
  forged.capacity.sufficient = true;
  assert.throws(() => parseOrganizationPreviewComparison({ ...comparison, resolution: forged }, references(previews),
    { expectedComparisonId: comparison.comparisonId, decisions: [] }), /Ungültige/);
  const split = resolve(poolFixtures([["b", "e"], ["a", "f"]])).resolution.capacity;
  assert.throws(() => parseOrganizationPreviewComparison({ ...comparison, resolution: { ...resolution, capacity: split } }, references(previews),
    { expectedComparisonId: comparison.comparisonId, decisions: [] }), /Ungültige/);
  for (const pool of ["e".repeat(64), undefined]) {
    const inconsistent = structuredClone(previews);
    inconsistent[1].selection.rootId = inconsistent[0].selection.rootId;
    if (pool) inconsistent[1].filesystem.capacityPoolId = pool; else delete inconsistent[1].filesystem.capacityPoolId;
    assert.throws(() => buildOrganizationPreviewComparison(inconsistent), { statusCode: 409 });
    assert.throws(() => parseOrganizationPreviewComparison({ ...comparison, previews: inconsistent }, references(inconsistent)));
  }
  const shared = withDevices(fixtures());
  shared[0].selection.rootId = "first";
  shared[1].selection.rootId = "second";
  shared[0].filesystem.capacityPoolId = "e".repeat(64);
  shared[1].filesystem.capacityPoolId = "f".repeat(64);
  assert.throws(() => buildOrganizationPreviewComparison(shared), { statusCode: 409 });
});

test("configured pools retain deduplication and global skip semantics and rechecks reject changed pool evidence", async () => {
  const shared = withDevices(fixtures());
  for (const preview of shared) preview.filesystem.capacityPoolId = "f".repeat(64);
  assert.equal(resolve(shared).resolution.requiredBytes, "26");
  const previews = withDevices(fixtures(true, true));
  for (const preview of previews) preview.filesystem.capacityPoolId = "f".repeat(64);
  const { comparison, resolution } = resolve(previews);
  assert.deepEqual(resolution.capacity.filesystems, []);
  const decision = { assetId, expectedTargets: comparison.conflicts[0].targets, action: "move", targetId: "/external/different" };
  assert.equal(resolve(previews, [decision]).resolution.requiredBytes, "26");
  assert.deepEqual(resolve(previews, [{ ...decision, action: "skip" }]).resolution.capacity.filesystems, []);
  const changed = structuredClone(shared);
  changed[0].snapshotId = "e".repeat(64);
  changed[0].revision = createHash("sha256").update(JSON.stringify({
    snapshotId: changed[0].snapshotId, skippedAssetIds: changed[0].skippedAssetIds
  })).digest("hex");
  changed[0].filesystem.capacityPoolId = "e".repeat(64);
  await assert.rejects(collectOrganizationPreviewComparison({}, {}, "synthetic", "3.3.5", shared, 104,
    undefined, async (...args) => structuredClone(changed.find(preview => preview.albumId === args[4]))), { statusCode: 409 });
});

test("pool evidence survives encrypted preview and plan roundtrips and rejects malformed or stripped group summaries", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-pool-plan-"));
  const database = await openDatabase(testConfig(root));
  const key = Buffer.alloc(32, 7);
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const { comparison, resolution } = resolve(poolFixtures([["b", "f"], ["a", "f"]]));
    const preview = comparison.previews[0];
    saveOrganizationMovePreview(database, key, "admin", preview, null);
    assert.deepEqual(readOrganizationMovePreview(database, key, "admin", preview.albumId), preview);
    const plan = saveOrganizationPlan(database, key, "admin", comparison, resolution, null);
    assert.deepEqual(readOrganizationPlan(database, key, "admin", plan.planId), plan);
    assert.deepEqual(parseOrganizationPlan({ plan }, comparison.previews.map(preview => preview.albumId)), plan);
    for (const capacityPoolId of [null, "", "nas", "A".repeat(64), 7]) {
      const malformed = structuredClone(preview);
      malformed.filesystem.capacityPoolId = capacityPoolId;
      assert.throws(() => saveOrganizationMovePreview(database, key, "admin", malformed, preview.revision), /Ungültige/);
      const altered = structuredClone(comparison);
      altered.previews[0] = malformed;
      assert.throws(() => parseOrganizationPreviewComparison(altered, references(altered.previews)));
    }
    const missingDevice = structuredClone(preview);
    delete missingDevice.filesystem.targetDeviceId;
    assert.throws(() => saveOrganizationMovePreview(database, key, "admin", missingDevice, preview.revision), /Ungültige/);
    const forged = structuredClone(plan);
    forged.resolution.capacity.filesystems = resolve(poolFixtures([["b", "e"], ["a", "f"]])).resolution.capacity.filesystems;
    database.prepare("UPDATE organization_plans SET payload=?").run(encryptSecret(JSON.stringify({ userId: "admin", plan: forged }), key));
    assert.throws(() => readOrganizationPlan(database, key, "admin", plan.planId), /Evidenz/);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("combined capacity sums unique original/sidecar bytes per device, takes the minimum observation and tests exact boundaries", () => {
  const previews = capacityFixtures();
  for (const free of ["51", "52", "53"]) {
    previews[0].availableBytes = "100";
    previews[1].availableBytes = free;
    const { resolution } = resolve(previews);
    assert.equal(resolution.requiredBytes, "52");
    assert.deepEqual(resolution.capacity, {
      filesystems: [{ filesystemId: "a".repeat(64), requiredBytes: "52", availableBytes: free, sufficient: BigInt(free) >= 52n }],
      sufficient: BigInt(free) >= 52n, fileBackupBytes: "52"
    });
    assert.equal(previews.every(p => p.capacitySufficient), true);
  }
  previews[1].filesystem.targetDeviceId = "b".repeat(64);
  previews[1].availableBytes = "26";
  const { resolution } = resolve(previews);
  assert.equal(resolution.capacity.filesystems.length, 2);
  assert.deepEqual(resolution.capacity.filesystems.map(g => g.requiredBytes), ["26", "26"]);
  assert.equal(resolution.capacity.sufficient, true);
  // Free bytes on another device cannot compensate for a shortage.
  previews[1].availableBytes = "25";
  previews[1].capacitySufficient = previews[1].checksPassed = false;
  assert.equal(resolve(previews).resolution.capacity.sufficient, false);
});

test("capacity requires only move copy space, not an additional media backup, and retains the legacy snapshot field", () => {
  const previews = withDevices(fixtures());
  for (const preview of previews) preview.availableBytes = "26";
  const { resolution } = resolve(previews);
  assert.equal(resolution.requiredBytes, "26");
  assert.equal(resolution.capacity.sufficient, true);
  assert.equal(resolution.capacity.fileBackupBytes, "26");
  assert.equal(resolution.capacity.filesystems[0].requiredBytes, "26");
  previews[0].availableBytes = "25";
  previews[0].capacitySufficient = previews[0].checksPassed = false;
  assert.equal(resolve(previews).resolution.capacity.sufficient, false);
});

test("capacity deduplicates common assets, follows global choices despite local skips and does not count unresolved or skipped assets", () => {
  assert.equal(resolve(withDevices(fixtures())).resolution.capacity.fileBackupBytes, "26");
  const previews = withDevices(fixtures(true, true));
  const { comparison, resolution } = resolve(previews);
  assert.equal(resolution.capacity.fileBackupBytes, "0");
  assert.deepEqual(resolution.capacity.filesystems, []);
  const conflict = comparison.conflicts[0];
  const decision = { assetId, expectedTargets: conflict.targets, action: "move", targetId: "/external/different" };
  assert.equal(resolve(previews, [decision]).resolution.capacity.fileBackupBytes, "26");
  assert.equal(resolve(previews, [{ ...decision, action: "skip" }]).resolution.capacity.fileBackupBytes, "0");
  delete previews[0].filesystem.targetDeviceId;
  assert.equal(resolve(previews, [decision]).resolution.capacity, undefined);
  const { comparison: legacy, resolution: oldResolution } = resolve(previews);
  assert.throws(() => parseOrganizationPreviewComparison({ ...legacy, resolution: { ...oldResolution, capacity: resolution.capacity } },
    references(previews), { expectedComparisonId: legacy.comparisonId, decisions: [] }), /Ungültige/);
});

test("comparison capacity uses refreshed final-pass observations without changing stored snapshots or discounting blocked files", async () => {
  const previews = capacityFixtures();
  previews[0].assets[0].files[0].blockers.push("target_occupied");
  previews[0].checksPassed = false;
  const before = structuredClone(previews);
  let calls = 0;
  const comparison = await collectOrganizationPreviewComparison({}, {}, "synthetic", "3.3.5", previews, 104,
    undefined, async (...args) => {
      const current = structuredClone(previews.find(preview => preview.albumId === args[4]));
      current.availableBytes = ++calls <= 2 ? "100" : current.albumId === albumId ? "50" : "60";
      return current;
    });
  assert.equal(calls, 4);
  assert.deepEqual(previews, before);
  assert.equal(comparison.comparisonId, buildOrganizationPreviewComparison(previews).comparisonId);
  const resolution = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, []);
  assert.equal(resolution.capacity.filesystems[0].availableBytes, "50");
  assert.equal(resolution.capacity.filesystems[0].requiredBytes, "52");
  assert.equal(resolution.capacity.sufficient, false);
  assert.equal(resolution.blockers.length, 1);
});

test("capacity uses exact large integers, rejects forged summaries/devices, and accepts reordered capacity properties", () => {
  const previews = capacityFixtures();
  for (const preview of previews) {
    for (const file of preview.assets[0].files) file.size = Number.MAX_SAFE_INTEGER;
    preview.requiredBytes = (2n * BigInt(Number.MAX_SAFE_INTEGER)).toString();
    preview.availableBytes = (4n * BigInt(Number.MAX_SAFE_INTEGER)).toString();
  }
  const { comparison, resolution } = resolve(previews);
  assert.equal(resolution.capacity.fileBackupBytes, (4n * BigInt(Number.MAX_SAFE_INTEGER)).toString());
  for (const change of [
    cap => { cap.sufficient = false; }, cap => { cap.fileBackupBytes = "1"; },
    cap => { cap.filesystems[0].requiredBytes = "1"; }, cap => { cap.filesystems[0].availableBytes = "1"; },
    cap => { cap.filesystems[0].filesystemId = "b".repeat(64); }, cap => { cap.filesystems = []; }
  ]) {
    const forged = structuredClone(resolution);
    change(forged.capacity);
    assert.throws(() => parseOrganizationPreviewComparison({ ...comparison, resolution: forged }, references(previews),
      { expectedComparisonId: comparison.comparisonId, decisions: [] }), /Ungültige/);
  }
  const reordered = structuredClone(resolution);
  reordered.capacity = { fileBackupBytes: resolution.capacity.fileBackupBytes, sufficient: resolution.capacity.sufficient,
    filesystems: resolution.capacity.filesystems.map(g => ({ sufficient: g.sufficient, availableBytes: g.availableBytes,
      requiredBytes: g.requiredBytes, filesystemId: g.filesystemId })) };
  assert.deepEqual(parseOrganizationPreviewComparison({ ...comparison, resolution: reordered }, references(previews),
    { expectedComparisonId: comparison.comparisonId, decisions: [] }).resolution, resolution);
  const shared = withDevices(fixtures());
  shared[1].filesystem.targetDeviceId = "b".repeat(64);
  assert.throws(() => buildOrganizationPreviewComparison(shared), { statusCode: 409 });
  assert.throws(() => parseOrganizationPreviewComparison({ ...comparison, previews: shared }, references(shared)));
});

test("encrypted drafts preserve capacity evidence and reject altered or missing summaries; legacy drafts stay readable", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-capacity-plan-"));
  const database = await openDatabase(testConfig(root));
  const key = Buffer.alloc(32, 7);
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const { comparison, resolution } = resolve(capacityFixtures());
    const plan = saveOrganizationPlan(database, key, "admin", comparison, resolution, null);
    assert.equal(plan.resolution.capacity.sufficient, false);
    assert.deepEqual(readOrganizationPlan(database, key, "admin", plan.planId), plan);
    assert.deepEqual(parseOrganizationPlan({ plan }, comparison.previews.map(p => p.albumId)), plan);
    for (const cap of [undefined, { ...resolution.capacity, sufficient: true }]) {
      const forged = structuredClone(plan);
      if (cap) forged.resolution.capacity = cap; else delete forged.resolution.capacity;
      database.prepare("UPDATE organization_plans SET payload=?").run(encryptSecret(JSON.stringify({ userId: "admin", plan: forged }), key));
      assert.throws(() => readOrganizationPlan(database, key, "admin", plan.planId), /Evidenz/);
    }
    const old = resolve(withIdentities(fixtures()));
    const legacy = saveOrganizationPlan(database, key, "admin", old.comparison, old.resolution, plan.revision);
    assert.deepEqual(readOrganizationPlan(database, key, "admin", legacy.planId), legacy);
    for (const invalid of [null, "", "invalid"]) {
      const preview = structuredClone(comparison.previews[0]);
      preview.filesystem.targetDeviceId = invalid;
      assert.throws(() => saveOrganizationMovePreview(database, key, "admin", preview, null), /Ungültige/);
    }
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("cross-album identities reject source, directory and source-target aliases even when skipped, without merging targets", async () => {
  const previews = withIdentities(fixtures(true));
  const result = await collect(previews);
  assert.equal(result.filesystemChecked, true);
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(parseOrganizationPreviewComparison(result, references(previews)), result);
  const legacy = await collect(fixtures());
  assert.equal(legacy.filesystemChecked, undefined);
  assert.throws(() => parseOrganizationPreviewComparison({ ...legacy, filesystemChecked: true }, references(legacy.previews)), /Ungültige/);
  const incomplete = withIdentities(fixtures(true));
  delete incomplete[1].filesystem;
  await assert.rejects(collect(incomplete), /widersprüchliche Quellevidenz/);
  for (const kind of ["targetAlias", "sourceAlias", "sidecarAlias", "sourceMismatch", "targetMismatch", "overlap"]) {
    const changed = withIdentities(fixtures(kind !== "targetMismatch", true));
    if (kind === "targetAlias") changed[1].filesystem.targetId = changed[0].filesystem.targetId;
    if (kind === "sourceMismatch") changed[1].filesystem.sources[0].fileId = "a".repeat(64);
    if (kind === "sidecarAlias") changed[1].filesystem.sources[1].fileId = changed[0].filesystem.sources[0].fileId;
    if (kind === "targetMismatch") changed[1].filesystem.targetId = "a".repeat(64);
    if (kind === "overlap") {
      changed[1].filesystem.targetId = changed[0].filesystem.sources[0].parentId;
    }
    if (kind === "sourceAlias") {
      const asset = changed[1].assets[0];
      asset.assetId = otherAssetId;
      const file = asset.files.find(file => file.kind === "original");
      const oldStep = file.stepId;
      file.stepId = `original:${otherAssetId}`;
      changed[1].filesystem.sources.find(source => source.stepId === oldStep).stepId = file.stepId;
    }
    await assert.rejects(collect(changed), { statusCode: 409 });
    assert.throws(() => parseOrganizationPreviewComparison({ ...result, previews: changed }, references(changed)));
  }
});

test("stored complete drafts retain bound filesystem observations and reject forged checked flags while legacy plans remain readable", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-plan-identities-"));
  const database = await openDatabase(testConfig(root));
  const key = Buffer.alloc(32, 7);
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const comparison = buildOrganizationPreviewComparison(withIdentities(fixtures(true)));
    const resolution = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, []);
    const plan = saveOrganizationPlan(database, key, "admin", comparison, resolution, null);
    assert.deepEqual(readOrganizationPlan(database, key, "admin", plan.planId), plan);
    assert.deepEqual(parseOrganizationPlan({ plan }, comparison.previews.map(p => p.albumId)), plan);
    const forged = structuredClone(plan);
    delete forged.comparison.filesystemChecked;
    database.prepare("UPDATE organization_plans SET payload=?").run(encryptSecret(JSON.stringify({ userId: "admin", plan: forged }), key));
    assert.throws(() => readOrganizationPlan(database, key, "admin", plan.planId), /Evidenz/);
    for (const preview of comparison.previews) {
      const invalid = structuredClone(preview);
      invalid.filesystem.sources.pop();
      assert.throws(() => saveOrganizationMovePreview(database, key, "admin", invalid, null), /Ungültige/);
    }
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("admin comparison and persistence fail closed on observed aliases without changing stored drafts or previews", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-alias-api-"));
  const config = testConfig(root, {
    organizationRoots: [{ id: "fixture", label: "Fixture", path: "/private-fixture" }],
    organizationSourceMappings: [{ immichPrefix: "/external", rootId: "fixture", segments: [] }],
    organizationPostgres: { connection: { kind: "tcp", hostname: "synthetic" }, port: 5432,
      database: "fixture", user: "reader", passwordFile: "/synthetic-secret" }
  });
  const database = await openDatabase(config);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const previews = withIdentities(fixtures(true));
  try {
    globalThis.fetch = async () => Response.json({ major: 3, minor: 3, patch: 5 });
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, { unresolved: () => false },
      undefined, async () => ({}), undefined, undefined, async (...args) => structuredClone(previews.find(p => p.albumId === args[4])));
    for (const preview of previews) saveOrganizationMovePreview(database, encryptionKey, admin.id, preview, null);
    const comparison = buildOrganizationPreviewComparison(previews);
    const plan = saveOrganizationPlan(database, encryptionKey, admin.id, comparison,
      resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, []), null);
    const headers = await login(app);
    const before = database.prepare("SELECT * FROM organization_plans").all();
    previews[1].filesystem.targetId = previews[0].filesystem.targetId;
    const payload = { previews: references(previews) };
    const storedPreviews = database.prepare("SELECT * FROM organization_previews ORDER BY album_id").all();
    const compared = await app.inject({ method: "POST", url: "/api/admin/album-organization/preview-comparison", headers, payload });
    assert.equal(compared.statusCode, 409, compared.body);
    assert.match(compared.json().message, /Zielpfade/);
    const saved = await app.inject({ method: "POST", url: "/api/admin/album-organization/plans", headers,
      payload: { ...payload, expectedComparisonId: comparison.comparisonId, decisions: [], expectedPlanRevision: plan.revision } });
    assert.equal(saved.statusCode, 409, saved.body);
    assert.deepEqual(database.prepare("SELECT * FROM organization_plans").all(), before);
    assert.deepEqual(database.prepare("SELECT * FROM organization_previews ORDER BY album_id").all(), storedPreviews);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close(); database.close(); await rm(root, { recursive: true, force: true });
  }
});

test("real Linux file descriptors expose hardlink and configured-root aliases across separate album reads", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-cross-album-alias-"));
  const roots = [{ id: "one", label: "One", path: root }, { id: "two", label: "Two", path: root }];
  try {
    await mkdir(join(root, "target"));
    await writeFile(join(root, "photo.jpg"), "synthetic");
    await link(join(root, "photo.jpg"), join(root, "alias.jpg"));
    const first = (await fingerprintOrganizationAssetSources(roots, [{ assetId,
      location: { rootId: "one", segments: [], name: "photo.jpg" } }], 9, undefined, undefined, true))[0];
    const second = (await fingerprintOrganizationAssetSources(roots, [{ assetId: otherAssetId,
      location: { rootId: "two", segments: [], name: "alias.jpg" } }], 9, undefined, undefined, true))[0];
    assert.equal(first.identity.fileId, second.identity.fileId);
    assert.equal(first.identity.parentId, second.identity.parentId);
    const a = await inspectOrganizationPreviewFolder(roots, "one", ["target"]);
    const b = await inspectOrganizationPreviewFolder(roots, "two", ["target"]);
    assert.equal(organizationFilesystemIdentityId(a.identity), organizationFilesystemIdentityId(b.identity));
    const previews = withIdentities(fixtures(true));
    previews[0].filesystem.targetId = organizationFilesystemIdentityId(a.identity);
    previews[1].filesystem.targetId = organizationFilesystemIdentityId(b.identity);
    assert.throws(() => buildOrganizationPreviewComparison(previews), /Zielpfade/);
    previews[1].filesystem.targetId = "e".repeat(64);
    for (let i = 0; i < previews.length; i++) {
      const preview = previews[i];
      const asset = preview.assets[0];
      asset.assetId = i ? otherAssetId : assetId;
      asset.files = [{ ...asset.files[0], stepId: `original:${asset.assetId}`, sourcePath: i ? "/external/alias.jpg" : "/external/photo.jpg" }];
      preview.filesystem.sources = [{ stepId: asset.files[0].stepId, ...(i ? second.identity : first.identity) }];
    }
    assert.throws(() => buildOrganizationPreviewComparison(previews), /Dateisystemquelle/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("encrypted complete plans bind accounts, evidence and unique versions; reject stale writes, corrupt payloads and forged resolutions", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-plan-store-"));
  let database = await openDatabase(testConfig(root));
  const key = Buffer.alloc(32, 7);
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    database.prepare("INSERT INTO users VALUES('other','other','unused','admin',NULL,'now')").run();
    const comparison = buildOrganizationPreviewComparison(fixtures(true));
    const decisions = [{ assetId, action: "move", targetId: "/external/target", expectedTargets: comparison.conflicts[0].targets }];
    const resolution = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, decisions);
    const plan = saveOrganizationPlan(database, key, "admin", comparison, resolution, null);
    database.close();
    database = await openDatabase(testConfig(root));
    assert.deepEqual(readOrganizationPlan(database, key, "admin", plan.planId), plan);
    assert.equal(readOrganizationPlan(database, key, "other", plan.planId), null);
    assert.equal(organizationPlanId(comparison.previews.map(p => p.albumId).reverse()), plan.planId);
    assert.throws(() => organizationPlanId([albumId, albumId]), { statusCode: 400 });
    const row = database.prepare("SELECT * FROM organization_plans").get();
    assert.ok(!row.payload.includes("/external/"));
    assert.ok(!row.payload.includes(assetId));
    assert.equal(plan.executionAllowed, false);
    assert.equal(plan.state, "draft");
    assert.throws(() => saveOrganizationPlan(database, key, "admin", comparison, resolution, null), { statusCode: 409 });
    const next = saveOrganizationPlan(database, key, "admin", comparison, resolution, plan.revision);
    assert.notEqual(next.revision, plan.revision);
    assert.notEqual(next.versionId, plan.versionId);
    assert.throws(() => deleteOrganizationPlan(database, "admin", plan.planId, plan.revision), { statusCode: 409 });
    assert.throws(() => saveOrganizationPlan(database, key, "admin", comparison, { ...resolution, fileCount: 0 }, next.revision), /Evidenz/);
    const original = database.prepare("SELECT payload FROM organization_plans").get().payload;
    for (const changed of [{ ...next, executionAllowed: true }, { ...next, resolution: { ...resolution, blockers: [] }, revision: "a".repeat(64) }]) {
      database.prepare("UPDATE organization_plans SET payload = ?").run(encryptSecret(JSON.stringify({ userId: "admin", plan: changed }), key));
      assert.throws(() => readOrganizationPlan(database, key, "admin", plan.planId), /ungültig|Evidenz/);
    }
    database.prepare("UPDATE organization_plans SET payload = ?").run(encryptSecret(JSON.stringify({ userId: "other", plan: next }), key));
    assert.throws(() => readOrganizationPlan(database, key, "admin", plan.planId), /anderen Konto/);
    database.prepare("UPDATE organization_plans SET payload = 'corrupt'").run();
    assert.throws(() => readOrganizationPlan(database, key, "admin", plan.planId), /sicher gelesen/);
    database.prepare("UPDATE organization_plans SET payload = ?").run(original);
    assert.throws(() => readOrganizationPlan(database, Buffer.alloc(32, 8), "admin", plan.planId), /sicher gelesen/);
    deleteOrganizationPlan(database, "admin", plan.planId, next.revision);
    assert.equal(readOrganizationPlan(database, key, "admin", plan.planId), null);
    const skipped = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [{ ...decisions[0], action: "skip" }]);
    const empty = saveOrganizationPlan(database, key, "admin", comparison, skipped, null);
    assert.equal(empty.resolution.fileCount, 0);
    assert.equal(empty.executionAllowed, false);
    const unresolved = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, []);
    assert.equal(saveOrganizationPlan(database, key, "admin", comparison, unresolved, empty.revision).resolution.conflicts.length, 1);
    database.prepare("DELETE FROM users WHERE id = 'admin'").run();
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM organization_plans").get().count, 0);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("complete plan storage enforces exactly 100 groups per account and rolls failed writes back", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-plan-limit-"));
  const database = await openDatabase(testConfig(root));
  const key = Buffer.alloc(32, 7);
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    for (let i = 0; i < 100; i++) {
      const previews = fixtures();
      previews[1].albumId = randomUUID();
      const comparison = buildOrganizationPreviewComparison(previews);
      saveOrganizationPlan(database, key, "admin", comparison, resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, []), null);
    }
    const comparison = buildOrganizationPreviewComparison(fixtures());
    assert.throws(() => saveOrganizationPlan(database, key, "admin", comparison,
      resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, []), null), { statusCode: 422 });
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM organization_plans").get().count, 100);
    const row = database.prepare("SELECT plan_id FROM organization_plans LIMIT 1").get();
    const plan = readOrganizationPlan(database, key, "admin", row.plan_id);
    saveOrganizationPlan(database, key, "admin", plan.comparison, plan.resolution, plan.revision);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM organization_plans").get().count, 100);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("complete plan payload rejects more than 16 MiB without persisting a partial row", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-plan-bytes-"));
  const database = await openDatabase(testConfig(root));
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const previews = fixtures();
    const assets = Array.from({ length: 500 }, () => {
      const id = randomUUID();
      const name = "a".repeat(9000) + id;
      return { ...previews[0].assets[0], assetId: id, files: [{ ...previews[0].assets[0].files[0],
        stepId: `original:${id}`, size: 0, sourcePath: "/external/source/" + name, targetPath: "/external/target/" + name }] };
    });
    for (const preview of previews) {
      preview.assets = structuredClone(assets);
      preview.activeFileCount = 500;
      preview.requiredBytes = "0";
    }
    const comparison = buildOrganizationPreviewComparison(previews);
    assert.throws(() => saveOrganizationPlan(database, Buffer.alloc(32, 7), "admin", comparison,
      resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, []), null), { statusCode: 422 });
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM organization_plans").get().count, 0);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("frontend plan parser and adapters bind exact albums, decisions and stored output without execution-shaped fallbacks", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-plan-parser-"));
  const database = await openDatabase(testConfig(root));
  const originalFetch = globalThis.fetch;
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const comparison = buildOrganizationPreviewComparison(fixtures(true));
    const choices = { expectedComparisonId: comparison.comparisonId, decisions: [
      { assetId, expectedTargets: comparison.conflicts[0].targets, action: "move", targetId: "/external/target" }
    ] };
    const plan = saveOrganizationPlan(database, Buffer.alloc(32, 7), "admin", comparison,
      resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, choices.decisions), null);
    const ids = comparison.previews.map(p => p.albumId);
    assert.deepEqual(parseOrganizationPlan({ plan }, ids), plan);
    for (const changed of [{ ...plan, executionAllowed: true }, { ...plan, revision: "bad" },
      { ...plan, resolution: { ...plan.resolution, requiredBytes: "9" } }]) {
      assert.throws(() => parseOrganizationPlan({ plan: changed }, ids), /Ungültige/);
    }
    assert.throws(() => parseOrganizationPlan({ plan }, [randomUUID(), randomUUID()]), /Ungültige/);
    globalThis.fetch = async (url, options) => {
      if (options?.method === "POST") assert.deepEqual(JSON.parse(options.body), { previews: references(comparison.previews), ...choices, expectedPlanRevision: null });
      else assert.ok(url.includes("albumIds="));
      return Response.json({ plan });
    };
    assert.deepEqual(await api.organizationPlan(ids), plan);
    assert.deepEqual(await api.saveOrganizationPlan(references(comparison.previews), choices, null), plan);
    globalThis.fetch = async () => Response.json({ plan: null });
    assert.equal(await api.organizationPlan(ids), null);
    await assert.rejects(api.saveOrganizationPlan(references(comparison.previews), choices, null), /Ungültige/);
  } finally { globalThis.fetch = originalFetch; database.close(); await rm(root, { recursive: true, force: true }); }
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
    { ...result, previews: [previews[0], { ...previews[1], permissionPolicy: "target-shared-users-immich-v1" }] },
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

test("admin comparison and plan APIs isolate accounts, recheck final gates and coordinate versioned persistence with backup dirty state", async () => {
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
    const planUrl = "/api/admin/album-organization/plans";
    const getPlanUrl = `${planUrl}?albumIds=${encodeURIComponent(JSON.stringify(previews.map(p => p.albumId)))}`;
    const planPayload = { ...decisionPayload, expectedPlanRevision: null };
    assert.equal((await app.inject({ method: "GET", url: getPlanUrl })).statusCode, 401);
    assert.equal((await app.inject({ method: "POST", url: planUrl, headers: member, payload: planPayload })).statusCode, 403);
    assert.equal((await app.inject({ method: "POST", url: planUrl, headers, payload: decisionPayload })).statusCode, 400);
    assert.equal((await app.inject({ method: "GET", url: getPlanUrl, headers })).json().plan, null);
    const storedResponse = await app.inject({ method: "POST", url: planUrl, headers, payload: planPayload });
    assert.equal(storedResponse.statusCode, 200, storedResponse.body);
    const stored = storedResponse.json().plan;
    assert.deepEqual(stored.resolution, resolved.json().resolution);
    assert.equal((await app.inject({ method: "GET", url: "/api/settings", headers })).json().backup.dirty, true);
    assert.deepEqual((await app.inject({ method: "GET", url: getPlanUrl, headers })).json().plan, stored);
    assert.deepEqual(database.prepare("SELECT * FROM organization_previews ORDER BY album_id").all(), before);
    const previousReads = reads;
    assert.equal((await app.inject({ method: "POST", url: planUrl, headers, payload: planPayload })).statusCode, 409);
    assert.equal(reads, previousReads);
    const replacePayload = { ...planPayload, expectedPlanRevision: stored.revision };
    let replaced = false;
    onRead = () => {
      if (!replaced) saveOrganizationPlan(database, encryptionKey, admin.id, stored.comparison, stored.resolution, stored.revision);
      replaced = true;
    };
    assert.equal((await app.inject({ method: "POST", url: planUrl, headers, payload: replacePayload })).statusCode, 409);
    onRead = () => {};
    const latest = (await app.inject({ method: "GET", url: getPlanUrl, headers })).json().plan;
    assert.notEqual(latest.revision, stored.revision);
    assert.equal((await app.inject({ method: "DELETE", url: `${planUrl}/${stored.planId}`, headers,
      payload: { expectedRevision: stored.revision } })).statusCode, 409);
    assert.equal((await app.inject({ method: "DELETE", url: `${planUrl}/${stored.planId}`, headers,
      payload: { expectedRevision: latest.revision } })).statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: getPlanUrl, headers })).json().plan, null);
    database.prepare("UPDATE users SET role = 'admin' WHERE username = 'member'").run();
    assert.equal((await app.inject({ method: "POST", url, headers: member, payload })).statusCode, 409);
    unsupported = true;
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    assert.equal((await app.inject({ method: "POST", url: planUrl, headers, payload: planPayload })).statusCode, 409);
    unsupported = false;
    onRead = () => { gate.unresolved = () => true; };
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    assert.equal((await app.inject({ method: "POST", url: planUrl, headers, payload: planPayload })).statusCode, 409);
    gate.unresolved = () => false;
    onRead = () => database.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 403);
    database.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ method: "POST", url: planUrl, headers, payload: planPayload })).statusCode, 403);
    database.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
    const key = database.prepare("SELECT immich_api_key FROM users WHERE id = ?").get(admin.id).immich_api_key;
    onRead = () => database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    database.prepare("UPDATE users SET immich_api_key = ? WHERE id = ?").run(key, admin.id);
    assert.equal((await app.inject({ method: "POST", url: planUrl, headers, payload: planPayload })).statusCode, 409);
    database.prepare("UPDATE users SET immich_api_key = ? WHERE id = ?").run(key, admin.id);
    let deleted = false;
    onRead = () => {
      if (!deleted) database.prepare("DELETE FROM organization_previews WHERE album_id = ?").run(albumId);
      deleted = true;
    };
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    assert.equal((await app.inject({ method: "POST", url: planUrl, headers, payload: planPayload })).statusCode, 409);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM organization_plans").get().count, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});
