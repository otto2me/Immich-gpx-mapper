import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipFile } from "yazl";
import { openDatabase } from "../dist/database.js";
import { BackupManager, recoverInterruptedRestore } from "../dist/backups.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { defaultSettings, readSettings, writeSettings } from "../dist/settings.js";
import { loadEncryptionKey } from "../dist/crypto.js";
import { testConfig } from "./support.mjs";
import { buildOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { readOrganizationMovePreview, saveOrganizationMovePreview } from "../dist/organization-preview-store.js";
import { previewFixture, albumId, assetId } from "./organization-preview-fixture.mjs";
import { buildOrganizationPreviewComparison, resolveOrganizationPreviewComparison } from "../dist/organization-preview-comparison.js";
import { saveOrganizationPlan, readOrganizationPlan } from "../dist/organization-plan-store.js";
import { sourceExclusionPreviews } from "./organization-exclusion-fixture.mjs";
import { encryptSecret } from "../dist/crypto.js";
import { readOrganizationCreatorProfiles, saveOrganizationCreatorProfiles } from "../dist/organization-creator-profiles.js";
import { randomUUID } from "node:crypto";
import { readCreatorConnections } from "../dist/organization-creator-connections.js";

test("encrypted source connections survive restore and older backups without the table remain compatible", async () => {
  await fixture(async ({ dataDir, database, config, manager }) => {
    const key = await loadEncryptionKey(dataDir);
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const connection = { schemaVersion: 1, userId: "admin", id: randomUUID(), label: "Family",
      ownerId: randomUUID(), apiKey: "synthetic-source-secret" };
    const payload = encryptSecret(JSON.stringify(connection), key);
    database.prepare("INSERT INTO organization_creator_connections VALUES(?,?,?)").run("admin", connection.id, payload);
    const saved = await manager.create();
    database.exec("DELETE FROM organization_creator_connections");
    await manager.restore(await manager.archivePath(saved.name), config.backupPassphrase);
    assert.equal(readCreatorConnections(database, key, "admin")[0].apiKey, connection.apiKey);
    database.prepare("UPDATE organization_creator_connections SET payload=?")
      .run(encryptSecret(JSON.stringify({ ...connection, userId: "wrong-user" }), key));
    const corrupt = await manager.create();
    database.prepare("UPDATE organization_creator_connections SET payload=?").run(payload);
    await assert.rejects(manager.restore(await manager.archivePath(corrupt.name), config.backupPassphrase), /Quellverbindung/);
    assert.equal(readCreatorConnections(database, key, "admin")[0].apiKey, connection.apiKey);
    database.exec("DROP TABLE organization_creator_connections");
    const legacy = await manager.create();
    database.exec(`CREATE TABLE organization_creator_connections (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(user_id,id))`);
    await manager.restore(await manager.archivePath(legacy.name), config.backupPassphrase);
    assert.deepEqual(readCreatorConnections(database, key, "admin"), []);
  });
});

test("creator profiles restore with their account/key, reject corruption and accept older archives without the table", async () => {
  await fixture(async ({ dataDir, database, config, manager }) => {
    const key = await loadEncryptionKey(dataDir);
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const roots = [{ id: "synthetic", label: "Synthetic", path: "/synthetic-private" }];
    const saved = saveOrganizationCreatorProfiles(database, key, "admin", { expectedRevision: null, profiles: [{
      id: randomUUID(), name: "Creator backup", roots: [{ rootId: "synthetic", segments: ["source"] }],
      albumLevels: [-1], albumSeparator: " ", includeAssignedAssets: false
    }] }, roots);
    const archive = await manager.create();
    database.exec("DELETE FROM organization_creator_profiles");
    await manager.restore(await manager.archivePath(archive.name), config.backupPassphrase);
    assert.deepEqual(readOrganizationCreatorProfiles(database, key, "admin"), saved);
    const raw = database.prepare("SELECT payload FROM organization_creator_profiles").get().payload;
    database.exec("UPDATE organization_creator_profiles SET payload='corrupt'");
    const corrupt = await manager.create();
    database.prepare("UPDATE organization_creator_profiles SET payload=?").run(raw);
    await assert.rejects(manager.restore(await manager.archivePath(corrupt.name), config.backupPassphrase), /Creator-Profile/);
    assert.deepEqual(readOrganizationCreatorProfiles(database, key, "admin"), saved);
    database.exec("DROP TABLE organization_creator_profiles");
    const legacy = await manager.create();
    database.exec(`CREATE TABLE organization_creator_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, revision TEXT NOT NULL, payload TEXT NOT NULL)`);
    await manager.restore(await manager.archivePath(legacy.name), config.backupPassphrase);
    assert.deepEqual(readOrganizationCreatorProfiles(database, key, "admin"), { revision: null, profiles: [] });
  });
});

test("restores unverified source exclusions and confirmed global plans, rejecting forged exclusion payloads before changing current state", async () => {
  await fixture(async ({ dataDir, config, database, manager }) => {
    const key = await loadEncryptionKey(dataDir);
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const previews = sourceExclusionPreviews(true);
    for (const preview of previews) saveOrganizationMovePreview(database, key, "admin", preview, null);
    const comparison = buildOrganizationPreviewComparison(previews);
    const resolution = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [],
      comparison.sourceExclusions.map(source => source.assetId));
    const plan = saveOrganizationPlan(database, key, "admin", comparison, resolution, null);
    const saved = await manager.create();
    database.exec("DELETE FROM organization_previews; DELETE FROM organization_plans");
    await manager.restore(await manager.archivePath(saved.name), config.backupPassphrase);
    for (const preview of previews) assert.deepEqual(readOrganizationMovePreview(database, key, "admin", preview.albumId), preview);
    assert.deepEqual(readOrganizationPlan(database, key, "admin", plan.planId), plan);
    const invalid = structuredClone(previews[0]);
    invalid.sourceExclusions.assets[0].assetId = invalid.assets[0].assetId;
    database.prepare("UPDATE organization_previews SET payload=? WHERE album_id=?")
      .run(encryptSecret(JSON.stringify({ userId: "admin", albumId: invalid.albumId, preview: invalid }), key), invalid.albumId);
    const corrupted = await manager.create();
    saveOrganizationMovePreview(database, key, "admin", previews[0], invalid.revision);
    await assert.rejects(manager.restore(await manager.archivePath(corrupted.name), config.backupPassphrase), /Vorschau/);
    for (const preview of previews) assert.deepEqual(readOrganizationMovePreview(database, key, "admin", preview.albumId), preview);
    assert.deepEqual(readOrganizationPlan(database, key, "admin", plan.planId), plan);
  });
});

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "mapper-backup-"));
  const dataDir = join(root, "data");
  const backupDir = join(root, "nas-backups");
  const config = testConfig(dataDir, { backupDir, configFile: join(dataDir, "config.json") });
  const database = await openDatabase(config);
  await loadEncryptionKey(dataDir);
  const operations = await OrganizationOperations.open(dataDir);
  const manager = new BackupManager(database, config, operations);
  try { await run({ root, dataDir, backupDir, config, database, manager, operations }); }
  finally { manager.stop(); operations.close(); database.close(); await rm(root, { recursive: true, force: true }); }
}

test("ZIP snapshot restores tours, reports, settings, uploads and config and creates a safety copy", async () => {
  await fixture(async ({ dataDir, config, database, manager }) => {
    await mkdir(join(dataDir, "uploads"));
    await writeFile(join(dataDir, "uploads", "track.gpx"), "<gpx>before</gpx>");
    await writeFile(config.configFile, JSON.stringify({ immichApiUrl: "http://saved" }));
    database.prepare("INSERT INTO tours(id, immich_album_id, gpx_file_path, created_at, updated_at) VALUES(?, ?, ?, ?, ?)").run("tour", "album", "track.gpx", "now", "now");
    database.prepare("INSERT INTO comments VALUES(?, ?, ?, ?, ?)").run("comment", "tour", null, "saved", "now");
    database.prepare("INSERT INTO reports(id, immich_album_id, title, introduction, chapters_json, revision, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)").run("report", "album", "Saved", "", "[]", 1, "now");
    writeSettings(database, { ...defaultSettings, sharingEnabled: false });
    const saved = await manager.create();
    assert.ok(saved.size > 0);
    const zip = await readFile(await manager.archivePath(saved.name));
    assert.equal(zip.subarray(0, 8).toString(), "IMGMAPB1");
    database.prepare("UPDATE reports SET title = 'Changed'").run();
    await writeFile(join(dataDir, "uploads", "track.gpx"), "changed");
    await writeFile(config.configFile, JSON.stringify({ immichApiUrl: "http://changed" }));
    writeSettings(database, { ...defaultSettings, sharingEnabled: true });
    const restored = await manager.restore(await manager.archivePath(saved.name), config.backupPassphrase);
    assert.equal(restored.restored, true);
    assert.equal(database.prepare("SELECT title FROM reports").get().title, "Saved");
    assert.equal(database.prepare("SELECT text FROM comments").get().text, "saved");
    assert.equal(readSettings(database).sharingEnabled, false);
    assert.equal(await readFile(join(dataDir, "uploads", "track.gpx"), "utf8"), "<gpx>before</gpx>");
    assert.equal(JSON.parse(await readFile(config.configFile, "utf8")).immichApiUrl, "http://saved");
    assert.ok((await manager.list()).some(item => item.kind === "safety"));
    assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
  });
});

test("retention deletes only named mapper archives and write locks block competing backups", async () => {
  await fixture(async ({ backupDir, database, manager }) => {
    await mkdir(backupDir);
    await writeFile(join(backupDir, "unrelated.zip"), "leave me");
    writeSettings(database, { ...defaultSettings, backupKeep: 2 });
    manager.beginWrite();
    await assert.rejects(manager.create());
    manager.endWrite(true);
    await manager.create(); await manager.create(); await manager.create();
    assert.equal((await manager.list()).length, 2);
    assert.equal(await readFile(join(backupDir, "unrelated.zip"), "utf8"), "leave me");
    await assert.rejects(manager.archivePath("../unrelated.zip"));
  });
});

test("restores encrypted previews with their account/key and accepts older backups without preview tables", async () => {
  await fixture(async ({ dataDir, config, database, manager }) => {
    const key = await loadEncryptionKey(dataDir);
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const { inspection, folder } = previewFixture();
    const preview = buildOrganizationMovePreview(inspection, folder);
    saveOrganizationMovePreview(database, key, "admin", preview, null);
    const saved = await manager.create();
    const changed = buildOrganizationMovePreview(inspection, folder, [assetId]);
    saveOrganizationMovePreview(database, key, "admin", changed, preview.revision);
    await manager.restore(await manager.archivePath(saved.name), config.backupPassphrase);
    assert.deepEqual(readOrganizationMovePreview(database, await loadEncryptionKey(dataDir), "admin", albumId), preview);
    database.exec("DROP TABLE organization_previews");
    const older = await manager.create();
    database.exec(`CREATE TABLE organization_previews (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, album_id TEXT NOT NULL,
      revision TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(user_id, album_id))`);
    saveOrganizationMovePreview(database, key, "admin", preview, null);
    await manager.restore(await manager.archivePath(older.name), config.backupPassphrase);
    assert.equal(readOrganizationMovePreview(database, key, "admin", albumId), null);
    assert.equal(database.prepare("SELECT role FROM users WHERE id = 'admin'").get().role, "admin");
  });
});

test("rejects a backup with corrupted encrypted preview data before altering current Mapper state", async () => {
  await fixture(async ({ dataDir, config, database, manager }) => {
    const key = await loadEncryptionKey(dataDir);
    database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
    const { inspection, folder } = previewFixture();
    const preview = buildOrganizationMovePreview(inspection, folder);
    saveOrganizationMovePreview(database, key, "admin", preview, null);
    database.prepare("UPDATE organization_previews SET payload = 'corrupt'").run();
    const corrupted = await manager.create();
    saveOrganizationMovePreview(database, key, "admin", preview, preview.revision);
    await assert.rejects(manager.restore(await manager.archivePath(corrupted.name), config.backupPassphrase),
      /Vorschau konnte nicht sicher gelesen/);
    assert.deepEqual(readOrganizationMovePreview(database, key, "admin", albumId), preview);
    assert.equal((await manager.list()).length, 1);
    assert.equal(manager.status().operation, null);
  });
});

test("restores encrypted complete plan snapshots with configured pools, rejects corruption and accepts backups predating plans", async () => {
    await fixture(async ({ dataDir, config, database, manager }) => {
      const key = await loadEncryptionKey(dataDir);
      database.prepare("INSERT INTO users VALUES('admin','admin','unused','admin',NULL,'now')").run();
      const { inspection, folder } = previewFixture();
      folder.capacityPoolId = "f".repeat(64);
      inspection.evidence.fingerprints[0].identity = { fileId: "a".repeat(64), parentId: "c".repeat(64) };
      inspection.evidence.sidecarFingerprints[0].identity = { fileId: "b".repeat(64), parentId: "c".repeat(64) };
      const preview = buildOrganizationMovePreview(inspection, folder);
      const second = structuredClone(preview);
      second.albumId = "20000000-0000-4000-8000-000000000009";
      const comparison = buildOrganizationPreviewComparison([preview, second]);
      assert.equal(comparison.filesystemChecked, true);
      const resolution = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, []);
      assert.equal(resolution.capacity.fileBackupBytes, "26");
      assert.equal(resolution.capacity.filesystems.length, 1);
      assert.equal(resolution.capacity.sufficient, true);
      assert.equal(comparison.previews[0].filesystem.capacityPoolId, folder.capacityPoolId);
      const plan = saveOrganizationPlan(database, key, "admin", comparison, resolution, null);
      const saved = await manager.create();
      database.prepare("UPDATE organization_plans SET payload = 'corrupt'").run();
      const corrupt = await manager.create();
      database.prepare("DELETE FROM organization_plans").run();
      saveOrganizationPlan(database, key, "admin", comparison, resolution, null);
      await assert.rejects(manager.restore(await manager.archivePath(corrupt.name), config.backupPassphrase), /Gesamtplanung konnte nicht sicher gelesen/);
      assert.ok(readOrganizationPlan(database, key, "admin", plan.planId));
      await manager.restore(await manager.archivePath(saved.name), config.backupPassphrase);
      assert.deepEqual(readOrganizationPlan(database, await loadEncryptionKey(dataDir), "admin", plan.planId), plan);
      database.exec("DROP TABLE organization_plans");
      const older = await manager.create();
      database.exec(`CREATE TABLE organization_plans (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, plan_id TEXT NOT NULL,
        revision TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(user_id, plan_id))`);
      saveOrganizationPlan(database, key, "admin", comparison, resolution, null);
      await manager.restore(await manager.archivePath(older.name), config.backupPassphrase);
      assert.equal(readOrganizationPlan(database, key, "admin", plan.planId), null);
    });
  });

test("organization reservation coordinates with Mapper writes and backups within one server", async () => {
  await fixture(async ({ manager, operations }) => {
    manager.beginWrite();
    assert.throws(() => manager.reserveOrganization("move", "admin-1"), { statusCode: 409 });
    manager.endWrite(false);
    const backup = manager.create();
    assert.throws(() => manager.reserveOrganization("move", "admin-1"), { statusCode: 409 });
    await backup;
    const reserved = manager.reserveOrganization("move", "admin-1");
    assert.equal(reserved.state, "running");
    assert.throws(() => manager.beginWrite(), { statusCode: 503 });
    assert.throws(() => manager.reserveOrganization("creator", "admin-2"), { statusCode: 409 });
    await assert.rejects(manager.create(), { statusCode: 409 });
    operations.finish(reserved.id, "rolled_back");
    manager.beginWrite();
    manager.endWrite(false);
  });
});

test("unresolved organization operations block restore until resolved without changing mapper data", async () => {
  await fixture(async ({ config, database, manager, operations }) => {
    const saved = await manager.create();
    database.prepare("INSERT INTO reports(id, immich_album_id, title, updated_at) VALUES('report', 'album', 'Current', 'now')").run();
    const active = operations.reserve("move", "admin-1");
    const archive = await manager.archivePath(saved.name);
    await assert.rejects(manager.restore(archive, config.backupPassphrase), { statusCode: 409, message: /Organisationsvorgang/ });
    assert.equal(database.prepare("SELECT title FROM reports").get().title, "Current");
    assert.equal(manager.status().operation, null);
    assert.equal((await manager.list()).length, 1);
    assert.deepEqual(operations.unresolved(), active);
    operations.requireRecovery(active.id);
    await assert.rejects(manager.restore(archive, config.backupPassphrase), { statusCode: 409 });
    operations.finish(active.id, "rolled_back");
    const restored = await manager.restore(archive, config.backupPassphrase);
    assert.equal(restored.restored, true);
    assert.equal(database.prepare("SELECT count(*) AS count FROM reports").get().count, 0);
    assert.equal(operations.get(active.id).state, "rolled_back");
  });
});

test("restore excludes organization reservations on both current and other connections", async () => {
  await fixture(async ({ dataDir, config, manager, operations }) => {
    const second = await OrganizationOperations.open(dataDir);
    try {
      const saved = await manager.create();
      const archive = await manager.archivePath(saved.name);
      const restoring = manager.restore(archive, config.backupPassphrase);
      assert.equal(manager.status().operation, "restore");
      assert.throws(() => operations.reserve("move", "admin-1"), { statusCode: 409 });
      assert.throws(() => second.reserve("creator", "admin-2"), /locked|busy/i);
      await restoring;
      const next = second.reserve("creator", "admin-2");
      assert.equal(operations.unresolved().id, next.id);
    } finally { second.close(); }
  });
});

test("an unreadable operation register fails restore closed and releases its transaction", async () => {
  await fixture(async ({ root, manager, operations }) => {
    const original = operations.unresolved;
    operations.unresolved = () => { throw new Error("Register unavailable"); };
    try {
      await assert.rejects(manager.restore(join(root, "unused.zip"), "TestBackupPassphrase-2026"), /Register unavailable/);
      assert.equal(manager.status().operation, null);
    } finally { operations.unresolved = original; }
    assert.equal(operations.reserve("move", "admin-1").state, "running");
  });
});

test("invalid and tampered archives leave live data untouched", async () => {
  await fixture(async ({ root, database, manager, operations }) => {
    const invalid = join(root, "invalid.zip");
    await writeFile(invalid, "not a zip");
    await assert.rejects(manager.restore(invalid, "TestBackupPassphrase-2026"));
    assert.equal(manager.status().operation, null);
    const reservation = operations.reserve("move", "admin-1");
    operations.finish(reservation.id, "rolled_back");
    const zip = new ZipFile();
    const bad = join(root, "tampered.zip");
    const written = pipeline(zip.outputStream, createWriteStream(bad));
    zip.addBuffer(Buffer.from("invalid sqlite"), "mapper.sqlite");
    zip.addBuffer(Buffer.from(JSON.stringify({ format: "immich-gpx-mapper", version: 2, files: [{ path: "mapper.sqlite", size: 14, sha256: "wrong" }] })), "manifest.json");
    zip.end(); await written;
    await assert.rejects(manager.restore(bad, "TestBackupPassphrase-2026"));
    assert.equal(database.prepare("SELECT count(*) AS count FROM tours").get().count, 0);
    assert.equal(manager.status().operation, null);
    assert.equal((await manager.list()).length, 0);
  });
});

test("interval and change scheduling respects disabled mode", async () => {
  await fixture(async ({ database, manager }) => {
    manager.markChanged();
    await manager.tick(true);
    assert.equal((await manager.list()).length, 0);
    writeSettings(database, { ...defaultSettings, backupMode: "interval", backupIntervalDays: 2 });
    await manager.tick(false);
    assert.equal((await manager.list()).length, 1);
    await manager.tick(false);
    assert.equal((await manager.list()).length, 1);
    writeSettings(database, { ...defaultSettings, backupMode: "changes" });
    manager.markChanged(); await manager.tick(true);
    assert.equal((await manager.list()).length, 2);
  });
});

test("startup recovery rolls back interrupted file swaps or completes committed cleanup", async () => {
  await fixture(async ({ dataDir, database, config }) => {
    const target = join(dataDir, "uploads");
    const old = `${target}.before-test`;
    const work = join(dataDir, ".restore-test");
    const journalPath = join(dataDir, ".restore-journal.json");
    await mkdir(target); await mkdir(old); await mkdir(work);
    await writeFile(join(target, "new.txt"), "new");
    await writeFile(join(old, "old.txt"), "old");
    await writeFile(journalPath, JSON.stringify({ id: "restore-test", work, targets: [{ target, old, hadOld: true }] }));
    await recoverInterruptedRestore(database, config);
    assert.equal(await readFile(join(target, "old.txt"), "utf8"), "old");
    await mkdir(old); await mkdir(work);
    await writeFile(join(old, "obsolete.txt"), "old");
    database.prepare("INSERT INTO app_settings(key, value) VALUES('restore_completed', 'restore-test')").run();
    await writeFile(journalPath, JSON.stringify({ id: "restore-test", work, targets: [{ target, old, hadOld: true }] }));
    await recoverInterruptedRestore(database, config);
    assert.equal(await readFile(join(target, "old.txt"), "utf8"), "old");
    await assert.rejects(readFile(join(old, "obsolete.txt")));
    await assert.rejects(readFile(journalPath));
  });
});

test("ZIP traversal paths are rejected before touching live files", async () => {
  await fixture(async ({ root, manager }) => {
    const path = join(root, "traversal.zip");
    const zip = new ZipFile();
    const written = pipeline(zip.outputStream, createWriteStream(path));
    zip.addBuffer(Buffer.from("escape"), "uploads/a");
    zip.end(); await written;
    const content = await readFile(path);
    const original = Buffer.from("uploads/a");
    const malicious = Buffer.from("../evil/x");
    let index = 0;
    while ((index = content.indexOf(original, index)) !== -1) { malicious.copy(content, index); index += original.length; }
    await writeFile(path, content);
    await assert.rejects(manager.restore(path, "TestBackupPassphrase-2026"));
    await assert.rejects(readFile(join(root, "evil", "x")));
    assert.equal(manager.status().operation, null);
  });
});