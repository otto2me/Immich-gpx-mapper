import type { AppConfig } from "./config.js";
import {
  collectOrganizationAlbumSnapshot, isOrganizationUuid, supportedOrganizationImmichVersion,
  verifyOrganizationAlbumSnapshotMarker,
  type OrganizationAlbumSnapshot
} from "./organization-album-snapshot.js";
import {
  analyzeAssetAssignments,
  type AssignmentAnalysis,
  type AssetAssignment,
  type ConflictDecision
} from "./organization-conflicts.js";
import { collectOrganizationMultiAlbumAssetInventory, type OrganizationMultiAlbumAssetInventory } from "./organization-album-assets.js";

export type AlbumTargetSelection = { albumId: string; targetId: string };

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value && !value.includes("\0");
}

function selectedTargets(selections: readonly AlbumTargetSelection[]): Map<string, string> {
  if (!Array.isArray(selections)) throw new Error("Ungültige Albumauswahl");
  const targets = new Map<string, string>();
  for (const selection of selections) {
    if (!selection || typeof selection !== "object" || !validId(selection.albumId) ||
        !validId(selection.targetId) || targets.has(selection.albumId)) {
      throw new Error("Ungültige oder doppelte Albumzielauswahl");
    }
    targets.set(selection.albumId, selection.targetId);
  }
  return targets;
}

export function analyzeAlbumSnapshots(
  selections: readonly AlbumTargetSelection[],
  snapshots: readonly OrganizationAlbumSnapshot[],
  decisions: readonly ConflictDecision[] = []
): AssignmentAnalysis {
  if (!Array.isArray(selections) || !Array.isArray(snapshots)) {
    throw new Error("Ungültige Albumauswahl oder Bestandsaufnahmen");
  }
  const targets = selectedTargets(selections);
  const seenAlbums = new Set<string>();
  const assignments: AssetAssignment[] = [];
  for (const snapshot of snapshots) {
    if (!snapshot || typeof snapshot !== "object" || !validId(snapshot.albumId) ||
        !targets.has(snapshot.albumId) || seenAlbums.has(snapshot.albumId) ||
        typeof snapshot.updatedAt !== "string" || !Number.isFinite(Date.parse(snapshot.updatedAt)) ||
        !Array.isArray(snapshot.assetIds)) {
      throw new Error("Ungültige, doppelte oder unbekannte Album-Bestandsaufnahme");
    }
    seenAlbums.add(snapshot.albumId);
    const targetId = targets.get(snapshot.albumId);
    if (targetId === undefined) throw new Error("Albumziel fehlt");
    const assets = new Set<string>();
    for (const assetId of snapshot.assetIds) {
      if (!validId(assetId) || assets.has(assetId)) throw new Error("Ungültiges oder doppeltes Asset in Bestandsaufnahme");
      assets.add(assetId);
      assignments.push({ albumId: snapshot.albumId, assetId, targetId });
    }
  }
  if (seenAlbums.size !== targets.size) throw new Error("Album-Bestandsaufnahmen sind unvollständig");
  return analyzeAssetAssignments(assignments, decisions);
}

export async function collectAlbumAssignmentAnalysis(
  config: AppConfig, apiKey: string, version: string,
  selections: readonly AlbumTargetSelection[], decisions: readonly ConflictDecision[] = [], signal?: AbortSignal
): Promise<AssignmentAnalysis> {
  const targets = selectedTargets(selections);
  const stableSelections = [...targets].map(([albumId, targetId]) => ({ albumId, targetId }));
  if (!stableSelections.length || stableSelections.some(({ albumId }) => !isOrganizationUuid(albumId))) {
    throw new Error("Ungültige Albumauswahl für die Immich-Abfrage");
  }
  if (version !== supportedOrganizationImmichVersion) throw new Error("Immich-Version für die Albumprüfung nicht unterstützt");
  if (!apiKey) throw new Error("Immich API ist nicht konfiguriert");
  const snapshots: OrganizationAlbumSnapshot[] = [];
  let totalAssets = 0;
  for (const { albumId } of stableSelections) {
    const snapshot = await collectOrganizationAlbumSnapshot(config, apiKey, version, albumId, signal);
    totalAssets += snapshot.assetIds.length;
    if (totalAssets > 100_000) {
      throw Object.assign(new Error("Ausgewählte Alben überschreiten zusammen die Prüfgrenze von 100000 Asset-Zuordnungen"), { statusCode: 422 });
    }
    snapshots.push(snapshot);
  }
  for (const snapshot of snapshots) {
    await verifyOrganizationAlbumSnapshotMarker(config, apiKey, snapshot, signal);
  }
  signal?.throwIfAborted();
  return analyzeAlbumSnapshots(stableSelections, snapshots, decisions);
}

export async function collectAlbumAssignmentAnalysisWithMetadata(
  config: AppConfig, apiKey: string, version: string, selections: readonly AlbumTargetSelection[],
  decisions: readonly ConflictDecision[] = [], signal?: AbortSignal
): Promise<OrganizationMultiAlbumAssetInventory & { analysis: AssignmentAnalysis }> {
  const targets = selectedTargets(selections);
  const stableSelections = [...targets].map(([albumId, targetId]) => ({ albumId, targetId }));
  const stableDecisions = structuredClone(decisions);
  const inventory = await collectOrganizationMultiAlbumAssetInventory(
    config, apiKey, version, stableSelections.map(({ albumId }) => albumId), signal
  );
  return { ...inventory, analysis: analyzeAlbumSnapshots(stableSelections, inventory.albums, stableDecisions) };
}
