import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { createImmichBackupDecipher } from "./crypto.js";
import { sameFileSnapshot } from "./organization-file-snapshot.js";
import type { OrganizationBackupReference } from "./organization-operations.js";

type BackupFingerprint = Pick<OrganizationBackupReference, "size" | "sha256">;
const headerSize = 36;
const tagSize = 16;

async function readExactly(handle: FileHandle, buffer: Buffer, position: number, signal?: AbortSignal): Promise<void> {
  let offset = 0;
  while (offset < buffer.length) {
    signal?.throwIfAborted();
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, position + offset);
    if (bytesRead === 0) throw new Error("Backup wurde während der Prüfung verkürzt");
    offset += bytesRead;
  }
}

export async function authenticateImmichBackup(
  handle: FileHandle,
  expected: BackupFingerprint,
  passphrase: string,
  signal?: AbortSignal
): Promise<void> {
  if (!expected || !Number.isSafeInteger(expected.size) || expected.size <= headerSize + tagSize ||
      typeof expected.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(expected.sha256) ||
      typeof passphrase !== "string" || passphrase.length < 16) {
    throw new Error("Ungültiger Backup-Fingerabdruck oder Backup-Passphrase");
  }
  signal?.throwIfAborted();
  const before = await handle.stat({ bigint: true });
  if (!before.isFile()) throw new Error("Backup ist keine reguläre Datei");
  if (before.size !== BigInt(expected.size)) throw new Error("Backup-Größe stimmt nicht überein");

  const header = Buffer.alloc(headerSize);
  const tag = Buffer.alloc(tagSize);
  await readExactly(handle, header, 0, signal);
  await readExactly(handle, tag, expected.size - tagSize, signal);
  const decipher = createImmichBackupDecipher(header, passphrase);
  decipher.setAuthTag(tag);
  const hash = createHash("sha256").update(header);
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  let position = headerSize;
  const end = expected.size - tagSize;
  while (position < end) {
    signal?.throwIfAborted();
    const length = Math.min(buffer.length, end - position);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    if (bytesRead === 0) throw new Error("Backup wurde während der Prüfung verkürzt");
    const chunk = buffer.subarray(0, bytesRead);
    hash.update(chunk);
    decipher.update(chunk);
    position += bytesRead;
  }
  hash.update(tag);
  try { decipher.final(); }
  catch (error) { throw new Error("Backup-Passphrase ist falsch oder die Sicherung ist beschädigt", { cause: error }); }
  signal?.throwIfAborted();
  const after = await handle.stat({ bigint: true });
  signal?.throwIfAborted();
  if (!sameFileSnapshot(before, after)) throw new Error("Backup wurde während der Prüfung verändert");
  if (hash.digest("hex") !== expected.sha256) throw new Error("Backup-Prüfsumme stimmt nicht überein");
}
