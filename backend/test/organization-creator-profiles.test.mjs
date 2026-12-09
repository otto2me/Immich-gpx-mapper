import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { openDatabase } from "../dist/database.js";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { registerAccessRoutes } from "../dist/access.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { readOrganizationCreatorProfiles, saveOrganizationCreatorProfiles, parseOrganizationCreatorProfiles } from "../dist/organization-creator-profiles.js";
import { parseOrganizationCreatorProfiles as parseResponse } from "../../frontend/src/lib/api.ts";
import { encryptSecret } from "../dist/crypto.js";
import { login, registerTestAuth, testConfig } from "./support.mjs";

const profile = () => ({ id: randomUUID(), name: "Synthetic profile", roots: [{ rootId: "test", segments: ["Photos"] }],
  albumLevels: [-1], albumSeparator: " ", includeAssignedAssets: false });
async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "mapper-creator-"));
  const config = testConfig(join(root, "data"), { organizationRoots: [{ id: "test", label: "Test", path: "/private/test" }] });
  const database = await openDatabase(config), operations = await OrganizationOperations.open(config.dataDir), app = Fastify();
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, operations);
    await run({ root, config, database, operations, app, admin, key: encryptionKey });
  } finally { await app.close(); operations.close(); database.close(); await rm(root, { recursive: true, force: true }); }
}
test("creator profiles are account-bound, encrypted, revision-guarded and durable without Immich calls", async () => {
  await fixture(async ({ config, database, app, admin, key }) => {
    const url = "/api/admin/album-organization/creator-profiles";
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.equal((await app.inject({ method: "PUT", url, payload: {} })).statusCode, 401);
    const headers = await login(app);
    const empty = await app.inject({ url, headers });
    assert.equal(empty.headers["cache-control"], "no-store");
    assert.deepEqual(empty.json(), { revision: null, profiles: [] });
    const input = profile();
    const response = await app.inject({ method: "PUT", url, headers, payload: { expectedRevision: null, profiles: [input] } });
    assert.equal(response.statusCode, 200);
    const saved = response.json();
    assert.deepEqual(parseResponse(saved), saved);
    assert.deepEqual(saved.profiles, [input]);
    const raw = database.prepare("SELECT * FROM organization_creator_profiles WHERE user_id=?").get(admin.id);
    assert.ok(raw.payload.startsWith("v1:"));
    assert.ok(!raw.payload.includes("Photos"));
    assert.ok(!response.body.includes("/private/"));
    const reopened = await openDatabase(config);
    try { assert.deepEqual(readOrganizationCreatorProfiles(reopened, key, admin.id), saved); } finally { reopened.close(); }
    assert.equal((await app.inject({ method: "PUT", url, headers, payload: { expectedRevision: null, profiles: [] } })).statusCode, 409);
    assert.deepEqual((await app.inject({ url, headers })).json(), saved);
    const second = await app.inject({ method: "POST", url: "/api/users", headers,
      payload: { username: "other-admin", password: "OtherAdminPassword123!", role: "admin" } });
    assert.equal(second.statusCode, 201);
    const secondHeaders = await login(app, "other-admin", "OtherAdminPassword123!");
    assert.deepEqual((await app.inject({ url, headers: secondHeaders })).json(), { revision: null, profiles: [] });
    const otherId = database.prepare("SELECT id FROM users WHERE username='other-admin'").get().id;
    database.prepare("INSERT INTO organization_creator_profiles VALUES(?,?,?)").run(otherId, raw.revision, raw.payload);
    assert.equal((await app.inject({ url, headers: secondHeaders })).statusCode, 500);
    database.prepare("DELETE FROM organization_creator_profiles WHERE user_id=?").run(otherId);
    database.prepare("UPDATE users SET role='user' WHERE id=?").run(otherId);
    assert.equal((await app.inject({ url, headers: secondHeaders })).statusCode, 403);
    assert.equal((await app.inject({ method: "PUT", url, headers: secondHeaders,
      payload: { expectedRevision: null, profiles: [] } })).statusCode, 403);
    const removed = await app.inject({ method: "PUT", url, headers, payload: { expectedRevision: saved.revision, profiles: [] } });
    assert.equal(removed.statusCode, 200);
    assert.deepEqual(removed.json().profiles, []);
    assert.notEqual(removed.json().revision, saved.revision);
  });
});
test("creator validation refuses secrets, modes, malformed levels, overlapping roots and oversized profiles", async () => {
  await fixture(({ database, config, key, admin }) => {
    for (const mutate of [
      p => { p.apiKey = "must-not-be-saved"; }, p => { p.mode = "DELETE_ALL"; },
      p => { p.name = ""; }, p => { p.name = " x "; }, p => { p.id = "bad"; },
      p => { p.albumLevels = [0]; }, p => { p.albumLevels = [-1, 2]; }, p => { p.albumLevels = [1, 1]; },
      p => { p.albumLevels = [65]; }, p => { p.albumLevels = ["2"]; }, p => { p.albumSeparator = "\n"; },
      p => { p.includeAssignedAssets = "false"; }, p => { p.roots = []; },
      p => { p.roots[0].segments = [".."]; }, p => { p.roots[0].segments = ["a/b"]; },
      p => { p.roots.push({ rootId: "test", segments: ["Photos", "subfolder"] }); },
      p => { p.roots.push({ rootId: "test", segments: [] }); },
      p => { p.roots[0].segments = Array(65).fill("a"); },
      p => { p.folderAlbum = { includeSubfolders: "true" }; },
      p => { p.folderAlbum = { includeSubfolders: true, albumId: "by-name" }; },
      p => { p.folderAlbum = { includeSubfolders: true, sourceConnectionId: "by-label" }; },
      p => { p.folderAlbum = { includeSubfolders: true, deleteMissing: true }; }
    ]) {
      const input = profile(); mutate(input);
      assert.throws(() => parseOrganizationCreatorProfiles([input]));
      assert.throws(() => parseResponse({ revision: "a".repeat(64), profiles: [input] }));
      assert.throws(() => saveOrganizationCreatorProfiles(database, key, admin.id,
        { expectedRevision: null, profiles: [input] }, config.organizationRoots));
    }
    const first = profile(), duplicateName = { ...profile(), name: first.name.toUpperCase() };
    assert.throws(() => parseOrganizationCreatorProfiles([first, duplicateName]));
    assert.throws(() => parseOrganizationCreatorProfiles(Array.from({ length: 21 }, (_, index) => ({ ...profile(), name: String(index) }))));
    assert.throws(() => parseResponse({ revision: null, profiles: [first] }));
    const oversized = Array.from({ length: 10 }, (_, index) => ({ ...profile(), name: `Large ${index}`,
      roots: [{ rootId: "test", segments: Array(64).fill("a".repeat(255)) }] }));
    assert.throws(() => parseOrganizationCreatorProfiles(oversized));
    assert.throws(() => parseResponse({ revision: "a".repeat(64), profiles: oversized }));
    assert.throws(() => saveOrganizationCreatorProfiles(database, key, admin.id,
      { expectedRevision: null, profiles: [{ ...profile(), roots: [{ rootId: "missing", segments: [] }] }] }, config.organizationRoots),
    { statusCode: 409 });
    assert.deepEqual(readOrganizationCreatorProfiles(database, key, admin.id), { revision: null, profiles: [] });
  });

});
test("optional folder album settings preserve target ID and recursion while legacy profiles remain unchanged", async () => {
  await fixture(({ database, config, key, admin }) => {
    const legacy = profile();
    assert.deepEqual(parseOrganizationCreatorProfiles([legacy]), [legacy]);
    const remembered = { ...profile(), name: "Remembered",
      folderAlbum: { includeSubfolders: true, albumId: "44444444-4444-4444-8444-444444444444",
        sourceConnectionId: "66666666-6666-4666-8666-666666666666" } };
    const saved = saveOrganizationCreatorProfiles(database, key, admin.id,
      { expectedRevision: null, profiles: [legacy, remembered] }, config.organizationRoots);
    assert.deepEqual(parseResponse(saved), saved);
    assert.deepEqual(readOrganizationCreatorProfiles(database, key, admin.id), saved);
    assert.equal(saved.profiles[1].folderAlbum.includeSubfolders, true);
    assert.equal(saved.profiles[1].folderAlbum.albumId, remembered.folderAlbum.albumId);
  });
});
test("corrupt stored profiles and operations lock fail closed; event injection rolls back profile write", async () => {
  await fixture(async ({ app, database, operations, config, key, admin }) => {
    const url = "/api/admin/album-organization/creator-profiles", headers = await login(app);
    const saved = saveOrganizationCreatorProfiles(database, key, admin.id, { expectedRevision: null, profiles: [profile()] }, config.organizationRoots);
    const raw = database.prepare("SELECT payload FROM organization_creator_profiles WHERE user_id=?").get(admin.id).payload;
    database.prepare("UPDATE organization_creator_profiles SET payload=?").run("corrupt");
    const corrupted = await app.inject({ url, headers });
    assert.equal(corrupted.statusCode, 500);
    assert.match(corrupted.json().message, /nicht sicher gelesen/);
    assert.throws(() => saveOrganizationCreatorProfiles(database, key, admin.id,
      { expectedRevision: saved.revision, profiles: [] }, config.organizationRoots), /nicht sicher gelesen/);
    database.prepare("UPDATE organization_creator_profiles SET payload=?").run(raw);
    database.exec("CREATE TRIGGER reject_creator BEFORE UPDATE ON organization_creator_profiles BEGIN SELECT RAISE(ABORT,'injected creator disk'); END;");
    assert.throws(() => saveOrganizationCreatorProfiles(database, key, admin.id,
      { expectedRevision: saved.revision, profiles: [] }, config.organizationRoots), /injected creator disk/);
    assert.deepEqual(readOrganizationCreatorProfiles(database, key, admin.id), saved);
    database.exec("DROP TRIGGER reject_creator");
    const op = operations.reserve("creator", admin.id);
    assert.equal((await app.inject({ method: "PUT", url, headers,
      payload: { expectedRevision: saved.revision, profiles: [] } })).statusCode, 423);
    operations.requireRecovery(op.id);
    assert.equal((await app.inject({ method: "PUT", url, headers,
      payload: { expectedRevision: saved.revision, profiles: [] } })).statusCode, 423);
    assert.deepEqual((await app.inject({ url, headers })).json(), saved);
    database.prepare("UPDATE organization_creator_profiles SET payload=?").run(encryptSecret(JSON.stringify({
      schemaVersion: 1, revision: saved.revision, userId: admin.id, profiles: [{ ...profile(), command: "bad" }]
    }), key));
    assert.equal((await app.inject({ url, headers })).statusCode, 500);
  });
});
