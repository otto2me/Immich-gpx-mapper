import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

const execute = promisify(execFile), project = "mapper-e2e-6ad52af7";
assert.equal((await readFile("/state/.mapper-e2e-owner", "utf8")).trim(), project);
const fixture = JSON.parse(await readFile("/state/imported-fixture.json", "utf8"));
assert.equal(fixture.project, project);
assert.match(fixture.assetId, /^[0-9a-f-]{36}$/);
const common = { ...process.env, PGHOST: "/var/run/postgresql", PGPORT: "5432",
  PGPASSFILE: "/state/pgpass", PGCONNECT_TIMEOUT: "10" };
delete common.PGPASSWORD;
delete common.PGSERVICE;
delete common.PGSERVICEFILE;
const backupEnvironment = { ...common, PGUSER: "mapper_e2e_backup", PGDATABASE: "immich_e2e" };
const restoreEnvironment = { ...common, PGUSER: "mapper_e2e_restore", PGDATABASE: "immich_e2e_restore" };
const dumpVersion = (await execute("pg_dump", ["--version"])).stdout.trim();
const restoreVersion = (await execute("pg_restore", ["--version"])).stdout.trim();
assert.match(dumpVersion, /\b16\.16\b/);
assert.match(restoreVersion, /\b16\.16\b/);
const archivePath = "/state/database-before.dump";
const archive = await open(archivePath, "wx", 0o600);
await archive.close();
await execute("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "--file", archivePath],
  { env: backupEnvironment, timeout: 120000 });
const handle = await open(archivePath, "r+");
try { await handle.sync(); } finally { await handle.close(); }
const directory = await open("/state", constants.O_RDONLY | constants.O_DIRECTORY);
try { await directory.sync(); } finally { await directory.close(); }
const bytes = await readFile(archivePath);
assert.ok(bytes.length > 1024);
assert.equal(bytes.subarray(0, 5).toString(), "PGDMP");
await execute("pg_restore", ["--list", archivePath], { env: restoreEnvironment, timeout: 30000 });
await execute("pg_restore", ["--exit-on-error", "--no-owner", "--no-acl", "--no-comments",
  "--dbname", "immich_e2e_restore", archivePath], { env: restoreEnvironment, timeout: 120000 });
const verified = await execute("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c",
  `SELECT json_build_object('assets', (SELECT count(*) FROM public.asset),
    'fixtureMatches', EXISTS (SELECT 1 FROM public.asset WHERE id='${fixture.assetId}'::uuid
      AND "originalPath"='/external/source/mapper-e2e-original.png'),
    'sidecars', (SELECT count(*) FROM public.asset_file WHERE "assetId"='${fixture.assetId}'::uuid AND type='sidecar'));`],
{ env: restoreEnvironment, timeout: 30000 });
assert.deepEqual(JSON.parse(verified.stdout), { assets: 1, fixtureMatches: true, sidecars: 1 });
const reference = { project, archiveId: randomUUID(), size: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"), databaseRestoreVerified: true };
await writeFile("/state/backup-reference.json", JSON.stringify(reference), { flag: "wx", mode: 0o600 });
console.log(JSON.stringify({ project, dumpVersion, restoreVersion, archiveBytes: reference.size,
  isolatedDatabaseRestoreVerified: true, restoredAssets: 1, restoredSidecars: 1 }));
