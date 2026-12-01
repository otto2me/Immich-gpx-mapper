import { assessDatabaseStepEvidence, type DatabaseEvidence, type DatabaseObservation } from "./organization-database-evidence.js";
import { assessFileEvidence, type FileEvidenceAssessment, type FileObservation } from "./organization-file-evidence.js";
import type { OrganizationJournalEntry } from "./organization-operations.js";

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
