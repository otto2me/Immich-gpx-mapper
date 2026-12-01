import assert from "node:assert/strict";
import { chmod, mkdtemp, mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspectPlannedOrganizationFileTargets } from "../dist/organization-planned-targets.js";

const file = { stepId: "step-1", assetId: "asset-1", targetDirectoryId: "target", name: "photo.jpg" };
const selection = { targetDirectoryId: "target", rootId: "root", segments: [] };
const roots = [{ id: "root", label: "Fixture", path: "/nonexistent-fixture" }];

test("validates complete plans and target selections before filesystem access", async () => {
  for (const [directories, files] of [
    [[], [file]], [[selection], []], [null, [file]], [[selection], null],
    [[selection, selection], [file]], [[{ ...selection, targetDirectoryId: "other" }], [file]],
    [[selection], [file, { ...file }]], [[{ ...selection, segments: [".."] }], [file]],
    [[selection], [{ ...file, name: "a/b" }]], [Array(33).fill(selection), [file]],
    [[selection], Array(10001).fill(file)],
    [[selection, { ...selection, targetDirectoryId: "other" }],
      [file, { ...file, stepId: "step-2", targetDirectoryId: "other" }]]
  ]) await assert.rejects(inspectPlannedOrganizationFileTargets(roots, directories, files));
  const manyNames = Array.from({ length: 1001 }, (_, index) => ({ ...file, stepId: String(index), name: String(index) }));
  await assert.rejects(inspectPlannedOrganizationFileTargets(roots, [selection], manyNames), /Zu viele/);
});

test("checks planned and occupied target names without following symlinks", { skip: process.platform !== "linux" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-planned-targets-"));
  try {
    await mkdir(join(root, "first"));
    await mkdir(join(root, "second"));
    await writeFile(join(root, "first", "photo.jpg"), "synthetic");
    await symlink("missing", join(root, "second", "broken.xmp"));
    await symlink(join(root, "second"), join(root, "link"));
    const configuredRoots = [{ id: "root", label: "Fixture", path: root }];
    const directories = [
      { targetDirectoryId: "b", rootId: "root", segments: ["second"] },
      { targetDirectoryId: "a", rootId: "root", segments: ["first"] }
    ];
    const files = [
      { stepId: "2", assetId: "other", targetDirectoryId: "a", name: "photo.jpg" },
      { stepId: "1", assetId: "asset", targetDirectoryId: "a", name: "photo.jpg" },
      { stepId: "3", assetId: "asset", targetDirectoryId: "b", name: "broken.xmp" },
      { stepId: "4", assetId: "asset", targetDirectoryId: "b", name: "free.jpg" }
    ];
    const before = [await readdir(join(root, "first")), await readdir(join(root, "second"))];
    const result = await inspectPlannedOrganizationFileTargets(configuredRoots, directories, files);
    assert.deepEqual(result, {
      plannedCollisions: [{ targetDirectoryId: "a", name: "photo.jpg", files: [
        { stepId: "1", assetId: "asset" }, { stepId: "2", assetId: "other" }
      ] }],
      occupiedTargets: [
        { targetDirectoryId: "a", name: "photo.jpg", files: [
          { stepId: "1", assetId: "asset" }, { stepId: "2", assetId: "other" }
        ] },
        { targetDirectoryId: "b", name: "broken.xmp", files: [{ stepId: "3", assetId: "asset" }] }
      ]
    });
    assert.deepEqual(await inspectPlannedOrganizationFileTargets(configuredRoots, [...directories].reverse(), [...files].reverse()), result);
    assert.deepEqual([await readdir(join(root, "first")), await readdir(join(root, "second"))], before);
    await assert.rejects(inspectPlannedOrganizationFileTargets(configuredRoots,
      [directories[1], { ...directories[0], segments: ["link"] }], files), { statusCode: 503 });
    await assert.rejects(inspectPlannedOrganizationFileTargets(configuredRoots,
      [directories[1], { ...directories[0], rootId: "unknown" }], files), { statusCode: 404 });
    await assert.rejects(inspectPlannedOrganizationFileTargets(
      [...configuredRoots, { id: "alias", label: "Alias", path: root }],
      [directories[1], { targetDirectoryId: "b", rootId: "alias", segments: ["first"] }], files
    ), /übereinstimmende Dateisystemidentität/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("refuses an unreadable target instead of reporting it as free", {
  skip: process.platform !== "linux" || process.getuid?.() === 0
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-planned-permission-"));
  const blocked = join(root, "blocked");
  try {
    await mkdir(blocked);
    await chmod(blocked, 0);
    await assert.rejects(inspectPlannedOrganizationFileTargets(
      [{ id: "root", label: "Fixture", path: root }],
      [{ ...selection, segments: ["blocked"] }], [file]
    ), { statusCode: 503 });
  } finally {
    await chmod(blocked, 0o700);
    await rm(root, { recursive: true, force: true });
  }
});
