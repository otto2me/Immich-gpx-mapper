import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { collectOrganizationAlbumFileEvidence, collectOrganizationAlbumEligibility } from "../dist/organization-album-file-evidence.js";
import { refreshOrganizationSourceExclusions } from "../dist/organization-source-exclusion-refresh.js";
import { buildOrganizationPreviewComparison } from "../dist/organization-preview-comparison.js";
import { collectOrganizationAlbumTargetInspection } from "../dist/organization-album-target-preflight.js";
import { collectOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { inspectOrganizationTargetPreflight } from "../dist/organization-target-preflight.js";
import { isOrganizationMovePreview } from "../dist/organization-preview-store.js";

test("partial evidence fingerprints eligible originals/sidecars, never reads unavailable skips, retains budgets and cannot enter target planning",
  { skip: process.platform !== "linux" }, async () => {
    const root = await mkdtemp(join(tmpdir(), "mapper-source-skip-"));
    const originalFetch = globalThis.fetch;
    const albumId = "11111111-1111-4111-8111-111111111111";
    const activeId = "22222222-2222-4222-8222-222222222222";
    const offlineId = "33333333-3333-4333-8333-333333333333";
    const libraryId = "44444444-4444-4444-8444-444444444444";
    const sidecarId = "55555555-5555-4555-8555-555555555555";
    const ownerId = "66666666-6666-4666-8666-666666666666";
    const roots = [{ id: "fixture", label: "Fixture", path: root }];
    const mappings = [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }];
    const config = { immichApiUrl: "http://synthetic.test", organizationRoots: roots, organizationSourceMappings: mappings };
    const assets = [activeId, offlineId].map((id) => ({
      id, ownerId, libraryId, type: "IMAGE", originalPath: id === activeId ? "/immich/photo.jpg" : "/unmapped/offline.jpg",
      isExternal: true, isOffline: id === offlineId, status: "active", livePhotoVideoId: null,
      checksum: "00", checksumAlgorithm: "sha1", deletedAt: null, isEdited: false, updatedAt: "2026-01-01T10:00:00Z"
    }));
    const readAssets = async () => structuredClone({ assets,
      libraries: [{ id: libraryId, ownerId, importPaths: ["/immich", "/unmapped"], exclusionPatterns: [], deletedAt: null }] });
    const readSidecars = async (_postgres, _version, ids) => {
      assert.deepEqual(ids, [activeId]);
      return [{ assetId: activeId, original: { id: sidecarId, path: "/immich/photo.jpg.xmp" }, edited: null }];
    };
    globalThis.fetch = async (target) => {
      const url = String(target);
      if (url.endsWith("/search/metadata")) return Response.json({
        assets: { items: assets.map(({ id }) => ({ id })), count: 2, total: 2, nextPage: null }
      });
      if (url.includes("/albums/")) return Response.json({ id: albumId, assetCount: 2, updatedAt: "2026-01-01T10:00:00Z" });
      const asset = assets.find(({ id }) => url.endsWith(id));
      assert.ok(asset, url);
      return Response.json({ ...asset, originalFileName: "photo.jpg", isTrashed: false });
    };
    const inspect = (decisions = [], revision, maxBytes = 26) => collectOrganizationAlbumFileEvidence(
      config, {}, "synthetic", "3.3.5", [{ albumId, targetId: "evidence-only" }],
      roots, mappings, maxBytes, [], undefined, readSidecars, readAssets, decisions, revision
    );
    try {
      const metadataOnly = await collectOrganizationAlbumEligibility(config, {}, "synthetic", "3.3.5",
        [{ albumId, targetId: "evidence-only" }], roots, mappings, [], undefined, readAssets);
      assert.deepEqual(metadataOnly.eligibility.eligibleAssetIds, [activeId]);
      assert.equal("fingerprints" in metadataOnly, false);
      await writeFile(join(root, "photo.jpg"), "synthetic");
      await writeFile(join(root, "photo.jpg.xmp"), "synthetic sidecar");
      const initial = await inspect();
      assert.deepEqual(initial.eligibility.skipGroups, [[offlineId]]);
      const decisions = [{ assetId: offlineId, action: "skip", expectedReasons: ["offline_asset"] }];
      const partial = await inspect(decisions, initial.revision);
      assert.equal(partial.revision, initial.revision);
      assert.equal(partial.eligibility.ready, true);
      assert.equal(partial.eligibility.partial, true);
      assert.deepEqual(partial.eligibility.eligibleAssetIds, [activeId]);
      assert.deepEqual(partial.eligibility.skippedAssetIds, [offlineId]);
      assert.equal(partial.fingerprints.length, 1);
      assert.equal(partial.sidecarFingerprints.length, 1);
      assert.equal(partial.fingerprints[0].sha256, createHash("sha256").update("synthetic").digest("hex"));
      await assert.rejects(inspect(decisions, initial.revision, 25), /Lesegrenze/);
      await assert.rejects(collectOrganizationAlbumTargetInspection(config, {}, "synthetic", "3.3.5",
        albumId, { rootId: "fixture", segments: [] }, 26, undefined, async () => partial,
        async () => { throw new Error("Target inspection must not run for partial source evidence"); }), { statusCode: 409 });
      await mkdir(join(root, "target"));
      const sourceSelection = { revision: initial.revision, decisions };
      const inspectAlbum = (cfg, pg, key, version, id, selection, budget, signal, _e, _t, _a, _s, sources) =>
        collectOrganizationAlbumTargetInspection(cfg, pg, key, version, id, selection, budget, signal,
          (cfg, pg, key, version, selections, roots, mappings, maxBytes, choices, signal, _sidecars, _assets, skips, revision) =>
            collectOrganizationAlbumFileEvidence(cfg, pg, key, version, selections, roots, mappings, maxBytes, choices,
              signal, readSidecars, readAssets, skips, revision),
          (...args) => inspectOrganizationTargetPreflight(...args, async () => (await readAssets()).libraries),
          readAssets, readSidecars, sources);
      const preview = await collectOrganizationMovePreview(config, {}, "synthetic", "3.3.5", albumId,
        { rootId: "fixture", segments: ["target"] }, 26, [], undefined, inspectAlbum, undefined, 26, sourceSelection);
      assert.equal(preview.assets.length, 1);
      assert.equal(preview.activeFileCount, 2);
      assert.equal(preview.requiredBytes, "26");
      assert.equal(preview.checksPassed, false);
      assert.deepEqual(preview.sourceExclusions.assets, [{ assetId: offlineId, livePhotoVideoId: null, reasons: ["offline_asset"] }]);
      assert.equal(preview.sourceExclusions.revision, initial.revision);
      assert.equal(preview.filesystem.sources.length, 2);
      assert.ok(isOrganizationMovePreview(preview));
      const counterpart = { ...structuredClone(preview), albumId: "88888888-8888-4888-8888-888888888888" };
      const oldComparison = buildOrganizationPreviewComparison([preview, counterpart]);
      assets[1].isOffline = false;
      await assert.rejects(refreshOrganizationSourceExclusions(config, {}, "synthetic", "3.3.5",
        [preview, counterpart], oldComparison.comparisonId, [offlineId], 260, undefined,
        (...args) => collectOrganizationAlbumEligibility(...args, readAssets),
        async () => { throw new Error("Healed excluded sources must be rejected before any file/target collection"); }), { statusCode: 409 });
      assets[1].isOffline = true;
      const repeated = await collectOrganizationMovePreview(config, {}, "synthetic", "3.3.5", albumId,
        { rootId: "fixture", segments: ["target"] }, 26, [activeId], undefined, inspectAlbum, undefined, 26, sourceSelection);
      assert.equal(repeated.snapshotId, preview.snapshotId);
      assert.equal(repeated.activeFileCount, 0);
      assert.deepEqual(repeated.sourceExclusions, preview.sourceExclusions);
      const reset = await inspect();
      assert.equal(reset.eligibility.partial, false);
      assert.deepEqual(reset.eligibility.blockedAssetIds, [offlineId]);
      assets[1].updatedAt = "2026-01-02T10:00:00Z";
      await rm(join(root, "photo.jpg"));
      await assert.rejects(inspect(decisions, initial.revision), { statusCode: 409 });
    } finally { globalThis.fetch = originalFetch; await rm(root, { recursive: true, force: true }); }
  });
