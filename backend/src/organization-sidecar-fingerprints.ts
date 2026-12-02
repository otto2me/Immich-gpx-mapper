import type { OrganizationRoot } from "./organization-folders.js";
import { fingerprintOrganizationReferencedFiles, type OrganizationSourceFileIdentity } from "./organization-referenced-fingerprints.js";
import {
  normalizeOrganizationSidecarReferences, type OrganizationSidecarReferences
} from "./organization-sidecar-references.js";
import { resolveOrganizationSourcePaths, type OrganizationSourceMapping } from "./organization-source-paths.js";

export async function fingerprintOrganizationSidecarReferences(
  version: string, roots: readonly OrganizationRoot[], mappings: readonly OrganizationSourceMapping[],
  references: readonly OrganizationSidecarReferences[], maxBytes: number, signal?: AbortSignal, identities?: Set<string>, includeIdentity = false
): Promise<Array<{ assetId: string; sidecarId: string; isEdited: boolean; size: number; sha256: string; identity?: OrganizationSourceFileIdentity }>> {
  if (!Array.isArray(references) || references.length > 1000 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 0 ||
      references.some((entry) => !entry || typeof entry !== "object" || !("original" in entry) || !("edited" in entry))) {
    throw new Error("Ungültige Sidecar-Quellauswahl oder Lesegrenze");
  }
  const { rows } = normalizeOrganizationSidecarReferences(version, structuredClone(references));
  if (rows.length > 1000) throw new Error("Zu viele Sidecar-Dateireferenzen");
  const stableRoots = structuredClone(roots);
  const locations = resolveOrganizationSourcePaths(stableRoots, structuredClone(mappings), rows.map((row) => row.path));
  const files = rows.map((row, index) => ({ key: row.id, location: locations[index] }));
  const fingerprints = await fingerprintOrganizationReferencedFiles(stableRoots, files, maxBytes, signal, identities, includeIdentity);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return fingerprints.map(({ key, size, sha256, identity }) => {
    const row = byId.get(key);
    if (!row) throw new Error("Sidecar-Referenz fehlt");
    return { assetId: row.assetId, sidecarId: key, isEdited: row.isEdited, size, sha256, ...(identity ? { identity } : {}) };
  });
}
