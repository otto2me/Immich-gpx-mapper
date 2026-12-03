import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdtemp, open, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assessCopyRecovery } from "../dist/organization-recovery-evidence.js";
import { OrganizationOperations } from "../dist/organization-operations.js";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const missing = { kind: "missing" };
function fixture(count = 3, direction = "forward") {
  const files = Array.from({ length: count }, (_, index) => ({
    id: `file-${index}`, operationId: "op", assetId: "asset", albumIds: ["album-a", "album-b"],
    fileKind: index ? "sidecar" : "original", direction,
    sourcePath: `/${direction === "forward" ? "old" : "new"}/photo-${index}`,
    targetPath: `/${direction === "forward" ? "new" : "old"}/photo-${index}`,
    sourceLibraryId: "library", targetLibraryId: "library", size: index + 1, sha256: hash(`file-${index}`),
    state: "intent", createdAt: "time", resolvedAt: null, failureCode: null, failedAt: null
  }));
  const database = {
    id: "database", operationId: "op", direction, state: "intent",
    createdAt: "time", resolvedAt: null, failureCode: null, failedAt: null,
    changes: files.map((file, index) => ({
      field: index ? { entity: "asset_file", id: `sidecar-${index}`, column: "path" } :
        { entity: "asset", id: "asset", column: "originalPath" },
      before: file.sourcePath, after: file.targetPath
    })).concat([{ field: { entity: "asset", id: "asset", column: "libraryId" }, before: "library", after: "library" }])
  };
  return { files, database };
}
const matching = (file) => ({ kind: "file", size: file.size, sha256: file.sha256 });
function observations(group, sources, targets, dbState = "before") {
  return [
    ...group.files.map((file, index) => ({
      kind: "file", stepId: file.id,
      source: sources[index] === true ? matching(file) : sources[index] === false ? missing : sources[index],
      target: targets[index] === true ? matching(file) : targets[index] === false ? missing : targets[index]
    })),
    { kind: "database", stepId: group.database.id, observations: group.database.changes.map((change) => ({
      field: change.field, result: dbState === "unreadable" || dbState === "missing" ? { kind: dbState } :
        { kind: "value", value: dbState === "divergent" ? "unrelated" :
          dbState === "after" ? change.after : change.before }
    })) }
  ];
}
const assess = (group, sources, targets, dbState) =>
  assessCopyRecovery(group.files, group.database, observations(group, sources, targets, dbState));

test("classifies copy, unknown commit and cleanup boundaries without authorizing any write", () => {
  for (const direction of ["forward", "rollback"]) {
    const group = fixture(3, direction);
    const before = structuredClone(group);
    assert.equal(assess(group, [true, true, true], [false, false, false]).state, "copy_not_started");
    assert.equal(assess(group, [true, true, true], [true, false, false]).state, "copy_incomplete");
    assert.equal(assess(group, [true, true, true], [true, true, true]).state, "awaiting_database_commit");
    for (const sources of [[true, true, true], [false, true, false], [false, false, false]]) {
      const unknownCommit = assess(group, sources, [true, true, true], "after");
      assert.equal(unknownCommit.state, "database_outcome_unconfirmed");
      assert.equal(unknownCommit.automaticRecoveryAllowed, false);
    }
    assert.deepEqual(group, before);
    group.database.state = "confirmed";
    assert.equal(assess(group, [true, true, true], [true, true, true], "after").state, "source_cleanup_pending");
    group.files[0].state = "confirmed";
    assert.equal(assess(group, [false, true, true], [true, true, true], "after").state, "source_cleanup_pending");
    assert.equal(assess(group, [false, false, false], [true, true, true], "after").state, "file_outcomes_unconfirmed");
    for (const file of group.files) file.state = "confirmed";
    const complete = assess(group, [false, false, false], [true, true, true], "after");
    assert.equal(complete.state, "files_at_target");
    assert.equal(complete.automaticRecoveryAllowed, false);
    assert.deepEqual(complete.blockers, []);
  }
});

test("requires source retention before commit and matching targets afterwards for every original and sidecar", () => {
  const group = fixture();
  for (let index = 0; index < 3; index++) {
    const sources = [true, true, true];
    sources[index] = false;
    const result = assess(group, sources, [true, true, true]);
    assert.equal(result.state, "manual_resolution");
    assert.ok(result.blockers.some(blocker => blocker.stepId === group.files[index].id && blocker.reason === "source_missing_before_commit"));
    group.database.state = "confirmed";
    const targets = [true, true, true];
    targets[index] = false;
    assert.equal(assess(group, [true, true, true], targets, "after").state, "manual_resolution");
    group.database.state = "intent";
  }
});

test("exhaustive single-file evidence matrix never treats damaged, unreadable or partial copies as safe", () => {
  const group = fixture(1);
  const file = group.files[0];
  const variants = [missing, matching(file), { ...matching(file), size: 2 },
    { ...matching(file), sha256: hash("different") }, { kind: "not_regular" }, { kind: "unreadable" }];
  for (const dbState of ["before", "after", "missing", "unreadable", "divergent"]) {
    for (const source of variants) for (const target of variants) {
      const result = assess(group, [source], [target], dbState);
      const expected = dbState === "before" && source === variants[1] && target === missing ? "copy_not_started" :
        dbState === "before" && source === variants[1] && target === variants[1] ? "awaiting_database_commit" :
        dbState === "after" && (source === missing || source === variants[1]) && target === variants[1] ?
          "database_outcome_unconfirmed" : "manual_resolution";
      assert.equal(result.state, expected, JSON.stringify({ dbState, source, target }));
      assert.equal(result.automaticRecoveryAllowed, false);
    }
  }
});

test("journal outcomes cannot conceal contradictory evidence or allow reuse of not-applied steps", () => {
  const group = fixture(1);
  for (const [fileState, databaseState, sources, targets, dbState, expected] of [
    ["confirmed", "intent", [true], [true], "before", "manual_resolution"],
    ["confirmed", "confirmed", [true], [true], "after", "manual_resolution"],
    ["intent", "confirmed", [true], [true], "before", "manual_resolution"],
    ["intent", "not_applied", [true], [true], "before", "manual_resolution"],
    ["not_applied", "intent", [true], [false], "before", "manual_resolution"],
    ["not_applied", "confirmed", [false], [true], "after", "manual_resolution"],
    ["not_applied", "not_applied", [true], [false], "before", "not_applied"],
    ["not_applied", "not_applied", [true], [true], "before", "manual_resolution"]
  ]) {
    group.files[0].state = fileState;
    group.database.state = databaseState;
    assert.equal(assess(group, sources, targets, dbState).state, expected);
  }
  const pair = fixture(2);
  pair.files[0].state = "not_applied";
  assert.equal(assess(pair, [true, true], [false, false]).state, "manual_resolution");
});

test("rejects mixed database rows and validates the whole transaction including unchanged library evidence", () => {
  const group = fixture();
  const observed = observations(group, [true, true, true], [true, true, true]);
  observed.at(-1).observations[0].result.value = group.database.changes[0].after;
  assert.equal(assessCopyRecovery(group.files, group.database, observed).state, "manual_resolution");
  const unavailable = observations(group, [true, true, true], [true, true, true]);
  unavailable.at(-1).observations.at(-1).result = { kind: "unreadable" };
  assert.equal(assessCopyRecovery(group.files, group.database, unavailable).state, "manual_resolution");
  const ordered = observations(group, [true, true, true], [true, true, true]);
  ordered.reverse();
  ordered.find(item => item.kind === "database").observations.reverse();
  assert.equal(assessCopyRecovery(group.files, group.database, ordered).state, "awaiting_database_commit");
});

test("classifies cross-library recovery only with matching path and library changes in both directions", () => {
  for (const direction of ["forward", "rollback"]) {
    const group = fixture(2, direction);
    const source = direction === "forward" ? "library-a" : "library-b";
    const target = direction === "forward" ? "library-b" : "library-a";
    for (const file of group.files) {
      file.sourceLibraryId = source;
      file.targetLibraryId = target;
    }
    group.database.changes.at(-1).before = source;
    group.database.changes.at(-1).after = target;
    assert.equal(assess(group, [true, true], [true, true], "before").state, "awaiting_database_commit");
    group.database.state = "confirmed";
    assert.equal(assess(group, [true, true], [true, true], "after").state, "source_cleanup_pending");
    const mixed = observations(group, [true, true], [true, true], "after");
    mixed.at(-1).observations.at(-1).result.value = source;
    assert.equal(assessCopyRecovery(group.files, group.database, mixed).state, "manual_resolution");
    const absent = structuredClone(group);
    absent.database.changes.pop();
    assert.throws(() => assessCopyRecovery(absent.files, absent.database,
      observations(absent, [true, true], [true, true])), /Bibliothekswechsel/);
    for (const value of [source, "other"]) {
      const wrong = structuredClone(group);
      wrong.database.changes.at(-1).after = value;
      assert.throws(() => assessCopyRecovery(wrong.files, wrong.database,
        observations(wrong, [true, true], [true, true])));
    }
  }
});

test("rejects unbound asset, library, sidecar, operation, direction and overlapping paths", () => {
  const mutations = [
    group => { group.files = []; },
    group => { group.files.push(structuredClone(group.files[0])); },
    group => { group.files[0].assetId = "other"; },
    group => { group.files[0].id = ""; },
    group => { group.files[1].id = group.files[0].id; },
    group => { group.files[0].state = "future"; },
    group => { group.files[0].size = -1; },
    group => { group.files[0].sha256 = "bad"; },
    group => { group.files[1].operationId = "other"; },
    group => { group.files[1].direction = "rollback"; },
    group => { group.files[1].fileKind = "original"; },
    group => { group.files[0].sourceLibraryId = null; },
    group => { group.files[0].targetLibraryId = "other"; },
    group => { group.files[1].albumIds = ["album-a"]; },
    group => { group.files[0].sourcePath = "relative"; },
    group => { group.files[0].sourcePath = "/old/../source"; },
    group => { group.files[1].targetPath = group.files[0].sourcePath; },
    group => { group.files[1].sourcePath = group.files[0].sourcePath; },
    group => { group.files[1].targetPath = group.files[0].targetPath; },
    group => { group.files[0].targetPath = `${group.files[0].sourcePath}/child`; },
    group => { group.files[1].sourcePath = `${group.files[0].targetPath}/child`; },
    group => { group.database.changes.pop(); group.database.changes[0].field.id = "other"; },
    group => { group.database.changes[1].field.entity = "asset"; },
    group => { group.database.changes[1].after = "/unrelated"; },
    group => { group.database.changes.push({ field: { entity: "asset_file", id: "extra", column: "path" }, before: "/a", after: "/b" }); },
    group => { group.database.changes.at(-1).after = "other-library"; },
    group => { group.database.direction = "future"; },
    group => { group.database.state = "future"; }
  ];
  for (const mutate of mutations) {
    const group = fixture();
    const input = observations(group, [true, true, true], [true, true, true]);
    mutate(group);
    assert.throws(() => assessCopyRecovery(group.files, group.database, input));
  }
  for (const database of [null, {}, { ...fixture().database, operationId: "" }]) {
    assert.throws(() => assessCopyRecovery(fixture().files, database, []));
  }
  const group = fixture();
  const observed = observations(group, [true, true, true], [true, true, true]);
  for (const input of [null, observed.slice(1), [...observed, observed[0]], [...observed.slice(0, -1), { ...observed.at(-1), stepId: "other" }]]) {
    assert.throws(() => assessCopyRecovery(group.files, group.database, input));
  }
});

test("synthetic copied bytes and persisted file intent survive reopen without bypassing existing journal gates", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-copy-recovery-"));
  let store = await OrganizationOperations.open(root);
  const source = join(root, "source"), target = join(root, "target");
  const observe = async path => {
    try {
      const bytes = await readFile(path);
      return { kind: "file", size: bytes.length, sha256: hash(bytes) };
    } catch (error) {
      if (error.code === "ENOENT") return missing;
      throw error;
    }
  };
  try {
    const operation = store.reserve("move", "admin");
    const group = fixture(1);
    const input = { ...group.files[0], operationId: operation.id, sourcePath: source, targetPath: target, size: 7, sha256: hash("fixture") };
    store.recordFileIntent(input);
    group.database.operationId = operation.id;
    group.database.changes[0].before = source;
    group.database.changes[0].after = target;
    await writeFile(source, "fixture", { flag: "wx" });
    await copyFile(source, target, constants.COPYFILE_EXCL);
    const handle = await open(target, "r+");
    try { await handle.sync(); } finally { await handle.close(); }
    store.close();
    store = await OrganizationOperations.open(root);
    group.files = store.fileSteps(operation.id);
    const before = structuredClone(group.files);
    const actual = observations(group, [await observe(source)], [await observe(target)]);
    assert.equal(assessCopyRecovery(group.files, group.database, actual).state, "awaiting_database_commit");
    assert.deepEqual(store.fileSteps(operation.id), before);
    assert.throws(() => store.recordDatabaseIntent(group.database), /Dateischritt.*ungeklärt/);
    assert.throws(() => store.finish(operation.id, "completed"), /Abschlussprüfung/);
    await assert.rejects(copyFile(source, target, constants.COPYFILE_EXCL), { code: "EEXIST" });
    assert.equal(await readFile(source, "utf8"), "fixture");
    assert.equal(await readFile(target, "utf8"), "fixture");
    await writeFile(target, "changed");
    assert.equal(assessCopyRecovery(group.files, group.database,
      observations(group, [await observe(source)], [await observe(target)])).state, "manual_resolution");
    await unlink(target);
    assert.equal(assessCopyRecovery(group.files, group.database,
      observations(group, [await observe(source)], [await observe(target)])).state, "copy_not_started");
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});
