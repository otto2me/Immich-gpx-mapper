import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeAlbumSnapshots, collectAlbumAssignmentAnalysis, collectAlbumAssignmentAnalysisWithMetadata } from "../dist/organization-album-assignments.js";

const selections = [
  { albumId: "album-1", targetId: "target-1" },
  { albumId: "album-2", targetId: "target-2" },
  { albumId: "album-empty", targetId: "target-1" }
];
const snapshots = [
  { albumId: "album-2", updatedAt: "2026-01-01T10:00:00Z", assetIds: ["shared"] },
  { albumId: "album-empty", updatedAt: "2026-01-01T10:00:00Z", assetIds: [] },
  { albumId: "album-1", updatedAt: "2026-01-01T10:00:00Z", assetIds: ["single", "shared"] }
];

test("derives deterministic conflicts and moves only from supplied album snapshots", () => {
  const analysis = analyzeAlbumSnapshots(selections, snapshots);
  assert.deepEqual(analysis.moves, [{ assetId: "single", targetId: "target-1", albumIds: ["album-1"] }]);
  assert.deepEqual(analysis.conflicts, [{
    assetId: "shared",
    targets: [
      { targetId: "target-1", albumIds: ["album-1"] },
      { targetId: "target-2", albumIds: ["album-2"] }
    ]
  }]);
  assert.deepEqual(analyzeAlbumSnapshots([...selections].reverse(), [...snapshots].reverse()), analysis);
  assert.deepEqual(analyzeAlbumSnapshots([], []), { moves: [], conflicts: [], skipped: [] });
  const decision = { assetId: "shared", action: "move", targetId: "target-2", expectedTargets: analysis.conflicts[0].targets };
  assert.equal(analyzeAlbumSnapshots(selections, snapshots, [decision]).conflicts.length, 0);
  const changed = [...snapshots, { albumId: "album-3", updatedAt: snapshots[0].updatedAt, assetIds: ["shared"] }];
  const changedSelections = [...selections, { albumId: "album-3", targetId: "target-1" }];
  assert.throws(() => analyzeAlbumSnapshots(changedSelections, changed, [decision]), /Konflikt/);
});

test("rejects incomplete, repeated, unknown or invalid snapshots and selections", () => {
  for (const [chosen, observed] of [
    [null, snapshots], [selections, null], [[null], []],
    [[...selections, selections[0]], snapshots], [[{ albumId: "a", targetId: "" }], []],
    [selections, snapshots.slice(1)], [selections, [...snapshots, snapshots[0]]],
    [selections, [...snapshots, { ...snapshots[0], albumId: "unknown" }]],
    [selections, snapshots.map((s, i) => i ? s : { ...s, updatedAt: "invalid" })],
    [selections, snapshots.map((s, i) => i ? s : { ...s, assetIds: ["shared", "shared"] })],
    [selections, snapshots.map((s, i) => i ? s : { ...s, assetIds: ["bad\0id"] })]
  ]) assert.throws(() => analyzeAlbumSnapshots(chosen, observed));
  assert.throws(() => analyzeAlbumSnapshots(selections, snapshots, [{ assetId: "single", action: "skip", expectedTargets: [] }]));
});

test("collects each selected album with the personal key and fails rather than returning a partial analysis", async () => {
  const first = "11111111-1111-4111-8111-111111111111";
  const second = "22222222-2222-4222-8222-222222222222";
  const asset = "33333333-3333-4333-8333-333333333333";
  const chosen = [{ albumId: first, targetId: "a" }, { albumId: second, targetId: "b" }];
  const config = { immichApiUrl: "http://immich.test" };
  const oldFetch = globalThis.fetch;
  const calls = [];
  let denySecond = false;
  let changeFirst = false;
  let firstMarkerReads = 0;
  globalThis.fetch = async (url, init) => {
    const path = String(url);
    calls.push({ path, key: new Headers(init.headers).get("x-api-key") });
    const albumId = path.endsWith("search/metadata") ? JSON.parse(init.body).albumIds[0] : path.split("/").at(-1);
    if (denySecond && albumId === second) return new Response("denied", { status: 403 });
    if (path.endsWith("search/metadata")) return Response.json({
      assets: { items: [{ id: asset }], count: 1, total: 1, nextPage: null }
    });
    if (albumId === first) firstMarkerReads++;
    return Response.json({ id: albumId, assetCount: 1,
      updatedAt: changeFirst && firstMarkerReads >= 3 ? "2026-01-01T10:01:00Z" : "2026-01-01T10:00:00Z" });
  };
  try {
    const result = await collectAlbumAssignmentAnalysis(config, "personal-key", "3.3.5", chosen);
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.conflicts[0].assetId, asset);
    assert.equal(calls.length, 8);
    assert.ok(calls.every(({ key }) => key === "personal-key"));
    denySecond = true;
    await assert.rejects(collectAlbumAssignmentAnalysis(config, "personal-key", "3.3.5", chosen), /HTTP 403/);
    denySecond = false;
    changeFirst = true;
    firstMarkerReads = 0;
    await assert.rejects(collectAlbumAssignmentAnalysis(config, "personal-key", "3.3.5", chosen), /während der Prüfung mehrerer Alben geändert/);
    calls.length = 0;
    for (const [version, selected, key] of [
      ["3.4.0", chosen, "personal-key"], ["3.3.5", [], "personal-key"],
      ["3.3.5", [chosen[0], chosen[0]], "personal-key"],
      ["3.3.5", [chosen[0], { albumId: "invalid", targetId: "x" }], "personal-key"],
      ["3.3.5", chosen, ""]
    ]) await assert.rejects(collectAlbumAssignmentAnalysis(config, key, version, selected));
    assert.equal(calls.length, 0);
  } finally { globalThis.fetch = oldFetch; }
});

test("enforces the combined limit of 100000 album asset assignments", async () => {
  const first = "11111111-1111-4111-8111-111111111111";
  const second = "22222222-2222-4222-8222-222222222222";
  const config = { immichApiUrl: "http://immich.test" };
  const oldFetch = globalThis.fetch;
  let secondSize = 1;
  globalThis.fetch = async (url, init) => {
    const path = String(url);
    const search = path.endsWith("search/metadata");
    const body = search ? JSON.parse(init.body) : null;
    const id = search ? body.albumIds[0] : path.split("/").at(-1);
    const count = id === first ? 99999 : secondSize;
    if (!search) return Response.json({ id, assetCount: count, updatedAt: "2026-01-01T10:00:00Z" });
    const start = (body.page - 1) * 1000;
    const length = Math.min(1000, count - start);
    const offset = id === first ? 0 : 99999;
    const items = Array.from({ length }, (_, index) => ({
      id: `aaaaaaaa-aaaa-4aaa-8aaa-${(offset + start + index).toString(16).padStart(12, "0")}`
    }));
    return Response.json({ assets: { items, count: length, total: length,
      nextPage: start + length < count ? String(body.page + 1) : null } });
  };
  try {
    const chosen = [{ albumId: first, targetId: "a" }, { albumId: second, targetId: "b" }];
    const result = await collectAlbumAssignmentAnalysis(config, "personal-key", "3.3.5", chosen);
    assert.equal(result.moves.length, 100000);
    secondSize = 2;
    await assert.rejects(collectAlbumAssignmentAnalysis(config, "personal-key", "3.3.5", chosen),
      (error) => error.statusCode === 422 && /100000/.test(error.message));
  } finally { globalThis.fetch = oldFetch; }
});

test("combines multi-album metadata and snapshot-bound decisions without treating it as a move plan", async () => {
  const first = "11111111-1111-4111-8111-111111111111";
  const second = "22222222-2222-4222-8222-222222222222";
  const asset = "33333333-3333-4333-8333-333333333333";
  const owner = "44444444-4444-4444-8444-444444444444";
  const originalFetch = globalThis.fetch;
  const config = { immichApiUrl: "http://immich.test" };
  const selected = [{ albumId: first, targetId: "a" }, { albumId: second, targetId: "b" }];
  globalThis.fetch = async (target, init) => {
    const path = String(target);
    if (path.endsWith("search/metadata")) return Response.json({
      assets: { items: [{ id: asset }], count: 1, total: 1, nextPage: null }
    });
    const id = path.split("/").at(-1);
    if (path.includes("/albums/")) return Response.json({ id, assetCount: 1, updatedAt: "2026-01-01T10:00:00Z" });
    assert.equal(new Headers(init.headers).get("x-api-key"), "key");
    return Response.json({ id, ownerId: owner, originalPath: "/synthetic/photo", originalFileName: "photo",
      libraryId: null, livePhotoVideoId: null, updatedAt: "2026-01-01T10:00:00Z", isTrashed: false, isOffline: false });
  };
  try {
    const result = await collectAlbumAssignmentAnalysisWithMetadata(config, "key", "3.3.5", selected);
    assert.equal(result.albums.length, 2);
    assert.equal(result.assets.length, 1);
    assert.equal(result.analysis.conflicts[0].assetId, asset);
    const decision = { assetId: asset, action: "skip", expectedTargets: result.analysis.conflicts[0].targets };
    const resolved = await collectAlbumAssignmentAnalysisWithMetadata(config, "key", "3.3.5", selected, [decision]);
    assert.deepEqual(resolved.analysis.skipped, [asset]);
    assert.equal(resolved.assets.length, 1);
    await assert.rejects(collectAlbumAssignmentAnalysisWithMetadata(config, "key", "3.3.5",
      [selected[0], { ...selected[1], targetId: "c" }], [decision]), /Konflikt/);
  } finally { globalThis.fetch = originalFetch; }
});
