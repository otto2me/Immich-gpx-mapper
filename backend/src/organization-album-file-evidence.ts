import type { AppConfig } from "./config.js";
import type { AlbumTargetSelection } from "./organization-album-assignments.js";
import { collectOrganizationAlbumSourceEvidence } from "./organization-album-source-evidence.js";
import { verifyOrganizationAlbumSnapshotMarker } from "./organization-album-snapshot.js";
import { collectOrganizationAssetMetadata } from "./organization-asset-metadata.js";
import type { ConflictDecision } from "./organization-conflicts.js";
import type { OrganizationRoot } from "./organization-folders.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { inspectPostgresAssetSidecars } from "./organization-postgres-sidecar-analysis.js";
import { collectPostgresSidecarReferences } from "./organization-postgres-sidecars.js";
import { fingerprintOrganizationSidecarReferences } from "./organization-sidecar-fingerprints.js";
import { normalizeOrganizationSidecarReferences } from "./organization-sidecar-references.js";
import {
  findOrganizationSourcePathCollisions, resolveOrganizationSourcePaths, type OrganizationSourceMapping
} from "./organization-source-paths.js";

export async function collectOrganizationAlbumFileEvidence(
  config: AppConfig, postgres: OrganizationPostgresConfig, apiKey: string, version: string,
  selections: readonly AlbumTargetSelection[], roots: readonly OrganizationRoot[],
  mappings: readonly OrganizationSourceMapping[], maxBytes: number,
  decisions: readonly ConflictDecision[] = [], signal?: AbortSignal,
  readSidecars: typeof collectPostgresSidecarReferences = collectPostgresSidecarReferences
) {
  const stableRoots = structuredClone(roots);
  const stableMappings = structuredClone(mappings);
  const stablePostgres = structuredClone(postgres);
  const identities = new Set<string>();
  const source = await collectOrganizationAlbumSourceEvidence(
    config, apiKey, version, selections, stableRoots, stableMappings, maxBytes, decisions, signal, identities
  );
  const sidecars = await inspectPostgresAssetSidecars(
    stablePostgres, version, stableRoots, stableMappings, source.assets, signal, readSidecars
  );
  const { references, rows } = normalizeOrganizationSidecarReferences(
    version, sidecars.observations.map((observation) => observation.references)
  );
  const locations = resolveOrganizationSourcePaths(stableRoots, stableMappings, rows.map((row) => row.path));
  const combinedLocations = [
    ...source.sourceAnalysis.sources.map(({ assetId, location }) => ({ assetId: `original:${assetId}`, location })),
    ...rows.map((row, index) => ({ assetId: `sidecar:${row.id}`, location: locations[index] }))
  ];
  if (findOrganizationSourcePathCollisions(combinedLocations).length > 0) {
    throw new Error("Original- und Sidecar-Dateien verwenden denselben zugeordneten Quellpfad");
  }
  const remaining = maxBytes - source.fingerprints.reduce((total, file) => total + file.size, 0);
  const sidecarFingerprints = await fingerprintOrganizationSidecarReferences(
    version, stableRoots, stableMappings, references, remaining, signal, identities
  );
  const rechecked = normalizeOrganizationSidecarReferences(
    version, await readSidecars(stablePostgres, version, source.assets.map((asset) => asset.id), signal)
  );
  if (JSON.stringify(references) !== JSON.stringify(rechecked.references)) {
    throw Object.assign(new Error("Sidecar-Datenbankreferenzen haben sich während der Dateiprüfung geändert"), { statusCode: 409 });
  }
  for (const album of source.albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  const ids = source.assets.map((asset) => asset.id);
  const assets = ids.length ? await collectOrganizationAssetMetadata(config, apiKey, version, ids, signal) : [];
  if (JSON.stringify(assets) !== JSON.stringify(source.assets)) {
    throw Object.assign(new Error("Asset-Metadaten haben sich während der Sidecar-Prüfung geändert"), { statusCode: 409 });
  }
  for (const album of source.albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  signal?.throwIfAborted();
  return { ...source, sidecars, sidecarFingerprints };
}
