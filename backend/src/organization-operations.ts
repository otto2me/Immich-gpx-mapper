import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normalizeDatabaseChanges, type DatabaseChange } from "./organization-database-evidence.js";
import {
  initializeOrganizationCopyJournal, organizationCopyProgress, readOrganizationCopyGroup, listOrganizationCopyGroups, recordOrganizationCopyIntent, recordOrganizationCopyEvent,
  type OrganizationCopyIntent, type OrganizationCopyEvent, type OrganizationCopyGroup, type OrganizationCopyProgress
} from "./organization-copy-journal.js";
import {
  initializeOrganizationCreatorJournal, organizationCreatorProgress, readOrganizationCreatorJournal,
  recordOrganizationCreatorIntent, recordOrganizationCreatorEvent,
  type OrganizationCreatorIntent, type OrganizationCreatorJournal, type OrganizationCreatorEvent, type OrganizationCreatorProgress
} from "./organization-creator-journal.js";

export type OrganizationOperationKind = "move" | "creator";
export type OrganizationOperationState = "running" | "recovery_required" | "completed" | "rolled_back";
export type OrganizationOperation = {
  id: string;
  kind: OrganizationOperationKind;
  initiatorId: string;
  state: OrganizationOperationState;
  createdAt: string;
  updatedAt: string;
};

export type NativeCreatorRecovery = {
  operationId: string;
  albumNames: string[];
  stepCount: number;
  unconfirmedStepCount: number;
  canCloseWithoutChanges: boolean;
  canCheckMissingAlbum: boolean;
  lastStep: { method: string; path: string; confirmed: boolean } | null;
};

export type OrganizationFileStep = {
  id: string;
  operationId: string;
  assetId: string;
  albumIds: string[];
  fileKind: "original" | "sidecar";
  direction: "forward" | "rollback";
  sourcePath: string;
  targetPath: string;
  sourceLibraryId: string | null;
  targetLibraryId: string | null;
  size: number;
  sha256: string;
  state: "intent" | "confirmed" | "not_applied";
  createdAt: string;
  resolvedAt: string | null;
  failureCode: string | null;
  failedAt: string | null;
};

export type OrganizationFileIntent = Omit<OrganizationFileStep, "state" | "createdAt" | "resolvedAt" | "failureCode" | "failedAt">;

export type OrganizationDatabaseIntent = {
  id: string;
  operationId: string;
  direction: "forward" | "rollback";
  changes: DatabaseChange[];
};

export type OrganizationDatabaseStep = OrganizationDatabaseIntent & {
  state: "intent" | "confirmed" | "not_applied";
  createdAt: string;
  resolvedAt: string | null;
  failureCode: string | null;
  failedAt: string | null;
};

export type OrganizationBackupReference = {
  operationId: string;
  archiveId: string;
  size: number;
  sha256: string;
  recordedAt: string;
};

export type OrganizationBackupClaim = Omit<OrganizationBackupReference, "recordedAt">;

export type OrganizationBackupAttempt = {
  operationId: string;
  archiveId: string;
  state: "intent" | "recorded" | "failed";
  createdAt: string;
  resolvedAt: string | null;
  failureCode: string | null;
};

export type OrganizationJournalEntry =
  | { kind: "file"; step: OrganizationFileStep }
  | { kind: "database"; step: OrganizationDatabaseStep };

type TimelineRow = {
  file_step_id: string | null;
  database_step_id: string | null;
};

type BackupReferenceRow = {
  operation_id: string;
  archive_id: string;
  size: number;
  sha256: string;
  recorded_at: string;
};

type BackupAttemptRow = {
  operation_id: string;
  archive_id: string;
  state: "intent" | "recorded" | "failed";
  created_at: string;
  resolved_at: string | null;
  failure_code: string | null;
};

type DatabaseStepRow = {
  id: string;
  operation_id: string;
  direction: "forward" | "rollback";
  changes_json: string;
  state: "intent" | "confirmed" | "not_applied";
  created_at: string;
  resolved_at: string | null;
  failure_code: string | null;
  failed_at: string | null;
};

type FileStepRow = {
  id: string;
  operation_id: string;
  asset_id: string;
  album_ids: string;
  file_kind: "original" | "sidecar";
  direction: "forward" | "rollback";
  source_path: string;
  target_path: string;
  source_library_id: string | null;
  target_library_id: string | null;
  size: number;
  sha256: string;
  state: "intent" | "confirmed" | "not_applied";
  created_at: string;
  resolved_at: string | null;
  failure_code: string | null;
  failed_at: string | null;
};

type OperationRow = {
  id: string;
  kind: OrganizationOperationKind;
  initiator_id: string;
  state: OrganizationOperationState;
  created_at: string;
  updated_at: string;
};

function operation(row: OperationRow): OrganizationOperation {
  return {
    id: row.id,
    kind: row.kind,
    initiatorId: row.initiator_id,
    state: row.state,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function fileStep(row: FileStepRow): OrganizationFileStep {
  const intent = normalizeFileIntent({
    id: row.id,
    operationId: row.operation_id,
    assetId: row.asset_id,
    albumIds: JSON.parse(row.album_ids) as string[],
    fileKind: row.file_kind,
    direction: row.direction,
    sourcePath: row.source_path,
    targetPath: row.target_path,
    sourceLibraryId: row.source_library_id,
    targetLibraryId: row.target_library_id,
    size: row.size,
    sha256: row.sha256
  });
  return {
    ...intent,
    state: row.state,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    failureCode: row.failure_code,
    failedAt: row.failed_at
  };
}

function validText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !value.includes("\0");
}

function validArchiveId(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

function normalizeBackupClaim(input: OrganizationBackupClaim): OrganizationBackupClaim {
  if (!input || !validText(input.operationId) ||
      !validArchiveId(input.archiveId) ||
      !Number.isSafeInteger(input.size) || input.size <= 0 ||
      typeof input.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.sha256)) {
    throw new Error("Ungültige Backup-Zuordnung");
  }
  return { operationId: input.operationId, archiveId: input.archiveId, size: input.size, sha256: input.sha256 };
}

function backupAttempt(row: BackupAttemptRow): OrganizationBackupAttempt {
  if (!validText(row.operation_id) || !validArchiveId(row.archive_id) ||
      !["intent", "recorded", "failed"].includes(row.state) || !validText(row.created_at) ||
      (row.state === "intent" ? row.resolved_at !== null || row.failure_code !== null :
        !validText(row.resolved_at) || (row.state === "recorded" ? row.failure_code !== null :
          typeof row.failure_code !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(row.failure_code)))) {
    throw new Error("Ungültiger Backup-Versuch im Operationsregister");
  }
  return {
    operationId: row.operation_id, archiveId: row.archive_id, state: row.state,
    createdAt: row.created_at, resolvedAt: row.resolved_at, failureCode: row.failure_code
  };
}

function backupReference(row: BackupReferenceRow): OrganizationBackupReference {
  return {
    ...normalizeBackupClaim({ operationId: row.operation_id, archiveId: row.archive_id, size: row.size, sha256: row.sha256 }),
    recordedAt: row.recorded_at
  };
}

function normalizeDatabaseIntent(input: OrganizationDatabaseIntent): OrganizationDatabaseIntent {
  if (!input || !validText(input.id) || !validText(input.operationId) ||
      (input.direction !== "forward" && input.direction !== "rollback")) {
    throw new Error("Ungültige Datenbankschritt-Absicht");
  }
  const changes = normalizeDatabaseChanges(input.changes);
  changes.sort((a, b) => {
    const first = JSON.stringify([a.field.entity, a.field.id, a.field.column]);
    const second = JSON.stringify([b.field.entity, b.field.id, b.field.column]);
    return first < second ? -1 : first > second ? 1 : 0;
  });
  return { id: input.id, operationId: input.operationId, direction: input.direction, changes };
}

function databaseStep(row: DatabaseStepRow): OrganizationDatabaseStep {
  const intent = normalizeDatabaseIntent({
    id: row.id, operationId: row.operation_id, direction: row.direction,
    changes: JSON.parse(row.changes_json) as DatabaseChange[]
  });
  return {
    ...intent, state: row.state, createdAt: row.created_at, resolvedAt: row.resolved_at,
    failureCode: row.failure_code, failedAt: row.failed_at
  };
}

function normalizeFileIntent(intent: OrganizationFileIntent): OrganizationFileIntent {
  if (!intent || !validText(intent.id) || !validText(intent.operationId) || !validText(intent.assetId) ||
      !Array.isArray(intent.albumIds) || intent.albumIds.length === 0 || !intent.albumIds.every(validText) ||
      new Set(intent.albumIds).size !== intent.albumIds.length ||
      (intent.fileKind !== "original" && intent.fileKind !== "sidecar") ||
      (intent.direction !== "forward" && intent.direction !== "rollback") ||
      !validText(intent.sourcePath) || !validText(intent.targetPath) || intent.sourcePath === intent.targetPath ||
      !(intent.sourceLibraryId === null || validText(intent.sourceLibraryId)) ||
      !(intent.targetLibraryId === null || validText(intent.targetLibraryId)) ||
      !Number.isSafeInteger(intent.size) || intent.size < 0 ||
      typeof intent.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(intent.sha256)) {
    throw new Error("Ungültige Dateischritt-Absicht");
  }
  return {
    id: intent.id,
    operationId: intent.operationId,
    assetId: intent.assetId,
    albumIds: [...intent.albumIds].sort(),
    fileKind: intent.fileKind,
    direction: intent.direction,
    sourcePath: intent.sourcePath,
    targetPath: intent.targetPath,
    sourceLibraryId: intent.sourceLibraryId,
    targetLibraryId: intent.targetLibraryId,
    size: intent.size,
    sha256: intent.sha256
  };
}

export class OrganizationOperations {
  private restoreLocked = false;

  private constructor(private readonly database: DatabaseSync) {}

  static async open(dataDir: string): Promise<OrganizationOperations> {
    await mkdir(dataDir, { recursive: true });
    const database = new DatabaseSync(join(dataDir, "organization-operations.sqlite"));
    try {
      database.exec(`
        PRAGMA synchronous = FULL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS operations (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK(kind IN ('move', 'creator')),
          initiator_id TEXT NOT NULL CHECK(length(trim(initiator_id)) > 0),
          state TEXT NOT NULL CHECK(state IN ('running', 'recovery_required', 'completed', 'rolled_back')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS operations_one_unresolved
          ON operations((1)) WHERE state IN ('running', 'recovery_required');
        CREATE TABLE IF NOT EXISTS backup_attempts (
          operation_id TEXT PRIMARY KEY REFERENCES operations(id),
          archive_id TEXT NOT NULL UNIQUE,
          state TEXT NOT NULL CHECK(state IN ('intent', 'recorded', 'failed')),
          created_at TEXT NOT NULL,
          resolved_at TEXT,
          failure_code TEXT,
          CHECK((state = 'intent' AND resolved_at IS NULL AND failure_code IS NULL) OR
                (state = 'recorded' AND resolved_at IS NOT NULL AND failure_code IS NULL) OR
                (state = 'failed' AND resolved_at IS NOT NULL AND failure_code IS NOT NULL))
        );
        CREATE TABLE IF NOT EXISTS backup_references (
          operation_id TEXT PRIMARY KEY REFERENCES operations(id),
          archive_id TEXT NOT NULL UNIQUE,
          size INTEGER NOT NULL CHECK(size > 0),
          sha256 TEXT NOT NULL,
          recorded_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS file_steps (
          sequence INTEGER PRIMARY KEY,
          id TEXT NOT NULL UNIQUE,
          operation_id TEXT NOT NULL REFERENCES operations(id),
          asset_id TEXT NOT NULL,
          album_ids TEXT NOT NULL,
          file_kind TEXT NOT NULL CHECK(file_kind IN ('original', 'sidecar')),
          direction TEXT NOT NULL CHECK(direction IN ('forward', 'rollback')),
          source_path TEXT NOT NULL,
          target_path TEXT NOT NULL,
          source_library_id TEXT,
          target_library_id TEXT,
          size INTEGER NOT NULL CHECK(size >= 0),
          sha256 TEXT NOT NULL,
          state TEXT NOT NULL CHECK(state IN ('intent', 'confirmed', 'not_applied')),
          created_at TEXT NOT NULL,
          resolved_at TEXT,
          failure_code TEXT,
          failed_at TEXT,
          CHECK((state = 'intent' AND resolved_at IS NULL) OR (state IN ('confirmed', 'not_applied') AND resolved_at IS NOT NULL)),
          CHECK((failure_code IS NULL AND failed_at IS NULL) OR (failure_code IS NOT NULL AND failed_at IS NOT NULL))
        );
        CREATE UNIQUE INDEX IF NOT EXISTS file_steps_one_pending
          ON file_steps(operation_id) WHERE state = 'intent';
        CREATE TABLE IF NOT EXISTS database_steps (
          sequence INTEGER PRIMARY KEY,
          id TEXT NOT NULL UNIQUE,
          operation_id TEXT NOT NULL REFERENCES operations(id),
          direction TEXT NOT NULL CHECK(direction IN ('forward', 'rollback')),
          changes_json TEXT NOT NULL,
          state TEXT NOT NULL CHECK(state IN ('intent', 'confirmed', 'not_applied')),
          created_at TEXT NOT NULL,
          resolved_at TEXT,
          failure_code TEXT,
          failed_at TEXT,
          CHECK((state = 'intent' AND resolved_at IS NULL) OR (state IN ('confirmed', 'not_applied') AND resolved_at IS NOT NULL)),
          CHECK((failure_code IS NULL AND failed_at IS NULL) OR (failure_code IS NOT NULL AND failed_at IS NOT NULL))
        );
        CREATE UNIQUE INDEX IF NOT EXISTS database_steps_one_pending
          ON database_steps(operation_id) WHERE state = 'intent';
        CREATE TABLE IF NOT EXISTS step_timeline (
          sequence INTEGER PRIMARY KEY,
          operation_id TEXT NOT NULL REFERENCES operations(id),
          file_step_id TEXT UNIQUE REFERENCES file_steps(id),
          database_step_id TEXT UNIQUE REFERENCES database_steps(id),
          CHECK((file_step_id IS NOT NULL AND database_step_id IS NULL) OR
                (file_step_id IS NULL AND database_step_id IS NOT NULL))
        );
        CREATE INDEX IF NOT EXISTS step_timeline_operation ON step_timeline(operation_id, sequence);
        CREATE TABLE IF NOT EXISTS creator_native_runs (
          operation_id TEXT PRIMARY KEY REFERENCES operations(id),
          profile_id TEXT NOT NULL,
          profile_revision TEXT NOT NULL,
          roots_json TEXT NOT NULL,
          albums_json TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS creator_native_steps (
          id TEXT PRIMARY KEY,
          operation_id TEXT NOT NULL REFERENCES creator_native_runs(operation_id),
          method TEXT NOT NULL,
          path TEXT NOT NULL,
          body_json TEXT NOT NULL,
          result_json TEXT,
          created_at TEXT NOT NULL,
          confirmed_at TEXT
        );
        CREATE TABLE IF NOT EXISTS creator_native_empty_closures (
          operation_id TEXT PRIMARY KEY REFERENCES operations(id),
          closed_by TEXT NOT NULL CHECK(length(trim(closed_by)) > 0),
          closed_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS creator_native_missing_album_closures (
          operation_id TEXT PRIMARY KEY REFERENCES operations(id),
          step_id TEXT NOT NULL REFERENCES creator_native_steps(id),
          album_name TEXT NOT NULL,
          immich_owner_id TEXT NOT NULL,
          closed_by TEXT NOT NULL,
          same_account_confirmed INTEGER NOT NULL CHECK(same_account_confirmed=1),
          checked_at TEXT NOT NULL
        );
      `);
      initializeOrganizationCopyJournal(database);
      initializeOrganizationCreatorJournal(database);
      return new OrganizationOperations(database);
    } catch (error) {
      database.close();
      throw error;
    }
  }

  close(): void {
    this.database.close();
  }

  creatorJournal(operationId: string): OrganizationCreatorJournal | null {
    return readOrganizationCreatorJournal(this.database, operationId);
  }

  recordCreatorIntent(input: OrganizationCreatorIntent): OrganizationCreatorJournal {
    return recordOrganizationCreatorIntent(this.database, input);
  }

  recordCreatorEvent(operationId: string, expectedRevision: string, event: OrganizationCreatorEvent): OrganizationCreatorJournal {
    return recordOrganizationCreatorEvent(this.database, operationId, expectedRevision, event);
  }

  beginNativeCreator(operationId: string, profileId: string, profileRevision: string, roots: string[], albums: string[]): void {
    const operation = this.get(operationId);
    if (!operation || operation.kind !== "creator" || operation.state !== "running" ||
        !/^[0-9a-f]{64}$/.test(profileRevision) || !roots.length || !albums.length) {
      throw new Error("Ungültige Creator-Operation");
    }
    this.database.prepare("INSERT INTO creator_native_runs VALUES(?,?,?,?,?)")
      .run(operationId, profileId, profileRevision, JSON.stringify(roots), JSON.stringify(albums));
  }

  beginNativeCreatorStep(operationId: string, method: string, path: string, body: unknown): string {
    const operation = this.get(operationId);
    if (!operation || operation.kind !== "creator" || operation.state !== "running") throw new Error("Creator-Operation nicht aktiv");
    const id = randomUUID(), json = JSON.stringify(body);
    if (!json || Buffer.byteLength(json) > 1024 * 1024) throw new Error("Ungültige Creator-Schreibabsicht");
    const row = this.database.prepare(`INSERT INTO creator_native_steps(id, operation_id, method, path, body_json, created_at)
      SELECT ?,?,?,?,?,? WHERE NOT EXISTS (
        SELECT 1 FROM creator_native_steps WHERE operation_id=? AND confirmed_at IS NULL
      ) RETURNING id`).get(id, operationId, method, path, json, new Date().toISOString(), operationId);
    if (!row) throw new Error("Ein Creator-Schreibschritt ist noch ungeklärt");
    return id;
  }

  confirmNativeCreatorStep(operationId: string, id: string, result: unknown): void {
    const json = JSON.stringify(result);
    if (!json || Buffer.byteLength(json) > 1024 * 1024) throw new Error("Ungültiges Creator-Schreibergebnis");
    const row = this.database.prepare(`UPDATE creator_native_steps SET result_json=?, confirmed_at=?
      WHERE operation_id=? AND id=? AND confirmed_at IS NULL RETURNING id`)
      .get(json, new Date().toISOString(), operationId, id);
    if (!row) throw new Error("Creator-Schreibabsicht nicht gefunden");
  }

  finishNativeCreator(operationId: string): OrganizationOperation {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const row = this.database.prepare(`UPDATE operations SET state='completed', updated_at=?
        WHERE id=? AND kind='creator' AND state='running'
          AND EXISTS (SELECT 1 FROM creator_native_runs WHERE operation_id=operations.id)
          AND NOT EXISTS (SELECT 1 FROM creator_native_steps WHERE operation_id=operations.id AND confirmed_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM creator_runs WHERE operation_id=operations.id)
          AND NOT EXISTS (SELECT 1 FROM file_steps WHERE operation_id=operations.id)
          AND NOT EXISTS (SELECT 1 FROM database_steps WHERE operation_id=operations.id)
          AND NOT EXISTS (SELECT 1 FROM step_timeline WHERE operation_id=operations.id)
          AND NOT EXISTS (SELECT 1 FROM backup_attempts WHERE operation_id=operations.id)
          AND NOT EXISTS (SELECT 1 FROM copy_groups WHERE operation_id=operations.id)
        RETURNING *`).get(new Date().toISOString(), operationId) as OperationRow | undefined;
      if (!row) throw new Error("Creator-Abschluss nicht möglich");
      this.database.exec("COMMIT");
      return operation(row);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  nativeCreatorRecovery(): NativeCreatorRecovery | null {
    const row = this.database.prepare(`
      SELECT id,
        (SELECT albums_json FROM creator_native_runs WHERE operation_id=operations.id) AS albums_json,
        (SELECT count(*) FROM creator_native_steps WHERE operation_id=operations.id) AS step_count,
        (SELECT count(*) FROM creator_native_steps WHERE operation_id=operations.id AND confirmed_at IS NULL) AS pending_count,
        NOT (
          EXISTS (SELECT 1 FROM creator_runs WHERE operation_id=operations.id) OR
          EXISTS (SELECT 1 FROM file_steps WHERE operation_id=operations.id) OR
          EXISTS (SELECT 1 FROM database_steps WHERE operation_id=operations.id) OR
          EXISTS (SELECT 1 FROM step_timeline WHERE operation_id=operations.id) OR
          EXISTS (SELECT 1 FROM backup_attempts WHERE operation_id=operations.id) OR
          EXISTS (SELECT 1 FROM backup_references WHERE operation_id=operations.id) OR
          EXISTS (SELECT 1 FROM copy_groups WHERE operation_id=operations.id)
        ) AS native_only
      FROM operations WHERE kind='creator' AND state='recovery_required'
    `).get() as { id: string; albums_json: string | null; step_count: number; pending_count: number; native_only: number } | undefined;
    if (!row) return null;
    const albumNames: unknown = row.albums_json === null ? [] : JSON.parse(row.albums_json);
    if (!Array.isArray(albumNames) || !albumNames.every((name: unknown) =>
      typeof name === "string" && name.length > 0 && name.length <= 255 && !/[\u0000-\u001f\u007f]/.test(name))) {
      throw new Error("Ungültige Albumnamen im Creator-Journal");
    }
    const last = this.database.prepare(`SELECT method, path, body_json, confirmed_at FROM creator_native_steps
      WHERE operation_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(row.id) as
      { method: string; path: string; body_json: string; confirmed_at: string | null } | undefined;
    const body: unknown = last ? JSON.parse(last.body_json) : null;
    const albumCreation = !!body && typeof body === "object" && Object.keys(body).length === 1 &&
      "albumName" in body && typeof body.albumName === "string" && albumNames.includes(body.albumName);
    return {
      operationId: row.id, albumNames, stepCount: row.step_count, unconfirmedStepCount: row.pending_count,
      canCloseWithoutChanges: row.native_only === 1 && row.step_count === 0,
      canCheckMissingAlbum: row.native_only === 1 && row.step_count === 1 && row.pending_count === 1 &&
        last?.method === "POST" && last.path === "/api/albums" && albumCreation,
      lastStep: last ? { method: last.method, path: last.path, confirmed: last.confirmed_at !== null } : null
    };
  }

  unconfirmedNativeAlbumCreation(operationId: string): { stepId: string; albumName: string } {
    const recovery = this.nativeCreatorRecovery();
    if (!recovery || recovery.operationId !== operationId || !recovery.canCheckMissingAlbum) {
      throw Object.assign(new Error("Keine isolierte ungeklärte Albumanlage; keine Freigabe"), { statusCode: 409 });
    }
    const step = this.database.prepare("SELECT id,body_json FROM creator_native_steps WHERE operation_id=?")
      .get(operationId) as { id: string; body_json: string };
    const body: unknown = JSON.parse(step.body_json);
    if (!body || typeof body !== "object" || Object.keys(body).length !== 1 || !("albumName" in body) ||
        typeof body.albumName !== "string" || !recovery.albumNames.includes(body.albumName)) {
      throw Object.assign(new Error("Albumanlage enthält weitere oder widersprüchliche Änderungen; keine Freigabe"), { statusCode: 409 });
    }
    return { stepId: step.id, albumName: body.albumName };
  }

  closeMissingNativeAlbum(
    operationId: string, expected: { stepId: string; albumName: string }, immichOwnerId: string, closedBy: string
  ): void {
    if (!validText(immichOwnerId) || !validText(closedBy)) throw new Error("Kontobestätigung für Creator-Freigabe erforderlich");
    if (this.restoreLocked) throw Object.assign(new Error("Mapper-Wiederherstellung läuft"), { statusCode: 409 });
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.unconfirmedNativeAlbumCreation(operationId);
      if (current.stepId !== expected.stepId || current.albumName !== expected.albumName) {
        throw Object.assign(new Error("Creator-Schreibschritt wurde geändert; erneut prüfen"), { statusCode: 409 });
      }
      const now = new Date().toISOString();
      this.database.prepare("INSERT INTO creator_native_missing_album_closures VALUES(?,?,?,?,?,1,?)")
        .run(operationId, current.stepId, current.albumName, immichOwnerId, closedBy, now);
      this.database.prepare("UPDATE operations SET state='rolled_back',updated_at=? WHERE id=?").run(now, operationId);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  closeEmptyNativeCreator(operationId: string, closedBy: string): OrganizationOperation {
    if (!validText(closedBy)) throw new Error("Administrator für Creator-Freigabe erforderlich");
    if (this.restoreLocked) throw Object.assign(new Error("Mapper-Wiederherstellung läuft"), { statusCode: 409 });
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const recovery = this.nativeCreatorRecovery();
      if (!recovery || recovery.operationId !== operationId || !recovery.canCloseWithoutChanges) {
        throw Object.assign(new Error("Creator-Vorgang hat mögliche Änderungen oder wurde geändert; keine Freigabe"), { statusCode: 409 });
      }
      const now = new Date().toISOString();
      this.database.prepare("INSERT INTO creator_native_empty_closures VALUES(?,?,?)").run(operationId, closedBy, now);
      this.database.prepare("UPDATE operations SET state='rolled_back', updated_at=? WHERE id=?").run(now, operationId);
      const result = this.get(operationId);
      if (!result) throw new Error("Creator-Vorgang nicht gefunden");
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  copyGroup(operationId: string, groupId: string): OrganizationCopyGroup | null {
    return readOrganizationCopyGroup(this.database, operationId, groupId);
  }

  copyGroups(operationId: string): OrganizationCopyGroup[] {
    return listOrganizationCopyGroups(this.database, operationId);
  }

  recordCopyIntent(input: OrganizationCopyIntent): OrganizationCopyGroup {
    return recordOrganizationCopyIntent(this.database, input);
  }

  recordCopyEvent(
    operationId: string, groupId: string, expectedRevision: string, event: OrganizationCopyEvent
  ): OrganizationCopyGroup {
    return recordOrganizationCopyEvent(this.database, operationId, groupId, expectedRevision, event);
  }

  get(id: string): OrganizationOperation | null {
    const row = this.database.prepare("SELECT * FROM operations WHERE id = ?").get(id) as OperationRow | undefined;
    return row ? operation(row) : null;
  }

  unresolved(): OrganizationOperation | null {
    const row = this.database.prepare(
      "SELECT * FROM operations WHERE state IN ('running', 'recovery_required')"
    ).get() as OperationRow | undefined;
    return row ? operation(row) : null;
  }

  unresolvedStatus(): {
    operation: OrganizationOperation | null;
    backupAttempt: Pick<OrganizationBackupAttempt, "state" | "failureCode"> | null;
    copyProgress?: OrganizationCopyProgress;
    creatorProgress?: OrganizationCreatorProgress;
  } {
    this.database.exec("BEGIN");
    try {
      const current = this.unresolved();
      const attempt = current?.kind === "move" ? this.backupAttempt(current.id) : null;
      const copyProgress = current?.kind === "move" ? organizationCopyProgress(this.database, current.id) : undefined;
      const creatorProgress = current?.kind === "creator" ? organizationCreatorProgress(this.database, current.id) : undefined;
      if (copyProgress && (attempt?.state !== "recorded" || copyProgress.failureCode && current?.state !== "recovery_required")) {
        throw new Error("Kopierjournal- und Operationsstatus sind widersprüchlich");
      }
      if (attempt?.state === "recorded" && this.backupReference(attempt.operationId)?.archiveId !== attempt.archiveId) {
        throw new Error("Backup-Zuordnung ist unvollständig");
      }
      if (attempt?.state === "failed" && current?.state !== "recovery_required") {
        throw new Error("Backup- und Operationszustand sind widersprüchlich");
      }
      const result = {
        operation: current,
        backupAttempt: attempt ? { state: attempt.state, failureCode: attempt.failureCode } : null,
        ...(copyProgress ? { copyProgress } : {}),
        ...(creatorProgress ? { creatorProgress } : {})
      };
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  reserve(kind: OrganizationOperationKind, initiatorId: string): OrganizationOperation {
    if (!initiatorId.trim()) throw new Error("Ein Initiator ist erforderlich");
    if (this.restoreLocked) throw Object.assign(new Error("Mapper-Wiederherstellung läuft"), { statusCode: 409 });
    const id = randomUUID();
    const now = new Date().toISOString();
    const row = this.database.prepare(
      "INSERT INTO operations(id, kind, initiator_id, state, created_at, updated_at) VALUES(?, ?, ?, 'running', ?, ?) RETURNING *"
    ).get(id, kind, initiatorId, now, now) as OperationRow;
    return operation(row);
  }

  lockMapperRestore(): () => void {
    if (this.restoreLocked) throw Object.assign(new Error("Mapper-Wiederherstellung läuft"), { statusCode: 409 });
    this.database.exec("BEGIN IMMEDIATE");
    try {
      if (this.unresolved()) {
        throw Object.assign(new Error("Mapper-Wiederherstellung gesperrt: Ein Organisationsvorgang ist noch ungelöst"), { statusCode: 409 });
      }
      this.restoreLocked = true;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return () => {
      this.database.exec("ROLLBACK");
      this.restoreLocked = false;
    };
  }

  requireRecovery(id: string): OrganizationOperation {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const row = this.database.prepare(`
        UPDATE operations SET state = 'recovery_required', updated_at = ?
        WHERE id = ? AND state = 'running' RETURNING *
      `).get(new Date().toISOString(), id) as OperationRow | undefined;
      const result = row ?? this.database.prepare(
        "SELECT * FROM operations WHERE id = ? AND state = 'recovery_required'"
      ).get(id) as OperationRow | undefined;
      if (!result) throw new Error("Operation nicht gefunden oder Zustandswechsel nicht zulässig");
      this.database.exec("COMMIT");
      return operation(result);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  backupReference(operationId: string): OrganizationBackupReference | null {
    const current = this.get(operationId);
    if (!current || current.kind !== "move") throw new Error("Move-Operation nicht gefunden");
    const row = this.database.prepare("SELECT * FROM backup_references WHERE operation_id = ?")
      .get(operationId) as BackupReferenceRow | undefined;
    return row ? backupReference(row) : null;
  }

  backupAttempt(operationId: string): OrganizationBackupAttempt | null {
    const current = this.get(operationId);
    if (!current || current.kind !== "move") throw new Error("Move-Operation nicht gefunden");
    const row = this.database.prepare("SELECT * FROM backup_attempts WHERE operation_id = ?")
      .get(operationId) as BackupAttemptRow | undefined;
    return row ? backupAttempt(row) : null;
  }

  beginBackup(operationId: string, archiveId: string): OrganizationBackupAttempt {
    if (!validText(operationId) || !validArchiveId(archiveId)) throw new Error("Ungültige Backup-Absicht");
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.get(operationId);
      if (!current || current.kind !== "move" || !["running", "recovery_required"].includes(current.state)) {
        throw new Error("Operation für Backup-Absicht nicht verfügbar");
      }
      const existing = this.backupAttempt(operationId);
      if (existing) {
        if (existing.archiveId !== archiveId) throw new Error("Backup-Absicht widersprüchlich");
        if (existing.state === "recorded" && this.backupReference(operationId)?.archiveId !== archiveId) {
          throw new Error("Backup-Zuordnung ist unvollständig");
        }
        this.database.exec("COMMIT");
        return existing;
      }
      if (current.state !== "running" || this.backupReference(operationId) ||
          this.database.prepare("SELECT 1 FROM backup_references WHERE archive_id = ?").get(archiveId) ||
          this.database.prepare(`
            SELECT 1 WHERE EXISTS (SELECT 1 FROM file_steps WHERE operation_id = ?)
              OR EXISTS (SELECT 1 FROM database_steps WHERE operation_id = ?)
              OR EXISTS (SELECT 1 FROM step_timeline WHERE operation_id = ?)
              OR EXISTS (SELECT 1 FROM copy_groups WHERE operation_id = ?)
          `).get(operationId, operationId, operationId, operationId)) {
        throw new Error("Backup-Absicht nur vor Journal-Schritten verfügbar");
      }
      const row = this.database.prepare(`
        INSERT INTO backup_attempts(operation_id, archive_id, state, created_at)
        VALUES (?, ?, 'intent', ?) RETURNING *
      `).get(operationId, archiveId, new Date().toISOString()) as BackupAttemptRow;
      const result = backupAttempt(row);
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  recordBackupReference(input: OrganizationBackupClaim): OrganizationBackupReference {
    const claim = normalizeBackupClaim(input);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.get(claim.operationId);
      if (!current || current.kind !== "move" || !["running", "recovery_required"].includes(current.state)) {
        throw new Error("Operation für Backup-Zuordnung nicht verfügbar");
      }
      const existing = this.backupReference(claim.operationId);
      if (existing) {
        const { recordedAt: _recordedAt, ...recorded } = existing;
        if (JSON.stringify(recorded) !== JSON.stringify(claim)) {
          throw new Error("Backup-Zuordnung widersprüchlich");
        }
        const attempt = this.backupAttempt(claim.operationId);
        if (attempt && (attempt.state !== "recorded" || attempt.archiveId !== claim.archiveId)) {
          throw new Error("Backup-Zuordnung ist widersprüchlich");
        }
        this.database.exec("COMMIT");
        return existing;
      }
      if (current.state !== "running" || this.database.prepare(`
        SELECT 1 WHERE EXISTS (SELECT 1 FROM file_steps WHERE operation_id = ?)
          OR EXISTS (SELECT 1 FROM database_steps WHERE operation_id = ?)
          OR EXISTS (SELECT 1 FROM step_timeline WHERE operation_id = ?)
          OR EXISTS (SELECT 1 FROM copy_groups WHERE operation_id = ?)
      `).get(claim.operationId, claim.operationId, claim.operationId, claim.operationId)) {
        throw new Error("Backup-Zuordnung nur vor Journal-Schritten verfügbar");
      }
      const attempt = this.backupAttempt(claim.operationId);
      if (!attempt || attempt.state !== "intent" || attempt.archiveId !== claim.archiveId) {
        throw new Error("Passende offene Backup-Absicht fehlt");
      }
      const row = this.database.prepare(`
        INSERT INTO backup_references(operation_id, archive_id, size, sha256, recorded_at)
        VALUES (?, ?, ?, ?, ?) RETURNING *
      `).get(claim.operationId, claim.archiveId, claim.size, claim.sha256, new Date().toISOString()) as BackupReferenceRow;
      const result = backupReference(row);
      const updated = this.database.prepare(`
        UPDATE backup_attempts SET state = 'recorded', resolved_at = ?
        WHERE operation_id = ? AND archive_id = ? AND state = 'intent'
      `).run(new Date().toISOString(), claim.operationId, claim.archiveId);
      if (updated.changes !== 1) throw new Error("Backup-Absicht konnte nicht bestätigt werden");
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  failBackup(operationId: string, archiveId: string, failureCode: string): OrganizationBackupAttempt {
    if (!validText(operationId) || !validArchiveId(archiveId) ||
        typeof failureCode !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(failureCode)) {
      throw new Error("Ungültiger Backup-Fehler");
    }
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.get(operationId);
      if (!current || current.kind !== "move" || !["running", "recovery_required"].includes(current.state)) {
        throw new Error("Operation für Backup-Fehler nicht verfügbar");
      }
      const row = this.database.prepare(`
        UPDATE backup_attempts SET state = 'failed', resolved_at = ?, failure_code = ?
        WHERE operation_id = ? AND archive_id = ? AND state = 'intent' RETURNING *
      `).get(new Date().toISOString(), failureCode, operationId, archiveId) as BackupAttemptRow | undefined;
      const result = row ?? this.database.prepare(`
        SELECT * FROM backup_attempts WHERE operation_id = ? AND archive_id = ?
          AND state = 'failed' AND failure_code = ?
      `).get(operationId, archiveId, failureCode) as BackupAttemptRow | undefined;
      if (!result) throw new Error("Backup-Absicht fehlt oder Fehler widersprüchlich");
      if (current.state === "running") {
        const updated = this.database.prepare("UPDATE operations SET state = 'recovery_required', updated_at = ? WHERE id = ?")
          .run(new Date().toISOString(), operationId);
        if (updated.changes !== 1) throw new Error("Recovery-Zustand konnte nicht gespeichert werden");
      }
      const attempt = backupAttempt(result);
      this.database.exec("COMMIT");
      return attempt;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  private assertBackupNotPending(operationId: string): void {
    const attempt = this.backupAttempt(operationId);
    if (attempt && attempt.state !== "recorded") throw new Error("Backup-Versuch ist noch ungeklärt");
    if (attempt && this.backupReference(operationId)?.archiveId !== attempt.archiveId) {
      throw new Error("Backup-Zuordnung ist unvollständig");
    }
  }

  finish(id: string, outcome: "completed" | "rolled_back"): OrganizationOperation {
    if (outcome !== "completed" && outcome !== "rolled_back") throw new Error("Ungültiges Operationsergebnis");
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const row = this.database.prepare(`
        UPDATE operations SET state = ?, updated_at = ?
        WHERE id = ? AND state IN ('running', 'recovery_required')
          AND NOT EXISTS (SELECT 1 FROM file_steps WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM database_steps WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM step_timeline WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM backup_attempts WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM copy_groups WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM creator_runs WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM creator_native_runs WHERE operation_id = operations.id)
        RETURNING *
      `).get(outcome, new Date().toISOString(), id) as OperationRow | undefined;
      const result = row ?? this.database.prepare(`
        SELECT * FROM operations WHERE id = ? AND state = ?
          AND NOT EXISTS (SELECT 1 FROM file_steps WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM database_steps WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM step_timeline WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM backup_attempts WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM copy_groups WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM creator_runs WHERE operation_id = operations.id)
          AND NOT EXISTS (SELECT 1 FROM creator_native_runs WHERE operation_id = operations.id)
      `).get(id, outcome) as OperationRow | undefined;
      if (!result) throw new Error("Operation nicht gefunden, Zustandswechsel nicht zulässig oder Abschlussprüfung für Journal-Schritte fehlt");
      this.database.exec("COMMIT");
      return operation(result);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  fileSteps(operationId: string): OrganizationFileStep[] {
    const current = this.get(operationId);
    if (!current || current.kind !== "move") throw new Error("Move-Operation nicht gefunden");
    return (this.database.prepare(
      "SELECT * FROM file_steps WHERE operation_id = ? ORDER BY sequence"
    ).all(operationId) as FileStepRow[]).map(fileStep);
  }

  private assertTimelineComplete(operationId: string): void {
    if (this.database.prepare("SELECT 1 FROM copy_groups WHERE operation_id = ?").get(operationId)) {
      throw new Error("Kopiergruppen dürfen nicht mit alten Journalschritten vermischt werden");
    }
    const invalid = this.database.prepare(`
      SELECT 1 WHERE
        EXISTS (
          SELECT 1 FROM file_steps f WHERE f.operation_id = ?
          AND NOT EXISTS (SELECT 1 FROM step_timeline t WHERE t.operation_id = f.operation_id AND t.file_step_id = f.id)
        )
        OR EXISTS (
          SELECT 1 FROM database_steps d WHERE d.operation_id = ?
          AND NOT EXISTS (SELECT 1 FROM step_timeline t WHERE t.operation_id = d.operation_id AND t.database_step_id = d.id)
        )
        OR EXISTS (
          SELECT 1 FROM step_timeline t
          LEFT JOIN file_steps f ON f.id = t.file_step_id AND f.operation_id = t.operation_id
          LEFT JOIN database_steps d ON d.id = t.database_step_id AND d.operation_id = t.operation_id
          WHERE t.operation_id = ? AND
            ((t.file_step_id IS NOT NULL AND f.id IS NULL) OR (t.database_step_id IS NOT NULL AND d.id IS NULL))
        )
    `).get(operationId, operationId, operationId);
    if (invalid) throw new Error("Gemeinsame Journalreihenfolge fehlt oder ist widersprüchlich");
  }

  journalTimeline(operationId: string): OrganizationJournalEntry[] {
    this.database.exec("BEGIN");
    try {
      const current = this.get(operationId);
      if (!current || current.kind !== "move") throw new Error("Move-Operation nicht gefunden");
      this.assertTimelineComplete(operationId);
      const entries: OrganizationJournalEntry[] = [];
      const rows = this.database.prepare(
        "SELECT file_step_id, database_step_id FROM step_timeline WHERE operation_id = ? ORDER BY sequence"
      ).all(operationId) as TimelineRow[];
      for (const row of rows) {
        if (row.file_step_id !== null) {
          const step = this.database.prepare(
            "SELECT * FROM file_steps WHERE operation_id = ? AND id = ?"
          ).get(operationId, row.file_step_id) as FileStepRow | undefined;
          if (!step || row.database_step_id !== null) throw new Error("Gemeinsame Journalreihenfolge ist widersprüchlich");
          entries.push({ kind: "file", step: fileStep(step) });
        } else if (row.database_step_id !== null) {
          const step = this.database.prepare(
            "SELECT * FROM database_steps WHERE operation_id = ? AND id = ?"
          ).get(operationId, row.database_step_id) as DatabaseStepRow | undefined;
          if (!step) throw new Error("Gemeinsame Journalreihenfolge ist widersprüchlich");
          entries.push({ kind: "database", step: databaseStep(step) });
        } else throw new Error("Gemeinsame Journalreihenfolge ist widersprüchlich");
      }
      this.database.exec("COMMIT");
      return entries;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  recordFileIntent(input: OrganizationFileIntent): OrganizationFileStep {
    const intent = normalizeFileIntent(input);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.get(intent.operationId);
      if (!current || current.kind !== "move" || !["running", "recovery_required"].includes(current.state)) {
        throw new Error("Operation für diesen Dateischritt nicht verfügbar");
      }
      this.assertTimelineComplete(intent.operationId);
      this.assertBackupNotPending(intent.operationId);
      const existing = this.database.prepare("SELECT * FROM file_steps WHERE id = ?").get(intent.id) as FileStepRow | undefined;
      if (existing) {
        const step = fileStep(existing);
        const { state: _state, createdAt: _createdAt, resolvedAt: _resolvedAt,
          failureCode: _failureCode, failedAt: _failedAt, ...recorded } = step;
        if (JSON.stringify(recorded) !== JSON.stringify(intent)) {
          throw new Error("Dateischritt-ID gehört zu einer anderen Absicht");
        }
        this.database.exec("COMMIT");
        return step;
      }
      if (intent.direction === "forward" ? current.state !== "running" : current.state !== "recovery_required") {
        throw new Error("Operation für diesen Dateischritt nicht verfügbar");
      }
      if (this.database.prepare(
        "SELECT 1 FROM database_steps WHERE operation_id = ? AND state = 'intent'"
      ).get(intent.operationId)) throw new Error("Ein Datenbankschritt ist noch ungeklärt");
      const row = this.database.prepare(`
        INSERT INTO file_steps
          (id, operation_id, asset_id, album_ids, file_kind, direction, source_path, target_path,
           source_library_id, target_library_id, size, sha256, state, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'intent', ?) RETURNING *
      `).get(intent.id, intent.operationId, intent.assetId, JSON.stringify(intent.albumIds), intent.fileKind,
        intent.direction, intent.sourcePath, intent.targetPath, intent.sourceLibraryId, intent.targetLibraryId,
        intent.size, intent.sha256, new Date().toISOString()) as FileStepRow;
      const step = fileStep(row);
      this.database.prepare(
        "INSERT INTO step_timeline(operation_id, file_step_id) VALUES (?, ?)"
      ).run(intent.operationId, intent.id);
      this.database.exec("COMMIT");
      return step;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  confirmFileStep(operationId: string, stepId: string): OrganizationFileStep {
    return this.resolveFileStep(operationId, stepId, "confirmed");
  }

  markFileStepNotApplied(operationId: string, stepId: string): OrganizationFileStep {
    return this.resolveFileStep(operationId, stepId, "not_applied");
  }

  recordFileFailure(operationId: string, stepId: string, failureCode: string): OrganizationFileStep {
    if (typeof failureCode !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(failureCode)) {
      throw new Error("Ungültiger Fehlercode für Dateischritt");
    }
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.get(operationId);
      if (!current || current.kind !== "move" || !["running", "recovery_required"].includes(current.state)) {
        throw new Error("Operation für diesen Dateischritt nicht verfügbar");
      }
      const row = this.database.prepare(`
        UPDATE file_steps SET failure_code = ?, failed_at = ?
        WHERE id = ? AND operation_id = ? AND state = 'intent' AND failure_code IS NULL RETURNING *
      `).get(failureCode, new Date().toISOString(), stepId, operationId) as FileStepRow | undefined;
      const result = row ?? this.database.prepare(
        "SELECT * FROM file_steps WHERE id = ? AND operation_id = ? AND state = 'intent' AND failure_code = ?"
      ).get(stepId, operationId, failureCode) as FileStepRow | undefined;
      if (!result) throw new Error("Dateischritt nicht gefunden, bereits geklärt oder Fehlercode widersprüchlich");
      if (current.state === "running") {
        this.database.prepare(
          "UPDATE operations SET state = 'recovery_required', updated_at = ? WHERE id = ? AND state = 'running'"
        ).run(new Date().toISOString(), operationId);
      }
      const step = fileStep(result);
      this.database.exec("COMMIT");
      return step;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  private resolveFileStep(operationId: string, stepId: string, outcome: "confirmed" | "not_applied"): OrganizationFileStep {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.get(operationId);
      if (!current || current.kind !== "move" ||
          (outcome === "not_applied" ? current.state !== "recovery_required" : !["running", "recovery_required"].includes(current.state))) {
        throw new Error("Operation für diesen Dateischritt nicht verfügbar");
      }
      const row = this.database.prepare(`
        UPDATE file_steps SET state = ?, resolved_at = ?
        WHERE id = ? AND operation_id = ? AND state = 'intent' RETURNING *
      `).get(outcome, new Date().toISOString(), stepId, operationId) as FileStepRow | undefined;
      const result = row ?? this.database.prepare(
        "SELECT * FROM file_steps WHERE id = ? AND operation_id = ? AND state = ?"
      ).get(stepId, operationId, outcome) as FileStepRow | undefined;
      if (!result) throw new Error("Dateischritt nicht gefunden oder Ergebnis widersprüchlich");
      const step = fileStep(result);
      this.database.exec("COMMIT");
      return step;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  databaseSteps(operationId: string): OrganizationDatabaseStep[] {
    const current = this.get(operationId);
    if (!current || current.kind !== "move") throw new Error("Move-Operation nicht gefunden");
    return (this.database.prepare(
      "SELECT * FROM database_steps WHERE operation_id = ? ORDER BY sequence"
    ).all(operationId) as DatabaseStepRow[]).map(databaseStep);
  }

  recordDatabaseIntent(input: OrganizationDatabaseIntent): OrganizationDatabaseStep {
    const intent = normalizeDatabaseIntent(input);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.get(intent.operationId);
      if (!current || current.kind !== "move" || !["running", "recovery_required"].includes(current.state)) {
        throw new Error("Operation für diesen Datenbankschritt nicht verfügbar");
      }
      this.assertTimelineComplete(intent.operationId);
      this.assertBackupNotPending(intent.operationId);
      const existing = this.database.prepare("SELECT * FROM database_steps WHERE id = ?").get(intent.id) as DatabaseStepRow | undefined;
      if (existing) {
        const step = databaseStep(existing);
        const { state: _state, createdAt: _createdAt, resolvedAt: _resolvedAt,
          failureCode: _failureCode, failedAt: _failedAt, ...recorded } = step;
        if (JSON.stringify(recorded) !== JSON.stringify(intent)) {
          throw new Error("Datenbankschritt-ID gehört zu einer anderen Absicht");
        }
        this.database.exec("COMMIT");
        return step;
      }
      if (intent.direction === "forward" ? current.state !== "running" : current.state !== "recovery_required") {
        throw new Error("Operation für diesen Datenbankschritt nicht verfügbar");
      }
      if (this.database.prepare(
        "SELECT 1 FROM file_steps WHERE operation_id = ? AND state = 'intent'"
      ).get(intent.operationId)) throw new Error("Ein Dateischritt ist noch ungeklärt");
      const row = this.database.prepare(`
        INSERT INTO database_steps (id, operation_id, direction, changes_json, state, created_at)
        VALUES (?, ?, ?, ?, 'intent', ?) RETURNING *
      `).get(intent.id, intent.operationId, intent.direction, JSON.stringify(intent.changes), new Date().toISOString()) as DatabaseStepRow;
      const step = databaseStep(row);
      this.database.prepare(
        "INSERT INTO step_timeline(operation_id, database_step_id) VALUES (?, ?)"
      ).run(intent.operationId, intent.id);
      this.database.exec("COMMIT");
      return step;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  confirmDatabaseStep(operationId: string, stepId: string): OrganizationDatabaseStep {
    return this.resolveDatabaseStep(operationId, stepId, "confirmed");
  }

  markDatabaseStepNotApplied(operationId: string, stepId: string): OrganizationDatabaseStep {
    return this.resolveDatabaseStep(operationId, stepId, "not_applied");
  }

  recordDatabaseFailure(operationId: string, stepId: string, failureCode: string): OrganizationDatabaseStep {
    if (typeof failureCode !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(failureCode)) {
      throw new Error("Ungültiger Fehlercode für Datenbankschritt");
    }
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.get(operationId);
      if (!current || current.kind !== "move" || !["running", "recovery_required"].includes(current.state)) {
        throw new Error("Operation für diesen Datenbankschritt nicht verfügbar");
      }
      const row = this.database.prepare(`
        UPDATE database_steps SET failure_code = ?, failed_at = ?
        WHERE id = ? AND operation_id = ? AND state = 'intent' AND failure_code IS NULL RETURNING *
      `).get(failureCode, new Date().toISOString(), stepId, operationId) as DatabaseStepRow | undefined;
      const result = row ?? this.database.prepare(
        "SELECT * FROM database_steps WHERE id = ? AND operation_id = ? AND state = 'intent' AND failure_code = ?"
      ).get(stepId, operationId, failureCode) as DatabaseStepRow | undefined;
      if (!result) throw new Error("Datenbankschritt nicht gefunden, bereits geklärt oder Fehlercode widersprüchlich");
      if (current.state === "running") {
        this.database.prepare(
          "UPDATE operations SET state = 'recovery_required', updated_at = ? WHERE id = ? AND state = 'running'"
        ).run(new Date().toISOString(), operationId);
      }
      const step = databaseStep(result);
      this.database.exec("COMMIT");
      return step;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  private resolveDatabaseStep(operationId: string, stepId: string, outcome: "confirmed" | "not_applied"): OrganizationDatabaseStep {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const current = this.get(operationId);
      if (!current || current.kind !== "move" ||
          (outcome === "not_applied" ? current.state !== "recovery_required" : !["running", "recovery_required"].includes(current.state))) {
        throw new Error("Operation für diesen Datenbankschritt nicht verfügbar");
      }
      const row = this.database.prepare(`
        UPDATE database_steps SET state = ?, resolved_at = ?
        WHERE id = ? AND operation_id = ? AND state = 'intent' RETURNING *
      `).get(outcome, new Date().toISOString(), stepId, operationId) as DatabaseStepRow | undefined;
      const result = row ?? this.database.prepare(
        "SELECT * FROM database_steps WHERE id = ? AND operation_id = ? AND state = ?"
      ).get(stepId, operationId, outcome) as DatabaseStepRow | undefined;
      if (!result) throw new Error("Datenbankschritt nicht gefunden oder Ergebnis widersprüchlich");
      const step = databaseStep(result);
      this.database.exec("COMMIT");
      return step;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}
