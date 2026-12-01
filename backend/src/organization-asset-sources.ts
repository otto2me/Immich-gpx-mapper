import { isOrganizationUuid } from "./organization-album-snapshot.js";
import type { OrganizationAssetMetadata } from "./organization-asset-metadata.js";
import type { OrganizationRoot } from "./organization-folders.js";
import {
  findOrganizationSourcePathCollisions, resolveOrganizationSourcePaths,
  type OrganizationSourceLocation, type OrganizationSourceMapping, type OrganizationSourcePathCollision
} from "./organization-source-paths.js";

export type OrganizationAssetSource = { assetId: string; location: OrganizationSourceLocation };

export function mapOrganizationAssetSources(
  roots: readonly OrganizationRoot[], mappings: readonly OrganizationSourceMapping[],
  assets: readonly Pick<OrganizationAssetMetadata, "id" | "originalPath">[]
): { sources: OrganizationAssetSource[]; collisions: OrganizationSourcePathCollision[] } {
  if (!Array.isArray(assets) || assets.length > 1000) {
    throw new Error("Ungültige oder zu große Asset-Quellauswahl");
  }
  const seen = new Set<string>();
  const stable = assets.map((asset) => {
    if (!asset || typeof asset !== "object" || !isOrganizationUuid(asset.id) ||
        typeof asset.originalPath !== "string" || seen.has(asset.id)) {
      throw new Error("Ungültiges oder doppeltes Asset in der Quellauswahl");
    }
    seen.add(asset.id);
    return { id: asset.id, originalPath: asset.originalPath };
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const locations = resolveOrganizationSourcePaths(roots, mappings, stable.map((asset) => asset.originalPath));
  const sources = stable.map((asset, index) => ({ assetId: asset.id, location: locations[index] }));
  return { sources, collisions: findOrganizationSourcePathCollisions(sources) };
}
