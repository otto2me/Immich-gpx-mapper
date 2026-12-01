import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verifyBackupIntegrity } from "../dist/organization-backup-integrity.js";

const fingerprint = (data) => ({ size: data.length, sha256: createHash("sha256").update(data).digest("hex") });

test("checks synthetic backups in chunks without changing the caller's file position or closing it", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-integrity-"));
  const path = join(root, "fixture");
  const data = Buffer.alloc(2 * 1024 * 1024 + 17, 0xa5);
  await writeFile(path, data);
  const handle = await open(path, "r");
  try {
    const first = Buffer.alloc(3);
    await handle.read(first, 0, first.length, null);
    await verifyBackupIntegrity(handle, fingerprint(data));
    const next = Buffer.alloc(1);
    assert.equal((await handle.read(next, 0, 1, null)).bytesRead, 1);
    assert.equal(next[0], data[3]);
    await assert.rejects(verifyBackupIntegrity(handle, { ...fingerprint(data), size: data.length + 1 }), /Größe/);
    await assert.rejects(verifyBackupIntegrity(handle, { ...fingerprint(data), sha256: "00".repeat(32) }), /Prüfsumme/);
  } finally { await handle.close(); await rm(root, { recursive: true, force: true }); }
});

test("rejects malformed fingerprints, non-regular files, closed handles and cancellation", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-invalid-"));
  const path = join(root, "fixture");
  const data = Buffer.from("fixture");
  await writeFile(path, data);
  const handle = await open(path, "r");
  try {
    for (const invalid of [null, {}, { size: 0, sha256: "ab".repeat(32) },
      { size: 7.5, sha256: "ab".repeat(32) }, { size: 7, sha256: "bad" }]) {
      await assert.rejects(verifyBackupIntegrity(handle, invalid), /Fingerabdruck/);
    }
    const controller = new AbortController();
    controller.abort(new Error("cancelled fixture"));
    await assert.rejects(verifyBackupIntegrity(handle, fingerprint(data), controller.signal), /cancelled fixture/);
    await handle.close();
    await assert.rejects(verifyBackupIntegrity(handle, fingerprint(data)), /closed|EBADF/i);
    if (process.platform !== "win32") {
      const directory = await open(root, "r");
      try { await assert.rejects(verifyBackupIntegrity(directory, fingerprint(data)), /reguläre Datei/); }
      finally { await directory.close(); }
    }
  } finally { await handle.close(); await rm(root, { recursive: true, force: true }); }
});

test("refuses backups changed or truncated during reading, and aborts in-flight checks", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-changing-"));
  const path = join(root, "fixture");
  const data = Buffer.alloc(2 * 1024 * 1024, 0x31);
  await writeFile(path, data);
  const handle = await open(path, "r");
  const writer = await open(path, "r+");
  try {
    let injected = false;
    const changed = {
      stat: (...args) => handle.stat(...args),
      read: async (...args) => {
        const result = await handle.read(...args);
        if (!injected) {
          injected = true;
          await writer.write(Buffer.from("x"), 0, 1, 0);
        }
        return result;
      }
    };
    await assert.rejects(verifyBackupIntegrity(changed, fingerprint(data)), /verändert|Prüfsumme/);
    await writeFile(path, data);
    injected = false;
    const truncated = {
      stat: (...args) => handle.stat(...args),
      read: async (...args) => {
        const result = await handle.read(...args);
        if (!injected) {
          injected = true;
          await writer.truncate(0);
        }
        return result;
      }
    };
    await assert.rejects(verifyBackupIntegrity(truncated, fingerprint(data)), /verkürzt|verändert/);
    await writeFile(path, data);
    const controller = new AbortController();
    const cancelled = {
      stat: (...args) => handle.stat(...args),
      read: async (...args) => {
        const result = await handle.read(...args);
        controller.abort(new Error("cancelled during check"));
        return result;
      }
    };
    await assert.rejects(verifyBackupIntegrity(cancelled, fingerprint(data), controller.signal), /cancelled during check/);
  } finally { await writer.close(); await handle.close(); await rm(root, { recursive: true, force: true }); }
});
