import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { link, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fingerprintOrganizationAssetSources } from "../dist/organization-source-fingerprints.js";

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const roots = [{ id: "fixture", label: "Fixture", path: "/synthetic" }];
const source = { assetId: first, location: { rootId: "fixture", segments: [], name: "photo" } };

test("validates source identities, path collisions and budget before accessing files", async () => {
  for (const [chosen, limit] of [
    [[source], -1], [[source], 1.5], [[source], Number.MAX_SAFE_INTEGER + 1],
    [[{ ...source, assetId: "bad" }], 1], [[source, source], 1],
    [[source, { ...source, assetId: second }], 1],
    [[{ ...source, location: { ...source.location, rootId: "missing" } }], 1]
  ]) await assert.rejects(fingerprintOrganizationAssetSources(roots, chosen, limit));
  assert.deepEqual(await fingerprintOrganizationAssetSources(roots, [], 0), []);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(fingerprintOrganizationAssetSources(roots, [], 0, abort.signal));
});

test("fingerprints sorted sources with a total read budget and no partial result", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-source-batch-"));
  const localRoots = [{ ...roots[0], path: root }];
  const chosen = [
    { assetId: second, location: { rootId: "fixture", segments: [], name: "b" } },
    { assetId: first, location: { rootId: "fixture", segments: [], name: "a" } }
  ];
  try {
    await writeFile(join(root, "a"), "abc");
    await writeFile(join(root, "b"), "defg");
    assert.deepEqual(await fingerprintOrganizationAssetSources(localRoots, chosen, 7), [
      { assetId: first, size: 3, sha256: createHash("sha256").update("abc").digest("hex") },
      { assetId: second, size: 4, sha256: createHash("sha256").update("defg").digest("hex") }
    ]);
    const pending = fingerprintOrganizationAssetSources(localRoots, chosen, 7);
    chosen[1].location.name = "missing";
    localRoots[0].id = "changed";
    assert.equal((await pending).length, 2);
    chosen[1].location.name = "a";
    localRoots[0].id = "fixture";
    await assert.rejects(fingerprintOrganizationAssetSources(localRoots, chosen, 6), { statusCode: 422 });
    await assert.rejects(fingerprintOrganizationAssetSources(localRoots, chosen, 2), { statusCode: 422 });
    await symlink("b", join(root, "link"));
    await assert.rejects(fingerprintOrganizationAssetSources(localRoots, [
      chosen[1], { ...chosen[0], location: { ...chosen[0].location, name: "link" } }
    ], 7), { statusCode: 503 });
    await link(join(root, "a"), join(root, "hardlink"));
    await assert.rejects(fingerprintOrganizationAssetSources(localRoots, [
      chosen[1], { ...chosen[0], location: { ...chosen[0].location, name: "hardlink" } }
    ], 6), /übereinstimmende Dateisystemidentität/);
    await writeFile(join(root, "empty"), "");
    assert.deepEqual((await fingerprintOrganizationAssetSources(localRoots, [
      { assetId: first, location: { rootId: "fixture", segments: [], name: "empty" } }
    ], 0))[0].size, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});
