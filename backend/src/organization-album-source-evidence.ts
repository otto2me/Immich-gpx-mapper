import type { AppConfig } from "./config.js";
import { collectOrganizationAlbumSourceAnalysis } from "./organization-album-sources.js";
import type { AlbumTargetSelection } from "./organization-album-assignments.js";
import { verifyOrganizationAlbumSnapshotMarker } from "./organization-album-snapshot.js";
import { collectOrganizationAssetMetadata } from "./organization-asset-metadata.js";
import type { ConflictDecision } from "./organization-conflicts.js";
import type { OrganizationRoot } from "./organization-folders.js";
import { fingerprintOrganizationAssetSources } from "./organization-source-fingerprints.js";
import type { OrganizationSourceMapping } from "./organization-source-paths.js";

export async function collectOrganizationAlbumSourceEvidence(
  config: AppConfig, apiKey: string, version: string, selections: readonly AlbumTargetSelection[],
  roots: readonly OrganizationRoot[], mappings: readonly OrganizationSourceMapping[], maxBytes: number,
  decisions: readonly ConflictDecision[] = [], signal?: AbortSignal, identities?: Set<string>
) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error("Ungültige Lesegrenze");
  const stableRoots = structuredClone(roots);
  const inventory = await collectOrganizationAlbumSourceAnalysis(
    config, apiKey, version, selections, stableRoots, mappings, decisions, signal
  );
  const fingerprints = await fingerprintOrganizationAssetSources(stableRoots, inventory.sourceAnalysis.sources, maxBytes, signal, identities);
  for (const album of inventory.albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  const ids = inventory.assets.map((asset) => asset.id);
  const assets = ids.length ? await collectOrganizationAssetMetadata(config, apiKey, version, ids, signal) : [];
  if (JSON.stringify(assets) !== JSON.stringify(inventory.assets)) {
    throw Object.assign(new Error("Asset-Metadaten haben sich während der Dateiprüfung geändert"), { statusCode: 409 });
  }
  for (const album of inventory.albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  signal?.throwIfAborted();
  return { ...inventory, fingerprints };
}
