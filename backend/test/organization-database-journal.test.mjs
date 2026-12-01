import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { assessDatabaseEvidence } from "../dist/organization-database-evidence.js";

function dbIntent(operationId, id = "db-1") {
  return {
    id, operationId, direction: "forward",
    changes: [
      { field: { entity: "asset", id: "asset-1", column: "originalPath" }, before: "/old/photo", after: "/new/photo" },
      { field: { entity: "asset", id: "asset-1", column: "libraryId" }, before: null, after: "library-1" },
      { field: { entity: "asset_file", id: "file-1", column: "path" }, before: "/old/photo.xmp", after: "/new/photo.xmp" }
    ]
  };
}

function fileIntent(operationId) {
  return {
    id: "file-1", operationId, assetId: "asset-1", albumIds: ["album-1"],
    fileKind: "original", direction: "forward", sourcePath: "/old/photo", targetPath: "/new/photo",
    sourceLibraryId: null, targetLibraryId: "library-1", size: 10, sha256: "ab".repeat(32)
  };
}

test("database intents are durable, atomic, idempotent and block completion", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-db-journal-"));
  let first = await OrganizationOperations.open(root);
  const second = await OrganizationOperations.open(root);
  try {
    const op = first.reserve("move", "admin");
    const input = dbIntent(op.id);
    const recorded = first.recordDatabaseIntent(input);
    assert.equal(recorded.state, "intent");
    assert.deepEqual(second.recordDatabaseIntent({ ...input, changes: [...input.changes].reverse() }), recorded);
    assert.throws(() => second.recordDatabaseIntent({ ...input, changes: input.changes.slice(0, 2) }), /anderen Absicht/);
    assert.throws(() => second.recordDatabaseIntent(dbIntent(op.id, "db-2")), /UNIQUE/);
    assert.throws(() => second.recordFileIntent(fileIntent(op.id)), /Datenbankschritt.*ungeklärt/);
    assert.throws(() => second.finish(op.id, "completed"), /Abschlussprüfung/);
    assert.throws(() => second.finish(op.id, "rolled_back"), /Abschlussprüfung/);
    assert.throws(() => second.lockMapperRestore(), /gesperrt/);
    first.close();
    first = await OrganizationOperations.open(root);
    assert.deepEqual(first.databaseSteps(op.id), [recorded]);
    const observations = recorded.changes.map((change) => ({ field: change.field, result: { kind: "value", value: change.after } }));
    assert.equal(assessDatabaseEvidence(recorded.changes, observations).state, "after");
    assert.throws(() => first.markDatabaseStepNotApplied(op.id, input.id), /nicht verfügbar/);
    const confirmed = first.confirmDatabaseStep(op.id, input.id);
    assert.equal(confirmed.state, "confirmed");
    assert.ok(confirmed.resolvedAt);
    assert.deepEqual(second.confirmDatabaseStep(op.id, input.id), confirmed);
    assert.deepEqual(second.recordDatabaseIntent(input), confirmed);
    assert.throws(() => second.finish(op.id, "completed"), /Abschlussprüfung/);
    assert.equal(second.recordFileIntent(fileIntent(op.id)).state, "intent");
    assert.throws(() => first.recordDatabaseIntent(dbIntent(op.id, "db-2")), /Dateischritt.*ungeklärt/);
  } finally {
    first.close();
    second.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("recovery requires explicit database outcome and preserves failure details", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-db-recovery-"));
  const store = await OrganizationOperations.open(root);
  try {
    const op = store.reserve("move", "admin");
    const intent = dbIntent(op.id);
    store.recordDatabaseIntent(intent);
    assert.throws(() => store.recordDatabaseFailure(op.id, intent.id, "bad code"), /Ungültiger Fehlercode/);
    const failed = store.recordDatabaseFailure(op.id, intent.id, "COMMIT_UNKNOWN");
    assert.equal(failed.state, "intent");
    assert.equal(store.unresolved().state, "recovery_required");
    assert.deepEqual(store.recordDatabaseFailure(op.id, intent.id, "COMMIT_UNKNOWN"), failed);
    assert.throws(() => store.recordDatabaseFailure(op.id, intent.id, "OTHER"), /widersprüchlich/);
    assert.deepEqual(store.recordDatabaseIntent(intent), failed);
    assert.throws(() => store.recordDatabaseIntent(dbIntent(op.id, "next")), /nicht verfügbar/);
    const notApplied = store.markDatabaseStepNotApplied(op.id, intent.id);
    assert.equal(notApplied.state, "not_applied");
    assert.equal(notApplied.failureCode, "COMMIT_UNKNOWN");
    assert.deepEqual(store.markDatabaseStepNotApplied(op.id, intent.id), notApplied);
    assert.throws(() => store.confirmDatabaseStep(op.id, intent.id), /widersprüchlich/);
    const rollback = { ...dbIntent(op.id, "rollback"), direction: "rollback" };
    assert.equal(store.recordDatabaseIntent(rollback).state, "intent");
    store.confirmDatabaseStep(op.id, rollback.id);
    assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("invalid database intents are rejected without changing the operation", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-db-invalid-"));
  const store = await OrganizationOperations.open(root);
  try {
    const creator = store.reserve("creator", "admin");
    assert.throws(() => store.recordDatabaseIntent(dbIntent(creator.id)), /nicht verfügbar/);
    assert.throws(() => store.databaseSteps(creator.id), /nicht gefunden/);
    store.finish(creator.id, "completed");
    const op = store.reserve("move", "admin");
    const good = dbIntent(op.id);
    for (const patch of [
      { id: "" }, { direction: "bad" }, { changes: [] },
      { changes: [good.changes[0], good.changes[0]] },
      { changes: [{ ...good.changes[0], before: null }] },
      { changes: [{ ...good.changes[0], field: { ...good.changes[0].field, column: "checksum" } }] }
    ]) assert.throws(() => store.recordDatabaseIntent({ ...good, ...patch }), /Ungültig|ungültig|Doppelte/);
    assert.throws(() => store.recordDatabaseIntent(dbIntent("missing")), /nicht verfügbar/);
    assert.deepEqual(store.databaseSteps(op.id), []);
    assert.equal(store.unresolved().state, "running");
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("journal insertion and recovery error updates roll back together on injected failures", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-db-atomic-"));
  const store = await OrganizationOperations.open(root);
  const database = new DatabaseSync(join(root, "organization-operations.sqlite"));
  try {
    const op = store.reserve("move", "admin");
    database.exec("CREATE TRIGGER reject_db BEFORE INSERT ON database_steps BEGIN SELECT RAISE(ABORT, 'injected insert'); END");
    assert.throws(() => store.recordDatabaseIntent(dbIntent(op.id)), /injected insert/);
    assert.deepEqual(store.databaseSteps(op.id), []);
    database.exec("DROP TRIGGER reject_db");
    store.recordDatabaseIntent(dbIntent(op.id));
    database.exec("CREATE TRIGGER reject_recovery BEFORE UPDATE ON operations WHEN NEW.state = 'recovery_required' BEGIN SELECT RAISE(ABORT, 'injected recovery'); END");
    assert.throws(() => store.recordDatabaseFailure(op.id, "db-1", "COMMIT_UNKNOWN"), /injected recovery/);
    assert.equal(store.databaseSteps(op.id)[0].failureCode, null);
    assert.equal(store.unresolved().state, "running");
  } finally {
    database.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("upgrading a register preserves existing unresolved file steps", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-db-upgrade-"));
  let store = await OrganizationOperations.open(root);
  try {
    const op = store.reserve("move", "admin");
    const file = store.recordFileIntent(fileIntent(op.id));
    store.close();
    const old = new DatabaseSync(join(root, "organization-operations.sqlite"));
    try { old.exec("DROP TABLE database_steps"); } finally { old.close(); }
    store = await OrganizationOperations.open(root);
    assert.deepEqual(store.fileSteps(op.id), [file]);
    assert.deepEqual(store.databaseSteps(op.id), []);
    assert.throws(() => store.recordDatabaseIntent(dbIntent(op.id)), /Dateischritt.*ungeklärt/);
    assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("unconfirmed database intent survives abrupt process exit", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-db-crash-"));
  const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
  try {
    const child = spawnSync(process.execPath, [
      "--input-type=module", "-e",
      `const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
       const store = await OrganizationOperations.open(process.argv[1]);
       const op = store.reserve("move", "admin");
       store.recordDatabaseIntent({...JSON.parse(process.argv[2]), operationId: op.id});
       process.exit(0);`,
      root, JSON.stringify(dbIntent(""))
    ], { encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    const store = await OrganizationOperations.open(root);
    try {
      const op = store.unresolved();
      assert.equal(store.databaseSteps(op.id)[0].state, "intent");
      assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
      store.requireRecovery(op.id);
      store.markDatabaseStepNotApplied(op.id, "db-1");
      assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
    } finally { store.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

for (const stage of ["after-intent", "before-commit", "after-commit", "after-confirm"]) {
  test(`simulated external commit interruption ${stage} keeps journal unresolved`, async () => {
    const root = await mkdtemp(join(tmpdir(), "mapper-db-commit-crash-"));
    const fixturePath = join(root, "fixture.sqlite");
    const fixture = new DatabaseSync(fixturePath);
    fixture.exec("CREATE TABLE asset (id TEXT PRIMARY KEY, path TEXT NOT NULL); INSERT INTO asset VALUES ('asset-1', '/old/photo')");
    fixture.close();
    const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
    try {
      const child = spawnSync(process.execPath, [
        "--input-type=module", "-e",
        `import { DatabaseSync } from "node:sqlite";
         const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
         const [root, fixturePath, stage] = process.argv.slice(1);
         const store = await OrganizationOperations.open(root);
         const op = store.reserve("move", "admin");
         store.recordDatabaseIntent({
           id: "commit", operationId: op.id, direction: "forward",
           changes: [{ field: { entity: "asset", id: "asset-1", column: "originalPath" }, before: "/old/photo", after: "/new/photo" }]
         });
         if (stage === "after-intent") process.exit(0);
         const db = new DatabaseSync(fixturePath);
         db.exec("BEGIN; UPDATE asset SET path = '/new/photo' WHERE id = 'asset-1'");
         if (stage === "before-commit") process.exit(0);
         db.exec("COMMIT");
         if (stage === "after-commit") process.exit(0);
         store.confirmDatabaseStep(op.id, "commit");
         process.exit(0);`,
        root, fixturePath, stage
      ], { encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      const store = await OrganizationOperations.open(root);
      const external = new DatabaseSync(fixturePath);
      try {
        const op = store.unresolved();
        const step = store.databaseSteps(op.id)[0];
        const path = external.prepare("SELECT path FROM asset WHERE id = ?").get("asset-1").path;
        const evidence = assessDatabaseEvidence(step.changes, [
          { field: step.changes[0].field, result: { kind: "value", value: path } }
        ]);
        assert.equal(evidence.state, stage === "after-intent" || stage === "before-commit" ? "before" : "after");
        assert.equal(step.state, stage === "after-confirm" ? "confirmed" : "intent");
        assert.equal(op.state, "running");
        assert.throws(() => store.finish(op.id, "completed"), /Abschlussprüfung/);
        assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
      } finally {
        external.close();
        store.close();
      }
    } finally { await rm(root, { recursive: true, force: true }); }
  });
}
