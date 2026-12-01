import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { test } from "node:test";
import { authenticateImmichBackup } from "../dist/organization-backup-authentication.js";
import { encryptImmichBackup } from "../dist/organization-backup-encryption.js";

const passphrase = "synthetic-passphrase-only";
const fingerprint = (data) => ({ size: data.length, sha256: createHash("sha256").update(data).digest("hex") });

async function encryptedFixture() {
  const chunks = [];
  const output = new Writable({ write(chunk, _encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); } });
  await encryptImmichBackup(Readable.from([Buffer.alloc(2 * 1024 * 1024, 0x42)]), output, passphrase);
  return Buffer.concat(chunks);
}

test("authenticates synthetic encrypted backups without exposing plaintext or changing the file position", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-auth-"));
  const path = join(root, "fixture");
  const data = await encryptedFixture();
  await writeFile(path, data);
  const handle = await open(path, "r");
  try {
    const first = Buffer.alloc(3);
    await handle.read(first, 0, first.length, null);
    assert.equal(await authenticateImmichBackup(handle, fingerprint(data), passphrase), undefined);
    const next = Buffer.alloc(1);
    await handle.read(next, 0, 1, null);
    assert.equal(next[0], data[3]);
    await assert.rejects(authenticateImmichBackup(handle, fingerprint(data), "wrong-synthetic-passphrase"), /Passphrase.*beschädigt/);
    await assert.rejects(authenticateImmichBackup(handle, { ...fingerprint(data), sha256: "00".repeat(32) }, passphrase), /Prüfsumme/);
    await assert.rejects(authenticateImmichBackup(handle, { ...fingerprint(data), size: data.length - 1 }, passphrase), /Größe/);
    const abort = new AbortController();
    abort.abort(new Error("cancelled fixture"));
    await assert.rejects(authenticateImmichBackup(handle, fingerprint(data), passphrase, abort.signal), /cancelled fixture/);
  } finally { await handle.close(); await rm(root, { recursive: true, force: true }); }
});

test("rejects altered headers, ciphertext and tags even when the recorded hash matches the alteration", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-tampered-"));
  const path = join(root, "fixture");
  const data = await encryptedFixture();
  try {
    for (const index of [0, 40, data.length - 1]) {
      const tampered = Buffer.from(data);
      tampered[index] ^= 1;
      await writeFile(path, tampered);
      const handle = await open(path, "r");
      try {
        await assert.rejects(authenticateImmichBackup(handle, fingerprint(tampered), passphrase), /ungültig|gültig verschlüsselt|beschädigt/);
      } finally { await handle.close(); }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects a synthetic archive modified or truncated during authentication", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-auth-change-"));
  const path = join(root, "fixture");
  const data = await encryptedFixture();
  await writeFile(path, data);
  const handle = await open(path, "r");
  const writer = await open(path, "r+");
  try {
    let reads = 0;
    const changed = {
      stat: (...args) => handle.stat(...args),
      read: async (...args) => {
        const result = await handle.read(...args);
        if (++reads === 3) await writer.write(Buffer.from([data[36] ^ 1]), 0, 1, 36);
        return result;
      }
    };
    await assert.rejects(authenticateImmichBackup(changed, fingerprint(data), passphrase), /verändert|beschädigt|Prüfsumme/);
    await writeFile(path, data);
    reads = 0;
    const truncated = {
      stat: (...args) => handle.stat(...args),
      read: async (...args) => {
        const result = await handle.read(...args);
        if (++reads === 3) await writer.truncate(0);
        return result;
      }
    };
    await assert.rejects(authenticateImmichBackup(truncated, fingerprint(data), passphrase), /verkürzt|verändert|beschädigt/);
  } finally { await writer.close(); await handle.close(); await rm(root, { recursive: true, force: true }); }
});
