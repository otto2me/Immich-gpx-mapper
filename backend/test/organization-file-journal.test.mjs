import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { OrganizationOperations } from "../dist/organization-operations.js";

function intent(operationId, id = "step-1") {
  return {
    id, operationId, assetId: "asset-1", albumIds: ["album-b", "album-a"],
    fileKind: "original", direction: "forward", sourcePath: "/source/photo.jpg",
    targetPath: "/target/photo.jpg", sourceLibraryId: null, targetLibraryId: "library-1",
    size: 42, sha256: "ab".repeat(32)
  };
}

test("file intents are durable, serialized, idempotent and block premature completion", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-journal-"));
  const first = await OrganizationOperations.open(root);
  const second = await OrganizationOperations.open(root);
  try {
    const op = first.reserve("move", "admin");
    const input = intent(op.id);
    const initial = first.recordFileIntent(input);
    assert.equal(initial.state, "intent");
    assert.equal(initial.resolvedAt, null);
    assert.deepEqual(initial.albumIds, ["album-a", "album-b"]);
    assert.deepEqual(second.recordFileIntent({ ...input, albumIds: ["album-a", "album-b"] }), initial);
    assert.throws(() => second.recordFileIntent({ ...input, size: 43 }), /anderen Absicht/);
    assert.throws(() => second.recordFileIntent(intent(op.id, "step-2")), /UNIQUE/);
    assert.throws(() => second.finish(op.id, "completed"), /Abschlussprüfung/);
    assert.throws(() => second.finish(op.id, "rolled_back"), /Abschlussprüfung/);
    assert.throws(() => second.lockMapperRestore(), /gesperrt/);
    assert.throws(() => second.reserve("creator", "admin"), /UNIQUE/);
    assert.throws(() => second.markFileStepNotApplied(op.id, input.id), /nicht verfügbar/);
    const confirmed = second.confirmFileStep(op.id, input.id);
    assert.equal(confirmed.state, "confirmed");
    assert.ok(confirmed.resolvedAt);
    assert.deepEqual(first.confirmFileStep(op.id, input.id), confirmed);
    assert.deepEqual(first.recordFileIntent(input), confirmed);
    assert.throws(() => first.confirmFileStep(op.id, "missing"), /nicht gefunden/);
    const next = first.recordFileIntent({ ...intent(op.id, "step-2"), fileKind: "sidecar" });
    assert.equal(next.state, "intent");
    assert.deepEqual(second.fileSteps(op.id).map((step) => step.id), ["step-1", "step-2"]);
    second.confirmFileStep(op.id, "step-2");
    assert.throws(() => first.finish(op.id, "completed"), /Abschlussprüfung/);
    assert.equal(first.unresolved().id, op.id);
  } finally {
    first.close();
    second.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("recovery requires explicit resolution and preserves distinct not-applied outcomes", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-recovery-"));
  const store = await OrganizationOperations.open(root);
  try {
    const op = store.reserve("move", "admin");
    store.recordFileIntent(intent(op.id));
    store.requireRecovery(op.id);
    assert.equal(store.recordFileIntent(intent(op.id)).state, "intent");
    assert.throws(() => store.recordFileIntent(intent(op.id, "step-2")), /nicht verfügbar/);
    const notApplied = store.markFileStepNotApplied(op.id, "step-1");
    assert.equal(notApplied.state, "not_applied");
    assert.ok(notApplied.resolvedAt);
    assert.deepEqual(store.markFileStepNotApplied(op.id, "step-1"), notApplied);
    assert.throws(() => store.confirmFileStep(op.id, "step-1"), /widersprüchlich/);
    const rollback = {
      ...intent(op.id, "rollback-1"), direction: "rollback",
      sourcePath: "/target/photo.jpg", targetPath: "/source/photo.jpg",
      sourceLibraryId: "library-1", targetLibraryId: null
    };
    assert.equal(store.recordFileIntent(rollback).state, "intent");
    assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
    store.confirmFileStep(op.id, rollback.id);
    assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
    assert.deepEqual(store.fileSteps(op.id).map((step) => step.state), ["not_applied", "confirmed"]);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a recorded file error atomically requires recovery and retains its reason", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-failure-"));
  let first = await OrganizationOperations.open(root);
  const second = await OrganizationOperations.open(root);
  try {
    const op = first.reserve("move", "admin");
    const input = intent(op.id);
    first.recordFileIntent(input);
    assert.throws(() => first.recordFileFailure(op.id, input.id, "bad code"), /Ungültiger Fehlercode/);
    assert.throws(() => first.recordFileFailure(op.id, "missing", "RENAME_FAILED"), /nicht gefunden/);
    assert.equal(second.unresolved().state, "running");
    const failed = first.recordFileFailure(op.id, input.id, "RENAME_FAILED");
    assert.equal(failed.state, "intent");
    assert.equal(failed.failureCode, "RENAME_FAILED");
    assert.ok(failed.failedAt);
    assert.equal(second.unresolved().state, "recovery_required");
    assert.deepEqual(second.recordFileFailure(op.id, input.id, "RENAME_FAILED"), failed);
    assert.throws(() => second.recordFileFailure(op.id, input.id, "COPY_FAILED"), /widersprüchlich/);
    first.close();
    first = await OrganizationOperations.open(root);
    assert.deepEqual(first.fileSteps(op.id), [failed]);
    const resolved = first.markFileStepNotApplied(op.id, input.id);
    assert.equal(resolved.failureCode, "RENAME_FAILED");
    assert.equal(resolved.failedAt, failed.failedAt);
    assert.throws(() => first.recordFileFailure(op.id, input.id, "RENAME_FAILED"), /bereits geklärt/);
    assert.throws(() => first.finish(op.id, "rolled_back"), /Abschlussprüfung/);
  } finally {
    first.close();
    second.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("failure recording rolls back both writes if recovery transition fails", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-atomic-"));
  const store = await OrganizationOperations.open(root);
  const database = new DatabaseSync(join(root, "organization-operations.sqlite"));
  try {
    const op = store.reserve("move", "admin");
    store.recordFileIntent(intent(op.id));
    database.exec(`
      CREATE TRIGGER reject_recovery BEFORE UPDATE ON operations
      WHEN NEW.state = 'recovery_required'
      BEGIN SELECT RAISE(ABORT, 'injected recovery failure'); END;
    `);
    assert.throws(() => store.recordFileFailure(op.id, "step-1", "RENAME_FAILED"), /injected recovery failure/);
    assert.equal(store.unresolved().state, "running");
    assert.equal(store.fileSteps(op.id)[0].failureCode, null);
    assert.equal(store.fileSteps(op.id)[0].failedAt, null);
    database.exec("DROP TRIGGER reject_recovery");
    assert.equal(store.recordFileFailure(op.id, "step-1", "RENAME_FAILED").failureCode, "RENAME_FAILED");
    assert.equal(store.unresolved().state, "recovery_required");
  } finally {
    database.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("invalid intents and non-move operations are rejected without writing", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-invalid-"));
  const store = await OrganizationOperations.open(root);
  try {
    const creator = store.reserve("creator", "admin");
    assert.throws(() => store.recordFileIntent(intent(creator.id)), /nicht verfügbar/);
    assert.throws(() => store.fileSteps(creator.id), /nicht gefunden/);
    store.finish(creator.id, "completed");
    const op = store.reserve("move", "admin");
    const good = intent(op.id);
    const invalid = [
      { albumIds: [] }, { albumIds: ["x", "x"] }, { assetId: "" },
      { sourcePath: "/target/photo.jpg" }, { targetPath: "bad\0path" },
      { direction: "unknown" }, { fileKind: "unknown" }, { size: -1 },
      { size: Number.MAX_SAFE_INTEGER + 1 }, { sha256: "z".repeat(64) },
      { targetLibraryId: "" }
    ];
    for (const fields of invalid) assert.throws(() => store.recordFileIntent({ ...good, ...fields }), /Ungültige/);
    assert.deepEqual(store.fileSteps(op.id), []);
    assert.throws(() => store.recordFileIntent(intent("missing")), /nicht verfügbar/);
    assert.throws(() => store.fileSteps("missing"), /nicht gefunden/);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("existing operations registers are extended without changing unresolved operations", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-legacy-"));
  const database = new DatabaseSync(join(root, "organization-operations.sqlite"));
  try {
    database.exec(`
      CREATE TABLE operations (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, initiator_id TEXT NOT NULL,
        state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO operations VALUES ('existing', 'move', 'admin', 'recovery_required', 'old', 'old');
    `);
  } finally { database.close(); }
  try {
    const store = await OrganizationOperations.open(root);
    try {
      assert.equal(store.unresolved().id, "existing");
      assert.deepEqual(store.fileSteps("existing"), []);
      assert.throws(() => store.reserve("creator", "admin"), /UNIQUE/);
      assert.equal(store.recordFileIntent({ ...intent("existing"), direction: "rollback" }).state, "intent");
      assert.throws(() => store.finish("existing", "rolled_back"), /Abschlussprüfung/);
    } finally { store.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("an unconfirmed intent survives abrupt process exit and remains fail-closed", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-crash-"));
  const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
  try {
    const child = spawnSync(process.execPath, [
      "--input-type=module", "-e",
      `const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
       const store = await OrganizationOperations.open(process.argv[1]);
       const op = store.reserve("move", "admin");
       store.recordFileIntent(JSON.parse(process.argv[2]).reduce((o, [k, v]) => ({...o, [k]: v}), {operationId: op.id}));
       process.exit(0);`,
      root, JSON.stringify(Object.entries(intent("", "crash-step")).filter(([key]) => key !== "operationId"))
    ], { encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    const store = await OrganizationOperations.open(root);
    try {
      const op = store.unresolved();
      assert.equal(store.fileSteps(op.id)[0].state, "intent");
      assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
      store.requireRecovery(op.id);
      store.markFileStepNotApplied(op.id, "crash-step");
      assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
    } finally { store.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

for (const stage of ["before-intent", "after-intent", "after-rename", "after-confirm"]) {
  test(`simulated process exit ${stage} preserves journal and synthetic file evidence`, async () => {
    const root = await mkdtemp(join(tmpdir(), "mapper-file-stages-"));
    const source = join(root, "source.bin");
    const target = join(root, "target.bin");
    const data = Buffer.from("synthetic photo data");
    const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
    try {
      await writeFile(source, data);
      const child = spawnSync(process.execPath, [
        "--input-type=module", "-e",
        `import { renameSync } from "node:fs";
         import { createHash } from "node:crypto";
         const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
         const [root, source, target, stage] = process.argv.slice(1);
         const store = await OrganizationOperations.open(root);
         const op = store.reserve("move", "admin");
         if (stage === "before-intent") process.exit(0);
         store.recordFileIntent({
           id: "step", operationId: op.id, assetId: "asset", albumIds: ["album"],
           fileKind: "original", direction: "forward", sourcePath: source, targetPath: target,
           sourceLibraryId: null, targetLibraryId: null, size: ${data.length},
           sha256: createHash("sha256").update(${JSON.stringify(data.toString())}).digest("hex")
         });
         if (stage === "after-intent") process.exit(0);
         renameSync(source, target);
         if (stage === "after-rename") process.exit(0);
         store.confirmFileStep(op.id, "step");
         process.exit(0);`,
        root, source, target, stage
      ], { encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      const store = await OrganizationOperations.open(root);
      try {
        const op = store.unresolved();
        assert.equal(op.state, "running");
        const steps = store.fileSteps(op.id);
        assert.equal(steps.length, stage === "before-intent" ? 0 : 1);
        if (steps.length) {
          assert.equal(steps[0].state, stage === "after-confirm" ? "confirmed" : "intent");
          assert.throws(() => store.finish(op.id, "rolled_back"), /Abschlussprüfung/);
        }
        if (stage === "before-intent" || stage === "after-intent") {
          assert.deepEqual(await readFile(source), data);
          await assert.rejects(readFile(target), { code: "ENOENT" });
        } else {
          await assert.rejects(readFile(source), { code: "ENOENT" });
          assert.deepEqual(await readFile(target), data);
        }
      } finally { store.close(); }
    } finally { await rm(root, { recursive: true, force: true }); }
  });
}
