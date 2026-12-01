import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { storePostgresBackup } from "../dist/organization-postgres-backup.js";
import { startPostgresDump } from "../dist/organization-postgres-dump.js";

const linux = { skip: process.platform !== "linux" };
const config = {
  connection: { kind: "socket", directory: "/synthetic/socket" },
  port: 5432, database: "fixture", user: "fixture", passwordFile: "/synthetic/pgpass"
};
const passphrase = "synthetic-passphrase-only";

async function fixture(fn) {
  const root = await mkdtemp(join(tmpdir(), "mapper-postgres-backup-"));
  const operations = await OrganizationOperations.open(join(root, "journal"));
  const directory = await open(root, "r");
  try { await fn(operations, operations.reserve("move", "synthetic"), directory); }
  finally { await directory.close(); operations.close(); await rm(root, { recursive: true, force: true }); }
}

function syntheticDump(script, capture) {
  return (settings) => startPostgresDump(settings, (_command, _args, env) => {
    const child = spawn(process.execPath, ["-e", script], { env, stdio: ["ignore", "pipe", "pipe"] });
    capture(child);
    return child;
  });
}

test("does not start a dump after cancellation", async () => {
  const abort = new AbortController();
  abort.abort(new Error("synthetic cancellation"));
  let started = false;
  await assert.rejects(storePostgresBackup(null, "unused", null, config, passphrase, abort.signal, () => {
    started = true;
    throw new Error("unexpected start");
  }), /synthetic cancellation/);
  assert.equal(started, false);
});

test("records a successful supervised dump", linux, async () => {
  await fixture(async (operations, op, directory) => {
    let child;
    const start = syntheticDump('process.stdout.write("synthetic dump")', (value) => { child = value; });
    const reference = await storePostgresBackup(operations, op.id, directory, config, passphrase, undefined, start);
    assert.deepEqual(operations.backupReference(op.id), reference);
    assert.equal(operations.backupAttempt(op.id).state, "recorded");
    assert.equal(child.exitCode, 0);
  });
});

test("a failing dump after output requires recovery and is not recorded", linux, async () => {
  await fixture(async (operations, op, directory) => {
    let child;
    const start = syntheticDump('process.stdout.write("partial"); process.exitCode = 7', (value) => { child = value; });
    await assert.rejects(storePostgresBackup(operations, op.id, directory, config, passphrase, undefined, start), /Exit: 7/);
    assert.equal(child.exitCode, 7);
    assert.equal(operations.backupAttempt(op.id).state, "failed");
    assert.equal(operations.unresolved().state, "recovery_required");
    assert.equal(operations.backupReference(op.id), null);
  });
});

test("stops a started child when storage validation fails", linux, async () => {
  await fixture(async (operations, op, directory) => {
    let child;
    const start = syntheticDump("setInterval(() => {}, 1000)", (value) => { child = value; });
    await assert.rejects(storePostgresBackup(operations, op.id, directory, config, "short", undefined, start), /Passphrase/);
    assert.ok(child.exitCode !== null || child.signalCode !== null);
    assert.equal(operations.backupAttempt(op.id), null);
  });
});

test("cancellation stops the dump and leaves a failed journal attempt", linux, async () => {
  await fixture(async (operations, op, directory) => {
    let child;
    const abort = new AbortController();
    const start = syntheticDump('process.stdout.write("partial"); setInterval(() => {}, 1000)', (value) => {
      child = value;
      child.stdout.once("resume", () => abort.abort(new Error("synthetic cancellation")));
    });
    await assert.rejects(storePostgresBackup(operations, op.id, directory, config, passphrase, abort.signal, start),
      (error) => error.name === "AbortError" && error.cause?.message === "synthetic cancellation");
    assert.ok(child.exitCode !== null || child.signalCode !== null);
    assert.equal(operations.backupAttempt(op.id).state, "failed");
    assert.equal(operations.backupReference(op.id), null);
  });
});

test("preserves both source and process cleanup errors", linux, async () => {
  await fixture(async (operations, op, directory) => {
    const start = () => ({
      output: Readable.from(["synthetic"]),
      requireSuccess: async () => { throw new Error("synthetic source failure"); },
      stop: async () => { throw new Error("synthetic cleanup failure"); }
    });
    await assert.rejects(storePostgresBackup(operations, op.id, directory, config, passphrase, undefined, start), (error) =>
      error instanceof AggregateError &&
      error.errors.some((item) => item.message === "synthetic source failure") &&
      error.errors.some((item) => item.message === "synthetic cleanup failure"));
    assert.equal(operations.backupAttempt(op.id).state, "failed");
  });
});

test("cleanup failure blocks the operation even before backup intent", linux, async () => {
  await fixture(async (operations, op, directory) => {
    const start = () => ({
      output: Readable.from(["synthetic"]),
      requireSuccess: async () => {},
      stop: async () => { throw new Error("synthetic cleanup failure"); }
    });
    await assert.rejects(storePostgresBackup(operations, op.id, directory, config, "short", undefined, start), AggregateError);
    assert.equal(operations.backupAttempt(op.id), null);
    assert.equal(operations.unresolved().state, "recovery_required");
  });
});

test("cleanup failure after registration also blocks further progress", linux, async () => {
  await fixture(async (operations, op, directory) => {
    const start = () => ({
      output: Readable.from(["synthetic"]),
      requireSuccess: async () => {},
      stop: async () => { throw new Error("synthetic cleanup failure"); }
    });
    await assert.rejects(storePostgresBackup(operations, op.id, directory, config, passphrase, undefined, start), /cleanup failure/);
    assert.equal(operations.backupAttempt(op.id).state, "recorded");
    assert.equal(operations.unresolved().state, "recovery_required");
  });
});
