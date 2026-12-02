export const albumId = "11111111-1111-4111-8111-111111111111";
export const assetId = "22222222-2222-4222-8222-222222222222";
export const otherAssetId = "33333333-3333-4333-8333-333333333333";
export const ownerId = "44444444-4444-4444-8444-444444444444";
export const libraryId = "55555555-5555-4555-8555-555555555555";
export const sidecarId = "66666666-6666-4666-8666-666666666666";
export const selection = { rootId: "fixture", segments: ["target"] };

export function previewFixture() {
  const asset = { id: assetId, ownerId, type: "IMAGE", originalPath: "/external/a/photo.jpg", libraryId,
    isExternal: true, livePhotoVideoId: null, checksum: "00", checksumAlgorithm: "sha1", deletedAt: null,
    isOffline: false, status: "active", isEdited: false, updatedAt: "2026-01-01T00:00:00Z" };
  const library = { id: libraryId, ownerId, importPaths: ["/external"], exclusionPatterns: [], deletedAt: null };
  const files = [
    { stepId: `original:${assetId}`, assetId, targetDirectoryId: "target", name: "photo.jpg" },
    { stepId: `sidecar:${sidecarId}`, assetId, targetDirectoryId: "target", name: "photo.jpg.xmp" }
  ];
  const inspection = {
    albumId, selection: structuredClone(selection), files,
    evidence: {
      revision: "f".repeat(64),
      eligibility: { ready: true, partial: false, assets: [{ assetId, reasons: [], state: "eligible" }],
        eligibleAssetIds: [assetId], blockedAssetIds: [], skippedAssetIds: [], skipGroups: [] },
      albums: [{ albumId, updatedAt: "2026-01-01T00:00:00Z", assetIds: [assetId] }],
      databaseSnapshot: { assets: [asset], libraries: [library] },
      fingerprints: [{ assetId, size: 9, sha256: "a".repeat(64) }],
      sidecarFingerprints: [{ assetId, sidecarId, isEdited: false, size: 17, sha256: "b".repeat(64) }],
      sidecars: { observations: [{ references: {
        assetId, original: { id: sidecarId, path: "/external/a/photo.jpg.xmp" }, edited: null
      } }] }
    },
    result: {
      checksPassed: true, libraries: [library],
      targets: { plannedCollisions: [], occupiedTargets: [],
        paths: files.map((file) => ({ stepId: file.stepId, immichPath: `/external/target/${file.name}` })) },
      libraryInspection: { ready: true, files: files.map((file) => ({
        stepId: file.stepId, assetId, libraryId, reasons: []
      })) }
    }
  };
  const folder = { identity: { device: 1n, inode: 2n, mountId: "3" }, availableBytes: "26" };
  return { inspection, folder };
}
