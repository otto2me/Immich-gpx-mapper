import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { OrganizationOperations } from "/app/backend/dist/organization-operations.js";
import { runOrganizationCopyGroup } from "/app/backend/dist/organization-copy-runner.js";
import { organizationFilesystemIdentityId } from "/app/backend/dist/organization-directory-identity.js";
import { linuxMountId } from "/app/backend/dist/organization-linux-filesystem.js";

// Controlled synthetic namespace only: this driver is not a production executor.
const project = "mapper-e2e-6ad52af7", execute = promisify(execFile);
const digest = value => createHash("sha256").update(value).digest("hex");
for (const path of ["/state", "/fixtures"]) assert.equal((await readFile(`${path}/.mapper-e2e-owner`, "utf8")).trim(), project);
assert.equal(JSON.parse(await readFile("/state/maintenance.json", "utf8")).serverStopped, true);
const fixture = JSON.parse(await readFile("/state/imported-fixture.json", "utf8"));
const backup = JSON.parse(await readFile("/state/backup-reference.json", "utf8"));
assert.equal(fixture.project, project);
assert.equal(backup.project, project);
assert.equal(backup.databaseRestoreVerified, true);
assert.equal(digest(await readFile("/state/database-before.dump")), backup.sha256);
for (const id of [fixture.assetId, fixture.libraryId, fixture.ownerId]) assert.match(id, /^[0-9a-f-]{36}$/);
const common = { ...process.env, PGHOST: "/var/run/postgresql", PGPORT: "5432", PGPASSFILE: "/state/pgpass", PGCONNECT_TIMEOUT: "10" };
delete common.PGPASSWORD;
const environment = { ...common, PGUSER: "mapper_e2e_mover", PGDATABASE: "immich_e2e" };
const restoreEnvironment = { ...common, PGUSER: "mapper_e2e_restore", PGDATABASE: "immich_e2e_restore" };
async function sql(statement, env = environment) {
  return (await execute("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", statement], { env, timeout: 30000 })).stdout.trim();
}
const quote = value => `'${String(value).replaceAll("'", "''")}'`;
const assetId = quote(fixture.assetId);
const row = JSON.parse(await sql(`SELECT json_build_object('id',id,'ownerId',"ownerId",'libraryId',"libraryId",
  'path',"originalPath",'updatedAt',"updatedAt",'external',"isExternal",'offline',"isOffline",'deleted',"deletedAt",
  'sidecar',(SELECT json_build_object('id',id,'path',path,'updatedAt',"updatedAt")
  FROM public.asset_file WHERE "assetId"=${assetId}::uuid AND type='sidecar'))
  FROM public.asset WHERE id=${assetId}::uuid`));
assert.equal(row.path, "/external/source/mapper-e2e-original.png");
assert.equal(row.ownerId, fixture.ownerId);
assert.equal(row.libraryId, fixture.libraryId);
assert.equal(row.external, true);
assert.equal(row.offline, false);
assert.equal(row.deleted, null);
assert.equal(row.sidecar.path, `${row.path}.xmp`);
assert.match(row.sidecar.id, /^[0-9a-f-]{36}$/);
const rights = JSON.parse(await sql(`SELECT json_build_object('superuser',rolsuper,'bypassRls',rolbypassrls,
  'pathUpdate',has_column_privilege(current_user,'public.asset','originalPath','UPDATE'),
  'libraryUpdate',has_column_privilege(current_user,'public.asset','libraryId','UPDATE'),
  'assetInsert',has_table_privilege(current_user,'public.asset','INSERT'),
  'assetDelete',has_table_privilege(current_user,'public.asset','DELETE'),
  'sidecarUpdate',has_column_privilege(current_user,'public.asset_file','path','UPDATE'))
  FROM pg_roles WHERE rolname=current_user`));
assert.deepEqual(rights, { superuser: false, bypassRls: false, pathUpdate: true, libraryUpdate: false,
  assetInsert: false, assetDelete: false, sidecarUpdate: true });
await assert.rejects(sql(`UPDATE public.asset SET "libraryId"="libraryId" WHERE id=${assetId}::uuid`), /permission denied/);

const parents = [await open("/external/source", constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW),
  await open("/external/target", constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)];
const identity = async handle => {
  const info = await handle.stat({ bigint: true });
  return organizationFilesystemIdentityId({ device: info.dev, inode: info.ino });
};
const parentIds = await Promise.all(parents.map(identity));
const mountIds = await Promise.all(parents.map(linuxMountId));
const pathFor = (index, name) => `/proc/self/fd/${parents[index].fd}/${name}`;
const probeSource = pathFor(0, ".mapper-e2e-rename-probe"), probeTarget = pathFor(1, ".mapper-e2e-rename-probe");
await writeFile(probeSource, "synthetic cross-mount rename probe", { flag: "wx", mode: 0o600 });
let renameResult;
try { await rename(probeSource, probeTarget); renameResult = "rename_succeeded"; }
catch (error) {
  if (error.code !== "EXDEV") throw error;
  renameResult = "EXDEV";
}
await unlink(renameResult === "EXDEV" ? probeSource : probeTarget);
const resources = [];
const operations = await OrganizationOperations.open("/state/copy-operation");
try {
  const operation = operations.reserve("move", "synthetic-admin");
  operations.beginBackup(operation.id, backup.archiveId);
  operations.recordBackupReference({ operationId: operation.id, archiveId: backup.archiveId, size: backup.size, sha256: backup.sha256 });
  const files = [];
  for (const [index, path] of [row.path, row.sidecar.path].entries()) {
    const sourceName = path.split("/").at(-1), targetName = sourceName.replace("original", "moved");
    const source = await open(pathFor(0, sourceName), constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await source.stat({ bigint: true });
    assert.ok(info.isFile()); assert.equal(info.nlink, 1n);
    const bytes = await source.readFile(), sourceFileId = await identity(source);
    resources.push({ source, target: null, info, sourceName, targetName, sourceFileId });
    files.push({ id: `synthetic-file-${index}`, operationId: operation.id, assetId: fixture.assetId,
      albumIds: ["synthetic-driver-test-context"], fileKind: index ? "sidecar" : "original", direction: "forward",
      sourcePath: path, targetPath: `/external/target/${targetName}`, sourceLibraryId: fixture.libraryId,
      targetLibraryId: fixture.libraryId, size: bytes.length, sha256: digest(bytes) });
  }
  const changes = files.map((file, index) => ({ field: index
    ? { entity: "asset_file", id: row.sidecar.id, column: "path" } : { entity: "asset", id: fixture.assetId, column: "originalPath" },
  before: file.sourcePath, after: file.targetPath })).concat([{
    field: { entity: "asset", id: fixture.assetId, column: "libraryId" }, before: fixture.libraryId, after: fixture.libraryId
  }]);
  function commitSql(fault = false) {
    return `BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='10s';
      DO $move$ DECLARE affected integer; BEGIN
        UPDATE public.asset SET "originalPath"=${quote(files[0].targetPath)}
          WHERE id=${assetId}::uuid AND "originalPath"=${quote(row.path)}
          AND "ownerId"=${quote(fixture.ownerId)}::uuid AND "libraryId"=${quote(fixture.libraryId)}::uuid
          AND "updatedAt"=${quote(row.updatedAt)}::timestamptz AND "isExternal" AND NOT "isOffline" AND "deletedAt" IS NULL;
        GET DIAGNOSTICS affected=ROW_COUNT;
        IF affected<>1 THEN RAISE EXCEPTION 'SYNTHETIC_ASSET_CAS_FAILED'; END IF;
        ${fault ? "RAISE EXCEPTION 'SYNTHETIC_ATOMICITY_FAULT';" : ""}
        UPDATE public.asset_file SET path=${quote(files[1].targetPath)}
          WHERE id=${quote(row.sidecar.id)}::uuid AND "assetId"=${assetId}::uuid AND type='sidecar'
          AND path=${quote(row.sidecar.path)} AND "updatedAt"=${quote(row.sidecar.updatedAt)}::timestamptz;
        GET DIAGNOSTICS affected=ROW_COUNT;
        IF affected<>1 THEN RAISE EXCEPTION 'SYNTHETIC_SIDECAR_CAS_FAILED'; END IF;
      END $move$; COMMIT;`;
  }
  await assert.rejects(sql(commitSql(true)), /SYNTHETIC_ATOMICITY_FAULT/);
  assert.equal(await sql(`SELECT "originalPath" FROM public.asset WHERE id=${assetId}::uuid`), row.path);
  const input = { id: "synthetic-copy-group", operationId: operation.id, planRevision: digest(JSON.stringify({ row, files })),
    files, identities: files.map((file, index) => ({ stepId: file.id, sourceFileId: resources[index].sourceFileId,
      sourceParentId: parentIds[0], targetParentId: parentIds[1] })),
    database: { id: "synthetic-copy-transaction", operationId: operation.id, direction: "forward", changes } };
  const resource = file => resources[files.findIndex(candidate => candidate.id === file.id)];
  async function observe(index, name) {
    let handle;
    try { handle = await open(pathFor(index, name), constants.O_RDONLY | constants.O_NOFOLLOW); }
    catch (error) { if (error.code === "ENOENT") return { observation: { kind: "missing" }, id: null }; throw error; }
    try {
      const info = await handle.stat({ bigint: true });
      assert.ok(info.isFile()); assert.equal(info.nlink, 1n);
      return { observation: { kind: "file", size: Number(info.size), sha256: digest(await handle.readFile()) }, id: await identity(handle) };
    } finally { await handle.close(); }
  }
  const driver = {
    verifyPrerequisites: async () => {
      assert.equal(JSON.parse(await readFile("/state/maintenance.json", "utf8")).serverStopped, true);
      assert.equal(digest(await readFile("/state/database-before.dump")), backup.sha256);
      assert.deepEqual(await Promise.all(parents.map(identity)), parentIds);
    },
    createTargetExclusive: async file => {
      const value = resource(file);
      value.target = await open(pathFor(1, value.targetName), constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
      return { targetFileId: await identity(value.target) };
    },
    copyAndSyncTarget: async file => {
      const value = resource(file), buffer = Buffer.alloc(65536);
      let position = 0;
      while (true) {
        const { bytesRead } = await value.source.read(buffer, 0, buffer.length, position);
        if (!bytesRead) break;
        let written = 0;
        while (written < bytesRead) {
          const result = await value.target.write(buffer, written, bytesRead - written, position + written);
          assert.ok(result.bytesWritten > 0);
          written += result.bytesWritten;
        }
        position += bytesRead;
      }
      assert.equal(position, file.size);
      await value.target.chown(Number(value.info.uid), Number(value.info.gid));
      await value.target.chmod(Number(value.info.mode & 0o777n));
      await value.target.utimes(Number(value.info.atimeMs) / 1000, Number(value.info.mtimeMs) / 1000);
      await value.target.sync(); await parents[1].sync();
      const copied = await value.target.stat({ bigint: true });
      assert.equal(copied.uid, value.info.uid); assert.equal(copied.gid, value.info.gid);
      assert.equal(copied.mode & 0o777n, value.info.mode & 0o777n);
      assert.ok(Math.abs(Number(copied.mtimeNs - value.info.mtimeNs)) < 1000000);
      return { targetSynced: true, directorySynced: true };
    },
    observeFile: async file => {
      const value = resource(file), source = await observe(0, value.sourceName), target = await observe(1, value.targetName);
      return { fileId: file.id, source: source.observation, target: target.observation,
        sourceFileId: source.id, targetFileId: target.id, sourceParentId: parentIds[0], targetParentId: parentIds[1] };
    },
    observeDatabase: async intent => {
      const current = JSON.parse(await sql(`SELECT json_build_object('originalPath',"originalPath",'libraryId',"libraryId",
        'sidecar',(SELECT path FROM public.asset_file WHERE id=${quote(row.sidecar.id)}::uuid AND "assetId"=${assetId}::uuid))
        FROM public.asset WHERE id=${assetId}::uuid`));
      return intent.database.changes.map(change => ({ field: change.field, result: { kind: "value",
        value: change.field.entity === "asset_file" ? current.sidecar : current[change.field.column] } }));
    },
    commitDatabase: async () => { await sql(commitSql()); },
    removeSource: async (file, evidence) => {
      const value = resource(file);
      const actual = await driver.observeFile(file);
      assert.deepEqual(actual, evidence);
      assert.equal(await identity(value.source), evidence.sourceFileId);
      await unlink(pathFor(0, value.sourceName)); await parents[0].sync();
      return { directorySynced: true };
    }
  };
  const completed = await runOrganizationCopyGroup(operations, input, driver);
  assert.equal(completed.phase, "files_complete");
  assert.throws(() => operations.finish(operation.id, "completed"), /Abschlussprüfung/);
  assert.equal(await sql(`SELECT "originalPath" FROM public.asset WHERE id=${assetId}::uuid`), files[0].targetPath);
  const restoredBefore = await sql(`SELECT "originalPath" FROM public.asset WHERE id=${assetId}::uuid`, restoreEnvironment);
  assert.equal(restoredBefore, row.path);
  operations.requireRecovery(operation.id);
  // Explicit test-only compensation against the separately restored DB, not automatic journal recovery.
  for (const [index, file] of files.entries()) {
    const value = resources[index];
    await assert.rejects(lstat(pathFor(0, value.sourceName)), { code: "ENOENT" });
    await copyFile(pathFor(1, value.targetName), pathFor(0, value.sourceName), constants.COPYFILE_EXCL);
    const restored = await open(pathFor(0, value.sourceName), "r+");
    try {
      await restored.chown(Number(value.info.uid), Number(value.info.gid));
      await restored.chmod(Number(value.info.mode & 0o777n));
      await restored.utimes(Number(value.info.atimeMs) / 1000, Number(value.info.mtimeMs) / 1000);
      await restored.sync();
    } finally { await restored.close(); }
    await parents[0].sync();
    assert.equal(digest(await readFile(pathFor(0, value.sourceName))), file.sha256);
  }
  for (const value of resources) { await unlink(pathFor(1, value.targetName)); await parents[1].sync(); }
  const result = { project, files: files.length, renameResult, distinctMounts: mountIds[0] !== mountIds[1],
    sameObservedDevice: (await parents[0].stat()).dev === (await parents[1].stat()).dev,
    realColumnLimitedCommit: true, injectedTransactionRollback: true, basicMetadataVerified: true,
    sourceFilesRestored: true, pairedRestoreDatabase: "immich_e2e_restore", originalTestDatabaseAtAfterState: true,
    operationRemainsRecoveryRequired: operations.unresolvedStatus().operation.state === "recovery_required",
    automaticRecoveryAllowed: false };
  await writeFile("/state/files-restored.json", JSON.stringify(result), { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify(result));
} finally {
  operations.close();
  for (const value of resources) { await value.source.close(); if (value.target) await value.target.close(); }
  for (const parent of parents) await parent.close();
}
