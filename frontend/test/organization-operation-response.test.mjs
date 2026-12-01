import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOrganizationOperationResponse, parsePostgresTools } from "../src/lib/api.ts";

test("operation status rejects malformed or ambiguous responses", () => {
  const operation = { id: "op", kind: "move", initiatorId: "admin", state: "running", createdAt: "today", updatedAt: "today" };
  assert.deepEqual(parseOrganizationOperationResponse({ operation: null, backupAttempt: null }), { operation: null, backupAttempt: null });
  assert.deepEqual(parseOrganizationOperationResponse({ operation, backupAttempt: null }), { operation, backupAttempt: null });
  for (const backupAttempt of [{ state: "intent", failureCode: null }, { state: "recorded", failureCode: null }]) {
    assert.deepEqual(parseOrganizationOperationResponse({ operation, backupAttempt }), { operation, backupAttempt });
  }
  const recovery = { ...operation, state: "recovery_required" };
  const failed = { state: "failed", failureCode: "DUMP_FAILED" };
  assert.deepEqual(parseOrganizationOperationResponse({ operation: recovery, backupAttempt: failed }), { operation: recovery, backupAttempt: failed });
  for (const response of [
    null, {}, { operation: null }, { operation: false, backupAttempt: null }, { operation: "", backupAttempt: null }, { operation: {}, backupAttempt: null },
    { operation: { ...operation, state: "completed" }, backupAttempt: null },
    { operation: { ...operation, kind: "other" }, backupAttempt: null },
    { operation: { ...operation, id: "" }, backupAttempt: null },
    { operation: null, backupAttempt: failed },
    { operation: { ...operation, kind: "creator" }, backupAttempt: failed },
    { operation, backupAttempt: failed },
    { operation: recovery, backupAttempt: { state: "failed", failureCode: "bad code" } },
    { operation, backupAttempt: { state: "intent", failureCode: "ERROR" } },
    { operation, backupAttempt: { state: "unknown", failureCode: null } }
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
