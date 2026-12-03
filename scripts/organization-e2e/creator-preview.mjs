import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { collectOrganizationCreatorPreview } from "/app/backend/dist/organization-creator-preview.js";

const project = "mapper-e2e-6ad52af7", baseUrl = "http://server:2283/api";
assert.equal((await readFile("/state/.mapper-e2e-owner", "utf8")).trim(), project);
assert.equal((await readFile("/fixtures/.mapper-e2e-owner", "utf8")).trim(), project);
const fixture = JSON.parse(await readFile("/state/imported-fixture.json", "utf8"));
const restored = JSON.parse(await readFile("/state/files-restored.json", "utf8"));
const credentials = JSON.parse(await readFile("/state/bootstrap-credentials.json", "utf8"));
for (const value of [fixture, restored, credentials]) assert.equal(value.project, project);
assert.equal(restored.sourceFilesRestored, true);
assert.equal(restored.pairedRestoreDatabase, "immich_e2e_restore");
assert.equal(restored.operationRemainsRecoveryRequired, true);
const originalFetch = globalThis.fetch;
let reads = 0, searches = 0;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  assert.equal(url.origin, "http://server:2283");
  assert.ok(url.pathname.startsWith("/api/"));
  const method = init.method ?? "GET";
  assert.ok(method === "GET" || method === "POST" && url.pathname === "/api/search/metadata", "Only API reads and metadata search are permitted");
  if (method === "POST") searches++; else reads++;
  return originalFetch(input, init);
};
const headers = { "x-api-key": credentials.apiKey };
async function get(path) {
  const response = await fetch(`${baseUrl}/${path}`, { headers, signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200);
  return response.json();
}
const beforeAlbums = await get("albums");
const beforeAsset = await get(`assets/${fixture.assetId}`);
assert.equal(beforeAsset.originalPath, "/external/source/mapper-e2e-original.png");
assert.equal(beforeAsset.libraryId, fixture.libraryId);
const bytes = await readFile("/fixtures/source/mapper-e2e-original.png");
const config = {
  immichApiUrl: "http://server:2283",
  organizationRoots: [{ id: "fixture", label: "Synthetic only", path: "/fixtures" }],
  organizationSourceMappings: [{ rootId: "fixture", segments: [], immichPrefix: "/external" }]
};
const profile = { id: randomUUID(), name: "Synthetic preview only", roots: [{ rootId: "fixture", segments: [] }],
  albumLevels: [-1], albumSeparator: " ", includeAssignedAssets: true };
const revision = createHash("sha256").update(project).digest("hex");
const result = await collectOrganizationCreatorPreview(config, credentials.apiKey, profile, revision, AbortSignal.timeout(120000));
assert.equal(result.executionAllowed, false);
assert.equal(result.immichVersion, "3.3.5");
assert.equal(result.selectedAssetCount, 1);
assert.deepEqual(result.albums.map(({ name, action, assetCount, addCount }) => ({ name, action, assetCount, addCount })),
  [{ name: "source", action: "create", assetCount: 1, addCount: 1 }]);
const direct = await collectOrganizationCreatorPreview(config, credentials.apiKey,
  { ...profile, roots: [{ rootId: "fixture", segments: ["source"] }] }, revision, AbortSignal.timeout(120000));
assert.equal(direct.selectedAssetCount, 0);
assert.equal(direct.skipped.directlyInRoot, 1);
assert.deepEqual(direct.albums, []);
assert.deepEqual(await get("albums"), beforeAlbums);
assert.deepEqual(await get(`assets/${fixture.assetId}`), beforeAsset);
assert.deepEqual(await readFile("/fixtures/source/mapper-e2e-original.png"), bytes);
assert.ok(!JSON.stringify(result).includes(credentials.apiKey));
console.log(JSON.stringify({ project, creatorReadOnlyPreviewVerified: true, upstreamVersion: result.immichVersion,
  selectedAssetCount: result.selectedAssetCount, plannedAlbumCount: result.albums.length, directRootExclusionVerified: true,
  apiReads: reads, metadataSearches: searches, albumsAndAssetUnchanged: true, sourceBytesUnchanged: true,
  executionAllowed: false, productRecoveryReleased: false }));
