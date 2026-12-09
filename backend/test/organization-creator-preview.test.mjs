import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { collectOrganizationCreatorPreview, collectOrganizationCreatorExecutionPlan, organizationCreatorAlbumName } from "../dist/organization-creator-preview.js";
import { collectCreatorLibraryRoots, listCreatorLibraryFolders } from "../dist/organization-creator-folders.js";
import { normalizeOrganizationCreatorIntent } from "../dist/organization-creator-journal.js";
import { parseOrganizationCreatorPreview } from "../../frontend/src/lib/api.ts";
import { openDatabase } from "../dist/database.js";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { registerAdminRoutes } from "../dist/admin.js";
import { registerAccessRoutes } from "../dist/access.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { saveOrganizationCreatorProfiles } from "../dist/organization-creator-profiles.js";
import { encryptSecret } from "../dist/crypto.js";
import { login, registerTestAuth, testConfig } from "./support.mjs";

const owner = "11111111-1111-4111-8111-111111111111";
const libraryId = "22222222-2222-4222-8222-222222222222";
const albumId = "33333333-3333-4333-8333-333333333333";
const timestamp = "2026-12-02T15:00:00.000Z";
const revision = "a".repeat(64), apiKey = "synthetic-personal-key";
const asset = (path, extra = {}) => ({ id: randomUUID(), ownerId: owner, originalPath: path, originalFileName: path.split("/").at(-1),
  libraryId, livePhotoVideoId: null, updatedAt: timestamp, isTrashed: false, isOffline: false, type: "IMAGE", visibility: "timeline", ...extra });
const profile = (extra = {}) => ({ id: randomUUID(), name: "Synthetic profile", roots: [{ rootId: "test", segments: [] }],
  albumLevels: [-1], albumSeparator: " ", includeAssignedAssets: false, ...extra });
function mockImmich(options = {}) {
  const timeline = options.timeline ?? [asset("/external/Trip/a.jpg")], archive = options.archive ?? [];
  const candidates = options.candidates ?? timeline, knownAlbums = options.albums ?? [];
  const knownLibraries = options.libraries ?? [{ id: libraryId, ownerId: owner, importPaths: ["/external"], updatedAt: timestamp }];
  const calls = [], counts = new Map(), oldFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input), path = url.pathname.slice("/api/".length);
    const method = init.method ?? "GET", body = init.body ? JSON.parse(init.body) : undefined;
    const call = { path, method, body };
    calls.push(call);
    assert.equal(new Headers(init.headers).get("x-api-key"), apiKey);
    assert.ok(method === "GET" || method === "POST" && path === "search/metadata", `Mutating upstream call: ${path}`);
    assert.ok(init.signal instanceof AbortSignal);
    init.signal.throwIfAborted();
    const key = `${path}:${JSON.stringify(body)}`;
    const count = (counts.get(key) ?? 0) + 1; counts.set(key, count);
    let response;
    if (path === "server/version") response = { major: 3, minor: 3, patch: 5 };
    else if (path === "api-keys/me") response = { permissions: ["asset.read", "album.read", "library.read", "user.read"] };
    else if (path === "users/me") response = { id: owner };
    else if (path === "libraries") response = knownLibraries;
    else if (path === "view/folder/unique-paths") {
      if (options.denyFolderRead) return Response.json({ message: "Forbidden" }, { status: 403 });
      response = options.folderPaths ?? [...new Set(timeline.filter((item) => item.ownerId === owner)
        .map((item) => item.originalPath.slice(0, item.originalPath.lastIndexOf("/"))))];
    }
    else if (path === "albums") response = knownAlbums;
    else if (path === "search/metadata") {
      let source = body.albumIds ? options.albumAssets ?? [] :
        (body.visibility ?? body.filter?.visibility?.eq) === "archive" ? archive : body.isNotInAlbum ? candidates : timeline;
      if (body.filter) {
        assert.equal(body.page, undefined);
        assert.equal(body.visibility, undefined);
        assert.ok(body.filter.libraryId.eq);
        assert.ok(body.filter.originalPath.startsWith.endsWith("/"));
        source = source.filter((item) => item.libraryId === body.filter.libraryId.eq &&
          item.originalPath.startsWith(body.filter.originalPath.startsWith));
      }
      const offset = body.filter ? Number(body.cursor ?? 0) : (body.page - 1) * body.size;
      const items = source.slice(offset, offset + body.size), more = offset + body.size < source.length;
      response = { assets: { items, count: items.length, total: items.length,
        nextPage: !body.filter && more ? String(body.page + 1) : null,
        ...(body.filter ? { nextCursor: more ? String(offset + body.size) : null } : {}) } };
    } else if (path.startsWith("assets/")) response = [...timeline, ...archive].find((item) => item.id === path.slice(7));
    else if (path === `albums/${albumId}`) response = { id: albumId, assetCount: (options.albumAssets ?? []).length, updatedAt: timestamp };
    else throw new Error(`Unexpected request ${path}`);
    return Response.json(options.transform ? await options.transform(structuredClone(response), call, count) : response);
  };
  return { calls, restore: () => { globalThis.fetch = oldFetch; } };
}
const config = () => testConfig("/synthetic", {
  organizationRoots: [{ id: "test", label: "Synthetic", path: "/private/test" }],
  organizationSourceMappings: [{ rootId: "test", segments: [], immichPrefix: "/external" }]
});
const inspectFolder = async () => ({ identity: { device: 1n, inode: 2n, mountId: "1" }, availableBytes: "100000" });
const collect = (selected = profile(), options = {}) => collectOrganizationCreatorPreview(config(), apiKey, selected, revision,
  options.signal ?? AbortSignal.timeout(10000), options.inspect ?? inspectFolder);
const target = (extra = {}) => ({ id: albumId, albumName: "Trip", ownerId: owner, updatedAt: timestamp, assetCount: 0, ...extra });

test("creator browses indexed own external library folders without mapper mounts", async () => {
  const timeline = [
    asset("/external/Trip/a.jpg"), asset("/external/Trip/Day/b.jpg"),
    asset("/external/Other/c.jpg"), asset("/external-other/Wrong/d.jpg"),
    asset("/external/Foreign/e.jpg", { ownerId: randomUUID() })
  ];
  const archive = [asset("/external/Archived/f.jpg", { visibility: "archive" })];
  const mock = mockImmich({ timeline, archive });
  try {
    const emptyConfig = testConfig("/synthetic");
    const roots = await collectCreatorLibraryRoots(emptyConfig, apiKey, AbortSignal.timeout(10000));
    assert.equal(roots.length, 1);
    assert.equal(roots[0].path, "/external");
    const list = (segments) => listCreatorLibraryFolders(emptyConfig, apiKey, roots[0], segments, AbortSignal.timeout(10000));
    assert.deepEqual((await list([])).entries.map((entry) => entry.name), ["Other", "Trip"]);
    assert.deepEqual((await list(["Trip"])).entries.map((entry) => entry.name), ["Day"]);
    assert.deepEqual((await list(["Trip", "Day"])).entries, []);
    await assert.rejects(list([".."]), { statusCode: 400 });
    await assert.rejects(list(["Missing"]), { statusCode: 404 });
    assert.ok(mock.calls.every((call) => call.method === "GET"));
    assert.ok(!mock.calls.some((call) => call.path === "search/metadata"));
  } finally { mock.restore(); }
});

test("creator preview uses an Immich library root without filesystem inspection or source mappings", async () => {
  const mock = mockImmich();
  try {
    const emptyConfig = testConfig("/synthetic");
    const roots = await collectCreatorLibraryRoots(emptyConfig, apiKey, AbortSignal.timeout(10000));
    const input = profile({ roots: [{ rootId: roots[0].id, segments: [] }] });
    const preview = await collectOrganizationCreatorPreview(emptyConfig, apiKey, input, revision,
      AbortSignal.timeout(10000), () => { throw new Error("Filesystem must not be accessed"); });
    assert.equal(preview.albums[0].name, "Trip");
    assert.equal(preview.selectedAssetCount, 1);
    assert.equal(preview.executionAllowed, false);
  } finally { mock.restore(); }
});

test("creator folder browser derives immediate ancestors and deduplicates folder paths without reading assets", async () => {
  const mock = mockImmich({ folderPaths: ["/external/First", "/external/First/Deep/Leaf",
    "/external/Later/Nested", "/external/First", "/external-other/NotSelected", "/another/Private"] });
  try {
    const emptyConfig = testConfig("/synthetic");
    const [root] = await collectCreatorLibraryRoots(emptyConfig, apiKey, AbortSignal.timeout(10000));
    const listing = await listCreatorLibraryFolders(emptyConfig, apiKey, root, [], AbortSignal.timeout(10000));
    assert.deepEqual(listing.entries.map((entry) => entry.name), ["First", "Later"]);
    assert.deepEqual((await listCreatorLibraryFolders(emptyConfig, apiKey, root, ["Later"],
      AbortSignal.timeout(10000))).entries.map((entry) => entry.name), ["Nested"]);
    assert.ok(!mock.calls.some((call) => call.path === "search/metadata"));
  } finally { mock.restore(); }
});

test("creator folder browser lists four folders in a 460000 asset library using one folder request", async () => {
  const names = ["One", "Two", "Three", "Four"];
  const timeline = Array.from({ length: 460000 }, (_, index) => ({
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, "0")}`,
    ownerId: owner, libraryId, originalPath: `/external/${names[index % names.length]}/${index}.jpg`
  }));
  const mock = mockImmich({ timeline });
  try {
    const [root] = await collectCreatorLibraryRoots(config(), apiKey, AbortSignal.timeout(10000));
    const listing = await listCreatorLibraryFolders(config(), apiKey, root, [], AbortSignal.timeout(10000));
    assert.deepEqual(listing.entries.map((entry) => entry.name), ["Four", "One", "Three", "Two"]);
    assert.equal(mock.calls.filter((call) => call.path === "view/folder/unique-paths").length, 1);
    assert.equal(mock.calls.filter((call) => call.path === "search/metadata").length, 0);
  } finally { mock.restore(); }
});

test("creator folder browser rejects malformed or oversized folder listings without partial results", async () => {
  for (const folderPaths of [{ paths: [] }, ["/external/Trip", null], ["/external/Trip/../Other"],
    ["/external/Trip/"], Array.from({ length: 1001 }, (_, index) => `/external/Folder${index}`)]) {
    const mock = mockImmich({ folderPaths });
    try {
      const [root] = await collectCreatorLibraryRoots(config(), apiKey, AbortSignal.timeout(10000));
      await assert.rejects(listCreatorLibraryFolders(config(), apiKey, root, [], AbortSignal.timeout(10000)),
        /Ungültig|ungültig|mehr als 1000/);
    } finally { mock.restore(); }
  }
});

test("creator folder browser reports missing folder.read without falling back to asset scans", async () => {
  const mock = mockImmich({ denyFolderRead: true });
  try {
    const [root] = await collectCreatorLibraryRoots(config(), apiKey, AbortSignal.timeout(10000));
    await assert.rejects(listCreatorLibraryFolders(config(), apiKey, root, [], AbortSignal.timeout(10000)),
      (error) => error.statusCode === 403 && /folder.read/.test(error.message));
    assert.equal(mock.calls.filter((call) => call.path === "search/metadata").length, 0);
  } finally { mock.restore(); }
});

test("creator folder API supports library selections without mounting them in the mapper", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-creator-folders-")), settings = testConfig(join(root, "data"));
  const database = await openDatabase(settings), operations = await OrganizationOperations.open(settings.dataDir), app = Fastify();
  const mock = mockImmich();
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, settings);
    registerAlbumOrganizationRoutes(app, settings, database, encryptionKey, operations);
    const rootsUrl = "/api/admin/album-organization/creator-roots";
    assert.equal((await app.inject({ url: rootsUrl })).statusCode, 401);
    const headers = await login(app);
    database.prepare("UPDATE users SET immich_api_key=? WHERE id=?").run(encryptSecret(apiKey, encryptionKey), admin.id);
    const response = await app.inject({ url: rootsUrl, headers });
    assert.equal(response.statusCode, 200);
    const libraryRoot = response.json().roots[0];
    assert.equal(libraryRoot.label, "/external");
    const folders = await app.inject({ url: `/api/admin/album-organization/creator-folders?rootId=${libraryRoot.id}&segments=%5B%5D`, headers });
    assert.equal(folders.statusCode, 200);
    assert.deepEqual(folders.json().entries.map((entry) => entry.name), ["Trip"]);
    const input = profile({ roots: [{ rootId: libraryRoot.id, segments: [] }] });
    const saved = await app.inject({ method: "PUT", url: "/api/admin/album-organization/creator-profiles", headers,
      payload: { expectedRevision: null, profiles: [input] } });
    assert.equal(saved.statusCode, 200);
    const preview = await app.inject({ method: "POST", url: "/api/admin/album-organization/creator-preview", headers,
      payload: { profileId: input.id, expectedRevision: saved.json().revision } });
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.json().albums[0].name, "Trip");
  } finally {
    mock.restore(); await app.close(); operations.close(); database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("creator naming implements count, contiguous positive range and deepest folder, not a discrete list", () => {
  const chunks = ["Year", "Trip", "Day"];
  for (const [levels, expected] of [[[1], "Year"], [[2], "Year / Trip"], [[64], "Year / Trip / Day"],
    [[-1], "Day"], [[2, 3], "Trip / Day"], [[2, 64], "Trip / Day"], [[4, 5], null]]) {
    assert.equal(organizationCreatorAlbumName(chunks, levels, " / "), expected);
  }
  assert.equal(organizationCreatorAlbumName([], [-1], " "), null);
  assert.equal(organizationCreatorAlbumName(["  Trip  "], [-1], " "), "Trip");
  for (const invalid of [[], [0], [-2], [-1, 2], [3, 1], [1, 3, 5], [65]]) {
    assert.throws(() => organizationCreatorAlbumName(chunks, invalid, " "), { statusCode: 400 });
  }
  assert.throws(() => organizationCreatorAlbumName(["a".repeat(256)], [-1], " "), { statusCode: 422 });
});
test("read-only preview plans create/append, counts existing membership, suppresses companions and exposes no paths or keys", async () => {
  const photo = asset("/external/Trip/photo.jpg"), video = asset("/external/Trip/video.mov", { type: "VIDEO" });
  const archivedPhoto = asset("/external/Trip/archived.jpg", { visibility: "archive", livePhotoVideoId: video.id });
  const fresh = asset("/external/New/image.jpg"), direct = asset("/external/root.jpg"), outside = asset("/external-other/NotOurs/image.jpg");
  const mock = mockImmich({ timeline: [photo, video, fresh, direct, outside], archive: [archivedPhoto],
    albums: [target({ assetCount: 1 })], albumAssets: [photo] });
  try {
    const input = profile({ includeAssignedAssets: true });
    const preview = await collect(input);
    assert.deepEqual(preview.albums, [
      { name: "New", action: "create", assetCount: 1, addCount: 1, existingAssetCount: 0, conflicts: [] },
      { name: "Trip", action: "append", assetCount: 1, addCount: 0, existingAssetCount: 1, conflicts: [] }
    ]);
    assert.deepEqual(preview.skipped, { outsideSelection: 1, directlyInRoot: 1, livePhotoVideo: 1, emptyName: 0 });
    assert.equal(preview.scannedAssetCount, 6);
    assert.equal(preview.selectedAssetCount, 2);
    assert.equal(preview.executionAllowed, false);
    assert.deepEqual(preview.missingWritePermissions, ["album.create", "albumAsset.create"]);
    assert.deepEqual(parseOrganizationCreatorPreview(preview, input.id, revision), preview);
    for (const secret of [apiKey, owner, libraryId, albumId, photo.id, "/private/", "/external/"]) {
      assert.ok(!JSON.stringify(preview).includes(secret), `Leaked ${secret}`);
    }
    assert.equal(mock.calls.filter((call) => call.path === "search/metadata" && call.body.isNotInAlbum).length, 0);
    assert.equal((await collect(input)).previewId, preview.previewId);
  } finally { mock.restore(); }
});
test("private execution plan rechecks the approved preview and binds exact additions and existing memberships", async () => {
  const existing = asset("/external/Trip/existing.jpg"), added = asset("/external/Trip/new.jpg");
  const fresh = asset("/external/New/image.jpg"), foreign = asset("/external/Trip/foreign.jpg", { ownerId: randomUUID() });
  const mock = mockImmich({ timeline: [existing, added, fresh, foreign], albums: [target({ assetCount: 1 })], albumAssets: [existing],
    transform: (data, call) => call.path === "api-keys/me" ? { permissions: ["all"] } : data });
  try {
    const input = profile({ includeAssignedAssets: true });
    const preview = await collect(input);
    const plan = await collectOrganizationCreatorExecutionPlan(config(), apiKey, input, revision, preview.previewId,
      AbortSignal.timeout(10000), inspectFolder);
    assert.deepEqual(plan, { previewId: preview.previewId, profileId: input.id, profileRevision: revision, ownerId: owner,
      albums: [
        { name: "New", albumId: null, beforeAssetIds: [], addAssetIds: [fresh.id] },
        { name: "Trip", albumId, beforeAssetIds: [existing.id], addAssetIds: [added.id] }
      ] });
    assert.deepEqual(normalizeOrganizationCreatorIntent({ operationId: randomUUID(), ...plan }).albums, plan.albums);
    assert.ok(!JSON.stringify(preview).includes(fresh.id));
    await assert.rejects(collectOrganizationCreatorExecutionPlan(config(), apiKey, input, revision, "0".repeat(64),
      AbortSignal.timeout(10000), inspectFolder), /Vorschau ist veraltet/);
    await assert.rejects(collectOrganizationCreatorExecutionPlan(config(), apiKey, input, revision, "invalid",
      AbortSignal.timeout(10000), inspectFolder), { statusCode: 400 });
  } finally { mock.restore(); }
});
test("private execution plans reject missing write permissions, unresolved conflicts and empty previews", async () => {
  for (const [options, expected] of [
    [{}, { statusCode: 403 }],
    [{ albums: [target({ ownerId: randomUUID() })],
      transform: (data, call) => call.path === "api-keys/me" ? { permissions: ["all"] } : data }, { statusCode: 409 }],
    [{ timeline: [], transform: (data, call) => call.path === "api-keys/me" ? { permissions: ["all"] } : data }, { statusCode: 409 }]
  ]) {
    const mock = mockImmich(options);
    try {
      const input = profile(), preview = await collect(input);
      await assert.rejects(collectOrganizationCreatorExecutionPlan(config(), apiKey, input, revision, preview.previewId,
        AbortSignal.timeout(10000), inspectFolder), expected);
    } finally { mock.restore(); }
  }
});
test("private execution plan rejects a genuinely changed preview and rechecks write rights", async () => {
  const source = asset("/external/Trip/a.jpg");
  let writeAllowed = true;
  const mock = mockImmich({ timeline: [source],
    transform: (data, call) => call.path === "api-keys/me" && writeAllowed ? { permissions: ["all"] } : data });
  try {
    const input = profile(), preview = await collect(input);
    writeAllowed = false;
    await assert.rejects(collectOrganizationCreatorExecutionPlan(config(), apiKey, input, revision, preview.previewId,
      AbortSignal.timeout(10000), inspectFolder), { statusCode: 403 });
    writeAllowed = true;
    source.originalPath = "/external/Other/a.jpg";
    await assert.rejects(collectOrganizationCreatorExecutionPlan(config(), apiKey, input, revision, preview.previewId,
      AbortSignal.timeout(10000), inspectFolder), /Vorschau ist veraltet/);
  } finally { mock.restore(); }
});
test("private execution plan enforces exact journal album-count and membership limits", async () => {
  const many = Array.from({ length: 101 }, (_, index) => asset(`/external/Trip${index}/a.jpg`));
  const mock = mockImmich({ timeline: many,
    transform: (data, call) => call.path === "api-keys/me" ? { permissions: ["all"] } : data });
  try {
    const input = profile(), preview = await collect(input);
    await assert.rejects(collectOrganizationCreatorExecutionPlan(config(), apiKey, input, revision, preview.previewId,
      AbortSignal.timeout(10000), inspectFolder), /1 bis 100 Albumziele/);
    many.pop();
    const boundary = await collect(input);
    const plan = await collectOrganizationCreatorExecutionPlan(config(), apiKey, input, revision, boundary.previewId,
      AbortSignal.timeout(10000), inspectFolder);
    assert.equal(plan.albums.length, 100);
    normalizeOrganizationCreatorIntent({ operationId: randomUUID(), ...plan });
  } finally { mock.restore(); }

  const prior = Array.from({ length: 1000 }, (_, index) => asset(`/external/Old/${index}.jpg`));
  const targetMock = mockImmich({ timeline: [asset("/external/Trip/new.jpg")], albumAssets: prior,
    albums: [target({ assetCount: prior.length })],
    transform: (data, call) => call.path === "api-keys/me" ? { permissions: ["all"] } : data });
  try {
    const input = profile(), preview = await collect(input);
    await assert.rejects(collectOrganizationCreatorExecutionPlan(config(), apiKey, input, revision, preview.previewId,
      AbortSignal.timeout(10000), inspectFolder), /Albumgrößengrenze/);
  } finally { targetMock.restore(); }
});
test("default selection excludes assigned assets, requests fresh memberships and never turns empty scope into success-shaped execution", async () => {
  const first = asset("/external/Trip/a.jpg"), assigned = asset("/external/Assigned/b.jpg");
  const mock = mockImmich({ timeline: [first, assigned], candidates: [first] });
  try {
    const input = profile(), result = await collect(input);
    assert.deepEqual(result.albums.map((album) => album.name), ["Trip"]);
    assert.equal(mock.calls.filter((call) => call.path === "search/metadata" && call.body.isNotInAlbum).length, 2);
    const empty = await collect(profile({ roots: [{ rootId: "test", segments: ["Absent"] }] }));
    assert.equal(empty.selectedAssetCount, 0); assert.deepEqual(empty.albums, []); assert.equal(empty.executionAllowed, false);
    assert.deepEqual(parseOrganizationCreatorPreview(result, input.id, revision), result);
  } finally { mock.restore(); }
});
test("name conflicts, Unicode normalization and foreign targets are explicit rather than arbitrarily merged", async () => {
  for (const [options, expected] of [
    [{ timeline: [asset("/external/A/Trip/a.jpg"), asset("/external/B/Trip/b.jpg")] }, "multiple_source_folders"],
    [{ albums: [target(), target({ id: randomUUID() })] }, "ambiguous_existing_album"],
    [{ albums: [target({ ownerId: randomUUID() })] }, "foreign_album"],
    [{ timeline: [asset("/external/Caf\u00e9/a.jpg"), asset("/external/Cafe\u0301/b.jpg")] }, "normalized_name_collision"]
  ]) {
    const mock = mockImmich(options);
    try {
      const input = profile(), result = await collect(input);
      assert.equal(result.albums.length, 1);
      assert.equal(result.albums[0].action, "conflict");
      assert.ok(result.albums[0].conflicts.includes(expected));
      assert.equal(result.albums[0].addCount, null);
      assert.equal(result.albums[0].existingAssetCount, null);
      parseOrganizationCreatorPreview(result, input.id, revision);
    } finally { mock.restore(); }
  }
});
test("version, permissions, malformed responses, stale snapshots and invalid library eligibility fail closed", async () => {
  for (const [mutate, code] of [
    [(data, call) => call.path === "server/version" ? { major: 3, minor: 4, patch: 0 } : data, 409],
    [(data, call) => call.path === "api-keys/me" ? { permissions: ["asset.read"] } : data, 403],
    [(data, call) => call.path === "api-keys/me" ? { permissions: [false] } : data, 502],
    [(data, call) => call.path === "users/me" ? { id: "invalid" } : data, 502],
    [(data, call) => call.path === "libraries" ? [{ ...data[0], ownerId: randomUUID() }] : data, 409],
    [(data, call) => call.path === "libraries" ? [...data, { ...data[0], id: randomUUID() }] : data, 409],
    [(data, call) => { if (call.path === "search/metadata" && data.assets.items.length) data.assets.items[0].isOffline = true; return data; }, 409],
    [(data, call) => { if (call.path === "search/metadata") data.assets.items[0].ownerId = "invalid"; return data; }, 502],
    [(data, call) => { if (call.path === "search/metadata") data.assets.nextPage = "500"; return data; }, 502],
    [(data, call) => { if (call.path === "search/metadata") data.assets.count++; return data; }, 502],
    [(data, call, count) => { if (call.path === "search/metadata" && count > 1 && data.assets.items.length) data.assets.items[0].updatedAt = "2026-12-02T15:01:00Z"; return data; }, 409],
    [(data, call) => call.path.startsWith("assets/") ? { ...data, updatedAt: "2026-12-02T15:01:00Z" } : data, 409],
    [(data, call, count) => call.path === "libraries" && count > 1 ? [{ ...data[0], updatedAt: "2026-12-02T15:01:00Z" }] : data, 409],
    [(data, call, count) => call.path === "albums" && count > 1 ? [target()] : data, 409]
  ]) {
    const mock = mockImmich({ transform: mutate });
    try { await assert.rejects(collect(), { statusCode: code }); } finally { mock.restore(); }
  }
});
test("bounds, duplicate IDs, replaced directories, aborts and physically identical roots never return a partial preview", async () => {
  const tooMany = Array.from({ length: 1001 }, (_, index) => asset(`/external/Trip/${index}.jpg`));
  for (const options of [{ timeline: tooMany }, { timeline: tooMany.slice(0, 1000), archive: [asset("/external/Trip/a.jpg", { visibility: "archive" })] }]) {
    const mock = mockImmich(options);
    try { await assert.rejects(collect(), { statusCode: 422 }); } finally { mock.restore(); }
  }
  const duplicate = asset("/external/Trip/a.jpg"), mock = mockImmich({ timeline: [duplicate, duplicate] });
  try { await assert.rejects(collect(), { statusCode: 502 }); } finally { mock.restore(); }
  const stable = mockImmich();
  try {
    let reads = 0;
    await assert.rejects(collect(profile(), { inspect: async () => ({ identity: { device: 1n, inode: BigInt(++reads), mountId: "1" }, availableBytes: "1" }) }), { statusCode: 409 });
    await assert.rejects(collect(profile({ roots: [{ rootId: "test", segments: ["A"] }, { rootId: "test", segments: ["B"] }] })), { statusCode: 409 });
    const controller = new AbortController(); controller.abort();
    await assert.rejects(collect(profile(), { signal: controller.signal }), { name: "AbortError" });
    const badConfig = config(); badConfig.organizationSourceMappings = [];
    await assert.rejects(collectOrganizationCreatorPreview(badConfig, apiKey, profile(), revision, AbortSignal.timeout(10000), inspectFolder), { statusCode: 503 });
  } finally { stable.restore(); }
});
test("exactly 1000 visible assets remain previewable without silently truncating", async () => {
  const timeline = Array.from({ length: 1000 }, (_, index) => asset(`/external/Trip/${index}.jpg`));
  const mock = mockImmich({ timeline, transform: (data, call) => call.path === "api-keys/me" ? { permissions: ["all"] } : data });
  try {
    const input = profile({ includeAssignedAssets: true }), result = await collect(input);
    assert.equal(result.scannedAssetCount, 1000);
    assert.equal(result.selectedAssetCount, 1000);
    assert.equal(result.albums[0].addCount, 1000);
    assert.deepEqual(result.missingWritePermissions, []);
    parseOrganizationCreatorPreview(result, input.id, revision);
  } finally { mock.restore(); }
});
test("partner assets and relative internal paths cannot become assignments in the personal external-library preview", async () => {
  const foreign = asset("/external/Private/foreign.jpg", { ownerId: randomUUID() });
  const uploaded = asset("upload/library/internal.jpg", { libraryId: null });
  const own = asset("/external/Trip/own.jpg");
  const mock = mockImmich({ timeline: [foreign, uploaded, own] });
  try {
    const result = await collect();
    assert.deepEqual(result.albums.map((album) => album.name), ["Trip"]);
    assert.equal(result.skipped.outsideSelection, 2);
    assert.ok(!mock.calls.some((call) => call.path === `assets/${foreign.id}`));
  } finally { mock.restore(); }
});
test("target membership changes, overlarge target inventories and initially changed candidate metadata block the preview", async () => {
  const photo = asset("/external/Trip/photo.jpg");
  for (const options of [
    { albums: [target({ assetCount: 1001 })], timeline: [photo] },
    { albums: [target({ assetCount: 1 })], timeline: [photo], albumAssets: [photo],
      transform: (data, call, count) => {
        if (call.path === "search/metadata" && call.body.albumIds && count > 1) data.assets.items[0].id = randomUUID();
        return data;
      } },
    { timeline: [photo], candidates: [{ ...photo, updatedAt: "2026-12-02T15:02:00Z" }] }
  ]) {
    const mock = mockImmich(options);
    try { await assert.rejects(collect(), { statusCode: options.albums?.[0].assetCount === 1001 ? 422 : 409 }); }
    finally { mock.restore(); }
  }
});
test("frontend rejects executable, inconsistent, misbound and malformed creator previews", async () => {
  const mock = mockImmich();
  try {
    const input = profile(), valid = await collect(input);
    for (const mutate of [
      p => { p.executionAllowed = true; }, p => { p.mode = "DELETE_ALL"; }, p => { p.profileId = randomUUID(); },
      p => { p.profileRevision = "b".repeat(64); }, p => { p.previewId = "bad"; }, p => { p.immichVersion = "latest"; },
      p => { p.checkedAt = "bad"; }, p => { p.scannedAssetCount = -1; }, p => { p.selectedAssetCount++; },
      p => { p.skipped.emptyName = 1001; }, p => { delete p.skipped.outsideSelection; },
      p => { p.missingWritePermissions = ["all"]; }, p => { p.albums[0].addCount = 0; },
      p => { p.albums[0].action = "conflict"; }, p => { p.albums[0].conflicts = ["arbitrary"]; },
      p => { p.albums.push(structuredClone(p.albums[0])); }, p => { p.albums[0].assetCount = 0; }
    ]) { const invalid = structuredClone(valid); mutate(invalid); assert.throws(() => parseOrganizationCreatorPreview(invalid, input.id, revision)); }
  } finally { mock.restore(); }
});
test("real Linux folder checks refuse symlinks and preview leaves source bytes untouched", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-creator-fs-")), mock = mockImmich();
  try {
    await mkdir(join(root, "Trip")); await writeFile(join(root, "Trip", "a.jpg"), "Synthetic media bytes");
    const liveConfig = config(); liveConfig.organizationRoots[0].path = root;
    const result = await collectOrganizationCreatorPreview(liveConfig, apiKey, profile(), revision, AbortSignal.timeout(10000));
    assert.equal(result.selectedAssetCount, 1);
    assert.equal(await readFile(join(root, "Trip", "a.jpg"), "utf8"), "Synthetic media bytes");
    await symlink(join(root, "Trip"), join(root, "Alias"));
    await assert.rejects(collectOrganizationCreatorPreview(liveConfig, apiKey,
      profile({ roots: [{ rootId: "test", segments: ["Alias"] }] }), revision, AbortSignal.timeout(10000)), { statusCode: 503 });
  } finally { mock.restore(); await rm(root, { recursive: true, force: true }); }
});

test("preview API is admin-only, revision-bound, read-only for backups and excludes concurrent/stale operations", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-creator-api-")), settings = testConfig(join(root, "data"), { backupDir: join(root, "backups") });
  settings.organizationRoots = config().organizationRoots;
  const database = await openDatabase(settings), operations = await OrganizationOperations.open(settings.dataDir), app = Fastify();
  const url = "/api/admin/album-organization/creator-preview";
  let release, entered, collectCalls = 0, collector;
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, settings);
    registerAccessRoutes(app, database, encryptionKey);
    const manager = await registerAdminRoutes(app, database, settings, operations);
    registerAlbumOrganizationRoutes(app, settings, database, encryptionKey, operations,
      undefined, undefined, undefined, undefined, undefined, undefined, async (...args) => { collectCalls++; return collector(...args); });
    const input = profile(), saved = saveOrganizationCreatorProfiles(database, encryptionKey, admin.id,
      { expectedRevision: null, profiles: [input] }, settings.organizationRoots);
    const headers = await login(app), payload = { profileId: input.id, expectedRevision: saved.revision };
    assert.equal((await app.inject({ method: "POST", url, payload })).statusCode, 401);
    assert.equal((await app.inject({ method: "POST", url, headers, payload: { ...payload, mode: "CREATE" } })).statusCode, 400);
    assert.equal((await app.inject({ method: "POST", url, headers, payload: { ...payload, expectedRevision: revision } })).statusCode, 409);
    assert.equal((await app.inject({ method: "POST", url, headers, payload: { ...payload, profileId: randomUUID() } })).statusCode, 404);
    database.prepare("UPDATE users SET immich_api_key=? WHERE id=?").run(encryptSecret(apiKey, encryptionKey), admin.id);
    collector = async (_config, key, selected, selectedRevision) => {
      assert.equal(key, apiKey); assert.deepEqual(selected, input); assert.equal(selectedRevision, saved.revision);
      return { executionAllowed: false };
    };
    const ok = await app.inject({ method: "POST", url, headers, payload });
    assert.equal(ok.statusCode, 200); assert.equal(ok.headers["cache-control"], "no-store");
    assert.equal(manager.status().dirty, false);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM albums").get().n, 0);
    const before = collectCalls;
    const started = new Promise((resolve) => { entered = resolve; });
    collector = async () => { entered(); await new Promise((resolve) => { release = resolve; }); return { executionAllowed: false }; };
    const pending = app.inject({ method: "POST", url, headers, payload });
    await started;
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    saveOrganizationCreatorProfiles(database, encryptionKey, admin.id, { expectedRevision: saved.revision, profiles: [] }, settings.organizationRoots);
    release();
    assert.equal((await pending).statusCode, 409);
    assert.equal(collectCalls, before + 1);
    const operation = operations.reserve("creator", admin.id);
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 423);
    operations.finish(operation.id, "rolled_back");
    database.prepare("UPDATE users SET role='user' WHERE id=?").run(admin.id);
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 403);
  } finally {
    if (release) release();
    await app.close(); operations.close(); database.close(); await rm(root, { recursive: true, force: true });
  }
});
