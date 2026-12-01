import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspectOrganizationAssetSidecars } from "../dist/organization-sidecar-analysis.js";

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const row = { id: "33333333-3333-4333-8333-333333333333", assetId: first,
  type: "sidecar", path: "/immich/reference.xmp", isEdited: false };
const edited = { id: "44444444-4444-4444-8444-444444444444", assetId: first,
  type: "sidecar", path: "/immich/edited.xmp", isEdited: true };
const assets = [{ id: second, originalPath: "/immich/photo.png" }, { id: first, originalPath: "/immich/photo.jpg" }];
const mapping = [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }];

test("validates all sidecar asset and reference input before filesystem access", async () => {
  const roots = [{ id: "fixture", label: "Fixture", path: "/not-opened" }];
  for (const [chosen, rows] of [
    [[assets[0], assets[0]], []], [[{ ...assets[0], id: "bad" }], []], [assets, [row, row]],
    [[assets[1]], [{ ...row, assetId: second }]]
  ]) await assert.rejects(inspectOrganizationAssetSidecars("3.3.5", roots, mapping, chosen, rows));
  await assert.rejects(inspectOrganizationAssetSidecars("3.3.5", roots, mapping,
    [assets[1], { ...assets[0], originalPath: "/outside/photo.png" }], []), /Zuordnung/);
});

test("observes stored and named candidates and reports a shared occupied fallback", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-sidecar-analysis-"));
  const roots = [{ id: "fixture", label: "Fixture", path: root }];
  try {
    await writeFile(join(root, "reference.xmp"), "synthetic");
    await writeFile(join(root, "photo.jpg.xmp"), "synthetic");
    await symlink("missing", join(root, "photo.xmp"));
    const result = await inspectOrganizationAssetSidecars("3.3.5", roots, mapping, assets, [edited, row]);
    assert.deepEqual(result.observations.map((item) => item.assetId), [first, second]);
    assert.deepEqual(result.observations[0].references.edited, { id: edited.id, path: edited.path });
    assert.deepEqual(result.observations[0].candidates.map((candidate) => candidate.state),
      ["occupied", "occupied", "occupied"]);
    assert.deepEqual(result.observations[1].candidates.map((candidate) => candidate.state), ["missing", "occupied"]);
    assert.deepEqual(result.sharedCandidates,
      [{ path: "/immich/photo.xmp", state: "occupied", assetIds: [first, second] }]);
    await unlink(join(root, "photo.xmp"));
    const absent = await inspectOrganizationAssetSidecars("3.3.5", roots, mapping, assets, [edited, row]);
    assert.deepEqual(absent.sharedCandidates,
      [{ path: "/immich/photo.xmp", state: "missing", assetIds: [first, second] }]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
