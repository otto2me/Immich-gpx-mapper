import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, mkdir, open, readdir, rmdir, statfs, symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { assessFileEvidence } from "../dist/organization-file-evidence.js";
import { compareOrganizationDirectoryIdentities, inspectOrganizationDirectoryIdentity } from "../dist/organization-directory-identity.js";
import { findOccupiedPlannedFileTargets } from "../dist/organization-conflicts.js";
import { observeOrganizationFolderTargets } from "../dist/organization-folders.js";
import { fingerprintOrganizationFile } from "../dist/organization-file-fingerprint.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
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
  const source = await fingerprint("source");
  assert.equal(assessFileEvidence(expected, source, absent).pattern, "source_only");
  operations.recordFileIntent({
    id: "synthetic-step", operationId: operation.id, assetId: "synthetic-asset", albumIds: ["synthetic-album"],
    fileKind: "original", direction: "forward", sourcePath: join(directory, "source"),
    targetPath: join(directory, "target"), sourceLibraryId: null, targetLibraryId: null,
    size: expected.size, sha256: expected.sha256
  });

  await link(path("source"), path("target"));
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
