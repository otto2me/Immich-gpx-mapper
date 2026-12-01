import assert from "node:assert/strict";
import { test } from "node:test";
import { collectOrganizationAssetMetadata } from "../dist/organization-asset-metadata.js";

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const owner = "33333333-3333-4333-8333-333333333333";
const config = { immichApiUrl: "http://immich.test" };
const sample = (id) => ({
  id, ownerId: owner, originalPath: "/synthetic/photo.jpg", originalFileName: "photo.jpg",
  libraryId: null, livePhotoVideoId: null, updatedAt: "2026-01-01T10:00:00Z",
  isTrashed: false, isOffline: false, extra: "not retained"
});

test("reads bounded assets with the personal key and returns deterministic validated fields", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const id = String(url).split("/").at(-1);
    calls.push({ id, key: new Headers(init.headers).get("x-api-key"), method: init.method ?? "GET" });
    return Response.json(sample(id));
  };
  try {
    const result = await collectOrganizationAssetMetadata(config, "personal-key", "3.3.5", [second, first]);
    assert.deepEqual(result, [first, second].map((id) => {
      const { extra, ...fields } = sample(id);
      return fields;
    }));
    assert.deepEqual(calls, [first, second].map((id) => ({ id, key: "personal-key", method: "GET" })));
    assert.deepEqual(await collectOrganizationAssetMetadata(config, "personal-key", "3.3.5", [first]), [result[0]]);
  } finally { globalThis.fetch = originalFetch; }
});

test("rejects malformed, missing and inaccessible metadata without partial results", async () => {
  const originalFetch = globalThis.fetch;
  let response = () => Response.json(sample(first));
  let calls = 0;
  globalThis.fetch = async () => { calls++; return response(); };
  try {
    for (const [version, key, ids] of [
      ["3.4.0", "key", [first]], ["3.3.5", "", [first]], ["3.3.5", "key", []],
      ["3.3.5", "key", [first, first]], ["3.3.5", "key", [first, "invalid"]],
      ["3.3.5", "key", Array(1001).fill(first)]
    ]) await assert.rejects(collectOrganizationAssetMetadata(config, key, version, ids));
    assert.equal(calls, 0);
    for (const invalid of [
      null, {}, { ...sample(first), id: second }, { ...sample(first), ownerId: null },
      { ...sample(first), originalPath: "" }, { ...sample(first), originalPath: "bad\0path" },
      { ...sample(first), originalFileName: "" }, { ...sample(first), libraryId: undefined },
      { ...sample(first), livePhotoVideoId: undefined }, { ...sample(first), libraryId: "bad" },
      { ...sample(first), updatedAt: "invalid" }, { ...sample(first), isTrashed: null },
      { ...sample(first), isOffline: "false" }
    ]) {
      response = () => Response.json(invalid);
      await assert.rejects(collectOrganizationAssetMetadata(config, "key", "3.3.5", [first]), { statusCode: 502 });
    }
    response = () => new Response("denied", { status: 403 });
    await assert.rejects(collectOrganizationAssetMetadata(config, "key", "3.3.5", [first]), /HTTP 403/);
    response = () => new Response("not JSON");
    await assert.rejects(collectOrganizationAssetMetadata(config, "key", "3.3.5", [first]), { statusCode: 502 });
    let n = 0;
    response = () => ++n === 1 ? Response.json(sample(first)) : new Response("denied", { status: 403 });
    await assert.rejects(collectOrganizationAssetMetadata(config, "key", "3.3.5", [first, second]), /HTTP 403/);
  } finally { globalThis.fetch = originalFetch; }
});

test("aborting the overall request prevents further asset reads and returns no partial result", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls++;
    assert.ok(init.signal instanceof AbortSignal);
    controller.abort(new Error("synthetic cancellation"));
    return Response.json(sample(String(url).split("/").at(-1)));
  };
  try {
    await assert.rejects(collectOrganizationAssetMetadata(config, "key", "3.3.5", [first, second], controller.signal),
      /synthetic cancellation/);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});
