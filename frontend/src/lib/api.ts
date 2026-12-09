export type Album = {
  id: string;
  albumName: string;
  description?: string | null;
  albumThumbnailAssetId?: string | null;
  assetCount?: number;
  assets?: Asset[];
  ownerId?: string;
  visibility?: "private" | "shared" | "public";
  isOwner?: boolean;
  available?: boolean;
};
export type AuthUser = { id: string; username: string; role: "admin" | "user" };
export type Account = AuthUser & { createdAt: string; immichApiKeyConfigured: boolean };
export type AdminAlbum = {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerHasImmichKey: boolean;
  visibility: "private" | "shared" | "public";
  metadata: { albumName?: string };
};
export type SharedTour = Pick<Tour, "id" | "title" | "date" | "distanceKm" | "elevationGainM" | "hasKomootMap"> &
  Partial<Pick<Tour, "activityType">>;

export type Asset = {
  id: string;
  type?: string;
  originalFileName?: string;
  fileCreatedAt?: string;
};

export type MapMarker = {
  id: string;
  lat: number;
  lon: number;
  city: string | null;
  state: string | null;
  country: string | null;
};

export type AlbumAssetPage = {
  items: Asset[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
};

export type Tour = {
  id?: string;
  title: string;
  date: string | null;
  timeZone: string;
  startTime: string | null;
  endTime: string | null;
  activityType: "hike" | "bike";
  komootLink: string;
  description: string;
  direction: string;
  distanceKm: number | null;
  elevationGainM: number | null;
  hasGpx: boolean;
  hasKomootMap: boolean;
  hasElevationProfile: boolean;
};

export type Comment = {
  id: string;
  author: string | null;
  text: string;
  created_at: string;
};

export type ReportPhoto = { assetId: string; caption: string };
export type ReportChapter = {
  id: string;
  title: string;
  date: string | null;
  text: string;
  tourId: string | null;
  photos: ReportPhoto[];
};
export type TravelReport = {
  id?: string;
  title: string;
  introduction: string;
  chapters: ReportChapter[];
  isPrivate?: boolean;
  revision: number;
  updatedAt?: string;
};

export type ReportShare = {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
};

export type SharedReportData = { report: TravelReport; albumId: string; tours: SharedTour[] };

export type AppSettings = {
  sharingEnabled: boolean;
  komootDefault: "embed" | "local";
  backupMode: "off" | "interval" | "changes" | "both";
  backupIntervalDays: number;
  backupKeep: number;
  organizationPreviewMaxGb: number;
};
export type BackupInfo = { name: string; size: number; createdAt: string; kind: "backup" | "safety" };
export type AlbumOrganizationStatus = {
  immichApiKeyConfigured: boolean;
  immichVersion: string | null;
  keyVerification: "unconfigured" | "verified" | "unsupported";
  missingReadPermissions: string[];
};
export type PostgresToolStatus = { available: boolean; version: string | null };
export type FolderRoot = { id: string; label: string };
export type FolderListing = {
  rootId: string;
  segments: string[];
  entries: Array<{ name: string; available: boolean; reason: "unreadable" | "mount" | null }>;
};
export type FolderCapacity = { rootId: string; segments: string[]; availableBytes: string };
export type OrganizationAlbumOverlaps = { albumIds: string[]; groups: Array<{ albumIds: string[]; assetCount: number }> };
export type OrganizationAlbumTargetPreflight = {
  albumId: string; selection: { rootId: string; segments: string[] }; checksPassed: boolean;
  fileCount: number; plannedCollisionCount: number; occupiedTargetCount: number;
  libraryBlockers: Array<{ stepId: string; assetId: string; reasons: string[] }>;
};
export type OrganizationPermissionPolicy = "target-shared-users-immich-v1" | "target-parent-scoped-users-immich-v1" |
  "target-directory-inherited-v1";
function isOrganizationPermissionPolicy(value: unknown): value is OrganizationPermissionPolicy {
  return value === "target-shared-users-immich-v1" || value === "target-parent-scoped-users-immich-v1" ||
    value === "target-directory-inherited-v1";
}
export type OrganizationMovePreview = {
  schemaVersion: 1; immichVersion: "3.3.5"; albumId: string;
  selection: { rootId: string; segments: string[] }; snapshotId: string; revision: string;
  observedAt: string; checksPassed: boolean; requiredBytes: string; availableBytes: string;
  capacitySufficient: boolean; activeFileCount: number; skippedAssetIds: string[];
  permissionPolicy?: OrganizationPermissionPolicy;
  sourceExclusions?: { revision: string; assets: Array<{ assetId: string; livePhotoVideoId: string | null; reasons: string[] }> };
  filesystem?: { targetId: string; targetDeviceId?: string; capacityPoolId?: string; sources: Array<{ stepId: string; fileId: string; parentId: string }> };
  assets: Array<{
    assetId: string; libraryId: string; targetLibraryId?: string | null; livePhotoVideoId: string | null; skipped: boolean;
    files: Array<{
      stepId: string; kind: "original" | "sidecar"; sidecarId: string | null; isEdited: boolean;
      sourcePath: string; targetPath: string; size: number; sha256: string; blockers: string[];
    }>;
  }>;
};
export type OrganizationAlbumAssetDetails = {
  albumId: string; assetCount: number; trashedCount: number; offlineCount: number;
  livePhotoCount: number; withoutLibraryCount: number;
};
export type OrganizationAlbumFileEvidence = {
  albumId: string;
  revision: string;
  skipGroups: string[][];
  immichVersion: string;
  schemaChecked: "asset_file, asset, library";
  maxBytes: number;
  ready: boolean;
  partial: boolean;
  eligibility: Array<{ assetId: string; reasons: string[]; state: "eligible" | "blocked" | "skipped" }>;
  counts: {
    assets: number; eligible: number; blocked: number; skipped: number;
    originals: number; originalBytes: number; sidecars: number; sidecarBytes: number;
  };
};

export type OrganizationPreviewReference = { albumId: string; expectedRevision: string };
export type OrganizationGlobalDecision = {
  assetId: string; expectedTargets: Array<{ targetId: string; albumIds: string[] }>;
} & ({ action: "move"; targetId: string } | { action: "skip" });
export type OrganizationComparisonResolution = {
  decisions: OrganizationGlobalDecision[];
  moves: Array<{ assetId: string; targetId: string; albumIds: string[] }>;
  conflicts: OrganizationPreviewComparison["conflicts"];
  skipped: string[];
  fileCount: number;
  requiredBytes: string;
  confirmedSourceExclusions?: string[];
  pendingSourceExclusions?: string[];
  blockers: Array<{ assetId: string; stepId: string; targetPath: string; reasons: string[] }>;
  capacity?: {
    filesystems: Array<{ filesystemId: string; requiredBytes: string; availableBytes: string; sufficient: boolean }>;
    sufficient: boolean;
    /** @deprecated Legacy snapshot field; not a media backup requirement or capacity gate. */
    fileBackupBytes: string;
  };
};
export type OrganizationPreviewComparison = {
  previews: OrganizationMovePreview[];
  assetCount: number;
  assignmentCount: number;
  conflicts: Array<{ assetId: string; targets: Array<{ targetId: string; albumIds: string[] }> }>;
  comparisonId: string;
  filesystemChecked?: true;
  sourceExclusions?: Array<{ assetId: string; albumIds: string[]; excludedAlbumIds: string[] }>;
  sourceExclusionsRequireRefresh?: true;
  resolution?: OrganizationComparisonResolution;
};
export type OrganizationComparisonChoices = {
  expectedComparisonId: string; decisions: OrganizationGlobalDecision[]; confirmedSourceExclusions?: string[];
};
export type OrganizationPlan = {
  schemaVersion: 1; planId: string; revision: string; versionId: string; savedAt: string;
  state: "draft"; executionAllowed: false;
  comparison: OrganizationPreviewComparison;
  resolution: OrganizationComparisonResolution;
};

function parseOrganizationGlobalDecision(item: unknown): OrganizationGlobalDecision {
  const invalid = () => new Error("Ungültige globale Zielentscheidung");
  if (!isRecord(item) || !isUuid(item.assetId) || !Array.isArray(item.expectedTargets)) throw invalid();
  const expectedTargets = item.expectedTargets.map((target: unknown) => {
    if (!isRecord(target) || typeof target.targetId !== "string" || !Array.isArray(target.albumIds) ||
        !target.albumIds.every(isUuid)) throw invalid();
    return { targetId: target.targetId, albumIds: target.albumIds };
  });
  if (item.action === "skip") return { assetId: item.assetId, action: "skip", expectedTargets };
  if (item.action !== "move" || typeof item.targetId !== "string") throw invalid();
  return { assetId: item.assetId, action: "move", targetId: item.targetId, expectedTargets };
}

export function parseOrganizationPlan(value: unknown, albumIds: readonly string[],
  expected?: { references: OrganizationPreviewReference[]; choices: OrganizationComparisonChoices }
): OrganizationPlan | null {
  const invalid = () => new Error("Ungültige Antwort zur gespeicherten Gesamtplanung");
  if (!isRecord(value) || !("plan" in value)) throw invalid();
  if (value.plan === null) {
    if (expected) throw invalid();
    return null;
  }
  const plan = value.plan;
  if (!isRecord(plan) || plan.schemaVersion !== 1 || plan.state !== "draft" || plan.executionAllowed !== false ||
      typeof plan.planId !== "string" || !/^[0-9a-f]{64}$/.test(plan.planId) ||
      typeof plan.revision !== "string" || !/^[0-9a-f]{64}$/.test(plan.revision) ||
      !isUuid(plan.versionId) || typeof plan.savedAt !== "string" || !Number.isFinite(Date.parse(plan.savedAt)) ||
      !isRecord(plan.comparison) || !Array.isArray(plan.comparison.previews) || !isRecord(plan.resolution) ||
      !Array.isArray(plan.resolution.decisions)) throw invalid();
  const references = plan.comparison.previews.map((item: unknown) => {
    if (!isRecord(item) || !isUuid(item.albumId) || typeof item.revision !== "string") throw invalid();
    return { albumId: item.albumId, expectedRevision: item.revision };
  });
  if (JSON.stringify(references.map((item) => item.albumId).sort()) !== JSON.stringify([...albumIds].sort())) throw invalid();
  const decisions = plan.resolution.decisions.map(parseOrganizationGlobalDecision);
  if (typeof plan.comparison.comparisonId !== "string") throw invalid();
  if ("confirmedSourceExclusions" in plan.resolution && (!Array.isArray(plan.resolution.confirmedSourceExclusions) ||
      !plan.resolution.confirmedSourceExclusions.every(isUuid))) throw invalid();
  const choices = expected?.choices ?? { expectedComparisonId: plan.comparison.comparisonId, decisions,
    confirmedSourceExclusions: Array.isArray(plan.resolution.confirmedSourceExclusions) ? plan.resolution.confirmedSourceExclusions : [] };
  const checked = parseOrganizationPreviewComparison({ ...plan.comparison, resolution: plan.resolution }, expected?.references ?? references, choices);
  if (!checked.resolution) throw invalid();
  const { resolution, ...comparison } = checked;
  return { schemaVersion: 1, planId: plan.planId, revision: plan.revision, versionId: plan.versionId,
    savedAt: plan.savedAt, state: "draft", executionAllowed: false, comparison, resolution };
}

export function parseOrganizationPreviewComparison(
  value: unknown, references: readonly OrganizationPreviewReference[],
  choices?: OrganizationComparisonChoices
): OrganizationPreviewComparison {
  const invalid = () => new Error("Ungültige Antwort zum Albumvorschau-Vergleich");
  const expected = new Map(references.map((reference) => [reference.albumId, reference.expectedRevision]));
  if (!isRecord(value) || !Array.isArray(value.previews) || references.length < 2 || references.length > 10 ||
      expected.size !== references.length || value.previews.length !== expected.size) throw invalid();
  const seen = new Set<string>();
  const previews = value.previews.map((item: unknown) => {
    if (!isRecord(item) || typeof item.albumId !== "string" || seen.has(item.albumId) || !expected.has(item.albumId)) throw invalid();
    const preview = parseOrganizationMovePreview({ preview: item }, item.albumId);
    if (!preview || preview.revision !== expected.get(item.albumId)) throw invalid();
    seen.add(item.albumId);
    return preview;
  });
  if (previews.some((preview) => preview.permissionPolicy !== previews[0].permissionPolicy)) throw invalid();
  const assets = new Map<string, Map<string, Set<string>>>();
  const exclusions = comparisonSourceExclusions(previews);
  const excludedIds = new Set(exclusions.map((source) => source.assetId));
  if (exclusions.length ? JSON.stringify(value.sourceExclusions) !== JSON.stringify(exclusions) : "sourceExclusions" in value) throw invalid();
  const requireRefresh = exclusions.some((source) => source.albumIds.length !== source.excludedAlbumIds.length);
  if (requireRefresh ? value.sourceExclusionsRequireRefresh !== true : "sourceExclusionsRequireRefresh" in value) throw invalid();
  if (previews.reduce((total, preview) => total + preview.assets.reduce((count, asset) => count + asset.files.length, 0) +
      (preview.sourceExclusions?.assets.length ?? 0), 0) > 1000) throw invalid();
  for (const preview of previews) {
    for (const asset of preview.assets) {
      if (excludedIds.has(asset.assetId)) continue;
      const original = asset.files.find((file) => file.kind === "original");
      if (!original) throw invalid();
      const targetId = original.targetPath.slice(0, original.targetPath.lastIndexOf("/")) || "/";
      const targets = assets.get(asset.assetId) ?? new Map<string, Set<string>>();
      const albums = targets.get(targetId) ?? new Set<string>();
      albums.add(preview.albumId);
      targets.set(targetId, albums);
      assets.set(asset.assetId, targets);
    }
  }
  const compare = (first: string, second: string) => first < second ? -1 : first > second ? 1 : 0;
  const conflicts = [...assets].filter(([, targets]) => targets.size > 1).sort(([a], [b]) => compare(a, b)).map(([assetId, targets]) => ({
    assetId, targets: [...targets].sort(([a], [b]) => compare(a, b)).map(([targetId, albumIds]) => ({
      targetId, albumIds: [...albumIds].sort()
    }))
  }));
  const assignmentCount = [...assets.values()].reduce((total, targets) => total + targets.size, 0);
  if (value.assetCount !== assets.size + excludedIds.size || value.assignmentCount !== assignmentCount ||
      typeof value.comparisonId !== "string" || !/^[0-9a-f]{64}$/.test(value.comparisonId) ||
      JSON.stringify(value.conflicts) !== JSON.stringify(conflicts)) throw invalid();
  const filesystemChecked = validateComparisonFilesystem(previews);
  if (filesystemChecked ? value.filesystemChecked !== true : "filesystemChecked" in value) throw invalid();
  const result: OrganizationPreviewComparison = { previews, assetCount: assets.size + excludedIds.size, assignmentCount, conflicts, comparisonId: value.comparisonId,
    ...(exclusions.length ? { sourceExclusions: exclusions } : {}),
    ...(requireRefresh ? { sourceExclusionsRequireRefresh: true } : {}) };
  if (filesystemChecked) result.filesystemChecked = true;
  if (choices) {
    if (value.comparisonId !== choices.expectedComparisonId || !isRecord(value.resolution)) throw invalid();
    const confirmed = [...(choices.confirmedSourceExclusions ?? [])].sort();
    if (requireRefresh && confirmed.length) throw invalid();
    if (new Set(confirmed).size !== confirmed.length || confirmed.some((id) => !excludedIds.has(id))) throw invalid();
    for (const preview of previews) for (const asset of [...preview.assets, ...(preview.sourceExclusions?.assets ?? [])]) {
      if (asset.livePhotoVideoId && excludedIds.has(asset.assetId) && excludedIds.has(asset.livePhotoVideoId) &&
          confirmed.includes(asset.assetId) !== confirmed.includes(asset.livePhotoVideoId)) throw invalid();
    }
    const decisions = [...choices.decisions].sort((a, b) => compare(a.assetId, b.assetId));
    const byAsset = new Map(decisions.map((decision) => [decision.assetId, decision]));
    if (byAsset.size !== decisions.length || decisions.some((decision) => {
      const conflict = conflicts.find((item) => item.assetId === decision.assetId);
      return !conflict || JSON.stringify(decision.expectedTargets) !== JSON.stringify(conflict.targets) ||
        (decision.action !== "skip" && (decision.action !== "move" || !conflict.targets.some((target) => target.targetId === decision.targetId)));
    })) throw invalid();
    const moves: OrganizationComparisonResolution["moves"] = [];
    const unresolved: typeof conflicts = [];
    const skipped: string[] = [];
    for (const [assetId, targets] of [...assets].sort(([a], [b]) => compare(a, b))) {
      const decision = byAsset.get(assetId);
      const options = [...targets.keys()].sort();
      if (decision?.action === "skip") skipped.push(assetId);
      else if (options.length === 1 || decision?.action === "move") {
        moves.push({ assetId, targetId: decision?.action === "move" ? decision.targetId : options[0],
          albumIds: [...targets.values()].flatMap((ids) => [...ids]).sort() });
      } else {
        const conflict = conflicts.find((item) => item.assetId === assetId);
        if (!conflict) throw invalid();
        unresolved.push(conflict);
      }
    }
    for (const asset of previews.flatMap((preview) => preview.assets).filter((asset) => !excludedIds.has(asset.assetId))) {
      if (asset.livePhotoVideoId) {
        const first = moves.find((move) => move.assetId === asset.assetId);
        const second = moves.find((move) => move.assetId === asset.livePhotoVideoId);
        if (skipped.includes(asset.assetId) !== skipped.includes(asset.livePhotoVideoId) ||
            first && second && first.targetId !== second.targetId) throw invalid();
      }
    }
    const files = moves.flatMap((move) => {
      const candidates = previews.flatMap((preview) => preview.assets).filter((asset) => asset.assetId === move.assetId &&
        asset.files.some((file) => file.kind === "original" &&
          (file.targetPath.slice(0, file.targetPath.lastIndexOf("/")) || "/") === move.targetId));
      if (!candidates.length) throw invalid();
      return candidates[0].files.map((file) => ({ ...file, assetId: move.assetId,
        reasons: [...new Set(candidates.flatMap((asset) => asset.files.filter((candidate) => candidate.stepId === file.stepId)
          .flatMap((candidate) => candidate.blockers.filter((reason) => reason !== "target_name_collision"))))] }));
    });
    const blockers = files.flatMap((file) => {
      const reasons = [...file.reasons];
      if (files.filter((candidate) => candidate.targetPath === file.targetPath).length > 1) reasons.push("target_name_collision");
      return reasons.length ? [{ assetId: file.assetId, stepId: file.stepId, targetPath: file.targetPath, reasons: reasons.sort() }] : [];
    });
    const capacity = comparisonCapacity(previews, files);
    const resolution = { moves, conflicts: unresolved, skipped, decisions,
      fileCount: files.length, requiredBytes: files.reduce((total, file) => total + BigInt(file.size), 0n).toString(), blockers,
      ...(capacity ? { capacity } : {}),
      ...(exclusions.length ? { confirmedSourceExclusions: confirmed,
        pendingSourceExclusions: [...excludedIds].filter((id) => !confirmed.includes(id)).sort() } : {}) };
    if (!Array.isArray(value.resolution.decisions) ||
        JSON.stringify(value.resolution.decisions.map(parseOrganizationGlobalDecision)) !==
          JSON.stringify(decisions.map(parseOrganizationGlobalDecision))) throw invalid();
    for (const key of ["moves", "conflicts", "skipped", "fileCount", "requiredBytes", "blockers", "confirmedSourceExclusions", "pendingSourceExclusions"] as const) {
      if (JSON.stringify(value.resolution[key]) !== JSON.stringify(resolution[key])) throw invalid();
    }
    const observed = value.resolution.capacity;
    if (capacity) {
      if (!isRecord(observed) || observed.sufficient !== capacity.sufficient || observed.fileBackupBytes !== capacity.fileBackupBytes ||
          !Array.isArray(observed.filesystems) || observed.filesystems.length !== capacity.filesystems.length ||
          !observed.filesystems.every((group: unknown, index: number) => {
            const expected = capacity.filesystems[index];
            return isRecord(group) && group.filesystemId === expected.filesystemId && group.requiredBytes === expected.requiredBytes &&
              group.availableBytes === expected.availableBytes && group.sufficient === expected.sufficient;
          })) throw invalid();
    } else if ("capacity" in value.resolution) throw invalid();
    result.resolution = resolution;
  } else if ("resolution" in value) throw invalid();
  return result;
}

function comparisonSourceExclusions(previews: readonly OrganizationMovePreview[]) {
  const all = previews.flatMap((preview) => [...preview.assets, ...(preview.sourceExclusions?.assets ?? [])]);
  const inventory = new Set(all.map((asset) => asset.assetId));
  const excluded = new Set(previews.flatMap((preview) => preview.sourceExclusions?.assets.map((asset) => asset.assetId) ?? []));
  let changed = true;
  while (changed) {
    changed = false;
    for (const asset of all) if (asset.livePhotoVideoId && (excluded.has(asset.assetId) || excluded.has(asset.livePhotoVideoId))) {
      for (const id of [asset.assetId, asset.livePhotoVideoId]) if (inventory.has(id) && !excluded.has(id)) { excluded.add(id); changed = true; }
    }
  }
  return [...excluded].sort().map((assetId) => ({
    assetId,
    albumIds: previews.filter((preview) => preview.assets.some((asset) => asset.assetId === assetId) ||
      preview.sourceExclusions?.assets.some((asset) => asset.assetId === assetId)).map((preview) => preview.albumId).sort(),
    excludedAlbumIds: previews.filter((preview) => preview.sourceExclusions?.assets.some((asset) => asset.assetId === assetId))
      .map((preview) => preview.albumId).sort()
  }));
}

function comparisonCapacity(
  previews: readonly OrganizationMovePreview[], files: ReadonlyArray<{ targetPath: string; size: number }>
): OrganizationComparisonResolution["capacity"] {
  if (!previews.every((preview) => preview.filesystem?.targetDeviceId !== undefined)) return undefined;
  const groups = comparisonCapacityGroups(previews);
  const available = new Map<string, bigint>(), required = new Map<string, bigint>();
  const devices = new Map<string, string>();
  for (const preview of previews) {
    const device = preview.filesystem?.targetDeviceId;
    const id = device ? groups.get(device) : undefined;
    if (!id) throw new Error("Dateisystem-Gerätekennung fehlt");
    const bytes = BigInt(preview.availableBytes);
    const previous = available.get(id);
    available.set(id, previous === undefined || bytes < previous ? bytes : previous);
    for (const asset of preview.assets) for (const file of asset.files) {
      devices.set(file.targetPath.slice(0, file.targetPath.lastIndexOf("/")) || "/", id);
    }
  }
  for (const file of files) {
    const id = devices.get(file.targetPath.slice(0, file.targetPath.lastIndexOf("/")) || "/");
    if (!id) throw new Error("Dateisystemzuordnung des Ziels fehlt");
    required.set(id, (required.get(id) ?? 0n) + BigInt(file.size));
  }
  const filesystems = [...required].sort(([a], [b]) => a.localeCompare(b)).map(([filesystemId, bytes]) => {
    const free = available.get(filesystemId);
    if (free === undefined) throw new Error("Kapazitätsbeobachtung des Ziels fehlt");
    return { filesystemId, requiredBytes: bytes.toString(), availableBytes: free.toString(), sufficient: free >= bytes };
  });
  return { filesystems, sufficient: filesystems.every((group) => group.sufficient),
    fileBackupBytes: files.reduce((total, file) => total + BigInt(file.size), 0n).toString() };
}

function comparisonCapacityGroups(previews: readonly OrganizationMovePreview[]): Map<string, string> {
  const groups = new Map<string, string>(), pools = new Map<string, string>();
  const find = (id: string): string => {
    let group = id;
    while (groups.get(group) !== group) {
      const parent = groups.get(group);
      if (!parent) throw new Error("Kapazitätsgruppe fehlt");
      group = parent;
    }
    return group;
  };
  for (const preview of previews) {
    const device = preview.filesystem?.targetDeviceId;
    if (!device) throw new Error("Dateisystem-Gerätekennung fehlt");
    if (!groups.has(device)) groups.set(device, device);
    const pool = preview.filesystem?.capacityPoolId;
    if (pool === undefined) continue;
    const previous = pools.get(pool);
    if (previous !== undefined) {
      const first = find(previous), second = find(device);
      groups.set(first < second ? second : first, first < second ? first : second);
    }
    pools.set(pool, device);
  }
  return new Map([...groups.keys()].map((device) => [device, find(device)]));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

function validateComparisonFilesystem(previews: readonly OrganizationMovePreview[]): boolean {
  const binding = () => {
    const values = new Map<string, string>();
    return (key: string, value: string) => {
      if (values.has(key) && values.get(key) !== value) throw new Error("Widersprüchliche Dateisystemidentitäten im Vergleich");
      values.set(key, value);
    };
  };
  const fileToStep = binding(), pathToFile = binding(), entryToPath = binding(), targetToDirectory = binding(), directoryToTarget = binding();
  const sources = new Map<string, string>(), targets = new Map<string, string>();
  const targetToDevice = binding();
  const rootToPool = binding(), targetToPool = binding();
  for (const preview of previews) {
    if (!preview.filesystem) continue;
    rootToPool(preview.selection.rootId, preview.filesystem.capacityPoolId ?? "");
    targetToPool(preview.filesystem.targetId, preview.filesystem.capacityPoolId ?? "");
    if (preview.filesystem.targetDeviceId !== undefined) targetToDevice(preview.filesystem.targetId, preview.filesystem.targetDeviceId);
    const identities = new Map(preview.filesystem.sources.map((source) => [source.stepId, source]));
    for (const asset of preview.assets) for (const file of asset.files) {
      const source = identities.get(file.stepId);
      if (!source) throw new Error("Dateisystemidentität fehlt im Vergleich");
      fileToStep(source.fileId, file.stepId);
      pathToFile(file.sourcePath, source.fileId);
      const sourceEntry = source.parentId + ":" + file.sourcePath.slice(file.sourcePath.lastIndexOf("/") + 1);
      entryToPath(sourceEntry, file.sourcePath);
      sources.set(sourceEntry, file.sourcePath);
      const directory = file.targetPath.slice(0, file.targetPath.lastIndexOf("/")) || "/";
      targetToDirectory(preview.filesystem.targetId, directory);
      directoryToTarget(directory, preview.filesystem.targetId);
      targets.set(preview.filesystem.targetId + ":" + file.targetPath.slice(file.targetPath.lastIndexOf("/") + 1), file.targetPath);
    }
  }
  for (const [entry, path] of targets) {
    if (sources.has(entry) && sources.get(entry) !== path) throw new Error("Ziel- und Quellpfad sind Dateisystemaliase");
  }
  return previews.every((preview) => !!preview.filesystem);
}

function isEligibilityState(value: unknown): value is OrganizationAlbumFileEvidence["eligibility"][number]["state"] {
  return value === "eligible" || value === "blocked" || value === "skipped";
}

function isOrganizationSourceBlocker(value: unknown): value is string {
  return typeof value === "string" && [
    "external_library_unavailable", "external_library_owner_mismatch", "external_source_outside_library",
    "offline_asset", "trashed_asset", "deleted_asset", "inconsistent_asset_state", "unknown_asset_status",
    "unsupported_asset_type", "live_photo_counterpart_not_selected", "invalid_live_photo_counterpart",
    "live_photo_counterpart_not_movable"
  ].includes(value);
}

function isSafeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

export function parseOrganizationMovePreview(value: unknown, albumId: string): OrganizationMovePreview | null {
  const invalid = () => new Error("Ungültige Antwort zur gespeicherten Move-Vorschau");
  if (!isRecord(value) || !("preview" in value)) throw invalid();
  const preview = value.preview;
  if (preview === null) return null;
  const uuid = isUuid;
  const hash = (item: unknown): item is string => typeof item === "string" && /^[0-9a-f]{64}$/.test(item);
  const bytes = (item: unknown): item is string => typeof item === "string" && item.length <= 40 && /^(0|[1-9]\d*)$/.test(item);
  const path = (item: unknown): item is string => typeof item === "string" && item.startsWith("/") &&
    item.length > 1 && !item.includes("\0") && item.slice(1).split("/").every((part) => part && part !== "." && part !== "..");
  const reasons = new Set(["target_library_missing", "target_library_ambiguous", "target_library_owner_mismatch",
    "target_library_change", "target_internal_asset", "target_excluded", "target_unchanged", "target_occupied", "target_name_collision"]);
  if (!isRecord(preview) || preview.schemaVersion !== 1 || preview.immichVersion !== "3.3.5" ||
      preview.albumId !== albumId || !isRecord(preview.selection) || typeof preview.selection.rootId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(preview.selection.rootId) || !Array.isArray(preview.selection.segments) ||
      preview.selection.segments.length > 64 || !preview.selection.segments.every((part: unknown) =>
        typeof part === "string" && part.length > 0 && part !== "." && part !== ".." && !part.includes("/") && !part.includes("\0")) ||
      !hash(preview.snapshotId) || !hash(preview.revision) || typeof preview.observedAt !== "string" ||
      !Number.isFinite(Date.parse(preview.observedAt)) || typeof preview.checksPassed !== "boolean" ||
      !bytes(preview.requiredBytes) || !bytes(preview.availableBytes) || typeof preview.capacitySufficient !== "boolean" ||
      !isSafeCount(preview.activeFileCount) || !Array.isArray(preview.skippedAssetIds) ||
      !preview.skippedAssetIds.every(uuid) || !Array.isArray(preview.assets) || preview.assets.length === 0 ||
      preview.assets.length > 1000) throw invalid();
  if ("permissionPolicy" in preview && !isOrganizationPermissionPolicy(preview.permissionPolicy)) throw invalid();
  const ids = new Set<string>();
  const steps = new Set<string>();
  const assets = preview.assets.map((asset: unknown): OrganizationMovePreview["assets"][number] => {
    if (!isRecord(asset) || !uuid(asset.assetId) || ids.has(asset.assetId) || !uuid(asset.libraryId) ||
        ("targetLibraryId" in asset && !(asset.targetLibraryId === null || uuid(asset.targetLibraryId))) ||
        !(asset.livePhotoVideoId === null || uuid(asset.livePhotoVideoId)) || typeof asset.skipped !== "boolean" ||
        !Array.isArray(asset.files) || asset.files.length === 0 || asset.files.length > 3) throw invalid();
    ids.add(asset.assetId);
    const files = asset.files.map((file: unknown): OrganizationMovePreview["assets"][number]["files"][number] => {
      if (!isRecord(file) || typeof file.stepId !== "string" || steps.has(file.stepId) ||
          (file.kind !== "original" && file.kind !== "sidecar") || typeof file.isEdited !== "boolean" ||
          !path(file.sourcePath) || !path(file.targetPath) || !isSafeCount(file.size) || !hash(file.sha256) ||
          !Array.isArray(file.blockers) || !file.blockers.every(isString) ||
          !file.blockers.every((reason: string) => reasons.has(reason)) ||
          new Set(file.blockers).size !== file.blockers.length) throw invalid();
      if (file.kind === "original") {
        if (file.stepId !== `original:${asset.assetId}` || file.sidecarId !== null || file.isEdited) throw invalid();
      } else if (typeof file.sidecarId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(file.sidecarId) ||
          file.stepId !== `sidecar:${file.sidecarId}`) throw invalid();
      steps.add(file.stepId);
      return { stepId: file.stepId, kind: file.kind, sidecarId: file.sidecarId, isEdited: file.isEdited,
        sourcePath: file.sourcePath, targetPath: file.targetPath, size: file.size, sha256: file.sha256, blockers: [...file.blockers] };
    });
    if (files.filter((file) => file.kind === "original").length !== 1) throw invalid();
    if ("targetLibraryId" in asset) {
      const original = files.find((file) => file.kind === "original");
      if (!original ||
          (asset.targetLibraryId === null) !==
            (original.blockers.includes("target_library_missing") || original.blockers.includes("target_library_ambiguous")) ||
          original.blockers.includes("target_library_change") &&
            (asset.targetLibraryId === null || asset.targetLibraryId === asset.libraryId)) throw invalid();
    }
    return { assetId: asset.assetId, libraryId: asset.libraryId, livePhotoVideoId: asset.livePhotoVideoId,
      skipped: asset.skipped, files,
      ...(asset.targetLibraryId === null || uuid(asset.targetLibraryId) ? { targetLibraryId: asset.targetLibraryId } : {}) };
  });
  const skipped = assets.filter((asset) => asset.skipped).map((asset) => asset.assetId).sort();
  let sourceExclusions: OrganizationMovePreview["sourceExclusions"];
  if ("sourceExclusions" in preview) {
    const source = preview.sourceExclusions;
    if (!isRecord(source) || !hash(source.revision) || !Array.isArray(source.assets) || source.assets.length === 0 ||
        source.assets.length + assets.length > 1000) throw invalid();
    const excludedIds = new Set<string>();
    const excluded = source.assets.map((item: unknown) => {
      if (!isRecord(item) || !isUuid(item.assetId) || ids.has(item.assetId) || excludedIds.has(item.assetId) ||
          !(item.livePhotoVideoId === null || isUuid(item.livePhotoVideoId)) ||
          !Array.isArray(item.reasons) || item.reasons.length === 0 || item.reasons.length > 12 ||
          !item.reasons.every(isOrganizationSourceBlocker) || new Set(item.reasons).size !== item.reasons.length ||
          item.livePhotoVideoId !== null && ids.has(item.livePhotoVideoId)) throw invalid();
      excludedIds.add(item.assetId);
      return { assetId: item.assetId, livePhotoVideoId: item.livePhotoVideoId, reasons: [...item.reasons] };
    });
    if (assets.some((asset) => asset.livePhotoVideoId !== null && excludedIds.has(asset.livePhotoVideoId))) throw invalid();
    sourceExclusions = { revision: source.revision, assets: excluded };
  }
  const activeFiles = assets.filter((asset) => !asset.skipped).flatMap((asset) => asset.files);
  const required = activeFiles.reduce((total, file) => total + BigInt(file.size), 0n);
  const sufficient = BigInt(preview.availableBytes) >= required;
  let filesystem: OrganizationMovePreview["filesystem"];
  if ("filesystem" in preview) {
    if (!isRecord(preview.filesystem) || !hash(preview.filesystem.targetId) ||
        ("targetDeviceId" in preview.filesystem && !hash(preview.filesystem.targetDeviceId)) ||
        ("capacityPoolId" in preview.filesystem && (!hash(preview.filesystem.capacityPoolId) || !hash(preview.filesystem.targetDeviceId))) ||
        !Array.isArray(preview.filesystem.sources) || preview.filesystem.sources.length !== steps.size) throw invalid();
    const expectedSteps = [...steps].sort();
    const sources = preview.filesystem.sources.map((source: unknown, index: number) => {
      if (!isRecord(source) || source.stepId !== expectedSteps[index] || !hash(source.fileId) || !hash(source.parentId)) throw invalid();
      return { stepId: expectedSteps[index], fileId: source.fileId, parentId: source.parentId };
    });
    filesystem = { targetId: preview.filesystem.targetId,
      ...(typeof preview.filesystem.targetDeviceId === "string" ? { targetDeviceId: preview.filesystem.targetDeviceId } : {}),
      ...(typeof preview.filesystem.capacityPoolId === "string" ? { capacityPoolId: preview.filesystem.capacityPoolId } : {}), sources };
  }
  if (steps.size > 1000 || JSON.stringify(skipped) !== JSON.stringify(preview.skippedAssetIds) ||
      preview.activeFileCount !== activeFiles.length || preview.requiredBytes !== required.toString() ||
      preview.capacitySufficient !== sufficient ||
      preview.checksPassed !== (!sourceExclusions && activeFiles.length > 0 && sufficient && activeFiles.every((file) => !file.blockers.length)) ||
      assets.some((asset) => asset.livePhotoVideoId !== null &&
        !assets.some((pair) => pair.assetId === asset.livePhotoVideoId && pair.skipped === asset.skipped))) throw invalid();
  return {
    schemaVersion: 1, immichVersion: "3.3.5", albumId,
    selection: { rootId: preview.selection.rootId, segments: [...preview.selection.segments] },
    snapshotId: preview.snapshotId, revision: preview.revision, observedAt: preview.observedAt,
    checksPassed: preview.checksPassed, requiredBytes: preview.requiredBytes, availableBytes: preview.availableBytes,
    capacitySufficient: preview.capacitySufficient, activeFileCount: preview.activeFileCount,
    skippedAssetIds: skipped, assets, ...(filesystem ? { filesystem } : {}), ...(sourceExclusions ? { sourceExclusions } : {}),
    ...(isOrganizationPermissionPolicy(preview.permissionPolicy) ? { permissionPolicy: preview.permissionPolicy } : {})
  };
}

export function parseOrganizationAlbumTargetPreflight(
  value: unknown, albumId: string, rootId: string, segments: string[]
): OrganizationAlbumTargetPreflight {
  if (!isRecord(value) || value.albumId !== albumId || !isRecord(value.selection) ||
      value.selection.rootId !== rootId || !Array.isArray(value.selection.segments) ||
      !value.selection.segments.every(isString) || JSON.stringify(value.selection.segments) !== JSON.stringify(segments) ||
      typeof value.checksPassed !== "boolean" ||
      !isSafeCount(value.fileCount) || value.fileCount === 0 || value.fileCount > 1000 ||
      !isSafeCount(value.plannedCollisionCount) || value.plannedCollisionCount > value.fileCount ||
      !isSafeCount(value.occupiedTargetCount) || value.occupiedTargetCount > value.fileCount ||
      !Array.isArray(value.libraryBlockers) || value.libraryBlockers.length > value.fileCount) {
    throw new Error("Ungültige Antwort zur Zielordnerprüfung");
  }
  const steps = new Set<string>();
  const libraryBlockers = value.libraryBlockers.map((file: unknown) => {
    if (!isRecord(file) || typeof file.stepId !== "string" || !file.stepId || steps.has(file.stepId) ||
        typeof file.assetId !== "string" || !/^[0-9a-f-]{36}$/.test(file.assetId) ||
        !Array.isArray(file.reasons) || file.reasons.length === 0 || file.reasons.length > 7 ||
        !file.reasons.every(isString) || new Set(file.reasons).size !== file.reasons.length) {
      throw new Error("Ungültige Antwort zu Zielbibliothek-Konflikten");
    }
    steps.add(file.stepId);
    return { stepId: file.stepId, assetId: file.assetId, reasons: file.reasons };
  });
  if (value.checksPassed !== (value.plannedCollisionCount === 0 &&
      value.occupiedTargetCount === 0 && libraryBlockers.length === 0)) {
    throw new Error("Widersprüchliche Antwort zur Zielordnerprüfung");
  }
  return {
    albumId, selection: { rootId, segments: [...segments] }, checksPassed: value.checksPassed,
    fileCount: value.fileCount, plannedCollisionCount: value.plannedCollisionCount,
    occupiedTargetCount: value.occupiedTargetCount, libraryBlockers
  };
}

export function parseOrganizationAlbumFileEvidence(value: unknown, albumId: string): OrganizationAlbumFileEvidence {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  if (!isRecord(value) || value.albumId !== albumId ||
      typeof value.revision !== "string" || !/^[0-9a-f]{64}$/.test(value.revision) || !Array.isArray(value.skipGroups) ||
      !("immichVersion" in value) || value.immichVersion !== "3.3.5" ||
      !("schemaChecked" in value) || value.schemaChecked !== "asset_file, asset, library" ||
      typeof value.maxBytes !== "number" || !Number.isSafeInteger(value.maxBytes) ||
      value.maxBytes < 1_000_000_000 || value.maxBytes > 200_000_000_000 ||
      typeof value.ready !== "boolean" || typeof value.partial !== "boolean" ||
      !Array.isArray(value.eligibility) || value.eligibility.length > 1000 ||
      !isRecord(value.counts)) {
    throw new Error("Ungültige Antwort zur Datei- und Datenbankprüfung");
  }
  const rawCounts = value.counts;
  const count = (name: string) => {
    const result = rawCounts[name];
    if (!isSafeCount(result)) throw new Error("Ungültige Antwort zur Datei- und Datenbankprüfung");
    return result;
  };
  const counts = {
    assets: count("assets"),
    eligible: count("eligible"),
    blocked: count("blocked"),
    skipped: count("skipped"),
    originals: count("originals"),
    originalBytes: count("originalBytes"),
    sidecars: count("sidecars"),
    sidecarBytes: count("sidecarBytes")
  };
  const eligibility = value.eligibility.map((item: unknown) => {
    if (!isRecord(item) || typeof item.assetId !== "string" || !uuid.test(item.assetId) ||
        !isEligibilityState(item.state) || !Array.isArray(item.reasons) || item.reasons.length > 12) {
      throw new Error("Ungültige Antwort zur Datei- und Datenbankprüfung");
    }
    const reasons: string[] = [];
    for (const reason of item.reasons) {
      if (!isString(reason)) throw new Error("Ungültige Antwort zur Datei- und Datenbankprüfung");
      reasons.push(reason);
    }
    if (new Set(reasons).size !== reasons.length || (item.state === "eligible") !== (reasons.length === 0)) {
      throw new Error("Inkonsistente Gründe zur Datei- und Datenbankprüfung");
    }
    return {
      assetId: item.assetId, state: item.state,
      reasons
    };
  });
  const grouped = new Set<string>();
  const skipGroups = value.skipGroups.map((group: unknown) => {
    if (!Array.isArray(group) || group.length === 0 || group.length > 1000) throw new Error("Ungültige Quell-Überspringgruppen");
    const members = group.map((id: unknown) => {
      if (typeof id !== "string" || grouped.has(id) || !eligibility.some((asset) => asset.assetId === id && asset.state !== "eligible")) {
        throw new Error("Ungültige Quell-Überspringgruppen");
      }
      grouped.add(id);
      return id;
    });
    const states = new Set(eligibility.filter((asset) => members.includes(asset.assetId)).map((asset) => asset.state));
    if (states.size !== 1) throw new Error("Quell-Überspringgruppe wurde aufgeteilt");
    return members;
  });
  if (new Set(eligibility.map((item) => item.assetId)).size !== eligibility.length ||
      counts.assets !== eligibility.length || counts.eligible + counts.blocked + counts.skipped !== counts.assets ||
      counts.eligible !== eligibility.filter((item) => item.state === "eligible").length ||
      counts.blocked !== eligibility.filter((item) => item.state === "blocked").length ||
      counts.skipped !== eligibility.filter((item) => item.state === "skipped").length ||
      grouped.size !== counts.blocked + counts.skipped ||
      counts.originals > counts.eligible || counts.sidecars > counts.eligible * 2 ||
      counts.originalBytes + counts.sidecarBytes > value.maxBytes ||
      value.ready !== (counts.blocked === 0) || value.partial !== (counts.skipped > 0)) {
    throw new Error("Inkonsistente Antwort zur Datei- und Datenbankprüfung");
  }
  return {
    albumId, revision: value.revision, skipGroups, immichVersion: value.immichVersion, schemaChecked: value.schemaChecked,
    maxBytes: value.maxBytes, ready: value.ready, partial: value.partial, eligibility, counts
  };
}

export function organizationEvidenceSkipDecisions(evidence: OrganizationAlbumFileEvidence, selectedIds: readonly string[]) {
  const selected = new Set(selectedIds);
  if (selected.size !== selectedIds.length || selectedIds.some((id) =>
    !evidence.eligibility.some((asset) => asset.assetId === id && asset.state !== "eligible")) ||
      evidence.skipGroups.some((group) => group.some((id) => selected.has(id)) && !group.every((id) => selected.has(id)))) {
    throw new Error("Ungültige oder aufgeteilte Quell-Überspringauswahl");
  }
  return evidence.eligibility.filter((asset) => selected.has(asset.assetId)).map((asset) => ({
    assetId: asset.assetId, action: "skip" as const, expectedReasons: [...asset.reasons]
  }));
}

export function parseOrganizationAlbumAssetDetails(value: unknown, albumId: string): OrganizationAlbumAssetDetails {
  if (!value || typeof value !== "object" || !("albumId" in value) || value.albumId !== albumId ||
      !("assetCount" in value) || typeof value.assetCount !== "number" ||
      !Number.isSafeInteger(value.assetCount) || value.assetCount < 0 || value.assetCount > 1000 ||
      !("trashedCount" in value) || typeof value.trashedCount !== "number" ||
      !("offlineCount" in value) || typeof value.offlineCount !== "number" ||
      !("livePhotoCount" in value) || typeof value.livePhotoCount !== "number" ||
      !("withoutLibraryCount" in value) || typeof value.withoutLibraryCount !== "number") {
    throw new Error("Ungültige Antwort zur Assetdetailprüfung");
  }
  const assetCount = value.assetCount;
  if (![value.trashedCount, value.offlineCount, value.livePhotoCount, value.withoutLibraryCount]
      .every((count) => Number.isSafeInteger(count) && count >= 0 && count <= assetCount)) {
    throw new Error("Ungültige Antwort zur Assetdetailprüfung");
  }
  return {
    albumId, assetCount: value.assetCount, trashedCount: value.trashedCount, offlineCount: value.offlineCount,
    livePhotoCount: value.livePhotoCount, withoutLibraryCount: value.withoutLibraryCount
  };
}

export function parseOrganizationAvailableAlbums(value: unknown): Array<Pick<Album, "id" | "albumName">> {
  if (!value || typeof value !== "object" || !("albums" in value) || !Array.isArray(value.albums) ||
      value.albums.length > 10_000) throw new Error("Ungültige Albumliste");
  const seen = new Set<string>();
  return value.albums.map((album: unknown) => {
    if (!album || typeof album !== "object" || !("id" in album) || typeof album.id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(album.id) ||
        seen.has(album.id) || !("albumName" in album) || typeof album.albumName !== "string" ||
        album.albumName.length > 1024) throw new Error("Ungültige Albumliste");
    seen.add(album.id);
    return { id: album.id, albumName: album.albumName };
  });
}

export function parseOrganizationAlbumOverlaps(value: unknown, requested: string[]): OrganizationAlbumOverlaps {
  const expected = [...requested].sort();
  if (!value || typeof value !== "object" || !("albumIds" in value) || !Array.isArray(value.albumIds) ||
      value.albumIds.length !== expected.length || !value.albumIds.every((id: unknown, i: number) => id === expected[i]) ||
      !("groups" in value) || !Array.isArray(value.groups) || value.groups.length > 1013) {
    throw new Error("Ungültige Antwort zur Albumüberschneidung");
  }
  const seen = new Set<string>();
  let total = 0;
  const groups = value.groups.map((group: unknown) => {
    if (!group || typeof group !== "object" || !("albumIds" in group) || !Array.isArray(group.albumIds) ||
        group.albumIds.length < 2 || group.albumIds.length > expected.length ||
        !("assetCount" in group) || typeof group.assetCount !== "number" ||
        !Number.isSafeInteger(group.assetCount) || group.assetCount < 1) {
      throw new Error("Ungültige Antwort zur Albumüberschneidung");
    }
    const ids: unknown[] = group.albumIds;
    if (!ids.every((id, index) => {
      const previous = ids[index - 1];
      return typeof id === "string" && expected.includes(id) &&
        (index === 0 || typeof previous === "string" && previous < id);
    })) {
      throw new Error("Ungültige Antwort zur Albumüberschneidung");
    }
    const key = JSON.stringify(ids);
    if (seen.has(key)) throw new Error("Ungültige Antwort zur Albumüberschneidung");
    seen.add(key);
    total += group.assetCount;
    if (total > 100_000) throw new Error("Ungültige Antwort zur Albumüberschneidung");
    return { albumIds: ids.filter((id): id is string => typeof id === "string"), assetCount: group.assetCount };
  });
  return { albumIds: expected, groups };
}

export function parseOrganizationAlbumInventory(value: unknown, albumId: string): { albumId: string; assetCount: number } {
  if (!value || typeof value !== "object" || !("albumId" in value) || value.albumId !== albumId ||
      !("assetCount" in value) || typeof value.assetCount !== "number" ||
      !Number.isSafeInteger(value.assetCount) || value.assetCount < 0 || value.assetCount > 100_000) {
    throw new Error("Ungültige Antwort zur Albumprüfung");
  }
  return { albumId, assetCount: value.assetCount };
}

function folderSegment(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value !== "." && value !== ".." &&
    !value.includes("/") && !value.includes("\0");
}

export function parseFolderRoots(value: unknown): FolderRoot[] {
  if (!value || typeof value !== "object" || !("roots" in value) || !Array.isArray(value.roots) ||
      value.roots.length > 32) throw new Error("Ungültige Antwort zu Ordnerfreigaben");
  const ids = new Set<string>();
  return value.roots.map((root: unknown) => {
    if (!root || typeof root !== "object" || !("id" in root) || !("label" in root) ||
        typeof root.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(root.id) || ids.has(root.id) ||
        typeof root.label !== "string" || !root.label.trim() || root.label.length > 128) {
      throw new Error("Ungültige Antwort zu Ordnerfreigaben");
    }
    ids.add(root.id);
    return { id: root.id, label: root.label };
  });
}

export function parseFolderListing(value: unknown, rootId: string, segments: string[]): FolderListing {
  if (!value || typeof value !== "object" || !("rootId" in value) || value.rootId !== rootId ||
      !("segments" in value) || !Array.isArray(value.segments) || value.segments.length !== segments.length ||
      !value.segments.every((segment: unknown, index: number) => folderSegment(segment) && segment === segments[index]) ||
      !("entries" in value) || !Array.isArray(value.entries) || value.entries.length > 1000) {
    throw new Error("Ungültige Antwort des Ordnerbrowsers");
  }
  const names = new Set<string>();
  const entries: FolderListing["entries"] = value.entries.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || !("name" in entry) || !folderSegment(entry.name) || names.has(entry.name) ||
        !("available" in entry) || !("reason" in entry) ||
        !(entry.available === true && entry.reason === null ||
          entry.available === false && (entry.reason === "unreadable" || entry.reason === "mount"))) {
      throw new Error("Ungültige Antwort des Ordnerbrowsers");
    }
    names.add(entry.name);
    if (entry.available === true) return { name: entry.name, available: true, reason: null };
    if (entry.reason === "unreadable" || entry.reason === "mount") {
      return { name: entry.name, available: false, reason: entry.reason };
    }
    throw new Error("Ungültige Antwort des Ordnerbrowsers");
  });
  return { rootId, segments: [...segments], entries };
}

export function parseFolderCapacity(value: unknown, rootId: string, segments: string[]): FolderCapacity {
  if (!value || typeof value !== "object" || !("rootId" in value) || value.rootId !== rootId ||
      !("segments" in value) || !Array.isArray(value.segments) || value.segments.length !== segments.length ||
      !value.segments.every((segment: unknown, index: number) => folderSegment(segment) && segment === segments[index]) ||
      !("availableBytes" in value) || typeof value.availableBytes !== "string" ||
      !/^(0|[1-9][0-9]{0,79})$/.test(value.availableBytes)) {
    throw new Error("Ungültige Antwort zur Ordnerkapazität");
  }
  return { rootId, segments: [...segments], availableBytes: value.availableBytes };
}

export function parsePostgresTools(value: unknown): { dump: PostgresToolStatus; restore: PostgresToolStatus } {
  function parseTool(tool: unknown): PostgresToolStatus {
    if (!tool || typeof tool !== "object" || !("available" in tool) || !("version" in tool) ||
        !(tool.available === false && tool.version === null ||
          tool.available === true && typeof tool.version === "string" && /^\d+(?:\.\d+){0,2}$/.test(tool.version))) {
      throw new Error("Ungültige Antwort zur PostgreSQL-Werkzeugprüfung");
    }
    return { available: tool.available, version: tool.version };
  }
  if (!value || typeof value !== "object" || !("dump" in value) || !("restore" in value)) {
    throw new Error("Ungültige Antwort zur PostgreSQL-Werkzeugprüfung");
  }
  return { dump: parseTool(value.dump), restore: parseTool(value.restore) };
}
export type UnresolvedOrganizationOperation = {
  id: string;
  kind: "move" | "creator";
  initiatorId: string;
  state: "running" | "recovery_required";
  createdAt: string;
  updatedAt: string;
};
export type OrganizationBackupAttemptStatus = {
  state: "intent" | "recorded" | "failed";
  failureCode: string | null;
};
export type OrganizationCreatorProfile = {
  id: string; name: string; roots: Array<{ rootId: string; segments: string[] }>;
  albumLevels: number[]; albumSeparator: string; includeAssignedAssets: boolean;
  folderAlbum?: { includeSubfolders: boolean; albumId?: string; sourceConnectionId?: string };
};
export type CreatorConnection = { id: string; label: string; ownerId: string };
export type OrganizationCreatorProfiles = { revision: string | null; profiles: OrganizationCreatorProfile[] };
export type FolderAlbumMember = { userId: string; role: "viewer" | "editor" };
export type FolderAlbumUser = { id: string; name: string };
export type NativeCreatorPreview = { previewId: string; albums: string[]; missingWritePermissions: string[];
  assetCount?: number; includeSubfolders?: boolean; albumId?: string; addCount?: number; existingCount?: number;
  albumUsers?: Array<FolderAlbumMember & { name: string }> };
export type NativeCreatorRecovery = {
  operationId: string; albumNames: string[]; stepCount: number; unconfirmedStepCount: number;
  canCloseWithoutChanges: boolean; canCheckMissingAlbum: boolean;
  lastStep: { method: string; path: string; confirmed: boolean } | null;
};
export type MissingCreatorAlbumCheck = { operationId: string; albumName: string; ownerId: string; albumExists: boolean };
export function parseNativeCreatorRecovery(value: unknown): NativeCreatorRecovery | null {
  if (!isRecord(value) || !("recovery" in value)) throw new Error("Ungültige Creator-Diagnose");
  const recovery = value.recovery;
  if (recovery === null) return null;
  if (!isRecord(recovery) || !isUuid(recovery.operationId) ||
      !Array.isArray(recovery.albumNames) || recovery.albumNames.length > 10000 ||
      !recovery.albumNames.every((name: unknown) =>
        typeof name === "string" && name.length > 0 && name.length <= 255 && !/[\u0000-\u001f\u007f]/.test(name)) ||
      typeof recovery.stepCount !== "number" || !Number.isSafeInteger(recovery.stepCount) || recovery.stepCount < 0 ||
      typeof recovery.unconfirmedStepCount !== "number" || !Number.isSafeInteger(recovery.unconfirmedStepCount) ||
      recovery.unconfirmedStepCount < 0 || recovery.unconfirmedStepCount > recovery.stepCount ||
      typeof recovery.canCloseWithoutChanges !== "boolean" || recovery.canCloseWithoutChanges && recovery.stepCount !== 0 ||
      typeof recovery.canCheckMissingAlbum !== "boolean" ||
      recovery.canCheckMissingAlbum && (recovery.stepCount !== 1 || recovery.unconfirmedStepCount !== 1) ||
      (recovery.stepCount === 0) !== (recovery.lastStep === null)) {
    throw new Error("Ungültige Creator-Diagnose");
  }
  let lastStep: NativeCreatorRecovery["lastStep"] = null;
  if (recovery.lastStep !== null) {
    const step = recovery.lastStep;
    if (!isRecord(step) || typeof step.method !== "string" || !["POST", "PUT", "PATCH"].includes(step.method) ||
        typeof step.path !== "string" || !step.path.startsWith("/api/") || step.path.length > 1024 ||
        /[\u0000-\u001f\u007f]/.test(step.path) || typeof step.confirmed !== "boolean") {
      throw new Error("Ungültige Creator-Diagnose");
    }
    lastStep = { method: step.method, path: step.path, confirmed: step.confirmed };
  }
  if (recovery.canCheckMissingAlbum &&
      (!lastStep || lastStep.method !== "POST" || lastStep.path !== "/api/albums" || lastStep.confirmed)) {
    throw new Error("Ungültige Creator-Diagnose");
  }
  return {
    operationId: recovery.operationId, albumNames: recovery.albumNames, stepCount: recovery.stepCount,
    unconfirmedStepCount: recovery.unconfirmedStepCount, canCloseWithoutChanges: recovery.canCloseWithoutChanges,
    canCheckMissingAlbum: recovery.canCheckMissingAlbum,
    lastStep
  };
}
export function parseNativeCreatorPreview(value: unknown): NativeCreatorPreview {
  if (!isRecord(value) || !isUuid(value.previewId) || !Array.isArray(value.albums) || value.albums.length > 10000 ||
      !value.albums.every((name: unknown) => typeof name === "string" && name.length > 0 && name.length <= 255 &&
        !/[\u0000-\u001f\u007f]/.test(name)) || new Set(value.albums).size !== value.albums.length ||
      !Array.isArray(value.missingWritePermissions) || value.missingWritePermissions.length > 3 ||
      !value.missingWritePermissions.every((permission: unknown) => permission === "album.create" ||
        permission === "album.update" || permission === "albumAsset.create" || permission === "asset.share") ||
      new Set(value.missingWritePermissions).size !== value.missingWritePermissions.length ||
      ("assetCount" in value || "includeSubfolders" in value) &&
        (typeof value.assetCount !== "number" || !Number.isSafeInteger(value.assetCount) || value.assetCount < 0 ||
          value.assetCount > 100000 || typeof value.includeSubfolders !== "boolean" ||
          value.albums.length !== (value.assetCount || isUuid(value.albumId) ? 1 : 0))) {
    throw new Error("Ungültige Original-Creator-Vorschau");
  }
  const updating = "albumId" in value || "addCount" in value || "existingCount" in value;
  if (updating && (!isUuid(value.albumId) || typeof value.assetCount !== "number" ||
      typeof value.addCount !== "number" || !Number.isSafeInteger(value.addCount) || value.addCount < 0 ||
      value.addCount > value.assetCount || typeof value.existingCount !== "number" ||
      !Number.isSafeInteger(value.existingCount) || value.existingCount < 0 || value.existingCount + value.addCount > 100000)) {
    throw new Error("Ungültige Album-Aktualisierungsvorschau");
  }
  if ("albumUsers" in value && (updating || typeof value.assetCount !== "number" ||
      !Array.isArray(value.albumUsers) || !value.albumUsers.length || value.albumUsers.length > 1000 ||
      !value.albumUsers.every((member: unknown) => isRecord(member) && isUuid(member.userId) &&
        (member.role === "viewer" || member.role === "editor") &&
        typeof member.name === "string" && member.name.trim().length > 0 && member.name.length <= 255 &&
        !/[\u0000-\u001f\u007f]/.test(member.name)) ||
      new Set(value.albumUsers.map((member: FolderAlbumMember) => member.userId)).size !== value.albumUsers.length)) {
    throw new Error("Ungültige Mitgliederauswahl der Albumvorschau");
  }
  return { previewId: value.previewId, albums: value.albums, missingWritePermissions: value.missingWritePermissions,
    ...(Array.isArray(value.albumUsers) ? { albumUsers: value.albumUsers } : {}),
    ...(isUuid(value.albumId) && typeof value.addCount === "number" && typeof value.existingCount === "number"
      ? { albumId: value.albumId, addCount: value.addCount, existingCount: value.existingCount } : {}),
    ...(typeof value.assetCount === "number" && typeof value.includeSubfolders === "boolean"
      ? { assetCount: value.assetCount, includeSubfolders: value.includeSubfolders } : {}) };
}
export type CreatorAlbumConflict = "multiple_source_folders" | "ambiguous_existing_album" | "foreign_album" | "normalized_name_collision";
export type OrganizationCreatorPreview = {
  schemaVersion: 1; mode: "CREATE"; executionAllowed: false;
  profileId: string; profileRevision: string; previewId: string; immichVersion: string; checkedAt: string;
  scannedAssetCount: number; selectedAssetCount: number;
  skipped: { outsideSelection: number; directlyInRoot: number; livePhotoVideo: number; emptyName: number };
  missingWritePermissions: string[];
  albums: Array<{ name: string; action: "create" | "append" | "conflict"; assetCount: number; addCount: number | null;
    existingAssetCount: number | null; conflicts: CreatorAlbumConflict[] }>;
};
export function parseOrganizationCreatorPreview(value: unknown, profileId: string, profileRevision: string): OrganizationCreatorPreview {
  const invalid = (): never => { throw new Error("Ungültige Antwort der Creator-Vorschau"); };
  const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 1000;
  const hash = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
  if (!isRecord(value) || value.schemaVersion !== 1 || value.mode !== "CREATE" || value.executionAllowed !== false ||
      value.profileId !== profileId || value.profileRevision !== profileRevision || !hash(value.profileRevision) ||
      !hash(value.previewId) || value.immichVersion !== "3.3.5" ||
      typeof value.checkedAt !== "string" || !Number.isFinite(Date.parse(value.checkedAt)) ||
      !count(value.scannedAssetCount) || !count(value.selectedAssetCount) || !isRecord(value.skipped) ||
      Object.keys(value.skipped).length !== 4 || !count(value.skipped.outsideSelection) || !count(value.skipped.directlyInRoot) ||
      !count(value.skipped.livePhotoVideo) || !count(value.skipped.emptyName) ||
      !Array.isArray(value.missingWritePermissions) || value.missingWritePermissions.length > 2 ||
      !value.missingWritePermissions.every((p: unknown) => p === "album.create" || p === "albumAsset.create") ||
      new Set(value.missingWritePermissions).size !== value.missingWritePermissions.length ||
      !Array.isArray(value.albums) || value.albums.length > 1000) return invalid();
  const names = new Set<string>();
  const albums = value.albums.map((album: unknown): OrganizationCreatorPreview["albums"][number] => {
    if (!isRecord(album) || typeof album.name !== "string" || !album.name.trim() || album.name.length > 255 ||
        /[\u0000-\u001f\u007f]/.test(album.name) || names.has(album.name.normalize("NFC")) ||
        !count(album.assetCount) || !album.assetCount ||
        !Array.isArray(album.conflicts) || album.conflicts.length > 4 ||
        !album.conflicts.every((c: unknown): c is CreatorAlbumConflict => c === "multiple_source_folders" ||
          c === "ambiguous_existing_album" || c === "foreign_album" || c === "normalized_name_collision") ||
        new Set(album.conflicts).size !== album.conflicts.length ||
        !(album.action === "create" || album.action === "append" || album.action === "conflict")) return invalid();
    const addCount = album.addCount, existingAssetCount = album.existingAssetCount;
    if (!(addCount === null || count(addCount)) || !(existingAssetCount === null || count(existingAssetCount))) return invalid();
    if (album.action === "conflict") {
      if (!album.conflicts.length || addCount !== null || existingAssetCount !== null) return invalid();
    } else {
      if (album.conflicts.length || addCount === null || existingAssetCount === null || addCount > album.assetCount ||
          album.assetCount - addCount > existingAssetCount ||
          album.action === "create" && (existingAssetCount !== 0 || addCount !== album.assetCount)) return invalid();
    }
    names.add(album.name.normalize("NFC"));
    return { name: album.name, action: album.action, assetCount: album.assetCount,
      addCount, existingAssetCount, conflicts: [...album.conflicts] };
  });
  if (albums.reduce((sum, album) => sum + album.assetCount, 0) !== value.selectedAssetCount ||
      value.selectedAssetCount + value.skipped.outsideSelection + value.skipped.directlyInRoot + value.skipped.livePhotoVideo +
        value.skipped.emptyName > value.scannedAssetCount ||
      albums.reduce((sum, album) => sum + (album.existingAssetCount ?? 0), 0) > 1000) return invalid();
  return { schemaVersion: 1, mode: "CREATE", executionAllowed: false, profileId, profileRevision,
    previewId: value.previewId, immichVersion: value.immichVersion, checkedAt: value.checkedAt,
    scannedAssetCount: value.scannedAssetCount, selectedAssetCount: value.selectedAssetCount,
    skipped: { outsideSelection: value.skipped.outsideSelection, directlyInRoot: value.skipped.directlyInRoot,
      livePhotoVideo: value.skipped.livePhotoVideo, emptyName: value.skipped.emptyName },
    missingWritePermissions: [...value.missingWritePermissions], albums };
}
export function parseOrganizationCreatorProfiles(value: unknown): OrganizationCreatorProfiles {
  const invalid = (): never => { throw new Error("Ungültige Antwort der Creator-Profile"); };
  if (!isRecord(value) || !(value.revision === null || typeof value.revision === "string" && /^[0-9a-f]{64}$/.test(value.revision)) ||
      !Array.isArray(value.profiles) || value.profiles.length > 20 || value.revision === null && value.profiles.length ||
      new TextEncoder().encode(JSON.stringify(value.profiles)).byteLength > 128 * 1024) return invalid();
  const ids = new Set<string>(), names = new Set<string>();
  const profiles = value.profiles.map((profile: unknown): OrganizationCreatorProfile => {
    if (!isRecord(profile) || Object.keys(profile).length !== ("folderAlbum" in profile ? 7 : 6) ||
        typeof profile.id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(profile.id) || ids.has(profile.id) ||
        typeof profile.name !== "string" || !profile.name.trim() || profile.name !== profile.name.trim() ||
        profile.name.length > 80 || /[\u0000-\u001f\u007f]/.test(profile.name) || names.has(profile.name.toLocaleLowerCase("de-DE")) ||
        !Array.isArray(profile.roots) || profile.roots.length < 1 || profile.roots.length > 10 ||
        !Array.isArray(profile.albumLevels) || !profile.albumLevels.length || profile.albumLevels.length > 16 ||
        !profile.albumLevels.every((level: unknown) => typeof level === "number" && Number.isInteger(level) &&
          (level === -1 || level >= 1 && level <= 64)) || new Set(profile.albumLevels).size !== profile.albumLevels.length ||
        profile.albumLevels.includes(-1) && profile.albumLevels.length !== 1 ||
        typeof profile.albumSeparator !== "string" || !profile.albumSeparator.length || profile.albumSeparator.length > 16 ||
        /[\u0000-\u001f\u007f/\\]/.test(profile.albumSeparator) || typeof profile.includeAssignedAssets !== "boolean") return invalid();
    let folderAlbum: OrganizationCreatorProfile["folderAlbum"];
    if ("folderAlbum" in profile) {
      const options = profile.folderAlbum;
      if (!isRecord(options) || Object.keys(options).length !== 1 + Number("albumId" in options) + Number("sourceConnectionId" in options) ||
          typeof options.includeSubfolders !== "boolean" || "albumId" in options && !isUuid(options.albumId) ||
          "sourceConnectionId" in options && !isUuid(options.sourceConnectionId) ||
          profile.roots.length !== 1) return invalid();
      folderAlbum = { includeSubfolders: options.includeSubfolders,
        ...(typeof options.albumId === "string" ? { albumId: options.albumId } : {}),
        ...(typeof options.sourceConnectionId === "string" ? { sourceConnectionId: options.sourceConnectionId } : {}) };
    }
    ids.add(profile.id); names.add(profile.name.toLocaleLowerCase("de-DE"));
    const roots = profile.roots.map((root: unknown) => {
      if (!isRecord(root) || Object.keys(root).length !== 2 || typeof root.rootId !== "string" ||
          !/^[a-zA-Z0-9_-]{1,64}$/.test(root.rootId) || !Array.isArray(root.segments) || root.segments.length > 64 ||
          !root.segments.every((segment: unknown) => typeof segment === "string" && segment.length > 0 &&
            segment.length <= 255 && segment !== "." && segment !== ".." && !segment.includes("/") &&
            !/[\u0000-\u001f\u007f]/.test(segment))) return invalid();
      return { rootId: root.rootId, segments: [...root.segments] as string[] };
    });
    for (const [index, root] of roots.entries()) if (roots.slice(0, index).some((other) => root.rootId === other.rootId &&
      (root.segments.every((part, i) => other.segments[i] === part) || other.segments.every((part, i) => root.segments[i] === part)))) return invalid();
    return { id: profile.id, name: profile.name, roots, albumLevels: [...profile.albumLevels] as number[],
      albumSeparator: profile.albumSeparator, includeAssignedAssets: profile.includeAssignedAssets,
      ...(folderAlbum ? { folderAlbum } : {}) };
  });
  return { revision: value.revision, profiles };
}
export type OrganizationCopyProgress = {
  groupCount: number; fileCount: number; verifiedTargetCount: number; removedSourceCount: number; completeGroupCount: number;
  pendingPhase: "copying" | "database_intent" | "database_confirmed" | null;
  failureCode: string | null;
  permissionPolicy?: OrganizationPermissionPolicy;
};
export type OrganizationCreatorProgress = {
  albumCount: number; createdAlbumCount: number; verifiedAlbumCount: number; plannedAdditionCount: number;
  verifiedAdditionCount: number; pendingPhase: "planned" | "create_intent" | "create_recorded" | "ready" | "add_intent" | "final_verification";
  failureCode: "CREATOR_ABORTED" | "CREATOR_EXECUTION_FAILED" | null;
  automaticRecoveryAllowed: false;
};
export function parseOrganizationOperationResponse(value: unknown): {
  operation: UnresolvedOrganizationOperation | null;
  backupAttempt: OrganizationBackupAttemptStatus | null;
  copyProgress?: OrganizationCopyProgress;
  creatorProgress?: OrganizationCreatorProgress;
} {
  if (!value || typeof value !== "object" || !("operation" in value) || !("backupAttempt" in value)) {
    throw new Error("Ungültige Antwort des Operationsregisters");
  }
  const operation = value.operation;
  const backupAttempt = value.backupAttempt;
  if (operation === null) {
    if (backupAttempt !== null || "copyProgress" in value || "creatorProgress" in value) throw new Error("Ungültige Antwort des Operationsregisters");
    return { operation: null, backupAttempt: null };
  }
  if (!operation || typeof operation !== "object" ||
      !("id" in operation) || typeof operation.id !== "string" || !operation.id ||
      !("kind" in operation) || (operation.kind !== "move" && operation.kind !== "creator") ||
      !("initiatorId" in operation) || typeof operation.initiatorId !== "string" || !operation.initiatorId ||
      !("state" in operation) || (operation.state !== "running" && operation.state !== "recovery_required") ||
      !("createdAt" in operation) || typeof operation.createdAt !== "string" || !operation.createdAt ||
      !("updatedAt" in operation) || typeof operation.updatedAt !== "string" || !operation.updatedAt) {
    throw new Error("Ungültige Antwort des Operationsregisters");
  }
  let parsedAttempt: OrganizationBackupAttemptStatus | null = null;
  if (backupAttempt !== null) {
    if (!backupAttempt || typeof backupAttempt !== "object" || operation.kind !== "move" ||
        !("state" in backupAttempt) || !("failureCode" in backupAttempt)) {
      throw new Error("Ungültige Antwort des Operationsregisters");
    }
    if (backupAttempt.state === "failed" && operation.state === "recovery_required" &&
        typeof backupAttempt.failureCode === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(backupAttempt.failureCode)) {
      parsedAttempt = { state: "failed", failureCode: backupAttempt.failureCode };
    } else if ((backupAttempt.state === "intent" || backupAttempt.state === "recorded") && backupAttempt.failureCode === null) {
      parsedAttempt = { state: backupAttempt.state, failureCode: null };
    } else throw new Error("Ungültige Antwort des Operationsregisters");
  }
  let copyProgress: OrganizationCopyProgress | undefined;
  if ("copyProgress" in value) {
    const progress = value.copyProgress;
    if (!isRecord(progress) || operation.kind !== "move" || parsedAttempt?.state !== "recorded") {
      throw new Error("Ungültiger Kopierjournal-Status");
    }
    if ("permissionPolicy" in progress && !isOrganizationPermissionPolicy(progress.permissionPolicy)) {
      throw new Error("Ungültige Zielrechtepolitik im Kopierjournal-Status");
    }
    const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
    if (!count(progress.groupCount) || progress.groupCount < 1 || progress.groupCount > 1000 ||
        !count(progress.fileCount) || progress.fileCount < progress.groupCount || progress.fileCount > 3 * progress.groupCount ||
        !count(progress.verifiedTargetCount) || progress.verifiedTargetCount > progress.fileCount ||
        !count(progress.removedSourceCount) || progress.removedSourceCount > progress.verifiedTargetCount ||
        !count(progress.completeGroupCount) || progress.completeGroupCount > progress.groupCount ||
        progress.groupCount - progress.completeGroupCount > 1 || progress.removedSourceCount < progress.completeGroupCount ||
        !(progress.pendingPhase === null || progress.pendingPhase === "copying" ||
          progress.pendingPhase === "database_intent" || progress.pendingPhase === "database_confirmed") ||
        (progress.pendingPhase === null) !== (progress.completeGroupCount === progress.groupCount) ||
        progress.pendingPhase === null && progress.removedSourceCount !== progress.fileCount ||
        (progress.pendingPhase === "database_intent" || progress.pendingPhase === "database_confirmed") &&
          progress.verifiedTargetCount !== progress.fileCount ||
        !(progress.failureCode === null || operation.state === "recovery_required" &&
          typeof progress.failureCode === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(progress.failureCode))) {
      throw new Error("Ungültiger Kopierjournal-Status");
    }
    copyProgress = { groupCount: progress.groupCount, fileCount: progress.fileCount,
      verifiedTargetCount: progress.verifiedTargetCount, removedSourceCount: progress.removedSourceCount,
      completeGroupCount: progress.completeGroupCount, pendingPhase: progress.pendingPhase, failureCode: progress.failureCode,
      ...(isOrganizationPermissionPolicy(progress.permissionPolicy) ? { permissionPolicy: progress.permissionPolicy } : {}) };
  }
  let creatorProgress: OrganizationCreatorProgress | undefined;
  if ("creatorProgress" in value) {
    const progress = value.creatorProgress;
    const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
    if (!isRecord(progress) || Object.keys(progress).length !== 8 || operation.kind !== "creator" || backupAttempt !== null ||
        progress.automaticRecoveryAllowed !== false || !count(progress.albumCount) || progress.albumCount < 1 || progress.albumCount > 100 ||
        !count(progress.createdAlbumCount) || progress.createdAlbumCount > progress.albumCount ||
        !count(progress.verifiedAlbumCount) || progress.verifiedAlbumCount > progress.albumCount ||
        progress.createdAlbumCount > progress.verifiedAlbumCount + 1 ||
        (progress.pendingPhase === "planned" || progress.pendingPhase === "create_intent") &&
          progress.createdAlbumCount > progress.verifiedAlbumCount ||
        !count(progress.plannedAdditionCount) || progress.plannedAdditionCount > 1000 ||
        !count(progress.verifiedAdditionCount) || progress.verifiedAdditionCount > progress.plannedAdditionCount ||
        progress.verifiedAlbumCount === 0 && progress.verifiedAdditionCount !== 0 ||
        progress.verifiedAlbumCount === progress.albumCount && progress.verifiedAdditionCount !== progress.plannedAdditionCount ||
        !(progress.pendingPhase === "planned" || progress.pendingPhase === "create_intent" || progress.pendingPhase === "create_recorded" ||
          progress.pendingPhase === "ready" || progress.pendingPhase === "add_intent" || progress.pendingPhase === "final_verification") ||
        (progress.pendingPhase === "final_verification") !== (progress.verifiedAlbumCount === progress.albumCount) ||
        !(progress.failureCode === null || operation.state === "recovery_required" &&
          (progress.failureCode === "CREATOR_ABORTED" || progress.failureCode === "CREATOR_EXECUTION_FAILED"))) {
      throw new Error("Ungültiger Creator-Journalstatus");
    }
    creatorProgress = { albumCount: progress.albumCount, createdAlbumCount: progress.createdAlbumCount,
      verifiedAlbumCount: progress.verifiedAlbumCount, plannedAdditionCount: progress.plannedAdditionCount,
      verifiedAdditionCount: progress.verifiedAdditionCount, pendingPhase: progress.pendingPhase,
      failureCode: progress.failureCode, automaticRecoveryAllowed: false };
  }
  return { operation: {
    id: operation.id, kind: operation.kind, initiatorId: operation.initiatorId,
    state: operation.state, createdAt: operation.createdAt, updatedAt: operation.updatedAt
  }, backupAttempt: parsedAttempt, ...(copyProgress ? { copyProgress } : {}), ...(creatorProgress ? { creatorProgress } : {}) };
}
export type BackupStatus = { directory: string; operation: "backup" | "restore" | null; dirty: boolean; lastBackupAt: string | null; lastBackupName: string | null; lastError: string | null };
export type RestoreResult = { restored: boolean; safetyBackup: string; restartRequired: boolean; warning?: string };

export type KomootPreview = {
  title: string;
  description: string;
  activityType: "hike" | "bike" | null;
  distanceKm: number | null;
  elevationGainM: number | null;
  mapImageUrl: string | null;
  sourceUrl: string;
};

export function komootEmbedUrl(value: string) {
  try {
    const url = new URL(value);
    const tourId = url.pathname.match(/^\/(?:[a-z]{2}-[a-z]{2}\/)?tour\/(\d+)\/?$/i)?.[1];
    if (
      url.protocol !== "https:" ||
      !["www.komoot.de", "www.komoot.com"].includes(url.hostname) ||
      url.username ||
      url.password ||
      !tourId
    ) {
      return null;
    }

    const embed = new URL(`https://www.komoot.com/tour/${tourId}/embed`);
    const shareToken = url.searchParams.get("share_token");
    if (shareToken) embed.searchParams.set("share_token", shareToken);
    embed.searchParams.set("hl", "de");
    embed.searchParams.set("layout", "classic");
    embed.searchParams.set("profile", "1");
    embed.searchParams.set("line", "4f6814");
    return embed.toString();
  } catch {
    return null;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData) ? { "content-type": "application/json" } : {}),
      ...init?.headers
    }
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string } | null;
    throw new Error(body?.message ?? `Anfrage fehlgeschlagen (HTTP ${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function tourResource(albumId: string, suffix = "", tourId?: string | null, sharedReportResource = false) {
  const path = sharedReportResource
    ? `/api/shared-report-assets/tours/${encodeURIComponent(albumId)}${suffix}`
    : `/api/tours/${encodeURIComponent(albumId)}${suffix}`;
  const query = new URLSearchParams();
  if (tourId) query.set("tourId", tourId);
  return query.size ? `${path}?${query}` : path;
}

export const api = {
  publicConfig: () => request<{ immichWebUrl: string | null; sharingEnabled: boolean; komootDefault: "embed" | "local" }>("/api/config"),
  albumOrganizationStatus: () => request<AlbumOrganizationStatus>("/api/admin/album-organization/status"),
  organizationAlbumInventory: async (albumId: string) => parseOrganizationAlbumInventory(
    await request<unknown>(`/api/admin/album-organization/albums/${encodeURIComponent(albumId)}/inventory`), albumId
  ),
  organizationAlbumAssetDetails: async (albumId: string) => parseOrganizationAlbumAssetDetails(
    await request<unknown>(`/api/admin/album-organization/albums/${encodeURIComponent(albumId)}/asset-details`), albumId
  ),
  organizationAlbumFileEvidence: async (albumId: string,
    selection?: { evidence: OrganizationAlbumFileEvidence; skippedAssetIds: readonly string[] }) => {
    if (selection && selection.evidence.albumId !== albumId) throw new Error("Quell-Auswahl gehört zu einem anderen Album");
    const skipped = selection ? [...selection.skippedAssetIds].sort() : [];
    const choices = selection ? {
      expectedRevision: selection.evidence.revision,
      decisions: organizationEvidenceSkipDecisions(selection.evidence, skipped)
    } : undefined;
    const result = parseOrganizationAlbumFileEvidence(
      await request<unknown>(`/api/admin/album-organization/albums/${encodeURIComponent(albumId)}/file-evidence`, {
        method: "POST", ...(choices ? { body: JSON.stringify(choices) } : {})
      }), albumId);
    if (choices && (result.revision !== choices.expectedRevision || choices.decisions.some((decision) => {
      const current = result.eligibility.find((asset) => asset.assetId === decision.assetId);
      return !current || JSON.stringify([...current.reasons].sort()) !== JSON.stringify([...decision.expectedReasons].sort());
    })) ||
        JSON.stringify(result.eligibility.filter((asset) => asset.state === "skipped").map((asset) => asset.assetId).sort()) !== JSON.stringify(skipped)) {
      throw new Error("Quell-Evidenz passt nicht zur angeforderten Überspringauswahl");
    }
    return result;
  },
  organizationAlbumTargetPreflight: async (albumId: string, rootId: string, segments: string[]) =>
    parseOrganizationAlbumTargetPreflight(
      await request<unknown>(`/api/admin/album-organization/albums/${encodeURIComponent(albumId)}/target-preflight`, {
        method: "POST", body: JSON.stringify({ rootId, segments })
      }), albumId, rootId, segments
    ),
  organizationMovePreview: async (albumId: string) => parseOrganizationMovePreview(
    await request<unknown>(`/api/admin/album-organization/albums/${encodeURIComponent(albumId)}/preview`), albumId
  ),
  organizationPreviewComparison: async (references: OrganizationPreviewReference[],
    choices?: OrganizationComparisonChoices) => {
    const stable = references.map((reference) => ({ ...reference }));
    const stableChoices = choices ? structuredClone(choices) : undefined;
    return parseOrganizationPreviewComparison(await request<unknown>("/api/admin/album-organization/preview-comparison", {
      method: "POST", body: JSON.stringify({ previews: stable, ...stableChoices })
    }), stable, stableChoices);
  },
  refreshOrganizationSourceExclusions: async (references: OrganizationPreviewReference[], choices: OrganizationComparisonChoices) => {
    const stable = structuredClone({ previews: references, ...choices });
    const value = await request<unknown>("/api/admin/album-organization/source-exclusions", {
      method: "POST", body: JSON.stringify(stable)
    });
    if (!isRecord(value) || !Array.isArray(value.previews) || typeof value.comparisonId !== "string") {
      throw new Error("Ungültige Antwort zur globalen Quell-Aktualisierung");
    }
    const freshReferences = value.previews.map((preview: unknown) => {
      if (!isRecord(preview) || !isUuid(preview.albumId) || typeof preview.revision !== "string") {
        throw new Error("Ungültige globale Vorschauversionen");
      }
      return { albumId: preview.albumId, expectedRevision: preview.revision };
    });
    if (JSON.stringify(freshReferences.map((item) => item.albumId).sort()) !==
        JSON.stringify(stable.previews.map((item) => item.albumId).sort())) throw new Error("Andere Albumauswahl aktualisiert");
    const result = parseOrganizationPreviewComparison(value, freshReferences, {
      expectedComparisonId: value.comparisonId, decisions: [], confirmedSourceExclusions: stable.confirmedSourceExclusions
    });
    if (result.sourceExclusionsRequireRefresh) throw new Error("Globale Quell-Auswahl weiterhin widersprüchlich");
    return result;
  },
  organizationPlan: async (albumIds: string[]) => {
    const ids = [...albumIds];
    return parseOrganizationPlan(await request<unknown>(`/api/admin/album-organization/plans?albumIds=${encodeURIComponent(JSON.stringify(ids))}`), ids);
  },
  saveOrganizationPlan: async (references: OrganizationPreviewReference[],
    choices: OrganizationComparisonChoices, expectedPlanRevision: string | null) => {
    const stable = references.map((reference) => ({ ...reference }));
    const stableChoices = structuredClone(choices);
    const plan = parseOrganizationPlan(await request<unknown>("/api/admin/album-organization/plans", {
      method: "POST", body: JSON.stringify({ previews: stable, ...stableChoices, expectedPlanRevision })
    }), stable.map((reference) => reference.albumId), { references: stable, choices: stableChoices });
    if (!plan) throw new Error("Gespeicherte Gesamtplanung fehlt");
    return plan;
  },
  deleteOrganizationPlan: async (planId: string, expectedRevision: string) => {
    const value = await request<unknown>(`/api/admin/album-organization/plans/${encodeURIComponent(planId)}`, {
      method: "DELETE", body: JSON.stringify({ expectedRevision })
    });
    if (!isRecord(value) || value.plan !== null) throw new Error("Ungültige Antwort zum Verwerfen der Gesamtplanung");
  },
  createOrganizationMovePreview: async (albumId: string, selection: { rootId: string; segments: string[] },
    expectedRevision: string | null, sourceEvidence?: OrganizationAlbumFileEvidence) => {
    const stable = { rootId: selection.rootId, segments: [...selection.segments] };
    if (sourceEvidence && (sourceEvidence.albumId !== albumId || !sourceEvidence.ready || !sourceEvidence.partial ||
        sourceEvidence.counts.eligible === 0)) throw new Error("Keine geeignete geprüfte Quell-Ausschlussauswahl");
    const sourceSelection = sourceEvidence ? { revision: sourceEvidence.revision, decisions: organizationEvidenceSkipDecisions(sourceEvidence,
      sourceEvidence.eligibility.filter((asset) => asset.state === "skipped").map((asset) => asset.assetId)) } : undefined;
    const preview = parseOrganizationMovePreview(await request<unknown>(`/api/admin/album-organization/albums/${encodeURIComponent(albumId)}/preview`, {
      method: "POST", body: JSON.stringify({ ...stable, expectedRevision, ...(sourceSelection ? { sourceSelection } : {}) })
    }), albumId);
    if (sourceSelection ? !preview?.sourceExclusions || preview.sourceExclusions.revision !== sourceSelection.revision ||
        JSON.stringify(preview.sourceExclusions.assets.map((asset) => ({ assetId: asset.assetId, reasons: [...asset.reasons].sort() }))
          .sort((a, b) => a.assetId.localeCompare(b.assetId))) !==
        JSON.stringify(sourceSelection.decisions.map((decision) => ({ assetId: decision.assetId, reasons: [...decision.expectedReasons].sort() }))
          .sort((a, b) => a.assetId.localeCompare(b.assetId))) : preview?.sourceExclusions) {
      throw new Error("Vorschau enthält nicht die angeforderten Quell-Ausschlüsse");
    }
    if (!preview || preview.selection.rootId !== stable.rootId ||
        JSON.stringify(preview.selection.segments) !== JSON.stringify(stable.segments) || preview.skippedAssetIds.length) {
      throw new Error("Vorschau gehört nicht zur angeforderten neuen Zielauswahl");
    }
    return preview;
  },
  updateOrganizationMovePreview: async (albumId: string, expectedRevision: string, skippedAssetIds: string[]) => {
    const stable = [...skippedAssetIds].sort();
    const preview = parseOrganizationMovePreview(
      await request<unknown>(`/api/admin/album-organization/albums/${encodeURIComponent(albumId)}/preview`, {
        method: "PUT", body: JSON.stringify({ expectedRevision, skippedAssetIds: stable })
      }), albumId);
    if (!preview || JSON.stringify(preview.skippedAssetIds) !== JSON.stringify(stable)) {
      throw new Error("Vorschau enthält nicht die angeforderten Überspringen-Entscheidungen");
    }
    return preview;
  },
  deleteOrganizationMovePreview: async (albumId: string, expectedRevision: string) => parseOrganizationMovePreview(
    await request<unknown>(`/api/admin/album-organization/albums/${encodeURIComponent(albumId)}/preview`, {
      method: "DELETE", body: JSON.stringify({ expectedRevision })
    }), albumId
  ),
  organizationAlbumOverlaps: async (albumIds: string[]) => parseOrganizationAlbumOverlaps(
    await request<unknown>("/api/admin/album-organization/album-overlaps", {
      method: "POST", body: JSON.stringify({ albumIds })
    }), albumIds
  ),
  organizationAvailableAlbums: async () => parseOrganizationAvailableAlbums(
    await request<unknown>("/api/admin/album-organization/available-albums")
  ),
  postgresTools: async () => parsePostgresTools(await request<unknown>("/api/admin/album-organization/postgres-tools")),
  albumOrganizationOperation: async () => parseOrganizationOperationResponse(await request<unknown>("/api/admin/album-organization/operation")),
  organizationCreatorProfiles: async () => parseOrganizationCreatorProfiles(
    await request<unknown>("/api/admin/album-organization/creator-profiles")
  ),
  nativeCreatorRecovery: async () => parseNativeCreatorRecovery(
    await request<unknown>("/api/admin/album-organization/creator-native-recovery")
  ),
  closeEmptyNativeCreator: async (operationId: string) => {
    const result = await request<unknown>("/api/admin/album-organization/creator-native-recovery/close-empty", {
      method: "POST", body: JSON.stringify({ operationId, confirmNoChanges: true })
    });
    if (!isRecord(result) || result.operationId !== operationId || result.outcome !== "no_changes") {
      throw new Error("Ungültige Bestätigung der Creator-Freigabe");
    }
  },
  checkMissingCreatorAlbum: async (operationId: string): Promise<MissingCreatorAlbumCheck> => {
    const result = await request<unknown>("/api/admin/album-organization/creator-native-recovery/check-missing-album", {
      method: "POST", body: JSON.stringify({ operationId })
    });
    if (!isRecord(result) || result.operationId !== operationId || !isUuid(result.ownerId) ||
        typeof result.albumName !== "string" || !result.albumName || result.albumName.length > 255 ||
        /[\u0000-\u001f\u007f]/.test(result.albumName) || typeof result.albumExists !== "boolean") {
      throw new Error("Ungültige Prüfung der ungeklärten Albumanlage");
    }
    return { operationId, albumName: result.albumName, ownerId: result.ownerId, albumExists: result.albumExists };
  },
  closeMissingCreatorAlbum: async (operationId: string, expectedOwnerId: string) => {
    const result = await request<unknown>("/api/admin/album-organization/creator-native-recovery/close-missing-album", {
      method: "POST", body: JSON.stringify({ operationId, expectedOwnerId, confirmSameAccount: true })
    });
    if (!isRecord(result) || result.operationId !== operationId || result.outcome !== "album_absent") {
      throw new Error("Ungültige Bestätigung der Creator-Freigabe");
    }
  },
  organizationCreatorPreview: async (profileId: string, expectedRevision: string) => parseOrganizationCreatorPreview(
    await request<unknown>("/api/admin/album-organization/creator-preview", {
      method: "POST", body: JSON.stringify({ profileId, expectedRevision })
    }), profileId, expectedRevision
  ),
  nativeCreatorPreview: async (profileId: string, expectedRevision: string, includeSubfolders?: boolean) => {
    const preview = parseNativeCreatorPreview(
      await request<unknown>("/api/admin/album-organization/creator-native-preview", {
        method: "POST", body: JSON.stringify({ profileId, expectedRevision,
          ...(includeSubfolders === undefined ? {} : { includeSubfolders }) })
      })
    );
    if (preview.includeSubfolders !== includeSubfolders || preview.albumUsers?.length) {
      throw new Error("Albumvorschau entspricht nicht dem angeforderten Ordnerumfang");
    }
    return preview;
  },
  nativeCreatorRun: async (profileId: string, expectedRevision: string, previewId: string) => {
    const result = await request<unknown>("/api/admin/album-organization/creator-native-run", {
      method: "POST", body: JSON.stringify({ profileId, expectedRevision, previewId })
    });
    if (!isRecord(result) || !isUuid(result.operationId) || typeof result.albumCount !== "number" ||
        !Number.isSafeInteger(result.albumCount) || result.albumCount < 1 || result.albumCount > 10000) {
      throw new Error("Ungültige Antwort des Creator-Laufs");
    }
    return { operationId: result.operationId, albumCount: result.albumCount };
  },
  folderAlbumTargets: async (): Promise<Array<{ id: string; albumName: string }>> => {
    const result = await request<unknown>("/api/admin/album-organization/folder-album-targets");
    if (!isRecord(result) || !Array.isArray(result.albums) || !result.albums.every((album: unknown) =>
      isRecord(album) && isUuid(album.id) && typeof album.albumName === "string")) {
      throw new Error("Ungültige Zielalben-Antwort");
    }
    return result.albums;
  },
  folderAlbumUsers: async (): Promise<FolderAlbumUser[]> => {
    const result = await request<unknown>("/api/admin/album-organization/folder-album-users");
    if (!isRecord(result) || !Array.isArray(result.users) || !result.users.every((user: unknown) =>
      isRecord(user) && isUuid(user.id) && typeof user.name === "string" &&
        user.name.trim().length > 0 && user.name.length <= 255 && !/[\u0000-\u001f\u007f]/.test(user.name)) ||
      new Set(result.users.map((user: FolderAlbumUser) => user.id)).size !== result.users.length) {
      throw new Error("Ungültige Immich-Mitgliederliste");
    }
    return result.users;
  },
  folderAlbumPreview: async (profile: OrganizationCreatorProfile, albumUsers: FolderAlbumMember[] = []) => {
    const preview = parseNativeCreatorPreview(await request<unknown>("/api/admin/album-organization/creator-native-preview", {
      method: "POST", body: JSON.stringify({ profile, includeSubfolders: profile.folderAlbum?.includeSubfolders ?? false,
        ...(albumUsers.length ? { albumUsers } : {}) })
    }));
    const members = (users: FolderAlbumMember[]) => users.map(({ userId, role }) => ({ userId, role }))
      .sort((a, b) => a.userId.localeCompare(b.userId));
    if (preview.includeSubfolders !== (profile.folderAlbum?.includeSubfolders ?? false) ||
        preview.albumId !== profile.folderAlbum?.albumId ||
        JSON.stringify(members(preview.albumUsers ?? [])) !== JSON.stringify(members(albumUsers))) {
      throw new Error("Albumvorschau entspricht nicht der Auswahl");
    }
    return preview;
  },
  folderAlbumRun: async (previewId: string) => {
    const result = await request<unknown>("/api/admin/album-organization/creator-native-run", {
      method: "POST", body: JSON.stringify({ previewId })
    });
    if (!isRecord(result) || !isUuid(result.operationId) || !isUuid(result.albumId) || result.albumCount !== 1) {
      throw new Error("Ungültige Antwort des Album-Laufs");
    }
    return { operationId: result.operationId, albumId: result.albumId };
  },
  creatorConnections: async (): Promise<CreatorConnection[]> => {
    const result = await request<unknown>("/api/admin/album-organization/creator-connections");
    if (!isRecord(result) || !Array.isArray(result.connections) || result.connections.length > 8 ||
        !result.connections.every((item: unknown) => isRecord(item) && isUuid(item.id) && isUuid(item.ownerId) &&
          typeof item.label === "string" && item.label.length > 0 && item.label.length <= 80) ||
        new Set(result.connections.map((item: CreatorConnection) => item.id)).size !== result.connections.length) {
      throw new Error("Ungültige Quellverbindungen-Antwort");
    }
    return result.connections;
  },
  addCreatorConnection: async (label: string, apiKey: string): Promise<CreatorConnection> => {
    const result = await request<unknown>("/api/admin/album-organization/creator-connections", {
      method: "POST", body: JSON.stringify({ label, apiKey })
    });
    if (!isRecord(result) || !isUuid(result.id) || !isUuid(result.ownerId) || result.label !== label) {
      throw new Error("Ungültige Quellverbindungs-Bestätigung");
    }
    return { id: result.id, label, ownerId: result.ownerId };
  },
  deleteCreatorConnection: async (id: string) => {
    const result = await request<unknown>(`/api/admin/album-organization/creator-connections/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!isRecord(result) || result.deleted !== true) throw new Error("Quellverbindung wurde nicht als entfernt bestätigt");
  },
  organizationCreatorRoots: async (sourceConnectionId?: string) => parseFolderRoots(
    await request<unknown>(`/api/admin/album-organization/creator-roots${sourceConnectionId ? `?${new URLSearchParams({ sourceConnectionId })}` : ""}`)
  ),
  organizationCreatorFolders: async (rootId: string, segments: string[], sourceConnectionId?: string) => {
    const query = new URLSearchParams({ rootId, segments: JSON.stringify(segments) });
    if (sourceConnectionId) query.set("sourceConnectionId", sourceConnectionId);
    return parseFolderListing(await request<unknown>(`/api/admin/album-organization/creator-folders?${query}`), rootId, segments);
  },
  saveOrganizationCreatorProfiles: async (value: OrganizationCreatorProfiles) => parseOrganizationCreatorProfiles(
    await request<unknown>("/api/admin/album-organization/creator-profiles", {
      method: "PUT", body: JSON.stringify({ expectedRevision: value.revision, profiles: value.profiles })
    })
  ),
  organizationFolderRoots: async () => parseFolderRoots(await request<unknown>("/api/admin/album-organization/folder-roots")),
  organizationFolders: async (rootId: string, segments: string[]) => {
    const query = new URLSearchParams({ rootId, segments: JSON.stringify(segments) });
    return parseFolderListing(await request<unknown>(`/api/admin/album-organization/folders?${query}`), rootId, segments);
  },
  organizationFolderCapacity: async (rootId: string, segments: string[]) => {
    const query = new URLSearchParams({ rootId, segments: JSON.stringify(segments) });
    return parseFolderCapacity(await request<unknown>(`/api/admin/album-organization/folder-capacity?${query}`), rootId, segments);
  },
  settings: () => request<{ settings: AppSettings; backup: BackupStatus }>("/api/settings"),
  saveSettings: (settings: AppSettings) => request<{ settings: AppSettings; backup: BackupStatus }>("/api/settings", { method: "PUT", body: JSON.stringify(settings) }),
  backups: () => request<{ items: BackupInfo[]; status: BackupStatus }>("/api/backups"),
  createBackup: () => request<BackupInfo>("/api/backups", { method: "POST" }),
  restoreBackup: (file: File, passphrase: string) => {
    const body = new FormData();
    body.append("file", file);
    body.append("passphrase", passphrase);
    return request<RestoreResult>("/api/backups/restore", { method: "POST", body });
  },
  session: () => request<{ authenticated: boolean; user: AuthUser | null }>("/api/auth/session"),
  login: (username: string, password: string) =>
    request<{ authenticated: boolean }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    }),
  logout: () =>
    request<{ authenticated: boolean }>("/api/auth/logout", { method: "POST" }),
  userSettings: () => request<{ immichApiKeyConfigured: boolean }>("/api/user/settings"),
  saveUserSettings: (value: { immichApiKey?: string; currentPassword?: string; newPassword?: string }) =>
    request<{ immichApiKeyConfigured: boolean }>("/api/user/settings", { method: "PUT", body: JSON.stringify(value) }),
  users: () => request<Account[]>("/api/users"),
  adminAlbums: () => request<AdminAlbum[]>("/api/admin/albums"),
  transferAlbum: (albumId: string, ownerUserId: string) =>
    request<{ transferred: boolean; ownerUserId: string }>(
      `/api/admin/albums/${encodeURIComponent(albumId)}/owner`,
      { method: "PUT", body: JSON.stringify({ ownerUserId }) }
    ),
  selectableUsers: () => request<Array<Pick<AuthUser, "id" | "username">>>("/api/users/selectable"),
  createUser: (username: string, password: string, role: "admin" | "user" = "user") =>
    request<{ created: boolean }>("/api/users", { method: "POST", body: JSON.stringify({ username, password, role }) }),
  updateUser: (id: string, value: { password?: string; role?: "admin" | "user" }) =>
    request<{ updated: boolean }>(`/api/users/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(value) }),
  deleteUser: (id: string) =>
    request<{ deleted: boolean }>(`/api/users/${encodeURIComponent(id)}`, { method: "DELETE" }),
  albumAccess: (id: string) => request<{ visibility: "private" | "shared" | "public"; userIds: string[] }>(`/api/albums/${encodeURIComponent(id)}/access`),
  saveAlbumAccess: (id: string, visibility: "private" | "shared" | "public", userIds: string[], publicConfirmed = false) =>
    request<{ updated: boolean }>(`/api/albums/${encodeURIComponent(id)}/access`, {
      method: "PUT", body: JSON.stringify({ visibility, userIds, publicConfirmed })
    }),
  albums: () => request<Album[]>("/api/albums"),
  komootLinkedAlbums: () => request<string[]>("/api/tours/komoot-linked-albums"),
  album: (id: string) =>
    request<Album>(`/api/albums/${encodeURIComponent(id)}`),
  deleteAlbumData: async (id: string, forgetAlbum = false) => {
    const result = await request<{ deleted: boolean; tours: number; reports: number; files: number; warning?: string; forgotten?: boolean }>(
      `/api/albums/${encodeURIComponent(id)}/mapper-data`,
      { method: "DELETE", body: JSON.stringify({ confirm: true, ...(forgetAlbum ? { forgetAlbum: true } : {}) }) }
    );
    if (forgetAlbum && result.forgotten !== true) throw new Error("Entfernen des Mapper-Album-Eintrags wurde nicht bestätigt");
    return result;
  },
  albumMapMarkers: (id: string, tourId?: string | null) =>
    request<MapMarker[]>(`/api/albums/${encodeURIComponent(id)}/map-markers${tourId ? `?${new URLSearchParams({ tourId })}` : ""}`),
  albumAssets: (id: string, page: number, tourId?: string | null) =>
    request<AlbumAssetPage>(`/api/albums/${encodeURIComponent(id)}/assets?${new URLSearchParams({ page: String(page), ...(tourId ? { tourId } : {}) })}`),
  tours: (id: string) => request<Tour[]>(`/api/albums/${encodeURIComponent(id)}/tours`),
  report: (id: string) => request<TravelReport | null>(`/api/albums/${encodeURIComponent(id)}/report`),
  reportShares: (id: string) => request<ReportShare[]>(`/api/albums/${encodeURIComponent(id)}/report/shares`),
  createReportShare: (id: string, label: string, expiresAt: string | null) =>
    request<{ share: ReportShare; token: string }>(`/api/albums/${encodeURIComponent(id)}/report/shares`, {
      method: "POST", body: JSON.stringify({ label, expiresAt })
    }),
  revokeReportShare: (albumId: string, shareId: string) =>
    request<{ revoked: boolean }>(`/api/albums/${encodeURIComponent(albumId)}/report/shares/${encodeURIComponent(shareId)}/revoke`, { method: "POST" }),
  sharedReport: (token: string) => request<SharedReportData>("/api/shared-report", {
    headers: { authorization: `Bearer ${token}` }
  }),
  saveReport: (id: string, report: TravelReport) => request<TravelReport>(`/api/albums/${encodeURIComponent(id)}/report`, {
    method: "PUT", body: JSON.stringify(report)
  }),
  createTour: (id: string, title: string, date: string, timeZone: string) =>
    request<Tour>(`/api/albums/${encodeURIComponent(id)}/tours`, {
      method: "POST", body: JSON.stringify({ title, date, timeZone })
    }),
  tour: (id: string, tourId?: string | null) =>
    request<Tour | null>(tourResource(id, "", tourId)),
  saveTour: (id: string, tour: Tour, tourId?: string | null) =>
    request<Tour>(tourResource(id, "", tourId), {
      method: "PUT",
      body: JSON.stringify(tour)
    }),
  komootPreview: (url: string) =>
    request<KomootPreview>("/api/komoot/preview", {
      method: "POST",
      body: JSON.stringify({ url })
    }),
  captureKomootScreenshots: (albumId: string, url: string, tourId?: string | null) =>
    request<Tour>(tourResource(albumId, "/komoot-screenshots", tourId), {
      method: "POST",
      body: JSON.stringify({ url })
    }),
  comments: (id: string, tourId?: string | null) =>
    request<Comment[]>(tourResource(id, "/comments", tourId)),
  addComment: (id: string, author: string, text: string, tourId?: string | null) =>
    request<Comment>(tourResource(id, "/comments", tourId), {
      method: "POST",
      body: JSON.stringify({ author, text })
    }),
  upload: (id: string, kind: "gpx" | "komoot-map" | "elevation", file: File, tourId?: string | null) => {
    const body = new FormData();
    body.append("file", file);
    const path = kind === "gpx"
      ? tourResource(id, "/gpx", tourId)
      : tourResource(id, `/images/${kind}`, tourId);
    return request<{ uploaded?: boolean; fileName?: string }>(path, {
      method: "POST",
      body
    });
  }
};

export function initialAlbumTour(tours: Tour[], requestedId: string | null, overview: boolean): Tour | null {
  if (tours.length === 1) return tours[0];
  return overview ? null : tours.find((tour) => tour.id === requestedId) ?? null;
}

export type AlbumView = "tours" | "report" | "organization";

export function initialAlbumView(params: URLSearchParams, isAdmin: boolean): AlbumView {
  const view = params.get("view");
  if (view === "organization") return isAdmin ? "organization" : "report";
  return params.has("tour") || view === "overview" || view === "tours" ? "tours" : "report";
}

export function emptyTour(): Tour {
  return {
    title: "",
    date: null,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    startTime: null,
    endTime: null,
    activityType: "hike",
    komootLink: "",
    description: "",
    direction: "",
    distanceKm: null,
    elevationGainM: null,
    hasGpx: false,
    hasKomootMap: false,
    hasElevationProfile: false
  };
}
