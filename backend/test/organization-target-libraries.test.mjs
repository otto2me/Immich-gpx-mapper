import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectOrganizationTargetLibraries } from "../dist/organization-target-libraries.js";
import { collectOrganizationPostgresLibraries } from "../dist/organization-postgres-assets.js";

const assetId = "11111111-1111-4111-8111-111111111111";
const ownerId = "22222222-2222-4222-8222-222222222222";
const libraryId = "33333333-3333-4333-8333-333333333333";
const otherId = "44444444-4444-4444-8444-444444444444";
const asset = { id: assetId, ownerId, isExternal: true, libraryId, originalPath: "/external/photos/old.jpg" };
const library = { id: libraryId, ownerId, importPaths: ["/external/photos"],
  exclusionPatterns: ["**/@eaDir/**", "**/._*", "**/#recycle/**"], deletedAt: null };
const target = { stepId: "original", assetId, immichPath: "/external/photos/album/new.jpg" };
const inspect = (assets = [asset], libraries = [library], targets = [target]) =>
  inspectOrganizationTargetLibraries("3.3.5", assets, libraries, targets);

test("accepts unambiguous same-owner external targets, including another library", () => {
  assert.deepEqual(inspect(), { ready: true, files: [
    { stepId: "original", assetId, libraryId, reasons: [] }
  ] });
  assert.equal(inspect([asset], [library, { ...library, id: otherId, importPaths: ["/elsewhere"] }]).ready, true);
  assert.equal(inspect([asset], [{ ...library, importPaths: ["/external/photos", "/external/photos/album"] }]).ready, true);
  assert.equal(inspect([asset], [library, { ...library, id: otherId, deletedAt: "2026-01-01T00:00:00Z" }]).ready, true);
  const cross = inspect([asset], [library, { ...library, id: otherId, importPaths: ["/elsewhere"] }],
    [{ ...target, immichPath: "/elsewhere/album/new.jpg" }]);
  assert.deepEqual(cross, { ready: true, files: [
    { stepId: "original", assetId, libraryId: otherId, reasons: [] }
  ] });
  for (const [assets, libraries, targets, reason] of [
    [[asset], [], [target], "target_library_missing"],
    [[asset], [{ ...library, deletedAt: "2026-01-01T00:00:00Z" }], [target], "target_library_missing"],
    [[asset], [library], [{ ...target, immichPath: "/external/photos-other/new.jpg" }], "target_library_missing"],
    [[asset], [library, { ...library, id: otherId, importPaths: ["/external/photos/album"] }], [target], "target_library_ambiguous"],
    [[asset], [{ ...library, ownerId: otherId }], [target], "target_library_owner_mismatch"],
    [[{ ...asset, isExternal: false }], [library], [target], "target_internal_asset"],
    [[asset], [library], [{ ...target, immichPath: asset.originalPath }], "target_unchanged"]
  ]) {
    const result = inspect(assets, libraries, targets);
    assert.equal(result.ready, false);
    assert.ok(result.files[0].reasons.includes(reason), reason);
  }
  const foreignTarget = inspect([asset], [{ ...library, id: otherId, ownerId: otherId }], [target]);
  assert.deepEqual(foreignTarget.files[0].reasons, ["target_library_owner_mismatch"]);
  const excludedTarget = inspect([asset], [{ ...library, id: otherId, exclusionPatterns: ["**/*.jpg"] }], [target]);
  assert.deepEqual(excludedTarget.files[0].reasons, ["target_excluded"]);
  assert.throws(() => inspect([{ ...asset, libraryId: null }]), /Assetdaten/);
});

test("matches exclusion globs case-insensitively with picomatch semantics for originals and sidecars", () => {
  for (const [pattern, path] of [
    ["**/@eaDir/**", "/external/photos/@EADIR/photo.jpg"],
    ["**/._*", "/external/photos/._photo.jpg"],
    ["**/#recycle/**", "/external/photos/#recycle/photo.jpg"],
    ["**/*.{JPG,PNG}", "/external/photos/new.png"],
    ["/external/photos/album/**", target.immichPath],
    ["**/*.xmp", "/external/photos/new.jpg.XMP"],
    ["**/+(private|hidden)/**", "/external/photos/private/new.jpg"]
  ]) {
    const result = inspect([asset], [{ ...library, exclusionPatterns: [pattern] }],
      [{ ...target, immichPath: path }]);
    assert.equal(result.ready, false, pattern);
    assert.ok(result.files[0].reasons.includes("target_excluded"), pattern);
  }
  assert.equal(inspect([asset], [{ ...library, exclusionPatterns: ["*.jpg"] }]).ready, true);
  assert.equal(inspect([asset], [{ ...library, exclusionPatterns: [] }], [
    target, { ...target, stepId: "sidecar", immichPath: target.immichPath + ".xmp" }
  ]).ready, true);
});

test("fails closed on malformed rules, unknown versions and invalid selections", () => {
  for (const libraries of [
    [library, library], [{ ...library, importPaths: ["/external/photos/"] }],
    [{ ...library, exclusionPatterns: ["[unclosed"] }], [{ ...library, exclusionPatterns: [""] }],
    [{ ...library, exclusionPatterns: ["a".repeat(4097)] }],
    [{ ...library, exclusionPatterns: Array(1001).fill("a") }],
    [{ ...library, ownerId: "unknown" }], Array(1001).fill(library)
  ]) assert.throws(() => inspect([asset], libraries));
  for (const targets of [[], [target, target], [{ ...target, assetId: otherId }],
    [{ ...target, immichPath: "/external/photos/../new.jpg" }], [{ ...target, stepId: " " }],
    Array(1001).fill(target)]) assert.throws(() => inspect([asset], [library], targets));
  assert.throws(() => inspect([asset, asset]));
  assert.throws(() => inspectOrganizationTargetLibraries("3.4.0", [asset], [library], [target]), /Version/);
});

test("reads every library without owner filtering, detects truncation, and preserves least-privilege queries", async () => {
  const config = { connection: { kind: "socket", directory: "/synthetic/socket" },
    port: 5432, database: "fixture", user: "fixture_reader", passwordFile: "/synthetic/pgpass" };
  const result = await collectOrganizationPostgresLibraries(config, "3.3.5", undefined, async (args, sql, env) => {
    assert.match(sql, /REPEATABLE READ READ ONLY/);
    assert.match(sql, /NOT relrowsecurity AND NOT relforcerowsecurity/);
    assert.match(sql, /LIMIT 1001/);
    assert.doesNotMatch(sql, /WHERE "ownerId"/);
    assert.equal(env.PGAPPNAME, "immich-gpx-mapper-library-read");
    return JSON.stringify([library]);
  });
  assert.deepEqual(result, [library]);
  await assert.rejects(collectOrganizationPostgresLibraries(config, "3.3.5", undefined,
    async () => JSON.stringify(Array(1001).fill(library))), /große/);
  await assert.rejects(collectOrganizationPostgresLibraries(config, "3.3.5", undefined,
    async () => "not-json"), /Library-Antwort/);
  await assert.rejects(collectOrganizationPostgresLibraries(config, "4.0.0"), /Version/);
  await assert.rejects(collectOrganizationPostgresLibraries(config, "3.3.5", undefined,
    async () => { throw new Error("sensitive connection output"); }),
  (error) => /Library-Datenbankabfrage/.test(error.message) && !error.message.includes("sensitive"));
});
