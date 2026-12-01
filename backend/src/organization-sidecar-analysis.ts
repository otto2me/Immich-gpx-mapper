import { isOrganizationUuid } from "./organization-album-snapshot.js";
import type { OrganizationAssetMetadata } from "./organization-asset-metadata.js";
import type { OrganizationRoot } from "./organization-folders.js";
import { inspectOrganizationSidecarCandidates, organizationSidecarCandidates } from "./organization-sidecar-candidates.js";
import { groupOrganizationSidecarReferences, type OrganizationSidecarRow } from "./organization-sidecar-references.js";
import { resolveOrganizationSourcePaths, type OrganizationSourceMapping } from "./organization-source-paths.js";

export async function inspectOrganizationAssetSidecars(
  version: string, roots: readonly OrganizationRoot[], mappings: readonly OrganizationSourceMapping[],
  assets: readonly Pick<OrganizationAssetMetadata, "id" | "originalPath">[], rows: readonly OrganizationSidecarRow[],
  signal?: AbortSignal
) {
  if (!Array.isArray(assets) || assets.length > 1000 ||
      assets.some((asset) => !asset || !isOrganizationUuid(asset.id) || typeof asset.originalPath !== "string")) {
    throw new Error("Ungültige Sidecar-Assetauswahl");
  }
  const stableAssets = structuredClone(assets).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const stableRoots = structuredClone(roots);
  const stableMappings = structuredClone(mappings);
  const references = groupOrganizationSidecarReferences(version, stableAssets.map((asset) => asset.id), rows);
  signal?.throwIfAborted();
  resolveOrganizationSourcePaths(stableRoots, stableMappings, []);
  for (let index = 0; index < stableAssets.length; index++) {
    const asset = stableAssets[index];
    const reference = references[index];
    if (!reference || reference.assetId !== asset.id) throw new Error("Sidecar-Referenz fehlt");
    const candidates = organizationSidecarCandidates(version, asset.originalPath, reference.original?.path ?? null);
    resolveOrganizationSourcePaths(stableRoots, stableMappings, candidates.map((candidate) => candidate.path));
  }
  const observations: Array<{
    assetId: string;
    references: typeof references[number];
    candidates: Awaited<ReturnType<typeof inspectOrganizationSidecarCandidates>>;
  }> = [];
  const candidatesByPath = new Map<string, { state: "occupied" | "missing"; assets: Set<string> }>();
  for (let index = 0; index < stableAssets.length; index++) {
    signal?.throwIfAborted();
    const asset = stableAssets[index];
    const reference = references[index];
    if (!reference || reference.assetId !== asset.id) throw new Error("Sidecar-Referenz fehlt");
    const candidates = await inspectOrganizationSidecarCandidates(
      version, stableRoots, stableMappings, asset.originalPath, reference.original?.path ?? null, signal
    );
    observations.push({ assetId: asset.id, references: reference, candidates });
    for (const candidate of candidates) {
      let entry = candidatesByPath.get(candidate.path);
      if (!entry) {
        entry = { state: candidate.state, assets: new Set() };
        candidatesByPath.set(candidate.path, entry);
      }
      if (entry.state !== candidate.state) throw new Error("Sidecar-Kandidat hat sich während der Prüfung geändert");
      entry.assets.add(asset.id);
    }
  }
  signal?.throwIfAborted();
  const sharedCandidates = [...candidatesByPath]
    .filter(([, entry]) => entry.assets.size > 1)
    .sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0)
    .map(([path, entry]) => ({ path, state: entry.state, assetIds: [...entry.assets].sort() }));
  return { observations, sharedCandidates };
}
