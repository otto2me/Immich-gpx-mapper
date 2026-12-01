import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { test } from "node:test";
import { createBackupDecipher, createImmichBackupDecipher } from "../dist/crypto.js";
import { encryptImmichBackup } from "../dist/organization-backup-encryption.js";

const passphrase = "synthetic-passphrase-only";

function collector() {
  const chunks = [];
  return {
    chunks,
    stream: new Writable({
      write(chunk, _encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); }
    })
  };
}

function decrypt(data, password) {
  const decipher = createImmichBackupDecipher(data.subarray(0, 36), password);
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(36, -16)), decipher.final()]);
}

test("streams synthetic data with authenticated encryption and reports ciphertext fingerprint", async () => {
  const data = Buffer.alloc(2 * 1024 * 1024 + 19, 0x5a);
  const first = collector();
  const result = await encryptImmichBackup(Readable.from([data.subarray(0, 123), data.subarray(123)]), first.stream, passphrase);
  const encrypted = Buffer.concat(first.chunks);
  assert.equal(encrypted.subarray(0, 8).toString(), "IMGDBB01");
  assert.equal(result.size, encrypted.length);
  assert.equal(result.size, data.length + 36 + 16);
  assert.equal(result.sha256, createHash("sha256").update(encrypted).digest("hex"));
  assert.deepEqual(decrypt(encrypted, passphrase), data);
  assert.throws(() => decrypt(encrypted, "wrong-synthetic-passphrase"));
  const tampered = Buffer.from(encrypted);
  tampered[40] ^= 1;
  assert.throws(() => decrypt(tampered, passphrase));
  assert.throws(() => createBackupDecipher(encrypted.subarray(0, 36), passphrase), /nicht gültig/);
  const second = collector();
  await encryptImmichBackup(Readable.from([data]), second.stream, passphrase);
  assert.notDeepEqual(Buffer.concat(second.chunks), encrypted);
});

test("rejects empty input, short passphrases, stream failures and cancellation", async () => {
  await assert.rejects(encryptImmichBackup(Readable.from([]), collector().stream, passphrase), /keine Daten/);
  await assert.rejects(encryptImmichBackup(Readable.from(["data"]), collector().stream, "short"), /Passphrase/);
  async function* brokenInput() {
    yield Buffer.from("partial");
    throw new Error("synthetic input failed");
  }
  await assert.rejects(encryptImmichBackup(Readable.from(brokenInput()), collector().stream, passphrase), /synthetic input failed/);
  const brokenOutput = new Writable({ write(_chunk, _encoding, callback) { callback(new Error("synthetic output failed")); } });
  await assert.rejects(encryptImmichBackup(Readable.from(["data"]), brokenOutput, passphrase), /synthetic output failed/);
  const abort = new AbortController();
  abort.abort(new Error("cancelled fixture"));
  await assert.rejects(encryptImmichBackup(Readable.from(["data"]), collector().stream, passphrase, abort.signal), /cancelled fixture/);
});
