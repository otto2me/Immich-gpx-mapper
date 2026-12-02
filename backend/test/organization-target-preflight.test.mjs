import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspectOrganizationTargetPreflight } from "../dist/organization-target-preflight.js";

test("combines mapped paths, collisions and library rules, rechecking snapshots without mutations", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-target-preflight-"));
  const assetId = "11111111-1111-4111-8111-111111111111";
  const ownerId = "22222222-2222-4222-8222-222222222222";
  const libraryId = "33333333-3333-4333-8333-333333333333";
  const assets = [{ id: assetId, ownerId, libraryId, isExternal: true, originalPath: "/external/old.jpg" }];
  const libraries = [{ id: libraryId, ownerId, importPaths: ["/external"],
    exclusionPatterns: [], deletedAt: null }];
  const roots = [{ id: "fixture", label: "Fixture", path: root }];
  const mappings = [{ rootId: "fixture", immichPrefix: "/external", segments: [] }];
  const directories = [{ targetDirectoryId: "target", rootId: "fixture", segments: ["album"] }];
  const files = [{ stepId: "original", assetId, targetDirectoryId: "target", name: "photo.jpg" },
    { stepId: "sidecar", assetId, targetDirectoryId: "target", name: "photo.jpg.xmp" }];
  const postgres = { connection: { kind: "socket", directory: "/synthetic/socket" },
    port: 5432, database: "fixture", user: "fixture", passwordFile: "/synthetic/pgpass" };
  const inspect = (reader, candidates = files, signal) => inspectOrganizationTargetPreflight(
    postgres, "3.3.5", roots, mappings, assets, directories, candidates, signal, reader
  );
  try {
    await mkdir(join(root, "album"));
    let reads = 0;
    const result = await inspect(async () => { reads++; return structuredClone(libraries); });
    assert.equal(reads, 2);
    assert.equal(result.checksPassed, true);
    assert.deepEqual(result.targets.paths, [
      { stepId: "original", immichPath: "/external/album/photo.jpg" },
      { stepId: "sidecar", immichPath: "/external/album/photo.jpg.xmp" }
    ]);
    assert.deepEqual(await readdir(join(root, "album")), []);
    assert.equal((await inspect(async () => [{ ...libraries[0], exclusionPatterns: ["**/*.xmp"] }])).checksPassed, false);
    await writeFile(join(root, "album", "photo.jpg"), "occupied");
    const occupied = await inspect(async () => libraries);
    assert.equal(occupied.checksPassed, false);
    assert.equal(occupied.targets.occupiedTargets.length, 1);
    const collision = await inspect(async () => libraries, [...files, { ...files[1], stepId: "duplicate" }]);
    assert.equal(collision.checksPassed, false);
    assert.equal(collision.targets.plannedCollisions.length, 1);
    reads = 0;
    await assert.rejects(inspect(async () => {
      reads++;
      return [{ ...libraries[0], importPaths: reads === 1 ? ["/external"] : ["/changed"] }];
    }), { statusCode: 409 });
    const controller = new AbortController();
    controller.abort(new Error("synthetic cancellation"));
    await assert.rejects(inspect(async () => { throw new Error("must not query"); }, files, controller.signal),
      /synthetic cancellation/);
    assert.deepEqual(await readdir(join(root, "album")), ["photo.jpg"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
