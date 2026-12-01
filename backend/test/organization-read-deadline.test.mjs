import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { withOrganizationReadDeadline } from "../dist/organization-read-deadline.js";

test("returns completed reads and preserves non-timeout errors", async () => {
  assert.equal(await withOrganizationReadDeadline(async (signal) => { assert.equal(signal.aborted, false); return 42; }, 1000), 42);
  const error = new Error("synthetic read failure");
  await assert.rejects(withOrganizationReadDeadline(async () => { throw error; }, 1000), (actual) => actual === error);
  for (const limit of [0, -1, 120001, 1.5, NaN]) await assert.rejects(withOrganizationReadDeadline(async () => {}, limit));
});

test("aborts slow reads and rejects late success instead of returning partial data", async () => {
  await assert.rejects(withOrganizationReadDeadline(async (signal) => {
    await sleep(1000, undefined, { signal });
  }, 20), (error) => error.statusCode === 504 && /Zeitlimit/.test(error.message));
  await assert.rejects(withOrganizationReadDeadline(async () => {
    await sleep(40);
    return "late";
  }, 20), { statusCode: 504 });
});
