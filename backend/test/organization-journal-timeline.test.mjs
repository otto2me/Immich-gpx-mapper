import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { OrganizationOperations } from "../dist/organization-operations.js";

function file(operationId, id, direction = "forward") {
  return {
    id, operationId, assetId: "asset", albumIds: ["album"], direction,
    fileKind: "original", sourcePath: "/source", targetPath: "/target",
    sourceLibraryId: null, targetLibraryId: null, size: 2, sha256: "ab".repeat(32)
  };
}

function db(operationId, id, direction = "forward") {
  return {
    id, operationId, direction,
    changes: [{ field: { entity: "asset", id: "asset", column: "originalPath" }, before: "/source", after: "/target" }]
  };
}

test("timeline preserves mixed intent order, current states and idempotent retries across connections", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-timeline-"));
  let first = await OrganizationOperations.open(root);
  const second = await OrganizationOperations.open(root);
  try {
    const op = first.reserve("move", "admin");
    assert.deepEqual(first.journalTimeline(op.id), []);
    const f = file(op.id, "same-id");
    first.recordFileIntent(f);
    first.confirmFileStep(op.id, f.id);
    const d = db(op.id, "same-id");
    second.recordDatabaseIntent(d);
    second.confirmDatabaseStep(op.id, d.id);
    assert.equal(first.recordFileIntent(f).state, "confirmed");
    assert.equal(first.recordDatabaseIntent(d).state, "confirmed");
    first.requireRecovery(op.id);
    second.recordFileIntent(file(op.id, "rollback", "rollback"));
    first.close();
    first = await OrganizationOperations.open(root);
    const timeline = first.journalTimeline(op.id);
    assert.deepEqual(timeline.map(({ kind, step }) => [kind, step.id, step.direction, step.state]), [
      ["file", "same-id", "forward", "confirmed"],
      ["database", "same-id", "forward", "confirmed"],
      ["file", "rollback", "rollback", "intent"]
    ]);
    assert.throws(() => first.finish(op.id, "rolled_back"), /Abschlussprüfung/);
    assert.throws(() => first.journalTimeline("missing"), /nicht gefunden/);
  } finally {
    first.close();
    second.close();
    await rm(root, { recursive: true, force: true });
  }
});

for (const kind of ["file", "database"]) {
  test(`injected timeline failure rolls back ${kind} intent insertion`, async () => {
    const root = await mkdtemp(join(tmpdir(), "mapper-timeline-atomic-"));
    const store = await OrganizationOperations.open(root);
    const database = new DatabaseSync(join(root, "organization-operations.sqlite"));
    try {
      const op = store.reserve("move", "admin");
      database.exec("CREATE TRIGGER reject_timeline BEFORE INSERT ON step_timeline BEGIN SELECT RAISE(ABORT, 'injected timeline failure'); END");
      const create = () => kind === "file" ? store.recordFileIntent(file(op.id, "one")) : store.recordDatabaseIntent(db(op.id, "one"));
      assert.throws(create, /injected timeline failure/);
      assert.deepEqual(store.fileSteps(op.id), []);
      assert.deepEqual(store.databaseSteps(op.id), []);
      assert.deepEqual(store.journalTimeline(op.id), []);
      database.exec("DROP TRIGGER reject_timeline");
      create();
      assert.equal(store.journalTimeline(op.id).length, 1);
    } finally {
      database.close();
      store.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("legacy unsequenced steps remain available but block ordering and further intents", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-timeline-legacy-"));
  let store = await OrganizationOperations.open(root);
  try {
    const op = store.reserve("move", "admin");
    const f = file(op.id, "legacy");
    store.recordFileIntent(f);
    store.confirmFileStep(op.id, f.id);
    store.close();
    const old = new DatabaseSync(join(root, "organization-operations.sqlite"));
    try { old.exec("DROP TABLE step_timeline"); } finally { old.close(); }
    store = await OrganizationOperations.open(root);
    assert.equal(store.fileSteps(op.id)[0].id, "legacy");
    assert.equal(store.unresolved().id, op.id);
    assert.throws(() => store.journalTimeline(op.id), /Journalreihenfolge fehlt/);
    assert.throws(() => store.recordFileIntent(f), /Journalreihenfolge fehlt/);
    assert.throws(() => store.recordDatabaseIntent(db(op.id, "next")), /Journalreihenfolge fehlt/);
    assert.throws(() => store.finish(op.id, "completed"), /Abschlussprüfung/);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("mismatched timeline references cannot be used to manufacture a valid sequence", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-timeline-mismatch-"));
  const store = await OrganizationOperations.open(root);
  const database = new DatabaseSync(join(root, "organization-operations.sqlite"));
  try {
    const op = store.reserve("move", "admin");
    store.recordFileIntent(file(op.id, "step"));
    database.prepare("INSERT INTO operations VALUES (?, 'move', 'admin', 'completed', 'time', 'time')").run("other");
    database.prepare("UPDATE step_timeline SET operation_id = ? WHERE file_step_id = ?").run("other", "step");
    assert.throws(() => store.journalTimeline(op.id), /Journalreihenfolge fehlt/);
    assert.throws(() => store.journalTimeline("other"), /Journalreihenfolge fehlt/);
    assert.throws(() => store.recordFileIntent(file(op.id, "step")), /Journalreihenfolge fehlt/);
  } finally {
    database.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("an intent and its timeline entry both survive abrupt process termination", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-timeline-crash-"));
  const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
  try {
    const child = spawnSync(process.execPath, [
      "--input-type=module", "-e",
      `const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
       const store = await OrganizationOperations.open(process.argv[1]);
       const op = store.reserve("move", "admin");
       store.recordDatabaseIntent({...JSON.parse(process.argv[2]), operationId: op.id});
       process.exit(0);`,
      root, JSON.stringify(db("", "crash"))
    ], { encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    const store = await OrganizationOperations.open(root);
    try {
      const op = store.unresolved();
      const entries = store.journalTimeline(op.id);
      assert.equal(entries.length, 1);
      assert.equal(entries[0].kind, "database");
      assert.equal(entries[0].step.state, "intent");
    } finally { store.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});
