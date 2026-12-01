import type { OrganizationAssetMetadata } from "./organization-asset-metadata.js";
import type { OrganizationRoot } from "./organization-folders.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { collectPostgresSidecarReferences } from "./organization-postgres-sidecars.js";
import { inspectOrganizationAssetSidecars } from "./organization-sidecar-analysis.js";
import { organizationSidecarCandidates } from "./organization-sidecar-candidates.js";
import { groupOrganizationSidecarReferences, normalizeOrganizationSidecarReferences } from "./organization-sidecar-references.js";
import { resolveOrganizationSourcePaths, type OrganizationSourceMapping } from "./organization-source-paths.js";

type SidecarReader = typeof collectPostgresSidecarReferences;

export async function inspectPostgresAssetSidecars(
  config: OrganizationPostgresConfig, version: string, roots: readonly OrganizationRoot[],
  mappings: readonly OrganizationSourceMapping[], assets: readonly Pick<OrganizationAssetMetadata, "id" | "originalPath">[],
  signal?: AbortSignal, read: SidecarReader = collectPostgresSidecarReferences
) {
  if (!Array.isArray(assets) || assets.length > 1000 ||
      assets.some((asset) => !asset || typeof asset.originalPath !== "string")) {
    throw new Error("Ungültige Sidecar-Assetauswahl");
  }
  const stableAssets = structuredClone(assets).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const stableRoots = structuredClone(roots);
  const stableMappings = structuredClone(mappings);
  const stableConfig = structuredClone(config);
  const ids = stableAssets.map((asset) => asset.id);
  groupOrganizationSidecarReferences(version, ids, []);
  resolveOrganizationSourcePaths(stableRoots, stableMappings, []);
  for (const asset of stableAssets) {
    const candidates = organizationSidecarCandidates(version, asset.originalPath, null);
    resolveOrganizationSourcePaths(stableRoots, stableMappings, candidates.map((candidate) => candidate.path));
  }
  signal?.throwIfAborted();
  const first = normalizeOrganizationSidecarReferences(version, await read(stableConfig, version, ids, signal));
  if (first.references.length !== ids.length ||
      first.references.some((reference, index) => reference.assetId !== ids[index])) {
    throw new Error("Unvollständige Sidecar-Datenbankreferenzen");
  }
  const observed = await inspectOrganizationAssetSidecars(version, stableRoots, stableMappings, stableAssets, first.rows, signal);
  const rechecked = normalizeOrganizationSidecarReferences(version, await read(stableConfig, version, ids, signal));
  if (JSON.stringify(first.references) !== JSON.stringify(rechecked.references)) {
    throw Object.assign(new Error("Sidecar-Datenbankreferenzen haben sich während der Prüfung geändert"), { statusCode: 409 });
  }
  signal?.throwIfAborted();
  return observed;
}
