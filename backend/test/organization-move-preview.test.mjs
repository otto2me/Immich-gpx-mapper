import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildOrganizationMovePreview, collectOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { inspectOrganizationPreviewFolder } from "../dist/organization-folders.js";
import { previewFixture, albumId, assetId, otherAssetId, selection } from "./organization-preview-fixture.mjs";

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
