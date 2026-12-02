import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { openDatabase } from "../dist/database.js";
import { registerAccessRoutes } from "../dist/access.js";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { login, registerTestAuth, testConfig } from "./support.mjs";

test("album organization status is admin-only and reads Immich version with the user's key", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-organization-"));
  const config = testConfig(join(root, "data"));
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const calls = [];
  let toolChecks = 0;
  const toolStatus = { dump: { available: true, version: "16.10" }, restore: { available: false, version: null } };
  let versionResponse = () => Response.json({ major: 3, minor: 3, patch: 5 });
  let keyResponse = () => Response.json({ permissions: ["all"] });
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), key: new Headers(init.headers).get("x-api-key"), method: init.method ?? "GET" });
    return String(url).endsWith("/api/api-keys/me") ? keyResponse() : versionResponse();
  };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations, async () => { toolChecks++; return toolStatus; });
    const url = "/api/admin/album-organization/status";
    const toolsUrl = "/api/admin/album-organization/postgres-tools";
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.equal((await app.inject({ url: toolsUrl })).statusCode, 401);
    const headers = await login(app);
    assert.equal((await app.inject({
      method: "POST", url: "/api/users", headers,
      payload: { username: "member", password: "MemberPassword123!" }
    })).statusCode, 201);
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({ url, headers: member })).statusCode, 403);
    assert.equal((await app.inject({ url: toolsUrl, headers: member })).statusCode, 403);
    assert.equal(calls.length, 0);
    assert.equal(toolChecks, 0);
    const tools = await app.inject({ url: toolsUrl, headers });
    assert.equal(tools.statusCode, 200);
    assert.equal(tools.headers["cache-control"], "no-store");
    assert.deepEqual(tools.json(), toolStatus);
    assert.equal(toolChecks, 1);

    const result = await app.inject({ url, headers });
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers["cache-control"], "no-store");
    assert.deepEqual(result.json(), { immichApiKeyConfigured: true, immichVersion: "3.3.5", keyVerification: "verified", missingReadPermissions: [] });
    assert.deepEqual(calls, [
      { url: "http://immich.test/api/server/version", key: config.legacyImmichApiKey, method: "GET" },
      { url: "http://immich.test/api/api-keys/me", key: config.legacyImmichApiKey, method: "GET" }
    ]);
    assert.ok(!result.body.includes(config.legacyImmichApiKey));

    keyResponse = () => Response.json({ permissions: ["album.read"] });
    assert.deepEqual((await app.inject({ url, headers })).json().missingReadPermissions, ["asset.read", "library.read"]);
    keyResponse = () => Response.json({ permissions: ["album.read", "asset.read", "library.read"] });
    assert.deepEqual((await app.inject({ url, headers })).json().missingReadPermissions, []);
    keyResponse = () => Response.json({ permissions: ["asset.read", 42] });
    assert.equal((await app.inject({ url, headers })).statusCode, 502);
    keyResponse = () => new Response("denied", { status: 401 });
    assert.equal((await app.inject({ url, headers })).statusCode, 502);

    versionResponse = () => Response.json({ major: 3, minor: 4, patch: 0 });
    const countBeforeUnsupported = calls.length;
    assert.deepEqual((await app.inject({ url, headers })).json(), {
      immichApiKeyConfigured: true, immichVersion: "3.4.0", keyVerification: "unsupported", missingReadPermissions: []
    });

    assert.equal(calls.length, countBeforeUnsupported + 1);
    versionResponse = () => Response.json({ major: 3, minor: "3", patch: 5 });
    assert.equal((await app.inject({ url, headers })).statusCode, 502);
    versionResponse = () => new Response("not json");
    assert.equal((await app.inject({ url, headers })).statusCode, 502);
    versionResponse = () => new Response("error", { status: 503 });
    assert.equal((await app.inject({ url, headers })).statusCode, 502);
    const count = calls.length;
    database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    const noKey = await app.inject({ url, headers });
    assert.deepEqual(noKey.json(), { immichApiKeyConfigured: false, immichVersion: null, keyVerification: "unconfigured", missingReadPermissions: [] });
    assert.equal(calls.length, count);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("file-evidence endpoint is admin-only and returns only bounded, sanitized evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-evidence-api-"));
  const config = testConfig(join(root, "data"), {
    organizationRoots: [{ id: "fixture", label: "Fixture", path: "/synthetic-private-root" }],
    organizationSourceMappings: [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }],
    organizationPostgres: {
      connection: { kind: "tcp", hostname: "immich-db" }, port: 5432,
      database: "fixture", user: "fixture_reader", passwordFile: "/run/secrets/private.pgpass"
    }
  });
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const albumId = "11111111-1111-4111-8111-111111111111";
  const assetId = "22222222-2222-4222-8222-222222222222";
  let schemaReads = 0;
  let evidenceArguments;
  globalThis.fetch = async (target) => {
    if (String(target).endsWith("/api/server/version")) return Response.json({ major: 3, minor: 3, patch: 5 });
    throw new Error("Unerwartete synthetische Immich-Anfrage");
  };
  try {
    const { encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(
      app, config, database, encryptionKey, operations, undefined,
      async (postgres, version) => {
        schemaReads++;
        assert.deepEqual(postgres, config.organizationPostgres);
        assert.equal(version, "3.3.5");
        return { compatible: true, checked: "asset_file, asset, library" };
      },
      async (...args) => {
        evidenceArguments = args;
        return {
          eligibility: {
            ready: false, partial: false,
            assets: [{ assetId, reasons: ["offline_asset"], state: "blocked" }],
            eligibleAssetIds: [], blockedAssetIds: [assetId], skippedAssetIds: [], skipGroups: [[assetId]]
          },
          fingerprints: [], sidecarFingerprints: [], revision: "a".repeat(64)
        };
      }
    );
    const headers = await login(app);
    assert.equal((await app.inject({
      method: "POST", url: "/api/users", headers,
      payload: { username: "member", password: "MemberPassword123!" }
    })).statusCode, 201);
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({
      method: "POST", url: `/api/admin/album-organization/albums/${albumId}/file-evidence`,
      headers: member
    })).statusCode, 403);
    assert.equal(schemaReads, 0);
    const response = await app.inject({
      method: "POST",
      url: `/api/admin/album-organization/albums/${albumId}/file-evidence`,
      headers
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(schemaReads, 1);
    assert.equal(evidenceArguments[0], config);
    assert.equal(evidenceArguments[1], config.organizationPostgres);
    assert.equal(evidenceArguments[4][0].albumId, albumId);
    assert.equal(evidenceArguments[7], 50_000_000_000);
    assert.deepEqual(response.json(), {
      albumId, immichVersion: "3.3.5", schemaChecked: "asset_file, asset, library",
      maxBytes: 50_000_000_000, ready: false, partial: false,
      revision: "a".repeat(64), skipGroups: [[assetId]],
      eligibility: [{ assetId, reasons: ["offline_asset"], state: "blocked" }],
      counts: {
        assets: 1, eligible: 0, blocked: 1, skipped: 0,
        originals: 0, originalBytes: 0, sidecars: 0, sidecarBytes: 0
      }
    });
    assert.ok(!response.body.includes("/synthetic-private-root"));
    assert.ok(!response.body.includes("/run/secrets/private.pgpass"));
    for (const payload of [
      null, [], {}, { decisions: [], unknown: true }, { decisions: [], expectedRevision: null },
      { decisions: [{ assetId, action: "skip", expectedReasons: ["offline_asset"] }] },
      { expectedRevision: "a".repeat(64), decisions: [{ assetId, action: "move", expectedReasons: ["offline_asset"] }] },
      { expectedRevision: "a".repeat(64), decisions: [{ assetId, action: "skip", expectedReasons: ["future_reason"] }] },
      { expectedRevision: "a".repeat(64), decisions: [{ assetId, action: "skip", expectedReasons: [] }] },
      { expectedRevision: "a".repeat(64), decisions: [{ assetId, action: "skip", expectedReasons: ["offline_asset", "offline_asset"] }] },
      { expectedRevision: "a".repeat(64), decisions: Array(2).fill({ assetId, action: "skip", expectedReasons: ["offline_asset"] }) },
      { expectedRevision: "a".repeat(64), decisions: [{ assetId, action: "skip", expectedReasons: ["offline_asset"], force: true }] },
      { expectedRevision: "a".repeat(64), decisions: Array(1001).fill({ assetId, action: "skip", expectedReasons: ["offline_asset"] }) }
    ]) {
      const invalid = await app.inject({ method: "POST",
        url: `/api/admin/album-organization/albums/${albumId}/file-evidence`,
        payload: JSON.stringify(payload), headers: { ...headers, "content-type": "application/json" } });
      assert.equal(invalid.statusCode, 400, invalid.body);
      assert.equal(schemaReads, 1);
    }
    const decision = { assetId, action: "skip", expectedReasons: ["offline_asset"] };
    const selected = await app.inject({ method: "POST",
      url: `/api/admin/album-organization/albums/${albumId}/file-evidence`, headers,
      payload: { expectedRevision: "a".repeat(64), decisions: [decision] } });
    assert.equal(selected.statusCode, 200, selected.body);
    assert.deepEqual(evidenceArguments[12], [decision]);
    assert.equal(evidenceArguments[13], "a".repeat(64));
    assert.equal(schemaReads, 2);
    const postgres = config.organizationPostgres;
    config.organizationPostgres = null;
    const unavailable = await app.inject({
      method: "POST",
      url: `/api/admin/album-organization/albums/${albumId}/file-evidence`,
      headers
    });
    assert.equal(unavailable.statusCode, 503);
    assert.equal(schemaReads, 2);
    config.organizationPostgres = postgres;
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("album inventory is admin-only, checks the live version and never returns asset IDs or paths", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-inventory-api-"));
  const config = testConfig(join(root, "data"));
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const albumId = "11111111-1111-4111-8111-111111111111";
  const assetId = "22222222-2222-4222-8222-222222222222";
  const url = `/api/admin/album-organization/albums/${albumId}/inventory`;
  const calls = [];
  let version = { major: 3, minor: 3, patch: 5 };
  let markerCount = 1;
  let responseStatus = 200;
  globalThis.fetch = async (target, init) => {
    const path = String(target);
    calls.push({ path, method: init.method ?? "GET", key: new Headers(init.headers).get("x-api-key") });
    if (path.endsWith("/api/server/version")) return Response.json(version);
    if (responseStatus !== 200) return new Response("denied", { status: responseStatus });
    if (path.endsWith(`/api/albums/${albumId}`)) {
      return Response.json({ id: albumId, assetCount: markerCount, updatedAt: "2026-01-01T10:00:00.000Z" });
    }
    if (path.endsWith("/api/search/metadata")) {
      assert.deepEqual(JSON.parse(init.body), { albumIds: [albumId], page: 1, size: 1000 });
      return Response.json({ assets: {
        items: [{ id: assetId, originalPath: "/synthetic/private" }], count: 1, total: 1, nextPage: null
      } });
    }
    throw new Error("Unerwartete synthetische Immich-Anfrage");
  };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    const anonymous = await app.inject({ url });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.headers["cache-control"], "no-store");
    const headers = await login(app);
    await app.inject({ method: "POST", url: "/api/users", headers, payload: { username: "member", password: "MemberPassword123!" } });
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({ url, headers: member })).statusCode, 403);
    assert.equal(calls.length, 0);

    const response = await app.inject({ url, headers });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json(), { albumId, assetCount: 1 });
    assert.ok(!response.body.includes(assetId));
    assert.ok(!response.body.includes("/synthetic/private"));
    assert.ok(calls.every(({ key }) => key === config.legacyImmichApiKey));
    assert.deepEqual(calls.map(({ method }) => method), ["GET", "GET", "POST", "GET"]);

    calls.length = 0;
    version = { major: 3, minor: 4, patch: 0 };
    assert.equal((await app.inject({ url, headers })).statusCode, 409);
    assert.equal(calls.length, 1);
    version = { major: 3, minor: 3, patch: 5 };
    markerCount = 2;
    assert.equal((await app.inject({ url, headers })).statusCode, 409);
    markerCount = 1;
    responseStatus = 403;
    assert.equal((await app.inject({ url, headers })).statusCode, 502);
    assert.equal((await app.inject({ url: "/api/admin/album-organization/albums/invalid/inventory", headers })).statusCode, 400);
    calls.length = 0;
    database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ url, headers })).statusCode, 503);
    assert.equal(calls.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("asset details are admin-only, uncached and expose counts rather than asset paths or IDs", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-asset-details-"));
  const config = testConfig(join(root, "data"));
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const albumId = "11111111-1111-4111-8111-111111111111";
  const assetId = "22222222-2222-4222-8222-222222222222";
  const ownerId = "33333333-3333-4333-8333-333333333333";
  const liveId = "44444444-4444-4444-8444-444444444444";
  const url = `/api/admin/album-organization/albums/${albumId}/asset-details`;
  let version = { major: 3, minor: 3, patch: 5 };
  let failDetails = false;
  let changeDetails = false;
  let detailReads = 0;
  let calls = 0;
  globalThis.fetch = async (target, init) => {
    calls++;
    assert.equal(new Headers(init.headers).get("x-api-key"), config.legacyImmichApiKey);
    const path = String(target);
    if (path.endsWith("/api/server/version")) return Response.json(version);
    if (path.endsWith(`/api/albums/${albumId}`)) return Response.json({
      id: albumId, assetCount: 1, updatedAt: "2026-01-01T10:00:00Z"
    });
    if (path.endsWith("/api/search/metadata")) return Response.json({
      assets: { items: [{ id: assetId }], count: 1, total: 1, nextPage: null }
    });
    if (path.endsWith(`/api/assets/${assetId}`)) {
      detailReads++;
      if (failDetails) return new Response("denied", { status: 403 });
      return Response.json({
        id: assetId, ownerId, originalPath: "/synthetic/private", originalFileName: "photo.jpg",
        libraryId: null, livePhotoVideoId: liveId, updatedAt: "2026-01-01T10:00:00Z",
        isTrashed: true, isOffline: changeDetails && detailReads > 1
      });
    }
    throw new Error("Unerwartete synthetische Immich-Anfrage");
  };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    const anonymous = await app.inject({ url });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.headers["cache-control"], "no-store");
    const headers = await login(app);
    await app.inject({ method: "POST", url: "/api/users", headers, payload: { username: "member", password: "MemberPassword123!" } });
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({ url, headers: member })).statusCode, 403);
    assert.equal(calls, 0);
    const result = await app.inject({ url, headers });
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers["cache-control"], "no-store");
    assert.deepEqual(result.json(), {
      albumId, assetCount: 1, trashedCount: 1, offlineCount: 0, livePhotoCount: 1, withoutLibraryCount: 1
    });
    assert.ok(!result.body.includes(assetId));
    assert.ok(!result.body.includes(liveId));
    assert.ok(!result.body.includes("/synthetic"));
    detailReads = 0;
    changeDetails = true;
    assert.equal((await app.inject({ url, headers })).statusCode, 409);
    changeDetails = false;
    failDetails = true;
    assert.equal((await app.inject({ url, headers })).statusCode, 502);
    version = { major: 3, minor: 4, patch: 0 };
    const before = calls;
    assert.equal((await app.inject({ url, headers })).statusCode, 409);
    assert.equal(calls, before + 1);
    database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ url, headers })).statusCode, 503);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("available albums use the personal key without registering mapper albums", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-available-albums-"));
  const config = testConfig(join(root, "data"));
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const id = "11111111-1111-4111-8111-111111111111";
  const url = "/api/admin/album-organization/available-albums";
  let version = { major: 3, minor: 3, patch: 5 };
  let albumResponse = () => Response.json([{ id, albumName: "Fixture", privateField: "not returned" }]);
  let calls = 0;
  globalThis.fetch = async (target, init) => {
    calls++;
    assert.equal(new Headers(init.headers).get("x-api-key"), config.legacyImmichApiKey);
    return String(target).endsWith("/api/server/version") ? Response.json(version) : albumResponse();
  };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    const anonymous = await app.inject({ url });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.headers["cache-control"], "no-store");
    const headers = await login(app);
    await app.inject({ method: "POST", url: "/api/users", headers, payload: { username: "member", password: "MemberPassword123!" } });
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({ url, headers: member })).statusCode, 403);
    assert.equal(calls, 0);
    const before = database.prepare("SELECT COUNT(*) AS count FROM albums").get().count;
    const response = await app.inject({ url, headers });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json(), { albums: [{ id, albumName: "Fixture" }] });
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM albums").get().count, before);
    for (const invalid of [null, {}, [{ id, albumName: "x" }, { id, albumName: "y" }],
      [{ id: "invalid", albumName: "x" }], [{ id, albumName: "x".repeat(1025) }]]) {
      albumResponse = () => Response.json(invalid);
      assert.equal((await app.inject({ url, headers })).statusCode, 502);
    }
    albumResponse = () => new Response("denied", { status: 403 });
    assert.equal((await app.inject({ url, headers })).statusCode, 502);
    version = { major: 3, minor: 4, patch: 0 };
    const count = calls;
    assert.equal((await app.inject({ url, headers })).statusCode, 409);
    assert.equal(calls, count + 1);
    database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ url, headers })).statusCode, 503);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("album overlaps are admin-only, bounded and return grouped counts without asset data", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-overlaps-api-"));
  const config = testConfig(join(root, "data"));
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const albums = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333"
  ];
  const assets = [
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
  ];
  const contents = [[assets[0], assets[1]], [assets[0], assets[1]], [assets[1]]];
  const url = "/api/admin/album-organization/album-overlaps";
  let version = { major: 3, minor: 3, patch: 5 };
  let calls = 0;
  let deniedAlbum = null;
  globalThis.fetch = async (target, init) => {
    calls++;
    assert.equal(new Headers(init.headers).get("x-api-key"), config.legacyImmichApiKey);
    const path = String(target);
    if (path.endsWith("/api/server/version")) return Response.json(version);
    const albumId = path.endsWith("/api/search/metadata") ? JSON.parse(init.body).albumIds[0] : path.split("/").at(-1);
    const index = albums.indexOf(albumId);
    assert.notEqual(index, -1);
    if (albumId === deniedAlbum) return new Response("denied", { status: 403 });
    if (path.endsWith("/api/search/metadata")) return Response.json({
      assets: { items: contents[index].map((id) => ({ id, originalPath: "/synthetic/private" })),
        count: contents[index].length, total: contents[index].length, nextPage: null }
    });
    return Response.json({ id: albumId, assetCount: contents[index].length, updatedAt: "2026-01-01T10:00:00Z" });
  };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    const payload = { albumIds: [...albums].reverse() };
    const anonymous = await app.inject({ method: "POST", url, payload });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.headers["cache-control"], "no-store");
    const headers = await login(app);
    await app.inject({ method: "POST", url: "/api/users", headers, payload: { username: "member", password: "MemberPassword123!" } });
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({ method: "POST", url, headers: member, payload })).statusCode, 403);
    assert.equal(calls, 0);
    for (const invalid of [{}, { albumIds: [] }, { albumIds: [albums[0]] },
      { albumIds: [albums[0], albums[0]] }, { albumIds: [albums[0], "invalid"] },
      { albumIds: Array(11).fill(albums[0]) }]) {
      assert.equal((await app.inject({ method: "POST", url, headers, payload: invalid })).statusCode, 400);
    }
    assert.equal(calls, 0);
    const response = await app.inject({ method: "POST", url, headers, payload });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json(), { albumIds: albums, groups: [
      { albumIds: albums, assetCount: 1 }, { albumIds: albums.slice(0, 2), assetCount: 1 }
    ] });
    assert.ok(!response.body.includes(assets[0]));
    assert.ok(!response.body.includes("/synthetic"));
    deniedAlbum = albums[1];
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 502);
    deniedAlbum = null;
    version = { major: 3, minor: 4, patch: 0 };
    const before = calls;
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 409);
    assert.equal(calls, before + 1);
    database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 503);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("folder discovery is admin-only, uncached and returns no configured filesystem paths or raw pool identifiers", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-folder-api-"));
  const config = testConfig(join(root, "data"), { organizationRoots: [{
    id: "photos", label: "Fotos", path: "/synthetic-private-root", capacityPoolId: "private-pool-identifier"
  }] });
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  try {
    const { encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    const rootsUrl = "/api/admin/album-organization/folder-roots";
    const foldersUrl = "/api/admin/album-organization/folders";
    const capacityUrl = "/api/admin/album-organization/folder-capacity";
    for (const url of [rootsUrl, foldersUrl, capacityUrl]) {
      const response = await app.inject({ url });
      assert.equal(response.statusCode, 401);
      assert.equal(response.headers["cache-control"], "no-store");
    }
    const admin = await login(app);
    await app.inject({ method: "POST", url: "/api/users", headers: admin, payload: { username: "member", password: "MemberPassword123!" } });
    const member = await login(app, "member", "MemberPassword123!");
    for (const url of [rootsUrl, foldersUrl, capacityUrl]) {
      const response = await app.inject({ url, headers: member });
      assert.equal(response.statusCode, 403);
      assert.equal(response.headers["cache-control"], "no-store");
    }
    const result = await app.inject({ url: rootsUrl, headers: admin });
    assert.equal(result.headers["cache-control"], "no-store");
    assert.deepEqual(result.json(), { roots: [{ id: "photos", label: "Fotos" }] });
    assert.ok(!result.body.includes(config.organizationRoots[0].path));
    assert.ok(!result.body.includes(config.organizationRoots[0].capacityPoolId));
    for (const [url, statusCode] of [
      [foldersUrl, 400],
      [`${foldersUrl}?rootId=photos&segments=%5B%22..%22%5D`, 400],
      [`${foldersUrl}?rootId=unknown&segments=%5B%5D`, 404],
      [`${foldersUrl}?rootId=photos&segments=%5B%5D`, 503],
      [capacityUrl, 400],
      [`${capacityUrl}?rootId=photos&segments=%5B%22..%22%5D`, 400],
      [`${capacityUrl}?rootId=unknown&segments=%5B%5D`, 404],
      [`${capacityUrl}?rootId=photos&segments=%5B%5D`, 503]
    ]) {
      const response = await app.inject({ url, headers: admin });
      assert.equal(response.statusCode, statusCode);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.ok(!response.body.includes(config.organizationRoots[0].path));
    }
  } finally {
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("capacity API reopens the selected Linux folder without following symlinks", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-capacity-api-"));
  const folder = join(root, "photos");
  await mkdir(folder);
  await mkdir(join(folder, "nested"));
  await symlink(root, join(folder, "escape"));
  const config = testConfig(join(root, "data"), { organizationRoots: [{ id: "photos", label: "Fotos", path: folder }] });
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  try {
    const { encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    const headers = await login(app);
    const url = "/api/admin/album-organization/folder-capacity";
    const response = await app.inject({ url: `${url}?rootId=photos&segments=%5B%22nested%22%5D`, headers });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(Object.keys(response.json()).sort(), ["availableBytes", "rootId", "segments"]);
    assert.equal(response.json().rootId, "photos");
    assert.deepEqual(response.json().segments, ["nested"]);
    assert.match(response.json().availableBytes, /^(0|[1-9][0-9]*)$/);
    assert.ok(!response.body.includes(folder));
    const escaped = await app.inject({ url: `${url}?rootId=photos&segments=%5B%22escape%22%5D`, headers });
    assert.equal(escaped.statusCode, 503);
    assert.ok(!escaped.body.includes(folder));
  } finally {
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("operation status is admin-only, survives reopening, and is independent of Immich", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-operation-status-"));
  const config = testConfig(join(root, "data"));
  const database = await openDatabase(config);
  let operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Immich unavailable"); };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    const url = "/api/admin/album-organization/operation";
    const anonymous = await app.inject({ url });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.headers["cache-control"], "no-store");
    const headers = await login(app);
    await app.inject({
      method: "POST", url: "/api/users", headers,
      payload: { username: "member", password: "MemberPassword123!" }
    });
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({ url, headers: member })).statusCode, 403);
    let response = await app.inject({ url, headers });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json(), { operation: null, backupAttempt: null });
    const reserved = operations.reserve("move", admin.id);
    assert.deepEqual((await app.inject({ url, headers })).json(), { operation: reserved, backupAttempt: null });
    assert.equal((await app.inject({ url: "/api/admin/album-organization/status", headers })).statusCode, 502);
    assert.deepEqual((await app.inject({ url, headers })).json(), { operation: reserved, backupAttempt: null });
    const unresolved = operations.unresolved;
    operations.unresolved = () => { throw new Error("Register unavailable"); };
    const failed = await app.inject({ url, headers });
    assert.equal(failed.statusCode, 500);
    assert.equal(failed.headers["cache-control"], "no-store");
    operations.unresolved = unresolved;
    operations.requireRecovery(reserved.id);
    response = await app.inject({ url, headers });
    assert.equal(response.json().operation.state, "recovery_required");
    await app.close();
    operations.close();
    operations = await OrganizationOperations.open(config.dataDir);
    const restarted = Fastify();
    try {
      const { encryptionKey: restartedKey } = await registerTestAuth(restarted, database, config);
      registerAlbumOrganizationRoutes(restarted, config, database, restartedKey, operations);
      const restartedHeaders = await login(restarted);
      assert.equal((await restarted.inject({ url, headers: restartedHeaders })).json().operation.id, reserved.id);
      assert.equal((await restarted.inject({ url, headers: restartedHeaders })).json().operation.state, "recovery_required");
      operations.finish(reserved.id, "rolled_back");
      assert.deepEqual((await restarted.inject({ url, headers: restartedHeaders })).json(), { operation: null, backupAttempt: null });
      const withBackup = operations.reserve("move", admin.id);
      const archiveId = randomUUID();
      operations.beginBackup(withBackup.id, archiveId);
      let backupStatus = await restarted.inject({ url, headers: restartedHeaders });
      assert.deepEqual(backupStatus.json().backupAttempt, { state: "intent", failureCode: null });
      assert.ok(!backupStatus.body.includes(archiveId));
      operations.failBackup(withBackup.id, archiveId, "DUMP_FAILED");
      backupStatus = await restarted.inject({ url, headers: restartedHeaders });
      assert.equal(backupStatus.json().operation.state, "recovery_required");
      assert.deepEqual(backupStatus.json().backupAttempt, { state: "failed", failureCode: "DUMP_FAILED" });
    } finally { await restarted.close(); }
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});
