import assert from "node:assert/strict";
import { test } from "node:test";
import { assessDatabaseEvidence, assessDatabaseStepEvidence } from "../dist/organization-database-evidence.js";

const original = { entity: "asset", id: "asset-1", column: "originalPath" };
const library = { entity: "asset", id: "asset-1", column: "libraryId" };
const sidecar = { entity: "asset_file", id: "file-1", column: "path" };
const changes = [
  { field: original, before: "/old/photo", after: "/new/photo" },
  { field: library, before: null, after: "library-1" },
  { field: sidecar, before: "/old/photo.xmp", after: "/new/photo.xmp" }
];
const value = (field, value) => ({ field, result: { kind: "value", value } });
const observe = (values) => changes.map((change, index) => value(change.field, values[index]));

test("classifies complete database observations including nullable library IDs", () => {
  for (const [values, state] of [
    [["/old/photo", null, "/old/photo.xmp"], "before"],
    [["/new/photo", "library-1", "/new/photo.xmp"], "after"],
    [["/old/photo", "library-1", "/old/photo.xmp"], "mixed"],
    [["/unknown", "library-1", "/new/photo.xmp"], "divergent"]
  ]) {
    assert.equal(assessDatabaseEvidence(changes, observe(values)).state, state);
  }
  const unchanged = [{ field: library, before: null, after: null }];
  assert.equal(assessDatabaseEvidence(unchanged, [value(library, null)]).state, "unchanged");
  assert.equal(assessDatabaseEvidence(unchanged, [value(library, "changed")]).state, "divergent");
});

test("classifies every combination of before, after and divergent field values", () => {
  const choices = [
    ["/old/photo", "/new/photo", "/other/photo"],
    [null, "library-1", "library-other"],
    ["/old/photo.xmp", "/new/photo.xmp", "/other/photo.xmp"]
  ];
  for (let first = 0; first < 3; first++) {
    for (let second = 0; second < 3; second++) {
      for (let third = 0; third < 3; third++) {
        const indexes = [first, second, third];
        const actual = assessDatabaseEvidence(changes, observe(indexes.map((index, i) => choices[i][index])));
        const expected = indexes.includes(2) ? "divergent" :
          indexes.includes(0) && indexes.includes(1) ? "mixed" : indexes[0] === 0 ? "before" : "after";
        assert.equal(actual.state, expected);
        assert.deepEqual(actual.fields.map((field) => field.state),
          indexes.map((index) => ["before", "after", "divergent"][index]));
      }
    }
  }
});

test("unreadable and missing fields remain unavailable even with inconsistent observations", () => {
  const result = assessDatabaseEvidence(changes, [
    value(original, "/unexpected"),
    { field: library, result: { kind: "missing" } },
    { field: sidecar, result: { kind: "unreadable" } }
  ]);
  assert.equal(result.state, "unavailable");
  assert.deepEqual(result.fields.map((field) => field.state), ["divergent", "missing", "unreadable"]);
});

test("rejects incomplete, repeated, malformed and unplanned fields", () => {
  const before = observe(["/old/photo", null, "/old/photo.xmp"]);
  assert.throws(() => assessDatabaseEvidence([], []), /Ungültig/);
  assert.throws(() => assessDatabaseEvidence(changes, before.slice(1)), /Unvollständig/);
  assert.throws(() => assessDatabaseEvidence(changes, [...before, before[0]]), /Doppelte/);
  assert.throws(() => assessDatabaseEvidence([...changes, changes[0]], before), /Doppelte/);
  assert.throws(() => assessDatabaseEvidence(changes, [...before, value({ ...original, id: "other" }, "/x")]), /unbekannte/);
  assert.throws(() => assessDatabaseEvidence([{ ...changes[0], before: null }], [value(original, "/new/photo")]), /ungültige/);
  assert.throws(() => assessDatabaseEvidence(changes, [value(original, null), ...before.slice(1)]), /Ungültiges Ergebnis/);
  assert.throws(() => assessDatabaseEvidence(changes, [{ field: original, result: { kind: "unknown" } }, ...before.slice(1)]), /Ungültiges Ergebnis/);
  assert.throws(() => assessDatabaseEvidence([{ field: { ...original, column: "checksum" }, before: "a", after: "b" }], []), /Datenbankfeld/);
});

test("unchanged fields do not hide mixed, before or after values", () => {
  const extra = { field: { entity: "asset", id: "asset-2", column: "libraryId" }, before: "same", after: "same" };
  for (const [values, state] of [
    [["/old/photo", null, "/old/photo.xmp"], "before"],
    [["/new/photo", "library-1", "/new/photo.xmp"], "after"],
    [["/new/photo", null, "/old/photo.xmp"], "mixed"]
  ]) {
    assert.equal(assessDatabaseEvidence([...changes, extra], [...observe(values), value(extra.field, "same")]).state, state);
  }
});

test("compares exclusive database evidence to the recorded single-step state without resolving it", () => {
  const before = observe(["/old/photo", null, "/old/photo.xmp"]);
  const after = observe(["/new/photo", "library-1", "/new/photo.xmp"]);
  for (const [state, observations, consistency] of [
    ["intent", before, "undetermined"], ["intent", after, "undetermined"],
    ["confirmed", before, "contradictory"], ["confirmed", after, "consistent"],
    ["not_applied", before, "consistent"], ["not_applied", after, "contradictory"]
  ]) {
    const step = { state, changes };
    assert.equal(assessDatabaseStepEvidence(step, observations).singleStepConsistency, consistency);
    assert.equal(step.state, state);
  }
  for (const state of ["intent", "confirmed", "not_applied"]) {
    for (const observations of [
      observe(["/old/photo", "library-1", "/old/photo.xmp"]),
      observe(["/different", null, "/old/photo.xmp"]),
      [{ field: original, result: { kind: "unreadable" } }, ...before.slice(1)]
    ]) assert.equal(assessDatabaseStepEvidence({ state, changes }, observations).singleStepConsistency, "undetermined");
    const unchanged = [{ field: library, before: null, after: null }];
    assert.equal(assessDatabaseStepEvidence({ state, changes: unchanged }, [value(library, null)]).singleStepConsistency, "undetermined");
  }
  assert.throws(() => assessDatabaseStepEvidence({ state: "unknown", changes }, before), /Journal-Datenbankschritt/);
  assert.throws(() => assessDatabaseStepEvidence(null, before), /Journal-Datenbankschritt/);
  assert.throws(() => assessDatabaseStepEvidence({ state: "intent", changes }, before.slice(1)), /Unvollständig/);
});
