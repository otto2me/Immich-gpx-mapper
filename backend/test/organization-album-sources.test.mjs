import assert from "node:assert/strict";
import { test } from "node:test";
import { collectOrganizationAlbumSourceAnalysis } from "../dist/organization-album-sources.js";

const album = "11111111-1111-4111-8111-111111111111";
const first = "22222222-2222-4222-8222-222222222222";
const second = "33333333-3333-4333-8333-333333333333";
const owner = "44444444-4444-4444-8444-444444444444";
const config = { immichApiUrl: "http://immich.test" };

test("combines album inventory with a snapshotted mapping and reports exact source collisions", async () => {
  const originalFetch = globalThis.fetch;
  const roots = [{ id: "nas", label: "NAS", path: "/mapped" }];
  const mappings = [{ immichPrefix: "/immich", rootId: "nas", segments: ["library"] }];
  let fetchCount = 0;
  globalThis.fetch = async (target, init) => {
    fetchCount++;
    mappings[0].segments[0] = "changed";
    roots[0].id = "changed";
    assert.equal(new Headers(init.headers).get("x-api-key"), "key");
    const url = String(target);
    if (url.endsWith("/search/metadata")) return Response.json({
      assets: { items: [{ id: first }, { id: second }], count: 2, total: 2, nextPage: null }
    });
    const id = url.split("/").at(-1);
    if (url.includes("/albums/")) return Response.json({ id, assetCount: 2, updatedAt: "2026-01-01T10:00:00Z" });
    return Response.json({ id, ownerId: owner, originalPath: "/immich/photo.jpg", originalFileName: "photo.jpg",
      libraryId: null, livePhotoVideoId: null, updatedAt: "2026-01-01T10:00:00Z", isTrashed: false, isOffline: false });
  };
  try {
    const result = await collectOrganizationAlbumSourceAnalysis(
      config, "key", "3.3.5", [{ albumId: album, targetId: "target" }], roots, mappings
    );
    assert.ok(fetchCount > 0);
    assert.equal(result.analysis.moves.length, 2);
    assert.deepEqual(result.sourceAnalysis.collisions, [{
      rootId: "nas", segments: ["library"], name: "photo.jpg", assetIds: [first, second]
    }]);
    assert.equal(result.sourceAnalysis.sources.length, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test("validates mapping before Immich access and handles empty albums", async () => {
  const originalFetch = globalThis.fetch;
  const roots = [{ id: "nas", label: "NAS", path: "/mapped" }];
  const mappings = [{ immichPrefix: "/immich", rootId: "nas", segments: [] }];
  let fetchCount = 0;
  globalThis.fetch = async (target) => {
    fetchCount++;
    const url = String(target);
    if (url.endsWith("/search/metadata")) return Response.json({
      assets: { items: [], count: 0, total: 0, nextPage: null }
    });
    return Response.json({ id: album, assetCount: 0, updatedAt: "2026-01-01T10:00:00Z" });
  };
  try {
    await assert.rejects(collectOrganizationAlbumSourceAnalysis(
      config, "key", "3.3.5", [{ albumId: album, targetId: "target" }], roots, []
    ));
    assert.equal(fetchCount, 0);
    const result = await collectOrganizationAlbumSourceAnalysis(
      config, "key", "3.3.5", [{ albumId: album, targetId: "target" }], roots, mappings
    );
    assert.deepEqual(result.sourceAnalysis, { sources: [], collisions: [] });
    assert.deepEqual(result.analysis, { moves: [], conflicts: [], skipped: [] });
  } finally { globalThis.fetch = originalFetch; }
});
