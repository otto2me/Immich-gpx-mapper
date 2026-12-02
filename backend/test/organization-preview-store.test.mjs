import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../dist/database.js";
import { loadEncryptionKey, encryptSecret } from "../dist/crypto.js";
import { buildOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { readOrganizationMovePreview, saveOrganizationMovePreview, deleteOrganizationMovePreview } from "../dist/organization-preview-store.js";
import { previewFixture, albumId, assetId } from "./organization-preview-fixture.mjs";
import { testConfig } from "./support.mjs";

test("encrypts bounded user-scoped previews, survives reopen, rejects stale writes and deletes precisely", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-preview-store-"));
  const config = testConfig(root);
  let database = await openDatabase(config);
  const key = await loadEncryptionKey(root);
  const { inspection, folder } = previewFixture();
  const preview = buildOrganizationMovePreview(inspection, folder);
  const skipped = buildOrganizationMovePreview(inspection, folder, [assetId]);
  try {
    for (const id of ["first", "second"]) database.prepare(
      "INSERT INTO users(id, username, password_hash, role, created_at) VALUES(?, ?, 'unused', 'admin', 'now')"
    ).run(id, id);
    assert.equal(readOrganizationMovePreview(database, key, "first", albumId), null);
    saveOrganizationMovePreview(database, key, "first", preview, null);
    assert.equal(readOrganizationMovePreview(database, key, "second", albumId), null);
    const payload = database.prepare("SELECT payload FROM organization_previews").get().payload;
    assert.ok(payload.startsWith("v1:"));
    assert.ok(!payload.includes("/external/"));
    database.close();
    database = await openDatabase(config);
    assert.deepEqual(readOrganizationMovePreview(database, key, "first", albumId), preview);
    assert.throws(() => saveOrganizationMovePreview(database, key, "first", skipped, null), { statusCode: 409 });
    saveOrganizationMovePreview(database, key, "first", skipped, preview.revision);
    assert.throws(() => deleteOrganizationMovePreview(database, "second", albumId, skipped.revision), { statusCode: 409 });
    assert.throws(() => deleteOrganizationMovePreview(database, "first", albumId, preview.revision), { statusCode: 409 });
    assert.deepEqual(readOrganizationMovePreview(database, key, "first", albumId), skipped);
    deleteOrganizationMovePreview(database, "first", albumId, skipped.revision);
    assert.equal(readOrganizationMovePreview(database, key, "first", albumId), null);
    saveOrganizationMovePreview(database, key, "first", preview, null);
    database.prepare("UPDATE organization_previews SET user_id = 'second'").run();
    assert.throws(() => readOrganizationMovePreview(database, key, "second", albumId), /anderes Konto|anderen Konto/);
    database.prepare("DELETE FROM users WHERE id = 'second'").run();
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM organization_previews").get().count, 0);
    assert.equal((await readFile(join(root, "key-encryption.key"))).length, 32);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("refuses corrupted payloads and inconsistent preview counts instead of success-shaped fallbacks", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-preview-corrupt-"));
  const database = await openDatabase(testConfig(root));
  const key = await loadEncryptionKey(root);
  const { inspection, folder } = previewFixture();
  const preview = buildOrganizationMovePreview(inspection, folder);
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    saveOrganizationMovePreview(database, key, "admin", preview, null);
    for (const altered of [{ ...preview, requiredBytes: "0" }, { ...preview, schemaVersion: 2 },
      { ...preview, checksPassed: false }, { ...preview, revision: "a".repeat(64) }]) {
      assert.throws(() => saveOrganizationMovePreview(database, key, "admin", altered, preview.revision), /Ungültige/);
    }
    database.prepare("UPDATE organization_previews SET payload = ?").run(
      encryptSecret(JSON.stringify({ userId: "admin", albumId, preview: { ...preview, requiredBytes: "0" } }), key)
    );
    assert.throws(() => readOrganizationMovePreview(database, key, "admin", albumId), /ungültig/);
    database.prepare("UPDATE organization_previews SET payload = 'corrupt'").run();
    assert.throws(() => readOrganizationMovePreview(database, key, "admin", albumId), /sicher gelesen/);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("enforces exact per-account preview and payload limits without damaging the current record", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-preview-limits-"));
  const database = await openDatabase(testConfig(root));
  const key = await loadEncryptionKey(root);
  const { inspection, folder } = previewFixture();
  try {
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    for (let index = 0; index < 100; index++) {
      const copy = structuredClone(inspection);
      copy.albumId = `77777777-7777-4777-8777-${String(index).padStart(12, "0")}`;
      saveOrganizationMovePreview(database, key, "admin", buildOrganizationMovePreview(copy, folder), null);
    }
    const preview = buildOrganizationMovePreview(inspection, folder);
    assert.throws(() => saveOrganizationMovePreview(database, key, "admin", preview, null), { statusCode: 422 });
    const firstAlbum = "77777777-7777-4777-8777-000000000000";
    const first = readOrganizationMovePreview(database, key, "admin", firstAlbum);
    saveOrganizationMovePreview(database, key, "admin", first, first.revision);
    const oversized = structuredClone(first);
    oversized.assets[0].files[0].sourcePath = "/external/" + "a".repeat(16 * 1024 * 1024);
    assert.throws(() => saveOrganizationMovePreview(database, key, "admin", oversized, first.revision), { statusCode: 422 });
    assert.deepEqual(readOrganizationMovePreview(database, key, "admin", firstAlbum), first);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM organization_previews").get().count, 100);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});
