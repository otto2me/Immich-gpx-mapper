import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOrganizationOperationResponse, parsePostgresTools } from "../src/lib/api.ts";

test("operation status rejects malformed or ambiguous responses", () => {
  const operation = { id: "op", kind: "move", initiatorId: "admin", state: "running", createdAt: "today", updatedAt: "today" };
  assert.deepEqual(parseOrganizationOperationResponse({ operation: null }), { operation: null });
  assert.deepEqual(parseOrganizationOperationResponse({ operation }), { operation });
  for (const response of [
    null, {}, { operation: false }, { operation: "" }, { operation: {} },
    { operation: { ...operation, state: "completed" } },
    { operation: { ...operation, kind: "other" } },
    { operation: { ...operation, id: "" } }
  ]) {
    assert.throws(() => parseOrganizationOperationResponse(response), /Ungültige Antwort/);
  }
});

test("PostgreSQL tool status requires valid availability and version", () => {
  const status = { dump: { available: true, version: "16.10" }, restore: { available: false, version: null } };
  assert.deepEqual(parsePostgresTools(status), status);
  for (const value of [
    null, {}, { ...status, dump: { available: false, version: "16" } },
    { ...status, restore: { available: true, version: null } },
    { ...status, dump: { available: true, version: "unknown" } }
  ]) assert.throws(() => parsePostgresTools(value), /Ungültige Antwort/);
});
