import assert from "node:assert/strict";
import { test } from "node:test";
import { groupOrganizationSidecarReferences } from "../dist/organization-sidecar-references.js";

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const original = { id: "33333333-3333-7333-8333-333333333333", assetId: first,
  type: "sidecar", path: "/immich/photo.jpg.xmp", isEdited: false };
const edited = { id: "44444444-4444-4444-8444-444444444444", assetId: first,
  type: "sidecar", path: "/immich/edited.xmp", isEdited: true };

test("groups original and edited sidecar references without inferring their completeness", () => {
  const result = [
    { assetId: first, original: { id: original.id, path: original.path }, edited: { id: edited.id, path: edited.path } },
    { assetId: second, original: null, edited: null }
  ];
  assert.deepEqual(groupOrganizationSidecarReferences("3.3.5", [second, first], [edited, original]), result);
  assert.deepEqual(groupOrganizationSidecarReferences("3.3.5", [first, second], [original, edited]), result);
  assert.deepEqual(groupOrganizationSidecarReferences("3.3.5", [], []), []);
});

test("rejects unknown, duplicate, malformed and ambiguous database observations", () => {
  for (const [version, ids, rows] of [
    ["3.4.0", [first], []], ["3.3.5", [first, first], []], ["3.3.5", ["bad"], []],
    ["3.3.5", [first], [original, original]], ["3.3.5", [second], [original]],
    ["3.3.5", [first], [{ ...original, id: "bad" }]],
    ["3.3.5", [first], [{ ...original, type: "thumbnail" }]],
    ["3.3.5", [first], [{ ...original, isEdited: null }]],
    ["3.3.5", [first], [{ ...original, path: "/immich/../other" }]],
    ["3.3.5", [first], [original, { ...edited, isEdited: false }]],
    ["3.3.5", [first], Array(2001).fill(original)]
  ]) assert.throws(() => groupOrganizationSidecarReferences(version, ids, rows));
});
