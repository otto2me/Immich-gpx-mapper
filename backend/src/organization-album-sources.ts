import type { AppConfig } from "./config.js";
import {
  collectAlbumAssignmentAnalysisWithMetadata, type AlbumTargetSelection
} from "./organization-album-assignments.js";
import { mapOrganizationAssetSources } from "./organization-asset-sources.js";
import type { ConflictDecision } from "./organization-conflicts.js";
import type { OrganizationRoot } from "./organization-folders.js";
import type { OrganizationSourceMapping } from "./organization-source-paths.js";

export async function collectOrganizationAlbumSourceAnalysis(
  config: AppConfig, apiKey: string, version: string, selections: readonly AlbumTargetSelection[],
  roots: readonly OrganizationRoot[], mappings: readonly OrganizationSourceMapping[],
  decisions: readonly ConflictDecision[] = [], signal?: AbortSignal
) {
  const stableRoots = structuredClone(roots);
  const stableMappings = structuredClone(mappings);
  mapOrganizationAssetSources(stableRoots, stableMappings, []);
  const inventory = await collectAlbumAssignmentAnalysisWithMetadata(config, apiKey, version, selections, decisions, signal);
  signal?.throwIfAborted();
  const sourceAnalysis = mapOrganizationAssetSources(stableRoots, stableMappings, inventory.assets);
  return { ...inventory, sourceAnalysis };
}
