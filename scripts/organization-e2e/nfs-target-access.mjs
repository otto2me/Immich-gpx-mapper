import assert from "node:assert/strict";
import { constants } from "node:fs";
import { lstat, open, realpath, unlink } from "node:fs/promises";

// Synthetic target access only, not a transfer or source-recovery adapter.
assert.equal(process.env.MAPPER_NFS_TARGET_ACCESS, "approved-synthetic-v1");
assert.equal(process.argv.length, 2, "Arguments are not supported");
assert.equal(process.getuid(), 1026);
assert.equal(process.getgid(), 100);
assert.ok(process.getgroups().every((group) => group === 100), "Unexpected supplementary groups");
const root = "/synthetic-target";
assert.equal(await realpath(root), root);
const directory = await open(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
let file;
let result;
try {
  const parent = await directory.stat({ bigint: true });
  assert.equal(parent.uid, 1026n);
  assert.equal(parent.gid, 100n);
  const prefix = `/proc/self/fd/${directory.fd}`;
  const marker = await lstat(`${prefix}/.mapper-synthetic-test`, { bigint: true });
  assert.ok(marker.isFile());
  assert.equal(marker.nlink, 1n);
  assert.equal(marker.uid, 0n);
  const path = `${prefix}/.mapper-nfs-access-6ad52af7-v1`;
  file = await open(path, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o660);
  const before = await file.stat({ bigint: true });
  assert.ok(before.isFile());
  assert.equal(before.nlink, 1n);
  const content = Buffer.from("mapper synthetic NFS access\n");
  await file.writeFile(content);
  await file.sync();
  await directory.sync();
  const observed = Buffer.alloc(content.length);
  const read = await file.read(observed, 0, observed.length, 0);
  assert.equal(read.bytesRead, content.length);
  assert.deepEqual(observed, content);
  const appended = Buffer.from("write verified\n");
  const write = await file.write(appended, 0, appended.length, content.length);
  assert.equal(write.bytesWritten, appended.length);
  await file.sync();
  const check = Buffer.alloc(appended.length);
  assert.equal((await file.read(check, 0, check.length, content.length)).bytesRead, appended.length);
  assert.deepEqual(check, appended);
  const entry = await lstat(path, { bigint: true });
  assert.ok(entry.isFile());
  assert.equal(entry.dev, before.dev);
  assert.equal(entry.ino, before.ino);
  assert.equal(entry.nlink, 1n);
  await unlink(path);
  // NFS may retain an open, unlinked file via a temporary .nfs name.
  await file.close();
  file = undefined;
  await directory.sync();
  await assert.rejects(lstat(path), { code: "ENOENT" });
  result = {
    result: "synthetic_target_access_passed", processUid: process.getuid(), processGid: process.getgid(),
    supplementaryGroups: process.getgroups(), targetDirectoryUid: Number(parent.uid), targetDirectoryGid: Number(parent.gid),
    createdFileUid: Number(before.uid), createdFileGid: Number(before.gid),
    createReadWriteDeleteAndSync: "passed", syntheticFile: "removed_after_verified_identity",
    transfer: "not_tested", sourceAclRecovery: "not_tested", productionGate: "blocked"
  };
} finally {
  try { if (file) await file.close(); } finally { await directory.close(); }
}
console.log(JSON.stringify(result));
