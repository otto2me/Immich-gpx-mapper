import assert from "node:assert/strict";
import { test } from "node:test";
import { collectOrganizationPostgresAssetSnapshot } from "../dist/organization-postgres-assets.js";

const assetId = "11111111-1111-4111-8111-111111111111";
const ownerId = "22222222-2222-4222-8222-222222222222";
const libraryId = "33333333-3333-4333-8333-333333333333";
const config = { connection: { kind: "socket", directory: "/synthetic/socket" },
  port: 5432, database: "fixture", user: "fixture_reader", passwordFile: "/synthetic/pgpass" };
const snapshot = {
  assets: [{
    id: assetId, ownerId, type: "IMAGE", originalPath: "/synthetic/photo.jpg",
    checksum: "00", checksumAlgorithm: "sha1", libraryId, isExternal: false,
    deletedAt: null, isOffline: false, status: "active", livePhotoVideoId: null,
    isEdited: false, updatedAt: "2026-01-01T10:00:00Z"
  }],
  libraries: [{
    id: libraryId, ownerId, importPaths: ["/synthetic/source"],
    exclusionPatterns: ["**/.temporary"], deletedAt: null
  }]
};

test("reads complete asset and library state in one bounded read-only snapshot", async () => {
  let calls = 0;
  const result = await collectOrganizationPostgresAssetSnapshot(config, "3.3.5", [assetId], undefined,
    async (args, sql, env) => {
      calls++;
      assert.deepEqual(args, ["-X", "-q", "-A", "-t", "--no-password", "--set", "ON_ERROR_STOP=1", "-f", "-"]);
      assert.match(sql, /BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
      assert.match(sql, /SELECT id FROM public\.asset LIMIT 0/);
      assert.match(sql, /SELECT id FROM public\.library LIMIT 0/);
      assert.match(sql, /NOT relrowsecurity AND NOT relforcerowsecurity/);
      assert.match(sql, /"isExternal"/);
      assert.match(sql, /"exclusionPatterns"/);
      assert.match(sql, /encode\(checksum, 'hex'\)/);
      assert.match(sql, /LIMIT 1001/);
      assert.ok(!args.some((arg) => arg.includes(assetId)));
      assert.equal(env.PGAPPNAME, "immich-gpx-mapper-asset-read");
      assert.equal(env.PGOPTIONS, "-c default_transaction_read_only=on -c statement_timeout=5000");
      return JSON.stringify(snapshot);
    });
  assert.equal(calls, 1);
  assert.deepEqual(result, snapshot);
});

test("rejects incomplete or malformed rows, unknown versions and unsafe selections", async () => {
  let calls = 0;
  const run = async () => { calls++; return JSON.stringify(snapshot); };
  for (const [ids, version] of [
    [[assetId, assetId], "3.3.5"], [["' OR true --"], "3.3.5"], [[assetId], "4.0.0"],
    [[...Array(1001)].map((_, index) => `${index}`), "3.3.5"]
  ]) await assert.rejects(collectOrganizationPostgresAssetSnapshot(config, version, ids, undefined, run));
  assert.equal(calls, 0);
  assert.deepEqual(await collectOrganizationPostgresAssetSnapshot(config, "3.3.5", [], undefined, run),
    { assets: [], libraries: [] });
  assert.equal(calls, 0);
  const invalid = [
    { ...snapshot, assets: [] },
    { ...snapshot, assets: [{ ...snapshot.assets[0], isExternal: "false" }] },
    { ...snapshot, assets: [{ ...snapshot.assets[0], checksum: "xyz" }] },
    { ...snapshot, libraries: [] },
    { ...snapshot, libraries: [{ ...snapshot.libraries[0], importPaths: "not-an-array" }] },
    { ...snapshot, libraries: [{ ...snapshot.libraries[0], id: ownerId }] }
  ];
  for (const response of invalid) {
    await assert.rejects(collectOrganizationPostgresAssetSnapshot(config, "3.3.5", [assetId], undefined,
      async () => JSON.stringify(response)));
  }
  await assert.rejects(collectOrganizationPostgresAssetSnapshot(config, "3.3.5", [assetId], undefined,
    async () => "not-json"), /Ungültige PostgreSQL-Asset-/);
  const controller = new AbortController();
  controller.abort(new Error("synthetic cancellation"));
  await assert.rejects(collectOrganizationPostgresAssetSnapshot(config, "3.3.5", [assetId], controller.signal, run),
    /synthetic cancellation/);
});

test("reports query failures without leaking database output", async () => {
  await assert.rejects(collectOrganizationPostgresAssetSnapshot(config, "3.3.5", [assetId], undefined,
    async () => { throw new Error("synthetic secret output"); }),
  (error) => /Asset-Datenbankabfrage/.test(error.message) && !String(error).includes("secret"));
});
