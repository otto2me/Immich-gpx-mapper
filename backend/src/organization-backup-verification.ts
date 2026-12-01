import type { FileHandle } from "node:fs/promises";
import { authenticateImmichBackup } from "./organization-backup-authentication.js";
import type { OrganizationOperations } from "./organization-operations.js";

export async function verifyRecordedImmichBackup(
  operations: OrganizationOperations,
  operationId: string,
  handle: FileHandle,
  passphrase: string,
  signal?: AbortSignal
): Promise<void> {
  const before = operations.unresolvedStatus();
  if (!before.operation || before.operation.id !== operationId || before.operation.kind !== "move" ||
      before.backupAttempt?.state !== "recorded") {
    throw new Error("Keine registrierte Backup-Absicht für den offenen Move");
  }
  const reference = operations.backupReference(operationId);
  if (!reference) throw new Error("Backup-Zuordnung fehlt");
  await authenticateImmichBackup(handle, reference, passphrase, signal);
  const after = operations.unresolvedStatus();
  const currentReference = operations.backupReference(operationId);
  if (JSON.stringify(before) !== JSON.stringify(after) || JSON.stringify(reference) !== JSON.stringify(currentReference)) {
    throw new Error("Operations- oder Backup-Zustand wurde während der Prüfung verändert");
  }
}
