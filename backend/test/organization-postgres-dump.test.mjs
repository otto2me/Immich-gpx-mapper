import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { startPostgresDump } from "../dist/organization-postgres-dump.js";

const config = {
  connection: { kind: "tls", hostname: "db.fixture.invalid", rootCertificateFile: "/synthetic/ca.pem" },
  port: 5432, database: "fixture_db", user: "fixture_reader", passwordFile: "/synthetic/pgpass"
};
const fake = (script, inspect) => (command, args, env) => {
  inspect?.(command, args, env);
  return spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "pipe"] });
};
async function collect(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

test("starts a shell-free custom dump with isolated, secret-file-based environment", async () => {
  let checked = false;
  const dump = startPostgresDump(config, fake('process.stdout.write("synthetic dump")', (command, args, env) => {
    checked = true;
    assert.equal(command, "pg_dump");
    assert.deepEqual(args, ["--format=custom", "--no-owner", "--no-acl", "--no-password"]);
    assert.equal(env.PGSSLMODE, "verify-full");
    assert.equal(env.PGSSLROOTCERT, config.connection.rootCertificateFile);
    assert.equal(env.PGPASSFILE, config.passwordFile);
    assert.equal(env.PGHOST, config.connection.hostname);
    assert.equal(env.PGDATABASE, config.database);
    assert.equal(env.PGUSER, config.user);
    assert.equal(env.PGPASSWORD, undefined);
    assert.equal(env.PGSERVICE, undefined);
  }));
  assert.equal(await collect(dump.output), "synthetic dump");
  await dump.requireSuccess();
  await dump.stop();
  assert.equal(checked, true);
});

test("reports a nonzero process exit even if stdout produced valid-looking bytes", async () => {
  const dump = startPostgresDump(config, fake('process.stdout.write("partial"); process.stderr.write("sensitive fixture"); process.exitCode = 4;'));
  assert.equal(await collect(dump.output), "partial");
  await assert.rejects(dump.requireSuccess(), (error) => /Exit: 4/.test(error.message) && !error.message.includes("sensitive fixture"));
  await dump.stop();
});

test("reports startup errors and stops a still-running process", async () => {
  const missing = startPostgresDump(config, () => spawn("mapper-test-command-does-not-exist", [], { stdio: ["ignore", "pipe", "pipe"] }));
  await assert.rejects(missing.requireSuccess(), /konnte nicht gestartet/);
  await missing.stop();
  const running = startPostgresDump(config, fake('process.stdout.write(Buffer.alloc(2 * 1024 * 1024)); setInterval(() => {}, 1000)'));
  await running.stop();
  await assert.rejects(running.requireSuccess(), /pg_dump fehlgeschlagen/);
});

test("forcibly stops a synthetic child that ignores normal termination", { skip: process.platform === "win32" }, async () => {
  const dump = startPostgresDump(config, fake('process.on("SIGTERM", () => {}); process.stdout.write("ready"); setInterval(() => {}, 1000)'));
  try {
    await once(dump.output, "data");
    await dump.stop();
    await assert.rejects(dump.requireSuccess(), /SIGKILL/);
  } finally { await dump.stop(); }
});

test("rejects ambiguous database, transport and secret-file settings before spawning", async () => {
  let calls = 0;
  const run = () => { calls++; throw new Error("must not spawn"); };
  for (const patch of [
    { database: "host=elsewhere password=secret" }, { database: "" }, { user: "../x" }, { port: 0 },
    { passwordFile: "relative" }, { passwordFile: "/synthetic/../pgpass" },
    { connection: { kind: "tls", hostname: "host invalid", rootCertificateFile: "/synthetic/ca.pem" } },
    { connection: { kind: "tls", hostname: "db", rootCertificateFile: "relative" } },
    { connection: { kind: "socket", directory: "/tmp/../other" } },
    { connection: { kind: "unknown" } }
  ]) assert.throws(() => startPostgresDump({ ...config, ...patch }, run), /Ungültige/);
  assert.equal(calls, 0);
  const socket = startPostgresDump({ ...config, connection: { kind: "socket", directory: "/synthetic/socket" } },
    fake("", (_command, _args, env) => { assert.equal(env.PGHOST, "/synthetic/socket"); assert.equal(env.PGSSLMODE, "disable"); }));
  await socket.requireSuccess();
  const tcp = startPostgresDump({ ...config, connection: { kind: "tcp", hostname: "immich-db" } },
    fake("", (_command, _args, env) => {
      assert.equal(env.PGHOST, "immich-db");
      assert.equal(env.PGSSLMODE, "disable");
    }));
  await tcp.requireSuccess();
});
