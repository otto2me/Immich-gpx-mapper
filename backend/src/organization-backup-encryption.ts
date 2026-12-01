import { createHash } from "node:crypto";
import { Transform, type Readable, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createImmichBackupCipher } from "./crypto.js";

export async function encryptImmichBackup(
  input: Readable,
  output: Writable,
  passphrase: string,
  signal?: AbortSignal
): Promise<{ size: number; sha256: string }> {
  if (typeof passphrase !== "string" || passphrase.length < 16) {
    throw new Error("Backup-Passphrase muss mindestens 16 Zeichen lang sein");
  }
  signal?.throwIfAborted();
  const { header, cipher } = createImmichBackupCipher(passphrase);
  let inputBytes = 0;
  const requireData = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      inputBytes += chunk.length;
      if (!Number.isSafeInteger(inputBytes)) callback(new Error("Backup ist zu groß"));
      else callback(null, chunk);
    },
    flush(callback) {
      callback(inputBytes === 0 ? new Error("Backup enthält keine Daten") : undefined);
    }
  });
  let headerWritten = false;
  const frame = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      if (!headerWritten) { this.push(header); headerWritten = true; }
      callback(null, chunk);
    },
    flush(callback) {
      if (!headerWritten) this.push(header);
      this.push(cipher.getAuthTag());
      callback();
    }
  });
  const hash = createHash("sha256");
  let size = 0;
  const measure = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (!Number.isSafeInteger(size)) return callback(new Error("Verschlüsseltes Backup ist zu groß"));
      hash.update(chunk);
      callback(null, chunk);
    }
  });
  await pipeline(input, requireData, cipher, frame, measure, output, { signal });
  return { size, sha256: hash.digest("hex") };
}
