import assert from "node:assert/strict";
import { test } from "node:test";
import { api, parseOrganizationAlbumFileEvidence, organizationEvidenceSkipDecisions } from "../../frontend/src/lib/api.ts";

const albumId = "11111111-1111-4111-8111-111111111111";
const photo = "22222222-2222-4222-8222-222222222222";
const video = "33333333-3333-4333-8333-333333333333";
function fixture(skipped = false) {
  return {
    albumId, revision: "a".repeat(64), immichVersion: "3.3.5", schemaChecked: "asset_file, asset, library",
    maxBytes: 50_000_000_000, ready: skipped, partial: skipped, skipGroups: [[photo, video]],
    eligibility: [
      { assetId: photo, reasons: ["live_photo_counterpart_not_movable"], state: skipped ? "skipped" : "blocked" },
      { assetId: video, reasons: ["offline_asset", "live_photo_counterpart_not_movable"], state: skipped ? "skipped" : "blocked" }
    ],
    counts: { assets: 2, eligible: 0, blocked: skipped ? 0 : 2, skipped: skipped ? 2 : 0,
      originals: 0, originalBytes: 0, sidecars: 0, sidecarBytes: 0 }
  };
}

test("source evidence parser binds complete skip groups and reasons without treating an empty partial check as a move plan", () => {
  for (const skipped of [false, true]) assert.deepEqual(parseOrganizationAlbumFileEvidence(fixture(skipped), albumId), fixture(skipped));
  const evidence = fixture();
  assert.deepEqual(organizationEvidenceSkipDecisions(evidence, [video, photo]), [
    { assetId: photo, action: "skip", expectedReasons: evidence.eligibility[0].reasons },
    { assetId: video, action: "skip", expectedReasons: evidence.eligibility[1].reasons }
  ]);
  for (const ids of [[photo], [video], [photo, photo], [albumId]]) {
    assert.throws(() => organizationEvidenceSkipDecisions(evidence, ids), /Ungültige/);
  }
  for (const change of [
    value => { delete value.revision; }, value => { value.revision = "invalid"; },
    value => { value.skipGroups = []; }, value => { value.skipGroups = [[photo, photo], [video]]; },
    value => { value.skipGroups = [[photo], [albumId]]; },
    value => { value.eligibility[0].reasons = []; },
    value => { value.eligibility[0].reasons.push(value.eligibility[0].reasons[0]); },
    value => { value.eligibility[0].state = "skipped"; value.counts.skipped = 1; value.counts.blocked = 1; value.partial = true; }
  ]) {
    const invalid = fixture();
    change(invalid);
    assert.throws(() => parseOrganizationAlbumFileEvidence(invalid, albumId), /Ungültige|Inkonsistente|aufgeteilt/);
  }
});

test("source evidence adapter binds exact revision, reasons and skips and rejects stale or success-shaped responses", async () => {
  const originalFetch = globalThis.fetch;
  const evidence = fixture();
  const requests = [];
  let output = fixture();
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    return Response.json(output);
  };
  try {
    assert.deepEqual(await api.organizationAlbumFileEvidence(albumId), evidence);
    assert.equal(requests[0].init.body, undefined);
    output = fixture(true);
    assert.deepEqual(await api.organizationAlbumFileEvidence(albumId, { evidence, skippedAssetIds: [video, photo] }), output);
    assert.deepEqual(JSON.parse(requests[1].init.body), {
      expectedRevision: evidence.revision, decisions: organizationEvidenceSkipDecisions(evidence, [photo, video])
    });
    output = fixture();
    await assert.rejects(api.organizationAlbumFileEvidence(albumId, { evidence, skippedAssetIds: [photo, video] }), /passt nicht/);
    output = fixture(true);
    await assert.rejects(api.organizationAlbumFileEvidence(albumId), /passt nicht/);
    output.eligibility[0].reasons = ["offline_asset"];
    await assert.rejects(api.organizationAlbumFileEvidence(albumId, { evidence, skippedAssetIds: [photo, video] }), /passt nicht/);
    output = fixture(true);
    output.revision = "b".repeat(64);
    await assert.rejects(api.organizationAlbumFileEvidence(albumId, { evidence, skippedAssetIds: [photo, video] }), /passt nicht/);
    const calls = requests.length;
    await assert.rejects(api.organizationAlbumFileEvidence(video, { evidence, skippedAssetIds: [] }), /anderen Album/);
    await assert.rejects(api.organizationAlbumFileEvidence(albumId, { evidence, skippedAssetIds: [photo] }), /aufgeteilte/);
    assert.equal(requests.length, calls);
    globalThis.fetch = async () => Response.json({ message: "Quell-Evidenz geändert" }, { status: 409 });
    await assert.rejects(api.organizationAlbumFileEvidence(albumId, { evidence, skippedAssetIds: [] }), /Quell-Evidenz geändert/);
  } finally { globalThis.fetch = originalFetch; }
});
