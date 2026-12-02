import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sourceExclusionPreviews } from "./organization-exclusion-fixture.mjs";
import { assetId, otherAssetId } from "./organization-preview-fixture.mjs";
import { buildOrganizationPreviewComparison, resolveOrganizationPreviewComparison, collectOrganizationPreviewComparison } from "../dist/organization-preview-comparison.js";
import { isOrganizationMovePreview, saveOrganizationMovePreview, readOrganizationMovePreview } from "../dist/organization-preview-store.js";
import { parseOrganizationSourceSelection } from "../dist/organization-source-exclusions.js";
import { saveOrganizationPlan, readOrganizationPlan } from "../dist/organization-plan-store.js";
import { openDatabase } from "../dist/database.js";
import { testConfig } from "./support.mjs";
import { parseOrganizationMovePreview, parseOrganizationPreviewComparison, parseOrganizationPlan } from "../../frontend/src/lib/api.ts";

const refs = previews => previews.map(preview => ({ albumId: preview.albumId, expectedRevision: preview.revision }));
function resolve(previews, confirmed = []) {
  const comparison = buildOrganizationPreviewComparison(previews);
  const resolution = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [], confirmed);
  assert.deepEqual(parseOrganizationPreviewComparison({ ...comparison, resolution }, refs(previews),
    { expectedComparisonId: comparison.comparisonId, decisions: [], confirmedSourceExclusions: confirmed }).resolution, resolution);
  return { comparison, resolution };
}

test("separates unverified exclusions from file evidence and blocks mixed album inclusion until explicit global confirmation", () => {
  const previews = sourceExclusionPreviews();
  const [partial, active] = previews;
  assert.equal(partial.checksPassed, false);
  assert.equal(partial.requiredBytes, "26");
  assert.equal(partial.assets.length, 1);
  assert.deepEqual(partial.sourceExclusions.assets, [{ assetId: otherAssetId, livePhotoVideoId: null, reasons: ["offline_asset"] }]);
  assert.ok(isOrganizationMovePreview(partial));
  assert.deepEqual(parseOrganizationMovePreview({ preview: partial }, partial.albumId), partial);
  const { comparison, resolution } = resolve(previews);
  assert.equal(comparison.assetCount, 2);
  assert.equal(comparison.assignmentCount, 1);
  assert.deepEqual(comparison.sourceExclusions, [{ assetId: otherAssetId, albumIds: previews.map(p => p.albumId).sort(),
    excludedAlbumIds: [partial.albumId] }]);
  assert.deepEqual(resolution.moves.map(move => move.assetId), [assetId]);
  assert.deepEqual(resolution.skipped, []);
  assert.deepEqual(resolution.confirmedSourceExclusions, []);
  assert.deepEqual(resolution.pendingSourceExclusions, [otherAssetId]);
  assert.equal(resolution.requiredBytes, "26");
  assert.equal(comparison.sourceExclusionsRequireRefresh, true);
  assert.throws(() => resolve(previews, [otherAssetId]), { statusCode: 409 });
  const confirmed = resolve(sourceExclusionPreviews(true), [otherAssetId]).resolution;
  assert.deepEqual(confirmed.pendingSourceExclusions, []);
  assert.deepEqual(confirmed.confirmedSourceExclusions, [otherAssetId]);
  assert.deepEqual(confirmed.moves.map(move => move.assetId), resolution.moves.map(move => move.assetId));
  assert.deepEqual(resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [], []), resolution);
  for (const ids of [[assetId], [otherAssetId, otherAssetId]]) {
    assert.throws(() => resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [], ids), { statusCode: 400 });
  }
  assert.throws(() => resolveOrganizationPreviewComparison(comparison, "f".repeat(64), [], [otherAssetId]), { statusCode: 409 });
  assert.ok(isOrganizationMovePreview(active));
  for (const change of [
    p => { p.sourceExclusions.assets[0].assetId = assetId; },
    p => { p.sourceExclusions.assets[0].reasons = []; },
    p => { p.sourceExclusions.assets[0].reasons = ["unknown"]; },
    p => { p.sourceExclusions.assets[0].livePhotoVideoId = assetId; },
    p => { p.sourceExclusions.revision = "invalid"; },
    p => { p.checksPassed = true; }
  ]) {
    const invalid = structuredClone(partial); change(invalid);
    assert.equal(isOrganizationMovePreview(invalid), false);
    assert.throws(() => parseOrganizationMovePreview({ preview: invalid }, invalid.albumId));
  }
});

test("global source exclusions close selected Live-Photo groups and reject half confirmations", () => {
  const previews = sourceExclusionPreviews();
  // The other album contains a checked photo linked to the excluded source.
  previews[1].assets[0].assetId = "77777777-7777-4777-8777-777777777777";
  previews[1].assets[0].livePhotoVideoId = otherAssetId;
  const comparison = buildOrganizationPreviewComparison(previews);
  assert.deepEqual(comparison.sourceExclusions.map(source => source.assetId), [
    "77777777-7777-4777-8777-777777777777", otherAssetId
  ].sort());
  assert.throws(() => resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [], [otherAssetId]), { statusCode: 400 });
  assert.throws(() => resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [],
    comparison.sourceExclusions.map(source => source.assetId)), { statusCode: 409 });
});

test("comparison rechecks persisted exclusion revisions/reasons on both passes without changing stored preview input", async () => {
  const previews = sourceExclusionPreviews();
  const before = structuredClone(previews);
  const calls = [];
  await collectOrganizationPreviewComparison({}, {}, "synthetic", "3.3.5", previews, 104, undefined, async (...args) => {
    calls.push(args);
    return structuredClone(previews.find(preview => preview.albumId === args[4]));
  });

  assert.equal(calls.length, 4);
  for (const call of [calls[0], calls[2]]) assert.deepEqual(call[12], {
    revision: previews[0].sourceExclusions.revision,
    decisions: [{ assetId: otherAssetId, action: "skip", expectedReasons: ["offline_asset"] }]
  });
  assert.equal(calls[1][12], undefined);
  assert.deepEqual(previews, before);
});

test("valid excluded Live-Photo previews retain both source members through validation and confirmation", () => {
    const previews = sourceExclusionPreviews(true, true);
    for (const preview of previews) {
      assert.ok(isOrganizationMovePreview(preview));
      assert.deepEqual(parseOrganizationMovePreview({ preview }, preview.albumId), preview);
    }
    const comparison = buildOrganizationPreviewComparison(previews);
    const ids = comparison.sourceExclusions.map(source => source.assetId);
    assert.equal(ids.length, 2);
    assert.equal(comparison.sourceExclusionsRequireRefresh, undefined);
    assert.throws(() => resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [], [otherAssetId]), { statusCode: 400 });
    const { resolution } = resolve(previews, ids);
    assert.deepEqual(resolution.confirmedSourceExclusions, ids);
    assert.equal(resolution.requiredBytes, "26");
    assert.equal(resolution.fileCount, 2);
});

test("comparison limits count unchecked source entries in addition to original and sidecar assignments", () => {
    const previews = Array.from({ length: 10 }, (_, index) => {
      const preview = sourceExclusionPreviews(true)[0];
      preview.albumId = `${String(index + 10).padStart(8, "0")}-1111-4111-8111-111111111111`;
      preview.sourceExclusions.assets = Array.from({ length: 98 }, (_, n) => ({
        assetId: `${String(n + 100).padStart(8, "0")}-1111-4111-8111-111111111111`,
        livePhotoVideoId: null, reasons: ["offline_asset"]
      }));
      return preview;
    });
    const comparison = buildOrganizationPreviewComparison(previews);
    assert.deepEqual(parseOrganizationPreviewComparison(comparison, refs(previews)), comparison);
    previews[9].sourceExclusions.assets.push({ assetId: otherAssetId, livePhotoVideoId: null, reasons: ["offline_asset"] });
    assert.throws(() => buildOrganizationPreviewComparison(previews), /Ungültige/);
    assert.throws(() => parseOrganizationPreviewComparison({ ...comparison, previews }, refs(previews)), /Ungültige/);
});

test("encrypted previews and plans roundtrip explicit exclusion confirmations and reject forged summaries", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-exclusion-plan-"));
  const database = await openDatabase(testConfig(root));
  const key = Buffer.alloc(32, 3);
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const previews = sourceExclusionPreviews(true);
    for (const preview of previews) {
      saveOrganizationMovePreview(database, key, "admin", preview, null);
      assert.deepEqual(readOrganizationMovePreview(database, key, "admin", preview.albumId), preview);
    }
    const { comparison, resolution } = resolve(previews);
    const pending = saveOrganizationPlan(database, key, "admin", comparison, resolution, null);
    assert.deepEqual(readOrganizationPlan(database, key, "admin", pending.planId), pending);
    const confirmed = resolve(previews, [otherAssetId]).resolution;
    const plan = saveOrganizationPlan(database, key, "admin", comparison, confirmed, pending.revision);
    assert.deepEqual(parseOrganizationPlan({ plan }, previews.map(p => p.albumId)), plan);
    assert.deepEqual(readOrganizationPlan(database, key, "admin", plan.planId), plan);
    for (const change of [
      r => { delete r.pendingSourceExclusions; }, r => { r.confirmedSourceExclusions = []; },
      r => { r.pendingSourceExclusions = [otherAssetId]; }, r => { r.requiredBytes = "52"; }
    ]) {
      const invalid = structuredClone(confirmed); change(invalid);
      assert.throws(() => saveOrganizationPlan(database, key, "admin", comparison, invalid, plan.revision));
      assert.throws(() => parseOrganizationPreviewComparison({ ...comparison, resolution: invalid }, refs(previews),
        { expectedComparisonId: comparison.comparisonId, decisions: [], confirmedSourceExclusions: [otherAssetId] }));
    }
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("source exclusion selection input is bounded and accepts only known reason-bound skips", () => {
  const selection = { revision: "a".repeat(64), decisions: [{ assetId: otherAssetId, action: "skip", expectedReasons: ["offline_asset"] }] };
  assert.deepEqual(parseOrganizationSourceSelection(selection), selection);
  for (const invalid of [null, {}, { ...selection, revision: null }, { ...selection, decisions: [] },
    { ...selection, decisions: [...selection.decisions, ...selection.decisions] },
    { ...selection, decisions: [{ ...selection.decisions[0], expectedReasons: ["future"] }] },
    { ...selection, force: true }]) assert.throws(() => parseOrganizationSourceSelection(invalid), { statusCode: 400 });
});
