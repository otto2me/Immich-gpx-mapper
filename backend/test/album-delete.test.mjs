import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { openDatabase } from "../dist/database.js";
import { registerTourRoutes } from "../dist/tours.js";
import { registerAccessRoutes } from "../dist/access.js";
import { addOwnedAlbum, login, registerTestAuth, testConfig } from "./support.mjs";

test("album reset removes only confirmed local data and preserves other albums, shared files and backups", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "mapper-delete-"));
  const database = await openDatabase({ dataDir });
  const app = Fastify();
  try {
    await mkdir(join(dataDir, "uploads")); await mkdir(join(dataDir, "backups"));
    for (const file of ["track.gpx", "image.png", "shared.png", "other.gpx"]) await writeFile(join(dataDir, "uploads", file), "keep or delete");
    await writeFile(join(dataDir, "backups", "archive.zip"), "preserved");
    const insert = database.prepare("INSERT INTO tours(id, immich_album_id, tour_date, gpx_file_path, komoot_map_image_path, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)");
    insert.run("one", "album", "2026-01-01", "track.gpx", "image.png", "now", "now");
    insert.run("two", "album", "2026-01-02", null, "shared.png", "now", "now");
    insert.run("other", "other-album", "2026-01-01", "other.gpx", "shared.png", "now", "now");
    database.prepare("INSERT INTO comments VALUES(?, ?, ?, ?, ?)").run("comment", "one", null, "delete", "now");
    database.prepare("INSERT INTO comments VALUES(?, ?, ?, ?, ?)").run("other-comment", "other", null, "keep", "now");
    database.prepare("INSERT INTO reports(id, immich_album_id, title, introduction, chapters_json, revision, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)").run("report", "album", "Delete", "", "[]", 1, "now");
    database.prepare("INSERT INTO reports(id, immich_album_id, title, introduction, chapters_json, revision, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)").run("other-report", "other-album", "Keep", "", "[]", 1, "now");
    database.prepare("INSERT INTO report_shares(id, report_id, token_hash, label, created_at) VALUES(?, ?, ?, ?, ?)").run("share", "report", "hash", "Delete", "now");
    const config = testConfig(dataDir);
    await registerTestAuth(app, database, config);
    await registerTourRoutes(app, database, { dataDir });
    const url = "/api/albums/album/mapper-data";
    assert.equal((await app.inject({ method: "DELETE", url, payload: { confirm: true } })).statusCode, 401);
    const headers = await login(app);
    assert.equal((await app.inject({ method: "DELETE", url, headers, payload: {} })).statusCode, 400);
    assert.equal(database.prepare("SELECT count(*) AS count FROM tours").get().count, 3);
    database.exec("CREATE TRIGGER reject_report_delete BEFORE DELETE ON reports BEGIN SELECT RAISE(ABORT, 'test rejection'); END;");
    const failed = await app.inject({ method: "DELETE", url, headers, payload: { confirm: true } });
    assert.equal(failed.statusCode, 500);
    assert.equal(database.prepare("SELECT count(*) AS count FROM tours").get().count, 3);
    assert.equal(await readFile(join(dataDir, "uploads", "track.gpx"), "utf8"), "keep or delete");
    assert.equal(await readFile(join(dataDir, "uploads", "image.png"), "utf8"), "keep or delete");
    database.exec("DROP TRIGGER reject_report_delete");
    const removed = await app.inject({ method: "DELETE", url, headers, payload: { confirm: true } });
    assert.equal(removed.statusCode, 200, removed.body);
    assert.equal(removed.json().tours, 2);
    assert.equal(removed.json().files, 2);
    assert.equal(database.prepare("SELECT count(*) AS count FROM comments").get().count, 1);
    assert.equal(database.prepare("SELECT count(*) AS count FROM reports").get().count, 1);
    assert.equal(database.prepare("SELECT count(*) AS count FROM report_shares").get().count, 0);
    assert.equal(database.prepare("SELECT id FROM tours").get().id, "other");
    await assert.rejects(readFile(join(dataDir, "uploads", "track.gpx")));
    await assert.rejects(readFile(join(dataDir, "uploads", "image.png")));
    assert.equal(await readFile(join(dataDir, "uploads", "shared.png"), "utf8"), "keep or delete");
    assert.equal(await readFile(join(dataDir, "backups", "archive.zip"), "utf8"), "preserved");
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal((await app.inject({ method: "DELETE", url, headers, payload: { confirm: true } })).json().tours, 0);
    assert.ok(database.prepare("SELECT * FROM albums WHERE immich_album_id = 'album'").get());
  } finally { await app.close(); database.close(); await rm(dataDir, { recursive: true, force: true }); }
});

test("forgetting an album requires its owner and confirmation and atomically removes only its local registration and data", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "mapper-forget-"));
  const database = await openDatabase({ dataDir }), app = Fastify();
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => { fetchCount++; throw new Error("Local removal must not call Immich"); };
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, testConfig(dataDir));
    registerAccessRoutes(app, database, encryptionKey);
    await registerTourRoutes(app, database, { dataDir });
    const headers = await login(app);
    assert.equal((await app.inject({
      method: "POST", url: "/api/users", headers,
      payload: { username: "member", password: "MemberPassword123!" }
    })).statusCode, 201);
    const member = database.prepare("SELECT id FROM users WHERE username = 'member'").get();
    const memberHeaders = await login(app, "member", "MemberPassword123!");
    addOwnedAlbum(database, admin.id, "album", "shared");
    addOwnedAlbum(database, member.id, "other-album");
    database.prepare("INSERT INTO album_grants VALUES(?, ?, ?)").run("album", member.id, "now");
    await mkdir(join(dataDir, "uploads")); await mkdir(join(dataDir, "backups"));
    for (const file of ["track.gpx", "shared.png"]) await writeFile(join(dataDir, "uploads", file), "preserved");
    await writeFile(join(dataDir, "backups", "archive.zip"), "preserved");
    const insert = database.prepare("INSERT INTO tours(id, immich_album_id, gpx_file_path, komoot_map_image_path, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?)");
    insert.run("one", "album", "track.gpx", "shared.png", "now", "now");
    insert.run("other", "other-album", null, "shared.png", "now", "now");
    database.prepare("INSERT INTO comments VALUES(?, ?, ?, ?, ?)").run("comment", "one", null, "delete", "now");
    database.prepare("INSERT INTO reports(id, immich_album_id, title, introduction, chapters_json, revision, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)")
      .run("report", "album", "Delete", "", "[]", 1, "now");
    database.prepare("INSERT INTO report_shares(id, report_id, token_hash, label, created_at) VALUES(?, ?, ?, ?, ?)")
      .run("share", "report", "hash", "Delete", "now");
    const url = "/api/albums/album/mapper-data", payload = { confirm: true, forgetAlbum: true };
    assert.equal((await app.inject({ method: "DELETE", url, payload })).statusCode, 401);
    assert.equal((await app.inject({ method: "DELETE", url, headers: memberHeaders, payload })).statusCode, 404);
    assert.equal((await app.inject({ method: "DELETE", url, headers, payload: { forgetAlbum: true } })).statusCode, 400);
    assert.equal((await app.inject({ method: "DELETE", url, headers, payload: { confirm: true, forgetAlbum: "true" } })).statusCode, 400);
    database.exec("CREATE TRIGGER reject_forget BEFORE DELETE ON albums BEGIN SELECT RAISE(ABORT, 'test rejection'); END");
    assert.equal((await app.inject({ method: "DELETE", url, headers, payload })).statusCode, 500);
    for (const table of ["comments", "reports", "report_shares", "album_grants"]) {
      assert.equal(database.prepare(`SELECT count(*) AS count FROM ${table}`).get().count, 1, table);
    }
    assert.equal(database.prepare("SELECT count(*) AS count FROM albums").get().count, 2);
    assert.equal(database.prepare("SELECT count(*) AS count FROM tours").get().count, 2);
    assert.equal(await readFile(join(dataDir, "uploads", "track.gpx"), "utf8"), "preserved");
    database.exec("DROP TRIGGER reject_forget");
    const removed = await app.inject({ method: "DELETE", url, headers, payload });
    assert.equal(removed.statusCode, 200, removed.body);
    assert.equal(removed.json().forgotten, true);
    assert.equal(removed.json().tours, 1);
    assert.equal(removed.json().reports, 1);
    assert.equal(removed.json().files, 1);
    assert.equal(database.prepare("SELECT immich_album_id FROM albums").get().immich_album_id, "other-album");
    assert.equal(database.prepare("SELECT id FROM tours").get().id, "other");
    for (const table of ["comments", "reports", "report_shares", "album_grants"]) {
      assert.equal(database.prepare(`SELECT count(*) AS count FROM ${table}`).get().count, 0, table);
    }
    await assert.rejects(readFile(join(dataDir, "uploads", "track.gpx")));
    assert.equal(await readFile(join(dataDir, "uploads", "shared.png"), "utf8"), "preserved");
    assert.equal(await readFile(join(dataDir, "backups", "archive.zip"), "utf8"), "preserved");
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(fetchCount, 0);
    assert.equal((await app.inject({ method: "DELETE", url, headers, payload })).statusCode, 404);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close(); database.close(); await rm(dataDir, { recursive: true, force: true });
  }
});