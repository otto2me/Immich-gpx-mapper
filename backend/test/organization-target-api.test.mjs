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
import { parseOrganizationAlbumTargetPreflight } from "../../frontend/src/lib/api.ts";

const albumId = "11111111-1111-4111-8111-111111111111";
const assetId = "22222222-2222-4222-8222-222222222222";
const selection = { rootId: "fixture", segments: ["album"] };
const summary = { albumId, selection, checksPassed: true, fileCount: 2,
  plannedCollisionCount: 0, occupiedTargetCount: 0, libraryBlockers: [] };

test("target response parsing binds results to the requested album and selection and rejects false success", () => {
  const parse = (value) => parseOrganizationAlbumTargetPreflight(value, albumId, selection.rootId, selection.segments);
  assert.deepEqual(parse(summary), summary);
  const blocked = { ...summary, checksPassed: false, libraryBlockers: [
    { stepId: "original", assetId, reasons: ["target_excluded"] }
  ] };
  assert.deepEqual(parse(blocked), blocked);
  for (const invalid of [
    null, { ...summary, albumId: assetId }, { ...summary, selection: { ...selection, segments: ["other"] } },
    { ...summary, selection: { ...selection, rootId: "other" } },
    { ...summary, fileCount: 0 }, { ...summary, fileCount: 1001 },
    { ...summary, occupiedTargetCount: 1 }, { ...summary, checksPassed: false },
    { ...blocked, libraryBlockers: [blocked.libraryBlockers[0], blocked.libraryBlockers[0]] },
    { ...blocked, libraryBlockers: [{ ...blocked.libraryBlockers[0], reasons: [] }] },
    { ...summary, plannedCollisionCount: -1 }
  ]) assert.throws(() => parse(invalid));
});

test("target endpoint enforces admin, version, key, configuration, folder input and shared operation gates", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-target-api-"));
  const config = testConfig(join(root, "data"), {
    organizationRoots: [{ id: "fixture", label: "Fixture", path: "/synthetic-private-root" }],
    organizationSourceMappings: [{ immichPrefix: "/external/test", rootId: "fixture", segments: [] }],
    organizationPostgres: { connection: { kind: "tcp", hostname: "immich-db" }, port: 5432,
      database: "fixture", user: "fixture_reader", passwordFile: "/run/secrets/private.pgpass" }
  });
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(config.dataDir);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const url = `/api/admin/album-organization/albums/${albumId}/target-preflight`;
  let version = { major: 3, minor: 3, patch: 5 };
  let schemas = 0;
  let checks = 0;
  let rejectCheck = false;
  globalThis.fetch = async () => Response.json(version);
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    const operationGate = { unresolved: () => false };
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operationGate, undefined,
      async () => { schemas++; return { checked: "asset_file, asset, library", compatible: true }; }, undefined,
      async (...args) => {
        checks++;
        assert.equal(args[2], config.legacyImmichApiKey);
        assert.equal(args[4], albumId);
        assert.deepEqual(args[5], selection);
        assert.equal(args[6], 50_000_000_000);
        if (rejectCheck) throw Object.assign(new Error("Librarydaten geändert"), { statusCode: 409 });
        return summary;
      });
    assert.equal((await app.inject({ method: "POST", url, payload: selection })).statusCode, 401);
    const headers = await login(app);
    await app.inject({ method: "POST", url: "/api/users", headers,
      payload: { username: "member", password: "MemberPassword123!" } });
    const member = await login(app, "member", "MemberPassword123!");
    assert.equal((await app.inject({ method: "POST", url, headers: member, payload: selection })).statusCode, 403);
    for (const payload of [null, {}, { ...selection, rootId: "unknown" },
      { ...selection, segments: [".."] }, { ...selection, segments: ["a/b"] },
      { ...selection, segments: Array(65).fill("a") }]) {
      assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 400);
    }
    assert.equal(checks, 0);
    assert.equal(schemas, 0);
    const result = await app.inject({ method: "POST", url, headers, payload: selection });
    assert.equal(result.statusCode, 200, result.body);
    assert.deepEqual(result.json(), summary);
    assert.equal(result.headers["cache-control"], "no-store");
    for (const secret of [config.legacyImmichApiKey, "/synthetic-private-root", "/run/secrets/private.pgpass"]) {
      assert.ok(!result.body.includes(secret));
    }
    version = { major: 3, minor: 4, patch: 0 };
    assert.equal((await app.inject({ method: "POST", url, headers, payload: selection })).statusCode, 409);
    version = { major: 3, minor: 3, patch: 5 };
    operationGate.unresolved = () => true;
    assert.equal((await app.inject({ method: "POST", url, headers, payload: selection })).statusCode, 409);
    operationGate.unresolved = () => false;
    rejectCheck = true;
    assert.equal((await app.inject({ method: "POST", url, headers, payload: selection })).statusCode, 409);
    config.organizationSourceMappings = [];
    assert.equal((await app.inject({ method: "POST", url, headers, payload: selection })).statusCode, 503);
    config.organizationSourceMappings = [{ immichPrefix: "/external/test", rootId: "fixture", segments: [] }];
    database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ method: "POST", url, headers, payload: selection })).statusCode, 503);
    assert.equal(checks, 2);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});
