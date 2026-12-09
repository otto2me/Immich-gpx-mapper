import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { openDatabase } from "../dist/database.js";
import { registerAccessRoutes, canReadAlbum } from "../dist/access.js";
import { encryptSecret } from "../dist/crypto.js";
import { registerImmichRoutes } from "../dist/immich.js";
import { addOwnedAlbum, login, registerTestAuth, testConfig } from "./support.mjs";

test("album grants require owner control, are revocable and public access requires confirmation", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "mapper-access-"));
  const config = testConfig(dataDir);
  const database = await openDatabase(config);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (new URL(String(url)).pathname === "/api/albums") {
      return Response.json([{ id: "album", albumName: "Album", assetCount: 1 }]);
    }
    throw new Error(`Unexpected Immich request: ${url}`);
  };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    addOwnedAlbum(database, admin.id, "album");
    registerAccessRoutes(app, database, encryptionKey);
    await registerImmichRoutes(app, config, database, encryptionKey);

    assert.equal((await app.inject({ url: "/api/users/selectable" })).statusCode, 401);
    const adminHeaders = await login(app);
    assert.deepEqual((await app.inject({ url: "/api/user/settings", headers: adminHeaders })).json(), {
      immichApiKeyConfigured: true
    });

    assert.deepEqual((await app.inject({ url: "/api/albums/album/access", headers: adminHeaders })).json(), {
      visibility: "private", userIds: []
    });
    const created = await app.inject({
      method: "POST", url: "/api/users", headers: adminHeaders,
      payload: { username: "member", password: "MemberPassword123!" }
    });
    assert.equal(created.statusCode, 201);
    const member = database.prepare("SELECT id, username, role FROM users WHERE username = 'member'").get();
    database.prepare("UPDATE users SET immich_api_key = ? WHERE id = ?")
      .run(encryptSecret("test-member-key", encryptionKey), member.id);
    const memberHeaders = await login(app, "member", "MemberPassword123!");
    assert.deepEqual((await app.inject({ url: "/api/user/settings", headers: memberHeaders })).json(), {
      immichApiKeyConfigured: true
    });
    assert.deepEqual((await app.inject({ url: "/api/albums", headers: memberHeaders })).json(), []);
    assert.equal((await app.inject({ url: "/api/albums/album", headers: memberHeaders })).statusCode, 404);
    assert.deepEqual((await app.inject({ url: "/api/users/selectable", headers: adminHeaders })).json()
      .map(({ username }) => username), ["member", "test-admin"]);
    assert.equal(canReadAlbum(database, member, "album"), false);

    assert.equal((await app.inject({
      method: "PUT", url: "/api/albums/album/access", headers: adminHeaders,
      payload: { visibility: "shared" }
    })).statusCode, 400);
    database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({
      method: "PUT", url: "/api/albums/album/access", headers: adminHeaders,
      payload: { visibility: "shared", userIds: [member.id] }
    })).statusCode, 200);
    assert.equal(canReadAlbum(database, member, "album"), true);

    const staleMemberHeaders = memberHeaders;
    assert.equal((await app.inject({
      method: "PUT", url: `/api/users/${member.id}`, headers: adminHeaders,
      payload: { password: "ChangedMemberPassword123!" }
    })).statusCode, 200);
    assert.equal((await app.inject({ url: "/api/auth/session", headers: staleMemberHeaders })).json().authenticated, false);
    assert.equal((await app.inject({ url: "/api/users/selectable", headers: adminHeaders })).statusCode, 200);
    const refreshedMemberHeaders = await login(app, "member", "ChangedMemberPassword123!");
    assert.equal((await app.inject({ url: "/api/albums", headers: refreshedMemberHeaders })).json().length, 1);
    assert.equal((await app.inject({ url: "/api/albums/album/access", headers: refreshedMemberHeaders })).statusCode, 404);
    assert.equal((await app.inject({
      method: "PUT", url: "/api/albums/album/access", headers: refreshedMemberHeaders,
      payload: { visibility: "public", publicConfirmed: true }
    })).statusCode, 404);

    assert.equal((await app.inject({
      method: "PUT", url: "/api/albums/album/access", headers: adminHeaders,
      payload: { visibility: "private" }
    })).statusCode, 200);
    assert.equal(canReadAlbum(database, member, "album"), false);
    assert.equal((await app.inject({
      method: "PUT", url: "/api/albums/album/access", headers: adminHeaders,
      payload: { visibility: "public" }
    })).statusCode, 400);
    assert.equal((await app.inject({
      method: "PUT", url: "/api/albums/album/access", headers: adminHeaders,
      payload: { visibility: "public", publicConfirmed: true }
    })).statusCode, 409);

    database.prepare("UPDATE users SET immich_api_key = ? WHERE id = ?")
      .run(encryptSecret("test-owner-key", encryptionKey), admin.id);
    assert.equal((await app.inject({
      method: "PUT", url: "/api/albums/album/access", headers: adminHeaders,
      payload: { visibility: "public", publicConfirmed: true }
    })).statusCode, 200);
    assert.equal(canReadAlbum(database, undefined, "album"), true);

    addOwnedAlbum(database, admin.id, "transfer-album");
    const memberAccount = (await app.inject({ url: "/api/users", headers: adminHeaders })).json()
      .find((account) => account.id === member.id);
    assert.equal(memberAccount.immichApiKeyConfigured, true);
    assert.equal((await app.inject({
      method: "PUT", url: "/api/admin/albums/transfer-album/owner", headers: refreshedMemberHeaders,
      payload: { ownerUserId: member.id }
    })).statusCode, 403);
    assert.equal((await app.inject({
      method: "PUT", url: "/api/admin/albums/transfer-album/owner", headers: adminHeaders,
      payload: { ownerUserId: "unknown-user" }
    })).statusCode, 404);
    database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(member.id);
    assert.equal((await app.inject({
      method: "PUT", url: "/api/admin/albums/transfer-album/owner", headers: adminHeaders,
      payload: { ownerUserId: member.id }
    })).statusCode, 409);
    database.prepare("UPDATE users SET immich_api_key = ? WHERE id = ?")
      .run(encryptSecret("test-member-key", encryptionKey), member.id);
    assert.equal((await app.inject({
      method: "PUT", url: "/api/admin/albums/transfer-album/owner", headers: adminHeaders,
      payload: { ownerUserId: member.id }
    })).statusCode, 200);
    assert.equal(database.prepare("SELECT owner_id FROM albums WHERE immich_album_id = 'transfer-album'").get().owner_id, member.id);
    assert.equal(Boolean(canReadAlbum(database, member, "transfer-album")), true);
    assert.equal(canReadAlbum(database, admin, "transfer-album"), false);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    database.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("album availability follows only a valid personal inventory and never removes cached data", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "mapper-availability-"));
  const config = testConfig(dataDir), database = await openDatabase(config);
  const app = Fastify(), originalFetch = globalThis.fetch;
  let inventory = [{ id: "album", albumName: "Album" }];
  let upstreamStatus = 200, fetchCount = 0;
  globalThis.fetch = async (url) => {
    fetchCount++;
    const path = new URL(String(url)).pathname;
    if (path === "/api/albums") return Response.json(inventory, { status: upstreamStatus });
    if (path === "/api/albums/album") return Response.json({ message: "Not found" }, { status: 404 });
    throw new Error(`Unexpected Immich request: ${url}`);
  };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    await registerImmichRoutes(app, config, database, encryptionKey);
    const headers = await login(app);
    const created = await app.inject({
      method: "POST", url: "/api/users", headers,
      payload: { username: "member", password: "MemberPassword123!" }
    });
    assert.equal(created.statusCode, 201);
    const member = database.prepare("SELECT id FROM users WHERE username = 'member'").get();
    addOwnedAlbum(database, member.id, "foreign-public", "public");
    const listed = async () => {
      const response = await app.inject({ url: "/api/albums", headers });
      assert.equal(response.statusCode, 200, response.body);
      return response.json();
    };
    assert.equal((await listed()).find((album) => album.id === "album").available, true);
    database.prepare("INSERT INTO tours(id, immich_album_id, created_at, updated_at) VALUES(?, ?, ?, ?)")
      .run("tour", "album", "now", "now");
    database.prepare("INSERT INTO reports(id, immich_album_id, title, introduction, chapters_json, revision, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)")
      .run("report", "album", "Preserve", "", "[]", 1, "now");
    inventory = [];
    const missing = await listed();
    assert.equal(missing.find((album) => album.id === "album").available, false);
    assert.equal("available" in missing.find((album) => album.id === "foreign-public"), false);
    assert.equal(database.prepare("SELECT count(*) AS count FROM tours").get().count, 1);
    assert.equal(database.prepare("SELECT count(*) AS count FROM reports").get().count, 1);
    const detail = await app.inject({ url: "/api/albums/album", headers });
    assert.equal(detail.statusCode, 404);
    assert.match(detail.json().message, /Immich nicht mehr verfügbar.*Mapper-Daten bleiben erhalten/);
    inventory = [{ id: "album", albumName: "Restored" }];
    assert.equal((await listed()).find((album) => album.id === "album").available, true);
    const saved = database.prepare("SELECT * FROM albums ORDER BY immich_album_id").all();
    for (const invalid of [{}, [null], [{ id: "", albumName: "Bad" }],
      [{ id: "bad", albumName: null }],
      [{ id: "duplicate", albumName: "First" }, { id: "duplicate", albumName: "Second" }]]) {
      inventory = invalid;
      const response = await app.inject({ url: "/api/albums", headers });
      assert.equal(response.statusCode, 502, response.body);
      assert.match(response.json().message, /ungültige Albumliste/);
      assert.deepEqual(database.prepare("SELECT * FROM albums ORDER BY immich_album_id").all(), saved);
    }
    inventory = [];
    upstreamStatus = 403;
    assert.equal((await app.inject({ url: "/api/albums", headers })).statusCode, 502);
    assert.deepEqual(database.prepare("SELECT * FROM albums ORDER BY immich_album_id").all(), saved);
    assert.equal(database.prepare("SELECT count(*) AS count FROM tours").get().count, 1);
    assert.equal(database.prepare("SELECT count(*) AS count FROM reports").get().count, 1);
    database.prepare("UPDATE users SET immich_api_key = NULL WHERE id = ?").run(admin.id);
    const before = fetchCount;
    assert.equal((await listed()).every((album) => !("available" in album)), true);
    assert.equal((await app.inject({ url: "/api/albums" })).json().every((album) => !("available" in album)), true);
    assert.equal(fetchCount, before);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close(); database.close(); await rm(dataDir, { recursive: true, force: true });
  }
});
