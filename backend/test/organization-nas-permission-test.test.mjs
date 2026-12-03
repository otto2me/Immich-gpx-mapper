import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, chown, mkdir, readFile, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";

const enabled = process.platform === "linux" &&
  process.env.MAPPER_NAS_PERMISSION_FIXTURE === "isolated-tmpfs-v1";
const parent = "/volume1/Daten/Bilder";
const base = `${parent}/.mapper-permission-test-6ad52af7`;
const root = `${base}/parent-policy-v1`;
const script = resolve("scripts/organization-e2e/nas-permission-test.sh");
const log = "/volume1/native-test-calls";
const flag = "/volume1/native-test-granted";
const run = (fault = "", args = []) => spawnSync("/bin/sh", [script, ...args], {
  encoding: "utf8", timeout: 20000,
  env: { ...process.env, MAPPER_PERMISSION_FAKE_FAULT: fault }
});
let installed = false;
async function fixture(fn, access = "all") {
  assert.equal(process.getuid(), 0);
  assert.match(await readFile("/proc/self/mountinfo", "utf8"), / \/volume1 .* - tmpfs /);
  if (!installed) {
    const user = spawnSync("adduser", ["-D", "-H", "-u", "1026", "-G", "users", "synthetic-immich"], { encoding: "utf8" });
    assert.equal(user.status, 0, user.stderr);
    await mkdir("/usr/syno/bin", { recursive: true });
    // POSIX-only fake: exercises control flow, never claims real Synology ACL semantics.
    await writeFile("/usr/syno/bin/synoacltool", `#!/bin/sh
set -eu
printf '%s|%s\\n' "$1" "$2" >> '${log}'
case "$1" in
  -getace)
    if [ "\${MAPPER_PERMISSION_FAKE_FAULT-}" = empty-read ]; then exit 0; fi
    if [ "\${MAPPER_PERMISSION_FAKE_FAULT-}" = parent-changed ] && [ -f '${flag}' ] && [ "$2" = '${parent}' ]; then
      printf '%s\\n' changed-parent-acl
    else printf '%s\\n' synthetic-native-acl; fi ;;
  -get-archive) printf '%s\\n' synthetic-flags ;;
  -add)
    [ "$2" = . ] && [ "$3" = group:users:allow:rwxpdDaARWc--:fd ]
    [ "\${MAPPER_PERMISSION_FAKE_FAULT-}" != grant-failed ] || exit 5
    touch '${flag}'
    if [ "\${MAPPER_PERMISSION_FAKE_FAULT-}" = deny-group ]; then chmod 2700 .; fi ;;
  *) exit 99 ;;
esac
`);
    await chmod("/usr/syno/bin/synoacltool", 0o755);
    installed = true;
  }
  await mkdir(parent, { recursive: true });
  await chown(parent, access === "immich-only" ? 1026 : 0, 100);
  await chmod(parent, access === "all" ? 0o755 : 0o700);
  await mkdir(base);
  await chown(base, 1026, 100);
  await chmod(base, 0o2770);
  await writeFile(`${base}/.mapper-synthetic-test`, "mapper-synthetic-permission-v1\n", { mode: 0o600 });
  await writeFile(`${parent}/existing-photo`, "untouched synthetic parent fixture");
  const before = (await stat(parent)).mode;
  try { await fn(); } finally {
    assert.equal(await readFile(`${parent}/existing-photo`, "utf8"), "untouched synthetic parent fixture");
    assert.equal((await stat(parent)).mode, before);
    await rm(base, { force: true, recursive: true });
    await rm(log, { force: true });
    await rm(flag, { force: true });
  }
}

test("bounded probe uses real dropped identities and shared-file R/W/delete, retaining only its synthetic marker", { skip: !enabled }, async () => {
  await fixture(async () => {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /MAPPER_SCOPED_LOCAL_PERMISSION_TEST_PASSED/);
    assert.match(result.stdout, /permission_policy=target-parent-scoped-users-immich-v1/);
    assert.match(result.stdout, /excluded_local_identities=0/);
    assert.match(result.stdout, /tested_local_identities=3/);
    assert.match(result.stdout, /cross_identity_read_write_delete=passed/);
    assert.match(result.stdout, /directory_service_completeness=not_verified/);
    assert.match(result.stdout, /immich_container_groups=not_tested/);
    assert.match(result.stdout, /nfs_mapper_transfer=not_tested/);
    assert.match(result.stdout, /source_acl_recovery=not_tested/);
    assert.match(result.stdout, /production_gate=blocked/);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-immich|guest|games/);
    assert.deepEqual(await readdir(root), [".mapper-synthetic-test"]);
    assert.equal((await stat(root)).uid, 1026);
    assert.equal((await stat(root)).gid, 100);
    const calls = await readFile(log, "utf8");
    assert.equal(calls.split("\n").filter((line) => line.startsWith("-add|")).length, 1);
    assert.match(calls, /-add\|\./);
    assert.doesNotMatch(calls, /-copy|-del|-enforce-inherit/);
    const repeated = run();
    assert.notEqual(repeated.status, 0);
    assert.match(repeated.stderr, /already exists/);
  });
});

test("existing roots, dangling symlinks, arguments and symlinked parents are refused without writes", { skip: !enabled }, async () => {
  await fixture(async () => {
    assert.notEqual(run("", ["unexpected"]).status, 0);
    await mkdir(root);
    await writeFile(`${root}/sentinel`, "do not adopt");
    assert.notEqual(run().status, 0);
    assert.equal(await readFile(`${root}/sentinel`, "utf8"), "do not adopt");
    await rm(root, { recursive: true });
    await symlink("/volume1/absent", root);
    assert.notEqual(run().status, 0);
    await rm(root);
    const nonroot = spawnSync("su", ["-s", "/bin/sh", "-c", `/bin/sh '${script}'`, "node"], { encoding: "utf8" });
    assert.notEqual(nonroot.status, 0);
    assert.match(nonroot.stderr, /Run once via sudo/);
    await assert.rejects(readFile(log), { code: "ENOENT" });
  });
  await fixture(async () => {
    const moved = "/volume1/Daten/Bilder-linked";
    await rename(parent, moved);
    await symlink(moved, parent);
    try {
      assert.notEqual(run().status, 0);
      await assert.rejects(readFile(log), { code: "ENOENT" });
    } finally {
      await rm(parent);
      await rename(moved, parent);
    }
  });

});

test("missing Immich identity and duplicate numeric members stop before directory creation", { skip: !enabled }, async () => {
  const passwd = await readFile("/etc/passwd", "utf8");
  for (const variant of [
    passwd.split("\n").filter((line) => !line.startsWith("synthetic-immich:")).join("\n"),
    `${passwd}synthetic-alias:x:1026:100::/:/bin/sh\n`
  ]) {
    await fixture(async () => {
      try {
        await writeFile("/etc/passwd", variant);
        const result = run();
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /Immich UID 1026|Duplicate numeric/);
        await assert.rejects(stat(root), { code: "ENOENT" });
        await assert.rejects(readFile(log), { code: "ENOENT" });
      } finally {
        await writeFile("/etc/passwd", passwd);
      }
    });
  }
});

test("ACL grant failure, effective denial and changed parent ACL never produce a success report", { skip: !enabled }, async () => {
  for (const fault of ["grant-failed", "deny-group", "parent-changed"]) {
    await fixture(async () => {
      const result = run(fault);
      assert.notEqual(result.status, 0, result.stdout);
      assert.match(result.stderr, /MAPPER_PERMISSION_TEST_FAILED/);
      assert.doesNotMatch(result.stdout, /MAPPER_SCOPED_LOCAL_PERMISSION_TEST_PASSED/);
      assert.equal((await stat(root)).isDirectory(), true);
      if (fault === "parent-changed") assert.match(result.stderr, /Parent metadata changed/);
      if (fault === "deny-group") assert.match(result.stderr, /parent traversal failed for uid=/);
    });
  }
});

test("ancestor exclusions remain effective and are reported, while Immich exclusion blocks before writes", { skip: !enabled }, async () => {
  await fixture(async () => {
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /tested_local_identities=1/);
    assert.match(result.stdout, /excluded_local_identities=2/);
    assert.match(result.stdout, /excluded_uid=35 reason=ancestor_read_or_traverse_denied/);
    assert.match(result.stdout, /excluded_uid=405 reason=ancestor_read_or_traverse_denied/);
    assert.match(result.stdout, /cross_identity_read_write_delete=not_tested_single_identity/);
    assert.deepEqual(await readdir(root), [".mapper-synthetic-test"]);
  }, "immich-only");
  await fixture(async () => {
    const result = run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Immich UID 1026.*ancestor read\/traverse/);
    await assert.rejects(stat(root), { code: "ENOENT" });
    await assert.rejects(readFile(log), { code: "ENOENT" });
  }, "none");
});

test("empty native ACL reads are not accepted as proof, and an unverified prior test root is never adopted", { skip: !enabled }, async () => {
  await fixture(async () => {
    const result = run("empty-read");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /nonempty parent ACL/);
    await assert.rejects(stat(root), { code: "ENOENT" });
  });
  await fixture(async () => {
    await rm(`${base}/.mapper-synthetic-test`);
    const result = run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /marker missing or unsafe/);
    await assert.rejects(stat(root), { code: "ENOENT" });
  });
});
