import type { FileHandle } from "node:fs/promises";
import { storeEncryptedImmichBackup } from "./organization-backup-storage.js";
import type { OrganizationBackupReference, OrganizationOperations } from "./organization-operations.js";
import { startPostgresDump, type PostgresDumpConfig } from "./organization-postgres-dump.js";

type DumpStarter = (config: PostgresDumpConfig) => ReturnType<typeof startPostgresDump>;

export async function storePostgresBackup(
  operations: OrganizationOperations,
  operationId: string,
  directory: FileHandle,
  config: PostgresDumpConfig,
  passphrase: string,
  signal?: AbortSignal,
  start: DumpStarter = startPostgresDump
): Promise<OrganizationBackupReference> {
  signal?.throwIfAborted();
  const dump = start(config);
  const stop = async () => {
    try { await dump.stop(); }
    catch (error) {
      try { operations.requireRecovery(operationId); }
      catch (journalError) { throw new AggregateError([error, journalError], "Prozessbereinigung und Recovery-Markierung fehlgeschlagen"); }
      throw error;
    }
  };
  let reference: OrganizationBackupReference;
  try {
    reference = await storeEncryptedImmichBackup(
      operations, operationId, directory, dump.output, dump.requireSuccess, passphrase, signal
    );
  } catch (error) {
    try { await stop(); }
    catch (stopError) { throw new AggregateError([error, stopError], "Backup und Prozessbereinigung fehlgeschlagen"); }
    throw error;
  }
  await stop();
  return reference;
}
