import { isOrganizationUuid, supportedOrganizationImmichVersion } from "./organization-album-snapshot.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { readOrganizationPostgres, type OrganizationPostgresRunner } from "./organization-postgres-query.js";

export type OrganizationDatabaseAsset = {
  id: string;
  ownerId: string;
  type: string;
  originalPath: string;
  checksum: string;
  checksumAlgorithm: string;
  libraryId: string | null;
  isExternal: boolean;
  deletedAt: string | null;
  isOffline: boolean;
  status: string;
  livePhotoVideoId: string | null;
  isEdited: boolean;
  updatedAt: string;
};

export type OrganizationDatabaseLibrary = {
  id: string;
  ownerId: string;
  importPaths: string[];
  exclusionPatterns: string[];
  deletedAt: string | null;
};

type Snapshot = { assets: OrganizationDatabaseAsset[]; libraries: OrganizationDatabaseLibrary[] };

function isOptionalUuid(value: unknown): value is string | null {
  return value === null || isOrganizationUuid(value);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function parseAssets(value: unknown, requested: readonly string[]): Snapshot {
  if (!value || typeof value !== "object" || !("assets" in value) || !Array.isArray(value.assets) ||
      value.assets.length !== requested.length || !("libraries" in value) || !Array.isArray(value.libraries) ||
      value.libraries.length > requested.length) {
    throw new Error("Unvollständige PostgreSQL-Asset-/Library-Antwort");
  }
  const assets = value.assets.map((row: unknown): OrganizationDatabaseAsset => {
    if (!row || typeof row !== "object" || !("id" in row) || !isOrganizationUuid(row.id) ||
        !("ownerId" in row) || !isOrganizationUuid(row.ownerId) ||
        !("type" in row) || typeof row.type !== "string" || !row.type ||
        !("originalPath" in row) || typeof row.originalPath !== "string" || !row.originalPath || row.originalPath.includes("\0") ||
        !("checksum" in row) || typeof row.checksum !== "string" || !/^(?:[0-9a-f]{2}){1,64}$/.test(row.checksum) ||
        !("checksumAlgorithm" in row) || typeof row.checksumAlgorithm !== "string" || !row.checksumAlgorithm ||
        !("libraryId" in row) || !isOptionalUuid(row.libraryId) ||
        !("isExternal" in row) || typeof row.isExternal !== "boolean" ||
        !("deletedAt" in row) || !(row.deletedAt === null || isDate(row.deletedAt)) ||
        !("isOffline" in row) || typeof row.isOffline !== "boolean" ||
        !("status" in row) || typeof row.status !== "string" || !row.status ||
        !("livePhotoVideoId" in row) || !isOptionalUuid(row.livePhotoVideoId) ||
        !("isEdited" in row) || typeof row.isEdited !== "boolean" ||
        !("updatedAt" in row) || !isDate(row.updatedAt)) {
      throw new Error("Ungültige PostgreSQL-Assetdaten");
    }
    return {
      id: row.id, ownerId: row.ownerId, type: row.type, originalPath: row.originalPath,
      checksum: row.checksum, checksumAlgorithm: row.checksumAlgorithm, libraryId: row.libraryId,
      isExternal: row.isExternal, deletedAt: row.deletedAt, isOffline: row.isOffline, status: row.status,
      livePhotoVideoId: row.livePhotoVideoId, isEdited: row.isEdited, updatedAt: row.updatedAt
    };
  });
  if (new Set(assets.map((asset) => asset.id)).size !== assets.length ||
      assets.map((asset) => asset.id).sort().join() !== [...requested].sort().join()) {
    throw new Error("PostgreSQL lieferte eine unvollständige oder abweichende Assetauswahl");
  }
  const libraries = parseOrganizationDatabaseLibraries(value.libraries);
  if (assets.some((asset) => asset.libraryId !== null && !libraries.some((library) => library.id === asset.libraryId))) {
    throw new Error("PostgreSQL-Libraryauswahl ist doppelt oder unvollständig");
  }
  return {
    assets: assets.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    libraries
  };
}

export function parseOrganizationDatabaseLibraries(value: unknown): OrganizationDatabaseLibrary[] {
  if (!Array.isArray(value) || value.length > 1000) {
    throw new Error("Ungültige oder zu große PostgreSQL-Libraryauswahl");
  }
  const libraries = value.map((row: unknown): OrganizationDatabaseLibrary => {
    if (!row || typeof row !== "object" || !("id" in row) || !isOrganizationUuid(row.id) ||
        !("ownerId" in row) || !isOrganizationUuid(row.ownerId) ||
        !("importPaths" in row) || !Array.isArray(row.importPaths) ||
        !row.importPaths.every((path) => typeof path === "string" && path.length > 0 && !path.includes("\0")) ||
        !("exclusionPatterns" in row) || !Array.isArray(row.exclusionPatterns) ||
        !row.exclusionPatterns.every((pattern) => typeof pattern === "string" && !pattern.includes("\0")) ||
        !("deletedAt" in row) || !(row.deletedAt === null || isDate(row.deletedAt))) {
      throw new Error("Ungültige PostgreSQL-Librarydaten");
    }
    return {
      id: row.id, ownerId: row.ownerId, importPaths: [...row.importPaths],
      exclusionPatterns: [...row.exclusionPatterns], deletedAt: row.deletedAt
    };
  });
  if (new Set(libraries.map((library) => library.id)).size !== libraries.length) {
    throw new Error("PostgreSQL-Libraryauswahl ist doppelt oder unvollständig");
  }
  return libraries.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export async function collectOrganizationPostgresLibraries(
  config: OrganizationPostgresConfig, version: string, signal?: AbortSignal, run?: OrganizationPostgresRunner
): Promise<OrganizationDatabaseLibrary[]> {
  if (version !== supportedOrganizationImmichVersion) {
    throw new Error("Immich-Version für die PostgreSQL-Libraryprüfung nicht unterstützt");
  }
  const sql = `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT id FROM public.library LIMIT 0;
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'public.library'::pg_catalog.regclass AND relkind = 'r'
      AND NOT relrowsecurity AND NOT relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'Unsupported library relation, or row security';
  END IF;
END
$guard$;
SELECT COALESCE(json_agg(row_to_json(result) ORDER BY result.id), '[]'::json)
FROM (SELECT id, "ownerId", "importPaths", "exclusionPatterns", "deletedAt"
  FROM public.library ORDER BY id LIMIT 1001) result;
COMMIT;`;
  const output = await readOrganizationPostgres(
    config, "immich-gpx-mapper-library-read", sql, signal, run, "Library-Datenbankabfrage"
  );
  let decoded: unknown;
  try { decoded = JSON.parse(output); }
  catch { throw new Error("Ungültige PostgreSQL-Library-Antwort"); }
  return parseOrganizationDatabaseLibraries(decoded);
}

export async function collectOrganizationPostgresAssetSnapshot(
  config: OrganizationPostgresConfig, version: string, assetIds: readonly string[],
  signal?: AbortSignal, run?: OrganizationPostgresRunner
): Promise<Snapshot> {
  if (version !== supportedOrganizationImmichVersion) {
    throw new Error("Immich-Version für die PostgreSQL-Assetprüfung nicht unterstützt");
  }
  if (!Array.isArray(assetIds) || assetIds.length > 1000 ||
      !assetIds.every(isOrganizationUuid) || new Set(assetIds).size !== assetIds.length) {
    throw new Error("Ungültige PostgreSQL-Assetauswahl");
  }
  const ids = [...assetIds].sort();
  signal?.throwIfAborted();
  if (ids.length === 0) return { assets: [], libraries: [] };
  const sqlIds = ids.map((id) => `'${id}'::uuid`).join(",");
  const sql = `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT id FROM public.asset LIMIT 0;
SELECT id FROM public.library LIMIT 0;
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'public.asset'::pg_catalog.regclass AND relkind = 'r'
      AND NOT relrowsecurity AND NOT relforcerowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'public.library'::pg_catalog.regclass AND relkind = 'r'
      AND NOT relrowsecurity AND NOT relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'Unsupported asset or library relation, or row security';
  END IF;
END
$guard$;
SELECT json_build_object(
  'assets', (SELECT COALESCE(json_agg(row_to_json(result) ORDER BY result.id), '[]'::json)
    FROM (SELECT id, "ownerId", type, "originalPath", encode(checksum, 'hex') AS checksum,
      "checksumAlgorithm", "libraryId", "isExternal", "deletedAt", "isOffline", status,
      "livePhotoVideoId", "isEdited", "updatedAt"
      FROM public.asset WHERE id IN (${sqlIds}) ORDER BY id LIMIT 1001) result),
  'libraries', (SELECT COALESCE(json_agg(row_to_json(result) ORDER BY result.id), '[]'::json)
    FROM (SELECT id, "ownerId", "importPaths", "exclusionPatterns", "deletedAt"
      FROM public.library WHERE id IN (
        SELECT DISTINCT "libraryId" FROM public.asset WHERE id IN (${sqlIds}) AND "libraryId" IS NOT NULL
      ) ORDER BY id LIMIT 1001) result)
);
COMMIT;`;
  const output = await readOrganizationPostgres(
    config, "immich-gpx-mapper-asset-read", sql, signal, run, "Asset-Datenbankabfrage"
  );
  let decoded: unknown;
  try { decoded = JSON.parse(output); }
  catch { throw new Error("Ungültige PostgreSQL-Asset-/Library-Antwort"); }
  return parseAssets(decoded, ids);
}
