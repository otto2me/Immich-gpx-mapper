import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { openImmichBackupDirectory } from "../dist/organization-backup-directory.js";
import { storeEncryptedImmichBackup } from "../dist/organization-backup-storage.js";
import { OrganizationOperations } from "../dist/organization-operations.js";

const linux = { skip: process.platform !== "linux" };

test("backup directory explicitly requires Linux", { skip: process.platform === "linux" }, async () => {
  await assert.rejects(openImmichBackupDirectory("/synthetic"), /Linux/);
});

test("creates and reopens a private dedicated subdirectory for synthetic encrypted backups", linux, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-directory-"));
  const operations = await OrganizationOperations.open(join(root, "journal"));
  try {
    const directory = await openImmichBackupDirectory(root);
    try {
      assert.equal((await stat(join(root, "immich-postgres"))).mode & 0o777, 0o700);
      const op = operations.reserve("move", "admin");
      const reference = await storeEncryptedImmichBackup(operations, op.id, directory,
        Readable.from(["synthetic"]), async () => {}, "synthetic-passphrase-only");
      assert.ok((await readdir(join(root, "immich-postgres"))).includes(`${reference.archiveId}.immich-db`));
    } finally { await directory.close(); }
    const again = await openImmichBackupDirectory(root);
    await again.close();
  } finally { operations.close(); await rm(root, { recursive: true, force: true }); }
});

test("rejects unsafe root paths, symlinks, non-directories and broad permissions", linux, async () => {
  const base = await mkdtemp(join(tmpdir(), "mapper-backup-directory-unsafe-"));
  const root = join(base, "root");
  const outside = join(base, "outside");
  try {
    await mkdir(root);
    await mkdir(outside);
    await writeFile(join(outside, "sentinel"), "unchanged");
    for (const path of ["", "/", "relative", `${root}/`, `${root}/../outside`, `${root}\0bad`, join(base, "missing")]) {
      await assert.rejects(openImmichBackupDirectory(path));
    }
    await symlink(outside, join(base, "link"));
    await assert.rejects(openImmichBackupDirectory(join(base, "link")));
    const child = join(root, "immich-postgres");
    await symlink(outside, child);
    await assert.rejects(openImmichBackupDirectory(root));
    await rm(child);
    await writeFile(child, "existing");
    await assert.rejects(openImmichBackupDirectory(root));
    assert.equal(await readFile(child, "utf8"), "existing");
    await rm(child);
    await mkdir(child, { mode: 0o700 });
    await chmod(child, 0o755);
    await assert.rejects(openImmichBackupDirectory(root), /unsichere/);
    assert.equal(await readFile(join(outside, "sentinel"), "utf8"), "unchanged");
    await chmod(child, 0o700);
    const directory = await openImmichBackupDirectory(root);
    await directory.close();
  } finally { await rm(base, { recursive: true, force: true }); }
});
