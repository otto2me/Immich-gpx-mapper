import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { collectOrganizationAlbumSourceEvidence } from "../dist/organization-album-source-evidence.js";

const album = "11111111-1111-4111-8111-111111111111";
const asset = "22222222-2222-4222-8222-222222222222";
const owner = "33333333-3333-4333-8333-333333333333";
const config = { immichApiUrl: "http://immich.test" };
const selection = [{ albumId: album, targetId: "target" }];
const mapping = [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }];

test("rechecks album and asset metadata after fingerprinting and rejects changed observations", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-album-source-"));
  const roots = [{ id: "fixture", label: "Fixture", path: root }];
  const originalFetch = globalThis.fetch;
  let detailReads = 0;
  let albumReads = 0;
  let changeDetail = false;
  let changeAlbum = false;
  globalThis.fetch = async (target) => {
    const url = String(target);
    if (url.endsWith("/search/metadata")) return Response.json({
      assets: { items: [{ id: asset }], count: 1, total: 1, nextPage: null }
    });
    if (url.includes("/albums/")) return Response.json({ id: album, assetCount: 1,
      updatedAt: changeAlbum && ++albumReads > 4 ? "2026-01-02T10:00:00Z" : "2026-01-01T10:00:00Z" });
    detailReads++;
    return Response.json({ id: asset, ownerId: owner,
      originalPath: changeDetail && detailReads > 2 ? "/immich/changed" : "/immich/photo",
      originalFileName: "photo", libraryId: null, livePhotoVideoId: null,
      updatedAt: "2026-01-01T10:00:00Z", isTrashed: false, isOffline: false });
  };
  try {
    await writeFile(join(root, "photo"), "synthetic");
    const result = await collectOrganizationAlbumSourceEvidence(config, "key", "3.3.5", selection, roots, mapping, 9);
    assert.deepEqual(result.fingerprints, [{
      assetId: asset, size: 9, sha256: createHash("sha256").update("synthetic").digest("hex")
    }]);
    assert.equal(detailReads, 3);
    detailReads = 0;
    changeDetail = true;
    await assert.rejects(collectOrganizationAlbumSourceEvidence(config, "key", "3.3.5", selection, roots, mapping, 9),
      { statusCode: 409 });
    changeDetail = false;
    albumReads = 0;
    changeAlbum = true;
    await assert.rejects(collectOrganizationAlbumSourceEvidence(config, "key", "3.3.5", selection, roots, mapping, 9),
      /geändert/);
    await assert.rejects(collectOrganizationAlbumSourceEvidence(config, "key", "3.3.5", selection, roots, mapping, -1),
      /Lesegrenze/);
  } finally {
    globalThis.fetch = originalFetch;
    await rm(root, { recursive: true, force: true });
  }
});
