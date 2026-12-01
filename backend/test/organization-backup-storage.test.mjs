import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, open, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { storeEncryptedImmichBackup } from "../dist/organization-backup-storage.js";
import { verifyRecordedImmichBackup } from "../dist/organization-backup-verification.js";
import { startPostgresDump } from "../dist/organization-postgres-dump.js";

const passphrase = "synthetic-passphrase-only";
const linux = { skip: process.platform !== "linux" };
const sourceSuccess = async () => {};

test("backup storage refuses unsupported platforms before opening a journal attempt", { skip: process.platform === "linux" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-storage-"));
  const store = await OrganizationOperations.open(root);
  try {
    const op = store.reserve("move", "admin");
    await assert.rejects(storeEncryptedImmichBackup(store, op.id, null, Readable.from(["fixture"]), sourceSuccess, passphrase), /Linux/);
    assert.equal(store.backupAttempt(op.id), null);
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});

test("stores, syncs and authenticates a synthetic encrypted backup before recording its reference", linux, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-storage-"));
  const store = await OrganizationOperations.open(join(root, "journal"));
  const directory = await open(root, "r");
  try {
    const op = store.reserve("move", "admin");
    const plaintext = Buffer.from("synthetic database content");
    const reference = await storeEncryptedImmichBackup(store, op.id, directory, Readable.from([plaintext]), sourceSuccess, passphrase);
    assert.equal(store.backupAttempt(op.id).state, "recorded");
    assert.deepEqual(store.backupReference(op.id), reference);
    const filename = `${reference.archiveId}.immich-db`;
    const entries = await readdir(root);
    assert.ok(entries.includes(filename));
    assert.ok(!entries.some((name) => name.endsWith(".partial")));
    const archive = await readFile(join(root, filename));
    assert.ok(!archive.includes(plaintext));
    assert.equal((await stat(join(root, filename))).mode & 0o777, 0o600);
    const handle = await open(join(root, filename), "r");
    try { await verifyRecordedImmichBackup(store, op.id, handle, passphrase); }
    finally { await handle.close(); }
    assert.throws(() => store.finish(op.id, "completed"), /Abschlussprüfung/);
  } finally { await directory.close(); store.close(); await rm(root, { recursive: true, force: true }); }
});

test("input failure retains the partial artifact and atomically marks recovery", linux, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-storage-fail-"));
  const store = await OrganizationOperations.open(join(root, "journal"));
  const directory = await open(root, "r");
  try {
    const op = store.reserve("move", "admin");
    async function* input() { yield Buffer.from("partial synthetic content"); throw new Error("synthetic dump failed"); }
    await assert.rejects(storeEncryptedImmichBackup(store, op.id, directory, Readable.from(input()), sourceSuccess, passphrase), /synthetic dump failed/);
    const attempt = store.backupAttempt(op.id);
    assert.equal(attempt.state, "failed");
    assert.equal(attempt.failureCode, "BACKUP_STORAGE_FAILED");
    assert.equal(store.unresolved().state, "recovery_required");
    assert.ok((await readdir(root)).includes(`${attempt.archiveId}.partial`));
    assert.equal(store.backupReference(op.id), null);
  } finally { await directory.close(); store.close(); await rm(root, { recursive: true, force: true }); }
});

test("source exit, directory sync and journal failures preserve identifiable artifacts without recording success", linux, async () => {
  for (const stage of ["source", "sync", "reference"]) {
    const root = await mkdtemp(join(tmpdir(), "mapper-backup-storage-inject-"));
    const store = await OrganizationOperations.open(join(root, "journal"));
    const directory = await open(root, "r");
    const db = new DatabaseSync(join(root, "journal", "organization-operations.sqlite"));
    try {
      const op = store.reserve("move", "admin");
      if (stage === "reference") db.exec("CREATE TRIGGER reject_reference BEFORE INSERT ON backup_references BEGIN SELECT RAISE(ABORT, 'synthetic reference failure'); END");
      const target = stage === "sync"
        ? { fd: directory.fd, stat: (...args) => directory.stat(...args), sync: async () => { throw new Error("synthetic sync failure"); } }
        : directory;
      const sourceCheck = stage === "source" ? async () => { throw new Error("synthetic source failure"); } : sourceSuccess;
      await assert.rejects(storeEncryptedImmichBackup(store, op.id, target, Readable.from(["synthetic"]), sourceCheck, passphrase), /synthetic .* failure/);
      const attempt = store.backupAttempt(op.id);
      assert.equal(attempt.state, "failed");
      assert.equal(store.unresolved().state, "recovery_required");
      assert.equal(store.backupReference(op.id), null);
      const entries = await readdir(root);
      assert.equal(entries.includes(`${attempt.archiveId}.immich-db`), stage !== "source");
      assert.equal(entries.includes(`${attempt.archiveId}.partial`), stage !== "reference");
    } finally { db.close(); await directory.close(); store.close(); await rm(root, { recursive: true, force: true }); }
  }
});

test("never overwrites an existing final artifact and keeps failed attempt evidence", linux, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-collision-"));
  const store = await OrganizationOperations.open(join(root, "journal"));
  const directory = await open(root, "r");
  try {
    const op = store.reserve("move", "admin");
    const collision = Buffer.from("pre-existing synthetic artifact");
    const createCollision = async () => {
      const { archiveId } = store.backupAttempt(op.id);
      await writeFile(join(root, `${archiveId}.immich-db`), collision, { flag: "wx" });
    };
    await assert.rejects(storeEncryptedImmichBackup(store, op.id, directory, Readable.from(["synthetic"]),
      createCollision, passphrase), { code: "EEXIST" });
    const attempt = store.backupAttempt(op.id);
    assert.equal(attempt.state, "failed");
    assert.deepEqual(await readFile(join(root, `${attempt.archiveId}.immich-db`)), collision);
    assert.ok((await readdir(root)).includes(`${attempt.archiveId}.partial`));
    assert.equal(store.backupReference(op.id), null);
  } finally { await directory.close(); store.close(); await rm(root, { recursive: true, force: true }); }
});

test("cancellation during source exit wait fails closed without waiting for the source forever", linux, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-source-cancel-"));
  const store = await OrganizationOperations.open(join(root, "journal"));
  const directory = await open(root, "r");
  try {
    const op = store.reserve("move", "admin");
    const abort = new AbortController();
    const stalled = () => {
      abort.abort(new Error("synthetic cancellation"));
      return new Promise(() => {});
    };
    await assert.rejects(storeEncryptedImmichBackup(store, op.id, directory, Readable.from(["synthetic"]),
      stalled, passphrase, abort.signal), /synthetic cancellation/);
    assert.equal(store.backupAttempt(op.id).state, "failed");
    assert.equal(store.backupReference(op.id), null);
  } finally { await directory.close(); store.close(); await rm(root, { recursive: true, force: true }); }
});

test("records an archive only after the supervised synthetic dump process exits successfully", linux, async () => {
  for (const fail of [false, true]) {
    const root = await mkdtemp(join(tmpdir(), "mapper-backup-source-process-"));
    const store = await OrganizationOperations.open(join(root, "journal"));
    const directory = await open(root, "r");
    const config = {
      connection: { kind: "socket", directory: "/synthetic/socket" },
      port: 5432, database: "fixture_db", user: "fixture", passwordFile: "/synthetic/pgpass"
    };
    const dump = startPostgresDump(config, () => spawn(process.execPath, ["-e",
      `process.stdout.write("synthetic dump"); process.exitCode = ${fail ? "7" : "0"};`],
    { stdio: ["ignore", "pipe", "pipe"] }));
    try {
      const op = store.reserve("move", "admin");
      if (fail) {
        await assert.rejects(storeEncryptedImmichBackup(store, op.id, directory, dump.output, dump.requireSuccess, passphrase), /Exit: 7/);
        assert.equal(store.backupAttempt(op.id).state, "failed");
        assert.equal(store.backupReference(op.id), null);
      } else {
        const reference = await storeEncryptedImmichBackup(store, op.id, directory, dump.output, dump.requireSuccess, passphrase);
        assert.equal(store.backupAttempt(op.id).state, "recorded");
        assert.equal(store.backupReference(op.id).archiveId, reference.archiveId);
      }
    } finally { await dump.stop(); await directory.close(); store.close(); await rm(root, { recursive: true, force: true }); }
  }
});

for (const stage of ["after-intent", "after-write", "after-link", "after-unlink", "after-reference"]) {
  test(`storage process interruption ${stage} leaves recoverable evidence`, linux, async () => {
    const root = await mkdtemp(join(tmpdir(), "mapper-backup-storage-crash-"));
    const operationsUrl = new URL("../dist/organization-operations.js", import.meta.url).href;
    const storageUrl = new URL("../dist/organization-backup-storage.js", import.meta.url).href;
    try {
      const child = spawnSync(process.execPath, ["--input-type=module", "-e",
        `const { OrganizationOperations } = await import(${JSON.stringify(operationsUrl)});
         const { storeEncryptedImmichBackup } = await import(${JSON.stringify(storageUrl)});
         const { open } = await import("node:fs/promises");
         const { join } = await import("node:path");
         const { Readable } = await import("node:stream");
         const stage = process.argv[2];
         const store = await OrganizationOperations.open(join(process.argv[1], "journal"));
         const op = store.reserve("move", "admin");
         const dir = await open(process.argv[1], "r");
         let syncCount = 0;
         const wrapped = {
           fd: dir.fd, stat: (...args) => dir.stat(...args),
           sync: async () => { await dir.sync(); syncCount++;
             if (stage === "after-link" && syncCount === 1 || stage === "after-unlink" && syncCount === 2) process.exit(0);
           }
         };
         async function* input() { if (stage === "after-intent") process.exit(0); yield Buffer.from("synthetic backup"); }
         await storeEncryptedImmichBackup(store, op.id, wrapped, Readable.from(input()), async () => {
           if (stage === "after-write") process.exit(0);
         }, ${JSON.stringify(passphrase)});
         process.exit(0);`, root, stage], { encoding: "utf8", timeout: 30000 });
      assert.equal(child.status, 0, child.stderr || String(child.error));
      const store = await OrganizationOperations.open(join(root, "journal"));
      try {
        const op = store.unresolved();
        const attempt = store.backupAttempt(op.id);
        const entries = await readdir(root);
        assert.equal(attempt.state, stage === "after-reference" ? "recorded" : "intent");
        assert.equal(store.backupReference(op.id) !== null, stage === "after-reference");
        assert.equal(entries.includes(`${attempt.archiveId}.partial`),
          ["after-intent", "after-write", "after-link"].includes(stage));
        assert.equal(entries.includes(`${attempt.archiveId}.immich-db`),
          ["after-link", "after-unlink", "after-reference"].includes(stage));
        assert.throws(() => store.finish(op.id, "completed"), /Abschlussprüfung/);
      } finally { store.close(); }
    } finally { await rm(root, { recursive: true, force: true }); }
  });
}
