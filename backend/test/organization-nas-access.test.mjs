import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, lstat, readdir, rm, symlink, unlink, chmod, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const enabled = process.platform === "linux" && process.env.MAPPER_NAS_ACCESS_FIXTURE === "isolated-tmpfs-v1";
const root = "/volume1/Daten/Bilder/.mapper-permission-test-6ad52af7";
const helper = resolve("scripts/organization-e2e/nas-readonly-access.sh");
const installer = resolve("scripts/organization-e2e/install-nas-readonly-access.sh");
const label = "mapper-readonly-6ad52af7";
const run = (file, args = [], env = {}) => spawnSync("/bin/sh", [file, ...args], {
  encoding: "utf8", env: { ...process.env, ...env }, timeout: 10000
});

test("NAS bootstrap syntax, fixed command allowlist and non-root read-only boundary", { skip: !enabled }, async () => {
  const mountinfo = await readFile("/proc/self/mountinfo", "utf8");
  assert.match(mountinfo, / \/volume1 .* - tmpfs /);
  assert.notEqual(process.getuid(), 0);
  for (const script of [helper, installer]) {
    const syntax = spawnSync("/bin/sh", ["-n", script], { encoding: "utf8" });
    assert.equal(syntax.status, 0, syntax.stderr);
  }
  await mkdir("/volume1/Daten/Bilder", { recursive: true });
  const allowed = run(helper, [], { SSH_ORIGINAL_COMMAND: "capabilities" });
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.match(allowed.stdout, /protocol=mapper-nas-readonly-v1/);
  assert.match(allowed.stdout, /test_directory=absent/);
  assert.match(allowed.stdout, /writes=disabled/);
  assert.match(allowed.stdout, /privilege_escalation=disabled/);
  assert.deepEqual(await readdir("/volume1/Daten/Bilder"), []);
  const inspect = run(helper, [], { SSH_ORIGINAL_COMMAND: "inspect" });
  assert.equal(inspect.status, 3);
  assert.match(inspect.stderr, /MAPPER_TEST_DIRECTORY_NOT_CREATED/);
  for (const command of ["", "sh", "id", "sudo id", "capabilities; id", "capabilities\nid", "inspect /etc/passwd", "scp -t /tmp/file", "internal-sftp"]) {
    const response = run(helper, [], { SSH_ORIGINAL_COMMAND: command });
    assert.equal(response.status, 126, command);
    assert.match(response.stderr, /MAPPER_READONLY_ACCESS_DENIED/);
  }
  assert.equal(run(helper, ["unexpected"], { SSH_ORIGINAL_COMMAND: "capabilities" }).status, 126);
  await symlink("/tmp", root);
  try { assert.equal(run(helper, [], { SSH_ORIGINAL_COMMAND: "capabilities" }).status, 126); }
  finally { await unlink(root); }
});

test("NAS key installer preserves existing key bytes and permissions and installs forced-command restrictions only", { skip: !enabled }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "mapper-nas-bootstrap-"));
  const home = join(dir, "home"), bundle = join(dir, "bundle");
  try {
    await mkdir(home, { mode: 0o700 }); await mkdir(bundle, { mode: 0o700 });
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", label, "-f", join(dir, "client")]);
    await copyFile(join(dir, "client.pub"), join(bundle, "client.pub"));
    await writeFile(join(bundle, "client.pub"), (await readFile(join(bundle, "client.pub"), "utf8")).replace(/\n/g, "\r\n"));
    await copyFile(helper, join(bundle, "readonly.sh"));
    await mkdir(join(home, ".ssh"), { mode: 0o700 });
    const keys = join(home, ".ssh", "authorized_keys"), existing = "# existing administrator keys\nexisting-key-without-newline";
    await writeFile(keys, existing, { mode: 0o600 });
    const response = run(installer, [bundle], { HOME: home });
    assert.equal(response.status, 0, response.stderr);
    assert.match(response.stdout, /MAPPER_READONLY_KEY_INSTALLED/);
    const after = await readFile(keys, "utf8");
    assert.ok(after.startsWith(existing + "\n"));
    const line = after.split("\n").find(line => line.includes(label));
    for (const option of ["no-agent-forwarding", "no-port-forwarding", "no-pty", "no-user-rc", "no-X11-forwarding"]) {
      assert.ok(line.includes(option));
    }
    assert.ok(line.includes(`command="/bin/sh ${home}/.ssh/${label}/readonly.sh"`));
    assert.equal((await lstat(keys)).mode & 0o777, 0o600);
    assert.equal(await readFile(join(home, ".ssh", label, "readonly.sh"), "utf8"), await readFile(helper, "utf8"));
    assert.equal((await lstat(join(home, ".ssh", label, "readonly.sh"))).mode & 0o777, 0o400);
    assert.equal((await readFile(join(home, ".ssh", label, "client.pub"), "utf8")).includes("\r"), false);
    const installed = run(installer, [bundle], { HOME: home });
    assert.notEqual(installed.status, 0);
    assert.equal(await readFile(keys, "utf8"), after);
    assert.deepEqual(await readdir("/volume1/Daten/Bilder"), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("NAS installer refuses unsafe existing SSH paths without replacing files or granting access", { skip: !enabled }, async () => {
  for (const scenario of ["symlink-directory", "symlink-keys", "writable-directory", "writable-keys", "existing-helper", "invalid-key"]) {
    const dir = await mkdtemp(join(tmpdir(), "mapper-nas-bootstrap-deny-"));
    const home = join(dir, "home"), bundle = join(dir, "bundle");
    try {
      await mkdir(home, { mode: 0o700 }); await mkdir(bundle, { mode: 0o700 });
      execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", label, "-f", join(dir, "client")]);
      await copyFile(join(dir, "client.pub"), join(bundle, "client.pub"));
      await copyFile(helper, join(bundle, "readonly.sh"));
      const sshdir = join(home, ".ssh"), keys = join(sshdir, "authorized_keys"), target = join(dir, "unrelated");
      await writeFile(target, "untouched", { mode: 0o600 });
      if (scenario === "symlink-directory") await symlink(dir, sshdir);
      else {
        await mkdir(sshdir, { mode: 0o700 });
        if (scenario === "symlink-keys") await symlink(target, keys);
        else await writeFile(keys, "existing\n", { mode: 0o600 });
        if (scenario === "writable-directory") await chmod(sshdir, 0o777);
        if (scenario === "writable-keys") await chmod(keys, 0o666);
        if (scenario === "existing-helper") await mkdir(join(sshdir, label));
      }
      if (scenario === "invalid-key") await writeFile(join(bundle, "client.pub"), "bad-key\n");
      const response = run(installer, [bundle], { HOME: home });
      assert.notEqual(response.status, 0, scenario);
      assert.equal(await readFile(target, "utf8"), "untouched");
      if (!["symlink-directory", "symlink-keys"].includes(scenario)) assert.equal(await readFile(keys, "utf8"), "existing\n");
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
});
