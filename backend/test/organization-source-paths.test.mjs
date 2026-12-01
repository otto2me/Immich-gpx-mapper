import assert from "node:assert/strict";
import { test } from "node:test";
import {
  findOrganizationSourcePathCollisions, resolveOrganizationSourcePaths, resolveOrganizationTargetPaths
} from "../dist/organization-source-paths.js";

const roots = [
  { id: "nas", label: "NAS", path: "/mapped" },
  { id: "other", label: "Other", path: "/other" }
];
const mappings = [
  { immichPrefix: "/immich/photos", rootId: "nas", segments: ["library"] },
  { immichPrefix: "/immich/photos2", rootId: "nas", segments: ["second"] }
];

test("reverses approved locations into exact Immich target paths without host-path leakage", () => {
  const paths = ["/immich/photos/photo.jpg", "/immich/photos/sub dir/ü.jpg", "/immich/photos2/other.jpg"];
  const locations = resolveOrganizationSourcePaths(roots, mappings, paths);
  assert.deepEqual(resolveOrganizationTargetPaths(roots, mappings, locations), paths);
  assert.deepEqual(resolveOrganizationTargetPaths(roots, [...mappings].reverse(), locations), paths);
  assert.deepEqual(resolveOrganizationTargetPaths(roots, mappings, []), []);
  const location = locations[0];
  for (const invalid of [
    null, { ...location, rootId: "unknown" }, { ...location, rootId: "other" },
    { ...location, segments: [] }, { ...location, segments: ["library-sibling"] },
    { ...location, segments: ["library", ".."] }, { ...location, segments: ["library/child"] },
    { ...location, name: "../photo.jpg" }, { ...location, name: "" }, { ...location, name: "." },
    { ...location, name: "x\0" }, { ...location, segments: Array(65).fill("a") }
  ]) assert.throws(() => resolveOrganizationTargetPaths(roots, mappings, [invalid]));
  assert.throws(() => resolveOrganizationTargetPaths(roots, [], []));
  assert.throws(() => resolveOrganizationTargetPaths(roots, [mappings[0], mappings[0]], [location]));
  assert.throws(() => resolveOrganizationTargetPaths(roots, mappings, Array(1001).fill(location)));
  assert.equal(resolveOrganizationTargetPaths(roots, mappings,
    [{ ...location, segments: ["library", ...Array(63).fill("a")] }]).length, 1);
});

test("maps exact canonical prefix boundaries and preserves file names", () => {
  assert.deepEqual(resolveOrganizationSourcePaths(roots, mappings, [
    "/immich/photos/one.jpg", "/immich/photos/sub dir/two.jpg", "/immich/photos2/ü.jpg"
  ]), [
    { rootId: "nas", segments: ["library"], name: "one.jpg" },
    { rootId: "nas", segments: ["library", "sub dir"], name: "two.jpg" },
    { rootId: "nas", segments: ["second"], name: "ü.jpg" }
  ]);
  assert.throws(() => resolveOrganizationSourcePaths(roots, mappings, ["/immich/photos3/a"]), /Zuordnung/);
  assert.throws(() => resolveOrganizationSourcePaths(roots, mappings, ["/immich/photos"]), /Zuordnung/);
});

test("rejects malformed, unknown, duplicate and overlapping mappings", () => {
  const valid = mappings[0];
  for (const invalid of [
    { ...valid, immichPrefix: "/" }, { ...valid, immichPrefix: "relative" },
    { ...valid, immichPrefix: "/immich/photos/" }, { ...valid, immichPrefix: "/immich/../photos" },
    { ...valid, immichPrefix: "/immich//photos" }, { ...valid, immichPrefix: "/immich/\0" },
    { ...valid, rootId: "missing" }, { ...valid, segments: [".."] },
    { ...valid, segments: ["a/b"] }, { ...valid, segments: ["a\0b"] },
    { ...valid, segments: Array(65).fill("a") }
  ]) assert.throws(() => resolveOrganizationSourcePaths(roots, [invalid], ["/immich/photos/a"]));
  for (const pair of [
    [valid, valid],
    [valid, { ...mappings[1], immichPrefix: "/immich/photos/nested" }],
    [valid, { ...mappings[1], segments: ["library"] }],
    [valid, { ...mappings[1], segments: ["library", "nested"] }],
    [{ ...valid, segments: ["library", "nested"] }, { ...mappings[1], segments: ["library"] }]
  ]) assert.throws(() => resolveOrganizationSourcePaths(roots, pair, ["/immich/photos/a"]), /überlappende/);
  assert.throws(() => resolveOrganizationSourcePaths([...roots, roots[0]], [valid], ["/immich/photos/a"]));
});

test("rejects noncanonical paths and bounded input violations", () => {
  for (const path of ["", "/", "relative", "/immich/photos/", "/immich/photos/../a",
    "/immich/photos/./a", "/immich/photos//a", "/immich/photos/\0a"]) {
    assert.throws(() => resolveOrganizationSourcePaths(roots, mappings, [path]), /Quelldateipfad/);
  }
  assert.throws(() => resolveOrganizationSourcePaths(roots, [], ["/immich/photos/a"]));
  assert.deepEqual(resolveOrganizationSourcePaths(roots, mappings, []), []);
  assert.throws(() => resolveOrganizationSourcePaths(roots, mappings, Array(1001).fill("/immich/photos/a")));
  const deep = `/immich/photos/${Array(64).fill("dir").join("/")}/file`;
  assert.throws(() => resolveOrganizationSourcePaths(roots, mappings, [deep]), /Grenzen/);
  const boundary = `/immich/photos/${Array(63).fill("dir").join("/")}/file`;
  assert.equal(resolveOrganizationSourcePaths(roots, mappings, [boundary])[0].segments.length, 64);
});

test("detects exact mapped source collisions without treating other spellings as distinct files", () => {
  const locations = resolveOrganizationSourcePaths(roots, mappings, [
    "/immich/photos/a", "/immich/photos/a", "/immich/photos/b", "/immich/photos2/a"
  ]);
  const sources = locations.map((location, index) => ({ assetId: `asset-${4 - index}`, location }));
  const result = [{ rootId: "nas", segments: ["library"], name: "a", assetIds: ["asset-3", "asset-4"] }];
  assert.deepEqual(findOrganizationSourcePathCollisions(sources), result);
  assert.deepEqual(findOrganizationSourcePathCollisions([...sources].reverse()), result);
  assert.deepEqual(findOrganizationSourcePathCollisions([]), []);
  assert.throws(() => findOrganizationSourcePathCollisions([sources[0], sources[0]]), /Doppeltes/);
  assert.throws(() => findOrganizationSourcePathCollisions([{ assetId: "a", location: {
    rootId: "nas", segments: [".."], name: "a"
  } }]), /Quelldateizuordnung/);
  const many = Array.from({ length: 2000 }, (_, index) => ({ assetId: `file-${index}`, location: locations[0] }));
  assert.equal(findOrganizationSourcePathCollisions(many)[0].assetIds.length, 2000);
  assert.throws(() => findOrganizationSourcePathCollisions([...many, { assetId: "extra", location: locations[0] }]));
});
