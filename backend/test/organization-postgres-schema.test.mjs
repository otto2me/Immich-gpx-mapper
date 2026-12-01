import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectOrganizationPostgresSchema } from "../dist/organization-postgres-schema.js";

const config = { connection: { kind: "socket", directory: "/synthetic/socket" },
  port: 5432, database: "fixture", user: "fixture_reader", passwordFile: "/synthetic/pgpass" };
const columns = [
  ["id", "uuid"], ["assetId", "uuid"], ["createdAt", "timestamp with time zone"],
  ["updatedAt", "timestamp with time zone"], ["type", "character varying"], ["path", "character varying"],
  ["updateId", "uuid"], ["isEdited", "boolean"], ["isProgressive", "boolean"], ["isTransparent", "boolean"]
].map(([name, type]) => ({ name, type, notNull: true }));
const constraints = [
  { type: "p", columns: ["id"], target: null, targetColumns: [], onDelete: null, onUpdate: null, validated: true, deferrable: false },
  { type: "u", columns: ["assetId", "type", "isEdited"], target: null, targetColumns: [], onDelete: null, onUpdate: null, validated: true, deferrable: false },
  { type: "f", columns: ["assetId"], target: "public.asset", targetColumns: ["id"],
    onDelete: "c", onUpdate: "c", validated: true, deferrable: false }
];
const compatible = {
  relation: { kind: "r", rowSecurity: false, forceRowSecurity: false },
  columns, readable: true,
  role: {
    superuser: false, bypassRls: false, writePrivileges: false,
    createPrivileges: false, roleMemberships: false
  },
  constraints,
  triggers: [{ name: "asset_file_updatedAt", function: "updated_at", enabled: "O", before: true, row: true, update: true }],
  standaloneUniqueIndexes: 0,
  asset: {
    relation: { kind: "r", rowSecurity: false, forceRowSecurity: false },
    columns: ["id", "ownerId", "type", "originalPath", "checksum", "checksumAlgorithm", "libraryId",
      "isExternal", "deletedAt", "isOffline", "status", "livePhotoVideoId", "isEdited", "updatedAt"],
    readable: true
  },
  library: {
    relation: { kind: "r", rowSecurity: false, forceRowSecurity: false },
    columns: ["id", "ownerId", "importPaths", "exclusionPatterns", "deletedAt"],
    readable: true
  }
};

test("validates schema and SELECT-only PostgreSQL privileges for Immich evidence", async () => {
  let calls = 0;
  const run = async (args, sql, env) => {
    calls++;
    assert.deepEqual(args, ["-X", "-q", "-A", "-t", "--no-password", "--set", "ON_ERROR_STOP=1", "-f", "-"]);
    assert.match(sql, /BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED READ ONLY/);
    assert.match(sql, /SELECT id FROM public\.asset_file LIMIT 0/);
    assert.match(sql, /SELECT id, "ownerId".*FROM public\.asset LIMIT 0/s);
    assert.match(sql, /SELECT id, "ownerId".*FROM public\.library LIMIT 0/s);
    assert.match(sql, /pg_constraint/);
    assert.match(sql, /pg_trigger/);
    assert.match(sql, /has_column_privilege/);
    assert.match(sql, /has_any_column_privilege/);
    assert.match(sql, /rolsuper/);
    assert.match(sql, /writePrivileges/);
    assert.match(sql, /pg_auth_members/);
    assert.match(sql, /"importPaths"/);
    assert.match(sql, /standaloneUniqueIndexes/);
    assert.equal(env.PGAPPNAME, "immich-gpx-mapper-schema-preflight");
    assert.equal(env.PGOPTIONS, "-c default_transaction_read_only=on -c statement_timeout=5000");
    return JSON.stringify(compatible);
  };
  assert.deepEqual(await inspectOrganizationPostgresSchema(config, "3.3.5", undefined, run),
    { compatible: true, checked: "asset_file, asset, library" });
  assert.equal(calls, 1);
});

test("fails closed for schema drift, RLS, triggers, constraints and unsupported versions", async () => {
  for (const change of [
    (schema) => { schema.relation.rowSecurity = true; },
    (schema) => { schema.readable = false; },
    (schema) => { schema.relation.rowSecurity = "disabled"; },
    (schema) => { schema.relation.forceRowSecurity = true; },
    (schema) => { schema.relation.kind = "v"; },
    (schema) => { schema.role.superuser = true; },
    (schema) => { schema.role.bypassRls = true; },
    (schema) => { schema.role.writePrivileges = true; },
    (schema) => { schema.role.createPrivileges = true; },
    (schema) => { schema.role.roleMemberships = true; },
    (schema) => { schema.columns.push({ name: "unknown", type: "text", notNull: false }); },
    (schema) => { schema.columns.find((column) => column.name === "path").type = "bytea"; },
    (schema) => { schema.constraints.pop(); },
    (schema) => { schema.constraints[2].onDelete = "n"; },
    (schema) => { schema.triggers[0].enabled = "D"; },
    (schema) => { schema.triggers.push({ ...schema.triggers[0], name: "unexpected" }); },
    (schema) => { schema.standaloneUniqueIndexes = 1; },
    (schema) => { schema.asset.relation.rowSecurity = true; },
    (schema) => { schema.asset.columns.pop(); },
    (schema) => { schema.asset.readable = false; },
    (schema) => { schema.library.relation.kind = "v"; },
    (schema) => { schema.library.columns.pop(); },
    (schema) => { schema.library.readable = false; }
  ]) {
    const schema = structuredClone(compatible);
    change(schema);
    await assert.rejects(inspectOrganizationPostgresSchema(config, "3.3.5", undefined,
      async () => JSON.stringify(schema)), /fail-closed abgelehnt/);
  }
  let calls = 0;
  await assert.rejects(inspectOrganizationPostgresSchema(config, "3.4.0", undefined,
    async () => { calls++; return "{}"; }), /nicht unterstützt/);
  assert.equal(calls, 0);
});

test("rejects malformed database output and redacts query failures", async () => {
  await assert.rejects(inspectOrganizationPostgresSchema(config, "3.3.5", undefined,
    async () => "not-json"), /Ungültige PostgreSQL-Schemaantwort/);
  await assert.rejects(inspectOrganizationPostgresSchema(config, "3.3.5", undefined,
    async () => { throw new Error("synthetic secret output"); }),
  (error) => /Schema-Datenbankprüfung/.test(error.message) && !String(error).includes("secret"));
});
