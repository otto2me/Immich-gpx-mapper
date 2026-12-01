import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, mkdir, open, readdir, rmdir, statfs, symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { assessFileEvidence } from "../dist/organization-file-evidence.js";
import { mapOrganizationAssetSources } from "../dist/organization-asset-sources.js";
import { compareOrganizationDirectoryIdentities, inspectOrganizationDirectoryIdentity } from "../dist/organization-directory-identity.js";
import { findOccupiedPlannedFileTargets } from "../dist/organization-conflicts.js";
import { fingerprintOrganizationFolderFile, observeOrganizationFolderTargets } from "../dist/organization-folders.js";
import { inspectPlannedOrganizationFileTargets } from "../dist/organization-planned-targets.js";
import { fingerprintOrganizationFile } from "../dist/organization-file-fingerprint.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { resolveOrganizationSourcePaths } from "../dist/organization-source-paths.js";
import { fingerprintOrganizationAssetSources } from "../dist/organization-source-fingerprints.js";
import { inspectOrganizationSidecarCandidates } from "../dist/organization-sidecar-candidates.js";
import { inspectOrganizationAssetSidecars } from "../dist/organization-sidecar-analysis.js";
import { fingerprintOrganizationSidecarReferences } from "../dist/organization-sidecar-fingerprints.js";
import { observeOrganizationTargetNames } from "../dist/organization-target-observation.js";

const root = "/synthetic-nfs";
if (process.platform !== "linux" || process.env.MAPPER_NFS_SYNTHETIC_PROBE !== "1" ||
    (await statfs(root)).type !== 0x6969 || (await statfs("/synthetic")).type !== 0x01021994) {
  throw new Error("Nur für freigegebene synthetische Tests mit NFS-Testmount und temporärem Journal");
}

const name = `mapper-nfs-evidence-${randomUUID()}`;
const directory = join(root, name);
const content = Buffer.from(`synthetic evidence ${randomUUID()}`);
const expected = { state: "intent", size: content.length, sha256: createHash("sha256").update(content).digest("hex") };
const journalDir = join("/synthetic", `journal-${randomUUID()}`);
let operations = await OrganizationOperations.open(journalDir);
const operation = operations.reserve("move", "synthetic");
await mkdir(directory, { mode: 0o700 });
console.log(`Künstlicher Testunterordner: ${name}`);

const dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
try {
  const info = await dir.stat();
  if (!info.isDirectory()) throw new Error("Testverzeichnis ist kein Verzeichnis");
  if (info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
    if (process.env.MAPPER_NFS_SHARED_SYNTHETIC_FIXTURE !== "1") {
      throw new Error("Testverzeichnis hat unerwartete Eigentümer oder Rechte");
    }
    console.log("Testverzeichnis ist nicht privat; nur künstliche, nicht vertrauliche Daten verwenden.");
  }
  const path = (entry) => `/proc/self/fd/${dir.fd}/${entry}`;
  const reopened = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    assert.equal(compareOrganizationDirectoryIdentities(
      await inspectOrganizationDirectoryIdentity(dir), await inspectOrganizationDirectoryIdentity(reopened)
    ), "matching_identity");
  } finally { await reopened.close(); }
  const write = await open(path("source"), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await write.writeFile(content); await write.sync(); }
  finally { await write.close(); }
  await symlink("synthetic-nonexistent", path("broken-link"));
  await dir.sync();

  const fingerprint = async (entry) => {
    const file = await open(path(entry), constants.O_RDONLY | constants.O_NOFOLLOW);
    try { return await fingerprintOrganizationFile(file); }
    finally { await file.close(); }
  };
  const absent = { kind: "missing" };
  const initialNames = await observeOrganizationTargetNames(dir, ["source", "target", "broken-link"]);
  assert.deepEqual(initialNames, [
    { name: "source", state: "occupied" },
    { name: "target", state: "missing" },
    { name: "broken-link", state: "occupied" }
  ]);
  assert.deepEqual(
    await observeOrganizationFolderTargets([{ id: "fixture", label: "Synthetic", path: root }], "fixture", [name],
      ["source", "target", "broken-link"]),
    initialNames
  );
  assert.deepEqual(findOccupiedPlannedFileTargets([
    { stepId: "source-step", assetId: "synthetic-asset", targetDirectoryId: "fixture", name: "source" },
    { stepId: "target-step", assetId: "synthetic-asset", targetDirectoryId: "fixture", name: "target" },
    { stepId: "symlink-step", assetId: "synthetic-asset", targetDirectoryId: "fixture", name: "broken-link" }
  ], [{ targetDirectoryId: "fixture", names: initialNames }]), [
    { targetDirectoryId: "fixture", name: "broken-link", files: [{ stepId: "symlink-step", assetId: "synthetic-asset" }] },
    { targetDirectoryId: "fixture", name: "source", files: [{ stepId: "source-step", assetId: "synthetic-asset" }] }
  ]);
  assert.deepEqual(await inspectPlannedOrganizationFileTargets(
    [{ id: "fixture", label: "Synthetic", path: root }],
    [{ targetDirectoryId: "target", rootId: "fixture", segments: [name] }],
    [
      { stepId: "source-step", assetId: "asset", targetDirectoryId: "target", name: "source" },
      { stepId: "duplicate-step", assetId: "asset-2", targetDirectoryId: "target", name: "source" },
      { stepId: "target-step", assetId: "asset", targetDirectoryId: "target", name: "target" },
      { stepId: "symlink-step", assetId: "asset", targetDirectoryId: "target", name: "broken-link" }
    ]
  ), {
    plannedCollisions: [{ targetDirectoryId: "target", name: "source", files: [
      { stepId: "duplicate-step", assetId: "asset-2" }, { stepId: "source-step", assetId: "asset" }
    ] }],
    occupiedTargets: [
      { targetDirectoryId: "target", name: "broken-link", files: [{ stepId: "symlink-step", assetId: "asset" }] },
      { targetDirectoryId: "target", name: "source", files: [
        { stepId: "duplicate-step", assetId: "asset-2" }, { stepId: "source-step", assetId: "asset" }
      ] }
    ]
  });
  await assert.rejects(inspectPlannedOrganizationFileTargets(
    [{ id: "first", label: "Synthetic", path: root }, { id: "alias", label: "Synthetic alias", path: root }],
    [{ targetDirectoryId: "a", rootId: "first", segments: [name] },
      { targetDirectoryId: "b", rootId: "alias", segments: [name] }],
    [{ stepId: "one", assetId: "asset", targetDirectoryId: "a", name: "target" },
      { stepId: "two", assetId: "asset", targetDirectoryId: "b", name: "target" }]
  ), /übereinstimmende Dateisystemidentität/);
  const source = await fingerprint("source");
  const mappedRoots = [{ id: "fixture", label: "Synthetic", path: root }];
  const mappedPrefixes = [{ immichPrefix: "/immich-synthetic", rootId: "fixture", segments: [name] }];
  const referencedSidecar = [{
    assetId: "11111111-1111-4111-8111-111111111111",
    original: { id: "33333333-3333-4333-8333-333333333333", path: "/immich-synthetic/source" },
    edited: null
  }];
  assert.deepEqual(await fingerprintOrganizationSidecarReferences(
    "3.3.5", mappedRoots, mappedPrefixes, referencedSidecar, content.length
  ), [{ assetId: referencedSidecar[0].assetId, sidecarId: referencedSidecar[0].original.id,
    isEdited: false, size: source.size, sha256: source.sha256 }]);
  await assert.rejects(fingerprintOrganizationSidecarReferences(
    "3.3.5", mappedRoots, mappedPrefixes, referencedSidecar, content.length - 1
  ), { statusCode: 422 });
  assert.deepEqual(await inspectOrganizationSidecarCandidates(
    "3.3.5", mappedRoots, mappedPrefixes, "/immich-synthetic/source", "/immich-synthetic/broken-link"
  ), [
    { path: "/immich-synthetic/broken-link", kinds: ["reference"], state: "occupied" },
    { path: "/immich-synthetic/source.xmp", kinds: ["preferred", "fallback"], state: "missing" }
  ]);
  const sidecarAssets = [
    { id: "11111111-1111-4111-8111-111111111111", originalPath: "/immich-synthetic/source.jpg" },
    { id: "22222222-2222-4222-8222-222222222222", originalPath: "/immich-synthetic/source.png" }
  ];
  const sidecarRows = sidecarAssets.map((asset, index) => ({
    id: `${index + 3}3333333-3333-4333-8333-333333333333`, assetId: asset.id,
    type: "sidecar", path: "/immich-synthetic/broken-link", isEdited: false
  }));
  const sidecarAnalysis = await inspectOrganizationAssetSidecars(
    "3.3.5", mappedRoots, mappedPrefixes, sidecarAssets, sidecarRows
  );
  assert.deepEqual(sidecarAnalysis.sharedCandidates,
    [
      { path: "/immich-synthetic/broken-link", state: "occupied", assetIds: sidecarAssets.map((asset) => asset.id) },
      { path: "/immich-synthetic/source.xmp", state: "missing", assetIds: sidecarAssets.map((asset) => asset.id) }
    ]);
  const [mappedSource] = resolveOrganizationSourcePaths(mappedRoots, mappedPrefixes, ["/immich-synthetic/source"]);
  const mappedAssets = mapOrganizationAssetSources(mappedRoots, mappedPrefixes, [
    { id: "11111111-1111-4111-8111-111111111111", originalPath: "/immich-synthetic/source" },
    { id: "22222222-2222-4222-8222-222222222222", originalPath: "/immich-synthetic/source" }
  ]);
  assert.deepEqual(mappedAssets.sources.map((entry) => entry.location), [mappedSource, mappedSource]);
  assert.deepEqual(mappedAssets.collisions, [{
    ...mappedSource, assetIds: ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]
  }]);
  await assert.rejects(fingerprintOrganizationAssetSources(mappedRoots, mappedAssets.sources, content.length), /denselben/);
  assert.deepEqual(await fingerprintOrganizationAssetSources(mappedRoots, [mappedAssets.sources[0]], content.length),
    [{ assetId: mappedAssets.sources[0].assetId, size: source.size, sha256: source.sha256 }]);
  await assert.rejects(fingerprintOrganizationAssetSources(mappedRoots, [mappedAssets.sources[0]], content.length - 1),
    { statusCode: 422 });
  assert.deepEqual(await fingerprintOrganizationFolderFile(
    mappedRoots, mappedSource.rootId, mappedSource.segments, mappedSource.name
  ), source);
  assert.deepEqual(await fingerprintOrganizationFolderFile(
    [{ id: "fixture", label: "Synthetic", path: root }], "fixture", [name], "source"
  ), source);
  await assert.rejects(fingerprintOrganizationFolderFile(
    [{ id: "fixture", label: "Synthetic", path: root }], "fixture", [name], "broken-link"
  ), { statusCode: 503 });
  assert.equal(assessFileEvidence(expected, source, absent).pattern, "source_only");
  operations.recordFileIntent({
    id: "synthetic-step", operationId: operation.id, assetId: "synthetic-asset", albumIds: ["synthetic-album"],
    fileKind: "original", direction: "forward", sourcePath: join(directory, "source"),
    targetPath: join(directory, "target"), sourceLibraryId: null, targetLibraryId: null,
    size: expected.size, sha256: expected.sha256
  });

  await link(path("source"), path("target"));
  await assert.rejects(fingerprintOrganizationAssetSources(mappedRoots, [
    mappedAssets.sources[0],
    { assetId: mappedAssets.sources[1].assetId, location: { ...mappedSource, name: "target" } }
  ], content.length * 2), /übereinstimmende Dateisystemidentität/);
  const identities = new Set();
  await fingerprintOrganizationAssetSources(mappedRoots, [mappedAssets.sources[0]], content.length, undefined, identities);
  await assert.rejects(fingerprintOrganizationSidecarReferences(
    "3.3.5", mappedRoots, mappedPrefixes,
    [{ ...referencedSidecar[0], original: { ...referencedSidecar[0].original, path: "/immich-synthetic/target" } }],
    content.length, undefined, identities
  ), /übereinstimmende Dateisystemidentität/);
  await dir.sync();
  operations.close();
  operations = await OrganizationOperations.open(journalDir);
  let step = operations.fileSteps(operation.id)[0];
  assert.equal(assessFileEvidence(step, await fingerprint("source"), await fingerprint("target")).pattern, "both");
  assert.equal(step.state, "intent");
  assert.throws(() => operations.finish(operation.id, "completed"), /Abschlussprüfung/);
  await unlink(path("source"));
  await dir.sync();
  operations.close();
  operations = await OrganizationOperations.open(journalDir);
  step = operations.fileSteps(operation.id)[0];
  const observations = await observeOrganizationTargetNames(dir, ["source", "target"]);
  assert.deepEqual(observations, [{ name: "source", state: "missing" }, { name: "target", state: "occupied" }]);
  const target = await fingerprint("target");
  assert.equal(assessFileEvidence(step, absent, target).pattern, "target_only");
  assert.equal(assessFileEvidence(step, absent, target).singleStepConsistency, "undetermined");
  assert.equal(step.state, "intent");
  assert.deepEqual(target, { kind: "file", size: content.length, sha256: expected.sha256 });
  const changed = await open(path("target"), constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW);
  try { await changed.writeFile("synthetic changed fixture"); await changed.sync(); }
  finally { await changed.close(); }
  const divergent = assessFileEvidence(step, absent, await fingerprint("target"));
  assert.equal(divergent.target, "different");
  assert.equal(divergent.pattern, "inconclusive");
  assert.equal(divergent.singleStepConsistency, "undetermined");
  assert.equal(operations.fileSteps(operation.id)[0].state, "intent");

  assert.deepEqual((await readdir(path("."))).sort(), ["broken-link", "target"]);
  const current = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const original = await dir.stat({ bigint: true });
    const snapshot = await current.stat({ bigint: true });
    if (snapshot.dev !== original.dev || snapshot.ino !== original.ino) throw new Error("Testverzeichnis wurde ausgetauscht");
  } finally { await current.close(); }
  await unlink(path("broken-link"));
  await unlink(path("target"));
  await dir.sync();
  assert.deepEqual(await readdir(path(".")), []);
} catch (error) {
  throw new Error(`NFS-Test fehlgeschlagen; Testunterordner ${name} bleibt zur Prüfung erhalten`, { cause: error });
} finally {
  await dir.close();
  operations.close();
}
await rmdir(directory);
console.log("NFS-Test: Zielnamen, Journal-Wiederöffnung und Datei-Evidenz mit künstlichen Daten geprüft und bereinigt.");
