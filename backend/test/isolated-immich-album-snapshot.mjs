import assert from "node:assert/strict";
import { readFile, statfs, writeFile } from "node:fs/promises";
import { collectOrganizationAlbumSnapshot } from "../dist/organization-album-snapshot.js";
import { analyzeAlbumSnapshots, collectAlbumAssignmentAnalysis } from "../dist/organization-album-assignments.js";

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
form.set("assetData", new Blob([Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lX0AAAAASUVORK5CYII=",
  "base64"
)], { type: "image/png" }), "synthetic.png");
const asset = await request("assets", { token: login.accessToken, form });
assert.equal(typeof asset.id, "string");
await request(`albums/${album.id}/assets`, { method: "PUT", token: login.accessToken, body: { ids: [asset.id] } });
const populated = await collectOrganizationAlbumSnapshot(config, key.secret, "3.3.5", album.id);
assert.deepEqual(populated.assetIds, [asset.id]);
const secondAlbum = await request("albums", { token: login.accessToken, body: { albumName: "Synthetic Second Album" } });
await request(`albums/${secondAlbum.id}/assets`, { method: "PUT", token: login.accessToken, body: { ids: [asset.id] } });
const secondSnapshot = await collectOrganizationAlbumSnapshot(config, key.secret, "3.3.5", secondAlbum.id);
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
assert.deepEqual(analyzeAlbumSnapshots(
  [{ albumId: album.id, targetId: "target-1" }, { albumId: secondAlbum.id, targetId: "target-2" }],
  [populated, secondSnapshot],
  [{ assetId: asset.id, action: "skip", expectedTargets: analysis.conflicts[0].targets }]
).skipped, [asset.id]);
await writeFile(statePath, JSON.stringify({
  key: key.secret, userId: login.userId, albumId: album.id, assetId: asset.id
}), { flag: "wx", mode: 0o600 });
console.log("OK: Synthetische Alben gelesen, Konflikt erkannt; fehlende Album- und Asset-Leserechte verweigert.");
