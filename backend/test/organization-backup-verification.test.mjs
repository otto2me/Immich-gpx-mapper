import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { test } from "node:test";
import { encryptImmichBackup } from "../dist/organization-backup-encryption.js";
import { verifyRecordedImmichBackup } from "../dist/organization-backup-verification.js";
import { OrganizationOperations } from "../dist/organization-operations.js";

const passphrase = "synthetic-passphrase-only";

test("checks encrypted synthetic artifact against its persisted journal reference without resolving the operation", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-verification-"));
  const store = await OrganizationOperations.open(root);
  const path = join(root, "fixture");
  try {
    const op = store.reserve("move", "admin");
    const archiveId = randomUUID();
    const chunks = [];
    const output = new Writable({ write(chunk, _encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); } });
    const fingerprint = await encryptImmichBackup(Readable.from([Buffer.alloc(1024 * 1024 + 8, 0x41)]), output, passphrase);
    await writeFile(path, Buffer.concat(chunks));
    const handle = await open(path, "r");
    try {
      await assert.rejects(verifyRecordedImmichBackup(store, op.id, handle, passphrase), /Backup-Absicht/);
      store.beginBackup(op.id, archiveId);
      await assert.rejects(verifyRecordedImmichBackup(store, op.id, handle, passphrase), /Backup-Absicht/);
      store.recordBackupReference({ operationId: op.id, archiveId, ...fingerprint });
      await verifyRecordedImmichBackup(store, op.id, handle, passphrase);
      await assert.rejects(verifyRecordedImmichBackup(store, op.id, handle, "wrong-synthetic-passphrase"), /Passphrase.*beschädigt/);
      await assert.rejects(verifyRecordedImmichBackup(store, "other", handle, passphrase), /Backup-Absicht/);
      assert.equal(store.backupAttempt(op.id).state, "recorded");
      assert.equal(store.unresolved().state, "running");
      assert.throws(() => store.finish(op.id, "completed"), /Abschlussprüfung/);
      let reads = 0;
      const stateChange = {
        stat: (...args) => handle.stat(...args),
        read: async (...args) => {
          const result = await handle.read(...args);
          if (++reads === 3) store.requireRecovery(op.id);
          return result;
        }
      };
      await assert.rejects(verifyRecordedImmichBackup(store, op.id, stateChange, passphrase), /Zustand.*verändert/);
      assert.equal(store.unresolved().state, "recovery_required");
      await verifyRecordedImmichBackup(store, op.id, handle, passphrase);
    } finally { await handle.close(); }
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});
