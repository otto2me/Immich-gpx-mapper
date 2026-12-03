import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildOrganizationMovePreview, collectOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { inspectOrganizationPreviewFolder } from "../dist/organization-folders.js";
import { previewFixture, albumId, assetId, otherAssetId, selection } from "./organization-preview-fixture.mjs";
import { createHash } from "node:crypto";
import { isOrganizationMovePreview } from "../dist/organization-preview-store.js";
import { parseOrganizationMovePreview } from "../../frontend/src/lib/api.ts";
import { buildOrganizationPreviewComparison } from "../dist/organization-preview-comparison.js";
import { inspectOrganizationTargetLibraries } from "../dist/organization-target-libraries.js";

test("target permission policy binds new revisions, preserves legacy snapshots and rejects silent policy changes", () => {
  const { inspection, folder } = previewFixture();
  const preview = buildOrganizationMovePreview(inspection, folder);
  assert.equal(preview.permissionPolicy, "target-directory-inherited-v1");
  assert.equal(isOrganizationMovePreview(preview), true);
  assert.deepEqual(parseOrganizationMovePreview({ preview }, albumId), preview);
  const stripped = structuredClone(preview);
  delete stripped.permissionPolicy;
  assert.equal(isOrganizationMovePreview(stripped), false);
  const legacy = { ...stripped, revision: createHash("sha256").update(JSON.stringify({
    snapshotId: stripped.snapshotId, skippedAssetIds: stripped.skippedAssetIds
  })).digest("hex") };
  assert.equal(isOrganizationMovePreview(legacy), true);
  assert.deepEqual(parseOrganizationMovePreview({ preview: legacy }, albumId), legacy);
  assert.notEqual(legacy.revision, preview.revision);
  assert.equal("permissionPolicy" in parseOrganizationMovePreview({ preview: legacy }, albumId), false);
  const previous = { ...preview, permissionPolicy: "target-shared-users-immich-v1" };
  assert.equal(isOrganizationMovePreview(previous), false);
  previous.revision = createHash("sha256").update(JSON.stringify({
    snapshotId: previous.snapshotId, skippedAssetIds: previous.skippedAssetIds, permissionPolicy: previous.permissionPolicy
  })).digest("hex");
  assert.equal(isOrganizationMovePreview(previous), true);
  assert.deepEqual(parseOrganizationMovePreview({ preview: previous }, albumId), previous);
  assert.notEqual(previous.revision, preview.revision);
  assert.equal(isOrganizationMovePreview({ ...previous, permissionPolicy: preview.permissionPolicy }), false);
  const parentScoped = { ...previous, permissionPolicy: "target-parent-scoped-users-immich-v1" };
  parentScoped.revision = createHash("sha256").update(JSON.stringify({
    snapshotId: parentScoped.snapshotId, skippedAssetIds: parentScoped.skippedAssetIds, permissionPolicy: parentScoped.permissionPolicy
  })).digest("hex");
  assert.equal(isOrganizationMovePreview(parentScoped), true);
  assert.deepEqual(parseOrganizationMovePreview({ preview: parentScoped }, albumId), parentScoped);
  for (const policy of ["strict-preserve", "target-shared", null, undefined, { group: "users" }]) {
    assert.equal(isOrganizationMovePreview({ ...preview, permissionPolicy: policy }), false);
    assert.throws(() => parseOrganizationMovePreview({ preview: { ...preview, permissionPolicy: policy } }, albumId));
  }
  assert.throws(() => buildOrganizationPreviewComparison([
    preview, { ...legacy, albumId: otherAssetId }
  ]), /Zielrechtepolitiken/);
  assert.throws(() => buildOrganizationPreviewComparison([
    preview, { ...previous, albumId: otherAssetId }
  ]), /Zielrechtepolitiken/);
});

test("builds deterministic original/sidecar path previews and exact conservative capacity", () => {
  const { inspection, folder } = previewFixture();
  const result = buildOrganizationMovePreview(inspection, folder);
  assert.equal(result.checksPassed, true);
  assert.equal(result.requiredBytes, "26");
  assert.equal(result.activeFileCount, 2);
  assert.equal(result.assets[0].files[0].sourcePath, "/external/a/photo.jpg");
  assert.equal(result.assets[0].files[0].targetPath, "/external/target/photo.jpg");
  assert.equal(result.assets[0].files[1].isEdited, false);
  const again = buildOrganizationMovePreview(structuredClone(inspection), { ...folder, availableBytes: "27" });
  assert.equal(again.snapshotId, result.snapshotId);
  assert.equal(again.revision, result.revision);
  assert.equal(again.availableBytes, "27");
  const insufficient = buildOrganizationMovePreview(inspection, { ...folder, availableBytes: "25" });
  assert.equal(insufficient.capacitySufficient, false);
  assert.equal(insufficient.checksPassed, false);
  for (const change of [
    (copy) => { copy.evidence.fingerprints[0].sha256 = "c".repeat(64); },
    (copy) => { copy.evidence.databaseSnapshot.assets[0].checksum = "01"; },
    (copy) => { copy.result.libraries[0].exclusionPatterns = ["**/*.xmp"]; },
    (copy) => { copy.evidence.albums[0].updatedAt = "2026-01-02T00:00:00Z"; }
  ]) {
    const copy = structuredClone(inspection);
    change(copy);
    assert.notEqual(buildOrganizationMovePreview(copy, folder).snapshotId, result.snapshotId);
  }
});

test("previews cross-library targets and retains compatibility with blocked historical previews", () => {
  const { inspection, folder } = previewFixture();
  const original = buildOrganizationMovePreview(inspection, folder);
  assert.equal(original.assets[0].targetLibraryId, original.assets[0].libraryId);
  const legacy = structuredClone(original);
  delete legacy.assets[0].targetLibraryId;
  assert.equal(isOrganizationMovePreview(legacy), true);
  assert.deepEqual(parseOrganizationMovePreview({ preview: legacy }, albumId), legacy);

  for (const file of inspection.result.libraryInspection.files) {
    file.libraryId = otherAssetId;
    file.reasons = [];
  }
  const changed = buildOrganizationMovePreview(inspection, folder);
  assert.equal(changed.assets[0].targetLibraryId, otherAssetId);
  assert.equal(changed.checksPassed, true);
  assert.notEqual(changed.snapshotId, original.snapshotId);
  assert.equal(isOrganizationMovePreview(changed), true);
  assert.deepEqual(parseOrganizationMovePreview({ preview: changed }, albumId), changed);
  for (const targetLibraryId of [null, "invalid"]) {
    const invalid = structuredClone(changed);
    invalid.assets[0].targetLibraryId = targetLibraryId;
    assert.equal(isOrganizationMovePreview(invalid), false);
    assert.throws(() => parseOrganizationMovePreview({ preview: invalid }, albumId));
  }

  for (const file of inspection.result.libraryInspection.files) file.reasons = ["target_library_change"];
  const historical = buildOrganizationMovePreview(inspection, folder);
  assert.equal(historical.checksPassed, false);
  assert.equal(isOrganizationMovePreview(historical), true);
  assert.deepEqual(parseOrganizationMovePreview({ preview: historical }, albumId), historical);
  const inconsistent = structuredClone(historical);
  inconsistent.assets[0].targetLibraryId = inconsistent.assets[0].libraryId;
  assert.equal(isOrganizationMovePreview(inconsistent), false);
  assert.throws(() => parseOrganizationMovePreview({ preview: inconsistent }, albumId));

  for (const file of inspection.result.libraryInspection.files) {
    file.libraryId = null;
    file.reasons = ["target_library_ambiguous"];
  }
  const ambiguous = buildOrganizationMovePreview(inspection, folder);
  assert.equal(ambiguous.assets[0].targetLibraryId, null);
  assert.equal(ambiguous.checksPassed, false);
  assert.equal(isOrganizationMovePreview(ambiguous), true);
  assert.deepEqual(parseOrganizationMovePreview({ preview: ambiguous }, albumId), ambiguous);
});

test("target inspection feeds a cross-library preview while enforcing target exclusions", () => {
  const { inspection, folder } = previewFixture();
  const source = inspection.result.libraries[0];
  const target = { ...source, id: otherAssetId, importPaths: ["/external/target"], exclusionPatterns: [] };
  inspection.result.libraries = [{ ...source, importPaths: ["/external/a"] }, target];
  const inspect = () => inspectOrganizationTargetLibraries("3.3.5",
    inspection.evidence.databaseSnapshot.assets, inspection.result.libraries,
    inspection.result.targets.paths.map((path) => ({ ...path, assetId })));
  inspection.result.libraryInspection = inspect();
  const preview = buildOrganizationMovePreview(inspection, folder);
  assert.equal(preview.checksPassed, true);
  assert.equal(preview.assets[0].libraryId, source.id);
  assert.equal(preview.assets[0].targetLibraryId, target.id);
  assert.deepEqual(parseOrganizationMovePreview({ preview }, albumId), preview);

  target.exclusionPatterns = ["**/*.xmp"];
  inspection.result.libraryInspection = inspect();
  const excluded = buildOrganizationMovePreview(inspection, folder);
  assert.equal(excluded.checksPassed, false);
  assert.deepEqual(excluded.assets[0].files[1].blockers, ["target_excluded"]);
});

test("filesystem observations are snapshot-bound for originals and sidecars, without accepting partial identities", () => {
  const { inspection, folder } = previewFixture();
  const legacy = buildOrganizationMovePreview(inspection, folder);
  inspection.evidence.fingerprints[0].identity = { fileId: "a".repeat(64), parentId: "c".repeat(64) };
  assert.throws(() => buildOrganizationMovePreview(inspection, folder), /Unvollständige Dateisystemidentitäten/);
  inspection.evidence.sidecarFingerprints[0].identity = { fileId: "b".repeat(64), parentId: "c".repeat(64) };
  const preview = buildOrganizationMovePreview(inspection, folder);
  assert.notEqual(preview.snapshotId, legacy.snapshotId);
  assert.equal(preview.filesystem.sources.length, 2);
  assert.match(preview.filesystem.targetDeviceId, /^[0-9a-f]{64}$/);
  assert.equal(preview.filesystem.sources[0].fileId, "a".repeat(64));
  const changed = structuredClone(inspection);
  changed.evidence.fingerprints[0].identity.fileId = "d".repeat(64);
  assert.notEqual(buildOrganizationMovePreview(changed, folder).snapshotId, preview.snapshotId);
  assert.notEqual(buildOrganizationMovePreview(inspection, { ...folder, identity: { ...folder.identity, inode: 99n } }).snapshotId, preview.snapshotId);
  const changedDevice = buildOrganizationMovePreview(inspection, { ...folder, identity: { ...folder.identity, device: 99n } });
  assert.notEqual(changedDevice.snapshotId, preview.snapshotId);
  assert.notEqual(changedDevice.filesystem.targetDeviceId, preview.filesystem.targetDeviceId);
  assert.deepEqual(buildOrganizationMovePreview(inspection, folder, [assetId]).filesystem, preview.filesystem);
});

test("skip decisions cover originals and sidecars and cannot turn an empty plan into success", () => {
  const { inspection, folder } = previewFixture();
  inspection.result.targets.occupiedTargets = [{ files: [{ stepId: inspection.files[1].stepId, assetId }] }];
  const original = buildOrganizationMovePreview(inspection, folder);
  assert.equal(original.checksPassed, false);
  assert.deepEqual(original.assets[0].files[1].blockers, ["target_occupied"]);
  const skipped = buildOrganizationMovePreview(inspection, folder, [assetId]);
  assert.equal(skipped.requiredBytes, "0");
  assert.equal(skipped.activeFileCount, 0);
  assert.equal(skipped.checksPassed, false);
  assert.equal(skipped.snapshotId, original.snapshotId);
  assert.notEqual(skipped.revision, original.revision);
  assert.equal(skipped.assets[0].files.length, 2);
  for (const ids of [[otherAssetId], [assetId, assetId], null]) {
    assert.throws(() => buildOrganizationMovePreview(inspection, folder, ids), { statusCode: 400 });
  }
});

test("configured pool evidence binds preview snapshots without binding fluctuating free space", () => {
  const { inspection, folder } = previewFixture();
  inspection.evidence.fingerprints[0].identity = { fileId: "a".repeat(64), parentId: "c".repeat(64) };
  inspection.evidence.sidecarFingerprints[0].identity = { fileId: "b".repeat(64), parentId: "c".repeat(64) };
  const legacy = buildOrganizationMovePreview(inspection, folder);
  const pooled = buildOrganizationMovePreview(inspection, { ...folder, capacityPoolId: "d".repeat(64) });
  assert.equal(pooled.filesystem.capacityPoolId, "d".repeat(64));
  assert.notEqual(pooled.snapshotId, legacy.snapshotId);
  assert.notEqual(pooled.revision, legacy.revision);
  const changed = buildOrganizationMovePreview(inspection, { ...folder, capacityPoolId: "e".repeat(64) });
  assert.notEqual(changed.revision, pooled.revision);
  assert.equal(buildOrganizationMovePreview(inspection, {
    ...folder, capacityPoolId: "d".repeat(64), availableBytes: "100"
  }).revision, pooled.revision);
  assert.equal(buildOrganizationMovePreview(inspection, { ...folder, capacityPoolId: "d".repeat(64) }, [assetId])
    .filesystem.capacityPoolId, pooled.filesystem.capacityPoolId);
});

test("recomputes collisions after skipping and enforces paired live-photo decisions", () => {
  const { inspection, folder } = previewFixture();
  inspection.evidence.databaseSnapshot.assets.push({
    ...inspection.evidence.databaseSnapshot.assets[0], id: otherAssetId, originalPath: "/external/b/photo.jpg"
  });
  inspection.evidence.fingerprints.push({ assetId: otherAssetId, size: 3, sha256: "c".repeat(64) });
  const other = { ...inspection.files[0], stepId: `original:${otherAssetId}`, assetId: otherAssetId };
  inspection.files.push(other);
  inspection.result.targets.paths.push({ stepId: other.stepId, immichPath: "/external/target/photo.jpg" });
  inspection.result.libraryInspection.files.push({ ...inspection.result.libraryInspection.files[0],
    stepId: other.stepId, assetId: otherAssetId });
  assert.equal(buildOrganizationMovePreview(inspection, { ...folder, availableBytes: "29" }).checksPassed, false);
  const skipped = buildOrganizationMovePreview(inspection, folder, [otherAssetId]);
  assert.equal(skipped.checksPassed, true);
  assert.equal(skipped.requiredBytes, "26");
  assert.deepEqual(skipped.assets[0].files[0].blockers, []);
  inspection.evidence.databaseSnapshot.assets[0].livePhotoVideoId = otherAssetId;
  assert.throws(() => buildOrganizationMovePreview(inspection, folder, [otherAssetId]), { statusCode: 400 });
  assert.equal(buildOrganizationMovePreview(inspection, folder, [otherAssetId, assetId]).activeFileCount, 0);
});

test("collector rechecks target directory identity, configuration binding and cancellation", async () => {
  const { inspection, folder } = previewFixture();
  const config = { organizationRoots: [], organizationSourceMappings: [], immichApiUrl: "http://synthetic" };
  const collect = (folderReader, configValue = config, signal) => collectOrganizationMovePreview(
    configValue, {}, "key", "3.3.5", albumId, selection, 26, [], signal,
    async () => structuredClone(inspection), folderReader
  );
  const result = await collect(async () => folder);
  assert.equal(result.checksPassed, true);
  const roots = [{ id: "fixture", label: "Fixture", path: "/fixture", capacityPoolId: "nas" }];
  const configured = await collect(async () => folder, { ...config, organizationRoots: roots });
  assert.notEqual(configured.revision, result.revision);
  assert.notEqual((await collect(async () => folder, { ...config, organizationRoots: [{ ...roots[0], capacityPoolId: "other" }] }))
    .revision, configured.revision);
  assert.notEqual((await collect(async () => folder, { ...config, immichApiUrl: "http://different" })).snapshotId, result.snapshotId);
  let reads = 0;
  await assert.rejects(collect(async () => (++reads === 1 ? folder : {
    ...folder, identity: { ...folder.identity, inode: 9n }
  })), { statusCode: 409 });
  const signal = AbortSignal.abort(new Error("synthetic cancellation"));
  await assert.rejects(collect(async () => { throw new Error("must not inspect"); }, config, signal), /synthetic cancellation/);
});

test("folder capacity/identity observation remains read-only under the Linux test identity", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-preview-folder-"));
  try {
    await mkdir(join(root, "target"));
    const roots = [{ id: "fixture", label: "Fixture", path: root }];
    const first = await inspectOrganizationPreviewFolder(roots, "fixture", ["target"]);
    const second = await inspectOrganizationPreviewFolder(roots, "fixture", ["target"]);
    assert.deepEqual(first.identity, second.identity);
    assert.match(first.availableBytes, /^\d+$/);
    assert.equal(first.capacityPoolId, undefined);
    const pooled = await inspectOrganizationPreviewFolder([{ ...roots[0], capacityPoolId: "nas" }], "fixture", ["target"]);
    assert.match(pooled.capacityPoolId, /^[0-9a-f]{64}$/);
    assert.notEqual(pooled.capacityPoolId, "nas");
    const alias = await inspectOrganizationPreviewFolder([{ ...roots[0], id: "alias", capacityPoolId: "nas" }], "alias", ["target"]);
    assert.equal(alias.capacityPoolId, pooled.capacityPoolId);
    assert.deepEqual(pooled.identity, first.identity);
    assert.deepEqual(await readdir(join(root, "target")), []);
    await assert.rejects(inspectOrganizationPreviewFolder(roots, "fixture", [".."]), { statusCode: 400 });
  } finally { await rm(root, { recursive: true, force: true }); }
});
