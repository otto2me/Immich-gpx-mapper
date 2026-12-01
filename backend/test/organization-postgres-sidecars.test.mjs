import assert from "node:assert/strict";
import { test } from "node:test";
import { collectPostgresSidecarReferences } from "../dist/organization-postgres-sidecars.js";

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const row = { id: "33333333-3333-4333-8333-333333333333", assetId: first,
  type: "sidecar", path: "/synthetic/photo.xmp", isEdited: false };
const config = { connection: { kind: "socket", directory: "/synthetic/socket" },
  port: 5432, database: "fixture", user: "fixture_reader", passwordFile: "/synthetic/pgpass" };

test("runs a bounded read-only transaction with a dedicated secret-file environment", async () => {
  let calls = 0;
  const result = await collectPostgresSidecarReferences(config, "3.3.5", [second, first], undefined,
    async (args, sql, env) => {
      calls++;
      assert.deepEqual(args, ["-X", "-q", "-A", "-t", "--no-password", "--set", "ON_ERROR_STOP=1", "-f", "-"]);
      assert.ok(!args.some((arg) => arg.includes(first)));
      assert.match(sql, /BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED READ ONLY/);
      assert.match(sql, /SELECT id FROM public\.asset_file LIMIT 0/);
      assert.match(sql, /relkind = 'r' AND NOT relrowsecurity/);
      assert.ok(sql.indexOf("SELECT id FROM") < sql.indexOf("relrowsecurity"));
      assert.ok(sql.indexOf("relrowsecurity") < sql.indexOf("json_agg"));
      assert.match(sql, /public\.asset_file/);
      assert.match(sql, /LIMIT 2001/);
      assert.ok(sql.indexOf(first) < sql.indexOf(second));
      assert.equal(env.PGOPTIONS, "-c default_transaction_read_only=on -c statement_timeout=5000");
      assert.equal(env.PGPASSFILE, config.passwordFile);
      assert.equal(env.PGHOST, config.connection.directory);
      assert.equal(env.PGPASSWORD, undefined);
      assert.equal(env.PGSERVICE, undefined);
      return JSON.stringify([row]);
    });
  assert.equal(calls, 1);
  assert.deepEqual(result, [
    { assetId: first, original: { id: row.id, path: row.path }, edited: null },
    { assetId: second, original: null, edited: null }
  ]);
});

test("rejects unsafe inputs and malformed or out-of-scope query responses", async () => {
  let calls = 0;
  const run = async () => { calls++; return "[]"; };
  for (const [chosen, version, settings] of [
    [[first, first], "3.3.5", config], [["' OR true --"], "3.3.5", config],
    [[first], "4.0.0", config], [[first], "3.3.5", { ...config, passwordFile: "relative" }]
  ]) await assert.rejects(collectPostgresSidecarReferences(settings, version, chosen, undefined, run));
  assert.equal(calls, 0);
  for (const output of ["bad", "{}", JSON.stringify([{ ...row, isEdited: null }]),
    JSON.stringify([{ ...row, assetId: second }]), JSON.stringify(Array(2001).fill(row))]) {
    await assert.rejects(collectPostgresSidecarReferences(config, "3.3.5", [first], undefined, async () => output));
  }
  assert.deepEqual(await collectPostgresSidecarReferences(config, "3.3.5", [], undefined, run), []);
  assert.equal(calls, 0);
});

test("reports execution errors without leaking database output and honors cancellation", async () => {
  await assert.rejects(collectPostgresSidecarReferences(config, "3.3.5", [first], undefined,
    async () => { throw new Error("sensitive fixture output"); }),
  (error) => /Sidecar-Datenbankabfrage/.test(error.message) && !String(error).includes("sensitive"));
  await assert.rejects(collectPostgresSidecarReferences(config, "3.3.5", [first], undefined,
    async () => { throw Object.assign(new Error("not found"), { code: "ENOENT" }); }), /psql ist nicht verfügbar/);
  const controller = new AbortController();
  controller.abort(new Error("synthetic cancellation"));
  await assert.rejects(collectPostgresSidecarReferences(config, "3.3.5", [first], controller.signal), /synthetic cancellation/);
});
