import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { OrganizationOperations } from "../dist/organization-operations.js";

test("operation reservation persists across reopen and excludes other connections until resolved", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-operations-"));
  let first = await OrganizationOperations.open(root);
  let second = await OrganizationOperations.open(root);
  try {
    assert.equal(first.unresolved(), null);
    assert.throws(() => first.reserve("move", "  "), /Initiator/);
    const reserved = first.reserve("move", "admin-1");
    assert.equal(reserved.state, "running");
    assert.deepEqual(second.unresolved(), reserved);
    assert.throws(() => second.reserve("creator", "admin-2"), /UNIQUE/);
    first.close();
    first = await OrganizationOperations.open(root);
    assert.deepEqual(first.unresolved(), reserved);
    const recovery = first.requireRecovery(reserved.id);
    assert.equal(recovery.state, "recovery_required");
    assert.throws(() => second.reserve("move", "admin-2"), /UNIQUE/);
    assert.deepEqual(second.requireRecovery(reserved.id), recovery);
    const rolledBack = second.finish(reserved.id, "rolled_back");
    assert.equal(rolledBack.state, "rolled_back");
    assert.deepEqual(first.finish(reserved.id, "rolled_back"), rolledBack);
    assert.throws(() => first.requireRecovery(reserved.id), /Zustandswechsel/);
    assert.equal(first.unresolved(), null);
    assert.equal(first.get(reserved.id).state, "rolled_back");
    assert.throws(() => first.finish(reserved.id, "completed"), /Zustandswechsel/);
    const next = second.reserve("creator", "admin-2");
    assert.equal(first.finish(next.id, "completed").state, "completed");
    assert.equal(second.unresolved(), null);
    assert.throws(() => first.finish("unknown", "completed"), /nicht gefunden/);
  } finally {
    first.close();
    second.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("an unresolved operation survives an abrupt process exit", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-operations-crash-"));
  const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
  try {
    const child = spawnSync(process.execPath, [
      "--input-type=module", "-e",
      `const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
       const store = await OrganizationOperations.open(process.argv[1]);
       store.reserve("move", "admin-1");
       process.exit(0);`,
      root
    ], { encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    const reopened = await OrganizationOperations.open(root);
    try {
      assert.equal(reopened.unresolved().state, "running");
      assert.throws(() => reopened.reserve("creator", "admin-2"), /UNIQUE/);
    } finally { reopened.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a restore database lock is released after a process exits abruptly", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-restore-lock-crash-"));
  const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
  try {
    const child = spawnSync(process.execPath, [
      "--input-type=module", "-e",
      `const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
       const store = await OrganizationOperations.open(process.argv[1]);
       store.lockMapperRestore();
       process.exit(0);`,
      root
    ], { encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    const reopened = await OrganizationOperations.open(root);
    try { assert.equal(reopened.reserve("move", "admin-1").state, "running"); }
    finally { reopened.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("empty creator recovery preserves its journal and audits the no-change closure durably", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-empty-creator-"));
  let operations = await OrganizationOperations.open(root);
  const id = "11111111-1111-4111-8111-111111111111";
  try {
    const active = operations.reserve("creator", "admin-1");
    operations.beginNativeCreator(active.id, id, "a".repeat(64), ["/photos"], ["Trip"]);
    assert.equal(operations.nativeCreatorRecovery(), null);
    assert.throws(() => operations.closeEmptyNativeCreator(active.id, "admin-1"), { statusCode: 409 });
    operations.requireRecovery(active.id);
    assert.deepEqual(operations.nativeCreatorRecovery(), {
      operationId: active.id, albumNames: ["Trip"], stepCount: 0, unconfirmedStepCount: 0,
      canCloseWithoutChanges: true, canCheckMissingAlbum: false, lastStep: null
    });
    assert.throws(() => operations.lockMapperRestore(), { statusCode: 409 });
    assert.equal(operations.closeEmptyNativeCreator(active.id, "admin-2").state, "rolled_back");
    operations.close();
    operations = await OrganizationOperations.open(root);
    assert.equal(operations.unresolved(), null);
    assert.equal(operations.get(active.id).state, "rolled_back");
    const db = new DatabaseSync(join(root, "organization-operations.sqlite"), { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT albums_json FROM creator_native_runs WHERE operation_id=?").get(active.id).albums_json, '["Trip"]');
      assert.equal(db.prepare("SELECT closed_by FROM creator_native_empty_closures WHERE operation_id=?").get(active.id).closed_by, "admin-2");
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    } finally { db.close(); }
    const next = operations.reserve("creator", "admin-1");
    operations.requireRecovery(next.id);
    assert.throws(() => operations.closeEmptyNativeCreator(active.id, "admin-2"), { statusCode: 409 });
    assert.equal(operations.unresolved().id, next.id);
    operations.closeEmptyNativeCreator(next.id, "admin-1");
    const move = operations.reserve("move", "admin-1");
    operations.requireRecovery(move.id);
    assert.equal(operations.nativeCreatorRecovery(), null);
    assert.throws(() => operations.closeEmptyNativeCreator(move.id, "admin-1"), { statusCode: 409 });
  } finally { operations.close(); await rm(root, { recursive: true, force: true }); }
});

test("creator recovery refuses both confirmed and uncertain writes and mixed journals", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-written-creator-"));
  const operations = await OrganizationOperations.open(root);
  try {
    const active = operations.reserve("creator", "admin-1");
    operations.beginNativeCreator(active.id, "profile", "a".repeat(64), ["/photos"], ["Trip"]);
    const step = operations.beginNativeCreatorStep(active.id, "POST", "/api/albums", { albumName: "Trip" });
    operations.requireRecovery(active.id);
    for (const confirmed of [false, true]) {
      if (confirmed) operations.confirmNativeCreatorStep(active.id, step, { albumId: "album" });
      const diagnosis = operations.nativeCreatorRecovery();
      assert.equal(diagnosis.stepCount, 1);
      assert.equal(diagnosis.unconfirmedStepCount, confirmed ? 0 : 1);
      assert.equal(diagnosis.lastStep.confirmed, confirmed);
      assert.equal(diagnosis.canCloseWithoutChanges, false);
      assert.throws(() => operations.closeEmptyNativeCreator(active.id, "admin-1"), { statusCode: 409 });
      assert.equal(operations.unresolved().id, active.id);
    }
    const mixedRoot = join(root, "mixed"), mixed = await OrganizationOperations.open(mixedRoot);
    try {
      const current = mixed.reserve("creator", "admin-1");
      mixed.beginNativeCreator(current.id, "profile", "a".repeat(64), ["/photos"], ["Trip"]);
      mixed.requireRecovery(current.id);
      const db = new DatabaseSync(join(mixedRoot, "organization-operations.sqlite"));
      try {
        db.prepare(`INSERT INTO backup_attempts(operation_id,archive_id,state,created_at)
          VALUES(?,?,'intent',?)`).run(current.id, "11111111-1111-4111-8111-111111111111", new Date().toISOString());
      } finally { db.close(); }
      assert.equal(mixed.nativeCreatorRecovery().stepCount, 0);
      assert.equal(mixed.nativeCreatorRecovery().canCloseWithoutChanges, false);
      assert.throws(() => mixed.closeEmptyNativeCreator(current.id, "admin-1"), { statusCode: 409 });
    } finally { mixed.close(); }
  } finally { operations.close(); await rm(root, { recursive: true, force: true }); }
});

test("missing-album closure preserves the unconfirmed step and records account, target and actor durably", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-missing-album-"));
  let operations = await OrganizationOperations.open(root);
  try {
    const active = operations.reserve("creator", "admin-1");
    operations.beginNativeCreator(active.id, "profile", "a".repeat(64), ["/photos"], ["Trip"]);
    const step = operations.beginNativeCreatorStep(active.id, "POST", "/api/albums", { albumName: "Trip" });
    operations.requireRecovery(active.id);
    const creation = operations.unconfirmedNativeAlbumCreation(active.id);
    assert.deepEqual(creation, { stepId: step, albumName: "Trip" });
    assert.throws(() => operations.closeMissingNativeAlbum(active.id, { ...creation, stepId: "other" }, "owner", "admin-2"), { statusCode: 409 });
    assert.throws(() => operations.closeMissingNativeAlbum(active.id, { ...creation, albumName: "Other" }, "owner", "admin-2"), { statusCode: 409 });
    operations.closeMissingNativeAlbum(active.id, creation, "owner", "admin-2");
    operations.close();
    operations = await OrganizationOperations.open(root);
    assert.equal(operations.unresolved(), null);
    assert.equal(operations.get(active.id).state, "rolled_back");
    const db = new DatabaseSync(join(root, "organization-operations.sqlite"), { readOnly: true });
    try {
      const audit = db.prepare("SELECT * FROM creator_native_missing_album_closures WHERE operation_id=?").get(active.id);
      assert.equal(audit.step_id, step);
      assert.equal(audit.album_name, "Trip");
      assert.equal(audit.immich_owner_id, "owner");
      assert.equal(audit.closed_by, "admin-2");
      assert.equal(audit.same_account_confirmed, 1);
      assert.ok(Number.isFinite(Date.parse(audit.checked_at)));
      const original = db.prepare("SELECT * FROM creator_native_steps WHERE id=?").get(step);
      assert.equal(original.confirmed_at, null);
      assert.equal(original.result_json, null);
      assert.equal(original.body_json, '{"albumName":"Trip"}');
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    } finally { db.close(); }
    assert.throws(() => operations.closeMissingNativeAlbum(active.id, creation, "owner", "admin-2"), { statusCode: 409 });
  } finally { operations.close(); await rm(root, { recursive: true, force: true }); }
});

test("missing-album recovery rejects assigned assets, other targets, extra steps and mixed journals", async () => {
  for (const shape of ["assets", "name", "extra", "confirmed", "mixed", "path"]) {
    const root = await mkdtemp(join(tmpdir(), "mapper-missing-album-blocked-"));
    const operations = await OrganizationOperations.open(root);
    try {
      const active = operations.reserve("creator", "admin-1");
      operations.beginNativeCreator(active.id, "profile", "a".repeat(64), ["/photos"], ["Trip"]);
      const step = operations.beginNativeCreatorStep(active.id, "POST", shape === "path" ? "/api/albums/other" : "/api/albums",
        { albumName: shape === "name" ? "Other" : "Trip", ...(shape === "assets" ? { assetIds: ["asset"] } : {}) });
      if (shape === "confirmed" || shape === "extra") operations.confirmNativeCreatorStep(active.id, step, { id: "album" });
      if (shape === "extra") operations.beginNativeCreatorStep(active.id, "PUT", "/api/albums/album/assets", { ids: ["asset"] });
      operations.requireRecovery(active.id);
      if (shape === "mixed") {
        const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
        try { db.prepare("INSERT INTO backup_attempts(operation_id,archive_id,state,created_at) VALUES(?,?,'intent',?)")
          .run(active.id, "11111111-1111-4111-8111-111111111111", new Date().toISOString()); }
        finally { db.close(); }
      }
      assert.equal(operations.nativeCreatorRecovery().canCheckMissingAlbum, false, shape);
      assert.throws(() => operations.unconfirmedNativeAlbumCreation(active.id), { statusCode: 409 });
      assert.throws(() => operations.closeMissingNativeAlbum(active.id, { stepId: step, albumName: "Trip" }, "owner", "admin-2"), { statusCode: 409 });
      assert.equal(operations.unresolved().id, active.id);
    } finally { operations.close(); await rm(root, { recursive: true, force: true }); }
  }
});
