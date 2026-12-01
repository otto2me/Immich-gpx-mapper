import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, open, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { observeOrganizationTargetNames } from "../dist/organization-target-observation.js";

test("target-name observation fails closed outside Linux", { skip: process.platform === "linux" }, async () => {
  await assert.rejects(observeOrganizationTargetNames(null, ["file"]), /Linux/);
});

test("observes existing entries without following symlinks or creating files", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-target-observation-"));
  const handle = await open(root, "r");
  try {
    await writeFile(join(root, "photo.jpg"), "synthetic");
    await mkdir(join(root, "folder"));
    await symlink("missing-target", join(root, "broken-link"));
    const names = ["missing", "photo.jpg", "folder", "broken-link"];
    assert.deepEqual(await observeOrganizationTargetNames(handle, names), [
      { name: "missing", state: "missing" },
      { name: "photo.jpg", state: "occupied" },
      { name: "folder", state: "occupied" },
      { name: "broken-link", state: "occupied" }
    ]);
    assert.equal(await readFile(join(root, "photo.jpg"), "utf8"), "synthetic");
    await writeFile(join(root, "missing"), "later");
    assert.deepEqual(await observeOrganizationTargetNames(handle, ["missing"]), [{ name: "missing", state: "occupied" }]);
    assert.deepEqual(await observeOrganizationTargetNames(handle, []), []);
    for (const names of [null, ["a", "a"], [""], ["/etc"], ["a/b"], [".."], ["."], ["a\0b"], Array(1001).fill("a")]) {
      await assert.rejects(observeOrganizationTargetNames(handle, names), /Dateizielnamen/);
    }
    const file = await open(join(root, "photo.jpg"), "r");
    try { await assert.rejects(observeOrganizationTargetNames(file, []), /Verzeichnis/); }
    finally { await file.close(); }
    await handle.close();
    await assert.rejects(observeOrganizationTargetNames(handle, ["x"]), /closed|EBADF/i);
  } finally { await handle.close(); await rm(root, { recursive: true, force: true }); }
});

test("inaccessible target names are errors, never reported as missing", {
  skip: process.platform !== "linux" || process.getuid?.() === 0
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-target-denied-"));
  const handle = await open(root, "r");
  try {
    await chmod(root, 0);
    await assert.rejects(observeOrganizationTargetNames(handle, ["file"]), /Dateiziel konnte nicht geprüft/);
  } finally {
    await chmod(root, 0o700);
    await handle.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses a directory unlinked during the observation", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-target-unlinked-"));
  const handle = await open(root, "r");
  let calls = 0;
  const disappearing = {
    fd: handle.fd,
    stat: async (...args) => {
      if (++calls === 2) await rm(root, { recursive: true });
      return handle.stat(...args);
    }
  };
  try {
    await assert.rejects(observeOrganizationTargetNames(disappearing, ["file"]), /Zielverzeichnis.*verändert/);
    await assert.rejects(observeOrganizationTargetNames(handle, ["file"]), /zugängliches Verzeichnis/);
  } finally { await handle.close(); await rm(root, { recursive: true, force: true }); }
});
