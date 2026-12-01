import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, open, readFile, readdir, rename, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createImmichBackupDecipher } from "../dist/crypto.js";
import { openImmichBackupDirectory } from "../dist/organization-backup-directory.js";
import { verifyRecordedImmichBackup } from "../dist/organization-backup-verification.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { storePostgresBackup } from "../dist/organization-postgres-backup.js";

if (process.env.MAPPER_ISOLATED_PROBE !== "1" || process.platform !== "linux" ||
    (await statfs("/synthetic")).type !== 0x01021994 ||
    (await statfs("/var/run/postgresql")).type !== 0x01021994) {
  throw new Error("Nur für den isolierten Testcontainer mit synthetischen tmpfs-Daten");
}

const root = "/synthetic/probe-data";
const socket = "/var/run/postgresql";
const immichFixture = process.env.MAPPER_SYNTHETIC_IMMICH === "1";
const sourceDatabase = immichFixture ? "immich" : "mapper_fixture";
const restoreDatabase = "mapper_fixture_restore";
const user = immichFixture ? "fixture" : "mapper_fixture";
const backupUser = immichFixture ? "fixture_backup" : user;
const passwordFile = join(root, "pgpass");
const passphrase = "synthetic-passphrase-only";
await mkdir(root, { mode: 0o700 });
await writeFile(passwordFile, `*:5432:*:${user}:fixture-only-password\n*:5432:*:${backupUser}:fixture-only-password\n`, { mode: 0o600, flag: "wx" });
const env = { PATH: process.env.PATH, PGHOST: socket, PGPORT: "5432", PGUSER: user, PGPASSFILE: passwordFile };

function command(name, args, input) {
  const result = spawnSync(name, args, { env, input, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${name}: ${result.stderr}`);
  return result.stdout.trim();
}

function checkImmichFixture(database) {
  assert.equal(command("psql", ["-d", database, "-Atc", "SELECT count(*) FROM kysely_migrations"]), "101");
  assert.equal(command("psql", ["-d", database, "-Atc",
    "SELECT a.\"originalPath\" || '|' || a.\"libraryId\" || '|' || f.path FROM asset a JOIN asset_file f ON f.\"assetId\" = a.id WHERE a.id = '33333333-3333-4333-8333-333333333333' AND f.id = '44444444-4444-4444-8444-444444444444'"]),
  "/synthetic/photo.jpg|55555555-5555-4555-8555-555555555551|/synthetic/photo.jpg.xmp");
}

assert.equal(command("psql", ["-d", sourceDatabase, "-Atc", "SELECT current_database() || ':' || current_user"]),
  `${sourceDatabase}:${user}`);
if (immichFixture) checkImmichFixture(sourceDatabase);
if (immichFixture) {
  assert.equal(command("psql", ["-d", sourceDatabase, "-Atc",
    "SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls FROM pg_roles WHERE rolname = 'fixture_backup'"]), "f");
  assert.equal(command("psql", ["-d", sourceDatabase, "-Atc",
    "SELECT has_database_privilege('fixture_backup', current_database(), 'CONNECT') AND NOT has_database_privilege('fixture_backup', current_database(), 'CREATE,TEMPORARY') AND NOT pg_has_role('fixture_backup', 'pg_read_all_data', 'MEMBER')"]), "t");
  assert.equal(command("psql", ["-d", sourceDatabase, "-Atc",
    "SELECT has_table_privilege('fixture_backup', 'asset', 'SELECT') AND NOT has_table_privilege('fixture_backup', 'asset', 'UPDATE')"]), "t");
  assert.equal(command("psql", ["-d", sourceDatabase, "-Atc",
    "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname NOT LIKE 'pg\\_%' ESCAPE '\\' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','v','m','f') AND has_table_privilege('fixture_backup', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')"]), "0");
  const denied = spawnSync("psql", ["-v", "ON_ERROR_STOP=1", "-U", backupUser, "-d", sourceDatabase, "-c",
    'UPDATE asset SET "originalPath" = \'unchanged\' WHERE false'], { env, encoding: "utf8" });
  if (denied.error) throw denied.error;
  assert.notEqual(denied.status, 0, "Synthetische Backuprolle darf keine Assets ändern");
  command("psql", ["-v", "ON_ERROR_STOP=1", "-d", sourceDatabase, "-c",
    "SELECT lo_from_bytea(987654321, convert_to('synthetic large object', 'UTF8'))"]);
  const deniedDump = spawnSync("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "--no-password",
    "-U", backupUser, "-d", sourceDatabase], { env, encoding: "buffer", maxBuffer: 8 * 1024 * 1024 });
  if (deniedDump.error) throw deniedDump.error;
  assert.notEqual(deniedDump.status, 0, "pg_dump muss ohne Large-Object-Leserecht fehlschlagen");
  assert.match(deniedDump.stderr.toString(), /permission denied for large object 987654321/i);
  await mkdir(join(root, "denied-backups"), { mode: 0o700 });
  const deniedOperations = await OrganizationOperations.open(join(root, "denied-journal"));
  const deniedDirectory = await openImmichBackupDirectory(join(root, "denied-backups"));
  try {
    const deniedOperation = deniedOperations.reserve("move", "synthetic");
    await assert.rejects(storePostgresBackup(deniedOperations, deniedOperation.id, deniedDirectory, {
      connection: { kind: "socket", directory: socket }, port: 5432,
      database: sourceDatabase, user: backupUser, passwordFile
    }, passphrase), /pg_dump fehlgeschlagen/);
    assert.equal(deniedOperations.backupAttempt(deniedOperation.id).state, "failed");
    assert.equal(deniedOperations.unresolved().state, "recovery_required");
    assert.equal(deniedOperations.backupReference(deniedOperation.id), null);
    assert.equal((await readdir(join(root, "denied-backups", "immich-postgres")))
      .filter((name) => name.endsWith(".immich-db")).length, 0);
  } finally {
    await deniedDirectory.close();
    deniedOperations.close();
  }
  command("psql", ["-v", "ON_ERROR_STOP=1", "-d", sourceDatabase, "-c",
    "GRANT SELECT ON LARGE OBJECT 987654321 TO fixture_backup"]);
  await writeFile("/synthetic/photo.jpg", "synthetic photo", { flag: "wx" });
  await writeFile("/synthetic/photo.jpg.xmp", "synthetic sidecar", { flag: "wx" });
}
command("psql", ["-v", "ON_ERROR_STOP=1", "-d", sourceDatabase, "-c",
  "CREATE TABLE synthetic_probe_record (value text NOT NULL); INSERT INTO synthetic_probe_record VALUES ('fixture-only');"]);
if (immichFixture) command("psql", ["-v", "ON_ERROR_STOP=1", "-d", sourceDatabase, "-c",
  "GRANT SELECT ON synthetic_probe_record TO fixture_backup"]);
await mkdir(join(root, "backups"), { mode: 0o700 });
const operations = await OrganizationOperations.open(join(root, "journal"));
const directory = await openImmichBackupDirectory(join(root, "backups"));
try {
  const op = operations.reserve("move", "synthetic");
  const reference = await storePostgresBackup(operations, op.id, directory, {
    connection: { kind: "socket", directory: socket }, port: 5432,
    database: sourceDatabase, user: backupUser, passwordFile
  }, passphrase);
  const path = join(root, "backups", "immich-postgres", `${reference.archiveId}.immich-db`);
  const handle = await open(path, "r");
  try { await verifyRecordedImmichBackup(operations, op.id, handle, passphrase); }
  finally { await handle.close(); }
  const encrypted = await readFile(path);
  const decipher = createImmichBackupDecipher(encrypted.subarray(0, 36), passphrase);
  decipher.setAuthTag(encrypted.subarray(-16));
  const dumpBytes = Buffer.concat([decipher.update(encrypted.subarray(36, -16)), decipher.final()]);
  assert.ok(dumpBytes.subarray(0, 5).equals(Buffer.from("PGDMP")));
  if (immichFixture) {
    await rename("/synthetic/photo.jpg", join(root, "moved-photo.jpg"));
    await rename("/synthetic/photo.jpg.xmp", join(root, "moved-photo.jpg.xmp"));
    command("psql", ["-v", "ON_ERROR_STOP=1", "-d", sourceDatabase, "-c",
      `BEGIN; UPDATE asset SET "originalPath" = '/synthetic/probe-data/moved-photo.jpg' WHERE id = '33333333-3333-4333-8333-333333333333'; UPDATE asset_file SET path = '/synthetic/probe-data/moved-photo.jpg.xmp' WHERE id = '44444444-4444-4444-8444-444444444444'; COMMIT;`]);
    assert.equal(command("psql", ["-d", sourceDatabase, "-Atc",
      "SELECT \"originalPath\" FROM asset WHERE id = '33333333-3333-4333-8333-333333333333'"]),
    "/synthetic/probe-data/moved-photo.jpg");
  }
  command("createdb", [restoreDatabase]);
  command("pg_restore", ["--exit-on-error", "--no-owner", "--no-acl", "-d", restoreDatabase], dumpBytes);
  assert.equal(command("psql", ["-d", restoreDatabase, "-Atc", "SELECT value FROM synthetic_probe_record"]), "fixture-only");
  if (immichFixture) {
    await rename(join(root, "moved-photo.jpg"), "/synthetic/photo.jpg");
    await rename(join(root, "moved-photo.jpg.xmp"), "/synthetic/photo.jpg.xmp");
    checkImmichFixture(restoreDatabase);
    assert.equal(command("psql", ["-d", restoreDatabase, "-Atc",
      "SELECT convert_from(lo_get(987654321), 'UTF8')"]), "synthetic large object");
    assert.equal(await readFile("/synthetic/photo.jpg", "utf8"), "synthetic photo");
    assert.equal(await readFile("/synthetic/photo.jpg.xmp", "utf8"), "synthetic sidecar");
    command("psql", ["-v", "ON_ERROR_STOP=1", "-d", sourceDatabase, "-c",
      `BEGIN; UPDATE asset SET "originalPath" = '/synthetic/photo.jpg' WHERE id = '33333333-3333-4333-8333-333333333333'; UPDATE asset_file SET path = '/synthetic/photo.jpg.xmp' WHERE id = '44444444-4444-4444-8444-444444444444'; COMMIT;`]);
  }
  assert.equal(operations.backupAttempt(op.id).state, "recorded");
  assert.throws(() => operations.finish(op.id, "completed"), /Abschlussprüfung/);
  console.log("Synthetic PostgreSQL dump, encrypted storage and restore verified.");
} finally {
  await directory.close();
  operations.close();
}
