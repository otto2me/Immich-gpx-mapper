import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, chown, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";

const enabled = process.platform === "linux" &&
  process.env.MAPPER_NFS_TARGET_ACCESS_FIXTURE === "isolated-tmpfs-v1";
const root = "/synthetic-target", probe = `${root}/.mapper-nfs-access-6ad52af7-v1`;
const script = resolve("scripts/organization-e2e/nfs-target-access.mjs");
const run = (authorized = true) => spawnSync("sudo", [
  "-n", "-u", "#1026", "-g", "#100", "--", "/usr/bin/env",
  `MAPPER_NFS_TARGET_ACCESS=${authorized ? "approved-synthetic-v1" : ""}`, process.execPath, script
], { encoding: "utf8", timeout: 10000 });
let installed = false;
async function fixture(fn) {
  assert.equal(process.getuid(), 0);
  assert.match(await readFile("/proc/self/mountinfo", "utf8"), / \/synthetic-target .* - tmpfs /);
  if (!installed) {
    const user = spawnSync("adduser", ["-D", "-H", "-u", "1026", "-G", "users", "synthetic-nfs"], { encoding: "utf8" });
    assert.equal(user.status, 0, user.stderr);
    installed = true;
  }
  await chown(root, 1026, 100);
  await chmod(root, 0o2770);
  await writeFile(`${root}/.mapper-synthetic-test`, "synthetic marker", { mode: 0o600 });
  try { await fn(); } finally {
    await rm(probe, { force: true });
    await rm(`${root}/.mapper-synthetic-test`, { force: true });
  }
}

test("target probe verifies real unprivileged create/read/write/delete and sync with explicit limited evidence", { skip: !enabled }, async () => {
  await fixture(async () => {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.result, "synthetic_target_access_passed");
    assert.equal(report.processUid, 1026);
    assert.equal(report.processGid, 100);
    assert.equal(report.createdFileUid, 1026);
    assert.equal(report.targetDirectoryUid, 1026);
    assert.equal(report.createReadWriteDeleteAndSync, "passed");
    assert.equal(report.transfer, "not_tested");
    assert.equal(report.sourceAclRecovery, "not_tested");
    assert.equal(report.productionGate, "blocked");
    assert.deepEqual(await readdir(root), [".mapper-synthetic-test"]);
  });
});

test("target probe never overwrites existing paths or accepts missing authorization, owner mismatch or symlinked markers", { skip: !enabled }, async () => {
  await fixture(async () => {
    assert.notEqual(run(false).status, 0);
    await chown(root, 0, 100);
    assert.notEqual(run().status, 0);
    await chown(root, 1026, 100);
    await rm(`${root}/.mapper-synthetic-test`);
    await symlink("/etc/passwd", `${root}/.mapper-synthetic-test`);
    assert.notEqual(run().status, 0);
    await rm(`${root}/.mapper-synthetic-test`);
    await writeFile(`${root}/.mapper-synthetic-test`, "synthetic marker", { mode: 0o600 });
    await writeFile(probe, "existing file must remain", { mode: 0o660 });
    const collision = run();
    assert.notEqual(collision.status, 0);
    assert.match(collision.stderr, /EEXIST/);
    assert.equal(await readFile(probe, "utf8"), "existing file must remain");
    assert.doesNotMatch(collision.stdout, /synthetic_target_access_passed/);
  });
});
