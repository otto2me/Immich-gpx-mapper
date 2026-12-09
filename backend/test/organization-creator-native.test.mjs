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
import { registerAccessRoutes } from "../dist/access.js";
import { saveOrganizationCreatorProfiles } from "../dist/organization-creator-profiles.js";
import { encryptSecret } from "../dist/crypto.js";
import { clearSessions } from "../dist/auth.js";
import { api, parseNativeCreatorPreview, parseNativeCreatorRecovery } from "../../frontend/src/lib/api.ts";
import { login, registerTestAuth, testConfig } from "./support.mjs";

const enabled = process.env.NATIVE_CREATOR_INTEGRATION === "1";
const owner = "11111111-1111-4111-8111-111111111111";
const library = "22222222-2222-4222-8222-222222222222";
const assetId = "33333333-3333-4333-8333-333333333333";
const albumId = "44444444-4444-4444-8444-444444444444";
const profileId = "55555555-5555-4555-8555-555555555555";
const sourceOwner = "66666666-6666-4666-8666-666666666666";
const viewerId = "77777777-7777-4777-8777-777777777777";
const editorId = "88888888-8888-4888-8888-888888888888";
const sharedUsers = [{ userId: viewerId, role: "viewer" }, { userId: editorId, role: "editor" }];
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
  id: albumId, albumName: "Trip", albumThumbnailAssetId: null,
  albumUsers: [{ role: "owner", user: { id: owner, email: "synthetic@example.test", name: "Synthetic",
    avatarColor: "primary", profileChangedAt: time, profileImagePath: "" } }], assetCount: 0,
  createdAt: time, description: "", hasSharedLink: false, isActivityEnabled: false, shared: false, updatedAt: time
});
async function fixture(fn, asset = makeAsset(), options = {}) {
  const calls = [], members = new Set(options.members ?? []);
  const assets = Array.isArray(asset) ? asset : [asset];
  const state = { album: options.existingAlbum ? { ...makeAlbum(), ...options.album } : null,
    users: options.users ?? [{ id: owner, name: "Synthetic" }, { id: viewerId, name: "Viewer" }, { id: editorId, name: "Editor" }]
      .map((user) => ({ ...makeAlbum().albumUsers[0].user, ...user, email: `${user.id}@example.test` })) };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const data = raw ? JSON.parse(raw) : null, path = new URL(req.url, "http://localhost").pathname;
    const source = req.headers["x-api-key"] === "synthetic-source";
    calls.push({ method: req.method, path, data, source });
    assert.ok(req.headers["x-api-key"] === "synthetic-secret" || options.sourceOwnerId && source);
    let result;
    if (path === "/api/server/version") result = options.version ?? (options.sourceOwnerId
      ? { major: 3, minor: 4, patch: 2, prerelease: null } : { major: 3, minor: 3, patch: 5, prerelease: null });
    else if (path === "/api/users/me") result = { id: source ? options.sourceOwnerId : options.ownerId ?? owner };
    else if (path === "/api/libraries") {
      if (source || options.denyCatalog) { res.writeHead(403); res.end(JSON.stringify({ message: "Admin required" })); return; }
      result = [{ id: library, ownerId: options.sourceOwnerId ?? owner, importPaths: ["/photos"] }];
    }
    else if (path === "/api/api-keys/me") result = { permissions: source
      ? options.sourcePermissions ?? ["asset.read", "user.read", "folder.read"] : options.permissions ?? ["all"] };
    else if (path === "/api/view/folder/unique-paths") {
      result = [...new Set(assets.filter((item) => item.ownerId === (source ? options.sourceOwnerId : options.ownerId ?? owner) &&
        item.visibility === "timeline").map((item) => item.originalPath.slice(0, item.originalPath.lastIndexOf("/"))))];
    }
    else if (path === "/api/search/metadata") {
      const byAlbum = data?.albumIds || data?.filter?.albumIds;
      let items = byAlbum ? assets.filter((item) => members.has(item.id)) : assets;
      const filter = data?.filter;
      if (filter?.visibility) items = items.filter((item) => item.visibility === filter.visibility.eq);
      if (filter?.libraryId) items = items.filter((item) => item.libraryId === filter.libraryId.eq);
      if (filter?.originalPath) {
        items = items.filter((item) => item.originalPath.startsWith(filter.originalPath.startsWith));
        if (filter.originalPath.notLike) items = items.filter((item) =>
          !item.originalPath.slice(filter.originalPath.startsWith.length).includes("/"));
      }
      const offset = filter ? Number(data.cursor ?? 0) : ((data.page ?? 1) - 1) * data.size;
      const more = offset + data.size < items.length;
      items = items.slice(offset, offset + data.size);
      result = { albums: { count: 0, facets: [], items: [], total: 0 },
        assets: { count: items.length, facets: [], items,
          nextCursor: filter && more ? String(offset + data.size) : null,
          nextPage: !filter && more ? String((data.page ?? 1) + 1) : null, total: items.length } };
    } else if (path === "/api/users") result = state.users;
    else if (path === "/api/albums" && req.method === "GET") result = state.album ? [state.album] : [];
    else if (path === "/api/albums" && req.method === "POST") {
      state.album = { ...makeAlbum(), ...(data.albumUsers?.length ? { shared: true,
        albumUsers: [...makeAlbum().albumUsers, ...data.albumUsers.map(({ userId, role }) =>
          ({ user: { id: userId, name: state.users.find((user) => user.id === userId)?.name }, role }))] } : {}), ...options.album };
      result = state.album;
    }
    else if (path === `/api/albums/${albumId}` && req.method === "GET") result = state.album;
    else if (path === `/api/albums/${albumId}` && req.method === "PATCH") result = state.album;
    else if (path.startsWith("/api/assets/")) {
      if (!source && options.denyTarget) { res.writeHead(403); res.end(JSON.stringify({ message: "No access" })); return; }
      if (state.album && options.changeMemberBeforeAdd) {
        state.album.albumUsers.find((member) => member.user.id === viewerId).role = "editor";
      }
      result = assets.find((item) => item.id === path.slice("/api/assets/".length));
    }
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
  try { await fn({ config, operations, calls, members, assets, state }); }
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

async function folderApiFixture(run, assets, options) {
  await fixture(async (context) => {
    const { config, operations } = context;
    const app = Fastify(), database = await openDatabase(config);
    try {
      const { admin, encryptionKey } = await registerTestAuth(app, database, config);
      registerAccessRoutes(app, database, encryptionKey);
      database.prepare("UPDATE users SET immich_api_key=? WHERE id=?").run(encryptSecret("synthetic-secret", encryptionKey), admin.id);
      const backups = await registerAdminRoutes(app, database, config, operations);
      registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
      registerNativeCreatorRoutes(app, config, database, encryptionKey, operations, backups);
      const headers = await login(app);
      const rootId = `immich_${createHash("sha256").update(JSON.stringify([library, "/photos"])).digest("hex").slice(0, 32)}`;
      const input = { ...profile, roots: [{ rootId, segments: ["Trip"] }] };
      const saved = saveOrganizationCreatorProfiles(database, encryptionKey, admin.id,
        { expectedRevision: null, profiles: [input] }, [{ id: rootId, label: "/photos", path: "/photos" }]);
      const preview = (includeSubfolders = false) => app.inject({
        method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
        payload: { profileId, expectedRevision: saved.revision, includeSubfolders }
      });
      const execute = (previewId) => app.inject({
        method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
        payload: { profileId, expectedRevision: saved.revision, previewId }
      });
      await run({ ...context, preview, execute, app, headers, backups, database, admin, encryptionKey, revision: saved.revision, input });
    } finally { await app.close(); database.close(); }
  }, assets, options);
}

const connectionsUrl = "/api/admin/album-organization/creator-connections";
async function addSource(app, headers) {
  const response = await app.inject({ method: "POST", url: connectionsUrl, headers,
    payload: { label: "Family", apiKey: "synthetic-source" } });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().ownerId, sourceOwner);
  assert.ok(!response.body.includes("synthetic-source"));
  return response.json().id;
}

test("new albums explicitly share viewer/editor access using the primary account on both supported versions", async () => {
  for (const minor of [3, 4]) await folderApiFixture(async ({ app, headers, input, calls, state, members, operations }) => {
    const url = "/api/admin/album-organization/folder-album-users";
    assert.equal((await app.inject({ url })).statusCode, 401);
    const users = await app.inject({ url, headers });
    assert.equal(users.statusCode, 200, users.body);
    assert.equal(users.headers["cache-control"], "no-store");
    assert.deepEqual(users.json().users, [{ id: viewerId, name: "Viewer" }, { id: editorId, name: "Editor" }]);
    const sourceConnectionId = minor === 4 ? await addSource(app, headers) : undefined;
    const response = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
      payload: { profile: { ...input, folderAlbum: { includeSubfolders: false, ...(sourceConnectionId ? { sourceConnectionId } : {}) } },
        includeSubfolders: false, albumUsers: sharedUsers } });
    assert.equal(response.statusCode, 200, response.body);
    const preview = parseNativeCreatorPreview(response.json());
    assert.deepEqual(preview.albumUsers, [{ ...sharedUsers[0], name: "Viewer" }, { ...sharedUsers[1], name: "Editor" }]);
    assert.equal(state.album, null);
    assert.equal(operations.unresolved(), null);
    const result = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
      payload: { previewId: preview.previewId } });
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual(calls.find((call) => call.path === "/api/albums" && call.method === "POST").data,
      { albumName: "Trip", albumUsers: sharedUsers });
    assert.equal(state.album.shared, true);
    assert.equal(state.album.hasSharedLink, false);
    assert.deepEqual(state.album.albumUsers.map((member) => ({ userId: member.user.id, role: member.role })),
      [{ userId: owner, role: "owner" }, ...sharedUsers]);
    assert.deepEqual([...members], [assetId]);
    assert.equal(operations.get(result.json().operationId).state, "completed");
    assert.ok(calls.filter((call) => call.path === "/api/users" || call.method === "PUT" ||
      call.method === "POST" && call.path === "/api/albums").every((call) => !call.source));
    assert.ok(!calls.some((call) => call.path.includes("/shared-links") ||
      call.method !== "GET" && call.path.endsWith("/users")));
  }, [{ ...makeAsset(), ownerId: minor === 4 ? sourceOwner : owner }], {
    version: { major: 3, minor, patch: minor === 3 ? 5 : 2, prerelease: null },
    ...(minor === 4 ? { sourceOwnerId: sourceOwner } : {})
  });
});

test("member selection rejects invalid roles, duplicate/self/missing accounts and existing or original-creator targets", async () => {
  await folderApiFixture(async ({ app, headers, input, calls, operations, revision }) => {
    const draft = { ...input, folderAlbum: { includeSubfolders: false } };
    for (const [albumUsers, status] of [
      [[{ userId: viewerId, role: "owner" }], 400], [[...sharedUsers, sharedUsers[0]], 400],
      [[{ userId: owner, role: "viewer" }], 409], [[{ userId: sourceOwner, role: "editor" }], 409],
      [[{ ...sharedUsers[0], name: "Untrusted" }], 400], [null, 400]
    ]) {
      const response = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
        payload: { profile: draft, includeSubfolders: false, albumUsers } });
      assert.equal(response.statusCode, status, response.body);
    }
    for (const payload of [
      { profile: { ...draft, folderAlbum: { includeSubfolders: false, albumId } }, includeSubfolders: false, albumUsers: sharedUsers },
      { profileId, expectedRevision: revision, albumUsers: sharedUsers }
    ]) assert.equal((await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview",
      headers, payload })).statusCode, 400);
    assert.equal(operations.unresolved(), null);
    assert.ok(!calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"));
  });
});

test("deleted sharing recipients invalidate a preview before any album is created", async () => {
  await folderApiFixture(async ({ app, headers, input, state, calls, operations }) => {
    const response = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
      payload: { profile: { ...input, folderAlbum: { includeSubfolders: false } }, includeSubfolders: false, albumUsers: sharedUsers } });
    assert.equal(response.statusCode, 200, response.body);
    state.users = state.users.filter((user) => user.id !== viewerId);
    const result = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
      payload: { previewId: response.json().previewId } });
    assert.equal(result.statusCode, 409, result.body);
    assert.equal(operations.unresolved(), null);
    assert.ok(!calls.some((call) => call.path === "/api/albums" && call.method === "POST"));
  });
});

test("unconfirmed or changed shared membership remains journalized and never becomes private success", async () => {
  for (const changedAfterCreate of [false, true]) await folderApiFixture(async ({ app, headers, input, operations, calls }) => {
    const response = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
      payload: { profile: { ...input, folderAlbum: { includeSubfolders: false } }, includeSubfolders: false, albumUsers: sharedUsers } });
    assert.equal(response.statusCode, 200, response.body);
    const result = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
      payload: { previewId: response.json().previewId } });
    assert.equal(result.statusCode, 502, result.body);
    assert.equal(operations.unresolved().state, "recovery_required");
    const recovery = operations.nativeCreatorRecovery();
    assert.equal(recovery.stepCount, 1);
    assert.equal(recovery.unconfirmedStepCount, changedAfterCreate ? 0 : 1);
    assert.equal(recovery.canCloseWithoutChanges, false);
    assert.equal(recovery.canCheckMissingAlbum, false);
    assert.ok(!calls.some((call) => call.method === "PUT" || call.method === "DELETE"));
  }, [makeAsset()], changedAfterCreate ? { changeMemberBeforeAdd: true } :
    { album: { shared: true, albumUsers: makeAlbum().albumUsers } });
});

test("additional read-only sources create and update private albums using only the primary target key", async () => {
  await folderApiFixture(async ({ app, headers, input, calls, members, assets, state, revision }) => {
    const sourceConnectionId = await addSource(app, headers);
    const rootsResponse = await app.inject({ url: `/api/admin/album-organization/creator-roots?sourceConnectionId=${sourceConnectionId}`, headers });
    assert.equal(rootsResponse.statusCode, 200, rootsResponse.body);
    assert.equal(rootsResponse.json().roots[0].id, input.roots[0].rootId);
    const query = new URLSearchParams({ sourceConnectionId, rootId: input.roots[0].rootId, segments: "[]" });
    const folders = await app.inject({ url: `/api/admin/album-organization/creator-folders?${query}`, headers });
    assert.deepEqual(folders.json().entries.map((item) => item.name), ["Trip"]);
    assert.ok(calls.some((call) => call.source && call.path === "/api/view/folder/unique-paths"));
    assert.ok(!calls.some((call) => call.path === "/api/search/metadata"));
    const selected = { ...input, folderAlbum: { includeSubfolders: true, sourceConnectionId } };
    const saved = await app.inject({ method: "PUT", url: "/api/admin/album-organization/creator-profiles", headers,
      payload: { expectedRevision: revision, profiles: [selected] } });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(saved.json().profiles[0].folderAlbum.sourceConnectionId, sourceConnectionId);
    const referenced = await app.inject({ method: "DELETE", url: `${connectionsUrl}/${sourceConnectionId}`, headers });
    assert.equal(referenced.statusCode, 409, referenced.body);
    assert.match(referenced.json().message, /gemerkten Auswahlen/);
    const preview = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview",
      headers, payload: { profile: selected, includeSubfolders: true } });
    assert.equal(preview.statusCode, 200, preview.body);
    assert.equal(preview.json().assetCount, 1);
    const run = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run",
      headers, payload: { previewId: preview.json().previewId } });
    assert.equal(run.statusCode, 200, run.body);
    assert.equal(state.album.albumUsers[0].user.id, owner);
    assert.ok(members.has(assetId));
    const nextId = "88888888-8888-4888-8888-888888888888", manualId = "99999999-9999-4999-8999-999999999999";
    assets.push({ ...makeAsset("/photos/Trip/b.jpg"), ownerId: sourceOwner, id: nextId },
      { ...makeAsset("/elsewhere/manual.jpg"), id: manualId });
    members.add(manualId);
    selected.folderAlbum.albumId = albumId;
    const update = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview",
      headers, payload: { profile: selected, includeSubfolders: true } });
    assert.equal(update.statusCode, 200, update.body);
    assert.equal(update.json().addCount, 1);
    const updated = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run",
      headers, payload: { previewId: update.json().previewId } });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.deepEqual([...members].sort(), [assetId, nextId, manualId].sort());
    const writes = calls.filter((call) => call.method === "PUT" || call.method === "POST" && call.path === "/api/albums");
    assert.ok(writes.length > 0);
    assert.ok(writes.every((call) => !call.source));
    assert.ok(calls.some((call) => call.source && call.path === "/api/search/metadata"));
    assert.ok(calls.filter((call) => call.path === "/api/libraries").every((call) => !call.source));
    assert.equal(calls.filter((call) => call.path === "/api/albums" && call.method === "POST").length, 1);
  }, [{ ...makeAsset(), ownerId: sourceOwner }], { sourceOwnerId: sourceOwner, version: { major: 3, minor: 4, patch: 2 } });
});

test("additional sources require verified 3.4.2 cross-account semantics and cannot use source write permissions", async () => {
  await folderApiFixture(async ({ app, headers, input, operations, calls }) => {
    const sourceConnectionId = await addSource(app, headers);
    const response = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
      payload: { profile: { ...input, folderAlbum: { includeSubfolders: false, sourceConnectionId } }, includeSubfolders: false } });
    assert.equal(response.statusCode, 409, response.body);
    assert.match(response.json().message, /3\.4\.2/);
    assert.equal(operations.unresolved(), null);
    assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
  }, [{ ...makeAsset(), ownerId: sourceOwner }], { sourceOwnerId: sourceOwner, version: { major: 3, minor: 3, patch: 5 } });
  await folderApiFixture(async ({ app, headers, input, calls, operations }) => {
    const sourceConnectionId = await addSource(app, headers);
    const response = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
      payload: { profile: { ...input, folderAlbum: { includeSubfolders: false, sourceConnectionId } }, includeSubfolders: false } });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json().missingWritePermissions, ["album.create", "albumAsset.create", "asset.share"]);
    const run = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
      payload: { previewId: response.json().previewId } });
    assert.equal(run.statusCode, 403, run.body);
    assert.equal(operations.unresolved(), null);
    assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
  }, [{ ...makeAsset(), ownerId: sourceOwner }],
  { sourceOwnerId: sourceOwner, sourcePermissions: ["all"], permissions: ["asset.read", "album.read", "library.read", "user.read"] });
});

test("source library discovery explicitly requires the primary administrator catalog without elevating the source account", async () => {
  await folderApiFixture(async ({ app, headers, input, operations, calls }) => {
    const sourceConnectionId = await addSource(app, headers);
    const rootsResponse = await app.inject({ url: `/api/admin/album-organization/creator-roots?sourceConnectionId=${sourceConnectionId}`, headers });
    assert.equal(rootsResponse.statusCode, 403, rootsResponse.body);
    assert.match(rootsResponse.json().message, /persönlichen Key eines Immich-Administrators/);
    const preview = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
      payload: { profile: { ...input, folderAlbum: { includeSubfolders: false, sourceConnectionId } }, includeSubfolders: false } });
    assert.equal(preview.statusCode, 403, preview.body);
    assert.equal(operations.unresolved(), null);
    assert.ok(calls.filter((call) => call.path === "/api/libraries").every((call) => !call.source));
    assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
  }, [{ ...makeAsset(), ownerId: sourceOwner }], { sourceOwnerId: sourceOwner, denyCatalog: true });
});

test("missing target access and access revoked after preview stop before reservation or album creation", async () => {
  for (const revokeAfterPreview of [false, true]) {
    const options = { sourceOwnerId: sourceOwner, denyTarget: !revokeAfterPreview };
    await folderApiFixture(async ({ app, headers, input, calls, operations }) => {
      const sourceConnectionId = await addSource(app, headers);
      const selected = { ...input, folderAlbum: { includeSubfolders: false, sourceConnectionId } };
      const preview = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview",
        headers, payload: { profile: selected, includeSubfolders: false } });
      if (revokeAfterPreview) {
        assert.equal(preview.statusCode, 200, preview.body);
        options.denyTarget = true;
        const run = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run",
          headers, payload: { previewId: preview.json().previewId } });
        assert.equal(run.statusCode, 403, run.body);
      } else {
        assert.equal(preview.statusCode, 403, preview.body);
        assert.match(preview.json().message, /Quell-Key allein genügt nicht/);
      }
      assert.equal(operations.unresolved(), null);
      assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
    }, [{ ...makeAsset(), ownerId: sourceOwner }], options);
  }
});

test("changed or deleted source credentials invalidate accepted previews before any target write", async () => {
  for (const change of ["delete", "replace"]) await folderApiFixture(async ({ app, headers, input, database, admin, encryptionKey, calls, operations }) => {
    const sourceConnectionId = await addSource(app, headers);
    const selected = { ...input, folderAlbum: { includeSubfolders: false, sourceConnectionId } };
    const preview = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview",
      headers, payload: { profile: selected, includeSubfolders: false } });
    assert.equal(preview.statusCode, 200, preview.body);
    if (change === "delete") {
      assert.equal((await app.inject({ method: "DELETE", url: `${connectionsUrl}/${sourceConnectionId}`, headers })).statusCode, 200);
    } else {
      const value = { schemaVersion: 1, userId: admin.id, id: sourceConnectionId, label: "Family", ownerId: sourceOwner, apiKey: "replaced-source" };
      database.prepare("UPDATE organization_creator_connections SET payload=? WHERE user_id=? AND id=?")
        .run(encryptSecret(JSON.stringify(value), encryptionKey), admin.id, sourceConnectionId);
    }
    const run = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run",
      headers, payload: { previewId: preview.json().previewId } });
    assert.equal(run.statusCode, 409, run.body);
    assert.equal(operations.unresolved(), null);
    assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
  }, [{ ...makeAsset(), ownerId: sourceOwner }], { sourceOwnerId: sourceOwner });
});

test("additional source registration requires folder.read without persisting an unusable key", async () => {
  await folderApiFixture(async ({ app, headers, database }) => {
    const response = await app.inject({ method: "POST", url: connectionsUrl, headers,
      payload: { label: "Family", apiKey: "synthetic-source" } });
    assert.equal(response.statusCode, 403, response.body);
    assert.match(response.json().message, /folder.read/);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM organization_creator_connections").get().count, 0);
  }, [{ ...makeAsset(), ownerId: sourceOwner }],
  { sourceOwnerId: sourceOwner, sourcePermissions: ["asset.read", "user.read"] });
});

test("source credentials are encrypted, never returned, mapper-user isolated and guarded with ordinary writes", async () => {
  await folderApiFixture(async ({ app, headers, database, admin, backups, operations }) => {
    assert.equal((await app.inject({ url: connectionsUrl })).statusCode, 401);
    const id = await addSource(app, headers);
    assert.equal(backups.status().dirty, true);
    const raw = database.prepare("SELECT payload FROM organization_creator_connections WHERE user_id=? AND id=?").get(admin.id, id).payload;
    assert.ok(raw.startsWith("v1:")); assert.ok(!raw.includes("synthetic-source"));
    const list = await app.inject({ url: connectionsUrl, headers });
    assert.equal(list.headers["cache-control"], "no-store");
    assert.deepEqual(list.json().connections, [{ id, label: "Family", ownerId: sourceOwner }]);
    const created = await app.inject({ method: "POST", url: "/api/users", headers,
      payload: { username: "other-source-admin", password: "OtherAdminPassword123!", role: "admin" } });
    assert.equal(created.statusCode, 201, created.body);
    const other = await login(app, "other-source-admin", "OtherAdminPassword123!");
    assert.deepEqual((await app.inject({ url: connectionsUrl, headers: other })).json(), { connections: [] });
    assert.equal((await app.inject({ method: "DELETE", url: `${connectionsUrl}/${id}`, headers: other })).statusCode, 404);
    assert.equal((await app.inject({ url: `/api/admin/album-organization/creator-roots?sourceConnectionId=${id}`, headers: other })).statusCode, 409);
    const active = operations.reserve("creator", admin.id);
    assert.equal((await app.inject({ method: "DELETE", url: `${connectionsUrl}/${id}`, headers })).statusCode, 503);
    operations.finish(active.id, "rolled_back");
    assert.equal((await app.inject({ method: "DELETE", url: `${connectionsUrl}/${id}`, headers })).statusCode, 200);
  }, [{ ...makeAsset(), ownerId: sourceOwner }], { sourceOwnerId: sourceOwner });
});

test("single-folder mode supports 3.3.5 and 3.4.2 albumUsers responses without ownerId", async () => {
  const nested = "88888888-8888-4888-8888-888888888888";
  for (const minor of [3, 4]) for (const includeSubfolders of [false, true]) {
    await folderApiFixture(async ({ preview, execute, members, calls, operations }) => {
      const response = await preview(includeSubfolders);
      assert.equal(response.statusCode, 200, response.body);
      const plan = parseNativeCreatorPreview(response.json());
      assert.equal(plan.includeSubfolders, includeSubfolders);
      assert.equal(plan.assetCount, includeSubfolders ? 2 : 1);
      assert.deepEqual(plan.albums, ["Trip"]);
      assert.equal(members.size, 0);
      const result = await execute(plan.previewId);
      assert.equal(result.statusCode, 200, result.body);
      assert.deepEqual([...members].sort(), includeSubfolders ? [assetId, nested].sort() : [assetId]);
      assert.equal(operations.get(result.json().operationId).state, "completed");
      assert.deepEqual(calls.find((call) => call.path === "/api/albums" && call.method === "POST").data, { albumName: "Trip" });
      assert.equal((await execute(plan.previewId)).statusCode, 409);
    }, [makeAsset(), { ...makeAsset("/photos/Trip/Day/b.jpg"), id: nested },
      { ...makeAsset("/photos/Trip-other/c.jpg"), id: profileId }],
      { version: { major: 3, minor, patch: minor === 3 ? 5 : 2, prerelease: null } });
  }
});

test("single-folder compatibility does not enable original creator or unknown and prerelease versions", async () => {
  for (const version of [
    { major: 3, minor: 4, patch: 2, prerelease: null },
    { major: 3, minor: 4, patch: 3, prerelease: null },
    { major: 3, minor: 4, patch: 2, prerelease: "rc.1" }
  ]) await folderApiFixture(async ({ app, headers, preview, revision, calls, operations }) => {
    const original = await app.inject({ method: "POST",
      url: "/api/admin/album-organization/creator-native-preview", headers,
      payload: { profileId, expectedRevision: revision } });
    assert.equal(original.statusCode, 409, original.body);
    if (version.patch !== 2 || version.prerelease) assert.equal((await preview()).statusCode, 409);
    assert.equal(operations.unresolved(), null);
    assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
  }, [makeAsset()], { version });
});

test("single-folder mode requires asset.share before reserving or writing", async () => {
  const permissions = ["asset.read", "album.read", "library.read", "user.read", "album.create", "albumAsset.create"];
  await folderApiFixture(async ({ preview, execute, calls, operations }) => {
    const response = await preview();
    assert.equal(response.statusCode, 200, response.body);
    const plan = parseNativeCreatorPreview(response.json());
    assert.deepEqual(plan.missingWritePermissions, ["asset.share"]);
    assert.equal((await execute(plan.previewId)).statusCode, 403);
    assert.equal(operations.unresolved(), null);
    assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
  }, [makeAsset()], { permissions });
});

test("draft folder selections create without saving a profile and return a reusable album ID", async () => {
  await folderApiFixture(async ({ app, headers, input, database, operations }) => {
    const before = database.prepare("SELECT payload FROM organization_creator_profiles").get().payload;
    const response = await app.inject({ method: "POST",
      url: "/api/admin/album-organization/creator-native-preview", headers,
      payload: { profile: { ...input, id: assetId, name: "Unsaved", folderAlbum: { includeSubfolders: false } }, includeSubfolders: false } });
    assert.equal(response.statusCode, 200, response.body);
    const result = await app.inject({ method: "POST",
      url: "/api/admin/album-organization/creator-native-run", headers, payload: { previewId: response.json().previewId } });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.json().albumId, albumId);
    assert.equal(operations.unresolved(), null);
    assert.equal(database.prepare("SELECT payload FROM organization_creator_profiles").get().payload, before);
  }, [makeAsset()]);
});

test("album updates add only missing assets and preserve manual and no-longer-selected memberships", async () => {
  const added = "88888888-8888-4888-8888-888888888888";
  const manual = "99999999-9999-4999-8999-999999999999";
  const options = { existingAlbum: true, members: [assetId, manual],
    permissions: ["asset.read", "album.read", "library.read", "user.read", "albumAsset.create", "asset.share"] };
  await folderApiFixture(async ({ app, headers, input, calls, members, operations, state }) => {
    state.album.albumName = "Explicitly selected, different name";
    const draft = { ...input, folderAlbum: { includeSubfolders: true, albumId } };
    const preview = await app.inject({ method: "POST",
      url: "/api/admin/album-organization/creator-native-preview", headers, payload: { profile: draft, includeSubfolders: true } });
    assert.equal(preview.statusCode, 200, preview.body);
    const plan = parseNativeCreatorPreview(preview.json());
    assert.equal(plan.addCount, 1);
    assert.equal(plan.existingCount, 2);
    assert.equal(plan.albumId, albumId);
    assert.deepEqual(plan.missingWritePermissions, []);
    assert.deepEqual(plan.albums, ["Explicitly selected, different name"]);
    const result = await app.inject({ method: "POST",
      url: "/api/admin/album-organization/creator-native-run", headers, payload: { previewId: plan.previewId } });
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual([...members].sort(), [assetId, added, manual].sort());
    assert.deepEqual(calls.filter((call) => call.method === "PUT").map((call) => call.data), [{ ids: [added] }]);
    assert.equal(calls.some((call) => call.method === "DELETE" || call.method === "PATCH" || call.method === "POST" && call.path === "/api/albums"), false);
    assert.equal(operations.unresolved(), null);
    const unchanged = await app.inject({ method: "POST",
      url: "/api/admin/album-organization/creator-native-preview", headers, payload: { profile: draft, includeSubfolders: true } });
    assert.equal(unchanged.statusCode, 200, unchanged.body);
    assert.equal(unchanged.json().addCount, 0);
    const noop = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
      payload: { previewId: unchanged.json().previewId } });
    assert.equal(noop.statusCode, 409);
    assert.equal(operations.unresolved(), null);
    assert.equal(calls.filter((call) => call.method === "PUT").length, 1);
  }, [makeAsset(), { ...makeAsset("/photos/Trip/Nested/b.jpg"), id: added },
    { ...makeAsset("/photos/Manual/z.jpg"), id: manual }], options);
});

test("update previews reject changed membership, foreign/shared/missing targets and scope mismatch before mutation", async () => {
  for (const change of ["membership", "foreign", "shared", "missing", "scope"]) {
    await folderApiFixture(async ({ app, headers, input, members, calls, operations, state }) => {
      if (change === "foreign") state.album.albumUsers[0].user.id = profileId;
      if (change === "shared") state.album.hasSharedLink = true;
      if (change === "missing") state.album = null;
      const response = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
        payload: { profile: { ...input, folderAlbum: { includeSubfolders: change === "scope", albumId } }, includeSubfolders: false } });
      if (change === "membership") {
        assert.equal(response.statusCode, 200, response.body);
        members.add(assetId);
        const result = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
          payload: { previewId: response.json().previewId } });
        assert.equal(result.statusCode, 409, result.body);
      } else assert.equal(response.statusCode, change === "scope" ? 400 : 409, response.body);
      assert.equal(operations.unresolved(), null);
      assert.equal(calls.some((call) => call.method === "PUT" || call.method === "DELETE" ||
        call.path === "/api/albums" && call.method === "POST"), false);
    }, [makeAsset()], { existingAlbum: true });
  }
});

test("failed additive writes remain journalized without offering missing-album recovery", async () => {
  await folderApiFixture(async ({ app, headers, input, operations, calls }) => {
    const response = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-preview", headers,
      payload: { profile: { ...input, folderAlbum: { includeSubfolders: false, albumId } }, includeSubfolders: false } });
    assert.equal(response.statusCode, 200, response.body);
    const result = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-native-run", headers,
      payload: { previewId: response.json().previewId } });
    assert.equal(result.statusCode, 502, result.body);
    assert.equal(operations.unresolved().state, "recovery_required");
    const recovery = operations.nativeCreatorRecovery();
    assert.equal(recovery.stepCount, 1);
    assert.equal(recovery.unconfirmedStepCount, 1);
    assert.equal(recovery.lastStep.method, "PUT");
    assert.equal(recovery.canCheckMissingAlbum, false);
    assert.equal(calls.some((call) => call.method === "DELETE" || call.path === "/api/albums" && call.method === "POST"), false);
  }, [makeAsset()], { existingAlbum: true, failAdd: true });
});

test("draft frontend rejects changed album IDs and inconsistent update counts", async (t) => {
  const draft = { ...profile, folderAlbum: { includeSubfolders: false, albumId } };
  let response = { previewId: profileId, albums: ["Trip"], missingWritePermissions: [],
    assetCount: 1, includeSubfolders: false, albumId, addCount: 1, existingCount: 2 };
  t.mock.method(globalThis, "fetch", async () => Response.json(response));
  assert.equal((await api.folderAlbumPreview(draft)).addCount, 1);
  response = { ...response, albumId: assetId };
  await assert.rejects(api.folderAlbumPreview(draft), /entspricht nicht/);
  response = { ...response, albumId, addCount: 2 };
  await assert.rejects(api.folderAlbumPreview(draft), /Ungültige/);
  response = { ...response, assetCount: 0, addCount: 0 };
  assert.equal((await api.folderAlbumPreview(draft)).addCount, 0);
});

test("frontend binds recipients and roles to the preview and rejects unexpected sharing", async (t) => {
  const draft = { ...profile, folderAlbum: { includeSubfolders: false } };
  const base = { previewId: profileId, albums: ["Trip"], missingWritePermissions: [],
    assetCount: 1, includeSubfolders: false };
  const approved = [{ ...sharedUsers[0], name: "Viewer" }, { ...sharedUsers[1], name: "Editor" }];
  let response = { ...base, albumUsers: approved };
  t.mock.method(globalThis, "fetch", async (_input, init) => {
    assert.deepEqual(JSON.parse(init.body).albumUsers ?? [], sharedUsers);
    return Response.json(response);
  });
  assert.deepEqual((await api.folderAlbumPreview(draft, sharedUsers)).albumUsers, approved);
  for (const albumUsers of [[approved[0]], [{ ...approved[0], role: "editor" }, approved[1]],
    [{ ...approved[0], userId: sourceOwner }, approved[1]]]) {
    response = { ...base, albumUsers };
    await assert.rejects(api.folderAlbumPreview(draft, sharedUsers), /entspricht nicht/);
  }
  for (const albumUsers of [[], [approved[0], approved[0]], [{ ...approved[0], role: "owner" }]]) {
    assert.throws(() => parseNativeCreatorPreview({ ...base, albumUsers }), /Ungültige/);
  }
  assert.throws(() => parseNativeCreatorPreview({ ...base, albumId, addCount: 1, existingCount: 0,
    albumUsers: approved }), /Ungültige/);
  response = base;
  await assert.rejects(api.folderAlbumPreview(draft, sharedUsers), /entspricht nicht/);
  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () => Response.json({ ...base, albumUsers: approved }));
  await assert.rejects(api.folderAlbumPreview(draft), /entspricht nicht/);
});

test("single-folder mode rejects missing, foreign, ambiguous and contradictory album ownership", async () => {
  for (const album of [
    { albumUsers: [] },
    { albumUsers: [{ role: "owner", user: { id: albumId } }] },
    { albumUsers: [{ role: "owner", user: { id: owner } }, { role: "owner", user: { id: albumId } }] },
    { ownerId: albumId }
  ]) await folderApiFixture(async ({ preview, execute, calls, operations }) => {
    const response = await preview();
    assert.equal(response.statusCode, 200, response.body);
    const result = await execute(response.json().previewId);
    assert.equal(result.statusCode, 502, result.body);
    assert.equal(operations.unresolved().state, "recovery_required");
    assert.equal(operations.nativeCreatorRecovery().unconfirmedStepCount, 1);
    assert.equal(calls.some((call) => call.method === "PUT"), false);
  }, [makeAsset()], { album });
});

test("single-folder mode refuses changed selections and existing names without mutation", async () => {
  await folderApiFixture(async ({ preview, execute, assets, calls, operations }) => {
    const response = await preview();
    assert.equal(response.statusCode, 200, response.body);
    assets[0].originalPath = "/photos/Other/a.jpg";
    const result = await execute(response.json().previewId);
    assert.equal(result.statusCode, 409, result.body);
    assert.equal(operations.unresolved(), null);
    assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
  }, [makeAsset()]);
  await folderApiFixture(async ({ preview, calls }) => {
    const response = await preview();
    assert.equal(response.statusCode, 409, response.body);
    assert.match(response.json().message, /existiert bereits/);
    assert.equal(calls.some((call) => call.method === "PUT" || call.path === "/api/albums" && call.method === "POST"), false);
  }, [makeAsset()], { existingAlbum: true });
});

test("single-folder mode leaves partial writes in recovery and excludes live photo companions", async () => {
  await folderApiFixture(async ({ preview, execute, operations }) => {
    const response = await preview();
    assert.equal(response.statusCode, 200, response.body);
    const result = await execute(response.json().previewId);
    assert.equal(result.statusCode, 502, result.body);
    assert.equal(operations.unresolved().state, "recovery_required");
    assert.equal((await preview()).statusCode, 423);
  }, [makeAsset()], { failAdd: true });
  const companion = "88888888-8888-4888-8888-888888888888";
  await folderApiFixture(async ({ preview, execute, members }) => {
    const response = await preview();
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().assetCount, 1);
    const result = await execute(response.json().previewId);
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual([...members], [assetId]);
  }, [{ ...makeAsset(), livePhotoVideoId: companion }, { ...makeAsset("/photos/Trip/a.mov"), id: companion, type: "VIDEO" }]);
});

test("single-folder mode batches large albums and verifies every membership page", async () => {
  const assets = Array.from({ length: 1001 }, (_, index) => ({
    ...makeAsset(`/photos/Trip/${index}.jpg`), id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`
  }));
  await folderApiFixture(async ({ preview, execute, members, calls }) => {
    const response = await preview();
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().assetCount, 1001);
    const result = await execute(response.json().previewId);
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(members.size, 1001);
    assert.equal(calls.filter((call) => call.method === "PUT").length, 11);
    assert.ok(calls.some((call) => call.data?.filter?.albumIds && call.data.cursor === "1000"));
  }, assets);
});

test("single-folder frontend binds preview scope and rejects inconsistent counts", async (t) => {
  const native = { previewId: albumId, albums: ["Trip"], missingWritePermissions: [] };
  let response = native, expectedScope;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    assert.equal(JSON.parse(init.body).includeSubfolders, expectedScope);
    return Response.json(response);
  });
  for (const includeSubfolders of [false, true, undefined]) {
    const result = includeSubfolders === undefined ? native : { ...native, assetCount: 1, includeSubfolders };
    response = result; expectedScope = includeSubfolders;
    assert.deepEqual(await api.nativeCreatorPreview(profileId, "a".repeat(64), includeSubfolders), result);
  }
  response = native; expectedScope = false;
  await assert.rejects(api.nativeCreatorPreview(profileId, "a".repeat(64), false), /Ordnerumfang/);
  response = { ...native, assetCount: 1, includeSubfolders: true };
  await assert.rejects(api.nativeCreatorPreview(profileId, "a".repeat(64), false), /Ordnerumfang/);
  for (const value of [
    { ...native, assetCount: 1 }, { ...native, includeSubfolders: false },
    { ...native, assetCount: 0, includeSubfolders: false },
    { ...native, assetCount: 100001, includeSubfolders: false }
  ]) assert.throws(() => parseNativeCreatorPreview(value), /Ungültige/);
});

test("creator recovery remains admin-only, coordinated and limited to explicitly confirmed empty failures", async () => {
  await folderApiFixture(async ({ app, headers, operations, calls, backups, database, admin }) => {
    const url = "/api/admin/album-organization/creator-native-recovery";
    const active = operations.reserve("creator", owner);
    operations.beginNativeCreator(active.id, profileId, "a".repeat(64), ["/photos"], ["Trip"]);
    operations.requireRecovery(active.id);
    const close = (payload = { operationId: active.id, confirmNoChanges: true }, auth = headers) =>
      app.inject({ method: "POST", url: `${url}/close-empty`, headers: auth, payload });
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.equal((await close(undefined, {})).statusCode, 401);
    database.prepare("UPDATE users SET role='user' WHERE id=?").run(admin.id);
    try {
      assert.equal((await app.inject({ url, headers })).statusCode, 403);
      assert.equal((await close()).statusCode, 403);
    } finally { database.prepare("UPDATE users SET role='admin' WHERE id=?").run(admin.id); }
    const response = await app.inject({ url, headers });
    assert.equal(response.statusCode, 200, response.body);
    assert.match(response.headers["cache-control"], /no-store/);
    assert.equal(parseNativeCreatorRecovery(response.json()).canCloseWithoutChanges, true);
    assert.equal((await close({ operationId: active.id, confirmNoChanges: false })).statusCode, 400);
    assert.equal((await close({ operationId: albumId, confirmNoChanges: true })).statusCode, 409);
    assert.throws(() => backups.beginWrite(), { statusCode: 503 });
    backups.beginOrganizationRecovery();
    try { assert.equal((await close()).statusCode, 409); }
    finally { backups.endWrite(false); }
    const original = backups.isRestoring;
    backups.isRestoring = () => true;
    try { assert.equal((await close()).statusCode, 503); }
    finally { backups.isRestoring = original; }
    const result = await close();
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual(result.json(), { operationId: active.id, outcome: "no_changes" });
    assert.equal(operations.unresolved(), null);
    backups.beginWrite(); backups.endWrite(false);
    assert.equal((await close()).statusCode, 409);
    assert.equal(parseNativeCreatorRecovery((await app.inject({ url, headers })).json()), null);
    assert.equal(calls.length, 0);
    const changed = operations.reserve("creator", owner);
    operations.beginNativeCreator(changed.id, profileId, "a".repeat(64), ["/photos"], ["Trip"]);
    operations.beginNativeCreatorStep(changed.id, "POST", "/api/albums", { albumName: "Trip" });
    operations.requireRecovery(changed.id);
    const diagnosis = parseNativeCreatorRecovery((await app.inject({ url, headers })).json());
    assert.equal(diagnosis.unconfirmedStepCount, 1);
    assert.equal(diagnosis.canCloseWithoutChanges, false);
    for (const invalid of [
      { ...diagnosis, canCloseWithoutChanges: true },
      { ...diagnosis, lastStep: null },
      { ...diagnosis, unconfirmedStepCount: 2 },
      { ...diagnosis, lastStep: { ...diagnosis.lastStep, confirmed: true } },
      { ...diagnosis, lastStep: { ...diagnosis.lastStep, method: "PUT" } },
      { ...diagnosis, lastStep: { ...diagnosis.lastStep, path: "https://invalid.test/" } }
    ]) assert.throws(() => parseNativeCreatorRecovery({ recovery: invalid }), /Ungültige/);
    assert.equal((await close({ operationId: changed.id, confirmNoChanges: true })).statusCode, 409);
    assert.equal(calls.length, 0);
  }, [makeAsset()]);
});

test("recovery frontend binds the checked operation and explicitly confirms the expected account", async (t) => {
  let response = { operationId: albumId, albumName: "Trip", ownerId: owner, albumExists: false };
  let sent;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    sent = JSON.parse(init.body);
    return Response.json(response);
  });
  assert.equal((await api.checkMissingCreatorAlbum(albumId)).albumExists, false);
  response = { ...response, operationId: assetId };
  await assert.rejects(api.checkMissingCreatorAlbum(albumId), /Ungültige/);
  response = { operationId: albumId, outcome: "album_absent" };
  await api.closeMissingCreatorAlbum(albumId, owner);
  assert.deepEqual(sent, { operationId: albumId, expectedOwnerId: owner, confirmSameAccount: true });
  response = { ...response, operationId: assetId };
  await assert.rejects(api.closeMissingCreatorAlbum(albumId, owner), /Ungültige/);
});

test("missing-album recovery checks the mapper account and fresh absence without Immich writes", async () => {
  const options = {};
  await folderApiFixture(async ({ app, headers, operations, calls, state, backups, database, admin }) => {
    const base = "/api/admin/album-organization/creator-native-recovery";
    const active = operations.reserve("creator", admin.id);
    operations.beginNativeCreator(active.id, profileId, "a".repeat(64), ["/photos"], ["Trip"]);
    operations.beginNativeCreatorStep(active.id, "POST", "/api/albums", { albumName: "Trip" });
    operations.requireRecovery(active.id);
    const check = (auth = headers) => app.inject({ method: "POST", url: `${base}/check-missing-album`,
      headers: auth, payload: { operationId: active.id } });
    const close = (payload = { operationId: active.id, expectedOwnerId: owner, confirmSameAccount: true }, auth = headers) =>
      app.inject({ method: "POST", url: `${base}/close-missing-album`, headers: auth, payload });
    assert.equal((await check({})).statusCode, 401);
    assert.equal((await close(undefined, {})).statusCode, 401);
    database.prepare("UPDATE users SET role='user' WHERE id=?").run(admin.id);
    try { assert.equal((await check()).statusCode, 403); assert.equal((await close()).statusCode, 403); }
    finally { database.prepare("UPDATE users SET role='admin' WHERE id=?").run(admin.id); }
    const diagnosis = parseNativeCreatorRecovery((await app.inject({ url: base, headers })).json());
    assert.equal(diagnosis.canCheckMissingAlbum, true);
    const response = await check();
    assert.equal(response.statusCode, 200, response.body);
    assert.match(response.headers["cache-control"], /no-store/);
    assert.deepEqual(response.json(), { operationId: active.id, albumName: "Trip", ownerId: owner, albumExists: false });
    assert.equal((await close({ operationId: active.id, expectedOwnerId: owner, confirmSameAccount: false })).statusCode, 400);
    assert.equal((await close({ operationId: albumId, expectedOwnerId: owner, confirmSameAccount: true })).statusCode, 409);
    options.ownerId = albumId;
    assert.equal((await close()).statusCode, 409);
    options.ownerId = owner;
    state.album = makeAlbum();
    assert.equal((await close()).statusCode, 409);
    assert.equal((await check()).json().albumExists, true);
    state.album = null;
    backups.beginOrganizationRecovery();
    try { assert.equal((await close()).statusCode, 409); }
    finally { backups.endWrite(false); }
    const original = backups.isRestoring;
    backups.isRestoring = () => true;
    try { assert.equal((await close()).statusCode, 503); }
    finally { backups.isRestoring = original; }
    const result = await close();
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual(result.json(), { operationId: active.id, outcome: "album_absent" });
    assert.equal(operations.unresolved(), null);
    assert.equal(operations.get(active.id).state, "rolled_back");
    assert.equal((await close()).statusCode, 409);
    assert.ok(calls.some((call) => call.path === "/api/users/me"));
    assert.ok(calls.some((call) => call.path === "/api/albums"));
    assert.ok(calls.every((call) => call.method === "GET"));
    backups.beginWrite(); backups.endWrite(false);
  }, [makeAsset()], options);
});

test("missing-album recovery stops when session, role, key or journal changes during the read", async (t) => {
  const originalFetch = globalThis.fetch;
  let mutate = () => {};
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const response = await originalFetch(url, init);
    if (new URL(url).pathname === "/api/albums") mutate();
    return response;
  });
  for (const change of ["session", "role", "key", "step"]) {
    await folderApiFixture(async ({ app, headers, operations, database, admin, encryptionKey, calls }) => {
      const active = operations.reserve("creator", admin.id);
      operations.beginNativeCreator(active.id, profileId, "a".repeat(64), ["/photos"], ["Trip"]);
      const step = operations.beginNativeCreatorStep(active.id, "POST", "/api/albums", { albumName: "Trip" });
      operations.requireRecovery(active.id);
      mutate = () => {
        if (change === "session") clearSessions();
        if (change === "role") database.prepare("UPDATE users SET role='user' WHERE id=?").run(admin.id);
        if (change === "key") database.prepare("UPDATE users SET immich_api_key=? WHERE id=?")
          .run(encryptSecret("changed-synthetic-key", encryptionKey), admin.id);
        if (change === "step") operations.confirmNativeCreatorStep(active.id, step, { id: albumId });
      };
      const result = await app.inject({ method: "POST",
        url: "/api/admin/album-organization/creator-native-recovery/close-missing-album", headers,
        payload: { operationId: active.id, expectedOwnerId: owner, confirmSameAccount: true } });
      assert.equal(result.statusCode, change === "step" ? 409 : 403, result.body);
      assert.equal(operations.unresolved().id, active.id);
      assert.ok(calls.every((call) => call.method === "GET"));
      mutate = () => {};
    }, [makeAsset()]);
  }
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
