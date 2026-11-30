import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeAssetAssignments } from "../dist/organization-conflicts.js";

const assignments = [
  { assetId: "asset-b", albumId: "album-2", targetId: "target-2" },
  { assetId: "asset-a", albumId: "album-1", targetId: "target-1" },
  { assetId: "asset-b", albumId: "album-1", targetId: "target-1" },
  { assetId: "asset-a", albumId: "album-3", targetId: "target-1" },
  { assetId: "asset-a", albumId: "album-1", targetId: "target-1" }
];

test("duplicate assignments deduplicate and different targets remain explicit conflicts", () => {
  const result = analyzeAssetAssignments(assignments);
  assert.deepEqual(result, {
    moves: [{ assetId: "asset-a", targetId: "target-1", albumIds: ["album-1", "album-3"] }],
    conflicts: [{ assetId: "asset-b", targets: [
      { targetId: "target-1", albumIds: ["album-1"] },
      { targetId: "target-2", albumIds: ["album-2"] }
    ] }],
    skipped: []
  });
  assert.deepEqual(analyzeAssetAssignments([...assignments].reverse()), result);
  assert.deepEqual(analyzeAssetAssignments([]), { moves: [], conflicts: [], skipped: [] });
});

test("explicit decisions select an offered target or skip without dropping album associations", () => {
  const moved = analyzeAssetAssignments(assignments, [{ assetId: "asset-b", action: "move", targetId: "target-2" }]);
  assert.deepEqual(moved.moves[1], { assetId: "asset-b", targetId: "target-2", albumIds: ["album-1", "album-2"] });
  assert.deepEqual(moved.conflicts, []);
  const skipped = analyzeAssetAssignments(assignments, [{ assetId: "asset-b", action: "skip" }]);
  assert.deepEqual(skipped.skipped, ["asset-b"]);
  assert.equal(skipped.moves.length, 1);
});

test("rejects stale, duplicate, invalid and unrelated conflict decisions", () => {
  for (const decisions of [
    [{ assetId: "missing", action: "skip" }],
    [{ assetId: "asset-a", action: "skip" }],
    [{ assetId: "asset-b", action: "move", targetId: "other" }],
    [{ assetId: "asset-b", action: "skip" }, { assetId: "asset-b", action: "skip" }],
    [{ assetId: "asset-b", action: "invalid" }]
  ]) assert.throws(() => analyzeAssetAssignments(assignments, decisions));
  assert.throws(() => analyzeAssetAssignments([{ assetId: "", albumId: "a", targetId: "t" }]));
  assert.throws(() => analyzeAssetAssignments([{ assetId: "x", albumId: "a", targetId: " t" }]));
  assert.throws(() => analyzeAssetAssignments([
    { assetId: "x", albumId: "a", targetId: "t1" },
    { assetId: "y", albumId: "a", targetId: "t2" }
  ]), /Album/);
});
