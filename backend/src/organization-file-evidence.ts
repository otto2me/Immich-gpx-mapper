import type { OrganizationFileStep } from "./organization-operations.js";

export type FileObservation =
  | { kind: "missing" }
  | { kind: "file"; size: number; sha256: string }
  | { kind: "not_regular" }
  | { kind: "unreadable" };

export type FileEvidence = "missing" | "matching" | "different" | "not_regular" | "unreadable";
export type FileEvidencePattern = "source_only" | "target_only" | "both" | "neither" | "inconclusive";

export type FileEvidenceAssessment = {
  source: FileEvidence;
  target: FileEvidence;
  pattern: FileEvidencePattern;
  singleStepConsistency: "consistent" | "contradictory" | "undetermined";
};

function validFingerprint(size: unknown, sha256: unknown): boolean {
  return typeof size === "number" && Number.isSafeInteger(size) && size >= 0 &&
    typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256);
}

function assessObservation(observation: FileObservation, size: number, sha256: string): FileEvidence {
  if (!observation || typeof observation !== "object") throw new Error("Ungültige Dateibeobachtung");
  switch (observation.kind) {
    case "missing":
    case "not_regular":
    case "unreadable":
      return observation.kind;
    case "file":
      if (!validFingerprint(observation.size, observation.sha256)) {
        throw new Error("Ungültiger Datei-Fingerabdruck");
      }
      return observation.size === size && observation.sha256 === sha256 ? "matching" : "different";
    default:
      throw new Error("Unbekannte Dateibeobachtung");
  }
}

export function assessFileEvidence(
  step: Pick<OrganizationFileStep, "state" | "size" | "sha256">,
  sourceObservation: FileObservation,
  targetObservation: FileObservation
): FileEvidenceAssessment {
  if (!step || !["intent", "confirmed", "not_applied"].includes(step.state) ||
      !validFingerprint(step.size, step.sha256)) {
    throw new Error("Ungültiger Journal-Dateischritt");
  }

  const source = assessObservation(sourceObservation, step.size, step.sha256);
  const target = assessObservation(targetObservation, step.size, step.sha256);
  let pattern: FileEvidencePattern = "inconclusive";
  if (source === "matching" && target === "missing") pattern = "source_only";
  else if (source === "missing" && target === "matching") pattern = "target_only";
  else if (source === "matching" && target === "matching") pattern = "both";
  else if (source === "missing" && target === "missing") pattern = "neither";

  let singleStepConsistency: FileEvidenceAssessment["singleStepConsistency"] = "undetermined";
  if (pattern === "source_only" || pattern === "target_only") {
    if (step.state === "confirmed") {
      singleStepConsistency = pattern === "target_only" ? "consistent" : "contradictory";
    } else if (step.state === "not_applied") {
      singleStepConsistency = pattern === "source_only" ? "consistent" : "contradictory";
    }
  }
  return { source, target, pattern, singleStepConsistency };
}
