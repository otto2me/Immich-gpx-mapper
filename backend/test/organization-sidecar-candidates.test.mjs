import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspectOrganizationSidecarCandidates, organizationSidecarCandidates } from "../dist/organization-sidecar-candidates.js";

test("uses stored reference before Immich 3.3.5 preferred and fallback names", () => {
  assert.deepEqual(organizationSidecarCandidates("3.3.5", "/photos/Photo.JPG", "/elsewhere/stored.xmp"), [
    { path: "/elsewhere/stored.xmp", kinds: ["reference"] },
    { path: "/photos/Photo.JPG.xmp", kinds: ["preferred"] },
    { path: "/photos/Photo.xmp", kinds: ["fallback"] }
  ]);
  assert.deepEqual(organizationSidecarCandidates("3.3.5", "/photos/photo", "/photos/photo.xmp"), [
    { path: "/photos/photo.xmp", kinds: ["reference", "preferred", "fallback"] }
  ]);
  assert.deepEqual(organizationSidecarCandidates("3.3.5", "/photos/.hidden", null), [
    { path: "/photos/.hidden.xmp", kinds: ["preferred", "fallback"] }
  ]);
});

test("rejects unsupported version and noncanonical or missing paths", () => {
  for (const [version, original, reference] of [
    ["3.4.0", "/photos/a.jpg", null], ["3.3.5", "photos/a.jpg", null],
    ["3.3.5", "/photos/../a.jpg", null], ["3.3.5", "/photos/a.jpg/", null],
    ["3.3.5", "/photos/a.jpg", undefined], ["3.3.5", "/photos/a.jpg", ""],
    ["3.3.5", "/photos/a.jpg", "/photos/\0sidecar"]
  ]) assert.throws(() => organizationSidecarCandidates(version, original, reference));
});

test("observes all mapped candidates without following symlinks or choosing a sidecar", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-sidecar-"));
  const roots = [{ id: "fixture", label: "Fixture", path: root }];
  const mappings = [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }];
  try {
    await mkdir(join(root, "photos"));
    await mkdir(join(root, "references"));
    await writeFile(join(root, "photos", "Photo.JPG.xmp"), "synthetic");
    await symlink("missing", join(root, "references", "stored.xmp"));
    assert.deepEqual(await inspectOrganizationSidecarCandidates("3.3.5", roots, mappings,
      "/immich/photos/Photo.JPG", "/immich/references/stored.xmp"), [
      { path: "/immich/references/stored.xmp", kinds: ["reference"], state: "occupied" },
      { path: "/immich/photos/Photo.JPG.xmp", kinds: ["preferred"], state: "occupied" },
      { path: "/immich/photos/Photo.xmp", kinds: ["fallback"], state: "missing" }
    ]);
    await assert.rejects(inspectOrganizationSidecarCandidates("3.3.5", roots, mappings,
      "/immich/photos/Photo.JPG", "/outside/stored.xmp"), /Zuordnung/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
