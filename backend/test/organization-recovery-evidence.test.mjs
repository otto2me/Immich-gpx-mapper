import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { assessRecoverySteps } from "../dist/organization-recovery-evidence.js";

const sha256 = createHash("sha256").update("fixture").digest("hex");
const field = { entity: "asset", id: "asset", column: "originalPath" };
const changes = [{ field, before: "/old", after: "/new" }];
const timeline = [
  { kind: "file", step: { id: "shared-id", operationId: "op", state: "confirmed", size: 7, sha256 } },
  { kind: "database", step: { id: "shared-id", operationId: "op", state: "intent", changes } }
];
const observations = [
  { kind: "database", stepId: "shared-id", observations: [{ field, result: { kind: "value", value: "/old" } }] },
  { kind: "file", stepId: "shared-id", source: { kind: "missing" }, target: { kind: "file", size: 7, sha256 } }
];

test("classifies each step in journal order without declaring an overall recovery outcome", () => {
  const result = assessRecoverySteps(timeline, observations);
  assert.deepEqual(result.map(({ kind, stepId }) => [kind, stepId]), [
    ["file", "shared-id"], ["database", "shared-id"]
  ]);
  assert.equal(result[0].evidence.pattern, "target_only");
  assert.equal(result[0].evidence.singleStepConsistency, "consistent");
  assert.equal(result[1].evidence.state, "before");
  assert.equal(result[1].evidence.singleStepConsistency, "undetermined");
  assert.deepEqual(Object.keys(result).sort(), ["0", "1"]);
  assert.equal(timeline[1].step.state, "intent");
  assert.deepEqual(assessRecoverySteps([], []), []);
});

test("preserves contradictory and inconclusive observations without resolving them", () => {
  const changed = [
    { ...observations[1], source: { kind: "file", size: 7, sha256 }, target: { kind: "missing" } },
    { ...observations[0], observations: [{ field, result: { kind: "unreadable" } }] }
  ];
  const result = assessRecoverySteps(timeline, changed);
  assert.equal(result[0].evidence.singleStepConsistency, "contradictory");
  assert.equal(result[1].evidence.state, "unavailable");
  assert.equal(result[1].evidence.singleStepConsistency, "undetermined");
});

test("rejects incomplete, duplicated, mismatched and malformed journal observations", () => {
  for (const [entries, supplied] of [
    [null, observations], [timeline, null], [[null], []],
    [[timeline[0], timeline[0]], observations],
    [[timeline[0], { ...timeline[1], step: { ...timeline[1].step, operationId: "other" } }], observations],
    [timeline, [observations[0]]],
    [timeline, [...observations, observations[0]]],
    [timeline, [observations[0], { ...observations[1], stepId: "unknown" }]],
    [timeline, [observations[0], { ...observations[1], kind: "unknown" }]],
    [timeline, [observations[0], { ...observations[1], source: { kind: "unknown" } }]],
    [timeline, [{ ...observations[0], observations: [] }, observations[1]]]
  ]) assert.throws(() => assessRecoverySteps(entries, supplied));
});
