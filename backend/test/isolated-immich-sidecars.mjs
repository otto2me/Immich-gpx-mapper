import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { statfs, unlink, writeFile } from "node:fs/promises";
import { groupOrganizationSidecarReferences } from "../dist/organization-sidecar-references.js";
import { organizationSidecarCandidates } from "../dist/organization-sidecar-candidates.js";
import { collectPostgresSidecarReferences } from "../dist/organization-postgres-sidecars.js";
import { inspectOrganizationPostgresSchema } from "../dist/organization-postgres-schema.js";
import { collectOrganizationPostgresAssetSnapshot } from "../dist/organization-postgres-assets.js";
import { inspectPostgresAssetSidecars } from "../dist/organization-postgres-sidecar-analysis.js";
import { collectOrganizationAlbumFileEvidence } from "../dist/organization-album-file-evidence.js";
import { createHash } from "node:crypto";

if (process.platform !== "linux" || process.env.MAPPER_ISOLATED_PROBE !== "1" ||
    process.env.MAPPER_SYNTHETIC_IMMICH !== "1" || (await statfs("/synthetic")).type !== 0x01021994) {
  throw new Error("Nur für den isolierten synthetischen PostgreSQL-Testserver mit tmpfs");
}

const assetId = "33333333-3333-4333-8333-333333333333";
const query = `SELECT COALESCE(json_agg(result), '[]'::json)
FROM (SELECT id, "assetId", type, path, "isEdited" FROM public.asset_file
WHERE "assetId" = '${assetId}'::uuid AND type = 'sidecar' ORDER BY id) AS result;`;
const read = () => JSON.parse(execFileSync("psql", [
  "-X", "-q", "-A", "-t", "--no-password", "--set", "ON_ERROR_STOP=1",
  "-h", "127.0.0.1", "-U", "fixture_mover", "-d", "immich", "-c", query
], {
  encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024,
  env: { PATH: process.env.PATH, PGPASSWORD: "fixture-only-mover-password",
    PGOPTIONS: "-c default_transaction_read_only=on -c statement_timeout=5000" }
}));
const passfile = "/synthetic/sidecar-probe/fixture.pgpass";
await writeFile(passfile, "localhost:5432:immich:fixture_reader:fixture-only-reader-password\n", { flag: "wx", mode: 0o600 });
try {
  const config = { connection: { kind: "socket", directory: "/var/run/postgresql" },
    port: 5432, database: "immich", user: "fixture_reader", passwordFile: passfile };
  const roots = [{ id: "fixture", label: "Fixture", path: "/synthetic" }];
  const mappings = [{ immichPrefix: "/synthetic", rootId: "fixture", segments: [] }];
  const assets = [{ id: assetId, originalPath: "/synthetic/photo.jpg" }];
  let assetDatabaseSnapshot;
  if (process.env.MAPPER_SIDECAR_RLS !== "1" && process.env.MAPPER_SIDECAR_VIEW !== "1") {
    assetDatabaseSnapshot = await collectOrganizationPostgresAssetSnapshot(config, "3.3.5", [assetId]);
    assert.equal(assetDatabaseSnapshot.assets[0].originalPath, "/synthetic/photo.jpg");
    assert.equal(assetDatabaseSnapshot.assets[0].ownerId, "22222222-2222-4222-8222-222222222222");
    assert.equal(assetDatabaseSnapshot.assets[0].libraryId, "55555555-5555-4555-8555-555555555551");
    assert.equal(assetDatabaseSnapshot.assets[0].isExternal, false);
    assert.equal(assetDatabaseSnapshot.assets[0].deletedAt, null);
    assert.equal(assetDatabaseSnapshot.assets[0].checksum, "00");
    assert.equal(assetDatabaseSnapshot.libraries[0].importPaths[0], "/synthetic/source");
    assert.deepEqual(assetDatabaseSnapshot.libraries[0].exclusionPatterns, []);
  }
  if (process.env.MAPPER_SIDECAR_RLS === "1" || process.env.MAPPER_SIDECAR_VIEW === "1" ||
      process.env.MAPPER_SIDECAR_DENIED === "1") {
    await assert.rejects(inspectOrganizationPostgresSchema(config, "3.3.5"),
      /Schema-Datenbankprüfung/);
  } else {
    assert.deepEqual(await inspectOrganizationPostgresSchema(config, "3.3.5"),
      { compatible: true, checked: "asset_file, asset, library" });
  }
  if (process.env.MAPPER_SIDECAR_DENIED === "1" || process.env.MAPPER_SIDECAR_RLS === "1" ||
      process.env.MAPPER_SIDECAR_VIEW === "1") {
    if (process.env.MAPPER_SIDECAR_RLS === "1" || process.env.MAPPER_SIDECAR_VIEW === "1") {
      let stderr = "";
      const capture = (args, sql, env, signal) => new Promise((resolve, reject) => {
        const child = execFile("psql", args, { env, signal, encoding: "utf8", timeout: 15000 }, (error, stdout, output) => {
          stderr = output;
          if (error) reject(error);
          else resolve(stdout);
        });
        child.stdin.on("error", reject);
        child.stdin.end(sql);
      });
      await assert.rejects(collectPostgresSidecarReferences(config, "3.3.5", [assetId], undefined, capture),
        /Sidecar-Datenbankabfrage/);
      assert.match(stderr, /Unsupported asset_file relation or row security|permission denied for view asset_file/);
    } else {
      await assert.rejects(collectPostgresSidecarReferences(config, "3.3.5", [assetId]), /Sidecar-Datenbankabfrage/);
    }
    await assert.rejects(inspectPostgresAssetSidecars(config, "3.3.5", roots, mappings, assets),
      /Sidecar-Datenbankabfrage/);
    if (process.env.MAPPER_SIDECAR_RLS === "1") console.log("OK: Aktivierte Sidecar-Zeilenrichtlinien werden abgewiesen.");
    else if (process.env.MAPPER_SIDECAR_VIEW === "1") console.log("OK: Eine Sidecar-View wird abgewiesen.");
    else console.log("OK: Fehlende Sidecar-Lesespalten werden abgewiesen.");
  } else {
    const rows = read();
    assert.deepEqual(read(), rows);
    const [references] = groupOrganizationSidecarReferences("3.3.5", [assetId], rows);
    assert.deepEqual(references, {
      assetId,
      original: { id: "44444444-4444-4444-8444-444444444444", path: "/synthetic/photo.jpg.xmp" },
      edited: { id: "44444444-4444-4444-8444-444444444445", path: "/synthetic/edited.jpg.xmp" }
    });
    assert.deepEqual(await collectPostgresSidecarReferences(config, "3.3.5", [assetId]), [references]);
    assert.deepEqual(organizationSidecarCandidates("3.3.5", "/synthetic/photo.jpg", references.original.path), [
      { path: "/synthetic/photo.jpg.xmp", kinds: ["reference", "preferred"] },
      { path: "/synthetic/photo.xmp", kinds: ["fallback"] }
    ]);
    const sidecar = "/synthetic/photo.jpg.xmp";
    await writeFile(sidecar, "synthetic sidecar", { flag: "wx" });
    try {
      const observed = await inspectPostgresAssetSidecars(config, "3.3.5", roots, mappings, assets);
      assert.deepEqual(observed.observations[0].references, references);
      assert.deepEqual(observed.observations[0].candidates.map((candidate) => candidate.state), ["occupied", "missing"]);
      const photo = "/synthetic/photo.jpg";
      const editedSidecar = "/synthetic/edited.jpg.xmp";
      const albumId = "11111111-1111-4111-8111-111111111112";
      const originalFetch = globalThis.fetch;
      await writeFile(photo, "synthetic photo", { flag: "wx" });
      try {
        await writeFile(editedSidecar, "synthetic edited", { flag: "wx" });
        try {
          globalThis.fetch = async (target) => {
            const url = String(target);
            if (url.endsWith("/search/metadata")) return Response.json({
              assets: { items: [{ id: assetId }], count: 1, total: 1, nextPage: null }
            });
            if (url.includes("/albums/")) return Response.json({ id: albumId, assetCount: 1, updatedAt: "2026-01-01T10:00:00Z" });
            return Response.json({ id: assetId, ownerId: "22222222-2222-4222-8222-222222222222",
              originalPath: photo, originalFileName: "photo.jpg", libraryId: "55555555-5555-4555-8555-555555555551",
              livePhotoVideoId: null, updatedAt: assetDatabaseSnapshot.assets[0].updatedAt,
              isTrashed: false, isOffline: false });
          };
          const evidence = await collectOrganizationAlbumFileEvidence(
            { immichApiUrl: "http://synthetic.invalid" }, config, "fixture-key", "3.3.5",
            [{ albumId, targetId: "fixture" }], roots, mappings, 48
          );
          assert.deepEqual(evidence.fingerprints, [{
            assetId, size: 15, sha256: createHash("sha256").update("synthetic photo").digest("hex")
          }]);
          assert.deepEqual(evidence.eligibility.eligibleAssetIds, [assetId]);
          assert.equal(evidence.eligibility.ready, true);
          assert.deepEqual(evidence.sidecars.observations[0].references, references);
          assert.deepEqual(evidence.sidecarFingerprints.map((entry) => [entry.sidecarId, entry.isEdited, entry.size]), [
            [references.original.id, false, 17], [references.edited.id, true, 16]
          ]);
        } finally { await unlink(editedSidecar); }
      } finally {
        globalThis.fetch = originalFetch;
        await unlink(photo);
      }
    } finally { await unlink(sidecar); }
    console.log("OK: Synthetische Original- und bearbeitete Sidecar-Referenz mit lesender Testrolle geprüft.");
  }
} finally { await unlink(passfile); }
