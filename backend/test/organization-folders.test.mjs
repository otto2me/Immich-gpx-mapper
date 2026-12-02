import assert from "node:assert/strict";
import { chmod, mkdtemp, mkdir, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fingerprintOrganizationFolderFile, getOrganizationFolderCapacity, listOrganizationFolders, observeOrganizationFolderTargets, parseOrganizationRoots } from "../dist/organization-folders.js";

test("folder root configuration is explicit and rejects unsafe or ambiguous values", () => {
  assert.deepEqual(parseOrganizationRoots(undefined), []);
  const root = { id: "photos", label: "Fotos", path: "/photos" };
  assert.deepEqual(parseOrganizationRoots(JSON.stringify([root])), [root]);
  for (const capacityPoolId of ["nas-hdd_1", "a", "Z".repeat(64)]) {
    assert.deepEqual(parseOrganizationRoots(JSON.stringify([{ ...root, capacityPoolId }])), [{ ...root, capacityPoolId }]);
  }
  for (const capacityPoolId of [null, 1, {}, [], "", "with space", "nas/hdd", "x".repeat(65)]) {
    assert.throws(() => parseOrganizationRoots(JSON.stringify([{ ...root, capacityPoolId }])), /Ordnerfreigabe/);
  }
  for (const value of [
    "bad", "{}", JSON.stringify([root, root]), JSON.stringify([{ ...root, id: "../bad" }]),
    JSON.stringify([{ ...root, path: "/" }]), JSON.stringify([{ ...root, path: "/photos/" }]),
    JSON.stringify([{ ...root, path: "/photos/../etc" }]), JSON.stringify([{ ...root, path: "relative" }]),
    JSON.stringify([{ ...root, label: "" }])
  ]) assert.throws(() => parseOrganizationRoots(value), /ORGANIZATION_ROOTS|Ordnerfreigabe/);
});

test("invalid inputs, unknown roots and unsupported platforms fail closed", async () => {
  const roots = [{ id: "test", label: "Test", path: "/test" }];
  for (const segments of [null, "../etc", [".."], ["."], [""], ["/etc"], ["a/b"], ["a\0b"], Array(65).fill("a")]) {
    await assert.rejects(listOrganizationFolders(roots, "test", segments), { statusCode: 400 });
    await assert.rejects(getOrganizationFolderCapacity(roots, "test", segments), { statusCode: 400 });
    await assert.rejects(observeOrganizationFolderTargets(roots, "test", segments, ["file"]), { statusCode: 400 });
    await assert.rejects(fingerprintOrganizationFolderFile(roots, "test", segments, "file"), { statusCode: 400 });
  }
  await assert.rejects(listOrganizationFolders(roots, "other", []), { statusCode: 404 });
  await assert.rejects(getOrganizationFolderCapacity(roots, "other", []), { statusCode: 404 });
  await assert.rejects(observeOrganizationFolderTargets(roots, "other", [], ["file"]), { statusCode: 404 });
  await assert.rejects(fingerprintOrganizationFolderFile(roots, "other", [], "file"), { statusCode: 404 });
  for (const name of ["", ".", "..", "a/b", "a\0b"]) {
    await assert.rejects(fingerprintOrganizationFolderFile(roots, "test", [], name), { statusCode: 400 });
  }
  if (process.platform !== "linux") {
    await assert.rejects(listOrganizationFolders(roots, "test", []), { statusCode: 503 });
    await assert.rejects(getOrganizationFolderCapacity(roots, "test", []), { statusCode: 503 });
    await assert.rejects(observeOrganizationFolderTargets(roots, "test", [], ["file"]), { statusCode: 503 });
    await assert.rejects(fingerprintOrganizationFolderFile(roots, "test", [], "file"), { statusCode: 503 });
  }
});

test("Linux folder browsing stays under root and refuses symlinks", { skip: process.platform !== "linux" }, async () => {
  const base = await mkdtemp(join(tmpdir(), "mapper-folder-"));
  const root = join(base, "root");
  const outside = join(base, "outside");
  try {
    await mkdir(root);
    await mkdir(outside);
    await mkdir(join(root, "first"));
    await mkdir(join(root, "first", "nested"));
    await mkdir(join(outside, "secret"));
    await writeFile(join(root, "file.txt"), "fixture");
    await symlink(outside, join(root, "link"));
    await symlink("missing", join(root, "first", "broken"));
    await writeFile(join(root, "first", "occupied"), "synthetic");
    await symlink("occupied", join(root, "first", "file-link"));
    const roots = [{ id: "test", label: "Test", path: root }];
    const list = await listOrganizationFolders(roots, "test", []);
    assert.deepEqual(list.entries, [{ name: "first", available: true, reason: null }]);
    assert.deepEqual((await listOrganizationFolders(roots, "test", ["first"])).entries,
      [{ name: "nested", available: true, reason: null }]);
    const capacity = await getOrganizationFolderCapacity(roots, "test", ["first"]);
    assert.equal(capacity.rootId, "test");
    assert.deepEqual(capacity.segments, ["first"]);
    assert.match(capacity.availableBytes, /^(0|[1-9][0-9]*)$/);
    assert.deepEqual(await observeOrganizationFolderTargets(roots, "test", ["first"], ["occupied", "broken", "missing"]), [
      { name: "occupied", state: "occupied" }, { name: "broken", state: "occupied" }, { name: "missing", state: "missing" }
    ]);
    assert.deepEqual(await fingerprintOrganizationFolderFile(roots, "test", ["first"], "occupied"),
      { kind: "file", size: 9, sha256: createHash("sha256").update("synthetic").digest("hex") });
    execFileSync("mkfifo", [join(root, "first", "pipe")]);
    for (const name of ["file-link", "broken", "missing", "nested", "pipe"]) {
      await assert.rejects(fingerprintOrganizationFolderFile(roots, "test", ["first"], name), { statusCode: 503 });
    }
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(fingerprintOrganizationFolderFile(roots, "test", ["first"], "occupied", abort.signal),
      { statusCode: 503 });
    await assert.rejects(observeOrganizationFolderTargets(roots, "test", ["first"], ["../outside"]), { statusCode: 503 });
    await assert.rejects(observeOrganizationFolderTargets(roots, "test", ["link"], ["secret"]), { statusCode: 503 });
    await assert.rejects(getOrganizationFolderCapacity(roots, "test", ["link"]), { statusCode: 503 });
    await assert.rejects(listOrganizationFolders(roots, "test", ["link"]), { statusCode: 503 });
    await assert.rejects(listOrganizationFolders(roots, "test", ["first", ".."]), { statusCode: 400 });
    await assert.rejects(listOrganizationFolders([{ ...roots[0], path: join(root, "link") }], "test", []), { statusCode: 503 });
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("Linux folder browsing rejects nested mount boundaries", { skip: process.platform !== "linux" }, async (t) => {
  const roots = [{ id: "sys", label: "Sys", path: "/sys" }];
  const result = await listOrganizationFolders(roots, "sys", ["fs"]);
  const group = result.entries.find((entry) => entry.name === "cgroup");
  if (!group || group.available) {
    t.skip("fixture requires /sys/fs/cgroup to be a separate mount");
    return;
  }
  assert.equal(group.reason, "mount");
  await assert.rejects(listOrganizationFolders(roots, "sys", ["fs", "cgroup"]), { statusCode: 403 });
  await assert.rejects(getOrganizationFolderCapacity(roots, "sys", ["fs", "cgroup"]), { statusCode: 403 });
  await assert.rejects(observeOrganizationFolderTargets(roots, "sys", ["fs", "cgroup"], ["test"]), { statusCode: 403 });
});

test("Linux folder browsing reports unreadable directories", {
  skip: process.platform !== "linux" || process.getuid?.() === 0
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-folder-permissions-"));
  const blocked = join(root, "blocked");
  try {
    await mkdir(blocked);
    await chmod(blocked, 0);
    const roots = [{ id: "test", label: "Test", path: root }];
    assert.deepEqual((await listOrganizationFolders(roots, "test", [])).entries,
      [{ name: "blocked", available: false, reason: "unreadable" }]);
    await assert.rejects(listOrganizationFolders(roots, "test", ["blocked"]), { statusCode: 503 });
    await assert.rejects(getOrganizationFolderCapacity(roots, "test", ["blocked"]), { statusCode: 503 });
    await assert.rejects(observeOrganizationFolderTargets(roots, "test", ["blocked"], ["test"]), { statusCode: 503 });
    await chmod(blocked, 0o700);
    await writeFile(join(blocked, "file"), "synthetic");
    await chmod(join(blocked, "file"), 0);
    await assert.rejects(fingerprintOrganizationFolderFile(roots, "test", ["blocked"], "file"), { statusCode: 503 });
  } finally {
    await chmod(blocked, 0o700);
    await rm(root, { recursive: true, force: true });
  }
});

test("Linux folder browsing fails explicitly beyond the entry limit", { skip: process.platform !== "linux" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-folder-limit-"));
  try {
    const roots = [{ id: "test", label: "Test", path: root }];
    for (let i = 0; i < 1000; i++) await writeFile(join(root, `file-${i}`), "");
    assert.deepEqual((await listOrganizationFolders(roots, "test", [])).entries, []);
    await writeFile(join(root, "extra"), "");
    await assert.rejects(listOrganizationFolders(roots, "test", []), { statusCode: 422 });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Linux folder browsing does not follow a directory replaced by a symlink", { skip: process.platform !== "linux" }, async () => {
  const base = await mkdtemp(join(tmpdir(), "mapper-folder-race-"));
  const root = join(base, "root");
  const outside = join(base, "outside");
  const entry = join(root, "changing");
  const parked = join(root, "parked");
  try {
    await mkdir(root);
    await mkdir(outside);
    await mkdir(entry);
    await mkdir(join(entry, "safe"));
    await mkdir(join(outside, "secret"));
    await writeFile(join(entry, "photo"), "safe synthetic");
    await writeFile(join(outside, "photo"), "outside synthetic");
    const roots = [{ id: "test", label: "Test", path: root }];
    const swap = async () => {
      for (let i = 0; i < 100; i++) {
        await rename(entry, parked);
        await symlink(outside, entry);
        await unlink(entry);
        await rename(parked, entry);
      }
    };
    const inspect = async () => {
      for (let i = 0; i < 200; i++) {
        try {
          const result = await listOrganizationFolders(roots, "test", ["changing"]);
          assert.deepEqual(result.entries.map((entry) => entry.name), ["safe"]);
        } catch (error) {
          if (error.statusCode !== 503) throw error;
        }
        try {
          const result = await getOrganizationFolderCapacity(roots, "test", ["changing"]);
          assert.match(result.availableBytes, /^(0|[1-9][0-9]*)$/);
        } catch (error) {
          if (error.statusCode !== 503) throw error;
        }
        try {
          const result = await observeOrganizationFolderTargets(roots, "test", ["changing"], ["secret"]);
          assert.deepEqual(result, [{ name: "secret", state: "missing" }]);
        } catch (error) {
          if (error.statusCode !== 503) throw error;
        }
        try {
          const result = await fingerprintOrganizationFolderFile(roots, "test", ["changing"], "photo");
          assert.equal(result.sha256, createHash("sha256").update("safe synthetic").digest("hex"));
        } catch (error) {
          if (error.statusCode !== 503) throw error;
        }
      }
    };
    await Promise.all([swap(), inspect()]);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("Linux source fingerprint does not follow a file replaced by a symlink or FIFO", {
  skip: process.platform !== "linux"
}, async () => {
  const base = await mkdtemp(join(tmpdir(), "mapper-source-race-"));
  const root = join(base, "root");
  const outside = join(base, "outside");
  const source = join(root, "photo");
  const parked = join(root, "parked");
  try {
    await mkdir(root);
    await writeFile(source, "safe synthetic");
    await writeFile(outside, "outside synthetic");
    const roots = [{ id: "test", label: "Test", path: root }];
    const swap = async () => {
      for (let i = 0; i < 80; i++) {
        await rename(source, parked);
        if (i % 2 === 0) await symlink(outside, source);
        else execFileSync("mkfifo", [source]);
        await unlink(source);
        await rename(parked, source);
      }
    };
    const inspect = async () => {
      for (let i = 0; i < 160; i++) {
        try {
          const result = await fingerprintOrganizationFolderFile(roots, "test", [], "photo");
          assert.equal(result.sha256, createHash("sha256").update("safe synthetic").digest("hex"));
        } catch (error) {
          if (error.statusCode !== 503) throw error;
        }
      }
    };
    await Promise.all([swap(), inspect()]);
  } finally { await rm(base, { recursive: true, force: true }); }
});
