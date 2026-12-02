import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { link, mkdir, mkdtemp, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { collectOrganizationAlbumFileEvidence } from "../dist/organization-album-file-evidence.js";
import { collectOrganizationAlbumTargetPreflight, collectOrganizationAlbumTargetInspection } from "../dist/organization-album-target-preflight.js";
import { inspectOrganizationTargetPreflight } from "../dist/organization-target-preflight.js";
import { collectOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { organizationFilesystemIdentityId, organizationFilesystemDeviceId } from "../dist/organization-directory-identity.js";

for (const external of [false, true]) {
test(`combines ${external ? "external" : "internal"} original and sidecar observations and rechecks metadata afterwards`, {
  skip: process.platform !== "linux"
}, async () => {
  const album = "11111111-1111-4111-8111-111111111111";
  const asset = "22222222-2222-4222-8222-222222222222";
  const owner = "33333333-3333-4333-8333-333333333333";
  const sidecar = "44444444-4444-4444-8444-444444444444";
  const libraryId = external ? "55555555-5555-4555-8555-555555555555" : null;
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
      originalFileName: "photo.jpg", libraryId, livePhotoVideoId: null,
      updatedAt: "2026-01-01T10:00:00Z", isTrashed: false, isOffline: false });
  };
  const read = async () => {
    dbReads++;
    return [{ assetId: asset, original: { id: sidecar, path: "/immich/photo.jpg.xmp" }, edited: null }];
  };
  const assetSnapshot = async () => ({
    assets: [{
      id: asset, ownerId: owner, type: "IMAGE", originalPath: "/immich/photo.jpg",
      checksum: "00", checksumAlgorithm: "sha1", libraryId, isExternal: external,
      deletedAt: null, isOffline: false, status: "active", livePhotoVideoId: null,
      isEdited: false, updatedAt: "2026-01-01T10:00:00Z"
    }],
    libraries: external ? [{ id: libraryId, ownerId: owner, importPaths: ["/immich"],
      exclusionPatterns: [], deletedAt: null }] : []
  });
  try {
    await writeFile(join(root, "photo.jpg"), "synthetic");
    await writeFile(join(root, "photo.jpg.xmp"), "synthetic sidecar");
    const result = await collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, read, assetSnapshot
    );
    assert.equal(dbReads, 3);
    assert.equal(metadataReads, 4);
    assert.equal(result.databaseSnapshot.assets[0].id, asset);
    assert.deepEqual(result.eligibility.eligibleAssetIds, [asset]);
    assert.equal(result.eligibility.ready, true);
    const identity = async (path) => {
      const file = await stat(path, { bigint: true });
      return organizationFilesystemIdentityId({ device: file.dev, inode: file.ino });
    };
    const parentId = await identity(root);
    assert.deepEqual(result.fingerprints, [{
      assetId: asset, size: 9, sha256: createHash("sha256").update("synthetic").digest("hex"),
      identity: { fileId: await identity(join(root, "photo.jpg")), parentId }
    }]);
    assert.deepEqual(result.sidecars.observations[0].candidates.map((candidate) => candidate.state), ["occupied", "missing"]);
    assert.deepEqual(result.sidecarFingerprints, [{
      assetId: asset, sidecarId: sidecar, isEdited: false, size: 17,
      sha256: createHash("sha256").update("synthetic sidecar").digest("hex"),
      identity: { fileId: await identity(join(root, "photo.jpg.xmp")), parentId }
    }]);
    if (external) {
      await mkdir(join(root, "album"));
      const targetConfig = { ...config, organizationRoots: roots, organizationSourceMappings: mappings };
      const inspect = (...args) => inspectOrganizationTargetPreflight(...args,
        async () => (await assetSnapshot()).libraries);
      const targetCheck = (snapshot = assetSnapshot, sidecarReader = read, source = result) =>
        collectOrganizationAlbumTargetPreflight(
          targetConfig, postgres, "key", "3.3.5", album, { rootId: "fixture", segments: ["album"] },
          26, undefined, async () => source, inspect, snapshot, sidecarReader
        );
      const preflight = await targetCheck();
      assert.equal(preflight.checksPassed, true);
      await assert.rejects(targetCheck(assetSnapshot, read, {
        ...result, eligibility: { ...result.eligibility, ready: true, partial: true }
      }), { statusCode: 409 });
      assert.equal(preflight.fileCount, 2);
      assert.ok(!JSON.stringify(preflight).includes(root));
      assert.ok(!JSON.stringify(preflight).includes("/immich"));
      const collectPreview = (skipped = []) => collectOrganizationMovePreview(
        targetConfig, postgres, "key", "3.3.5", album, { rootId: "fixture", segments: ["album"] },
        26, skipped, undefined, (...args) => collectOrganizationAlbumTargetInspection(
          ...args, async () => result, inspect, assetSnapshot, read
        )
      );
      const preview = await collectPreview();
      assert.equal(preview.checksPassed, true);
      assert.equal(preview.requiredBytes, "26");
      assert.equal(preview.activeFileCount, 2);
      assert.equal(preview.filesystem.targetId, await identity(join(root, "album")));
      assert.equal(preview.filesystem.targetDeviceId, organizationFilesystemDeviceId((await stat(join(root, "album"), { bigint: true })).dev));
      assert.equal(preview.filesystem.sources.length, 2);
      assert.equal(preview.filesystem.sources[0].fileId, result.fingerprints[0].identity.fileId);
      assert.equal(preview.assets[0].files[0].sourcePath, "/immich/photo.jpg");
      assert.equal(preview.assets[0].files[0].targetPath, "/immich/album/photo.jpg");
      assert.equal(preview.assets[0].files[0].sha256, result.fingerprints[0].sha256);
      assert.equal((await collectPreview()).revision, preview.revision);
      const skippedPreview = await collectPreview([asset]);
      assert.equal(skippedPreview.snapshotId, preview.snapshotId);
      assert.equal(skippedPreview.activeFileCount, 0);
      assert.equal(skippedPreview.checksPassed, false);
      assert.ok(!JSON.stringify(preview).includes(root));
      await assert.rejects(targetCheck(async () => ({
        ...(await assetSnapshot()), assets: [{ ...(await assetSnapshot()).assets[0], checksum: "ff" }]
      })), { statusCode: 409 });
      await assert.rejects(targetCheck(assetSnapshot, async () => [
        { assetId: asset, original: null, edited: null }
      ]), { statusCode: 409 });
      await assert.rejects(targetCheck(assetSnapshot, read, {
        ...result, eligibility: { ...result.eligibility, ready: false }
      }), { statusCode: 409 });
      const blocked = await collectOrganizationAlbumFileEvidence(
        config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, async () => [],
        async () => ({ ...(await assetSnapshot()), libraries: [] })
      );
      assert.equal(blocked.eligibility.ready, false);
      assert.deepEqual(blocked.eligibility.assets[0].reasons, ["external_library_unavailable"]);
      assert.deepEqual(blocked.fingerprints, []);
      assert.deepEqual(blocked.sidecarFingerprints, []);
      await assert.rejects(collectOrganizationAlbumFileEvidence(
        config, postgres, "key", "3.3.5", selections, roots,
        [{ immichPrefix: "/not-mapped", rootId: "fixture", segments: [] }],
        26, [], undefined, read, assetSnapshot
      ), /Zuordnung/);
      let snapshotReads = 0;
      await assert.rejects(collectOrganizationAlbumFileEvidence(
        config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, read,
        async () => {
          const current = await assetSnapshot();
          if (++snapshotReads === 2) current.libraries[0].importPaths = ["/changed"];
          return current;
        }
      ), { statusCode: 409 });
    }
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 25, [], undefined, read, assetSnapshot
    ), { statusCode: 422 });
    metadataReads = 0;
    dbReads = 0;
    const changedSidecar = async () => {
      dbReads++;
      return [{ assetId: asset, original: dbReads < 3 ? { id: sidecar, path: "/immich/photo.jpg.xmp" } : null,
        edited: null }];
    };
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, changedSidecar, assetSnapshot
    ), { statusCode: 409 });
    metadataReads = 0;
    const originalAsSidecar = async () => [{
      assetId: asset, original: { id: sidecar, path: "/immich/photo.jpg" }, edited: null
    }];
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, originalAsSidecar, assetSnapshot
    ), /denselben zugeordneten Quellpfad/);
    await link(join(root, "photo.jpg"), join(root, "linked.xmp"));
    const linkedSidecar = async () => [{
      assetId: asset, original: { id: sidecar, path: "/immich/linked.xmp" }, edited: null
    }];
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, linkedSidecar, assetSnapshot
    ), /übereinstimmende Dateisystemidentität/);
    metadataReads = 0;
    changeMetadata = true;
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, read, assetSnapshot
    ), { statusCode: 409 });
    changeMetadata = false;
    metadataReads = 0;
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, read,
      async () => ({ assets: [{ ...(await assetSnapshot()).assets[0], originalPath: "/immich/db-mismatch.jpg" }], libraries: [] })
    ), { statusCode: 409 });
    let assetSnapshotReads = 0;
    await assert.rejects(collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", selections, roots, mappings, 26, [], undefined, read,
      async () => {
        const current = await assetSnapshot();
        if (++assetSnapshotReads === 2) current.assets[0].checksum = "ff";
        return current;
      }
    ), { statusCode: 409 });
  } finally {
    globalThis.fetch = originalFetch;
    await rm(root, { recursive: true, force: true });
  }
});
}

test("reports an offline asset before attempting to fingerprint its unavailable original", async () => {
  let updatedAt = "2026-01-01T10:00:00Z";
  const album = "11111111-1111-4111-8111-111111111111";
  const asset = "22222222-2222-4222-8222-222222222222";
  const owner = "33333333-3333-4333-8333-333333333333";
  const root = await mkdtemp(join(tmpdir(), "mapper-offline-asset-"));
  const originalFetch = globalThis.fetch;
  const roots = [{ id: "fixture", label: "Fixture", path: root }];
  const mappings = [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }];
  const config = { immichApiUrl: "http://immich.test" };
  const postgres = { connection: { kind: "socket", directory: "/synthetic/socket" },
    port: 5432, database: "fixture", user: "fixture", passwordFile: "/synthetic/pgpass" };
  globalThis.fetch = async (target) => {
    const url = String(target);
    if (url.endsWith("/search/metadata")) return Response.json({
      assets: { items: [{ id: asset }], count: 1, total: 1, nextPage: null }
    });
    if (url.includes("/albums/")) return Response.json({ id: album, assetCount: 1, updatedAt: "2026-01-01T10:00:00Z" });
    return Response.json({ id: asset, ownerId: owner, originalPath: "/not-mapped/offline.jpg",
      originalFileName: "offline.jpg", libraryId: null, livePhotoVideoId: null,
      updatedAt, isTrashed: false, isOffline: true });
  };
  const assetSnapshot = async () => ({
    assets: [{
      id: asset, ownerId: owner, type: "IMAGE", originalPath: "/not-mapped/offline.jpg",
      checksum: "00", checksumAlgorithm: "sha1", libraryId: null, isExternal: false,
      deletedAt: null, isOffline: true, status: "active", livePhotoVideoId: null,
      isEdited: false, updatedAt
    }],
    libraries: []
  });
  try {
    const result = await collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", [{ albumId: album, targetId: "target" }],
      roots, mappings, 0, [], undefined,
      async (_config, _version, assetIds) => assetIds.map((assetId) => ({
        assetId, original: null, edited: null
      })), assetSnapshot
    );
    assert.deepEqual(result.eligibility.blockedAssetIds, [asset]);
    assert.deepEqual(result.eligibility.assets[0].reasons, ["offline_asset"]);
    assert.equal(result.eligibility.ready, false);
    assert.deepEqual(result.fingerprints, []);
    assert.match(result.revision, /^[0-9a-f]{64}$/);
    const decisions = [{ assetId: asset, action: "skip", expectedReasons: ["offline_asset"] }];
    const inspect = (choices, revision) => collectOrganizationAlbumFileEvidence(
      config, postgres, "key", "3.3.5", [{ albumId: album, targetId: "target" }],
      roots, mappings, 0, [], undefined,
      async (_config, _version, assetIds) => {
        assert.deepEqual(assetIds, []);
        return [];
      }, assetSnapshot, choices, revision
    );
    const skipped = await inspect(decisions, result.revision);
    assert.equal(skipped.revision, result.revision);
    assert.equal(skipped.eligibility.ready, true);
    assert.equal(skipped.eligibility.partial, true);
    assert.deepEqual(skipped.eligibility.skipGroups, [[asset]]);
    assert.deepEqual(skipped.fingerprints, []);
    assert.deepEqual(skipped.sidecarFingerprints, []);
    await assert.rejects(inspect(decisions), { statusCode: 409 });
    await assert.rejects(inspect([{ ...decisions[0], expectedReasons: ["trashed_asset"] }], result.revision), { statusCode: 409 });
    updatedAt = "2026-01-02T10:00:00Z";
    await assert.rejects(inspect(decisions, result.revision), { statusCode: 409 });
    const refreshed = await inspect([], undefined);
    assert.notEqual(refreshed.revision, result.revision);
  } finally {
    globalThis.fetch = originalFetch;
    await rm(root, { recursive: true, force: true });
  }
});
