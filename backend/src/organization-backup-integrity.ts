import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import type { OrganizationBackupReference } from "./organization-operations.js";
import { sameFileSnapshot } from "./organization-file-snapshot.js";

type BackupFingerprint = Pick<OrganizationBackupReference, "size" | "sha256">;

export async function verifyBackupIntegrity(
  handle: FileHandle,
  expected: BackupFingerprint,
  signal?: AbortSignal
): Promise<void> {
  if (!expected || !Number.isSafeInteger(expected.size) || expected.size <= 0 ||
      typeof expected.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(expected.sha256)) {
    throw new Error("Ungültiger Backup-Fingerabdruck");
  }
  signal?.throwIfAborted();
  const before = await handle.stat({ bigint: true });
  if (!before.isFile()) throw new Error("Backup ist keine reguläre Datei");
  if (before.size !== BigInt(expected.size)) throw new Error("Backup-Größe stimmt nicht überein");

  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  let position = 0;
  while (position < expected.size) {
    signal?.throwIfAborted();
    const length = Math.min(buffer.length, expected.size - position);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    if (bytesRead === 0) throw new Error("Backup wurde während der Prüfung verkürzt");
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  signal?.throwIfAborted();
  const after = await handle.stat({ bigint: true });
  signal?.throwIfAborted();
  if (!sameFileSnapshot(before, after)) throw new Error("Backup wurde während der Prüfung verändert");
  if (hash.digest("hex") !== expected.sha256) throw new Error("Backup-Prüfsumme stimmt nicht überein");
}
