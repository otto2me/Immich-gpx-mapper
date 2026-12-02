import { isOrganizationUuid } from "./organization-album-snapshot.js";
import type { OrganizationDatabaseAsset, OrganizationDatabaseLibrary } from "./organization-postgres-assets.js";
import { isCanonicalOrganizationAbsolutePath } from "./organization-source-paths.js";

export const organizationAssetBlockers = [
  "external_library_unavailable", "external_library_owner_mismatch", "external_source_outside_library",
  "offline_asset", "trashed_asset", "deleted_asset", "inconsistent_asset_state", "unknown_asset_status",
  "unsupported_asset_type", "live_photo_counterpart_not_selected", "invalid_live_photo_counterpart",
  "live_photo_counterpart_not_movable"
] as const;
export type OrganizationAssetBlocker = typeof organizationAssetBlockers[number];

export function isOrganizationAssetBlocker(value: unknown): value is OrganizationAssetBlocker {
  return organizationAssetBlockers.some((reason) => reason === value);
}

export type OrganizationAssetSkipDecision = {
  assetId: string;
  action: "skip";
  expectedReasons: OrganizationAssetBlocker[];
};

export type OrganizationAssetEligibility = {
  assets: Array<{ assetId: string; reasons: OrganizationAssetBlocker[]; state: "eligible" | "blocked" | "skipped" }>;
  eligibleAssetIds: string[];
  blockedAssetIds: string[];
  skippedAssetIds: string[];
  ready: boolean;
  partial: boolean;
  skipGroups: string[][];
};

function compare(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0;
}

function sameReasons(expected: readonly string[], actual: readonly OrganizationAssetBlocker[]): boolean {
  if (!Array.isArray(expected) || expected.length !== actual.length ||
      expected.some((reason) => typeof reason !== "string") || new Set(expected).size !== expected.length) return false;
  return [...expected].sort(compare).join("\n") === [...actual].sort(compare).join("\n");
}

function addReason(reasons: Map<string, Set<OrganizationAssetBlocker>>, assetId: string, reason: OrganizationAssetBlocker): void {
  const assetReasons = reasons.get(assetId);
  if (!assetReasons) throw new Error("Live-Photo-Gegenstück fehlt in der Assetauswahl");
  assetReasons.add(reason);
}

export function analyzeOrganizationAssetEligibility(
  assets: readonly OrganizationDatabaseAsset[], decisions: readonly OrganizationAssetSkipDecision[] = [],
  libraries: readonly OrganizationDatabaseLibrary[] = []
): OrganizationAssetEligibility {
  if (!Array.isArray(assets) || assets.length > 1000 || !Array.isArray(decisions) || !Array.isArray(libraries) ||
      libraries.length > 1000) {
    throw new Error("Ungültige Asset-Eignungsprüfung");
  }
  const stableLibraries: readonly OrganizationDatabaseLibrary[] = libraries;
  if (new Set(stableLibraries.map((library) => library.id)).size !== stableLibraries.length) {
    throw new Error("Ungültige Asset-Eignungsprüfung");
  }
  const byId = new Map<string, OrganizationDatabaseAsset>();
  const reasons = new Map<string, Set<OrganizationAssetBlocker>>();
  for (const asset of assets) {
    if (!asset || !isOrganizationUuid(asset.id) || byId.has(asset.id)) {
      throw new Error("Ungültige oder doppelte Assets in der Eignungsprüfung");
    }
    byId.set(asset.id, asset);
    const current = new Set<OrganizationAssetBlocker>();
    if (asset.isExternal) {
      const library = stableLibraries.find((item) => item.id === asset.libraryId);
      if (!library || library.deletedAt !== null) current.add("external_library_unavailable");
      else {
        if (library.ownerId !== asset.ownerId) current.add("external_library_owner_mismatch");
        if (!isCanonicalOrganizationAbsolutePath(asset.originalPath) ||
            library.importPaths.length === 0 ||
            !library.importPaths.every(isCanonicalOrganizationAbsolutePath) ||
            !library.importPaths.some((path) => asset.originalPath.startsWith(`${path}/`))) {
          current.add("external_source_outside_library");
        }
      }
    }
    if (asset.isOffline) current.add("offline_asset");
    if (asset.status === "trashed") current.add("trashed_asset");
    else if (asset.status === "deleted") current.add("deleted_asset");
    else if (asset.status !== "active") current.add("unknown_asset_status");
    if (asset.status === "active" && asset.deletedAt !== null) current.add("inconsistent_asset_state");
    if (!["IMAGE", "VIDEO", "AUDIO", "OTHER"].includes(asset.type)) current.add("unsupported_asset_type");
    reasons.set(asset.id, current);
  }
  const pairs: Array<{ photoId: string; videoId: string }> = [];
  for (const asset of assets) {
    if (asset.livePhotoVideoId === null) continue;
    const video = byId.get(asset.livePhotoVideoId);
    if (!video) {
      addReason(reasons, asset.id, "live_photo_counterpart_not_selected");
      continue;
    }
    if (video.type !== "VIDEO" || asset.type !== "IMAGE") {
      addReason(reasons, asset.id, "invalid_live_photo_counterpart");
      addReason(reasons, video.id, "invalid_live_photo_counterpart");
      continue;
    }
    pairs.push({ photoId: asset.id, videoId: video.id });
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const { photoId, videoId } of pairs) {
      if (reasons.get(photoId)?.size && !reasons.get(videoId)?.has("live_photo_counterpart_not_movable")) {
        addReason(reasons, videoId, "live_photo_counterpart_not_movable");
        changed = true;
      }
      if (reasons.get(videoId)?.size && !reasons.get(photoId)?.has("live_photo_counterpart_not_movable")) {
        addReason(reasons, photoId, "live_photo_counterpart_not_movable");
        changed = true;
      }
    }
  }
  const choices = new Map<string, OrganizationAssetSkipDecision>();
  for (const decision of decisions) {
    if (!decision || typeof decision !== "object" || !isOrganizationUuid(decision.assetId) ||
        decision.action !== "skip" || choices.has(decision.assetId)) {
      throw Object.assign(new Error("Ungültige oder doppelte Asset-Überspringentscheidung"), { statusCode: 400 });
    }
    const current = reasons.get(decision.assetId);
    if (!current?.size || !sameReasons(decision.expectedReasons, [...current])) {
      throw Object.assign(new Error("Asset-Überspringentscheidung passt nicht mehr zur aktuellen Prüfung"), { statusCode: 409 });
    }
    choices.set(decision.assetId, decision);
  }
  for (const { photoId, videoId } of pairs) {
    if (choices.has(photoId) !== choices.has(videoId)) {
      throw Object.assign(new Error("Ein Live-Photo-Paar muss gemeinsam übersprungen werden"), { statusCode: 400 });
    }
  }
  const result = [...byId.keys()].sort(compare).map((assetId) => {
    const assetReasons = [...(reasons.get(assetId) ?? [])].sort(compare);
    return {
      assetId, reasons: assetReasons,
      state: assetReasons.length === 0 ? "eligible" as const : choices.has(assetId) ? "skipped" as const : "blocked" as const
    };
  });
  const eligibleAssetIds = result.filter((asset) => asset.state === "eligible").map((asset) => asset.assetId);
  const blockedAssetIds = result.filter((asset) => asset.state === "blocked").map((asset) => asset.assetId);
  const skippedAssetIds = result.filter((asset) => asset.state === "skipped").map((asset) => asset.assetId);
  const groups = new Map(result.filter((asset) => asset.reasons.length > 0).map((asset) => [asset.assetId, new Set([asset.assetId])]));
  for (const { photoId, videoId } of pairs) {
    const first = groups.get(photoId);
    const second = groups.get(videoId);
    if (!first || !second || first === second) continue;
    const merged = new Set([...first, ...second]);
    for (const id of merged) groups.set(id, merged);
  }
  const skipGroups = [...new Set(groups.values())].map((group) => [...group].sort(compare))
    .sort((a, b) => compare(a[0], b[0]));
  return { assets: result, eligibleAssetIds, blockedAssetIds, skippedAssetIds,
    ready: blockedAssetIds.length === 0, partial: skippedAssetIds.length > 0, skipGroups };
}

export function validateOrganizationLivePhotoAssignments(
  assets: readonly Pick<OrganizationDatabaseAsset, "id" | "type" | "livePhotoVideoId">[],
  moves: readonly { assetId: string; targetId: string }[], skippedAssetIds: readonly string[]
): void {
  if (!Array.isArray(assets) || !Array.isArray(moves) || !Array.isArray(skippedAssetIds)) {
    throw new Error("Ungültige Live-Photo-Zielprüfung");
  }
  const byId = new Map<string, Pick<OrganizationDatabaseAsset, "id" | "type" | "livePhotoVideoId">>();
  for (const asset of assets) {
    if (!asset || !isOrganizationUuid(asset.id) || byId.has(asset.id) ||
        !(asset.livePhotoVideoId === null || isOrganizationUuid(asset.livePhotoVideoId)) ||
        typeof asset.type !== "string") throw new Error("Ungültige Live-Photo-Assetauswahl");
    byId.set(asset.id, asset);
  }
  const targetByAsset = new Map<string, string>();
  for (const move of moves) {
    if (!move || !isOrganizationUuid(move.assetId) || !byId.has(move.assetId) ||
        typeof move.targetId !== "string" || !move.targetId || targetByAsset.has(move.assetId)) {
      throw new Error("Ungültige oder doppelte Live-Photo-Zielzuordnung");
    }
    targetByAsset.set(move.assetId, move.targetId);
  }
  const skipped = new Set<string>();
  for (const assetId of skippedAssetIds) {
    if (!isOrganizationUuid(assetId) || !byId.has(assetId) || skipped.has(assetId) || targetByAsset.has(assetId)) {
      throw new Error("Ungültige Live-Photo-Überspringauswahl");
    }
    skipped.add(assetId);
  }
  for (const asset of assets) {
    if (asset.livePhotoVideoId === null) continue;
    const video = byId.get(asset.livePhotoVideoId);
    const photoTarget = targetByAsset.get(asset.id);
    const videoTarget = targetByAsset.get(asset.livePhotoVideoId);
    if (!video) {
      if (photoTarget !== undefined) throw new Error("Live-Photo-Gegenstück ist nicht im Move-Plan enthalten");
      continue;
    }
    if (asset.type !== "IMAGE" || video.type !== "VIDEO") {
      throw new Error("Live-Photo-Verknüpfung ist ungültig");
    }
    if (skipped.has(asset.id) || skipped.has(video.id)) {
      if (!skipped.has(asset.id) || !skipped.has(video.id) ||
          photoTarget !== undefined || videoTarget !== undefined) {
        throw new Error("Ein Live-Photo-Paar muss gemeinsam übersprungen werden");
      }
    } else if (photoTarget !== undefined || videoTarget !== undefined) {
      if (photoTarget === undefined || videoTarget === undefined || photoTarget !== videoTarget) {
        throw new Error("Ein Live-Photo-Paar muss am selben Ziel verschoben werden");
      }
    }
  }
}
