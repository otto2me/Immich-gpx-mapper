import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createHash } from "node:crypto";
import Fastify from "fastify";
import { runNativeCreator } from "../dist/organization-creator-native.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { openDatabase } from "../dist/database.js";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { registerNativeCreatorRoutes } from "../dist/organization-creator-native-routes.js";
import { registerAdminRoutes } from "../dist/admin.js";
import { saveOrganizationCreatorProfiles } from "../dist/organization-creator-profiles.js";
import { encryptSecret } from "../dist/crypto.js";
import { login, registerTestAuth, testConfig } from "./support.mjs";

const enabled = process.env.NATIVE_CREATOR_INTEGRATION === "1";
const owner = "11111111-1111-4111-8111-111111111111";
const library = "22222222-2222-4222-8222-222222222222";
const assetId = "33333333-3333-4333-8333-333333333333";
const albumId = "44444444-4444-4444-8444-444444444444";
const profileId = "55555555-5555-4555-8555-555555555555";
const time = "2026-12-03T00:00:00.000Z";
const profile = { id: profileId, name: "Synthetic", roots: [{ rootId: "test", segments: [] }],
  albumLevels: [-1], albumSeparator: " ", includeAssignedAssets: false };
const roots = [{ path: "/photos", libraryId: library, ownerId: owner }];
const makeAsset = (path = "/photos/Trip/a.jpg") => ({
  id: assetId, ownerId: owner, libraryId: library, originalPath: path, originalFileName: "a.jpg",
  checksum: "synthetic", createdAt: time, duration: null, fileCreatedAt: time, fileModifiedAt: time,
  hasMetadata: true, height: null, isArchived: false, isEdited: false, isFavorite: false, isOffline: false,
  isTrashed: false, localDateTime: time, thumbhash: null, type: "IMAGE", updatedAt: time,
  visibility: "timeline", width: null, livePhotoVideoId: null
});
const makeAlbum = () => ({
  id: albumId, ownerId: owner, albumName: "Trip", albumThumbnailAssetId: null,
  albumUsers: [{ role: "owner", user: { id: owner, email: "synthetic@example.test", name: "Synthetic",
    avatarColor: "primary", profileChangedAt: time, profileImagePath: "" } }], assetCount: 0,
  createdAt: time, description: "", hasSharedLink: false, isActivityEnabled: false, shared: false, updatedAt: time
});
async function fixture(fn, asset = makeAsset(), options = {}) {
  const calls = [], members = new Set();
  let album = options.existingAlbum ? makeAlbum() : null;
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const data = raw ? JSON.parse(raw) : null, path = new URL(req.url, "http://localhost").pathname;
    calls.push({ method: req.method, path, data });
    assert.equal(req.headers["x-api-key"], "synthetic-secret");
    let result;
    if (path === "/api/server/version") result = { major: 3, minor: 3, patch: 5, prerelease: null };
    else if (path === "/api/users/me") result = { id: owner };
    else if (path === "/api/libraries") result = [{ id: library, ownerId: owner, importPaths: ["/photos"] }];
    else if (path === "/api/api-keys/me") result = { permissions: options.permissions ?? ["all"] };
    else if (path === "/api/search/metadata") {
      const byAlbum = data?.albumIds || data?.filter?.albumIds;
      const items = byAlbum ? (members.has(assetId) ? [asset] : []) : [asset];
      result = { albums: { count: 0, facets: [], items: [], total: 0 },
        assets: { count: items.length, facets: [], items, nextCursor: null, nextPage: null, total: items.length } };
    } else if (path === "/api/users") result = [];
    else if (path === "/api/albums" && req.method === "GET") result = album ? [album] : [];
    else if (path === "/api/albums" && req.method === "POST") { album = makeAlbum(); result = album; }
    else if (path === `/api/albums/${albumId}` && req.method === "GET") result = album;
    else if (path === `/api/albums/${albumId}` && req.method === "PATCH") result = album;
    else if (path === `/api/assets/${assetId}`) result = asset;
    else if (path === `/api/albums/${albumId}/assets` && req.method === "PUT") {
      result = data.ids.map((id) => {
        if (options.failAdd) return { id, success: false, error: "unknown" };
        members.add(id); return { id, success: true };
      });
    } else { res.writeHead(404); res.end(JSON.stringify({ message: `Unexpected ${req.method} ${path}` })); return; }
    res.writeHead(path === "/api/albums" && req.method === "POST" ? 201 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(result));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const dir = await mkdtemp(join(tmpdir(), "creator-native-test-"));
  const operations = await OrganizationOperations.open(dir);
  const config = testConfig(dir, { immichApiUrl: `http://127.0.0.1:${server.address().port}` });
  try { await fn({ config, operations, calls, members }); }
  catch (error) { console.error("Synthetic Immich requests:", calls); throw error; }
  finally {
    operations.close();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
}

test("pinned original creator previews and creates an album with a journal", { skip: !enabled }, async () => {
  await fixture(async ({ config, operations, calls, members }) => {
    const signal = AbortSignal.timeout(30000);
    const preview = await runNativeCreator(config, "synthetic-secret", profile, roots, signal);
    assert.deepEqual(preview.albums, ["Trip"]);
    assert.equal(calls.some((call) => call.method === "PUT" || call.method === "PATCH" ||
      call.method === "POST" && call.path === "/api/albums"), false);
    const op = operations.reserve("creator", owner);
    operations.beginNativeCreator(op.id, profileId, "a".repeat(64), ["/photos"], preview.albums);
    const result = await runNativeCreator(config, "synthetic-secret", profile, roots, signal,
      { operationId: op.id, operations, preview, verify: () => assert.equal(operations.get(op.id).state, "running") });
    assert.deepEqual(result.albums, ["Trip"]);
    assert.ok(members.has(assetId));
    assert.equal(operations.finishNativeCreator(op.id).state, "completed");
  });
});

test("pinned creator excludes substring path matches", { skip: !enabled }, async () => {
  await fixture(async ({ config }) => {
    const preview = await runNativeCreator(config, "synthetic-secret", profile, roots, AbortSignal.timeout(30000));
    assert.deepEqual(preview.albums, []);
  }, makeAsset("/backup/photos/NotSelected/a.jpg"));
});

test("creator rejects foreign or relative matching assets", { skip: !enabled }, async () => {
  for (const asset of [
    { ...makeAsset(), ownerId: albumId }, { ...makeAsset(), libraryId: albumId },
    makeAsset("backup/photos/NotSelected/a.jpg")
  ]) {
    await fixture(async ({ config, calls }) => {
      await assert.rejects(runNativeCreator(config, "synthetic-secret", profile, roots, AbortSignal.timeout(30000)));
      assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
    }, asset);
  }
});

test("creator blocks changed preview and journals incomplete asset writes", { skip: !enabled }, async () => {
  await fixture(async ({ config, operations, calls }) => {
    const preview = await runNativeCreator(config, "synthetic-secret", profile, roots, AbortSignal.timeout(30000));
    const op = operations.reserve("creator", owner);
    operations.beginNativeCreator(op.id, profileId, "a".repeat(64), ["/photos"], preview.albums);
    await assert.rejects(runNativeCreator(config, "synthetic-secret", profile, roots, AbortSignal.timeout(30000),
      { operationId: op.id, operations, preview: { ...preview, literal: "['Different']" }, verify() {} }));
    assert.equal(calls.some((call) => call.path === "/api/albums" && call.method === "POST"), false);
    operations.requireRecovery(op.id);
  });
  await fixture(async ({ config, operations }) => {
    const preview = await runNativeCreator(config, "synthetic-secret", profile, roots, AbortSignal.timeout(30000));
    const op = operations.reserve("creator", owner);
    operations.beginNativeCreator(op.id, profileId, "a".repeat(64), ["/photos"], preview.albums);
    await assert.rejects(runNativeCreator(config, "synthetic-secret", profile, roots, AbortSignal.timeout(30000),
      { operationId: op.id, operations, preview, verify() {} }));
    assert.throws(() => operations.finishNativeCreator(op.id));
    assert.throws(() => operations.beginNativeCreatorStep(op.id, "POST", "/api/albums", { albumName: "Trip" }));
    operations.requireRecovery(op.id);
    assert.equal(operations.unresolved().state, "recovery_required");
  }, makeAsset(), { failAdd: true });
});

test("creator appends to an existing own album and stops on abort", { skip: !enabled }, async () => {
  await fixture(async ({ config, operations, calls, members }) => {
    const chosen = { ...profile, includeAssignedAssets: true };
    const preview = await runNativeCreator(config, "synthetic-secret", chosen, roots, AbortSignal.timeout(30000));
    const op = operations.reserve("creator", owner);
    operations.beginNativeCreator(op.id, profileId, "a".repeat(64), ["/photos"], preview.albums);
    await runNativeCreator(config, "synthetic-secret", chosen, roots, AbortSignal.timeout(30000),
      { operationId: op.id, operations, preview, verify() {} });
    assert.ok(members.has(assetId));
    assert.equal(calls.some((call) => call.path === "/api/albums" && call.method === "POST"), false);
    assert.equal(operations.finishNativeCreator(op.id).state, "completed");
  }, makeAsset(), { existingAlbum: true });
  await fixture(async ({ config, calls }) => {
    await assert.rejects(runNativeCreator(config, "synthetic-secret", profile, roots, AbortSignal.timeout(20)));
    assert.equal(calls.some((call) => call.path === "/api/albums" && call.method === "POST"), false);
  });
});

test("native API preview and confirmed run use the real creator", { skip: !enabled }, async () => {
  const options = {};
  await fixture(async ({ config, operations, members }) => {
    const app = Fastify(), database = await openDatabase(config);
    try {
      const { admin, encryptionKey } = await registerTestAuth(app, database, config);
      database.prepare("UPDATE users SET immich_api_key=? WHERE id=?").run(encryptSecret("synthetic-secret", encryptionKey), admin.id);
      registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
      const backups = await registerAdminRoutes(app, database, config, operations);
      registerNativeCreatorRoutes(app, config, database, encryptionKey, operations, backups);
      const headers = await login(app);
      const rootId = `immich_${createHash("sha256").update(JSON.stringify([library, "/photos"])).digest("hex").slice(0, 32)}`;
      const input = { ...profile, roots: [{ rootId, segments: [] }] };
      const saved = saveOrganizationCreatorProfiles(database, encryptionKey, admin.id,
        { expectedRevision: null, profiles: [input] }, [{ id: rootId, label: "/photos", path: "/photos" }]);
      const url = "/api/admin/album-organization/creator-native-preview";
      assert.equal((await app.inject({ method: "POST", url, payload: {} })).statusCode, 401);
      const response = await app.inject({ method: "POST", url, headers,
        payload: { profileId, expectedRevision: saved.revision } });
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(response.json().albums, ["Trip"]);
      assert.equal(backups.status().dirty, false);
      assert.equal(members.size, 0);
      options.permissions = ["asset.read", "album.read", "library.read", "user.read"];
      const forbidden = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
        payload: { profileId, expectedRevision: saved.revision, previewId: response.json().previewId } });
      assert.equal(forbidden.statusCode, 403);
      assert.equal(members.size, 0);
      options.permissions = ["all"];
      backups.beginWrite();
      try {
        const concurrent = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
          payload: { profileId, expectedRevision: saved.revision, previewId: response.json().previewId } });
        assert.equal(concurrent.statusCode, 409);
        assert.equal(members.size, 0);
      } finally { backups.endWrite(false); }
      const run = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
        payload: { profileId, expectedRevision: saved.revision, previewId: response.json().previewId } });
      assert.equal(run.statusCode, 200, run.body);
      assert.equal(run.json().albumCount, 1);
      assert.ok(members.has(assetId));
      assert.equal(operations.get(run.json().operationId).state, "completed");
      assert.equal(backups.status().dirty, true);
      const repeated = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
        payload: { profileId, expectedRevision: saved.revision, previewId: response.json().previewId } });
      assert.equal(repeated.statusCode, 409);
    } finally { await app.close(); database.close(); }
  }, makeAsset(), options);
});
