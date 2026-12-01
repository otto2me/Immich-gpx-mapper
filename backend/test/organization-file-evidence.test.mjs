import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assessFileEvidence } from "../dist/organization-file-evidence.js";
import { OrganizationOperations } from "../dist/organization-operations.js";

const digest = createHash("sha256").update("fixture").digest("hex");
const expected = { state: "intent", size: 7, sha256: digest };
const absent = { kind: "missing" };
const matching = { kind: "file", size: 7, sha256: digest };
const different = { kind: "file", size: 7, sha256: "00".repeat(32) };
const unreadable = { kind: "unreadable" };
const notRegular = { kind: "not_regular" };

test("classifies every source and target evidence combination without resolving steps", () => {
  const observations = [absent, matching, different, unreadable, notRegular];
  for (const source of observations) {
    for (const target of observations) {
      const result = assessFileEvidence(expected, source, target);
      let pattern = "inconclusive";
      if (source === matching && target === absent) pattern = "source_only";
      if (source === absent && target === matching) pattern = "target_only";
      if (source === matching && target === matching) pattern = "both";
      if (source === absent && target === absent) pattern = "neither";
      assert.equal(result.pattern, pattern);
      assert.equal(result.singleStepConsistency, "undetermined");
    }
  }
  assert.equal(assessFileEvidence(expected, { ...matching, size: 6 }, absent).source, "different");
  assert.equal(assessFileEvidence(expected, different, absent).source, "different");
  assert.equal(assessFileEvidence(expected, notRegular, unreadable).target, "unreadable");
});

test("compares exclusive evidence to journal state but makes ambiguous cases inconclusive", () => {
  for (const [state, source, target, consistency] of [
    ["intent", matching, absent, "undetermined"],
    ["intent", absent, matching, "undetermined"],
    ["confirmed", absent, matching, "consistent"],
    ["confirmed", matching, absent, "contradictory"],
    ["not_applied", matching, absent, "consistent"],
    ["not_applied", absent, matching, "contradictory"]
  ]) {
    assert.equal(assessFileEvidence({ ...expected, state }, source, target).singleStepConsistency, consistency);
  }
  for (const state of ["confirmed", "not_applied"]) {
    for (const [source, target] of [[matching, matching], [absent, absent], [different, absent], [absent, unreadable]]) {
      assert.equal(assessFileEvidence({ ...expected, state }, source, target).singleStepConsistency, "undetermined");
    }
  }
});

test("rejects malformed or unknown inputs instead of assuming missing files", () => {
  for (const value of [
    null, {}, { kind: "future" }, { kind: "file" }, { kind: "file", size: -1, sha256: digest },
    { kind: "file", size: 7.5, sha256: digest }, { kind: "file", size: 7, sha256: "bad" }
  ]) {
    assert.throws(() => assessFileEvidence(expected, value, absent), /Ungültig|Unbekannt/);
    assert.throws(() => assessFileEvidence(expected, absent, value), /Ungültig|Unbekannt/);
  }
  for (const step of [null, {}, { ...expected, state: "future" }, { ...expected, sha256: "bad" },
    { ...expected, size: Number.MAX_SAFE_INTEGER + 1 }]) {
    assert.throws(() => assessFileEvidence(step, absent, absent), /Journal-Dateischritt/);
  }
});

test("classifies observations of synthetic files and a persisted journal after a simulated rename", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-evidence-"));
  const source = join(root, "source");
  const target = join(root, "target");
  let store = await OrganizationOperations.open(root);
  const observe = async (path) => {
    try {
      const data = await readFile(path);
      return { kind: "file", size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
    } catch (error) {
      if (error.code === "ENOENT") return { kind: "missing" };
      throw error;
    }
  };
  try {
    await writeFile(source, "fixture");
    const op = store.reserve("move", "admin");
    const step = store.recordFileIntent({
      id: "step", operationId: op.id, assetId: "asset", albumIds: ["album"],
      fileKind: "original", direction: "forward", sourcePath: source, targetPath: target,
      sourceLibraryId: null, targetLibraryId: null, size: 7, sha256: digest
    });
    assert.equal(assessFileEvidence(step, await observe(source), await observe(target)).pattern, "source_only");
    await rename(source, target);
    store.close();
    store = await OrganizationOperations.open(root);
    const reopenedStep = store.fileSteps(op.id)[0];
    assert.deepEqual(assessFileEvidence(reopenedStep, await observe(source), await observe(target)), {
      source: "missing", target: "matching", pattern: "target_only", singleStepConsistency: "undetermined"
    });
    assert.equal(store.fileSteps(op.id)[0].state, "intent");
    assert.throws(() => store.finish(op.id, "completed"), /Abschlussprüfung/);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
