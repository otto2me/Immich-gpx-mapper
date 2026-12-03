import { assessDatabaseStepEvidence, normalizeDatabaseChanges, type DatabaseEvidence, type DatabaseObservation } from "./organization-database-evidence.js";
import { assessFileEvidence, type FileEvidenceAssessment, type FileObservation } from "./organization-file-evidence.js";
import type { OrganizationDatabaseIntent, OrganizationDatabaseStep, OrganizationFileIntent, OrganizationFileStep, OrganizationJournalEntry } from "./organization-operations.js";
import { isCanonicalOrganizationAbsolutePath } from "./organization-source-paths.js";

type Consistency = "consistent" | "contradictory" | "undetermined";

export type RecoveryStepObservation =
  | { kind: "file"; stepId: string; source: FileObservation; target: FileObservation }
  | { kind: "database"; stepId: string; observations: DatabaseObservation[] };

export type RecoveryStepAssessment =
  | { kind: "file"; stepId: string; evidence: FileEvidenceAssessment }
  | { kind: "database"; stepId: string; evidence: DatabaseEvidence & { singleStepConsistency: Consistency } };

function validId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !value.includes("\0");
}

function key(kind: string, id: string): string {
  return JSON.stringify([kind, id]);
}

export type CopyRecoveryState =
  | "copy_not_started" | "copy_incomplete" | "awaiting_database_commit"
  | "database_outcome_unconfirmed" | "source_cleanup_pending" | "file_outcomes_unconfirmed"
  | "files_at_target" | "not_applied" | "manual_resolution";

export type CopyRecoveryAssessment = {
  state: CopyRecoveryState;
  automaticRecoveryAllowed: false;
  steps: RecoveryStepAssessment[];
  blockers: Array<{ kind: "file" | "database"; stepId: string; reason:
    "source_unverified" | "target_unverified" | "source_missing_before_commit" |
    "target_missing_after_commit" | "journal_outcome_conflict" | "database_state_unverified" }>;
};

export function assertOrganizationCopyExecutionLibrarySupported(files: readonly OrganizationFileIntent[]): void {
  if (files.some((file) => file.sourceLibraryId !== file.targetLibraryId)) {
    throw Object.assign(new Error("Bibliotheksübergreifende Ausführung ist noch nicht verfügbar"), {
      statusCode: 409, code: "CROSS_LIBRARY_EXECUTION_UNAVAILABLE"
    });
  }
}

export function validateOrganizationCopyGroup(
  files: readonly OrganizationFileIntent[], database: OrganizationDatabaseIntent
): void {
  if (!Array.isArray(files) || files.length < 1 || files.length > 3 || !database ||
      !validId(database.id) || !validId(database.operationId) ||
      !["forward", "rollback"].includes(database.direction)) {
    throw new Error("Ungültige Kopier-Recovery-Gruppe");
  }
  const changes = normalizeDatabaseChanges(database.changes);
  const first = files[0];
  if (!first || !validId(first.assetId) || !validId(first.sourceLibraryId) || !validId(first.targetLibraryId) ||
      files.filter((file) => file?.fileKind === "original").length !== 1) {
    throw new Error("Kopier-Recovery benötigt genau ein externes Original mit Quell- und Zielbibliothek");
  }
  const paths = new Set<string>(), fields = new Set<number>();
  const albums = (value: readonly string[]) => {
    if (!Array.isArray(value) || !value.length || !value.every(validId) || new Set(value).size !== value.length) {
      throw new Error("Ungültige Albumzuordnung der Kopier-Recovery");
    }
    return JSON.stringify([...value].sort());
  };
  const expectedAlbums = albums(first.albumIds);
  for (const file of files) {
    if (!file || file.operationId !== database.operationId || file.assetId !== first.assetId ||
        file.direction !== database.direction || !["original", "sidecar"].includes(file.fileKind) ||
        file.sourceLibraryId !== first.sourceLibraryId || file.targetLibraryId !== first.targetLibraryId ||
        albums(file.albumIds) !== expectedAlbums ||
        !isCanonicalOrganizationAbsolutePath(file.sourcePath) || !isCanonicalOrganizationAbsolutePath(file.targetPath) ||
        file.sourcePath === file.targetPath || paths.has(file.sourcePath) || paths.has(file.targetPath)) {
      throw new Error("Widersprüchliche Kopier-Recovery-Dateizuordnung");
    }
    for (const path of [file.sourcePath, file.targetPath]) {
      if ([...paths].some((previous) => previous.startsWith(`${path}/`) || path.startsWith(`${previous}/`))) {
        throw new Error("Überlappende Kopier-Recovery-Dateipfade");
      }
      paths.add(path);
    }
    const index = changes.findIndex((change) => change.before === file.sourcePath && change.after === file.targetPath &&
      (file.fileKind === "original"
        ? change.field.entity === "asset" && change.field.id === file.assetId && change.field.column === "originalPath"
        : change.field.entity === "asset_file" && change.field.column === "path"));
    if (index < 0 || fields.has(index)) throw new Error("Kopierdatei hat keine eindeutige Datenbank-Pfadänderung");
    fields.add(index);
  }
  if (changes.some((change, index) => !fields.has(index) &&
      !(change.field.entity === "asset" && change.field.id === first.assetId && change.field.column === "libraryId" &&
        change.before === first.sourceLibraryId && change.after === first.targetLibraryId))) {
    throw new Error("Nicht zugeordnete Datenbankänderung der Kopier-Recovery");
  }
  if (first.sourceLibraryId !== first.targetLibraryId && !changes.some((change) =>
    change.field.entity === "asset" && change.field.id === first.assetId && change.field.column === "libraryId" &&
    change.before === first.sourceLibraryId && change.after === first.targetLibraryId)) {
    throw new Error("Bibliothekswechsel benötigt eine passende Datenbankänderung");
  }
}

/** Classifies one asset transaction; it neither proves fsync/alias safety nor authorizes a mutation. */
export function assessCopyRecovery(
  files: readonly OrganizationFileStep[], database: OrganizationDatabaseStep,
  observations: readonly RecoveryStepObservation[]
): CopyRecoveryAssessment {
  validateOrganizationCopyGroup(files, database);
  const timeline: OrganizationJournalEntry[] = [
    ...files.map((step): OrganizationJournalEntry => ({ kind: "file", step })),
    { kind: "database", step: database }
  ];
  const steps = assessRecoverySteps(timeline, observations);
  const db = steps[steps.length - 1];
  if (db.kind !== "database") throw new Error("Kopier-Recovery-Datenbankevidenz fehlt");
  const blockers: CopyRecoveryAssessment["blockers"] = [];
  if (db.evidence.state !== "before" && db.evidence.state !== "after") {
    blockers.push({ kind: "database", stepId: database.id, reason: "database_state_unverified" });
  }
  if (db.evidence.singleStepConsistency === "contradictory") {
    blockers.push({ kind: "database", stepId: database.id, reason: "journal_outcome_conflict" });
  }
  const fileEvidence = steps.flatMap((step) => step.kind === "file" ? [step] : []);
  for (const [index, assessed] of fileEvidence.entries()) {
    const { source, target, pattern } = assessed.evidence;
    const add = (reason: CopyRecoveryAssessment["blockers"][number]["reason"]) =>
      blockers.push({ kind: "file", stepId: assessed.stepId, reason });
    if (source !== "matching" && source !== "missing") add("source_unverified");
    if (target !== "matching" && target !== "missing") add("target_unverified");
    if (db.evidence.state === "before" && source === "missing") add("source_missing_before_commit");
    if (db.evidence.state === "after" && target === "missing") add("target_missing_after_commit");
    if (files[index].state === "confirmed" && pattern !== "target_only" ||
        files[index].state === "not_applied" && (pattern !== "source_only" || db.evidence.state !== "before")) {
      add("journal_outcome_conflict");
    }
  }
  const result = (state: CopyRecoveryState): CopyRecoveryAssessment =>
    ({ state, automaticRecoveryAllowed: false, steps, blockers });
  if (blockers.length) return result("manual_resolution");
  if (files.some((file) => file.state === "not_applied") &&
      !(database.state === "not_applied" && files.every((file) => file.state === "not_applied"))) {
    blockers.push({ kind: "database", stepId: database.id, reason: "journal_outcome_conflict" });
    return result("manual_resolution");
  }
  if (db.evidence.state === "before") {
    if (database.state === "not_applied") {
      if (files.every((file) => file.state === "not_applied")) return result("not_applied");
      blockers.push({ kind: "database", stepId: database.id, reason: "journal_outcome_conflict" });
      return result("manual_resolution");
    }
    if (fileEvidence.every((step) => step.evidence.target === "missing")) return result("copy_not_started");
    if (fileEvidence.some((step) => step.evidence.target === "missing")) return result("copy_incomplete");
    return result("awaiting_database_commit");
  }
  if (database.state !== "confirmed") return result("database_outcome_unconfirmed");
  if (fileEvidence.some((step) => step.evidence.source === "matching")) return result("source_cleanup_pending");
  if (files.some((file) => file.state !== "confirmed")) return result("file_outcomes_unconfirmed");
  return result("files_at_target");
}

export function assessRecoverySteps(
  timeline: readonly OrganizationJournalEntry[], observations: readonly RecoveryStepObservation[]
): RecoveryStepAssessment[] {
  if (!Array.isArray(timeline) || !Array.isArray(observations)) {
    throw new Error("Ungültige Wiederanlaufbeobachtungen");
  }
  const expected = new Set<string>();
  let operationId: string | undefined;
  for (const entry of timeline) {
    if (!entry || typeof entry !== "object" || (entry.kind !== "file" && entry.kind !== "database") ||
        !entry.step || !validId(entry.step.id) || !validId(entry.step.operationId) ||
        (operationId !== undefined && operationId !== entry.step.operationId)) {
      throw new Error("Ungültige Wiederanlauf-Journalfolge");
    }
    operationId = entry.step.operationId;
    const identity = key(entry.kind, entry.step.id);
    if (expected.has(identity)) throw new Error("Doppelter Wiederanlauf-Journalschritt");
    expected.add(identity);
  }
  const provided = new Map<string, RecoveryStepObservation>();
  for (const observation of observations) {
    if (!observation || typeof observation !== "object" ||
        (observation.kind !== "file" && observation.kind !== "database") || !validId(observation.stepId)) {
      throw new Error("Ungültige Wiederanlaufbeobachtung");
    }
    const identity = key(observation.kind, observation.stepId);
    if (!expected.has(identity) || provided.has(identity)) {
      throw new Error("Doppelte oder unbekannte Wiederanlaufbeobachtung");
    }
    provided.set(identity, observation);
  }
  if (provided.size !== expected.size) throw new Error("Unvollständige Wiederanlaufbeobachtungen");

  return timeline.map((entry): RecoveryStepAssessment => {
    const observation = provided.get(key(entry.kind, entry.step.id));
    if (entry.kind === "file" && observation?.kind === "file") {
      return {
        kind: "file", stepId: entry.step.id,
        evidence: assessFileEvidence(entry.step, observation.source, observation.target)
      };
    }
    if (entry.kind === "database" && observation?.kind === "database") {
      return {
        kind: "database", stepId: entry.step.id,
        evidence: assessDatabaseStepEvidence(entry.step, observation.observations)
      };
    }
    throw new Error("Unvollständige Wiederanlaufbeobachtungen");
  });
}
