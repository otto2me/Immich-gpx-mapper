import type { OrganizationDatabaseStep } from "./organization-operations.js";

export type DatabaseField =
  | { entity: "asset"; id: string; column: "originalPath" | "libraryId" }
  | { entity: "asset_file"; id: string; column: "path" };

export type DatabaseChange = {
  field: DatabaseField;
  before: string | null;
  after: string | null;
};

export type DatabaseObservation = {
  field: DatabaseField;
  result: { kind: "value"; value: string | null } | { kind: "missing" } | { kind: "unreadable" };
};

export type DatabaseEvidence = {
  state: "before" | "after" | "unchanged" | "mixed" | "divergent" | "unavailable";
  fields: Array<{ field: DatabaseField; state: "before" | "after" | "unchanged" | "divergent" | "missing" | "unreadable" }>;
};

function fieldKey(field: DatabaseField): string {
  if (!field || typeof field !== "object" || typeof field.id !== "string" ||
      !field.id.trim() || field.id.includes("\0") ||
      !(field.entity === "asset" && (field.column === "originalPath" || field.column === "libraryId") ||
        field.entity === "asset_file" && field.column === "path")) {
    throw new Error("Ungültiges Datenbankfeld");
  }
  return JSON.stringify([field.entity, field.id, field.column]);
}

function validValue(field: DatabaseField, value: unknown): value is string | null {
  return (value === null && field.entity === "asset" && field.column === "libraryId") ||
    (typeof value === "string" && value.trim().length > 0 && !value.includes("\0"));
}

export function normalizeDatabaseChanges(changes: readonly DatabaseChange[]): DatabaseChange[] {
  if (!Array.isArray(changes) || changes.length === 0) {
    throw new Error("Ungültige Datenbankänderungen");
  }
  const expected = new Map<string, DatabaseChange>();
  for (const change of changes) {
    if (!change || typeof change !== "object") throw new Error("Ungültige Datenbankänderung");
    const key = fieldKey(change.field);
    if (expected.has(key) || !validValue(change.field, change.before) || !validValue(change.field, change.after)) {
      throw new Error("Doppelte oder ungültige Datenbankänderung");
    }
    const field = change.field.entity === "asset"
      ? { entity: "asset" as const, id: change.field.id, column: change.field.column }
      : { entity: "asset_file" as const, id: change.field.id, column: change.field.column };
    expected.set(key, { field, before: change.before, after: change.after });
  }
  return [...expected.values()];
}

export function assessDatabaseEvidence(
  changes: readonly DatabaseChange[],
  observations: readonly DatabaseObservation[]
): DatabaseEvidence {
  if (!Array.isArray(changes) || changes.length === 0 || !Array.isArray(observations)) {
    throw new Error("Ungültige Datenbankänderungen oder Beobachtungen");
  }
  const expected = new Map(normalizeDatabaseChanges(changes).map((change) => [fieldKey(change.field), change]));

  const actual = new Map<string, DatabaseObservation["result"]>();
  for (const observation of observations) {
    if (!observation || typeof observation !== "object") throw new Error("Ungültige Datenbankbeobachtung");
    const key = fieldKey(observation.field);
    if (!expected.has(key) || actual.has(key) || !observation.result || typeof observation.result !== "object") {
      throw new Error("Doppelte oder unbekannte Datenbankbeobachtung");
    }
    const result = observation.result;
    if (!(result.kind === "missing" || result.kind === "unreadable" ||
        result.kind === "value" && validValue(observation.field, result.value))) {
      throw new Error("Ungültiges Ergebnis der Datenbankbeobachtung");
    }
    actual.set(key, result);
  }
  if (actual.size !== expected.size) throw new Error("Unvollständige Datenbankbeobachtungen");

  const fields: DatabaseEvidence["fields"] = [];
  for (const [key, change] of expected) {
    const result = actual.get(key);
    if (!result) throw new Error("Unvollständige Datenbankbeobachtungen");
    let state: DatabaseEvidence["fields"][number]["state"];
    if (result.kind === "missing" || result.kind === "unreadable") state = result.kind;
    else if (result.value === change.before && result.value === change.after) state = "unchanged";
    else if (result.value === change.before) state = "before";
    else if (result.value === change.after) state = "after";
    else state = "divergent";
    fields.push({ field: change.field, state });
  }
  const states = new Set(fields.map((field) => field.state));
  let state: DatabaseEvidence["state"];
  if (states.has("missing") || states.has("unreadable")) state = "unavailable";
  else if (states.has("divergent")) state = "divergent";
  else if (states.has("before") && states.has("after")) state = "mixed";
  else if (states.has("before")) state = "before";
  else if (states.has("after")) state = "after";
  else state = "unchanged";
  return { state, fields };
}

export function assessDatabaseStepEvidence(
  step: Pick<OrganizationDatabaseStep, "state" | "changes">,
  observations: readonly DatabaseObservation[]
): DatabaseEvidence & { singleStepConsistency: "consistent" | "contradictory" | "undetermined" } {
  if (!step || !["intent", "confirmed", "not_applied"].includes(step.state)) {
    throw new Error("Ungültiger Journal-Datenbankschritt");
  }
  const evidence = assessDatabaseEvidence(step.changes, observations);
  let singleStepConsistency: "consistent" | "contradictory" | "undetermined" = "undetermined";
  if (evidence.state === "before" || evidence.state === "after") {
    if (step.state === "confirmed") singleStepConsistency = evidence.state === "after" ? "consistent" : "contradictory";
    else if (step.state === "not_applied") singleStepConsistency = evidence.state === "before" ? "consistent" : "contradictory";
  }
  return { ...evidence, singleStepConsistency };
}
