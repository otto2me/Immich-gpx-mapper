import { buildOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { previewFixture, assetId, otherAssetId } from "./organization-preview-fixture.mjs";

export function sourceExclusionPreviews(consistent = false, paired = false) {
  const { inspection, folder } = previewFixture();
  const offline = { ...inspection.evidence.databaseSnapshot.assets[0], id: otherAssetId,
    isOffline: true, originalPath: "/external/offline/unavailable.jpg" };
  inspection.evidence.databaseSnapshot.assets.push(offline);
  inspection.evidence.albums[0].assetIds.push(otherAssetId);
  inspection.evidence.eligibility = {
    ready: true, partial: true,
    assets: [{ assetId, reasons: [], state: "eligible" },
      { assetId: otherAssetId, reasons: ["offline_asset"], state: "skipped" }],
    eligibleAssetIds: [assetId], skippedAssetIds: [otherAssetId], blockedAssetIds: [], skipGroups: [[otherAssetId]]
  };
  if (paired) {
    const videoId = "77777777-7777-4777-8777-777777777777";
    offline.livePhotoVideoId = videoId;
    inspection.evidence.databaseSnapshot.assets.push({ ...offline, id: videoId, type: "VIDEO", livePhotoVideoId: null });
    inspection.evidence.albums[0].assetIds.push(videoId);
    inspection.evidence.eligibility.assets[1].reasons.push("live_photo_counterpart_not_movable");
    inspection.evidence.eligibility.assets.push({ assetId: videoId, state: "skipped",
      reasons: ["offline_asset", "live_photo_counterpart_not_movable"] });
    inspection.evidence.eligibility.skippedAssetIds.push(videoId);
    inspection.evidence.eligibility.skipGroups = [[otherAssetId, videoId].sort()];
  }
  const first = buildOrganizationMovePreview(inspection, folder);
  if (consistent) {
    const second = structuredClone(inspection);
    second.albumId = "88888888-8888-4888-8888-888888888888";
    second.evidence.albums[0].albumId = second.albumId;
    return [first, buildOrganizationMovePreview(second, folder)];
  }
  const secondFixture = previewFixture();
  const second = secondFixture.inspection;
  second.albumId = "88888888-8888-4888-8888-888888888888";
  second.evidence.albums[0].albumId = second.albumId;
  second.evidence.albums[0].assetIds = [otherAssetId];
  second.evidence.databaseSnapshot.assets[0].id = otherAssetId;
  second.evidence.eligibility.assets[0].assetId = otherAssetId;
  second.evidence.eligibility.eligibleAssetIds = [otherAssetId];
  second.evidence.fingerprints[0].assetId = otherAssetId;
  second.evidence.sidecarFingerprints[0].assetId = otherAssetId;
  const newSidecar = "99999999-9999-4999-8999-999999999999";
  second.evidence.sidecarFingerprints[0].sidecarId = newSidecar;
  second.evidence.sidecars.observations[0].references.assetId = otherAssetId;
  second.evidence.sidecars.observations[0].references.original.id = newSidecar;
  for (const file of second.files) {
    file.assetId = otherAssetId;
    file.stepId = file.stepId === `original:${assetId}` ? `original:${otherAssetId}` : `sidecar:${newSidecar}`;
  }
  for (const file of second.result.targets.paths) {
    file.stepId = file.stepId === `original:${assetId}` ? `original:${otherAssetId}` : `sidecar:${newSidecar}`;
  }
  for (const file of second.result.libraryInspection.files) {
    file.assetId = otherAssetId;
    file.stepId = file.stepId === `original:${assetId}` ? `original:${otherAssetId}` : `sidecar:${newSidecar}`;
  }
  return [first, buildOrganizationMovePreview(second, secondFixture.folder)];
}
