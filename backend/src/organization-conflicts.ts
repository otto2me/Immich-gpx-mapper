import type { TargetNameObservation } from "./organization-target-observation.js";

export type AssetAssignment = {
  assetId: string;
  albumId: string;
  targetId: string;
};

export type ConflictDecision =
  | { assetId: string; action: "move"; targetId: string; expectedTargets: AssetTarget[] }
  | { assetId: string; action: "skip"; expectedTargets: AssetTarget[] };

export type AssetTarget = { targetId: string; albumIds: string[] };
export type AssetConflict = { assetId: string; targets: AssetTarget[] };
export type ResolvedAsset = { assetId: string; targetId: string; albumIds: string[] };
export type AssignmentAnalysis = {
  moves: ResolvedAsset[];
  conflicts: AssetConflict[];
  skipped: string[];
};

export type PlannedFileTarget = {
  stepId: string;
  assetId: string;
  targetDirectoryId: string;
  name: string;
};

export type FileTargetCollision = {
  targetDirectoryId: string;
  name: string;
  files: Array<{ stepId: string; assetId: string }>;
};

export type DirectoryTargetObservations = {
  targetDirectoryId: string;
  names: TargetNameObservation[];
};

function compare(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0;
}

function requireIdentifier(value: string): void {
  if (typeof value !== "string" || !value || value.trim() !== value || value.includes("\0")) {
    throw new Error("Asset-, Album- und Zielkennungen müssen nichtleer und eindeutig sein");
  }
}

function sortedTargets(targets: Map<string, Set<string>>): AssetTarget[] {
  return [...targets].sort(([first], [second]) => compare(first, second))
    .map(([targetId, albumIds]) => ({ targetId, albumIds: [...albumIds].sort(compare) }));
}

function matchesConflictSnapshot(expected: readonly AssetTarget[], current: AssetTarget[]): boolean {
  if (!Array.isArray(expected) || expected.length !== current.length) return false;
  const targets = new Map<string, Set<string>>();
  for (const option of expected) {
    if (!option || typeof option !== "object" || typeof option.targetId !== "string" ||
        !Array.isArray(option.albumIds) || option.albumIds.length === 0 || targets.has(option.targetId)) return false;
    const albums = new Set<string>();
    for (const albumId of option.albumIds) {
      if (typeof albumId !== "string" || albums.has(albumId)) return false;
      albums.add(albumId);
    }
    targets.set(option.targetId, albums);
  }
  return JSON.stringify(sortedTargets(targets)) === JSON.stringify(current);
}

export function analyzeAssetAssignments(
  assignments: readonly AssetAssignment[],
  decisions: readonly ConflictDecision[] = []
): AssignmentAnalysis {
  if (!Array.isArray(assignments) || !Array.isArray(decisions)) throw new Error("Ungültige Zuordnungen oder Konfliktentscheidungen");
  const assets = new Map<string, Map<string, Set<string>>>();
  const albumTargets = new Map<string, string>();
  for (const assignment of assignments) {
    if (!assignment || typeof assignment !== "object") throw new Error("Ungültige Asset-Zuordnung");
    const { assetId, albumId, targetId } = assignment;
    requireIdentifier(assetId);
    requireIdentifier(albumId);
    requireIdentifier(targetId);
    const albumTarget = albumTargets.get(albumId);
    if (albumTarget !== undefined && albumTarget !== targetId) {
      throw new Error("Ein Album darf nur einem Ziel zugeordnet sein");
    }
    albumTargets.set(albumId, targetId);
    let targets = assets.get(assetId);
    if (!targets) {
      targets = new Map();
      assets.set(assetId, targets);
    }
    let albums = targets.get(targetId);
    if (!albums) {
      albums = new Set();
      targets.set(targetId, albums);
    }
    albums.add(albumId);
  }

  const choices = new Map<string, ConflictDecision>();
  for (const decision of decisions) {
    if (!decision || typeof decision !== "object") throw new Error("Ungültige Konfliktentscheidung");
    requireIdentifier(decision.assetId);
    if (choices.has(decision.assetId)) throw new Error("Doppelte Konfliktentscheidung");
    if (decision.action === "move") requireIdentifier(decision.targetId);
    else if (decision.action !== "skip") throw new Error("Ungültige Konfliktentscheidung");
    const targets = assets.get(decision.assetId);
    if (!targets || targets.size < 2) throw new Error("Entscheidung gehört nicht zu einem aktuellen Konflikt");
    if (!matchesConflictSnapshot(decision.expectedTargets, sortedTargets(targets))) {
      throw new Error("Konflikt hat sich seit der Entscheidung geändert");
    }
    if (decision.action === "move" && !targets.has(decision.targetId)) {
      throw new Error("Gewähltes Ziel gehört nicht zum Konflikt");
    }
    choices.set(decision.assetId, decision);
  }

  const result: AssignmentAnalysis = { moves: [], conflicts: [], skipped: [] };
  for (const [assetId, targets] of [...assets].sort(([first], [second]) => compare(first, second))) {
    const options = sortedTargets(targets);
    const choice = choices.get(assetId);
    if (choice?.action === "skip") {
      result.skipped.push(assetId);
    } else if (choice?.action === "move" || options.length === 1) {
      const targetId = choice?.action === "move" ? choice.targetId : options[0].targetId;
      const albumIds = options.flatMap((option) => option.albumIds).sort(compare);
      result.moves.push({ assetId, targetId, albumIds });
    } else {
      result.conflicts.push({ assetId, targets: options });
    }
  }
  return result;
}

function groupPlannedFileTargets(files: readonly PlannedFileTarget[]) {
  if (!Array.isArray(files)) throw new Error("Ungültige Dateiziele");
  const steps = new Set<string>();
  const directories = new Map<string, Map<string, Array<{ stepId: string; assetId: string }>>>();
  for (const file of files) {
    if (!file || typeof file !== "object") throw new Error("Ungültiges Dateiziel");
    requireIdentifier(file.stepId);
    requireIdentifier(file.assetId);
    requireIdentifier(file.targetDirectoryId);
    if (steps.has(file.stepId) || typeof file.name !== "string" || !file.name ||
        file.name === "." || file.name === ".." || file.name.includes("/") || file.name.includes("\0")) {
      throw new Error("Doppeltes oder ungültiges Dateiziel");
    }
    steps.add(file.stepId);
    let names = directories.get(file.targetDirectoryId);
    if (!names) {
      names = new Map();
      directories.set(file.targetDirectoryId, names);
    }
    let targets = names.get(file.name);
    if (!targets) {
      targets = [];
      names.set(file.name, targets);
    }
    targets.push({ stepId: file.stepId, assetId: file.assetId });
  }
  return directories;
}

export function findPlannedFileTargetCollisions(files: readonly PlannedFileTarget[]): FileTargetCollision[] {
  const directories = groupPlannedFileTargets(files);
  const collisions: FileTargetCollision[] = [];
  for (const [targetDirectoryId, names] of [...directories].sort(([a], [b]) => compare(a, b))) {
    for (const [name, targets] of [...names].sort(([a], [b]) => compare(a, b))) {
      if (targets.length > 1) {
        collisions.push({ targetDirectoryId, name, files: targets.sort((a, b) => compare(a.stepId, b.stepId)) });
      }
    }
  }
  return collisions;
}

export function findOccupiedPlannedFileTargets(
  files: readonly PlannedFileTarget[], observations: readonly DirectoryTargetObservations[]
): FileTargetCollision[] {
  const expected = groupPlannedFileTargets(files);
  if (!Array.isArray(observations)) throw new Error("Ungültige Dateizielbeobachtungen");
  const seenDirectories = new Set<string>();
  const occupied: FileTargetCollision[] = [];
  for (const directory of observations) {
    if (!directory || typeof directory !== "object" || typeof directory.targetDirectoryId !== "string" ||
        !Array.isArray(directory.names) || seenDirectories.has(directory.targetDirectoryId)) {
      throw new Error("Ungültige oder doppelte Zielverzeichnisbeobachtung");
    }
    const expectedNames = expected.get(directory.targetDirectoryId);
    if (!expectedNames) throw new Error("Unbekanntes Zielverzeichnis");
    seenDirectories.add(directory.targetDirectoryId);
    const seenNames = new Set<string>();
    for (const observation of directory.names) {
      if (!observation || typeof observation !== "object" || typeof observation.name !== "string" ||
          seenNames.has(observation.name) || !expectedNames.has(observation.name) ||
          (observation.state !== "missing" && observation.state !== "occupied")) {
        throw new Error("Ungültige, doppelte oder unbekannte Dateizielbeobachtung");
      }
      seenNames.add(observation.name);
      if (observation.state === "occupied") {
        const targets = expectedNames.get(observation.name);
        if (!targets) throw new Error("Unbekanntes Dateiziel");
        occupied.push({
          targetDirectoryId: directory.targetDirectoryId, name: observation.name,
          files: targets.sort((a, b) => compare(a.stepId, b.stepId))
        });
      }
    }
    if (seenNames.size !== expectedNames.size) throw new Error("Unvollständige Dateizielbeobachtungen");
  }
  if (seenDirectories.size !== expected.size) throw new Error("Unvollständige Zielverzeichnisbeobachtungen");
  return occupied.sort((a, b) => compare(a.targetDirectoryId, b.targetDirectoryId) || compare(a.name, b.name));
}
