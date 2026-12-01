import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { link, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { collectOrganizationAlbumFileEvidence } from "../dist/organization-album-file-evidence.js";

test("combines original and sidecar observations and rechecks metadata afterwards", {
  skip: process.platform !== "linux"
}, async () => {
  const album = "11111111-1111-4111-8111-111111111111";
  const asset = "22222222-2222-4222-8222-222222222222";
  const owner = "33333333-3333-4333-8333-333333333333";
  const sidecar = "44444444-4444-4444-8444-444444444444";
  const root = await mkdtemp(join(tmpdir(), "mapper-album-file-"));
  const originalFetch = globalThis.fetch;
  const roots = [{ id: "fixture", label: "Fixture", path: root }];
  const mappings = [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }];
  const config = { immichApiUrl: "http://immich.test" };
  const postgres = { connection: { kind: "socket", directory: "/synthetic/socket" },
    port: 5432, database: "fixture", user: "fixture", passwordFile: "/synthetic/pgpass" };
  const selections = [{ albumId: album, targetId: "target" }];
  let metadataReads = 0;
  let changeMetadata = false;
  let dbReads = 0;
  globalThis.fetch = async (target) => {
    const url = String(target);
    if (url.endsWith("/search/metadata")) return Response.json({
      assets: { items: [{ id: asset }], count: 1, total: 1, nextPage: null }
    });
    if (url.includes("/albums/")) return Response.json({ id: album, assetCount: 1, updatedAt: "2026-01-01T10:00:00Z" });
    metadataReads++;
    return Response.json({ id: asset, ownerId: owner,
      originalPath: changeMetadata && metadataReads > 3 ? "/immich/changed.jpg" : "/immich/photo.jpg",
      originalFileName: "photo.jpg", libraryId: null, livePhotoVideoId: null,
      updatedAt: "2026-01-01T10:00:00Z", isTrashed: false, isOffline: false });
  };
  const read = async () => {
    dbReads++;
    return [{ assetId: asset, original: { id: sidecar, path: "/immich/photo.jpg.xmp" }, edited: null }];
  };
  try {
    await writeFile(join(root, "photo.jpg"), "synthetic");
    await writeFile(join(root, "photo.jpg.xmp"), "synthetic sidecar");
    const result = await collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, read
    );
    assert.equal(dbReads, 3);
    assert.equal(metadataReads, 4);
    assert.deepEqual(result.fingerprints, [{
      assetId: asset, size: 9, sha256: createHash("sha256").update("synthetic").digest("hex")
    }]);
    assert.deepEqual(result.sidecars.observations[0].candidates.map((candidate) => candidate.state), ["occupied", "missing"]);
    assert.deepEqual(result.sidecarFingerprints, [{
      assetId: asset, sidecarId: sidecar, isEdited: false, size: 17,
      sha256: createHash("sha256").update("synthetic sidecar").digest("hex")
    }]);
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 25, [], undefined, read
    ), { statusCode: 422 });
    metadataReads = 0;
    dbReads = 0;
    const changedSidecar = async () => {
      dbReads++;
      return [{ assetId: asset, original: dbReads < 3 ? { id: sidecar, path: "/immich/photo.jpg.xmp" } : null,
        edited: null }];
    };
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, changedSidecar
    ), { statusCode: 409 });
    metadataReads = 0;
    const originalAsSidecar = async () => [{
      assetId: asset, original: { id: sidecar, path: "/immich/photo.jpg" }, edited: null
    }];
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, originalAsSidecar
    ), /denselben zugeordneten Quellpfad/);
    await link(join(root, "photo.jpg"), join(root, "linked.xmp"));
    const linkedSidecar = async () => [{
      assetId: asset, original: { id: sidecar, path: "/immich/linked.xmp" }, edited: null
    }];
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, linkedSidecar
    ), /übereinstimmende Dateisystemidentität/);
    metadataReads = 0;
    changeMetadata = true;
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, read
    ), { statusCode: 409 });
  } finally {
    globalThis.fetch = originalFetch;
    await rm(root, { recursive: true, force: true });
  }
});
