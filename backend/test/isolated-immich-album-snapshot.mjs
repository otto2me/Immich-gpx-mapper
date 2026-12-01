import assert from "node:assert/strict";
import { readFile, statfs, writeFile } from "node:fs/promises";
import { collectOrganizationAlbumSnapshot } from "../dist/organization-album-snapshot.js";
import { analyzeAlbumSnapshots, collectAlbumAssignmentAnalysis, collectAlbumAssignmentAnalysisWithMetadata } from "../dist/organization-album-assignments.js";
import { immichFetch } from "../dist/immich-client.js";
import { collectOrganizationAssetMetadata } from "../dist/organization-asset-metadata.js";
import { collectOrganizationAlbumAssetInventory, collectOrganizationMultiAlbumAssetInventory } from "../dist/organization-album-assets.js";
import { collectOrganizationAlbumSourceAnalysis } from "../dist/organization-album-sources.js";
import { collectOrganizationAlbumSourceEvidence } from "../dist/organization-album-source-evidence.js";
import { posix } from "node:path";
import { createHash } from "node:crypto";

if (process.platform !== "linux" || process.env.MAPPER_ISOLATED_PROBE !== "1" ||
    process.env.MAPPER_SYNTHETIC_IMMICH !== "1" ||
    (await statfs("/data")).type !== 0x01021994 ||
    (await statfs("/usr/src/app/upload")).type !== 0x01021994) {
  throw new Error("Nur für den isolierten synthetischen Immich-Testserver mit tmpfs");
}

const base = "http://127.0.0.1:2283";
const statePath = "/data/album-probe/synthetic-state.json";
if (process.env.MAPPER_ALBUM_PROBE_PHASE === "verify") {
  const state = JSON.parse(await readFile(statePath, "utf8"));
  const snapshot = await collectOrganizationAlbumSnapshot({ immichApiUrl: base }, state.key, "3.3.5", state.albumId);
  assert.equal(snapshot.assetIds.length, 1001);
  assert.equal(new Set(snapshot.assetIds).size, 1001);
  assert.ok(snapshot.assetIds.includes(state.assetId));
  await assert.rejects(collectOrganizationAlbumAssetInventory({ immichApiUrl: base }, state.key, "3.3.5", state.albumId),
    (error) => error.statusCode === 422);
  console.log("OK: 1001 synthetische Album-Assets über mehrere echte Immich-Seiten gelesen.");
  process.exit(0);
}
if (process.env.MAPPER_ALBUM_PROBE_PHASE !== "setup") throw new Error("Ungültige synthetische Testphase");
let ready = false;
for (let attempt = 0; attempt < 60; attempt++) {
  try {
    const response = await fetch(`${base}/api/server/version`, { signal: AbortSignal.timeout(2000) });
    if (response.ok) {
      const version = await response.json();
      if (version.major !== 3 || version.minor !== 3 || version.patch !== 5) throw new Error("Unerwartete synthetische Immich-Version");
      ready = true;
      break;
    }
  } catch (error) {
    if (error instanceof Error && error.message === "Unerwartete synthetische Immich-Version") throw error;
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
if (!ready) throw new Error("Synthetischer Immich-Testserver wurde nicht bereit");

async function request(path, { method = "POST", token, body, form } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(`${base}/api/${path}`, {
    method, headers, body: form ?? (body ? JSON.stringify(body) : undefined), signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`Synthetische Immich-Anfrage ${path} fehlgeschlagen: HTTP ${response.status}`);
  return response.json();
}

const credentials = { email: "mapper-fixture@example.invalid", password: "fixture-only-password-123" };
await request("auth/admin-sign-up", { body: { ...credentials, name: "Synthetic Fixture" } });
const login = await request("auth/login", { body: credentials });
assert.equal(typeof login.accessToken, "string");
const key = await request("api-keys", {
  token: login.accessToken, body: { name: "synthetic-read-key", permissions: ["album.read", "asset.read"] }
});
assert.equal(typeof key.secret, "string");
const restricted = await request("api-keys", {
  token: login.accessToken, body: { name: "synthetic-restricted-key", permissions: ["asset.read"] }
});
const restrictedSearch = await request("api-keys", {
  token: login.accessToken, body: { name: "synthetic-no-asset-read", permissions: ["album.read"] }
});
const album = await request("albums", { token: login.accessToken, body: { albumName: "Synthetic Album" } });
const config = { immichApiUrl: base };
const empty = await collectOrganizationAlbumSnapshot(config, key.secret, "3.3.5", album.id);
assert.deepEqual(empty.assetIds, []);
await assert.rejects(collectOrganizationAlbumSnapshot(config, restricted.secret, "3.3.5", album.id));
await assert.rejects(collectOrganizationAlbumSnapshot(config, restrictedSearch.secret, "3.3.5", album.id));

const form = new FormData();
form.set("fileCreatedAt", "2026-01-01T10:00:00.000Z");
form.set("fileModifiedAt", "2026-01-01T10:00:00.000Z");
const imageBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lX0AAAAASUVORK5CYII=",
  "base64"
);
form.set("assetData", new Blob([imageBytes], { type: "image/png" }), "synthetic.png");
const asset = await request("assets", { token: login.accessToken, form });
assert.equal(typeof asset.id, "string");
const metadata = await collectOrganizationAssetMetadata(config, key.secret, "3.3.5", [asset.id]);
const raw = await (await immichFetch(config, `assets/${asset.id}`, key.secret)).json();
assert.equal(metadata.length, 1);
for (const field of ["id", "ownerId", "originalPath", "originalFileName", "libraryId",
  "livePhotoVideoId", "updatedAt", "isTrashed", "isOffline"]) assert.equal(metadata[0][field], raw[field]);
assert.equal(metadata[0].ownerId, login.userId);
assert.equal(metadata[0].originalFileName, "synthetic.png");
await assert.rejects(collectOrganizationAssetMetadata(config, restrictedSearch.secret, "3.3.5", [asset.id]));
await request(`albums/${album.id}/assets`, { method: "PUT", token: login.accessToken, body: { ids: [asset.id] } });
const populated = await collectOrganizationAlbumSnapshot(config, key.secret, "3.3.5", album.id);
assert.deepEqual(populated.assetIds, [asset.id]);
const inventory = await collectOrganizationAlbumAssetInventory(config, key.secret, "3.3.5", album.id, AbortSignal.timeout(60000));
assert.deepEqual(inventory.album, populated);
assert.deepEqual(inventory.assets, metadata);
const secondAlbum = await request("albums", { token: login.accessToken, body: { albumName: "Synthetic Second Album" } });
await request(`albums/${secondAlbum.id}/assets`, { method: "PUT", token: login.accessToken, body: { ids: [asset.id] } });
const available = await (await immichFetch(config, "albums", key.secret)).json();
assert.ok(Array.isArray(available));
for (const expected of [album, secondAlbum]) {
  assert.ok(available.some((item) => item.id === expected.id && item.albumName === expected.albumName));
}
const secondSnapshot = await collectOrganizationAlbumSnapshot(config, key.secret, "3.3.5", secondAlbum.id);
const multi = await collectOrganizationMultiAlbumAssetInventory(config, key.secret, "3.3.5", [secondAlbum.id, album.id],
  AbortSignal.timeout(60000));
assert.deepEqual(multi.albums.map((item) => item.albumId), [album.id, secondAlbum.id].sort());
assert.deepEqual(multi.assets, metadata);
const analysis = analyzeAlbumSnapshots(
  [{ albumId: album.id, targetId: "target-1" }, { albumId: secondAlbum.id, targetId: "target-2" }],
  [populated, secondSnapshot]
);
assert.equal(analysis.conflicts.length, 1);
assert.equal(analysis.conflicts[0].assetId, asset.id);
assert.deepEqual(analysis.conflicts[0].targets, [
  { targetId: "target-1", albumIds: [album.id] }, { targetId: "target-2", albumIds: [secondAlbum.id] }
]);
assert.deepEqual(await collectAlbumAssignmentAnalysis(config, key.secret, "3.3.5",
  [{ albumId: album.id, targetId: "target-1" }, { albumId: secondAlbum.id, targetId: "target-2" }]), analysis);
const enriched = await collectAlbumAssignmentAnalysisWithMetadata(config, key.secret, "3.3.5",
  [{ albumId: album.id, targetId: "target-1" }, { albumId: secondAlbum.id, targetId: "target-2" }], [],
  AbortSignal.timeout(60000));
assert.deepEqual(enriched.analysis, analysis);
assert.deepEqual(enriched.assets, metadata);
const sourcePrefix = posix.dirname(metadata[0].originalPath);
assert.ok(sourcePrefix.startsWith("/") && sourcePrefix !== "/");
const sources = await collectOrganizationAlbumSourceAnalysis(config, key.secret, "3.3.5",
  [{ albumId: album.id, targetId: "target-1" }, { albumId: secondAlbum.id, targetId: "target-2" }],
  [{ id: "fixture", label: "Synthetic", path: "/synthetic" }],
  [{ immichPrefix: sourcePrefix, rootId: "fixture", segments: ["test"] }], [], AbortSignal.timeout(60000));
assert.deepEqual(sources.analysis, analysis);
assert.deepEqual(sources.sourceAnalysis, {
  sources: [{ assetId: asset.id, location: { rootId: "fixture", segments: ["test"],
    name: posix.basename(metadata[0].originalPath) } }],
  collisions: []
});
const evidence = await collectOrganizationAlbumSourceEvidence(config, key.secret, "3.3.5",
  [{ albumId: album.id, targetId: "target-1" }, { albumId: secondAlbum.id, targetId: "target-2" }],
  [{ id: "fixture", label: "Synthetic", path: sourcePrefix }],
  [{ immichPrefix: sourcePrefix, rootId: "fixture", segments: [] }], imageBytes.length, [], AbortSignal.timeout(60000));
assert.deepEqual(evidence.analysis, analysis);
assert.deepEqual(evidence.fingerprints, [{
  assetId: asset.id, size: imageBytes.length, sha256: createHash("sha256").update(imageBytes).digest("hex")
}]);
assert.deepEqual(analyzeAlbumSnapshots(
  [{ albumId: album.id, targetId: "target-1" }, { albumId: secondAlbum.id, targetId: "target-2" }],
  [populated, secondSnapshot],
  [{ assetId: asset.id, action: "skip", expectedTargets: analysis.conflicts[0].targets }]
).skipped, [asset.id]);
await writeFile(statePath, JSON.stringify({
  key: key.secret, userId: login.userId, albumId: album.id, assetId: asset.id
}), { flag: "wx", mode: 0o600 });
console.log("OK: Synthetische Alben gelesen, Konflikt erkannt; fehlende Album- und Asset-Leserechte verweigert.");
