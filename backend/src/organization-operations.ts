import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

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

export class OrganizationOperations {
  private restoreLocked = false;

  private constructor(private readonly database: DatabaseSync) {}

  static async open(dataDir: string): Promise<OrganizationOperations> {
    await mkdir(dataDir, { recursive: true });
    const database = new DatabaseSync(join(dataDir, "organization-operations.sqlite"));
    try {
      database.exec(`
        PRAGMA synchronous = FULL;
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
      `);
      return new OrganizationOperations(database);
    } catch (error) {
      database.close();
      throw error;
    }
  }

  close(): void {
    this.database.close();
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
    return this.transition(id, ["running"], "recovery_required");
  }

  finish(id: string, outcome: "completed" | "rolled_back"): OrganizationOperation {
    if (outcome !== "completed" && outcome !== "rolled_back") throw new Error("Ungültiges Operationsergebnis");
    return this.transition(id, ["running", "recovery_required"], outcome);
  }

  private transition(
    id: string,
    from: Array<OrganizationOperationState>,
    to: OrganizationOperationState
  ): OrganizationOperation {
    const row = this.database.prepare(
      `UPDATE operations SET state = ?, updated_at = ? WHERE id = ? AND state IN (${from.map(() => "?").join(", ")}) RETURNING *`
    ).get(to, new Date().toISOString(), id, ...from) as OperationRow | undefined;
    if (!row) throw new Error("Operation nicht gefunden oder Zustandswechsel nicht zulässig");
    return operation(row);
  }
}
