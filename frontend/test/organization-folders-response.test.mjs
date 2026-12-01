import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFolderCapacity, parseFolderListing, parseFolderRoots, parseOrganizationAlbumInventory, parseOrganizationAlbumOverlaps, parseOrganizationAvailableAlbums, parseOrganizationAlbumAssetDetails } from "../src/lib/api.ts";

test("asset detail counts are bounded and tied to the requested album", () => {
  const response = { albumId: "album", assetCount: 3, trashedCount: 1, offlineCount: 0, livePhotoCount: 2, withoutLibraryCount: 3 };
  assert.deepEqual(parseOrganizationAlbumAssetDetails(response, "album"), response);
  for (const invalid of [null, {}, { ...response, albumId: "other" },
    ...[-1, 1.5, 1001, "1"].map((assetCount) => ({ ...response, assetCount })),
    ...[-1, 1.5, 4, null].map((offlineCount) => ({ ...response, offlineCount })),
    { ...response, livePhotoCount: undefined }
  ]) assert.throws(() => parseOrganizationAlbumAssetDetails(invalid, "album"), /Ungültige Antwort/);
});

test("album choices reject malformed and duplicate albums", () => {
  const album = { id: "11111111-1111-4111-8111-111111111111", albumName: "Fixture" };
  assert.deepEqual(parseOrganizationAvailableAlbums({ albums: [album] }), [album]);
  for (const value of [null, {}, { albums: [album, album] }, { albums: [{ ...album, id: "bad" }] },
    { albums: [{ ...album, albumName: "x".repeat(1025) }] }, { albums: Array(10001).fill(album) }]) {
    assert.throws(() => parseOrganizationAvailableAlbums(value), /Ungültige Albumliste/);
  }
});

test("overlap responses are tied to the selected albums and have bounded unique groups", () => {
  const requested = ["b", "a", "c"];
  const response = { albumIds: ["a", "b", "c"], groups: [{ albumIds: ["a", "b"], assetCount: 2 }] };
  assert.deepEqual(parseOrganizationAlbumOverlaps(response, requested), response);
  for (const invalid of [
    null, {}, { ...response, albumIds: ["a", "b"] },
    { ...response, groups: [response.groups[0], response.groups[0]] },
    { ...response, groups: [{ albumIds: ["b", "a"], assetCount: 1 }] },
    { ...response, groups: [{ albumIds: ["a", "x"], assetCount: 1 }] },
    { ...response, groups: [{ albumIds: ["a", "a"], assetCount: 1 }] },
    { ...response, groups: [{ albumIds: ["a"], assetCount: 1 }] },
    ...[0, -1, 1.5, 100001, "1"].map((assetCount) => ({ ...response, groups: [{ albumIds: ["a", "b"], assetCount }] }))
  ]) assert.throws(() => parseOrganizationAlbumOverlaps(invalid, requested), /Ungültige Antwort/);
});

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
