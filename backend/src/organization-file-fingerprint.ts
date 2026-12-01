import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { sameFileSnapshot } from "./organization-file-snapshot.js";

export async function fingerprintOrganizationFile(
  handle: FileHandle,
  signal?: AbortSignal,
  maxBytes?: number
): Promise<{ kind: "file"; size: number; sha256: string }> {
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) {
    throw new Error("Ungültige Lesegrenze");
  }
  signal?.throwIfAborted();
  const before = await handle.stat({ bigint: true });
  if (!before.isFile()) throw new Error("Datei ist keine reguläre Datei");
  if (before.size < 0n || before.size > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Dateigröße kann nicht sicher verarbeitet werden");
  }
  const size = Number(before.size);
  if (maxBytes !== undefined && size > maxBytes) {
    throw Object.assign(new Error("Dateien überschreiten die Lesegrenze"), { statusCode: 422 });
  }
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  let position = 0;
  while (position < size) {
    signal?.throwIfAborted();
    const length = Math.min(buffer.length, size - position);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    if (bytesRead === 0) throw new Error("Datei wurde während der Prüfung verkürzt");
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  signal?.throwIfAborted();
  const after = await handle.stat({ bigint: true });
  signal?.throwIfAborted();
  if (!sameFileSnapshot(before, after)) throw new Error("Datei wurde während der Prüfung verändert");
  return { kind: "file", size, sha256: hash.digest("hex") };
}
