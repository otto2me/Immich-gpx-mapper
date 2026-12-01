import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeAssetAssignments, findOccupiedPlannedFileTargets, findPlannedFileTargetCollisions } from "../dist/organization-conflicts.js";

const assignments = [
  { assetId: "asset-b", albumId: "album-2", targetId: "target-2" },
  { assetId: "asset-a", albumId: "album-1", targetId: "target-1" },
  { assetId: "asset-b", albumId: "album-1", targetId: "target-1" },
  { assetId: "asset-a", albumId: "album-3", targetId: "target-1" },
  { assetId: "asset-a", albumId: "album-1", targetId: "target-1" }
];
const expectedTargets = [
  { targetId: "target-1", albumIds: ["album-1"] },
  { targetId: "target-2", albumIds: ["album-2"] }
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
  const moved = analyzeAssetAssignments(assignments, [{ assetId: "asset-b", action: "move", targetId: "target-2", expectedTargets }]);
  assert.deepEqual(moved.moves[1], { assetId: "asset-b", targetId: "target-2", albumIds: ["album-1", "album-2"] });
  assert.deepEqual(moved.conflicts, []);
  const skipped = analyzeAssetAssignments(assignments, [{ assetId: "asset-b", action: "skip", expectedTargets }]);
  assert.deepEqual(skipped.skipped, ["asset-b"]);
  assert.equal(skipped.moves.length, 1);
});

test("rejects stale, duplicate, invalid and unrelated conflict decisions", () => {
  for (const decisions of [
    [{ assetId: "missing", action: "skip", expectedTargets }],
    [{ assetId: "asset-a", action: "skip", expectedTargets }],
    [{ assetId: "asset-b", action: "move", targetId: "other", expectedTargets }],
    [{ assetId: "asset-b", action: "skip", expectedTargets }, { assetId: "asset-b", action: "skip", expectedTargets }],
    [{ assetId: "asset-b", action: "invalid", expectedTargets }]
  ]) assert.throws(() => analyzeAssetAssignments(assignments, decisions));
  assert.throws(() => analyzeAssetAssignments([{ assetId: "", albumId: "a", targetId: "t" }]));
  assert.throws(() => analyzeAssetAssignments([{ assetId: "x", albumId: "a", targetId: " t" }]));
  assert.throws(() => analyzeAssetAssignments([
    { assetId: "x", albumId: "a", targetId: "t1" },
    { assetId: "y", albumId: "a", targetId: "t2" }
  ]), /Album/);
});

test("decisions are bound to the complete displayed conflict, independent of order", () => {
  const extended = [...assignments, { assetId: "asset-b", albumId: "album-3", targetId: "target-1" }];
  const displayed = analyzeAssetAssignments(extended).conflicts[0].targets;
  const reordered = [...displayed].reverse().map((option) => ({ ...option, albumIds: [...option.albumIds].reverse() }));
  for (const decision of [
    { assetId: "asset-b", action: "move", targetId: "target-2", expectedTargets: reordered },
    { assetId: "asset-b", action: "skip", expectedTargets: reordered }
  ]) {
    assert.doesNotThrow(() => analyzeAssetAssignments(extended, [decision]));
    for (const changed of [
      assignments,
      [...extended, { assetId: "asset-b", albumId: "album-4", targetId: "target-4" }],
      extended.filter((item) => item.assetId !== "asset-b" || item.albumId !== "album-2")
    ]) assert.throws(() => analyzeAssetAssignments(changed, [decision]), /Konflikt/);
  }
});

test("rejects missing or malformed conflict snapshots without accepting a decision", () => {
  const decision = { assetId: "asset-b", action: "skip" };
  for (const snapshot of [
    undefined, null, [], [null, expectedTargets[1]],
    [expectedTargets[0], expectedTargets[0]],
    [{ targetId: "target-1", albumIds: ["album-1", "album-1"] }, expectedTargets[1]],
    [{ targetId: "target-1", albumIds: [] }, expectedTargets[1]],
    [{ targetId: "target-1", albumIds: [null] }, expectedTargets[1]],
    [{ targetId: "target-1", albumIds: ["other"] }, expectedTargets[1]]
  ]) assert.throws(() => analyzeAssetAssignments(assignments, [{ ...decision, expectedTargets: snapshot }]), /Konflikt/);
  assert.throws(() => analyzeAssetAssignments(null), /Ungültig/);
  assert.throws(() => analyzeAssetAssignments([null]), /Ungültig/);
  assert.throws(() => analyzeAssetAssignments(assignments, [null]), /Ungültig/);
  assert.throws(() => analyzeAssetAssignments([{ assetId: "a\0b", albumId: "a", targetId: "t" }]));
});

test("reports planned target collisions deterministically, including sidecars of the same asset", () => {
  const files = [
    { stepId: "2", assetId: "b", targetDirectoryId: "dir-a", name: "photo.jpg" },
    { stepId: "1", assetId: "a", targetDirectoryId: "dir-a", name: "photo.jpg" },
    { stepId: "4", assetId: "a", targetDirectoryId: "dir-b", name: "sidecar.xmp" },
    { stepId: "3", assetId: "a", targetDirectoryId: "dir-b", name: "sidecar.xmp" },
    { stepId: "5", assetId: "c", targetDirectoryId: "dir-b", name: "photo.jpg" },
    { stepId: "6", assetId: "d", targetDirectoryId: "dir-a", name: "Photo.jpg" }
  ];
  const expected = [
    { targetDirectoryId: "dir-a", name: "photo.jpg", files: [
      { stepId: "1", assetId: "a" }, { stepId: "2", assetId: "b" }
    ] },
    { targetDirectoryId: "dir-b", name: "sidecar.xmp", files: [
      { stepId: "3", assetId: "a" }, { stepId: "4", assetId: "a" }
    ] }
  ];
  assert.deepEqual(findPlannedFileTargetCollisions(files), expected);
  assert.deepEqual(findPlannedFileTargetCollisions([...files].reverse()), expected);
  assert.deepEqual(findPlannedFileTargetCollisions([]), []);
});

test("rejects malformed or duplicate planned file targets", () => {
  const file = { stepId: "step", assetId: "asset", targetDirectoryId: "target", name: "file.jpg" };
  for (const files of [
    null, [null], [{ ...file, stepId: "" }], [{ ...file, stepId: "a\0b" }], [{ ...file, assetId: " a" }],
    [{ ...file, targetDirectoryId: "" }], [file, { ...file, name: "other.jpg" }],
    ...["", ".", "..", "a/b", "a\0b"].map((name) => [{ ...file, name }])
  ]) assert.throws(() => findPlannedFileTargetCollisions(files));
});

test("reports occupied target names for all affected planned steps in stable order", () => {
  const files = [
    { stepId: "2", assetId: "b", targetDirectoryId: "dir-a", name: "photo" },
    { stepId: "1", assetId: "a", targetDirectoryId: "dir-a", name: "photo" },
    { stepId: "4", assetId: "c", targetDirectoryId: "dir-b", name: "sidecar" },
    { stepId: "3", assetId: "a", targetDirectoryId: "dir-a", name: "new" }
  ];
  const observations = [
    { targetDirectoryId: "dir-b", names: [{ name: "sidecar", state: "occupied" }] },
    { targetDirectoryId: "dir-a", names: [{ name: "new", state: "missing" }, { name: "photo", state: "occupied" }] }
  ];
  const expected = [
    { targetDirectoryId: "dir-a", name: "photo", files: [{ stepId: "1", assetId: "a" }, { stepId: "2", assetId: "b" }] },
    { targetDirectoryId: "dir-b", name: "sidecar", files: [{ stepId: "4", assetId: "c" }] }
  ];
  assert.deepEqual(findOccupiedPlannedFileTargets(files, observations), expected);
  assert.deepEqual(findOccupiedPlannedFileTargets([...files].reverse(), [...observations].reverse()), expected);
  assert.deepEqual(findOccupiedPlannedFileTargets([], []), []);
  assert.deepEqual(findOccupiedPlannedFileTargets([files[3]], [
    { targetDirectoryId: "dir-a", names: [{ name: "new", state: "missing" }] }
  ]), []);
});

test("rejects incomplete, repeated, unknown or invalid target observations", () => {
  const files = [
    { stepId: "1", assetId: "a", targetDirectoryId: "dir", name: "a" },
    { stepId: "2", assetId: "b", targetDirectoryId: "dir", name: "b" }
  ];
  const a = { name: "a", state: "missing" };
  const b = { name: "b", state: "occupied" };
  for (const observations of [
    null, [], [null], [{ targetDirectoryId: "other", names: [a, b] }],
    [{ targetDirectoryId: "dir", names: [a] }],
    [{ targetDirectoryId: "dir", names: [a, b] }, { targetDirectoryId: "dir", names: [a, b] }],
    [{ targetDirectoryId: "dir", names: [a, a, b] }],
    [{ targetDirectoryId: "dir", names: [a, { name: "c", state: "missing" }] }],
    [{ targetDirectoryId: "dir", names: [a, { name: "b", state: "unreadable" }] }],
    [{ targetDirectoryId: "dir", names: [a, null] }]
  ]) assert.throws(() => findOccupiedPlannedFileTargets(files, observations));
  assert.throws(() => findOccupiedPlannedFileTargets([files[0], files[0]], []));
});
