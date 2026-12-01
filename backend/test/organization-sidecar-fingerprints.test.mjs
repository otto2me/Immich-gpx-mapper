import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { link, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fingerprintOrganizationSidecarReferences } from "../dist/organization-sidecar-fingerprints.js";

const asset = "11111111-1111-4111-8111-111111111111";
const first = "22222222-2222-4222-8222-222222222222";
const second = "33333333-3333-7333-8333-333333333333";
const roots = [{ id: "fixture", label: "Fixture", path: "/synthetic" }];
const mapping = [{ immichPrefix: "/immich", rootId: "fixture", segments: [] }];
const references = [{ assetId: asset, original: { id: first, path: "/immich/original.xmp" },
  edited: { id: second, path: "/immich/edited.xmp" } }];

test("validates complete sidecar references and byte budget before reading", async () => {
  for (const [version, refs, budget] of [
    ["4.0.0", references, 10], ["3.3.5", references, -1],
    ["3.3.5", [{ assetId: asset, original: null }], 10],
    ["3.3.5", [references[0], references[0]], 10],
    ["3.3.5", [{ ...references[0], edited: { id: second, path: "/outside/x" } }], 10]
  ]) await assert.rejects(fingerprintOrganizationSidecarReferences(version, roots, mapping, refs, budget));
  assert.deepEqual(await fingerprintOrganizationSidecarReferences("3.3.5", roots, mapping, [
    { edited: null, original: null, assetId: asset }
  ], 0), []);
  const uuid = (prefix, index) => `${prefix}-${index.toString(16).padStart(12, "0")}`;
  const tooMany = Array.from({ length: 501 }, (_, index) => ({
    assetId: uuid("aaaaaaaa-aaaa-4aaa-8aaa", index),
    original: { id: uuid("bbbbbbbb-bbbb-4bbb-8bbb", index * 2), path: `/immich/${index}-a` },
    edited: index === 500 ? null : { id: uuid("bbbbbbbb-bbbb-4bbb-8bbb", index * 2 + 1), path: `/immich/${index}-b` }
  }));
  await assert.rejects(fingerprintOrganizationSidecarReferences("3.3.5", roots, mapping, tooMany, 0),
    /Zu viele Sidecar-Dateireferenzen/);
});

test("hashes explicit original and edited references without following links and enforces a total budget", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-sidecar-fingerprint-"));
  const localRoots = [{ ...roots[0], path: root }];
  try {
    await writeFile(join(root, "original.xmp"), "abc");
    await writeFile(join(root, "edited.xmp"), "defg");
    const result = await fingerprintOrganizationSidecarReferences("3.3.5", localRoots, mapping, references, 7);
    assert.deepEqual(result, [
      { assetId: asset, sidecarId: first, isEdited: false, size: 3, sha256: createHash("sha256").update("abc").digest("hex") },
      { assetId: asset, sidecarId: second, isEdited: true, size: 4, sha256: createHash("sha256").update("defg").digest("hex") }
    ]);
    await assert.rejects(fingerprintOrganizationSidecarReferences("3.3.5", localRoots, mapping, references, 6),
      { statusCode: 422 });
    await symlink("original.xmp", join(root, "link.xmp"));
    await assert.rejects(fingerprintOrganizationSidecarReferences("3.3.5", localRoots, mapping, [{
      ...references[0], edited: { id: second, path: "/immich/link.xmp" }
    }], 6), { statusCode: 503 });
    await link(join(root, "original.xmp"), join(root, "hardlink.xmp"));
    await assert.rejects(fingerprintOrganizationSidecarReferences("3.3.5", localRoots, mapping, [{
      ...references[0], edited: { id: second, path: "/immich/hardlink.xmp" }
    }], 6), /übereinstimmende Dateisystemidentität/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
