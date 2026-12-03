import type { DatabaseObservation } from "./organization-database-evidence.js";
import type { OrganizationOperations, OrganizationFileIntent } from "./organization-operations.js";
import type { OrganizationCopyIntent, OrganizationCopyGroup, OrganizationCopyEvent } from "./organization-copy-journal.js";
import { assertOrganizationPermissionExecutionAvailable } from "./organization-permission-policy.js";
import { assertOrganizationCopyExecutionLibrarySupported } from "./organization-recovery-evidence.js";

type CopyEvidence = Extract<OrganizationCopyEvent, { kind: "target_verified" }>["evidence"];
export type OrganizationCopyDriver = {
  verifyPrerequisites: (intent: OrganizationCopyIntent, signal?: AbortSignal) => Promise<void>;
  createTargetExclusive: (file: OrganizationFileIntent, signal?: AbortSignal) => Promise<{ targetFileId: string }>;
  copyAndSyncTarget: (file: OrganizationFileIntent, targetFileId: string, signal?: AbortSignal) =>
    Promise<{ targetSynced: true; directorySynced: true }>;
  observeFile: (file: OrganizationFileIntent, signal?: AbortSignal) => Promise<CopyEvidence>;
  observeDatabase: (intent: OrganizationCopyIntent, signal?: AbortSignal) => Promise<DatabaseObservation[]>;
  commitDatabase: (intent: OrganizationCopyIntent, signal?: AbortSignal) => Promise<void>;
  removeSource: (file: OrganizationFileIntent, evidence: CopyEvidence, signal?: AbortSignal) => Promise<{ directorySynced: true }>;
};

/** Internal sequencing only. Drivers must pin paths and enforce no-overwrite at the mutation itself. */
export async function runOrganizationCopyGroup(
  operations: OrganizationOperations, input: OrganizationCopyIntent, driver: OrganizationCopyDriver, signal?: AbortSignal
): Promise<OrganizationCopyGroup> {
  const intent = structuredClone(input);
  signal?.throwIfAborted();
  assertOrganizationCopyExecutionLibrarySupported(intent.files);
  assertOrganizationPermissionExecutionAvailable(intent.permissionPolicy);
  await driver.verifyPrerequisites(structuredClone(intent), signal);
  signal?.throwIfAborted();
  let group = operations.recordCopyIntent(intent);
  if (group.events.length) {
    throw Object.assign(new Error("Kopiergruppe wurde bereits begonnen; ausdrückliche Recovery erforderlich"), { statusCode: 409 });
  }
  const record = (event: OrganizationCopyEvent) => {
    group = operations.recordCopyEvent(intent.operationId, intent.id, group.revision, event);
  };
  const gate = async () => {
    signal?.throwIfAborted();
    await driver.verifyPrerequisites(structuredClone(intent), signal);
    signal?.throwIfAborted();
    const operation = operations.get(intent.operationId);
    const state = intent.database.direction === "forward" ? "running" : "recovery_required";
    if (operation?.kind !== "move" || operation.state !== state ||
        operations.copyGroup(intent.operationId, intent.id)?.revision !== group.revision) {
      throw new Error("Operations- oder Kopierzustand wurde während der Ausführung verändert");
    }
  };
  try {
    for (const file of intent.files) {
      await gate();
      record({ kind: "target_intent", fileId: file.id });
      const { targetFileId } = await driver.createTargetExclusive(structuredClone(file), signal);
      record({ kind: "target_created", fileId: file.id, targetFileId });
      await gate();
      const synced = await driver.copyAndSyncTarget(structuredClone(file), targetFileId, signal);
      const evidence = await driver.observeFile(structuredClone(file), signal);
      record({ kind: "target_verified", evidence, targetSynced: synced.targetSynced, directorySynced: synced.directorySynced });
    }
    await gate();
    const observations = await driver.observeDatabase(structuredClone(intent), signal);
    const files: CopyEvidence[] = [];
    for (const file of intent.files) files.push(await driver.observeFile(structuredClone(file), signal));
    record({ kind: "database_intent", observations, files });
    await gate();
    await driver.commitDatabase(structuredClone(intent), signal);
    record({ kind: "database_confirmed", observations: await driver.observeDatabase(structuredClone(intent), signal) });
    for (const file of intent.files) {
      await gate();
      const evidence = await driver.observeFile(structuredClone(file), signal);
      const observations = await driver.observeDatabase(structuredClone(intent), signal);
      record({ kind: "source_remove_intent", evidence, observations });
      await gate();
      const synced = await driver.removeSource(structuredClone(file), structuredClone(evidence), signal);
      record({ kind: "source_removed", evidence: await driver.observeFile(structuredClone(file), signal),
        directorySynced: synced.directorySynced });
    }
    return group;
  } catch (cause) {
    try {
      record({ kind: "failure", code: signal?.aborted ? "COPY_ABORTED" : "COPY_EXECUTION_FAILED" });
    } catch (journalError) {
      throw new AggregateError([cause, journalError], "Kopierablauf fehlgeschlagen; Fehlerzustand konnte nicht journalisiert werden");
    }
    throw new Error("Kopierablauf fehlgeschlagen; Vorgang benötigt Recovery", { cause });
  }
}
