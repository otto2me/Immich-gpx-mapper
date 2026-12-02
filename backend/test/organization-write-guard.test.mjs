import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { openDatabase } from "../dist/database.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { registerImmichRoutes } from "../dist/immich.js";
import { registerAdminRoutes } from "../dist/admin.js";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { login, registerTestAuth, testConfig } from "./support.mjs";

test("unresolved organization operation blocks Mapper writes and album reads with side effects", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-write-guard-"));
  const config = testConfig(join(root, "data"), { backupDir: join(root, "backups") });
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const oldFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => { fetchCount++; return Response.json([]); };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    await registerImmichRoutes(app, config, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    const manager = await registerAdminRoutes(app, database, config, operations);
    const headers = await login(app);
    const active = manager.reserveOrganization("move", admin.id);
    for (const [method, url] of [
      ["GET", "/api/albums?search=test"], ["HEAD", "/api/albums/album"],
      ["GET", "/api/albums/album"], ["GET", "/api/assets/asset/thumbnail?albumId=album"],
      ["PUT", "/api/settings"], ["POST", "/api/backups"],
      ["PUT", "/api/admin/album-organization/creator-profiles"]
    ]) {
      const response = await app.inject({ method, url, headers });
      assert.ok([409, 503].includes(response.statusCode), `${method} ${url}: ${response.statusCode}`);
    }
    assert.equal(fetchCount, 0);
    assert.equal((await app.inject({ url: "/api/admin/album-organization/operation", headers })).json().operation.id, active.id);
    assert.equal((await app.inject({ url: "/api/backups", headers })).statusCode, 200);
    assert.equal((await app.inject({ url: "/api/auth/session", headers })).statusCode, 200);
    operations.finish(active.id, "rolled_back");
    assert.equal((await app.inject({ url: "/api/albums", headers })).statusCode, 200);
    assert.equal(fetchCount, 1);
  } finally {
    globalThis.fetch = oldFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("creator profile writes participate in backup dirty tracking and the restore lock", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-creator-write-guard-"));
  const config = testConfig(join(root, "data"), { backupDir: join(root, "backups") });
  const database = await openDatabase(config), operations = await OrganizationOperations.open(config.dataDir), app = Fastify();
  try {
    const { encryptionKey } = await registerTestAuth(app, database, config);
    const manager = await registerAdminRoutes(app, database, config, operations);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    const headers = await login(app), url = "/api/admin/album-organization/creator-profiles";
    assert.equal(manager.status().dirty, false);
    assert.equal((await app.inject({ url, headers })).statusCode, 200);
    assert.equal(manager.status().dirty, false);
    assert.equal((await app.inject({ method: "PUT", url, headers, payload: {} })).statusCode, 400);
    assert.equal(manager.status().dirty, false);
    const changed = await app.inject({ method: "PUT", url, headers, payload: { expectedRevision: null, profiles: [] } });
    assert.equal(changed.statusCode, 200);
    assert.equal(manager.status().dirty, true);
    const original = manager.isRestoring;
    manager.isRestoring = () => true;
    try {
      for (const method of ["GET", "PUT"]) assert.equal((await app.inject({ method, url, headers })).statusCode, 503);
    } finally { manager.isRestoring = original; }
    assert.deepEqual((await app.inject({ url, headers })).json(), changed.json());
  } finally { await app.close(); operations.close(); database.close(); await rm(root, { recursive: true, force: true }); }
});

test("album metadata refresh in progress prevents backup until the request finishes", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-read-write-"));
  const config = testConfig(join(root, "data"), { backupDir: join(root, "backups") });
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const oldFetch = globalThis.fetch;
  let release;
  let started;
  const requestStarted = new Promise((resolve) => { started = resolve; });
  globalThis.fetch = () => {
    started();
    return new Promise((resolve) => { release = () => resolve(Response.json([])); });
  };
  try {
    const { encryptionKey } = await registerTestAuth(app, database, config);
    await registerImmichRoutes(app, config, database, encryptionKey);
    const manager = await registerAdminRoutes(app, database, config, operations);
    const headers = await login(app);
    const read = app.inject({ url: "/api/albums", headers });
    await requestStarted;
    assert.equal((await app.inject({ method: "POST", url: "/api/backups", headers })).statusCode, 409);
    assert.throws(() => manager.reserveOrganization("move", "admin-1"), { statusCode: 409 });
    release();
    assert.equal((await read).statusCode, 200);
    assert.equal((await app.inject({ method: "POST", url: "/api/backups", headers })).statusCode, 201);
  } finally {
    if (release) release();
    globalThis.fetch = oldFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("read-only file-evidence POST does not mark Mapper data as changed", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-evidence-read-"));
  const config = testConfig(join(root, "data"), {
    backupDir: join(root, "backups"),
    organizationRoots: [{ id: "fixture", label: "Fixture", path: "/synthetic" }],
    organizationSourceMappings: [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }],
    organizationPostgres: {
      connection: { kind: "tcp", hostname: "immich-db" }, port: 5432,
      database: "fixture", user: "fixture_reader", passwordFile: "/synthetic/pgpass"
    }
  });
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const oldFetch = globalThis.fetch;
  const albumId = "11111111-1111-4111-8111-111111111111";
  globalThis.fetch = async () => Response.json({ major: 3, minor: 3, patch: 5 });
  try {
    const { encryptionKey } = await registerTestAuth(app, database, config);
    const manager = await registerAdminRoutes(app, database, config, operations);
    registerAlbumOrganizationRoutes(
      app, config, database, encryptionKey, operations, undefined,
      async () => ({ compatible: true, checked: "asset_file, asset, library" }),
      async () => ({
        eligibility: {
          ready: true, partial: false, assets: [],
          eligibleAssetIds: [], blockedAssetIds: [], skippedAssetIds: []
        },
        fingerprints: [], sidecarFingerprints: []
      })
    );
    const headers = await login(app);
    const response = await app.inject({
      method: "POST",
      url: `/api/admin/album-organization/albums/${albumId}/file-evidence`,
      headers
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(manager.status().dirty, false);
  } finally {
    globalThis.fetch = oldFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});
