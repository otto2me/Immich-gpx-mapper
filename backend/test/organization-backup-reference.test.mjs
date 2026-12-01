import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { OrganizationOperations } from "../dist/organization-operations.js";

const claimFor = (operationId) => ({ operationId, archiveId: randomUUID(), size: 123, sha256: "ab".repeat(32) });
const stepFor = (operationId) => ({
  id: "step", operationId, assetId: "asset", albumIds: ["album"],
  fileKind: "original", direction: "forward", sourcePath: "/old", targetPath: "/new",
  sourceLibraryId: null, targetLibraryId: null, size: 10, sha256: "cd".repeat(32)
});

test("backup claim persists and identical retries are idempotent across connections and recovery", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-reference-"));
  let first = await OrganizationOperations.open(root);
  const second = await OrganizationOperations.open(root);
  try {
    const op = first.reserve("move", "admin");
    const claim = claimFor(op.id);
    assert.equal(first.backupReference(op.id), null);
    const attempt = first.beginBackup(op.id, claim.archiveId);
    assert.equal(attempt.state, "intent");
    assert.deepEqual(second.beginBackup(op.id, claim.archiveId), attempt);
    assert.throws(() => second.beginBackup(op.id, randomUUID()), /widersprüchlich/);
    assert.throws(() => first.recordFileIntent(stepFor(op.id)), /Backup-Versuch/);
    assert.throws(() => first.finish(op.id, "completed"), /Abschlussprüfung/);
    const recorded = first.recordBackupReference(claim);
    assert.equal(first.backupAttempt(op.id).state, "recorded");
    assert.deepEqual({ ...recorded, recordedAt: undefined }, { ...claim, recordedAt: undefined });
    assert.ok(recorded.recordedAt);
    assert.deepEqual(second.recordBackupReference(claim), recorded);
    assert.throws(() => second.recordBackupReference({ ...claim, size: 124 }), /widersprüchlich/);
    first.recordFileIntent(stepFor(op.id));
    first.requireRecovery(op.id);
    first.close();
    first = await OrganizationOperations.open(root);
    assert.deepEqual(first.backupReference(op.id), recorded);
    assert.deepEqual(first.recordBackupReference(claim), recorded);
    assert.throws(() => first.finish(op.id, "rolled_back"), /Abschlussprüfung/);
    assert.equal(first.unresolved().state, "recovery_required");
  } finally {
    first.close();
    second.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("claims reject invalid metadata, unavailable operations and reuse of another operation's archive", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-invalid-"));
  const store = await OrganizationOperations.open(root);
  try {
    const creator = store.reserve("creator", "admin");
    assert.throws(() => store.recordBackupReference(claimFor(creator.id)), /nicht verfügbar/);
    assert.throws(() => store.backupReference(creator.id), /nicht gefunden/);
    store.finish(creator.id, "completed");
    const op = store.reserve("move", "admin");
    const claim = claimFor(op.id);
    for (const patch of [
      { operationId: "" }, { archiveId: "/backup.dump" }, { archiveId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" },
      { size: 0 }, { size: -1 }, { size: 1.5 }, { size: Number.MAX_SAFE_INTEGER + 1 },
      { sha256: "bad" }, { sha256: "AB".repeat(32) }
    ]) assert.throws(() => store.recordBackupReference({ ...claim, ...patch }), /Ungültige/);
    assert.throws(() => store.recordBackupReference({ ...claim, operationId: "missing" }), /nicht verfügbar/);
    assert.throws(() => store.backupReference("missing"), /nicht gefunden/);
    assert.equal(store.backupReference(op.id), null);
    assert.throws(() => store.recordBackupReference(claim), /Backup-Absicht fehlt/);
    const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
    try {
      db.prepare("INSERT INTO operations VALUES (?, 'move', 'admin', 'completed', 'time', 'time')").run("historic");
      db.prepare("INSERT INTO backup_references VALUES (?, ?, ?, ?, ?)").run("historic", claim.archiveId, claim.size, claim.sha256, "time");
      assert.throws(() => store.beginBackup(op.id, claim.archiveId), /nur vor Journal-Schritten/);
    } finally { db.close(); }
    claim.archiveId = randomUUID();
    store.beginBackup(op.id, claim.archiveId);
    store.recordBackupReference(claim);
    assert.throws(() => store.finish(op.id, "completed"), /Abschlussprüfung/);
    assert.deepEqual(store.backupReference(op.id).archiveId, claim.archiveId);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a new claim cannot be attached after a step or after recovery starts", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-order-"));
  const store = await OrganizationOperations.open(root);
  try {
    const op = store.reserve("move", "admin");
    store.recordFileIntent(stepFor(op.id));
    assert.throws(() => store.recordBackupReference(claimFor(op.id)), /nur vor Journal-Schritten/);
    assert.equal(store.backupReference(op.id), null);
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }

  const dbRoot = await mkdtemp(join(tmpdir(), "mapper-backup-db-order-"));
  const dbStore = await OrganizationOperations.open(dbRoot);
  try {
    const op = dbStore.reserve("move", "admin");
    dbStore.recordDatabaseIntent({
      id: "database", operationId: op.id, direction: "forward",
      changes: [{ field: { entity: "asset", id: "asset", column: "originalPath" }, before: "/old", after: "/new" }]
    });
    assert.throws(() => dbStore.recordBackupReference(claimFor(op.id)), /nur vor Journal-Schritten/);
    assert.equal(dbStore.backupReference(op.id), null);
  } finally { dbStore.close(); await rm(dbRoot, { recursive: true, force: true }); }

  const recoveryRoot = await mkdtemp(join(tmpdir(), "mapper-backup-recovery-"));
  const recovery = await OrganizationOperations.open(recoveryRoot);
  try {
    const op = recovery.reserve("move", "admin");
    recovery.requireRecovery(op.id);
    assert.throws(() => recovery.recordBackupReference(claimFor(op.id)), /nur vor Journal-Schritten/);
    assert.equal(recovery.backupReference(op.id), null);
  } finally { recovery.close(); await rm(recoveryRoot, { recursive: true, force: true }); }
});

test("backup insertion failure rolls back and old registers upgrade without invented claims", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-atomic-"));
  let store = await OrganizationOperations.open(root);
  const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
  try {
    const op = store.reserve("move", "admin");
    const claim = claimFor(op.id);
    store.beginBackup(op.id, claim.archiveId);
    db.exec("CREATE TRIGGER reject_backup BEFORE INSERT ON backup_references BEGIN SELECT RAISE(ABORT, 'injected backup failure'); END");
    assert.throws(() => store.recordBackupReference(claim), /injected backup failure/);
    assert.equal(store.backupReference(op.id), null);
    assert.equal(store.backupAttempt(op.id).state, "intent");
    assert.equal(store.unresolved().state, "running");
    db.exec("DROP TRIGGER reject_backup; DROP TABLE backup_references; DROP TABLE backup_attempts");
    store.close();
    store = await OrganizationOperations.open(root);
    assert.equal(store.backupReference(op.id), null);
    assert.equal(store.unresolved().id, op.id);
  } finally {
    db.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("backup intent insertion failure leaves no attempt or reference", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-begin-failure-"));
  const store = await OrganizationOperations.open(root);
  const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
  try {
    const op = store.reserve("move", "admin");
    const claim = claimFor(op.id);
    db.exec("CREATE TRIGGER reject_intent BEFORE INSERT ON backup_attempts BEGIN SELECT RAISE(ABORT, 'injected intent failure'); END");
    assert.throws(() => store.beginBackup(op.id, claim.archiveId), /injected intent failure/);
    assert.equal(store.backupAttempt(op.id), null);
    assert.equal(store.backupReference(op.id), null);
    assert.equal(store.unresolved().state, "running");
    db.exec("DROP TRIGGER reject_intent");
    assert.equal(store.beginBackup(op.id, claim.archiveId).state, "intent");
  } finally { db.close(); store.close(); await rm(root, { recursive: true, force: true }); }
});

test("backup failure atomically requires recovery and prevents steps or completion", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-failure-"));
  let store = await OrganizationOperations.open(root);
  const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
  try {
    const op = store.reserve("move", "admin");
    const claim = claimFor(op.id);
    store.beginBackup(op.id, claim.archiveId);
    db.exec("CREATE TRIGGER reject_state BEFORE UPDATE ON operations WHEN NEW.state = 'recovery_required' BEGIN SELECT RAISE(ABORT, 'injected state failure'); END");
    assert.throws(() => store.failBackup(op.id, claim.archiveId, "DUMP_FAILED"), /injected state failure/);
    assert.equal(store.backupAttempt(op.id).state, "intent");
    assert.equal(store.unresolved().state, "running");
    db.exec("DROP TRIGGER reject_state");
    const failed = store.failBackup(op.id, claim.archiveId, "DUMP_FAILED");
    assert.equal(failed.state, "failed");
    assert.equal(store.unresolved().state, "recovery_required");
    assert.deepEqual(store.failBackup(op.id, claim.archiveId, "DUMP_FAILED"), failed);
    assert.throws(() => store.failBackup(op.id, claim.archiveId, "OTHER"), /widersprüchlich/);
    store.close();
    store = await OrganizationOperations.open(root);
    assert.deepEqual(store.backupAttempt(op.id), failed);
    assert.throws(() => store.recordBackupReference(claim), /nur vor Journal-Schritten/);
    assert.throws(() => store.recordFileIntent({ ...stepFor(op.id), direction: "rollback" }), /Backup-Versuch/);
    assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
  } finally { db.close(); store.close(); await rm(root, { recursive: true, force: true }); }
});

test("backup reference and attempt confirmation are atomic on injected failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-confirmation-"));
  const store = await OrganizationOperations.open(root);
  const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
  try {
    const op = store.reserve("move", "admin");
    const claim = claimFor(op.id);
    store.beginBackup(op.id, claim.archiveId);
    db.exec("CREATE TRIGGER reject_confirmation BEFORE UPDATE ON backup_attempts WHEN NEW.state = 'recorded' BEGIN SELECT RAISE(ABORT, 'injected confirmation failure'); END");
    assert.throws(() => store.recordBackupReference(claim), /injected confirmation failure/);
    assert.equal(store.backupReference(op.id), null);
    assert.equal(store.backupAttempt(op.id).state, "intent");
    db.exec("DROP TRIGGER reject_confirmation");
    store.recordBackupReference(claim);
    assert.equal(store.backupAttempt(op.id).state, "recorded");
    db.prepare("DELETE FROM backup_references WHERE operation_id = ?").run(op.id);
    assert.throws(() => store.recordFileIntent(stepFor(op.id)), /unvollständig/);
    assert.throws(() => store.beginBackup(op.id, claim.archiveId), /unvollständig/);
    assert.throws(() => store.unresolvedStatus(), /unvollständig/);
  } finally { db.close(); store.close(); await rm(root, { recursive: true, force: true }); }
});

test("unresolved backup intent survives abrupt process termination and blocks new journal steps", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-intent-crash-"));
  const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
  const archiveId = randomUUID();
  try {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e",
      `const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
       const store = await OrganizationOperations.open(process.argv[1]);
       const op = store.reserve("move", "admin");
       store.beginBackup(op.id, process.argv[2]);
       process.exit(0);`, root, archiveId], { encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    const store = await OrganizationOperations.open(root);
    try {
      const op = store.unresolved();
      assert.equal(store.backupAttempt(op.id).state, "intent");
      assert.equal(store.backupAttempt(op.id).archiveId, archiveId);
      assert.equal(store.backupReference(op.id), null);
      assert.throws(() => store.recordFileIntent(stepFor(op.id)), /Backup-Versuch/);
      assert.throws(() => store.finish(op.id, "completed"), /Abschlussprüfung/);
    } finally { store.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("backup reference survives abrupt process termination", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-crash-"));
  const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
  const archiveId = randomUUID();
  try {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e",
      `const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
       const store = await OrganizationOperations.open(process.argv[1]);
       const op = store.reserve("move", "admin");
       store.beginBackup(op.id, process.argv[2]);
       store.recordBackupReference({ operationId: op.id, archiveId: process.argv[2], size: 123, sha256: "ab".repeat(32) });
       process.exit(0);`, root, archiveId], { encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    const store = await OrganizationOperations.open(root);
    try {
      const op = store.unresolved();
      assert.equal(store.backupReference(op.id).archiveId, archiveId);
      assert.equal(op.state, "running");
    } finally { store.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

for (const stage of ["after-intent", "after-partial", "after-write", "after-reference"]) {
  test(`simulated backup interruption ${stage} preserves journal and synthetic artifact`, async () => {
    const root = await mkdtemp(join(tmpdir(), "mapper-backup-stages-"));
    const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
    const archiveId = randomUUID();
    try {
      const child = spawnSync(process.execPath, ["--input-type=module", "-e",
        `const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
         const { writeFileSync, appendFileSync } = await import("node:fs");
         const { join } = await import("node:path");
         const { createHash } = await import("node:crypto");
         const store = await OrganizationOperations.open(process.argv[1]);
         const op = store.reserve("move", "admin");
         store.beginBackup(op.id, process.argv[2]);
         if (process.argv[3] === "after-intent") process.exit(0);
         const path = join(process.argv[1], "synthetic-backup");
         writeFileSync(path, "partial", { flag: "wx" });
         if (process.argv[3] === "after-partial") process.exit(0);
         appendFileSync(path, "-complete");
         if (process.argv[3] === "after-write") process.exit(0);
         const data = Buffer.from("partial-complete");
         store.recordBackupReference({ operationId: op.id, archiveId: process.argv[2], size: data.length, sha256: createHash("sha256").update(data).digest("hex") });
         process.exit(0);`, root, archiveId, stage], { encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      const store = await OrganizationOperations.open(root);
      try {
        const op = store.unresolved();
        const attempt = store.backupAttempt(op.id);
        assert.equal(attempt.state, stage === "after-reference" ? "recorded" : "intent");
        assert.equal(store.backupReference(op.id) !== null, stage === "after-reference");
        if (stage !== "after-reference") assert.throws(() => store.recordFileIntent(stepFor(op.id)), /Backup-Versuch/);
        assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
        const { readFile } = await import("node:fs/promises");
        if (stage === "after-intent") await assert.rejects(readFile(join(root, "synthetic-backup")), { code: "ENOENT" });
        else assert.equal(await readFile(join(root, "synthetic-backup"), "utf8"),
          stage === "after-partial" ? "partial" : "partial-complete");
      } finally { store.close(); }
    } finally { await rm(root, { recursive: true, force: true }); }
  });
}
