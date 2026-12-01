import { execFile } from "node:child_process";
import { organizationPostgresEnvironment, type OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import {
  groupOrganizationSidecarReferences, type OrganizationSidecarReferences, type OrganizationSidecarRow
} from "./organization-sidecar-references.js";

type SidecarRunner = (args: string[], sql: string, env: NodeJS.ProcessEnv, signal?: AbortSignal) => Promise<string>;

const runPsql: SidecarRunner = (args, sql, env, signal) => new Promise((resolve, reject) => {
  const child = execFile("psql", args, {
    env, signal, timeout: 15000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: "utf8"
  }, (error, stdout) => {
    if (error) reject(error);
    else resolve(stdout);
  });
  if (!child.stdin) {
    child.kill();
    reject(new Error("psql-Standardeingabe ist nicht verfügbar"));
    return;
  }
  child.stdin.once("error", reject);
  child.stdin.end(sql);
});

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
  run: SidecarRunner = runPsql
): Promise<OrganizationSidecarReferences[]> {
  const expected = groupOrganizationSidecarReferences(version, assetIds, []);
  const env = organizationPostgresEnvironment(config, "immich-gpx-mapper-sidecar-read");
  env.PGOPTIONS = "-c default_transaction_read_only=on -c statement_timeout=5000";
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
  let output: string;
  try {
    output = await run(["-X", "-q", "-A", "-t", "--no-password", "--set", "ON_ERROR_STOP=1", "-f", "-"], sql, env, signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error("psql ist nicht verfügbar");
    }
    throw new Error("Lesende Sidecar-Datenbankabfrage fehlgeschlagen oder Zeitlimit überschritten");
  }
  signal?.throwIfAborted();
  let decoded: unknown;
  try { decoded = JSON.parse(output); }
  catch { throw new Error("Ungültige Sidecar-Datenbankantwort"); }
  return groupOrganizationSidecarReferences(version, expected.map(({ assetId }) => assetId), parseRows(decoded));
}
