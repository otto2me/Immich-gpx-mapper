import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { normalizeDatabaseChanges, assessDatabaseEvidence, type DatabaseObservation } from "./organization-database-evidence.js";
import { assessFileEvidence, type FileObservation } from "./organization-file-evidence.js";
import type { OrganizationDatabaseIntent, OrganizationFileIntent } from "./organization-operations.js";
import { assertOrganizationCopyExecutionLibrarySupported, validateOrganizationCopyGroup } from "./organization-recovery-evidence.js";
import {
  isOrganizationPermissionPolicy, assertOrganizationPermissionExecutionAvailable, type OrganizationPermissionPolicy
} from "./organization-permission-policy.js";

type CopyFileIdentity = { stepId: string; sourceFileId: string; sourceParentId: string; targetParentId: string };
export type OrganizationCopyIntent = {
  id: string;
  operationId: string;
  planRevision: string;
  files: OrganizationFileIntent[];
  database: OrganizationDatabaseIntent;
  identities: CopyFileIdentity[];
  permissionPolicy?: OrganizationPermissionPolicy;
};
type CopyFileEvidence = {
  fileId: string;
  source: FileObservation;
  target: FileObservation;
  sourceFileId: string | null;
  sourceParentId: string;
  targetFileId: string;
  targetParentId: string;
};
export type OrganizationCopyEvent =
  | { kind: "target_intent"; fileId: string }
  | { kind: "target_created"; fileId: string; targetFileId: string }
  | { kind: "target_verified"; evidence: CopyFileEvidence; targetSynced: true; directorySynced: true }
  | { kind: "database_intent"; observations: DatabaseObservation[]; files: CopyFileEvidence[] }
  | { kind: "database_confirmed"; observations: DatabaseObservation[] }
  | { kind: "source_remove_intent"; evidence: CopyFileEvidence; observations: DatabaseObservation[] }
  | { kind: "source_removed"; evidence: CopyFileEvidence; directorySynced: true }
  | { kind: "failure"; code: string };
type FilePhase = "planned" | "target_intent" | "target_created" | "target_verified" | "source_remove_intent" | "source_removed";
export type OrganizationCopyGroup = {
  intent: OrganizationCopyIntent;
  revision: string;
  phase: "copying" | "database_intent" | "database_confirmed" | "files_complete";
  files: Array<{ id: string; phase: FilePhase; targetFileId: string | null }>;
  failureCode: string | null;
  events: Array<{ sequence: number; recordedAt: string; event: OrganizationCopyEvent }>;
};
export type OrganizationCopyProgress = {
  groupCount: number; fileCount: number; verifiedTargetCount: number; removedSourceCount: number; completeGroupCount: number;
  pendingPhase: "copying" | "database_intent" | "database_confirmed" | null;
  failureCode: string | null;
  permissionPolicy?: OrganizationPermissionPolicy;
};

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const fingerprint = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 &&
  value.length <= 256 && !value.includes("\0");
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const maxPayloadBytes = 256 * 1024;
const maxEvents = 32;

function serialized(value: unknown): string {
  const json = JSON.stringify(value);
  if (typeof json !== "string" || Buffer.byteLength(json) > maxPayloadBytes) throw new Error("Kopierjournal-Eintrag ist zu groß oder ungültig");
  return json;
}

function parseStoredJson(value: string): unknown {
  try { return JSON.parse(value); }
  catch (cause) { throw new Error("Kopierjournal enthält ungültiges JSON", { cause }); }
}

function normalizeIntent(input: OrganizationCopyIntent): OrganizationCopyIntent {
  if (!input || !text(input.id) || !text(input.operationId) || !fingerprint(input.planRevision) ||
      !Array.isArray(input.files) || !Array.isArray(input.identities) || !input.database ||
      input.database.operationId !== input.operationId || !text(input.database.id)) {
    throw new Error("Ungültige Kopierjournal-Absicht");
  }
  if ("permissionPolicy" in input && !isOrganizationPermissionPolicy(input.permissionPolicy)) {
    throw new Error("Unbekannte Kopierjournal-Zielrechtepolitik");
  }
  validateOrganizationCopyGroup(input.files, input.database);
  const ids = new Set<string>();
  const files = input.files.map((file) => {
    if (!text(file.id) || ids.has(file.id) || file.operationId !== input.operationId ||
        !Number.isSafeInteger(file.size) || file.size < 0 || !fingerprint(file.sha256)) {
      throw new Error("Ungültige Kopierjournal-Datei");
    }
    ids.add(file.id);
    return {
      id: file.id, operationId: file.operationId, assetId: file.assetId, albumIds: [...file.albumIds].sort(),
      fileKind: file.fileKind, direction: file.direction, sourcePath: file.sourcePath, targetPath: file.targetPath,
      sourceLibraryId: file.sourceLibraryId, targetLibraryId: file.targetLibraryId, size: file.size, sha256: file.sha256
    };
  }).sort((a, b) => a.id.localeCompare(b.id));
  if (input.identities.length !== files.length) throw new Error("Unvollständige Kopierjournal-Identitäten");
  const identities = input.identities.map((identity) => {
    if (!identity || !ids.delete(identity.stepId) || !fingerprint(identity.sourceFileId) ||
        !fingerprint(identity.sourceParentId) || !fingerprint(identity.targetParentId)) {
      throw new Error("Ungültige Kopierjournal-Identität");
    }
    return { stepId: identity.stepId, sourceFileId: identity.sourceFileId,
      sourceParentId: identity.sourceParentId, targetParentId: identity.targetParentId };
  }).sort((a, b) => a.stepId.localeCompare(b.stepId));
  if (new Set(identities.map((identity) => identity.sourceFileId)).size !== identities.length) {
    throw new Error("Kopierjournal-Quellen bezeichnen dieselbe Datei");
  }
  const database = { id: input.database.id, operationId: input.operationId, direction: input.database.direction,
    changes: normalizeDatabaseChanges(input.database.changes).sort((a, b) => serialized(a.field).localeCompare(serialized(b.field))) };
  const intent = { id: input.id, operationId: input.operationId, planRevision: input.planRevision, files, database, identities,
    ...("permissionPolicy" in input ? { permissionPolicy: input.permissionPolicy } : {}) };
  serialized(intent);
  return intent;
}

export function initializeOrganizationCopyJournal(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS copy_groups (
      id TEXT PRIMARY KEY,
      operation_id TEXT NOT NULL REFERENCES operations(id),
      intent_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS copy_groups_operation ON copy_groups(operation_id);
    CREATE TABLE IF NOT EXISTS copy_events (
      group_id TEXT NOT NULL REFERENCES copy_groups(id),
      sequence INTEGER NOT NULL CHECK(sequence > 0),
      event_json TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      PRIMARY KEY(group_id, sequence)
    );
  `);
}

function activeOperation(database: DatabaseSync, operationId: string, allowRecovery: boolean): void {
  const row = database.prepare("SELECT kind, state FROM operations WHERE id = ?").get(operationId);
  if (!row || row.kind !== "move" || !(row.state === "running" || allowRecovery && row.state === "recovery_required")) {
    throw new Error("Operation für Kopierjournal nicht verfügbar");
  }
}

function verifyFile(group: OrganizationCopyGroup, evidence: CopyFileEvidence, sourcePresent: boolean): void {
  if (!evidence || !text(evidence.fileId)) throw new Error("Dateievidenz für Kopierphase fehlt");
  const file = group.intent.files.find((file) => file.id === evidence.fileId);
  const identity = group.intent.identities.find((identity) => identity.stepId === evidence.fileId);
  const state = group.files.find((file) => file.id === evidence.fileId);
  if (!file || !identity || !state?.targetFileId || evidence.sourceParentId !== identity.sourceParentId ||
      evidence.targetParentId !== identity.targetParentId || evidence.targetFileId !== state.targetFileId ||
      evidence.sourceFileId !== (sourcePresent ? identity.sourceFileId : null)) {
    throw new Error("Kopierphasen-Dateiidentität widersprüchlich");
  }
  const assessed = assessFileEvidence({ ...file, state: "intent" }, evidence.source, evidence.target);
  if (assessed.pattern !== (sourcePresent ? "both" : "target_only")) {
    throw new Error("Kopierphase benötigt passende Datei-Fingerabdrücke");
  }
}

function applyEvent(group: OrganizationCopyGroup, event: OrganizationCopyEvent): void {
  if (!event || !record(event) || group.failureCode !== null) throw new Error("Kopierphase nach Fehler oder ungültiges Ereignis");
  if (event.kind === "failure") {
    if (typeof event.code !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(event.code)) throw new Error("Ungültiger Kopierfehler");
    group.failureCode = event.code;
    return;
  }
  assertOrganizationCopyExecutionLibrarySupported(group.intent.files);
  assertOrganizationPermissionExecutionAvailable(group.intent.permissionPolicy);
  const fileId = "evidence" in event ? event.evidence?.fileId : "fileId" in event ? event.fileId : undefined;
  const file = group.files.find((file) => file.id === fileId);
  switch (event.kind) {
    case "target_intent":
      if (group.phase !== "copying" || !file || file.phase !== "planned") throw new Error("Zielanlage nicht zulässig");
      file.phase = "target_intent";
      break;
    case "target_created":
      if (group.phase !== "copying" || !file || file.phase !== "target_intent" || !fingerprint(event.targetFileId) ||
          group.intent.identities.some((identity) => identity.sourceFileId === event.targetFileId) ||
          group.files.some((candidate) => candidate.targetFileId === event.targetFileId)) throw new Error("Zielbesitz nicht eindeutig");
      file.targetFileId = event.targetFileId;
      file.phase = "target_created";
      break;
    case "target_verified":
      if (group.phase !== "copying" || !file || file.phase !== "target_created" ||
          event.targetSynced !== true || event.directorySynced !== true) throw new Error("Zielprüfung nicht zulässig");
      verifyFile(group, event.evidence, true);
      file.phase = "target_verified";
      break;
    case "database_intent":
      if (group.phase !== "copying" || group.files.some((file) => file.phase !== "target_verified") ||
          !Array.isArray(event.files) || event.files.length !== group.files.length ||
          new Set(event.files.map((file) => file?.fileId)).size !== group.files.length ||
          assessDatabaseEvidence(group.intent.database.changes, event.observations).state !== "before") {
        throw new Error("DB-Absicht benötigt alle geprüften Zielkopien und passenden Vorherstand");
      }
      for (const evidence of event.files) verifyFile(group, evidence, true);
      group.phase = "database_intent";
      break;
    case "database_confirmed":
      if (group.phase !== "database_intent" ||
          assessDatabaseEvidence(group.intent.database.changes, event.observations).state !== "after") {
        throw new Error("DB-Commit ist nicht nachgewiesen");
      }
      group.phase = "database_confirmed";
      break;
    case "source_remove_intent":
      if (group.phase !== "database_confirmed" || !file || file.phase !== "target_verified" ||
          assessDatabaseEvidence(group.intent.database.changes, event.observations).state !== "after") {
        throw new Error("Quellentfernung erst nach bestätigtem DB-Commit zulässig");
      }
      verifyFile(group, event.evidence, true);
      file.phase = "source_remove_intent";
      break;
    case "source_removed":
      if (group.phase !== "database_confirmed" || !file || file.phase !== "source_remove_intent" ||
          event.directorySynced !== true) throw new Error("Quellentfernung nicht bestätigt");
      verifyFile(group, event.evidence, false);
      file.phase = "source_removed";
      if (group.files.every((file) => file.phase === "source_removed")) group.phase = "files_complete";
      break;
    default: throw new Error("Unbekannte Kopierphase");
  }
}

function readGroup(database: DatabaseSync, operationId: string, groupId: string): OrganizationCopyGroup | null {
  const row = database.prepare("SELECT * FROM copy_groups WHERE operation_id = ? AND id = ?").get(operationId, groupId);
  if (!row) return null;
  if (typeof row.intent_json !== "string" || Buffer.byteLength(row.intent_json) > maxPayloadBytes) throw new Error("Kopierjournal-Absicht beschädigt");
  const parsed = parseStoredJson(row.intent_json);
  if (!record(parsed)) throw new Error("Kopierjournal-Absicht beschädigt");
  // Re-parse through the same bounded input validator before trusting stored JSON.
  const intent = normalizeIntent(parsed as OrganizationCopyIntent);
  if (intent.id !== groupId || intent.operationId !== operationId || serialized(intent) !== row.intent_json) {
    throw new Error("Kopierjournal-Zuordnung beschädigt");
  }
  const group: OrganizationCopyGroup = { intent, revision: hash(row.intent_json), phase: "copying",
    files: intent.files.map((file) => ({ id: file.id, phase: "planned", targetFileId: null })), failureCode: null, events: [] };
  const rows = database.prepare("SELECT * FROM copy_events WHERE group_id = ? ORDER BY sequence LIMIT ?").all(groupId, maxEvents + 1);
  if (rows.length > maxEvents) throw new Error("Zu viele Kopierjournal-Ereignisse");
  for (const [index, row] of rows.entries()) {
    if (row.sequence !== index + 1 || typeof row.event_json !== "string" || Buffer.byteLength(row.event_json) > maxPayloadBytes ||
        typeof row.recorded_at !== "string") throw new Error("Kopierjournal-Reihenfolge beschädigt");
    const parsedEvent = parseStoredJson(row.event_json);
    if (!record(parsedEvent) || typeof parsedEvent.kind !== "string") throw new Error("Ungültiges Kopierjournal-Ereignis");
    const event = parsedEvent as OrganizationCopyEvent;
    applyEvent(group, event);
    group.revision = hash(`${group.revision}:${row.event_json}`);
    group.events.push({ sequence: index + 1, recordedAt: row.recorded_at, event });
  }
  return group;
}

/** Runs inside the operation status transaction to keep status and counts consistent. */
export function organizationCopyProgress(database: DatabaseSync, operationId: string): OrganizationCopyProgress | undefined {
  const rows = database.prepare("SELECT id FROM copy_groups WHERE operation_id = ? ORDER BY rowid LIMIT 1001").all(operationId);
  if (!rows.length) return undefined;
  if (rows.length > 1000) throw new Error("Kopiergruppenlimit überschritten");
  const progress: OrganizationCopyProgress = { groupCount: rows.length, fileCount: 0, verifiedTargetCount: 0,
    removedSourceCount: 0, completeGroupCount: 0, pendingPhase: null, failureCode: null };
  for (const row of rows) {
    if (typeof row.id !== "string") throw new Error("Ungültige Kopiergruppen-ID");
    const group = readGroup(database, operationId, row.id);
    if (!group) throw new Error("Kopiergruppe fehlt");
    if (row === rows[0]) {
      if (group.intent.permissionPolicy) progress.permissionPolicy = group.intent.permissionPolicy;
    } else if (group.intent.permissionPolicy !== progress.permissionPolicy) {
      throw new Error("Widersprüchliche Zielrechtepolitiken im Kopierjournal");
    }
    progress.fileCount += group.files.length;
    progress.verifiedTargetCount += group.files.filter((file) =>
      ["target_verified", "source_remove_intent", "source_removed"].includes(file.phase)).length;
    progress.removedSourceCount += group.files.filter((file) => file.phase === "source_removed").length;
    if (group.phase === "files_complete") progress.completeGroupCount++;
    else {
      if (progress.pendingPhase !== null) throw new Error("Mehrere offene Kopiergruppen");
      progress.pendingPhase = group.phase;
    }
    if (group.failureCode) progress.failureCode = group.failureCode;
  }
  return progress;
}

export function readOrganizationCopyGroup(database: DatabaseSync, operationId: string, groupId: string): OrganizationCopyGroup | null {
  database.exec("BEGIN");
  try {
    const result = readGroup(database, operationId, groupId);
    database.exec("COMMIT");
    return result;
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}

export function listOrganizationCopyGroups(database: DatabaseSync, operationId: string): OrganizationCopyGroup[] {
  database.exec("BEGIN");
  try {
    const operation = database.prepare("SELECT kind FROM operations WHERE id = ?").get(operationId);
    if (operation?.kind !== "move") throw new Error("Move-Operation nicht gefunden");
    const rows = database.prepare("SELECT id FROM copy_groups WHERE operation_id = ? ORDER BY rowid LIMIT 1001").all(operationId);
    if (rows.length > 1000) throw new Error("Kopiergruppenlimit überschritten");
    const groups = rows.map((row) => {
      if (typeof row.id !== "string") throw new Error("Ungültige Kopiergruppen-ID");
      const group = readGroup(database, operationId, row.id);
      if (!group) throw new Error("Kopiergruppe fehlt");
      return group;
    });
    database.exec("COMMIT");
    return groups;
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}

export function recordOrganizationCopyIntent(database: DatabaseSync, input: OrganizationCopyIntent): OrganizationCopyGroup {
  const intent = normalizeIntent(input);
  const json = serialized(intent);
  database.exec("BEGIN IMMEDIATE");
  try {
    activeOperation(database, intent.operationId, true);
    const existing = readGroup(database, intent.operationId, intent.id);
    if (existing) {
      if (serialized(existing.intent) !== json) throw new Error("Kopiergruppen-ID gehört zu anderer Absicht");
      database.exec("COMMIT");
      return existing;
    }
    activeOperation(database, intent.operationId, intent.database.direction === "rollback");
    const current = database.prepare("SELECT state FROM operations WHERE id = ?").get(intent.operationId);
    if (intent.database.direction === "rollback" && current?.state !== "recovery_required") throw new Error("Rücklauf benötigt Recovery-Zustand");
    const backup = database.prepare(`SELECT r.archive_id FROM backup_references r JOIN backup_attempts a
      ON a.operation_id = r.operation_id AND a.archive_id = r.archive_id AND a.state = 'recorded'
      WHERE r.operation_id = ?`).get(intent.operationId);
    if (!backup) throw new Error("Kopiergruppe benötigt registrierte DB-Sicherung");
    if (database.prepare(`SELECT 1 WHERE EXISTS (SELECT 1 FROM file_steps WHERE operation_id = ?)
      OR EXISTS (SELECT 1 FROM database_steps WHERE operation_id = ?)
      OR EXISTS (SELECT 1 FROM step_timeline WHERE operation_id = ?)`).get(intent.operationId, intent.operationId, intent.operationId)) {
      throw new Error("Kopiergruppen dürfen nicht mit alten Journalschritten vermischt werden");
    }
    const previous = database.prepare("SELECT id FROM copy_groups WHERE operation_id = ? LIMIT 1001").all(intent.operationId);
    if (previous.length >= 1000) throw new Error("Kopiergruppenlimit erreicht");
    for (const row of previous) {
      if (typeof row.id !== "string") throw new Error("Ungültige Kopiergruppen-ID");
      const group = readGroup(database, intent.operationId, row.id);
      if (!group || group.phase !== "files_complete" || group.failureCode) throw new Error("Vorherige Kopiergruppe ist ungeklärt");
      if (group.intent.planRevision !== intent.planRevision) throw new Error("Kopiergruppen gehören zu unterschiedlichen Planversionen");
      if (group.intent.permissionPolicy !== intent.permissionPolicy) throw new Error("Kopiergruppen gehören zu unterschiedlichen Zielrechtepolitiken");
      if (group.intent.database.id === intent.database.id ||
          group.intent.files.some((file) => intent.files.some((other) => other.id === file.id))) {
        throw new Error("Kopierjournal-Schritt-ID wurde bereits verwendet");
      }
      if (group.intent.files.some((file) => file.assetId === intent.files[0].assetId)) throw new Error("Asset hat bereits eine Kopiergruppe");
      if (intent.identities.some((identity) => group.intent.identities.some((previous) => previous.sourceFileId === identity.sourceFileId) ||
          group.files.some((previous) => previous.targetFileId === identity.sourceFileId))) {
        throw new Error("Kopiergruppen bezeichnen dieselbe Dateisystemquelle");
      }
      if (group.intent.files.some((file) => intent.files.some((other) =>
        [file.sourcePath, file.targetPath].some((path) => [other.sourcePath, other.targetPath].some((otherPath) =>
          path === otherPath || path.startsWith(`${otherPath}/`) || otherPath.startsWith(`${path}/`)))))) {
        throw new Error("Kopiergruppen-Dateipfade überlappen");
      }
    }
    database.prepare("INSERT INTO copy_groups(id, operation_id, intent_json, created_at) VALUES (?, ?, ?, ?)")
      .run(intent.id, intent.operationId, json, new Date().toISOString());
    const result = readGroup(database, intent.operationId, intent.id);
    if (!result) throw new Error("Kopiergruppe konnte nicht gespeichert werden");
    database.exec("COMMIT");
    return result;
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}

export function recordOrganizationCopyEvent(
  database: DatabaseSync, operationId: string, groupId: string, expectedRevision: string, input: OrganizationCopyEvent
): OrganizationCopyGroup {
  const json = serialized(input);
  const event: OrganizationCopyEvent = JSON.parse(json);
  database.exec("BEGIN IMMEDIATE");
  try {
    activeOperation(database, operationId, true);
    const group = readGroup(database, operationId, groupId);
    if (!group || !fingerprint(expectedRevision) || group.revision !== expectedRevision) {
      throw Object.assign(new Error("Kopierjournal-Version veraltet oder Gruppe fehlt"), { statusCode: 409 });
    }
    if (group.events.length >= maxEvents) throw new Error("Kopierjournal-Ereignislimit erreicht");
    if (event.kind !== "failure") {
      activeOperation(database, operationId, group.intent.database.direction === "rollback");
    }
    if (event.kind === "target_created") {
      const previous = database.prepare("SELECT id FROM copy_groups WHERE operation_id = ? AND id <> ? LIMIT 1001").all(operationId, groupId);
      if (previous.length > 999) throw new Error("Kopiergruppenlimit überschritten");
      for (const row of previous) {
        if (typeof row.id !== "string") throw new Error("Ungültige Kopiergruppen-ID");
        const other = readGroup(database, operationId, row.id);
        if (!other || other.intent.identities.some((identity) => identity.sourceFileId === event.targetFileId) ||
            other.files.some((file) => file.targetFileId === event.targetFileId)) {
          throw new Error("Kopierziel überschneidet eine frühere Dateisystemidentität");
        }
      }
    }
    applyEvent(group, event);
    const recordedAt = new Date().toISOString();
    database.prepare("INSERT INTO copy_events(group_id, sequence, event_json, recorded_at) VALUES (?, ?, ?, ?)")
      .run(groupId, group.events.length + 1, json, recordedAt);
    database.prepare("UPDATE operations SET updated_at = ?, state = CASE WHEN ? THEN 'recovery_required' ELSE state END WHERE id = ?")
      .run(recordedAt, event.kind === "failure" ? 1 : 0, operationId);
    const result = readGroup(database, operationId, groupId);
    if (!result) throw new Error("Kopierjournal-Ereignis fehlt nach Speicherung");
    database.exec("COMMIT");
    return result;
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}
