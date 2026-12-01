import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rename, statfs } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assessDatabaseStepEvidence } from "../dist/organization-database-evidence.js";
import { assessFileEvidence } from "../dist/organization-file-evidence.js";
import { fingerprintOrganizationFile } from "../dist/organization-file-fingerprint.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { assessRecoverySteps } from "../dist/organization-recovery-evidence.js";

if (process.platform !== "linux" || process.env.MAPPER_ISOLATED_PROBE !== "1" ||
    process.env.MAPPER_SYNTHETIC_IMMICH !== "1" || (await statfs("/synthetic")).type !== 0x01021994) {
  throw new Error("Nur für die isolierte synthetische Immich-Testdatenbank mit tmpfs");
}

const assetId = "33333333-3333-4333-8333-333333333333";
const sidecarId = "44444444-4444-4444-8444-444444444444";
const beforeLibrary = "55555555-5555-4555-8555-555555555551";
const afterLibrary = "55555555-5555-4555-8555-555555555553";
const fileDir = "/synthetic/journal-files";
const content = Buffer.from("synthetic journal photo");
const sha256 = createHash("sha256").update(content).digest("hex");
const changes = [
  { field: { entity: "asset", id: assetId, column: "originalPath" }, before: join(fileDir, "source"), after: join(fileDir, "target") },
  { field: { entity: "asset", id: assetId, column: "libraryId" }, before: beforeLibrary, after: afterLibrary },
  { field: { entity: "asset_file", id: sidecarId, column: "path" }, before: "/synthetic/photo.jpg.xmp", after: "/synthetic/journal-photo.jpg.xmp" }
];

function sql(query) {
  const result = spawnSync("psql", [
    "-X", "-h", "127.0.0.1", "-v", "ON_ERROR_STOP=1", "-U", "fixture_mover", "-d", "immich", "-Atc", query
  ], {
    encoding: "utf8", timeout: 30000,
    env: { PATH: process.env.PATH, PGPASSWORD: "fixture-only-mover-password" }
  });
  if (result.error) throw result.error;
  if (result.status !== 0 || result.signal) throw new Error(`Synthetische PostgreSQL-Abfrage fehlgeschlagen: ${result.stderr}`);
  return result.stdout.trim();
}

const update = (original, library, sidecar) => `BEGIN;
UPDATE asset SET "originalPath" = '${original}', "libraryId" = '${library}' WHERE id = '${assetId}';
UPDATE asset_file SET path = '${sidecar}' WHERE id = '${sidecarId}';
COMMIT;`;
const read = `SELECT json_build_array(a."originalPath", a."libraryId", f.path)
FROM asset a JOIN asset_file f ON f."assetId" = a.id
WHERE a.id = '${assetId}' AND f.id = '${sidecarId}';`;

if (process.argv[2] === "worker") {
  const [journalDir, operationId, stage] = process.argv.slice(3);
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
  if (!new RegExp(`^/synthetic/journal-${uuid}$`).test(journalDir) ||
      !new RegExp(`^${uuid}$`).test(operationId) ||
      !["after-intent", "after-commit", "after-confirm"].includes(stage)) {
    throw new Error("Ungültige synthetische Testphase");
  }
  const operations = await OrganizationOperations.open(journalDir);
  operations.recordFileIntent({
    id: "synthetic-file-step", operationId, assetId, albumIds: ["synthetic-album"], fileKind: "original",
    direction: "forward", sourcePath: join(fileDir, "source"), targetPath: join(fileDir, "target"),
    sourceLibraryId: beforeLibrary, targetLibraryId: afterLibrary, size: content.length, sha256
  });
  await rename(join(fileDir, "source"), join(fileDir, "target"));
  operations.confirmFileStep(operationId, "synthetic-file-step");
  operations.recordDatabaseIntent({ id: "synthetic-db-step", operationId, direction: "forward", changes });
  if (stage !== "after-intent") {
    sql(update(changes[0].after, changes[1].after, changes[2].after));
  }
  if (stage === "after-confirm") operations.confirmDatabaseStep(operationId, "synthetic-db-step");
  process.kill(process.pid, "SIGKILL");
}

await mkdir(fileDir, { mode: 0o700 });
const file = await open(join(fileDir, "source"), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
try { await file.writeFile(content); await file.sync(); } finally { await file.close(); }
for (const stage of ["after-intent", "after-commit", "after-confirm"]) {
  sql(update(changes[0].before, changes[1].before, changes[2].before));
  assert.deepEqual(JSON.parse(sql(read)), changes.map((change) => change.before));
  const journalDir = join("/synthetic", `journal-${randomUUID()}`);
  let operations = await OrganizationOperations.open(journalDir);
  const operation = operations.reserve("move", "synthetic");
  operations.close();
  const child = spawnSync(process.execPath, [
    fileURLToPath(import.meta.url), "worker", journalDir, operation.id, stage
  ], { encoding: "utf8", timeout: 60000, env: process.env });
  if (child.error) throw child.error;
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(child.status, null, child.stderr);
  operations = await OrganizationOperations.open(journalDir);
  try {
    const steps = operations.databaseSteps(operation.id);
    const fileSteps = operations.fileSteps(operation.id);
    assert.equal(steps.length, 1);
    assert.equal(fileSteps.length, 1);
    assert.equal(fileSteps[0].state, "confirmed");
    const observe = async (name) => {
      let handle;
      try { handle = await open(join(fileDir, name), constants.O_RDONLY | constants.O_NOFOLLOW); }
      catch (error) {
        if (error.code === "ENOENT") return { kind: "missing" };
        throw error;
      }
      try { return await fingerprintOrganizationFile(handle); }
      finally { await handle.close(); }
    };
    const source = await observe("source");
    const target = await observe("target");
    const fileEvidence = assessFileEvidence(fileSteps[0], source, target);
    assert.equal(fileEvidence.pattern, "target_only");
    assert.equal(fileEvidence.singleStepConsistency, "consistent");
    const timeline = operations.journalTimeline(operation.id);
    assert.deepEqual(timeline.map((entry) => entry.kind), ["file", "database"]);
    assert.equal(steps[0].state, stage === "after-confirm" ? "confirmed" : "intent");
    const values = JSON.parse(sql(read));
    const observations = changes.map((change, index) => ({
      field: change.field, result: { kind: "value", value: values[index] }
    }));
    const databaseEvidence = assessDatabaseStepEvidence(steps[0], observations);
    assert.equal(databaseEvidence.state, stage === "after-intent" ? "before" : "after");
    assert.equal(databaseEvidence.singleStepConsistency, stage === "after-confirm" ? "consistent" : "undetermined");
    const combined = assessRecoverySteps(timeline, [
      { kind: "database", stepId: steps[0].id, observations },
      { kind: "file", stepId: fileSteps[0].id, source, target }
    ]);
    assert.deepEqual(combined.map(({ kind }) => kind), ["file", "database"]);
    assert.deepEqual(combined.map(({ evidence }) => evidence), [fileEvidence, databaseEvidence]);
    assert.throws(() => operations.finish(operation.id, "completed"), /Abschlussprüfung/);
  } finally { operations.close(); }
  await rename(join(fileDir, "target"), join(fileDir, "source"));
}
sql(update("/synthetic/photo.jpg", beforeLibrary, "/synthetic/photo.jpg.xmp"));
assert.deepEqual(JSON.parse(sql(read)), ["/synthetic/photo.jpg", beforeLibrary, "/synthetic/photo.jpg.xmp"]);
console.log("OK: Synthetisches Datei-/Datenbankjournal und PostgreSQL-Beobachtungen nach drei SIGKILL-Abbrüchen.");
