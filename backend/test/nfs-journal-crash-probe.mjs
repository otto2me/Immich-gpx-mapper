import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, mkdir, open, readdir, rmdir, statfs, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assessFileEvidence } from "../dist/organization-file-evidence.js";
import { fingerprintOrganizationFile } from "../dist/organization-file-fingerprint.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { assessRecoverySteps } from "../dist/organization-recovery-evidence.js";

const root = "/synthetic-nfs";
if (process.platform !== "linux" || process.env.MAPPER_NFS_SYNTHETIC_PROBE !== "1" ||
    (await statfs(root)).type !== 0x6969 || (await statfs("/synthetic")).type !== 0x01021994) {
  throw new Error("Nur für freigegebene synthetische Tests mit NFS-Testmount und temporärem Journal");
}

if (process.argv[2] === "worker") {
  const [journalDir, directory, operationId, stage, size, sha256] = process.argv.slice(3);
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
  if (!new RegExp(`^/synthetic/journal-${uuid}$`).test(journalDir) ||
      !new RegExp(`^/synthetic-nfs/mapper-nfs-crash-${uuid}$`).test(directory) ||
      !new RegExp(`^${uuid}$`).test(operationId) ||
      !/^(0|[1-9][0-9]{0,8})$/.test(size) || !/^[0-9a-f]{64}$/.test(sha256) ||
      !["before-intent", "intent", "both", "target", "confirmed"].includes(stage)) {
    throw new Error("Ungültige Testphase");
  }
  const dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  const path = (entry) => `/proc/self/fd/${dir.fd}/${entry}`;
  const operations = await OrganizationOperations.open(journalDir);
  if (stage === "before-intent") process.kill(process.pid, "SIGKILL");
  operations.recordFileIntent({
    id: "synthetic-step", operationId, assetId: "synthetic-asset", albumIds: ["synthetic-album"],
    fileKind: "original", direction: "forward", sourcePath: join(directory, "source"),
    targetPath: join(directory, "target"), sourceLibraryId: null, targetLibraryId: null,
    size: Number(size), sha256
  });
  if (stage !== "intent") {
    await link(path("source"), path("target"));
    if (stage === "target" || stage === "confirmed") await unlink(path("source"));
  }
  if (stage === "confirmed") operations.confirmFileStep(operationId, "synthetic-step");
  process.kill(process.pid, "SIGKILL");
}

for (const stage of ["before-intent", "intent", "both", "target", "confirmed"]) {
  const name = `mapper-nfs-crash-${randomUUID()}`;
  const directory = join(root, name);
  const journalDir = join("/synthetic", `journal-${randomUUID()}`);
  const content = Buffer.from(`synthetic crash fixture ${randomUUID()}`);
  const sha256 = createHash("sha256").update(content).digest("hex");
  let operations = await OrganizationOperations.open(journalDir);
  const operation = operations.reserve("move", "synthetic");
  operations.close();
  await mkdir(directory, { mode: 0o700 });
  console.log(`Künstlicher Testunterordner: ${name}`);
  const dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const info = await dir.stat();
    if (!info.isDirectory()) throw new Error("Testverzeichnis ist kein Verzeichnis");
    if ((info.uid !== process.getuid() || (info.mode & 0o077) !== 0) &&
        process.env.MAPPER_NFS_SHARED_SYNTHETIC_FIXTURE !== "1") {
      throw new Error("Testverzeichnis hat unerwartete Eigentümer oder Rechte");
    }
    const path = (entry) => `/proc/self/fd/${dir.fd}/${entry}`;
    const source = await open(path("source"), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await source.writeFile(content); await source.sync(); }
    finally { await source.close(); }
    await dir.sync();
    const child = spawnSync(process.execPath, [
      fileURLToPath(import.meta.url), "worker", journalDir, directory, operation.id, stage, String(content.length), sha256
    ], { encoding: "utf8", timeout: 30000 });
    if (child.error) throw child.error;
    assert.equal(child.signal, "SIGKILL", child.stderr);
    assert.equal(child.status, null, child.stderr);
    operations = await OrganizationOperations.open(journalDir);
    try {
      const steps = operations.fileSteps(operation.id);
      if (stage === "before-intent") {
        assert.deepEqual(steps, []);
      } else {
        assert.equal(steps.length, 1);
        assert.equal(steps[0].state, stage === "confirmed" ? "confirmed" : "intent");
      }
      const observe = async (entry) => {
        let handle;
        try { handle = await open(path(entry), constants.O_RDONLY | constants.O_NOFOLLOW); }
        catch (error) {
          if (error.code === "ENOENT") return { kind: "missing" };
          throw error;
        }
        try { return await fingerprintOrganizationFile(handle); }
        finally { await handle.close(); }
      };
      const source = await observe("source");
      const target = await observe("target");
      const evidence = assessFileEvidence(steps[0] ?? { state: "intent", size: content.length, sha256 }, source, target);
      assert.equal(evidence.pattern, {
        "before-intent": "source_only", intent: "source_only", both: "both",
        target: "target_only", confirmed: "target_only"
      }[stage]);
      assert.equal(evidence.singleStepConsistency, stage === "confirmed" ? "consistent" : "undetermined");
      const assessment = assessRecoverySteps(operations.journalTimeline(operation.id),
        stage === "before-intent" ? [] : [{ kind: "file", stepId: steps[0].id, source, target }]);
      assert.deepEqual(assessment, stage === "before-intent" ? [] :
        [{ kind: "file", stepId: steps[0].id, evidence }]);
      if (stage !== "before-intent") {
        assert.throws(() => operations.finish(operation.id, "completed"), /Abschlussprüfung/);
      }
    } finally { operations.close(); }
    const expectedNames = {
      "before-intent": ["source"], intent: ["source"], both: ["source", "target"],
      target: ["target"], confirmed: ["target"]
    }[stage];
    assert.deepEqual((await readdir(path("."))).sort(), expectedNames);
    const current = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const original = await dir.stat({ bigint: true });
      const snapshot = await current.stat({ bigint: true });
      if (snapshot.dev !== original.dev || snapshot.ino !== original.ino) throw new Error("Testverzeichnis wurde ausgetauscht");
    } finally { await current.close(); }
    for (const entry of expectedNames) await unlink(path(entry));
    await dir.sync();
    assert.deepEqual(await readdir(path(".")), []);
  } catch (error) {
    throw new Error(`NFS-Test fehlgeschlagen; Testunterordner ${name} bleibt zur Prüfung erhalten`, { cause: error });
  } finally { await dir.close(); }
  await rmdir(directory);
}
console.log("NFS-Test: abrupte Prozessenden vor/nach Journalabsicht, Link, Quellentfernung und Bestätigung geprüft und bereinigt.");
