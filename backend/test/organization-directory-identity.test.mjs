import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { compareOrganizationDirectoryIdentities, inspectOrganizationDirectoryIdentity, organizationFilesystemIdentityId, organizationFilesystemDeviceId } from "../dist/organization-directory-identity.js";

test("opaque device IDs group exact device numbers independently of directories and mounts", () => {
  const device = 9007199254740993n;
  assert.match(organizationFilesystemDeviceId(device), /^[0-9a-f]{64}$/);
  assert.equal(organizationFilesystemDeviceId(device), organizationFilesystemDeviceId(device));
  assert.notEqual(organizationFilesystemDeviceId(device), organizationFilesystemDeviceId(device + 1n));
  assert.notEqual(organizationFilesystemDeviceId(device), organizationFilesystemIdentityId({ device, inode: 0n }));
  for (const invalid of [-1n, 1, null, "1"]) assert.throws(() => organizationFilesystemDeviceId(invalid), /Ungültige/);
});

test("opaque filesystem IDs bind device and inode without mount spelling or numeric precision loss", () => {
  const identity = { device: 9007199254740993n, inode: 9007199254740995n, mountId: "10" };
  const id = organizationFilesystemIdentityId(identity);
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(organizationFilesystemIdentityId({ ...identity, mountId: "11" }), id);
  assert.notEqual(organizationFilesystemIdentityId({ ...identity, device: identity.device + 1n }), id);
  assert.notEqual(organizationFilesystemIdentityId({ ...identity, inode: identity.inode + 1n }), id);
  for (const invalid of [null, {}, { ...identity, device: -1n }, { ...identity, inode: -1n }, { device: 1, inode: 2n }]) {
    assert.throws(() => organizationFilesystemIdentityId(invalid), /Ungültige/);
  }
});

test("directory identity comparison distinguishes matching observations from unknown aliasing", () => {
  const identity = { device: 1n, inode: 2n, mountId: "10" };
  assert.equal(compareOrganizationDirectoryIdentities(identity, { ...identity, mountId: "11" }), "matching_identity");
  assert.equal(compareOrganizationDirectoryIdentities(identity, { ...identity, inode: 3n }), "not_proven_same");
  assert.equal(compareOrganizationDirectoryIdentities(identity, { ...identity, device: 3n }), "not_proven_same");
  for (const invalid of [null, {}, { ...identity, device: -1n }, { ...identity, inode: 1 }, { ...identity, mountId: "bad" }]) {
    assert.throws(() => compareOrganizationDirectoryIdentities(identity, invalid), /Ungültige/);
  }
});

test("directory identity fails closed outside Linux", { skip: process.platform === "linux" }, async () => {
  await assert.rejects(inspectOrganizationDirectoryIdentity(null), /Linux/);
});

test("opened directories identify the same object without trusting spelling", { skip: process.platform !== "linux" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-directory-identity-"));
  const handles = [];
  try {
    await mkdir(join(root, "first"));
    await mkdir(join(root, "second"));
    await symlink("first", join(root, "alias"));
    await writeFile(join(root, "file"), "synthetic");
    const first = await open(join(root, "first"), "r");
    const alias = await open(join(root, "alias"), "r");
    const second = await open(join(root, "second"), "r");
    const file = await open(join(root, "file"), "r");
    handles.push(first, alias, second, file);
    const observed = await inspectOrganizationDirectoryIdentity(first);
    assert.equal(compareOrganizationDirectoryIdentities(observed, await inspectOrganizationDirectoryIdentity(alias)), "matching_identity");
    assert.equal(compareOrganizationDirectoryIdentities(observed, await inspectOrganizationDirectoryIdentity(second)), "not_proven_same");
    await assert.rejects(inspectOrganizationDirectoryIdentity(file), /Verzeichnis/);
    await rm(join(root, "first"), { recursive: true });
    await assert.rejects(inspectOrganizationDirectoryIdentity(first), /zugängliches Verzeichnis/);
  } finally {
    for (const handle of handles) await handle.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects a directory removed during the identity observation", { skip: process.platform !== "linux" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-directory-disappeared-"));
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
    await assert.rejects(inspectOrganizationDirectoryIdentity(disappearing), /identität.*verändert/i);
  } finally {
    await handle.close();
    await rm(root, { recursive: true, force: true });
  }
});
