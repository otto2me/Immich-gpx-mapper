import assert from "node:assert/strict";
import { test } from "node:test";
import { collectOrganizationAlbumAssetInventory, collectOrganizationMultiAlbumAssetInventory } from "../dist/organization-album-assets.js";

const albumId = "11111111-1111-4111-8111-111111111111";
const assetId = "22222222-2222-4222-8222-222222222222";
const ownerId = "33333333-3333-4333-8333-333333333333";
const config = { immichApiUrl: "http://immich.test" };

test("rechecks album and asset metadata and rejects observable changes or later errors", async () => {
  const originalFetch = globalThis.fetch;
  let markerReads = 0;
  let assetReads = 0;
  let changeAlbum = false;
  let changeAsset = false;
  let denySecond = false;
  let empty = false;
  globalThis.fetch = async (target, init) => {
    assert.equal(new Headers(init.headers).get("x-api-key"), "personal-key");
    const path = String(target);
    if (path.endsWith(`/albums/${albumId}`)) {
      markerReads++;
      return Response.json({ id: albumId, assetCount: empty ? 0 : 1,
        updatedAt: changeAlbum && markerReads >= 3 ? "2026-01-01T10:01:00Z" : "2026-01-01T10:00:00Z" });
    }
    if (path.endsWith("/search/metadata")) return Response.json({ assets: {
      items: empty ? [] : [{ id: assetId }], count: empty ? 0 : 1, total: empty ? 0 : 1, nextPage: null
    } });
    if (path.endsWith(`/assets/${assetId}`)) {
      assetReads++;
      if (denySecond && assetReads === 2) return new Response("denied", { status: 403 });
      return Response.json({ id: assetId, ownerId, originalPath: changeAsset && assetReads >= 2 ? "/synthetic/new" : "/synthetic/old",
        originalFileName: "photo.jpg", libraryId: null, livePhotoVideoId: null,
        updatedAt: "2026-01-01T10:00:00Z", isTrashed: false, isOffline: false });
    }
    throw new Error("Unexpected synthetic endpoint");
  };
  const reset = () => { markerReads = 0; assetReads = 0; changeAlbum = false; changeAsset = false; denySecond = false; };
  try {
    const inventory = await collectOrganizationAlbumAssetInventory(config, "personal-key", "3.3.5", albumId);
    assert.deepEqual(inventory.album.assetIds, [assetId]);
    assert.equal(inventory.assets[0].originalPath, "/synthetic/old");
    assert.equal(markerReads, 4);
    assert.equal(assetReads, 2);
    reset(); changeAlbum = true;
    await assert.rejects(collectOrganizationAlbumAssetInventory(config, "personal-key", "3.3.5", albumId), { statusCode: 409 });
    reset(); changeAsset = true;
    await assert.rejects(collectOrganizationAlbumAssetInventory(config, "personal-key", "3.3.5", albumId), { statusCode: 409 });
    reset(); denySecond = true;
    await assert.rejects(collectOrganizationAlbumAssetInventory(config, "personal-key", "3.3.5", albumId), /HTTP 403/);
    reset(); empty = true;
    assert.deepEqual((await collectOrganizationAlbumAssetInventory(config, "personal-key", "3.3.5", albumId)).assets, []);
    assert.equal(assetReads, 0);
    assert.equal(markerReads, 4);
  } finally { globalThis.fetch = originalFetch; }
});

test("enforces the 1000-asset detail limit before reading any asset details", async () => {
  const originalFetch = globalThis.fetch;
  let count = 1000;
  let detailReads = 0;
  const idAt = (index) => `aaaaaaaa-aaaa-4aaa-8aaa-${index.toString(16).padStart(12, "0")}`;
  globalThis.fetch = async (target, init) => {
    const path = String(target);
    if (path.endsWith(`/albums/${albumId}`)) {
      return Response.json({ id: albumId, assetCount: count, updatedAt: "2026-01-01T10:00:00Z" });
    }
    if (path.endsWith("/search/metadata")) {
      const { page } = JSON.parse(init.body);
      const start = (page - 1) * 1000;
      const size = Math.min(1000, count - start);
      return Response.json({ assets: {
        items: Array.from({ length: size }, (_, index) => ({ id: idAt(start + index) })),
        count: size, total: size, nextPage: start + size < count ? String(page + 1) : null
      } });
    }
    detailReads++;
    return Response.json({ id: path.split("/").at(-1), ownerId, originalPath: "/synthetic/photo",
      originalFileName: "photo", libraryId: null, livePhotoVideoId: null,
      updatedAt: "2026-01-01T10:00:00Z", isTrashed: false, isOffline: false });
  };
  try {
    const inventory = await collectOrganizationAlbumAssetInventory(config, "personal-key", "3.3.5", albumId);
    assert.equal(inventory.assets.length, 1000);
    assert.equal(detailReads, 2000);
    count = 1001;
    detailReads = 0;
    await assert.rejects(collectOrganizationAlbumAssetInventory(config, "personal-key", "3.3.5", albumId),
      (error) => error.statusCode === 422 && /1000/.test(error.message));
    assert.equal(detailReads, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("overall cancellation interrupts album collection without returning details", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = async (_target, init) => {
    calls++;
    assert.ok(init.signal instanceof AbortSignal);
    controller.abort(new Error("synthetic cancellation"));
    return Response.json({ id: albumId, assetCount: 0, updatedAt: "2026-01-01T10:00:00Z" });
  };
  try {
    await assert.rejects(collectOrganizationAlbumAssetInventory(config, "key", "3.3.5", albumId, controller.signal),
      /synthetic cancellation/);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test("collects multiple albums deterministically and reads shared asset metadata only once per pass", async () => {
  const secondAlbum = "44444444-4444-4444-8444-444444444444";
  const secondAsset = "55555555-5555-4555-8555-555555555555";
  const originalFetch = globalThis.fetch;
  const assetReads = [];
  let markerReads = 0;
  let changeAfterCollection = false;
  let denySecondAlbum = false;
  globalThis.fetch = async (target, init) => {
    const path = String(target);
    if (path.endsWith("/search/metadata")) {
      const id = JSON.parse(init.body).albumIds[0];
      const ids = id === albumId ? [assetId, secondAsset] : [assetId];
      return Response.json({ assets: { items: ids.map((id) => ({ id })), count: ids.length, total: ids.length, nextPage: null } });
    }
    if (path.includes("/albums/")) {
      const id = path.split("/").at(-1);
      if (denySecondAlbum && id === secondAlbum) return new Response("denied", { status: 403 });
      markerReads++;
      return Response.json({ id, assetCount: id === albumId ? 2 : 1,
        updatedAt: changeAfterCollection && id === albumId && markerReads > 4 ? "2026-01-01T10:01:00Z" : "2026-01-01T10:00:00Z" });
    }
    const id = path.split("/").at(-1);
    assetReads.push(id);
    return Response.json({ id, ownerId, originalPath: `/synthetic/${id}`, originalFileName: "photo",
      libraryId: null, livePhotoVideoId: null, updatedAt: "2026-01-01T10:00:00Z",
      isTrashed: false, isOffline: false });
  };
  try {
    const result = await collectOrganizationMultiAlbumAssetInventory(config, "key", "3.3.5", [secondAlbum, albumId]);
    assert.deepEqual(result.albums.map((item) => item.albumId), [albumId, secondAlbum]);
    assert.deepEqual(result.assets.map((item) => item.id), [assetId, secondAsset]);
    assert.deepEqual(assetReads, [assetId, secondAsset, assetId, secondAsset]);
    markerReads = 0;
    changeAfterCollection = true;
    await assert.rejects(collectOrganizationMultiAlbumAssetInventory(config, "key", "3.3.5", [albumId, secondAlbum]), { statusCode: 409 });
    changeAfterCollection = false;
    denySecondAlbum = true;
    await assert.rejects(collectOrganizationMultiAlbumAssetInventory(config, "key", "3.3.5", [albumId, secondAlbum]), /HTTP 403/);
    assetReads.length = 0;
    for (const ids of [[], [albumId, albumId], [albumId, "bad"], Array(11).fill(albumId)]) {
      await assert.rejects(collectOrganizationMultiAlbumAssetInventory(config, "key", "3.3.5", ids), { statusCode: 400 });
    }
    assert.deepEqual(assetReads, []);
  } finally { globalThis.fetch = originalFetch; }
});
