import { supportedOrganizationImmichVersion } from "./organization-album-snapshot.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { readOrganizationPostgres, type OrganizationPostgresRunner } from "./organization-postgres-query.js";

type Column = { name: string; type: string; notNull: boolean };
type Constraint = {
  type: string; columns: string[]; target: string | null; targetColumns: string[];
  onDelete: string | null; onUpdate: string | null; validated: boolean; deferrable: boolean;
};
type Trigger = {
  name: string; function: string; enabled: string; before: boolean; row: boolean; update: boolean;
};
type RoleAccess = {
  superuser: boolean; bypassRls: boolean; writePrivileges: boolean; createPrivileges: boolean; roleMemberships: boolean;
};
type Schema = {
  relation: { kind: string; rowSecurity: boolean; forceRowSecurity: boolean };
  columns: Column[];
  readable: boolean;
  role: RoleAccess;
  constraints: Constraint[];
  triggers: Trigger[];
  standaloneUniqueIndexes: number;
  asset: ReadTable;
  library: ReadTable;
};
type ReadTable = {
  relation: { kind: string; rowSecurity: boolean; forceRowSecurity: boolean };
  columns: string[];
  readable: boolean;
};

const expectedColumns: Column[] = [
  { name: "id", type: "uuid", notNull: true },
  { name: "assetId", type: "uuid", notNull: true },
  { name: "createdAt", type: "timestamp with time zone", notNull: true },
  { name: "updatedAt", type: "timestamp with time zone", notNull: true },
  { name: "type", type: "character varying", notNull: true },
  { name: "path", type: "character varying", notNull: true },
  { name: "updateId", type: "uuid", notNull: true },
  { name: "isEdited", type: "boolean", notNull: true },
  { name: "isProgressive", type: "boolean", notNull: true },
  { name: "isTransparent", type: "boolean", notNull: true }
];
const expectedAssetReadColumns = [
  "id", "ownerId", "type", "originalPath", "checksum", "checksumAlgorithm", "libraryId",
  "isExternal", "deletedAt", "isOffline", "status", "livePhotoVideoId", "isEdited", "updatedAt"
];
const expectedLibraryReadColumns = ["id", "ownerId", "importPaths", "exclusionPatterns", "deletedAt"];

function isReadTable(value: unknown): value is ReadTable {
  return !!value && typeof value === "object" &&
    "relation" in value && !!value.relation && typeof value.relation === "object" &&
    "kind" in value.relation && typeof value.relation.kind === "string" &&
    "rowSecurity" in value.relation && typeof value.relation.rowSecurity === "boolean" &&
    "forceRowSecurity" in value.relation && typeof value.relation.forceRowSecurity === "boolean" &&
    "columns" in value && Array.isArray(value.columns) &&
    value.columns.every((column) => typeof column === "string") &&
    "readable" in value && typeof value.readable === "boolean";
}

function isSchema(value: unknown): value is Schema {
  if (!value || typeof value !== "object" || !("relation" in value) || !value.relation ||
      typeof value.relation !== "object" || !("kind" in value.relation) || typeof value.relation.kind !== "string" ||
      !("rowSecurity" in value.relation) || typeof value.relation.rowSecurity !== "boolean" ||
      !("forceRowSecurity" in value.relation) || typeof value.relation.forceRowSecurity !== "boolean" ||
      !("columns" in value) || !Array.isArray(value.columns) ||
      !("readable" in value) || typeof value.readable !== "boolean" ||
      !("role" in value) || !value.role || typeof value.role !== "object" ||
      !("superuser" in value.role) || typeof value.role.superuser !== "boolean" ||
      !("bypassRls" in value.role) || typeof value.role.bypassRls !== "boolean" ||
      !("writePrivileges" in value.role) || typeof value.role.writePrivileges !== "boolean" ||
      !("createPrivileges" in value.role) || typeof value.role.createPrivileges !== "boolean" ||
      !("roleMemberships" in value.role) || typeof value.role.roleMemberships !== "boolean" ||
      !("constraints" in value) || !Array.isArray(value.constraints) ||
      !("triggers" in value) || !Array.isArray(value.triggers) ||
      !("standaloneUniqueIndexes" in value) || typeof value.standaloneUniqueIndexes !== "number" ||
      !Number.isSafeInteger(value.standaloneUniqueIndexes) ||
      value.standaloneUniqueIndexes < 0 ||
      !("asset" in value) || !isReadTable(value.asset) ||
      !("library" in value) || !isReadTable(value.library)) return false;
  const schema = value as Schema;
  return schema.columns.every((column) => column && typeof column.name === "string" &&
      typeof column.type === "string" && typeof column.notNull === "boolean") &&
    schema.constraints.every((constraint) => constraint && typeof constraint.type === "string" &&
      Array.isArray(constraint.columns) && constraint.columns.every((column) => typeof column === "string") &&
      (constraint.target === null || typeof constraint.target === "string") &&
      Array.isArray(constraint.targetColumns) && constraint.targetColumns.every((column) => typeof column === "string") &&
      (constraint.onDelete === null || typeof constraint.onDelete === "string") &&
      (constraint.onUpdate === null || typeof constraint.onUpdate === "string") &&
      typeof constraint.validated === "boolean" && typeof constraint.deferrable === "boolean") &&
    schema.triggers.every((trigger) => trigger && typeof trigger.name === "string" &&
      typeof trigger.function === "string" && typeof trigger.enabled === "string" &&
      typeof trigger.before === "boolean" && typeof trigger.row === "boolean" && typeof trigger.update === "boolean");
}

function constraintKey(constraint: Constraint): string {
  return JSON.stringify([
    constraint.type, constraint.columns, constraint.target, constraint.targetColumns,
    constraint.onDelete, constraint.onUpdate, constraint.validated, constraint.deferrable
  ]);
}

function requireCompatibleSchema(value: unknown): void {
  if (!isSchema(value)) throw new Error("Ungültige PostgreSQL-Schema- oder Rechteantwort wird fail-closed abgelehnt");
  if (value.role.superuser || value.role.bypassRls || value.role.writePrivileges ||
      value.role.createPrivileges || value.role.roleMemberships) {
    throw new Error("PostgreSQL-Laufzeitrolle wird fail-closed abgelehnt: ausschließlich erforderliche SELECT-Rechte zulässig");
  }
  if (!value.relation || value.relation.kind !== "r" ||
      value.relation.rowSecurity || value.relation.forceRowSecurity || !value.readable ||
      value.standaloneUniqueIndexes !== 0 ||
      JSON.stringify([...value.columns].sort((a, b) => a.name.localeCompare(b.name))) !==
        JSON.stringify([...expectedColumns].sort((a, b) => a.name.localeCompare(b.name)))) {
    throw new Error("Immich asset_file-Schema wird fail-closed abgelehnt");
  }
  for (const [table, expectedColumns] of [
    [value.asset, expectedAssetReadColumns],
    [value.library, expectedLibraryReadColumns]
  ] as const) {
    if (table.relation.kind !== "r" || table.relation.rowSecurity || table.relation.forceRowSecurity ||
        !table.readable || JSON.stringify([...table.columns].sort()) !==
        JSON.stringify([...expectedColumns].sort())) {
      throw new Error("Immich asset-/library-Schema oder PostgreSQL-Leserechte werden fail-closed abgelehnt");
    }
  }
  const expectedConstraints: Constraint[] = [
    { type: "p", columns: ["id"], target: null, targetColumns: [], onDelete: null, onUpdate: null, validated: true, deferrable: false },
    { type: "u", columns: ["assetId", "type", "isEdited"], target: null, targetColumns: [], onDelete: null, onUpdate: null, validated: true, deferrable: false },
    { type: "f", columns: ["assetId"], target: "public.asset", targetColumns: ["id"],
      onDelete: "c", onUpdate: "c", validated: true, deferrable: false }
  ];
  if (value.constraints.map(constraintKey).sort().join("\n") !==
      expectedConstraints.map(constraintKey).sort().join("\n") ||
      value.triggers.length !== 1 || JSON.stringify(value.triggers[0]) !== JSON.stringify({
        name: "asset_file_updatedAt", function: "updated_at", enabled: "O", before: true, row: true, update: true
      })) {
    throw new Error("Immich asset_file-Constraints oder Trigger werden fail-closed abgelehnt");
  }
}

const schemaSql = `BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED READ ONLY;
SELECT id FROM public.asset_file LIMIT 0;
SELECT id, "assetId", type, path, "isEdited" FROM public.asset_file LIMIT 0;
SELECT id, "ownerId", type, "originalPath", checksum, "checksumAlgorithm", "libraryId",
  "isExternal", "deletedAt", "isOffline", status, "livePhotoVideoId", "isEdited", "updatedAt"
  FROM public.asset LIMIT 0;
SELECT id, "ownerId", "importPaths", "exclusionPatterns", "deletedAt"
  FROM public.library LIMIT 0;
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'public.asset_file'::pg_catalog.regclass AND relkind = 'r'
      AND NOT relrowsecurity AND NOT relforcerowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'public.asset'::pg_catalog.regclass AND relkind = 'r'
      AND NOT relrowsecurity AND NOT relforcerowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'public.library'::pg_catalog.regclass AND relkind = 'r'
      AND NOT relrowsecurity AND NOT relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'Unsupported Immich relation or row security';
  END IF;
END
$guard$;
SELECT json_build_object(
  'role', (SELECT json_build_object('superuser', r.rolsuper, 'bypassRls', r.rolbypassrls,
    'roleMemberships', EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid),
    'writePrivileges', (
      has_table_privilege(current_user, 'public.asset_file', 'INSERT') OR
      has_table_privilege(current_user, 'public.asset_file', 'UPDATE') OR
      has_table_privilege(current_user, 'public.asset_file', 'DELETE') OR
      has_table_privilege(current_user, 'public.asset_file', 'TRUNCATE') OR
      has_table_privilege(current_user, 'public.asset_file', 'REFERENCES') OR
      has_table_privilege(current_user, 'public.asset_file', 'TRIGGER') OR
      has_table_privilege(current_user, 'public.asset', 'INSERT') OR
      has_table_privilege(current_user, 'public.asset', 'UPDATE') OR
      has_table_privilege(current_user, 'public.asset', 'DELETE') OR
      has_table_privilege(current_user, 'public.asset', 'TRUNCATE') OR
      has_table_privilege(current_user, 'public.asset', 'REFERENCES') OR
      has_table_privilege(current_user, 'public.asset', 'TRIGGER') OR
      has_table_privilege(current_user, 'public.library', 'INSERT') OR
      has_table_privilege(current_user, 'public.library', 'UPDATE') OR
      has_table_privilege(current_user, 'public.library', 'DELETE') OR
      has_table_privilege(current_user, 'public.library', 'TRUNCATE') OR
      has_table_privilege(current_user, 'public.library', 'REFERENCES') OR
      has_table_privilege(current_user, 'public.library', 'TRIGGER') OR
      has_any_column_privilege(current_user, 'public.asset_file', 'INSERT') OR
      has_any_column_privilege(current_user, 'public.asset_file', 'UPDATE') OR
      has_any_column_privilege(current_user, 'public.asset', 'INSERT') OR
      has_any_column_privilege(current_user, 'public.asset', 'UPDATE') OR
      has_any_column_privilege(current_user, 'public.library', 'INSERT') OR
      has_any_column_privilege(current_user, 'public.library', 'UPDATE')
    ),
    'createPrivileges', has_schema_privilege(current_user, 'public', 'CREATE') OR
      has_database_privilege(current_user, current_database(), 'CREATE'))
    FROM pg_catalog.pg_roles r WHERE r.rolname = current_user),
  'relation', (SELECT json_build_object('kind', c.relkind, 'rowSecurity', c.relrowsecurity,
    'forceRowSecurity', c.relforcerowsecurity) FROM pg_catalog.pg_class c
    WHERE c.oid = 'public.asset_file'::pg_catalog.regclass),
  'columns', (SELECT COALESCE(json_agg(json_build_object('name', a.attname,
    'type', pg_catalog.format_type(a.atttypid, a.atttypmod), 'notNull', a.attnotnull)
    ORDER BY a.attnum), '[]'::json)
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.asset_file'::pg_catalog.regclass AND a.attnum > 0 AND NOT a.attisdropped),
  'readable', (SELECT bool_and(has_column_privilege(current_user, 'public.asset_file', column_name, 'SELECT'))
    FROM unnest(ARRAY['id', 'assetId', 'type', 'path', 'isEdited']::text[]) AS requested(column_name)),
  'constraints', (SELECT COALESCE(json_agg(json_build_object(
    'type', con.contype,
    'columns', ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(attnum, ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum ORDER BY k.ord),
    'target', CASE WHEN con.confrelid = 0 THEN NULL ELSE target_ns.nspname || '.' || target_rel.relname END,
    'targetColumns', CASE WHEN con.confrelid = 0 THEN ARRAY[]::text[] ELSE ARRAY(
      SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(attnum, ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum ORDER BY k.ord) END,
    'onDelete', CASE WHEN con.contype = 'f' THEN con.confdeltype::text ELSE NULL END,
    'onUpdate', CASE WHEN con.contype = 'f' THEN con.confupdtype::text ELSE NULL END,
    'validated', con.convalidated, 'deferrable', con.condeferrable)
    ORDER BY con.contype, con.conname), '[]'::json)
    FROM pg_catalog.pg_constraint con
    LEFT JOIN pg_catalog.pg_class target_rel ON target_rel.oid = con.confrelid
    LEFT JOIN pg_catalog.pg_namespace target_ns ON target_ns.oid = target_rel.relnamespace
    WHERE con.conrelid = 'public.asset_file'::pg_catalog.regclass),
  'triggers', (SELECT COALESCE(json_agg(json_build_object('name', t.tgname, 'function', p.proname,
    'enabled', t.tgenabled, 'before', (t.tgtype & 2) <> 0, 'row', (t.tgtype & 1) <> 0,
    'update', (t.tgtype & 16) <> 0) ORDER BY t.tgname), '[]'::json)
    FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = 'public.asset_file'::pg_catalog.regclass AND NOT t.tgisinternal),
  'standaloneUniqueIndexes', (SELECT count(*) FROM pg_catalog.pg_index i
    WHERE i.indrelid = 'public.asset_file'::pg_catalog.regclass AND i.indisunique
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint con WHERE con.conindid = i.indexrelid)),
  'asset', (SELECT json_build_object(
    'relation', json_build_object('kind', c.relkind, 'rowSecurity', c.relrowsecurity,
      'forceRowSecurity', c.relforcerowsecurity),
    'columns', (SELECT COALESCE(json_agg(a.attname ORDER BY requested.column_name), '[]'::json)
      FROM unnest(ARRAY['id', 'ownerId', 'type', 'originalPath', 'checksum', 'checksumAlgorithm',
        'libraryId', 'isExternal', 'deletedAt', 'isOffline', 'status', 'livePhotoVideoId',
        'isEdited', 'updatedAt']::text[]) AS requested(column_name)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attname = requested.column_name
        AND a.attnum > 0 AND NOT a.attisdropped),
    'readable', (SELECT bool_and(has_column_privilege(current_user, 'public.asset', column_name, 'SELECT'))
      FROM unnest(ARRAY['id', 'ownerId', 'type', 'originalPath', 'checksum', 'checksumAlgorithm',
        'libraryId', 'isExternal', 'deletedAt', 'isOffline', 'status', 'livePhotoVideoId',
        'isEdited', 'updatedAt']::text[]) AS requested(column_name)))
    FROM pg_catalog.pg_class c WHERE c.oid = 'public.asset'::pg_catalog.regclass),
  'library', (SELECT json_build_object(
    'relation', json_build_object('kind', c.relkind, 'rowSecurity', c.relrowsecurity,
      'forceRowSecurity', c.relforcerowsecurity),
    'columns', (SELECT COALESCE(json_agg(a.attname ORDER BY requested.column_name), '[]'::json)
      FROM unnest(ARRAY['id', 'ownerId', 'importPaths', 'exclusionPatterns', 'deletedAt']::text[])
        AS requested(column_name)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attname = requested.column_name
        AND a.attnum > 0 AND NOT a.attisdropped),
    'readable', (SELECT bool_and(has_column_privilege(current_user, 'public.library', column_name, 'SELECT'))
      FROM unnest(ARRAY['id', 'ownerId', 'importPaths', 'exclusionPatterns', 'deletedAt']::text[])
        AS requested(column_name)))
    FROM pg_catalog.pg_class c WHERE c.oid = 'public.library'::pg_catalog.regclass)
);
COMMIT;`;

export async function inspectOrganizationPostgresSchema(
  config: OrganizationPostgresConfig, version: string, signal?: AbortSignal,
  run?: OrganizationPostgresRunner
): Promise<{ compatible: true; checked: "asset_file, asset, library" }> {
  if (version !== supportedOrganizationImmichVersion) {
    throw new Error("Immich-Version für den PostgreSQL-Schema-Preflight nicht unterstützt");
  }
  const output = await readOrganizationPostgres(
    config, "immich-gpx-mapper-schema-preflight", schemaSql, signal, run, "Schema-Datenbankprüfung"
  );
  let decoded: unknown;
  try { decoded = JSON.parse(output); }
  catch { throw new Error("Ungültige PostgreSQL-Schemaantwort"); }
  requireCompatibleSchema(decoded);
  return { compatible: true, checked: "asset_file, asset, library" };
}
