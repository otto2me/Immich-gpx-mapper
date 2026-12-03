import { createHash } from "node:crypto";
import type { AppConfig } from "./config.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { collectOrganizationAlbumTargetInspection } from "./organization-album-target-preflight.js";
import { inspectOrganizationPreviewFolder } from "./organization-folders.js";
import { compareOrganizationDirectoryIdentities, organizationFilesystemIdentityId, organizationFilesystemDeviceId } from "./organization-directory-identity.js";
import type { OrganizationSourceFileIdentity } from "./organization-referenced-fingerprints.js";
import { normalizeOrganizationSidecarReferences } from "./organization-sidecar-references.js";
import { findPlannedFileTargetCollisions } from "./organization-conflicts.js";
import type { OrganizationTargetLibraryBlocker } from "./organization-target-libraries.js";
import type { OrganizationSourceExclusions } from "./organization-source-exclusions.js";
import { organizationTargetPermissionPolicy, type OrganizationPermissionPolicy } from "./organization-permission-policy.js";

export type OrganizationMovePreviewBlocker = OrganizationTargetLibraryBlocker | "target_occupied" | "target_name_collision";

export type OrganizationMovePreviewFile = {
  stepId: string; kind: "original" | "sidecar"; sidecarId: string | null; isEdited: boolean;
  sourcePath: string; targetPath: string; size: number; sha256: string; blockers: OrganizationMovePreviewBlocker[];
};
export type OrganizationMovePreview = {
  schemaVersion: 1; immichVersion: "3.3.5"; albumId: string;
  selection: { rootId: string; segments: string[] };
  snapshotId: string; revision: string; observedAt: string; checksPassed: boolean;
  requiredBytes: string; availableBytes: string; capacitySufficient: boolean;
  activeFileCount: number; skippedAssetIds: string[];
  sourceExclusions?: OrganizationSourceExclusions;
  permissionPolicy?: OrganizationPermissionPolicy;
  filesystem?: {
    targetId: string;
    targetDeviceId?: string;
    capacityPoolId?: string;
    sources: Array<OrganizationSourceFileIdentity & { stepId: string }>;
  };
  assets: Array<{
    assetId: string; libraryId: string; targetLibraryId?: string | null; livePhotoVideoId: string | null;
    skipped: boolean; files: OrganizationMovePreviewFile[];
  }>;
};

type Inspection = Awaited<ReturnType<typeof collectOrganizationAlbumTargetInspection>>;
type Folder = Awaited<ReturnType<typeof inspectOrganizationPreviewFolder>>;

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "bigint" ? item.toString() : item)).digest("hex");
}

export function buildOrganizationMovePreview(
  inspection: Inspection, folder: Folder, skippedAssetIds: readonly string[] = []
): OrganizationMovePreview {
  const { albumId, selection, evidence, files, result } = inspection;
  const excludedIds = new Set(evidence.eligibility.skippedAssetIds);
  const sourceExclusions: OrganizationSourceExclusions | undefined = excludedIds.size ? {
    revision: evidence.revision,
    assets: evidence.eligibility.assets.filter((asset) => excludedIds.has(asset.assetId)).map((asset) => {
      const row = evidence.databaseSnapshot.assets.find((row) => row.id === asset.assetId);
      if (!row) throw new Error("Datenbankevidenz für ausgeschlossene Quelle fehlt");
      return { assetId: asset.assetId, reasons: [...asset.reasons], livePhotoVideoId: row.livePhotoVideoId };
    })
  } : undefined;
  const byId = new Map(evidence.databaseSnapshot.assets.filter((asset) => !excludedIds.has(asset.id)).map((asset) => [asset.id, asset]));
  if (!Array.isArray(skippedAssetIds) || skippedAssetIds.length > byId.size ||
      skippedAssetIds.some((id) => !byId.has(id)) || new Set(skippedAssetIds).size !== skippedAssetIds.length) {
    throw Object.assign(new Error("Ungültige oder unbekannte Überspringen-Auswahl"), { statusCode: 400 });
  }
  const skipped = new Set(skippedAssetIds);
  for (const asset of byId.values()) {
    if (asset.livePhotoVideoId !== null &&
        skipped.has(asset.id) !== skipped.has(asset.livePhotoVideoId)) {
      throw Object.assign(new Error("Live-Photo-Paare müssen gemeinsam übersprungen oder geplant werden"), { statusCode: 400 });
    }
  }
  const active = files.filter((file) => !skipped.has(file.assetId));
  const collisionSteps = new Set(findPlannedFileTargetCollisions(active)
    .flatMap((collision) => collision.files.map((file) => file.stepId)));
  const occupiedSteps = new Set(result.targets.occupiedTargets
    .flatMap((collision) => collision.files.map((file) => file.stepId)));
  const libraryFiles = new Map(result.libraryInspection.files.map((file) => [file.stepId, file]));
  const targetPaths = new Map(result.targets.paths.map((file) => [file.stepId, file.immichPath]));
  const { rows } = normalizeOrganizationSidecarReferences(
    "3.3.5", evidence.sidecars.observations.map((observation) => observation.references)
  );
  const sidecars = new Map(rows.map((row) => [`sidecar:${row.id}`, row]));
  const fingerprints = new Map<string, { size: number; sha256: string; identity?: OrganizationSourceFileIdentity }>([
    ...evidence.fingerprints.map((file) => [`original:${file.assetId}`, file] as const),
    ...evidence.sidecarFingerprints.map((file) => [`sidecar:${file.sidecarId}`, file] as const)
  ]);
  const assets = [...byId.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map((asset) => {
    if (!asset.isExternal || asset.libraryId === null) {
      throw Object.assign(new Error("Vorschau unterstützt nur externe Assets mit Bibliothek"), { statusCode: 409 });
    }
    const originalLibrary = libraryFiles.get(`original:${asset.id}`);
    if (!originalLibrary || originalLibrary.assetId !== asset.id) throw new Error("Zielbibliothek für das Original fehlt");
    return {
      assetId: asset.id, libraryId: asset.libraryId, targetLibraryId: originalLibrary.libraryId,
      livePhotoVideoId: asset.livePhotoVideoId,
      skipped: skipped.has(asset.id),
      files: files.filter((file) => file.assetId === asset.id).sort((a, b) => a.stepId < b.stepId ? -1 : 1).map((file) => {
        const fingerprint = fingerprints.get(file.stepId);
        const targetPath = targetPaths.get(file.stepId);
        const library = libraryFiles.get(file.stepId);
        const sidecar = sidecars.get(file.stepId);
        if (!fingerprint || !targetPath || !library) throw new Error("Unvollständige Datei-Evidenz für die Vorschau");
        const blockers: OrganizationMovePreviewBlocker[] = [...library.reasons];
        if (occupiedSteps.has(file.stepId)) blockers.push("target_occupied");
        if (collisionSteps.has(file.stepId)) blockers.push("target_name_collision");
        return {
          stepId: file.stepId, kind: sidecar ? "sidecar" as const : "original" as const,
          sidecarId: sidecar?.id ?? null, isEdited: sidecar?.isEdited ?? false,
          sourcePath: sidecar?.path ?? asset.originalPath, targetPath,
          size: fingerprint.size, sha256: fingerprint.sha256, blockers
        };
      })
    };
  });
  const activeFiles = assets.filter((asset) => !asset.skipped).flatMap((asset) => asset.files);
  const requiredBytes = activeFiles.reduce((total, file) => total + BigInt(file.size), 0n);
  if (!/^\d+$/.test(folder.availableBytes)) throw new Error("Ungültige Vorschau-Kapazität");
  const capacitySufficient = BigInt(folder.availableBytes) >= requiredBytes;
  const identities = assets.flatMap((asset) => asset.files.map((file) => {
    const identity = fingerprints.get(file.stepId)?.identity;
    return identity ? { stepId: file.stepId, fileId: identity.fileId, parentId: identity.parentId } : null;
  }));
  if (identities.some((identity) => identity !== null) && identities.some((identity) => identity === null)) {
    throw new Error("Unvollständige Dateisystemidentitäten für die Vorschau");
  }
  const filesystem = identities.every((identity) => identity !== null) ? {
    targetId: organizationFilesystemIdentityId(folder.identity),
    targetDeviceId: organizationFilesystemDeviceId(folder.identity.device),
    ...(folder.capacityPoolId !== undefined ? { capacityPoolId: folder.capacityPoolId } : {}),
    sources: identities.sort((a, b) => a.stepId.localeCompare(b.stepId))
  } : undefined;
  // Capacity fluctuates independently; decisions bind to file/DB/target evidence, not free blocks.
  const snapshotId = digest({
    schemaVersion: 1, albumId, selection, albums: evidence.albums,
    database: evidence.databaseSnapshot, fingerprints: evidence.fingerprints,
    sidecarFingerprints: evidence.sidecarFingerprints, sidecars: rows,
    libraries: result.libraries, targets: result.targets, libraryFiles: result.libraryInspection,
    identity: folder.identity, ...(filesystem ? { filesystem } : {}), ...(sourceExclusions ? { sourceExclusions } : {})
  });
  const sortedSkipped = [...skipped].sort();
  const permissionPolicy = organizationTargetPermissionPolicy;
  return {
    schemaVersion: 1, immichVersion: "3.3.5", albumId, selection: structuredClone(selection),
    snapshotId, revision: digest({ snapshotId, skippedAssetIds: sortedSkipped, permissionPolicy }), observedAt: new Date().toISOString(),
    permissionPolicy,
    checksPassed: !sourceExclusions && activeFiles.length > 0 && capacitySufficient && activeFiles.every((file) => file.blockers.length === 0),
    requiredBytes: requiredBytes.toString(), availableBytes: folder.availableBytes, capacitySufficient,
    activeFileCount: activeFiles.length, skippedAssetIds: sortedSkipped, assets, ...(filesystem ? { filesystem } : {}),
    ...(sourceExclusions ? { sourceExclusions } : {})
  };
}

export async function collectOrganizationMovePreview(
  config: AppConfig, postgres: OrganizationPostgresConfig, apiKey: string, version: string,
  albumId: string, selection: { rootId: string; segments: string[] }, maxBytes: number,
  skippedAssetIds: readonly string[] = [], signal?: AbortSignal,
  inspectAlbum = collectOrganizationAlbumTargetInspection, inspectFolder = inspectOrganizationPreviewFolder,
  readMaxBytes = maxBytes,
  sourceSelection?: { revision: string; decisions: readonly import("./organization-asset-eligibility.js").OrganizationAssetSkipDecision[] }
): Promise<OrganizationMovePreview> {
  if (!Number.isSafeInteger(readMaxBytes) || readMaxBytes < 0 || readMaxBytes > maxBytes) {
    throw Object.assign(new Error("Ungültiges verbleibendes Vorschau-Leselimit"), { statusCode: 422 });
  }
  const stable = structuredClone({ roots: config.organizationRoots, mappings: config.organizationSourceMappings, selection,
    skippedAssetIds, sourceSelection });
  signal?.throwIfAborted();
  const before = await inspectFolder(stable.roots, stable.selection.rootId, stable.selection.segments);
  signal?.throwIfAborted();
  const inspectionConfig = { ...config, organizationRoots: stable.roots, organizationSourceMappings: stable.mappings };
  const inspection = stable.sourceSelection ? await inspectAlbum(
    inspectionConfig, postgres, apiKey, version, albumId, stable.selection, readMaxBytes, signal,
    undefined, undefined, undefined, undefined, stable.sourceSelection
  ) : await inspectAlbum(inspectionConfig, postgres, apiKey, version, albumId, stable.selection, readMaxBytes, signal);
  const after = await inspectFolder(stable.roots, stable.selection.rootId, stable.selection.segments);
  signal?.throwIfAborted();
  if (compareOrganizationDirectoryIdentities(before.identity, after.identity) !== "matching_identity" ||
      before.identity.mountId !== after.identity.mountId) {
    throw Object.assign(new Error("Zielverzeichnis hat sich während der Vorschau geändert"), { statusCode: 409 });
  }
  const preview = buildOrganizationMovePreview(inspection, after, stable.skippedAssetIds);
  preview.snapshotId = digest({ evidence: preview.snapshotId, roots: stable.roots, mappings: stable.mappings, maxBytes,
    immichApiUrl: config.immichApiUrl, postgres });
  preview.revision = digest({ snapshotId: preview.snapshotId, skippedAssetIds: preview.skippedAssetIds, permissionPolicy: preview.permissionPolicy });
  return preview;
}
