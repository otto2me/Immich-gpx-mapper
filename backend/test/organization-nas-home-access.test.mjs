import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, chown, copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";

const enabled = process.platform === "linux" && process.env.MAPPER_NAS_HOME_FIXTURE === "isolated-tmpfs-v1";
const state = "/volume1/.mapper-ssh-recovery-6ad52af7", home = "/volume1/homes/synthetic";
const script = resolve("scripts/organization-e2e/nas-home-access.sh");
const acl = "owner:1026:allow:rwxpdDaARWcCo:fd--\ngroup:100:deny:w:----\n";
const archive = "is_inherit,has_ACL,is_support_ACL\n";
const run = (action, extra = {}) => spawnSync("/bin/sh", [script, action, home], {
  encoding: "utf8", env: { ...process.env, SUDO_UID: "1026", ...extra }, timeout: 10000
});
let installed = false;
async function fixture(fn) {
  assert.equal(process.getuid(), 0);
  assert.match(await readFile("/proc/self/mountinfo", "utf8"), / \/volume1 .* - tmpfs /);
  if (!installed) {
    await mkdir("/usr/syno/bin", { recursive: true });
    await copyFile(resolve("backend/test/support-synoacltool.sh"), "/usr/syno/bin/synoacltool");
    await chmod("/usr/syno/bin/synoacltool", 0o755);
    installed = true;
  }
  await mkdir(home, { recursive: true });
  await chown(home, 1026, 100); await chmod(home, 0o777);
  await writeFile(`${home}/.mock-ace`, acl);
  await writeFile(`${home}/.mock-archive`, archive);
  await writeFile(`${home}/untouched-photo`, "synthetic photo bytes", { mode: 0o664 });
  const childMode = (await stat(`${home}/untouched-photo`)).mode;
  try { await fn(); } finally {
    assert.equal(await readFile(`${home}/untouched-photo`, "utf8"), "synthetic photo bytes");
    assert.equal((await stat(`${home}/untouched-photo`)).mode, childMode);
    await rm(state, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  }
}
test("home ACL hardening prepares two exact native copies before a nonrecursive chmod and supports checked rollback", { skip: !enabled }, async () => {
  await fixture(async () => {
    const prepared = run("prepare");
    assert.equal(prepared.status, 0, prepared.stderr);
    assert.match(prepared.stdout, /MAPPER_HOME_ACL_RECOVERY_PREPARED/);
    assert.equal((await stat(home)).mode & 0o777, 0o777);
    assert.equal((await stat(state)).mode & 0o777, 0o700);
    assert.equal(await readFile(`${state}/before.ace`, "utf8"), acl);
    assert.notEqual(run("prepare").status, 0);
    const applied = run("apply");
    assert.equal(applied.status, 0, applied.stderr);
    assert.match(applied.stdout, /MAPPER_HOME_ACCESS_HARDENED/);
    assert.equal((await stat(home)).mode & 0o777, 0o700);
    assert.notEqual(run("apply").status, 0);
    const restored = run("rollback");
    assert.equal(restored.status, 0, restored.stderr);
    assert.match(restored.stdout, /MAPPER_HOME_ACCESS_RESTORED/);
    assert.equal((await stat(home)).mode & 0o777, 0o777);
    assert.equal(await readFile(`${home}/.mock-ace`, "utf8"), acl);
    assert.equal(await readFile(`${home}/.mock-archive`, "utf8"), archive);
    assert.notEqual(run("rollback").status, 0);
  });
});
test("home ACL copy failure, differing native copies and changed source metadata never reach chmod", { skip: !enabled }, async () => {
  for (const fault of ["copy-fails", "copy-differs", "changed-source", "changed-copy"]) {
    await fixture(async () => {
      if (fault.startsWith("copy-")) {
        assert.notEqual(run("prepare", { MAPPER_MOCK_ACL_FAULT: fault }).status, 0);
      } else {
        const prepared = run("prepare");
        assert.equal(prepared.status, 0, prepared.stderr);
        await writeFile(fault === "changed-source" ? `${home}/.mock-ace` : `${state}/acl-copy/.mock-ace`, "changed\n");
        assert.notEqual(run("apply").status, 0);
      }
      assert.equal((await stat(home)).mode & 0o777, 0o777);
    });
  }
});
test("home ACL rollback refuses subsequent changes and never treats unsafe paths or missing original identity as valid", { skip: !enabled }, async () => {
  await fixture(async () => {
    assert.notEqual(run("apply").status, 0);
    assert.notEqual(run("prepare", { SUDO_UID: "" }).status, 0);
    assert.notEqual(run("prepare", { SUDO_UID: "0" }).status, 0);
    assert.notEqual(run("prepare", { SUDO_UID: "999" }).status, 0);
    assert.equal((await stat(home)).mode & 0o777, 0o777);
    assert.equal(run("prepare").status, 0);
    assert.equal(run("apply").status, 0);
    await writeFile(`${home}/.mock-ace`, "changed by another administrator\n");
    const rollback = run("rollback");
    assert.notEqual(rollback.status, 0);
    assert.match(rollback.stderr, /Refusing blind rollback/);
    assert.equal(await readFile(`${home}/.mock-ace`, "utf8"), "changed by another administrator\n");
    assert.equal((await stat(home)).mode & 0o777, 0o700);
  });
});
test("native Linux-mode exit 255 is distinguished from unsupported ACL reads and only an empty private preparation can be retried", { skip: !enabled }, async () => {
  await fixture(async () => {
    const refused = run("prepare", { MAPPER_MOCK_ACL_FAULT: "state-unknown" });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /unrecognized tool result/);
    assert.equal((await stat(home)).mode & 0o777, 0o777);
    const retried = run("prepare");
    assert.equal(retried.status, 0, retried.stderr);
    assert.equal((await stat(home)).mode & 0o777, 0o777);
  });
});
