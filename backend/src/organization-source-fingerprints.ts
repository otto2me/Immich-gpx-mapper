import { isOrganizationUuid } from "./organization-album-snapshot.js";
import type { OrganizationAssetSource } from "./organization-asset-sources.js";
import type { OrganizationRoot } from "./organization-folders.js";
import { fingerprintOrganizationReferencedFiles, type OrganizationSourceFileIdentity } from "./organization-referenced-fingerprints.js";

export async function fingerprintOrganizationAssetSources(
  roots: readonly OrganizationRoot[], sources: readonly OrganizationAssetSource[], maxBytes: number,
  signal?: AbortSignal, identities?: Set<string>, includeIdentity = false
): Promise<Array<{ assetId: string; size: number; sha256: string; identity?: OrganizationSourceFileIdentity }>> {
  if (!Array.isArray(sources) ||
      sources.some((source) => !source || !isOrganizationUuid(source.assetId))) {
    throw new Error("Ungültige Quell-Assetauswahl");
  }
  const result = await fingerprintOrganizationReferencedFiles(roots,
    sources.map(({ assetId, location }) => ({ key: assetId, location })), maxBytes, signal, identities, includeIdentity);
  return result.map(({ key, size, sha256, identity }) => ({ assetId: key, size, sha256, ...(identity ? { identity } : {}) }));
}
