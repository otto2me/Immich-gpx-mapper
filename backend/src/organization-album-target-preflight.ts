import { posix } from "node:path";
import type { AppConfig } from "./config.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { collectOrganizationAlbumFileEvidence } from "./organization-album-file-evidence.js";
import { inspectOrganizationTargetPreflight } from "./organization-target-preflight.js";
import { collectOrganizationPostgresAssetSnapshot } from "./organization-postgres-assets.js";
import { collectOrganizationAssetMetadata } from "./organization-asset-metadata.js";
import { verifyOrganizationAlbumSnapshotMarker } from "./organization-album-snapshot.js";
import { normalizeOrganizationSidecarReferences } from "./organization-sidecar-references.js";
import { collectPostgresSidecarReferences } from "./organization-postgres-sidecars.js";
import type { OrganizationAssetSkipDecision } from "./organization-asset-eligibility.js";

export async function collectOrganizationAlbumTargetInspection(
  config: AppConfig, postgres: OrganizationPostgresConfig, apiKey: string, version: string,
  albumId: string, selection: { rootId: string; segments: string[] }, maxBytes: number, signal?: AbortSignal,
  collectEvidence = collectOrganizationAlbumFileEvidence,
  inspectTargets = inspectOrganizationTargetPreflight,
  readAssets = collectOrganizationPostgresAssetSnapshot,
  readSidecars = collectPostgresSidecarReferences,
  sourceSelection?: { revision: string; decisions: readonly OrganizationAssetSkipDecision[] }
) {
  const stable = structuredClone({ selection, roots: config.organizationRoots, mappings: config.organizationSourceMappings });
  const evidence = structuredClone(await collectEvidence(
    config, postgres, apiKey, version, [{ albumId, targetId: "target" }],
    stable.roots, stable.mappings, maxBytes, [], signal,
    undefined, undefined, sourceSelection?.decisions ?? [], sourceSelection?.revision
  ));
  if (!evidence.eligibility.ready || evidence.eligibility.partial && !sourceSelection ||
      evidence.eligibility.eligibleAssetIds.length === 0) {
    throw Object.assign(new Error("Zielprüfung benötigt ein nicht leeres Album ohne blockierte oder übersprungene Assets"),
      { statusCode: 409 });
  }
  const eligible = new Set(evidence.eligibility.eligibleAssetIds);
  const activeAssets = evidence.databaseSnapshot.assets.filter((asset) => eligible.has(asset.id));
  const sidecars = normalizeOrganizationSidecarReferences(
    version, evidence.sidecars.observations.map((observation) => observation.references)
  );
  const files = [
    ...activeAssets.map((asset) => ({
      stepId: `original:${asset.id}`, assetId: asset.id, targetDirectoryId: "target", name: posix.basename(asset.originalPath)
    })),
    ...sidecars.rows.map((row) => ({
      stepId: `sidecar:${row.id}`, assetId: row.assetId, targetDirectoryId: "target", name: posix.basename(row.path)
    }))
  ];
  const result = await inspectTargets(
    postgres, version, stable.roots, stable.mappings, activeAssets,
    [{ targetDirectoryId: "target", ...stable.selection }], files, signal
  );
  const rechecked = await readAssets(postgres, version, evidence.assets.map((asset) => asset.id), signal);
  if (JSON.stringify(evidence.databaseSnapshot) !== JSON.stringify(rechecked)) {
    throw Object.assign(new Error("Asset-/Librarydaten haben sich während der Zielprüfung geändert"), { statusCode: 409 });
  }
  const currentSidecars = normalizeOrganizationSidecarReferences(
    version, await readSidecars(postgres, version, [...eligible].sort(), signal)
  );
  if (JSON.stringify(sidecars.references) !== JSON.stringify(currentSidecars.references)) {
    throw Object.assign(new Error("Sidecar-Referenzen haben sich während der Zielprüfung geändert"), { statusCode: 409 });
  }
  const metadata = await collectOrganizationAssetMetadata(config, apiKey, version, evidence.assets.map((asset) => asset.id), signal);
  if (JSON.stringify(metadata) !== JSON.stringify(evidence.assets)) {
    throw Object.assign(new Error("Asset-Metadaten haben sich während der Zielprüfung geändert"), { statusCode: 409 });
  }
  for (const album of evidence.albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  signal?.throwIfAborted();
  return { albumId, selection: stable.selection, evidence, files, result };
}

export async function collectOrganizationAlbumTargetPreflight(
  ...args: Parameters<typeof collectOrganizationAlbumTargetInspection>
) {
  const { albumId, selection, files, result } = await collectOrganizationAlbumTargetInspection(...args);
  return {
    albumId, selection, checksPassed: result.checksPassed,
    fileCount: files.length, plannedCollisionCount: result.targets.plannedCollisions.length,
    occupiedTargetCount: result.targets.occupiedTargets.length,
    libraryBlockers: result.libraryInspection.files.filter((file) => file.reasons.length > 0)
      .map(({ stepId, assetId, reasons }) => ({ stepId, assetId, reasons }))
  };
}
