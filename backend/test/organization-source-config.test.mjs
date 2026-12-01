import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOrganizationRoots } from "../dist/organization-folders.js";
import { parseOrganizationSourceMappings } from "../dist/organization-source-config.js";

const roots = parseOrganizationRoots(JSON.stringify([
  { id: "fixture", label: "Synthetic fixture", path: "/synthetic-fixture" }
]));

test("parses a bounded Immich source-prefix mapping to an approved root", () => {
  assert.deepEqual(parseOrganizationSourceMappings(JSON.stringify([
    { immichPrefix: "/synthetic", rootId: "fixture", segments: [] }
  ]), roots), [
    { immichPrefix: "/synthetic", rootId: "fixture", segments: [] }
  ]);
});

test("rejects malformed, empty, unapproved and ambiguous source mappings", () => {
  for (const value of [
    "{", "[]",
    JSON.stringify([{ immichPrefix: "/synthetic", rootId: "other", segments: [] }]),
    JSON.stringify([{ immichPrefix: "relative", rootId: "fixture", segments: [] }]),
    JSON.stringify([{ immichPrefix: "/synthetic", rootId: "fixture", segments: [".."] }]),
    JSON.stringify([
      { immichPrefix: "/synthetic", rootId: "fixture", segments: [] },
      { immichPrefix: "/synthetic/nested", rootId: "fixture", segments: ["nested"] }
    ]),
    JSON.stringify([{ immichPrefix: "/synthetic", rootId: "fixture", segments: [1] }])
  ]) assert.throws(() => parseOrganizationSourceMappings(value, roots));
});

test("leaves source mappings disabled when not configured", () => {
  assert.deepEqual(parseOrganizationSourceMappings(undefined, roots), []);
  assert.deepEqual(parseOrganizationSourceMappings("", roots), []);
});
