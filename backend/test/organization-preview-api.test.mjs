import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { openDatabase } from "../dist/database.js";
import { registerAccessRoutes } from "../dist/access.js";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { registerAdminRoutes } from "../dist/admin.js";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { buildOrganizationMovePreview } from "../dist/organization-move-preview.js";
import { saveOrganizationMovePreview } from "../dist/organization-preview-store.js";
import { api, parseOrganizationMovePreview } from "../../frontend/src/lib/api.ts";
import { previewFixture, albumId, assetId, otherAssetId, selection } from "./organization-preview-fixture.mjs";
import { login, registerTestAuth, testConfig } from "./support.mjs";

test("frontend parses exact preview counts, identities, paired skips and fail-closed blockers", () => {
  const { inspection, folder } = previewFixture();
  const preview = buildOrganizationMovePreview(inspection, folder);
  const parse = (value) => parseOrganizationMovePreview(value, albumId);
  assert.deepEqual(parse({ preview }), preview);
  assert.equal(parse({ preview: null }), null);
  for (const changed of [
    null, {}, { preview: { ...preview, albumId: otherAssetId } },
    { preview: { ...preview, schemaVersion: 2 } }, { preview: { ...preview, requiredBytes: "25" } },
    { preview: { ...preview, activeFileCount: 3 } }, { preview: { ...preview, checksPassed: false } },
    { preview: { ...preview, skippedAssetIds: [assetId] } },
    { preview: { ...preview, assets: [preview.assets[0], preview.assets[0]] } },
    { preview: { ...preview, selection: { ...selection, segments: [".."] } } },
    { preview: { ...preview, assets: [{ ...preview.assets[0], files: [
      { ...preview.assets[0].files[0], blockers: ["unknown"] }, preview.assets[0].files[1]
    ] }] } }
  ]) assert.throws(() => parse(changed), /Ungültige/);
});

test("frontend request adapters bind new previews to the exact target and skip decisions", async () => {
  const originalFetch = globalThis.fetch;
  const { inspection, folder } = previewFixture();
  const preview = buildOrganizationMovePreview(inspection, folder);
  try {
    globalThis.fetch = async () => Response.json({ preview });
    assert.deepEqual(await api.createOrganizationMovePreview(albumId, selection, null), preview);
    await assert.rejects(api.createOrganizationMovePreview(albumId, { ...selection, segments: ["different"] }, null), /Zielauswahl/);
    await assert.rejects(api.updateOrganizationMovePreview(albumId, preview.revision, [assetId]), /Entscheidungen/);
    const skipped = buildOrganizationMovePreview(inspection, folder, [assetId]);
    globalThis.fetch = async () => Response.json({ preview: skipped });
    assert.deepEqual(await api.updateOrganizationMovePreview(albumId, preview.revision, [assetId]), skipped);
    await assert.rejects(api.createOrganizationMovePreview(albumId, selection, preview.revision), /Zielauswahl/);
  } finally { globalThis.fetch = originalFetch; }
});

test("admin preview API persists reads, revalidates decisions and protects concurrent or changed snapshots", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-preview-api-"));
  const config = testConfig(root, {
    organizationRoots: [{ id: "fixture", label: "Fixture", path: "/private-host-path" }],
    organizationSourceMappings: [{ immichPrefix: "/external", rootId: "fixture", segments: [] }],
    organizationPostgres: { connection: { kind: "tcp", hostname: "synthetic-db" }, port: 5432,
      database: "fixture", user: "fixture_reader", passwordFile: "/run/secrets/synthetic" }
  });
  const database = await openDatabase(config);
  const operations = await OrganizationOperations.open(root);
  const app = Fastify();
  const originalFetch = globalThis.fetch;
  const url = `/api/admin/album-organization/albums/${albumId}/preview`;
  const { inspection, folder } = previewFixture();
  const gate = { unresolved: () => false };
  let checks = 0;
  let mutateSource = false;
  let onCollect = () => {};
  let version = { major: 3, minor: 3, patch: 5 };
  globalThis.fetch = async () => Response.json(version);
  try {
    const { admin, encryptionKey } = await registerTestAuth(app, database, config);
    registerAccessRoutes(app, database, encryptionKey);
    registerAlbumOrganizationRoutes(app, config, database, encryptionKey, gate, undefined,
      async () => ({ checked: "asset_file, asset, library", compatible: true }), undefined, undefined,
      async (...args) => {
        checks++;
        assert.equal(args[4], albumId);
        assert.deepEqual(args[5], selection);
        assert.equal(args[6], 50_000_000_000);
        const copy = structuredClone(inspection);
        if (mutateSource) copy.evidence.fingerprints[0].sha256 = "c".repeat(64);
        await onCollect();
        return buildOrganizationMovePreview(copy, folder, args[7]);
      });
    await registerAdminRoutes(app, database, config, operations);
    for (const method of ["GET", "POST", "PUT", "DELETE"]) {
      assert.equal((await app.inject({ method, url })).statusCode, 401);
    }
    const headers = await login(app);
    await app.inject({ method: "POST", url: "/api/users", headers,
      payload: { username: "member", password: "MemberPassword123!" } });
    const member = await login(app, "member", "MemberPassword123!");
    for (const method of ["GET", "POST", "PUT", "DELETE"]) {
      assert.equal((await app.inject({ method, url, headers: member })).statusCode, 403);
    }
    assert.deepEqual((await app.inject({ method: "GET", url, headers })).json(), { preview: null });
    for (const payload of [{}, { expectedRevision: null }, { ...selection, expectedRevision: "bad" },
      { ...selection, expectedRevision: null, segments: [".."] }]) {
      assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 400);
    }
    assert.equal(checks, 0);
    const initial = await app.inject({ method: "POST", url, headers, payload: { ...selection, expectedRevision: null } });
    assert.equal(initial.statusCode, 200, initial.body);
    const preview = initial.json().preview;
    assert.equal(initial.headers["cache-control"], "no-store");
    assert.ok(!initial.body.includes("/private-host-path"));
    assert.ok(!initial.body.includes(config.legacyImmichApiKey));
    assert.deepEqual((await app.inject({ method: "GET", url, headers })).json(), { preview });
    database.prepare("UPDATE users SET role = 'admin' WHERE username = 'member'").run();
    const secondAdmin = await login(app, "member", "MemberPassword123!");
    assert.deepEqual((await app.inject({ method: "GET", url, headers: secondAdmin })).json(), { preview: null });
    assert.equal((await app.inject({ method: "GET", url: "/api/settings", headers })).json().backup.dirty, true);
    assert.equal((await app.inject({ method: "POST", url, headers,
      payload: { ...selection, expectedRevision: null } })).statusCode, 409);
    assert.equal(checks, 1);
    for (const skippedAssetIds of [[otherAssetId], [assetId, assetId]]) {
      assert.equal((await app.inject({ method: "PUT", url, headers,
        payload: { expectedRevision: preview.revision, skippedAssetIds } })).statusCode, 400);
    }
    const changed = await app.inject({ method: "PUT", url, headers,
      payload: { expectedRevision: preview.revision, skippedAssetIds: [assetId] } });
    assert.equal(changed.statusCode, 200, changed.body);
    const skipped = changed.json().preview;
    assert.equal(skipped.activeFileCount, 0);
    assert.equal(skipped.checksPassed, false);
    mutateSource = true;
    const stale = await app.inject({ method: "PUT", url, headers,
      payload: { expectedRevision: skipped.revision, skippedAssetIds: [] } });
    assert.equal(stale.statusCode, 409, stale.body);
    assert.deepEqual((await app.inject({ method: "GET", url, headers })).json(), { preview: skipped });
    mutateSource = false;
    onCollect = () => saveOrganizationMovePreview(database, encryptionKey, admin.id, preview, skipped.revision);
    const concurrent = await app.inject({ method: "PUT", url, headers,
      payload: { expectedRevision: skipped.revision, skippedAssetIds: [] } });
    assert.equal(concurrent.statusCode, 409, concurrent.body);
    onCollect = () => { gate.unresolved = () => true; };
    assert.equal((await app.inject({ method: "POST", url, headers,
      payload: { ...selection, expectedRevision: preview.revision } })).statusCode, 409);
    onCollect = () => {};
    gate.unresolved = () => false;
    version = { major: 3, minor: 4, patch: 0 };
    assert.equal((await app.inject({ method: "POST", url, headers,
      payload: { ...selection, expectedRevision: preview.revision } })).statusCode, 409);
    version = { major: 3, minor: 3, patch: 5 };
    onCollect = async () => {
      const backup = await app.inject({ method: "POST", url: "/api/backups", headers });
      assert.equal(backup.statusCode, 409, backup.body);
    };
    assert.equal((await app.inject({ method: "POST", url, headers,
      payload: { ...selection, expectedRevision: preview.revision } })).statusCode, 200);
    onCollect = () => database.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(admin.id);
    assert.equal((await app.inject({ method: "POST", url, headers,
      payload: { ...selection, expectedRevision: preview.revision } })).statusCode, 403);
    database.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
    onCollect = () => {};
    const deleted = await app.inject({ method: "DELETE", url, headers, payload: { expectedRevision: preview.revision } });
    assert.equal(deleted.statusCode, 200, deleted.body);
    assert.deepEqual(deleted.json(), { preview: null });
    assert.equal((await app.inject({ method: "DELETE", url, headers,
      payload: { expectedRevision: preview.revision } })).statusCode, 409);
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    operations.close();
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});
