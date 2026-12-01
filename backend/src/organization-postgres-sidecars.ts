import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { readOrganizationPostgres, type OrganizationPostgresRunner } from "./organization-postgres-query.js";
import {
  groupOrganizationSidecarReferences, type OrganizationSidecarReferences, type OrganizationSidecarRow
} from "./organization-sidecar-references.js";

function parseRows(value: unknown): OrganizationSidecarRow[] {
  if (!Array.isArray(value) || value.length > 2000) throw new Error("Ungültige Sidecar-Datenbankantwort");
  return value.map((row: unknown) => {
    if (!row || typeof row !== "object" || !("id" in row) || typeof row.id !== "string" ||
        !("assetId" in row) || typeof row.assetId !== "string" ||
        !("type" in row) || row.type !== "sidecar" || !("path" in row) || typeof row.path !== "string" ||
        !("isEdited" in row) || typeof row.isEdited !== "boolean") {
      throw new Error("Ungültige Sidecar-Datenbankantwort");
    }
    return { id: row.id, assetId: row.assetId, type: row.type, path: row.path, isEdited: row.isEdited };
  });
}

export async function collectPostgresSidecarReferences(
  config: OrganizationPostgresConfig, version: string, assetIds: readonly string[], signal?: AbortSignal,
  run?: OrganizationPostgresRunner
): Promise<OrganizationSidecarReferences[]> {
  const expected = groupOrganizationSidecarReferences(version, assetIds, []);
  signal?.throwIfAborted();
  if (expected.length === 0) return [];
  const ids = expected.map(({ assetId }) => `'${assetId}'::uuid`).join(",");
  // The zero-row SELECT holds the table lock without requiring table-wide SELECT.
  // READ COMMITTED gives the guard a fresh snapshot after any lock wait.
  const sql = `BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED READ ONLY;
SELECT id FROM public.asset_file LIMIT 0;
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'public.asset_file'::pg_catalog.regclass AND relkind = 'r' AND NOT relrowsecurity
  ) THEN
    RAISE EXCEPTION 'Unsupported asset_file relation or row security';
  END IF;
END
$guard$;
SELECT COALESCE(json_agg(result), '[]'::json)
FROM (SELECT id, "assetId", type, path, "isEdited" FROM public.asset_file
WHERE "assetId" IN (${ids}) AND type = 'sidecar'
ORDER BY "assetId", id LIMIT 2001) AS result;
COMMIT;`;
  const output = await readOrganizationPostgres(
    config, "immich-gpx-mapper-sidecar-read", sql, signal, run, "Sidecar-Datenbankabfrage"
  );
  let decoded: unknown;
  try { decoded = JSON.parse(output); }
  catch { throw new Error("Ungültige Sidecar-Datenbankantwort"); }
  return groupOrganizationSidecarReferences(version, expected.map(({ assetId }) => assetId), parseRows(decoded));
}
