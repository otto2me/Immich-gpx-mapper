import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectPostgresTools } from "../dist/postgres-tools.js";

test("tool inspection only queries versions and reports missing programs explicitly", async () => {
  const called = [];
  const result = await inspectPostgresTools(async (name) => {
    called.push(name);
    if (name === "pg_restore") throw Object.assign(new Error("not found"), { code: "ENOENT" });
    return "pg_dump (PostgreSQL) 16.10\n";
  });
  assert.deepEqual(called.sort(), ["pg_dump", "pg_restore"]);
  assert.deepEqual(result, { dump: { available: true, version: "16.10" }, restore: { available: false, version: null } });
});

test("unknown tool output and execution errors do not look like missing tools", async () => {
  await assert.rejects(inspectPostgresTools(async () => "unexpected version"), /unbekannte Versionsantwort/);
  await assert.rejects(inspectPostgresTools(async () => { throw Object.assign(new Error("permission denied"), { code: "EACCES" }); }), /konnte nicht geprüft werden/);
  await assert.rejects(inspectPostgresTools(async () => { throw Object.assign(new Error("timeout"), { killed: true }); }), /konnte nicht geprüft werden/);
});
