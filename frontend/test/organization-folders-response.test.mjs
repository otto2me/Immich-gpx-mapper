import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFolderCapacity, parseFolderListing, parseFolderRoots, parseOrganizationAlbumInventory } from "../src/lib/api.ts";

test("album inventory response is tied to the requested album and has a bounded count", () => {
  assert.deepEqual(parseOrganizationAlbumInventory({ albumId: "album", assetCount: 0 }, "album"), { albumId: "album", assetCount: 0 });
  assert.deepEqual(parseOrganizationAlbumInventory({ albumId: "album", assetCount: 100000 }, "album"), { albumId: "album", assetCount: 100000 });
  for (const value of [
    null, {}, { albumId: "other", assetCount: 1 },
    ...[-1, 1.5, 100001, Number.MAX_SAFE_INTEGER + 1, "1", null].map((assetCount) => ({ albumId: "album", assetCount }))
  ]) assert.throws(() => parseOrganizationAlbumInventory(value, "album"), /Ungültige Antwort/);
});

test("folder root responses reject invalid and duplicate identifiers", () => {
  const roots = [{ id: "photos", label: "Fotos" }];
  assert.deepEqual(parseFolderRoots({ roots }), roots);
  for (const value of [
    null, {}, { roots: [roots[0], roots[0]] }, { roots: [{ id: "../etc", label: "Bad" }] },
    { roots: [{ id: "ok", label: "" }] }, { roots: Array(33).fill(roots[0]) }
  ]) assert.throws(() => parseFolderRoots(value), /Ungültige Antwort/);
});

test("capacity responses must match the request and contain an exact nonnegative byte count", () => {
  const result = { rootId: "photos", segments: ["a"], availableBytes: "9007199254740993000" };
  assert.deepEqual(parseFolderCapacity(result, "photos", ["a"]), result);
  for (const value of [
    null, {}, { ...result, rootId: "other" }, { ...result, segments: [".."] },
    ...["-1", "01", "1.5", "", "1".repeat(81), 123, null].map((availableBytes) => ({ ...result, availableBytes }))
  ]) assert.throws(() => parseFolderCapacity(value, "photos", ["a"]), /Ungültige Antwort/);
});

test("folder responses must match the request and valid entry states", () => {
  const result = {
    rootId: "photos", segments: ["a"],
    entries: [{ name: "b", available: true, reason: null }, { name: "c", available: false, reason: "mount" }]
  };
  assert.deepEqual(parseFolderListing(result, "photos", ["a"]), result);
  for (const value of [
    null, {}, { ...result, rootId: "other" }, { ...result, segments: [".."] },
    { ...result, entries: [{ name: "../x", available: true, reason: null }] },
    { ...result, entries: [{ name: "x", available: false, reason: null }] },
    { ...result, entries: [result.entries[0], result.entries[0]] }
  ]) assert.throws(() => parseFolderListing(value, "photos", ["a"]), /Ungültige Antwort/);
});
