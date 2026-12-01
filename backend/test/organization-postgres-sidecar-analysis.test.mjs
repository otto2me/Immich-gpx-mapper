import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspectPostgresAssetSidecars } from "../dist/organization-postgres-sidecar-analysis.js";

const assetId = "11111111-1111-4111-8111-111111111111";
const rowId = "22222222-2222-4222-8222-222222222222";
const config = { connection: { kind: "socket", directory: "/synthetic/socket" },
  port: 5432, database: "fixture", user: "fixture", passwordFile: "/synthetic/pgpass" };
const assets = [{ id: assetId, originalPath: "/immich/photo.jpg" }];
const mapping = [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }];
const refs = [{ assetId, original: { id: rowId, path: "/immich/photo.jpg.xmp" }, edited: null }];

test("validates selections and database results before inspecting files", async () => {
  const roots = [{ id: "fixture", label: "Fixture", path: "/not-opened" }];
  let calls = 0;
  const read = async () => { calls++; return []; };
  await assert.rejects(inspectPostgresAssetSidecars(config, "3.3.5", roots, mapping,
    [{ id: assetId, originalPath: "/outside/photo" }], undefined, read), /Zuordnung/);
  assert.equal(calls, 0);
  await assert.rejects(inspectPostgresAssetSidecars(config, "3.3.5", roots, mapping, assets, undefined, read),
    /Unvollständige/);
});

test("rechecks PostgreSQL references after observing sidecar names", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-postgres-sidecar-"));
  const roots = [{ id: "fixture", label: "Fixture", path: root }];
  try {
    await writeFile(join(root, "photo.jpg.xmp"), "synthetic");
    let reads = 0;
    const read = async () => {
      reads++;
      return reads === 1 ? structuredClone(refs) : [{ edited: null, original: refs[0].original, assetId }];
    };
    const result = await inspectPostgresAssetSidecars(config, "3.3.5", roots, mapping, assets, undefined, read);
    assert.equal(reads, 2);
    assert.deepEqual(result.observations[0].candidates.map((candidate) => candidate.state), ["occupied", "missing"]);
    assert.deepEqual(result.sharedCandidates, []);
    reads = 0;
    const changed = async () => {
      reads++;
      return reads === 1 ? structuredClone(refs) : [{ ...refs[0], original: null }];
    };
    await assert.rejects(inspectPostgresAssetSidecars(config, "3.3.5", roots, mapping, assets, undefined, changed),
      { statusCode: 409 });
  } finally { await rm(root, { recursive: true, force: true }); }
});
