import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, open, unlink, type FileHandle } from "node:fs/promises";
import { Writable, type Readable } from "node:stream";
import { authenticateImmichBackup } from "./organization-backup-authentication.js";
import { encryptImmichBackup } from "./organization-backup-encryption.js";
import { sameFileSnapshot } from "./organization-file-snapshot.js";
import type { OrganizationBackupReference, OrganizationOperations } from "./organization-operations.js";

function writeToFile(file: FileHandle): Writable {
  let position = 0;
  return new Writable({
    write(chunk: Buffer, _encoding, callback) {
      void (async () => {
        let offset = 0;
        while (offset < chunk.length) {
          const { bytesWritten } = await file.write(chunk, offset, chunk.length - offset, position);
          if (bytesWritten === 0) throw new Error("Backup-Datei konnte nicht vollständig geschrieben werden");
          offset += bytesWritten;
          position += bytesWritten;
          if (!Number.isSafeInteger(position)) throw new Error("Backup-Datei ist zu groß");
        }
      })().then(() => callback(), (error: unknown) =>
        callback(error instanceof Error ? error : new Error("Backup-Datei konnte nicht geschrieben werden", { cause: error })));
    }
  });
}

async function waitForSource(requireSourceSuccess: () => Promise<void>, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const completion = requireSourceSuccess();
  if (!signal) return completion;
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      completion,
      new Promise<never>((_resolve, reject) => {
        onAbort = () => {
          try { signal.throwIfAborted(); }
          catch (error) { reject(error); }
        };
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) onAbort();
      })
    ]);
  } finally { if (onAbort) signal.removeEventListener("abort", onAbort); }
}

export async function storeEncryptedImmichBackup(
  operations: OrganizationOperations,
  operationId: string,
  directory: FileHandle,
  input: Readable,
  requireSourceSuccess: () => Promise<void>,
  passphrase: string,
  signal?: AbortSignal
): Promise<OrganizationBackupReference> {
  if (process.platform !== "linux") throw new Error("Backup-Ablage benötigt Linux");
  if (typeof passphrase !== "string" || passphrase.length < 16) throw new Error("Ungültige Backup-Passphrase");
  if (typeof requireSourceSuccess !== "function") throw new Error("Backup-Quellprüfung fehlt");
  signal?.throwIfAborted();
  if (!(await directory.stat()).isDirectory()) throw new Error("Backup-Ablage ist kein Verzeichnis");
  const archiveId = randomUUID();
  operations.beginBackup(operationId, archiveId);
  const partial = `/proc/self/fd/${directory.fd}/${archiveId}.partial`;
  const archive = `/proc/self/fd/${directory.fd}/${archiveId}.immich-db`;
  try {
    const file = await open(partial,
      constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    let fingerprint: { size: number; sha256: string };
    let identity: { dev: bigint; ino: bigint; size: bigint };
    try {
      fingerprint = await encryptImmichBackup(input, writeToFile(file), passphrase, signal);
      await waitForSource(requireSourceSuccess, signal);
      signal?.throwIfAborted();
      await file.sync();
      const state = await file.stat({ bigint: true });
      if (!state.isFile() || state.size !== BigInt(fingerprint.size)) throw new Error("Backup-Datei hat eine unerwartete Größe");
      identity = { dev: state.dev, ino: state.ino, size: state.size };
    } catch (error) {
      try { await file.close(); }
      catch (closeError) { throw new AggregateError([error, closeError], "Backup-Schreiben und Schließen fehlgeschlagen"); }
      throw error;
    }
    await file.close();
    signal?.throwIfAborted();
    await link(partial, archive);
    await directory.sync();
    await unlink(partial);
    await directory.sync();
    const finished = await open(archive, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const state = await finished.stat({ bigint: true });
      if (!state.isFile() || state.dev !== identity.dev || state.ino !== identity.ino || state.size !== identity.size) {
        throw new Error("Backup-Datei wurde während der Ablage ausgetauscht");
      }
      await authenticateImmichBackup(finished, fingerprint, passphrase, signal);
      const current = await open(archive, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        if (!sameFileSnapshot(state, await current.stat({ bigint: true }))) {
          throw new Error("Backup-Pfad wurde während der Prüfung verändert");
        }
      } catch (error) {
        try { await current.close(); }
        catch (closeError) { throw new AggregateError([error, closeError], "Backup-Pfadprüfung und Schließen fehlgeschlagen"); }
        throw error;
      }
      await current.close();
    } catch (error) {
      try { await finished.close(); }
      catch (closeError) { throw new AggregateError([error, closeError], "Backup-Prüfung und Schließen fehlgeschlagen"); }
      throw error;
    }
    await finished.close();
    signal?.throwIfAborted();
    return operations.recordBackupReference({ operationId, archiveId, ...fingerprint });
  } catch (error) {
    try { operations.failBackup(operationId, archiveId, "BACKUP_STORAGE_FAILED"); }
    catch (journalError) { throw new AggregateError([error, journalError], "Backup-Ablage und Fehlerprotokollierung fehlgeschlagen"); }
    throw error;
  }
}
