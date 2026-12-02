import type { AppConfig } from "./config.js";
import { createHash } from "node:crypto";
import {
  collectAlbumAssignmentAnalysisWithMetadata, type AlbumTargetSelection
} from "./organization-album-assignments.js";
import { verifyOrganizationAlbumSnapshotMarker } from "./organization-album-snapshot.js";
import { fingerprintOrganizationAssetSources } from "./organization-source-fingerprints.js";
import { collectOrganizationAssetMetadata } from "./organization-asset-metadata.js";
import { mapOrganizationAssetSources } from "./organization-asset-sources.js";
import type { ConflictDecision } from "./organization-conflicts.js";
import type { OrganizationRoot } from "./organization-folders.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import {
  collectOrganizationPostgresAssetSnapshot, type OrganizationDatabaseAsset
} from "./organization-postgres-assets.js";
import {
  analyzeOrganizationAssetEligibility, type OrganizationAssetSkipDecision
} from "./organization-asset-eligibility.js";
import { inspectPostgresAssetSidecars } from "./organization-postgres-sidecar-analysis.js";
import { collectPostgresSidecarReferences } from "./organization-postgres-sidecars.js";
import { fingerprintOrganizationSidecarReferences } from "./organization-sidecar-fingerprints.js";
import { normalizeOrganizationSidecarReferences } from "./organization-sidecar-references.js";
import {
  findOrganizationSourcePathCollisions, resolveOrganizationSourcePaths, type OrganizationSourceMapping
} from "./organization-source-paths.js";

export async function collectOrganizationAlbumEligibility(
  config: AppConfig, postgres: OrganizationPostgresConfig, apiKey: string, version: string,
  selections: readonly AlbumTargetSelection[], roots: readonly OrganizationRoot[],
  mappings: readonly OrganizationSourceMapping[],
  decisions: readonly ConflictDecision[] = [], signal?: AbortSignal,
  readAssets?: typeof collectOrganizationPostgresAssetSnapshot,
  eligibilityDecisions: readonly OrganizationAssetSkipDecision[] = [],
  expectedRevision?: string
) {
  const stableRoots = structuredClone(roots);
  const stableMappings = structuredClone(mappings);
  const stablePostgres = structuredClone(postgres);
  const stableDecisions = structuredClone(eligibilityDecisions);
  const inventory = await collectAlbumAssignmentAnalysisWithMetadata(
    config, apiKey, version, selections, decisions, signal
  );
  const databaseSnapshot = await (readAssets ?? collectOrganizationPostgresAssetSnapshot)(
    stablePostgres, version, inventory.assets.map((asset) => asset.id), signal
  );
  const databaseAssets = new Map(databaseSnapshot.assets.map((asset) => [asset.id, asset]));
  if (inventory.assets.some((asset) => !matchesDatabaseAsset(asset, databaseAssets.get(asset.id)))) {
    throw Object.assign(new Error("Immich-API- und PostgreSQL-Assetdaten stimmen nicht überein"), { statusCode: 409 });
  }
  const revision = createHash("sha256").update(JSON.stringify({
    version, albums: inventory.albums, assets: inventory.assets,
    databaseSnapshot: canonicalDatabaseSnapshot(databaseSnapshot), roots: stableRoots, mappings: stableMappings
  })).digest("hex");
  if ((stableDecisions.length > 0 && expectedRevision === undefined) ||
      expectedRevision !== undefined && expectedRevision !== revision) {
    throw Object.assign(new Error("Quell-Evidenz hat sich geändert; ohne Überspringen neu prüfen und Auswahl erneut treffen"), { statusCode: 409 });
  }
  const eligibility = analyzeOrganizationAssetEligibility(
    databaseSnapshot.assets, stableDecisions, databaseSnapshot.libraries
  );
  signal?.throwIfAborted();
  return { inventory, databaseSnapshot, revision, eligibility };
}

export async function collectOrganizationAlbumFileEvidence(
  config: AppConfig, postgres: OrganizationPostgresConfig, apiKey: string, version: string,
  selections: readonly AlbumTargetSelection[], roots: readonly OrganizationRoot[],
  mappings: readonly OrganizationSourceMapping[], maxBytes: number,
  decisions: readonly ConflictDecision[] = [], signal?: AbortSignal,
  readSidecars: typeof collectPostgresSidecarReferences = collectPostgresSidecarReferences,
  readAssets?: typeof collectOrganizationPostgresAssetSnapshot,
  eligibilityDecisions: readonly OrganizationAssetSkipDecision[] = [],
  expectedRevision?: string
) {
  const stableRoots = structuredClone(roots);
  const stableMappings = structuredClone(mappings);
  const stablePostgres = structuredClone(postgres);
  const identities = new Set<string>();
  const { inventory, databaseSnapshot, revision, eligibility } = await collectOrganizationAlbumEligibility(
    config, stablePostgres, apiKey, version, selections, stableRoots, stableMappings,
    decisions, signal, readAssets, eligibilityDecisions, expectedRevision
  );
  const eligibleAssetIds = new Set(eligibility.eligibleAssetIds);
  const eligibleAssets = inventory.assets.filter((asset) => eligibleAssetIds.has(asset.id));
  const sourceAnalysis = mapOrganizationAssetSources(stableRoots, stableMappings, eligibleAssets);
  const eligibleSources = sourceAnalysis.sources;
  const fingerprints = await fingerprintOrganizationAssetSources(stableRoots, eligibleSources, maxBytes, signal, identities, true);
  for (const album of inventory.albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  const inventoryIds = inventory.assets.map((asset) => asset.id);
  const recheckedAssets = inventoryIds.length
    ? await collectOrganizationAssetMetadata(config, apiKey, version, inventoryIds, signal)
    : [];
  if (JSON.stringify(recheckedAssets) !== JSON.stringify(inventory.assets)) {
    throw Object.assign(new Error("Asset-Metadaten haben sich während der Dateiprüfung geändert"), { statusCode: 409 });
  }
  for (const album of inventory.albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  const source = { ...inventory, sourceAnalysis, fingerprints };
  const sidecars = await inspectPostgresAssetSidecars(
    stablePostgres, version, stableRoots, stableMappings,
    inventory.assets.filter((asset) => eligibleAssetIds.has(asset.id)), signal, readSidecars
  );
  const { references, rows } = normalizeOrganizationSidecarReferences(
    version, sidecars.observations.map((observation) => observation.references)
  );
  const locations = resolveOrganizationSourcePaths(stableRoots, stableMappings, rows.map((row) => row.path));
  const combinedLocations = [
    ...eligibleSources.map(({ assetId, location }) => ({ assetId: `original:${assetId}`, location })),
    ...rows.flatMap((row, index) => eligibleAssetIds.has(row.assetId)
      ? [{ assetId: `sidecar:${row.id}`, location: locations[index] }] : [])
  ];
  if (findOrganizationSourcePathCollisions(combinedLocations).length > 0) {
    throw new Error("Original- und Sidecar-Dateien verwenden denselben zugeordneten Quellpfad");
  }
  const remaining = maxBytes - source.fingerprints.reduce((total, file) => total + file.size, 0);
  const sidecarFingerprints = await fingerprintOrganizationSidecarReferences(
    version, stableRoots, stableMappings, references, remaining, signal, identities, true
  );
  const rechecked = normalizeOrganizationSidecarReferences(
    version, await readSidecars(stablePostgres, version, [...eligibleAssetIds].sort(), signal)
  );
  if (JSON.stringify(references) !== JSON.stringify(rechecked.references)) {
    throw Object.assign(new Error("Sidecar-Datenbankreferenzen haben sich während der Dateiprüfung geändert"), { statusCode: 409 });
  }
  const finalDatabaseSnapshot = await (readAssets ?? collectOrganizationPostgresAssetSnapshot)(
    stablePostgres, version, inventory.assets.map((asset) => asset.id), signal
  );
  if (canonicalDatabaseSnapshot(databaseSnapshot) !== canonicalDatabaseSnapshot(finalDatabaseSnapshot)) {
    throw Object.assign(new Error("Immich-Asset- oder Library-Daten haben sich während der Dateiprüfung geändert"), { statusCode: 409 });
  }
  for (const album of source.albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  const ids = inventory.assets.map((asset) => asset.id);
  const assets = ids.length ? await collectOrganizationAssetMetadata(config, apiKey, version, ids, signal) : [];
  if (JSON.stringify(assets) !== JSON.stringify(inventory.assets)) {
    throw Object.assign(new Error("Asset-Metadaten haben sich während der Sidecar-Prüfung geändert"), { statusCode: 409 });
  }
  for (const album of source.albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  signal?.throwIfAborted();
  return { ...source, databaseSnapshot, eligibility, sidecars, sidecarFingerprints, revision };
}

function matchesDatabaseAsset(
  asset: { id: string; ownerId: string; originalPath: string; libraryId: string | null;
    livePhotoVideoId: string | null; updatedAt: string; isOffline: boolean; isTrashed: boolean },
  databaseAsset: OrganizationDatabaseAsset | undefined
): boolean {
  return databaseAsset !== undefined && databaseAsset.ownerId === asset.ownerId &&
    databaseAsset.originalPath === asset.originalPath && databaseAsset.libraryId === asset.libraryId &&
    databaseAsset.livePhotoVideoId === asset.livePhotoVideoId &&
    databaseAsset.isOffline === asset.isOffline && (databaseAsset.deletedAt !== null) === asset.isTrashed &&
    Date.parse(databaseAsset.updatedAt) === Date.parse(asset.updatedAt);
}

function canonicalDatabaseSnapshot(snapshot: {
  assets: readonly OrganizationDatabaseAsset[];
  libraries: readonly { id: string; ownerId: string; importPaths: readonly string[];
    exclusionPatterns: readonly string[]; deletedAt: string | null }[];
}): string {
  return JSON.stringify({
    assets: [...snapshot.assets].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    libraries: [...snapshot.libraries].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  });
}
