import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeOrganizationAssetEligibility, validateOrganizationLivePhotoAssignments
} from "../dist/organization-asset-eligibility.js";

const imageId = "11111111-1111-4111-8111-111111111111";
const videoId = "22222222-2222-4222-8222-222222222222";
const extraId = "33333333-3333-4333-8333-333333333333";
const ownerId = "44444444-4444-4444-8444-444444444444";
const libraryId = "55555555-5555-4555-8555-555555555555";
const library = { id: libraryId, ownerId, importPaths: ["/synthetic"], exclusionPatterns: [], deletedAt: null };
const common = {
  ownerId, type: "IMAGE", originalPath: "/synthetic/photo.jpg", checksum: "00",
  checksumAlgorithm: "sha1", libraryId: null, isExternal: false, deletedAt: null,
  isOffline: false, status: "active", livePhotoVideoId: null, isEdited: false,
  updatedAt: "2026-01-01T10:00:00Z"
};
const photo = { ...common, id: imageId, livePhotoVideoId: videoId };
const video = { ...common, id: videoId, type: "VIDEO", originalPath: "/synthetic/photo.mov" };

test("blocks unsafe assets by default and permits only explicit, reason-bound skips", () => {
  const external = { ...common, id: extraId, isExternal: true };
  const blocked = analyzeOrganizationAssetEligibility([commonAsset(), external]);
  assert.equal(blocked.ready, false);
  assert.equal(blocked.partial, false);
  assert.deepEqual(blocked.blockedAssetIds, [extraId]);
  assert.deepEqual(blocked.skipGroups, [[extraId]]);
  const reasons = blocked.assets.find((asset) => asset.assetId === extraId).reasons;
  assert.deepEqual(reasons, ["external_library_unavailable"]);
  const skipped = analyzeOrganizationAssetEligibility([commonAsset(), external], [
    { assetId: extraId, action: "skip", expectedReasons: reasons }
  ]);
  assert.equal(skipped.ready, true);
  assert.equal(skipped.partial, true);
  assert.deepEqual(skipped.eligibleAssetIds, [imageId]);
  assert.deepEqual(skipped.skippedAssetIds, [extraId]);
  assert.throws(() => analyzeOrganizationAssetEligibility([commonAsset(), external], [
    { assetId: extraId, action: "skip", expectedReasons: ["offline_asset"] }
  ]), /passt nicht mehr/);
});

test("accepts active external assets only inside a live library owned by the asset owner", () => {
  const asset = { ...commonAsset(), isExternal: true, libraryId };
  const accepted = analyzeOrganizationAssetEligibility([asset], [], [library]);
  assert.equal(accepted.ready, true);
  assert.deepEqual(accepted.eligibleAssetIds, [imageId]);
  const cases = [
    [{ ...asset, libraryId: null }, library, "external_library_unavailable"],
    [asset, { ...library, deletedAt: "2026-01-01T00:00:00Z" }, "external_library_unavailable"],
    [asset, { ...library, ownerId: extraId }, "external_library_owner_mismatch"],
    [asset, { ...library, importPaths: [] }, "external_source_outside_library"],
    [asset, { ...library, importPaths: ["/synthetic-other"] }, "external_source_outside_library"],
    [asset, { ...library, importPaths: ["/synthetic/"] }, "external_source_outside_library"],
    [asset, { ...library, importPaths: ["/synthetic", "/invalid/../path"] }, "external_source_outside_library"],
    [{ ...asset, originalPath: "/synthetic/../outside.jpg" }, library, "external_source_outside_library"],
    [{ ...asset, originalPath: "/synthetic-sibling/photo.jpg" }, library, "external_source_outside_library"],
    [{ ...asset, originalPath: "/synthetic" }, library, "external_source_outside_library"],
    [{ ...asset, isOffline: true }, library, "offline_asset"],
    [{ ...asset, status: "trashed" }, library, "trashed_asset"]
  ];
  for (const [candidate, candidateLibrary, reason] of cases) {
    const result = analyzeOrganizationAssetEligibility([candidate], [], [candidateLibrary]);
    assert.equal(result.ready, false);
    assert.ok(result.assets[0].reasons.includes(reason), reason);
  }
  assert.throws(() => analyzeOrganizationAssetEligibility([asset], [], [library, library]), /Ungültige/);
});

test("blocks deleted, offline, unknown-state, unknown-type and incomplete live-photo assets", () => {
  const cases = [
    [{ ...common, id: imageId, status: "deleted", deletedAt: "2026-01-01T00:00:00Z" }, "deleted_asset"],
    [{ ...common, id: imageId, isOffline: true }, "offline_asset"],
    [{ ...common, id: imageId, status: "future-status" }, "unknown_asset_status"],
    [{ ...common, id: imageId, type: "FUTURE" }, "unsupported_asset_type"],
    [photo, "live_photo_counterpart_not_selected"]
  ];
  for (const [asset, reason] of cases) {
    const result = analyzeOrganizationAssetEligibility([asset]);
    assert.equal(result.ready, false);
    assert.ok(result.assets[0].reasons.includes(reason));
  }
});

test("requires explicit skip of both selected live-photo assets when either is unsafe", () => {
  const offlineVideo = { ...video, isOffline: true };
  const result = analyzeOrganizationAssetEligibility([photo, offlineVideo]);
  assert.equal(result.ready, false);
  assert.deepEqual(result.skipGroups, [[imageId, videoId]]);
  const photoReasons = result.assets.find((asset) => asset.assetId === imageId).reasons;
  const videoReasons = result.assets.find((asset) => asset.assetId === videoId).reasons;
  assert.ok(photoReasons.includes("live_photo_counterpart_not_movable"));
  assert.ok(videoReasons.includes("offline_asset"));
  assert.throws(() => analyzeOrganizationAssetEligibility([photo, offlineVideo], [
    { assetId: imageId, action: "skip", expectedReasons: photoReasons }
  ]), /gemeinsam übersprungen/);
  const skipped = analyzeOrganizationAssetEligibility([photo, offlineVideo], [
    { assetId: imageId, action: "skip", expectedReasons: photoReasons },
    { assetId: videoId, action: "skip", expectedReasons: videoReasons }
  ]);
  assert.equal(skipped.ready, true);
  assert.equal(skipped.partial, true);
  assert.deepEqual(skipped.skippedAssetIds, [imageId, videoId]);
  assert.deepEqual(skipped.skipGroups, [[imageId, videoId]]);
});

test("requires live-photo pairs to move together to one target or be skipped together", () => {
  assert.doesNotThrow(() => validateOrganizationLivePhotoAssignments(
    [photo, video], [{ assetId: imageId, targetId: "target" }, { assetId: videoId, targetId: "target" }], []
  ));
  assert.throws(() => validateOrganizationLivePhotoAssignments(
    [photo, video], [{ assetId: imageId, targetId: "one" }, { assetId: videoId, targetId: "two" }], []
  ), /selben Ziel/);
  assert.throws(() => validateOrganizationLivePhotoAssignments(
    [photo, video], [{ assetId: imageId, targetId: "target" }], [videoId]
  ), /gemeinsam übersprungen/);
  assert.doesNotThrow(() => validateOrganizationLivePhotoAssignments([photo, video], [], [imageId, videoId]));
  assert.throws(() => validateOrganizationLivePhotoAssignments([photo], [{ assetId: imageId, targetId: "target" }], []),
    /nicht im Move-Plan/);
  assert.doesNotThrow(() => validateOrganizationLivePhotoAssignments([photo], [], [imageId]));
});

function commonAsset() {
  return { ...common, id: imageId };
}
