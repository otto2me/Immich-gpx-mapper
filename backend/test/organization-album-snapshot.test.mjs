import assert from "node:assert/strict";
import { test } from "node:test";
import { collectOrganizationAlbumSnapshot } from "../dist/organization-album-snapshot.js";

const config = { immichApiUrl: "http://immich.test" };
const albumId = "11111111-1111-4111-8111-111111111111";
const timestamp = "2026-01-01T10:00:00.000Z";
const assetId = (index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const album = (count, updatedAt = timestamp) => ({ id: albumId, assetCount: count, updatedAt });
const page = (ids, nextPage = null) => ({
  assets: { items: ids.map((id) => ({ id, originalPath: "/synthetic/private" })), count: ids.length, total: ids.length, nextPage }
});

async function withResponses(responses, run) {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), method: init.method ?? "GET", headers: new Headers(init.headers), body: init.body });
    const response = responses.shift();
    if (!response) throw new Error("Unerwartete Immich-Testanfrage");
    return response instanceof Response ? response : Response.json(response);
  };
  try { await run(requests); }
  finally { globalThis.fetch = original; }
}

test("collects all pages with the personal key and returns only stable sorted asset IDs", async () => {
  const ids = Array.from({ length: 1001 }, (_, index) => assetId(1000 - index));
  await withResponses([album(1001), page(ids.slice(0, 1000), "2"), page(ids.slice(1000)), album(1001)], async (requests) => {
    const result = await collectOrganizationAlbumSnapshot(config, "synthetic-personal-key", "3.3.5", albumId);
    assert.deepEqual(result, { albumId, updatedAt: timestamp, assetIds: [...ids].sort() });
    assert.ok(!JSON.stringify(result).includes("/synthetic/private"));
    assert.deepEqual(requests.map(({ method }) => method), ["GET", "POST", "POST", "GET"]);
    assert.ok(requests.every(({ headers }) => headers.get("x-api-key") === "synthetic-personal-key"));
    assert.ok(requests[0].url.endsWith(`/api/albums/${albumId}`));
    assert.deepEqual(JSON.parse(requests[1].body), { albumIds: [albumId], page: 1, size: 1000 });
    assert.deepEqual(JSON.parse(requests[2].body), { albumIds: [albumId], page: 2, size: 1000 });
  });
});

test("accepts an empty album and rejects unsupported versions or invalid identifiers before requests", async () => {
  await withResponses([album(0), page([]), album(0)], async () => {
    assert.deepEqual(await collectOrganizationAlbumSnapshot(config, "key", "3.3.5", albumId), {
      albumId, updatedAt: timestamp, assetIds: []
    });
  });
  await withResponses([], async (requests) => {
    await assert.rejects(collectOrganizationAlbumSnapshot(config, "key", "3.4.0", albumId), /nicht unterstützt/);
    for (const id of ["../albums", "", "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA", null]) {
      await assert.rejects(collectOrganizationAlbumSnapshot(config, "key", "3.3.5", id), /Albumkennung/);
    }
    assert.equal(requests.length, 0);
  });
});

test("rejects incomplete or inconsistent pages instead of returning partial assets", async () => {
  const id = assetId(1);
  for (const responses of [
    [album(2), page([id]), album(2)],
    [album(1), page([id, id])],
    [album(2), page([id], "3")],
    [album(2), page([], "2")],
    [album(1), page([id], "2")],
    [album(1001), page(Array.from({ length: 1000 }, (_, index) => assetId(index)), "2"), page([assetId(0)])],
    [album(1), { assets: { items: [{ id }], count: 0, total: 1, nextPage: null } }],
    [album(1), { assets: { items: [{ id }], count: 1, total: 1 } }],
    [album(1), page(["invalid"])],
    [album(1), { assets: null }]
  ]) {
    await withResponses(responses, async () => {
      await assert.rejects(collectOrganizationAlbumSnapshot(config, "key", "3.3.5", albumId), /Album|unvollständig/);
    });
  }
});

test("reports the maximum album size explicitly", async () => {
  await withResponses([album(100001)], async () => {
    await assert.rejects(collectOrganizationAlbumSnapshot(config, "key", "3.3.5", albumId),
      (error) => error.statusCode === 422 && /100000 Assets/.test(error.message));
  });
});

test("a later page failure or missing personal key cannot produce a partial result", async () => {
  const first = Array.from({ length: 1000 }, (_, index) => assetId(index));
  await withResponses([album(1001), page(first, "2"), new Response("denied", { status: 403 })], async (requests) => {
    await assert.rejects(collectOrganizationAlbumSnapshot(config, "key", "3.3.5", albumId), /HTTP 403/);
    assert.equal(requests.length, 3);
  });
  await withResponses([], async (requests) => {
    await assert.rejects(collectOrganizationAlbumSnapshot(config, "", "3.3.5", albumId), /nicht konfiguriert/);
    assert.equal(requests.length, 0);
  });
});

test("rejects changed album markers, invalid JSON and unavailable Immich", async () => {
  for (const responses of [
    [album(1), page([assetId(1)]), album(1, "2026-01-01T10:00:01.000Z")],
    [album(1), page([assetId(1)]), album(2)],
    [album(100001)],
    [{ ...album(1), id: assetId(2) }],
    [new Response("invalid json")],
    [new Response("offline", { status: 503 })]
  ]) {
    await withResponses(responses, async () => {
      await assert.rejects(collectOrganizationAlbumSnapshot(config, "key", "3.3.5", albumId));
    });
  }
});
