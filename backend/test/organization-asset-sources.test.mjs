import assert from "node:assert/strict";
import { test } from "node:test";
import { mapOrganizationAssetSources } from "../dist/organization-asset-sources.js";

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const third = "33333333-3333-4333-8333-333333333333";
const roots = [{ id: "nas", label: "NAS", path: "/mapped" }];
const mappings = [{ immichPrefix: "/immich", rootId: "nas", segments: ["library"] }];

test("maps asset originals in deterministic order and reports exact shared source paths", () => {
  const assets = [
    { id: second, originalPath: "/immich/photo.jpg" },
    { id: third, originalPath: "/immich/other.jpg" },
    { id: first, originalPath: "/immich/photo.jpg" }
  ];
  const result = {
    sources: [
      { assetId: first, location: { rootId: "nas", segments: ["library"], name: "photo.jpg" } },
      { assetId: second, location: { rootId: "nas", segments: ["library"], name: "photo.jpg" } },
      { assetId: third, location: { rootId: "nas", segments: ["library"], name: "other.jpg" } }
    ],
    collisions: [{ rootId: "nas", segments: ["library"], name: "photo.jpg", assetIds: [first, second] }]
  };
  assert.deepEqual(mapOrganizationAssetSources(roots, mappings, assets), result);
  assert.deepEqual(mapOrganizationAssetSources(roots, mappings, [...assets].reverse()), result);
});

test("rejects incomplete or invalid asset input and unmapped paths", () => {
  const asset = { id: first, originalPath: "/immich/photo.jpg" };
  assert.deepEqual(mapOrganizationAssetSources(roots, mappings, []), { sources: [], collisions: [] });
  assert.throws(() => mapOrganizationAssetSources(roots, [], []));
  for (const assets of [
    [asset, asset], [null], [{ ...asset, id: "bad" }], [{ ...asset, originalPath: null }],
    [{ ...asset, originalPath: "/other/photo.jpg" }], [{ ...asset, originalPath: "/immich/../photo.jpg" }],
    Array(1001).fill(asset)
  ]) assert.throws(() => mapOrganizationAssetSources(roots, mappings, assets));
});
