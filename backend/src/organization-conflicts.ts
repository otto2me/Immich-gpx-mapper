export type AssetAssignment = {
  assetId: string;
  albumId: string;
  targetId: string;
};

export type ConflictDecision =
  | { assetId: string; action: "move"; targetId: string }
  | { assetId: string; action: "skip" };

export type AssetTarget = { targetId: string; albumIds: string[] };
export type AssetConflict = { assetId: string; targets: AssetTarget[] };
export type ResolvedAsset = { assetId: string; targetId: string; albumIds: string[] };
export type AssignmentAnalysis = {
  moves: ResolvedAsset[];
  conflicts: AssetConflict[];
  skipped: string[];
};

function compare(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0;
}

function requireIdentifier(value: string): void {
  if (typeof value !== "string" || !value || value.trim() !== value) {
    throw new Error("Asset-, Album- und Zielkennungen müssen nichtleer und eindeutig sein");
  }
}

export function analyzeAssetAssignments(
  assignments: readonly AssetAssignment[],
  decisions: readonly ConflictDecision[] = []
): AssignmentAnalysis {
  const assets = new Map<string, Map<string, Set<string>>>();
  const albumTargets = new Map<string, string>();
  for (const { assetId, albumId, targetId } of assignments) {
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
    requireIdentifier(decision.assetId);
    if (choices.has(decision.assetId)) throw new Error("Doppelte Konfliktentscheidung");
    if (decision.action === "move") requireIdentifier(decision.targetId);
    else if (decision.action !== "skip") throw new Error("Ungültige Konfliktentscheidung");
    const targets = assets.get(decision.assetId);
    if (!targets || targets.size < 2) throw new Error("Entscheidung gehört nicht zu einem aktuellen Konflikt");
    if (decision.action === "move" && !targets.has(decision.targetId)) {
      throw new Error("Gewähltes Ziel gehört nicht zum Konflikt");
    }
    choices.set(decision.assetId, decision);
  }

  const result: AssignmentAnalysis = { moves: [], conflicts: [], skipped: [] };
  for (const [assetId, targets] of [...assets].sort(([first], [second]) => compare(first, second))) {
    const options = [...targets].sort(([first], [second]) => compare(first, second))
      .map(([targetId, albumIds]) => ({ targetId, albumIds: [...albumIds].sort(compare) }));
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
