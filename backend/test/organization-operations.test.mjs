import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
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
