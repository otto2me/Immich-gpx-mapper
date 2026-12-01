import { isOrganizationUuid, supportedOrganizationImmichVersion } from "./organization-album-snapshot.js";
import { isCanonicalOrganizationAbsolutePath } from "./organization-source-paths.js";

export type OrganizationSidecarRow = {
  id: string;
  assetId: string;
  type: "sidecar";
  path: string;
  isEdited: boolean;
};

export type OrganizationSidecarReferences = {
  assetId: string;
  original: { id: string; path: string } | null;
  edited: { id: string; path: string } | null;
};

function validDatabaseUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

export function groupOrganizationSidecarReferences(
  version: string, assetIds: readonly string[], rows: readonly OrganizationSidecarRow[]
): OrganizationSidecarReferences[] {
  if (version !== supportedOrganizationImmichVersion || !Array.isArray(assetIds) || assetIds.length > 1000 ||
      !assetIds.every(isOrganizationUuid) || new Set(assetIds).size !== assetIds.length ||
      !Array.isArray(rows) || rows.length > 2000) {
    throw new Error("Ungültige Sidecar-Bestandsaufnahme");
  }
  const grouped = new Map<string, OrganizationSidecarReferences>(
    [...assetIds].sort().map((assetId) => [assetId, { assetId, original: null, edited: null }])
  );
  const seenIds = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object" || !validDatabaseUuid(row.id) || seenIds.has(row.id) ||
        !grouped.has(row.assetId) || row.type !== "sidecar" || !isCanonicalOrganizationAbsolutePath(row.path) ||
        typeof row.isEdited !== "boolean") {
      throw new Error("Ungültige, doppelte oder unbekannte Sidecar-Referenz");
    }
    seenIds.add(row.id);
    const asset = grouped.get(row.assetId);
    if (!asset) throw new Error("Sidecar-Asset fehlt");
    const key = row.isEdited ? "edited" : "original";
    if (asset[key] !== null) throw new Error("Mehrdeutige Sidecar-Referenzen");
    asset[key] = { id: row.id, path: row.path };
  }
  return [...grouped.values()];
}

export function normalizeOrganizationSidecarReferences(
  version: string, references: readonly OrganizationSidecarReferences[]
): { references: OrganizationSidecarReferences[]; rows: OrganizationSidecarRow[] } {
  if (!Array.isArray(references) || references.length > 1000) throw new Error("Ungültige Sidecar-Referenzen");
  const rows: OrganizationSidecarRow[] = [];
  for (const reference of references) {
    if (!reference || typeof reference !== "object" || !("original" in reference) || !("edited" in reference)) {
      throw new Error("Ungültige Sidecar-Referenzen");
    }
    for (const [file, isEdited] of [[reference.original, false], [reference.edited, true]] as const) {
      if (file === null) continue;
      if (!file || typeof file !== "object" || typeof file.id !== "string" || typeof file.path !== "string") {
        throw new Error("Ungültige Sidecar-Referenzen");
      }
      rows.push({ id: file.id, assetId: reference.assetId, type: "sidecar", path: file.path, isEdited });
    }
  }
  return { references: groupOrganizationSidecarReferences(version, references.map((entry) => entry.assetId), rows), rows };
}
