import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    assert.deepEqual(response.json(), { operation: null });
    const reserved = operations.reserve("move", admin.id);
    assert.deepEqual((await app.inject({ url, headers })).json(), { operation: reserved });
    assert.equal((await app.inject({ url: "/api/admin/album-organization/status", headers })).statusCode, 502);
    assert.deepEqual((await app.inject({ url, headers })).json(), { operation: reserved });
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
      assert.deepEqual((await restarted.inject({ url, headers: restartedHeaders })).json(), { operation: null });
    } finally { await restarted.close(); }
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});
