import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import Fastify from "fastify";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { parseOrganizationOperationResponse } from "../../frontend/src/lib/api.ts";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { registerAccessRoutes } from "../dist/access.js";
import { openDatabase } from "../dist/database.js";
import { registerTestAuth, login, testConfig } from "./support.mjs";

function intent(operationId, count = 3) {
  const files = Array.from({ length: count }, (_, index) => ({
    id: `file-${index}`, operationId, assetId: "asset", albumIds: ["album-b", "album-a"],
    fileKind: index ? "sidecar" : "original", direction: "forward",
    sourcePath: `/source/photo-${index}`, targetPath: `/target/photo-${index}`,
    sourceLibraryId: "library", targetLibraryId: "library", size: index + 1, sha256: "a".repeat(64)
  }));
  return {
    id: "group", operationId, planRevision: "f".repeat(64), files,
    database: { id: "db", operationId, direction: "forward", changes: files.map((file, index) => ({
      field: index ? { entity: "asset_file", id: `sidecar-${index}`, column: "path" } :
        { entity: "asset", id: "asset", column: "originalPath" },
      before: file.sourcePath, after: file.targetPath
    })).concat([{ field: { entity: "asset", id: "asset", column: "libraryId" }, before: "library", after: "library" }]) },
    identities: files.map((file, index) => ({ stepId: file.id, sourceFileId: String(index + 1).repeat(64),
      sourceParentId: "b".repeat(64), targetParentId: "c".repeat(64) }))
  };
}
function dbObservations(input, after = false) {
  return input.database.changes.map(change => ({ field: change.field, result: { kind: "value", value: after ? change.after : change.before } }));
}
function fileEvidence(input, index, removed = false) {
  const file = input.files[index], identity = input.identities[index];
  return { fileId: file.id, source: removed ? { kind: "missing" } : { kind: "file", size: file.size, sha256: file.sha256 },
    target: { kind: "file", size: file.size, sha256: file.sha256 },
    sourceFileId: removed ? null : identity.sourceFileId, sourceParentId: identity.sourceParentId,
    targetFileId: String(index + 4).repeat(64), targetParentId: identity.targetParentId };
}
function events(input) {
  return [
    ...input.files.flatMap((file, index) => [
      { kind: "target_intent", fileId: file.id },
      { kind: "target_created", fileId: file.id, targetFileId: fileEvidence(input, index).targetFileId },
      { kind: "target_verified", evidence: fileEvidence(input, index), targetSynced: true, directorySynced: true }
    ]),
    { kind: "database_intent", observations: dbObservations(input), files: input.files.map((_, index) => fileEvidence(input, index)) },
    { kind: "database_confirmed", observations: dbObservations(input, true) },
    ...input.files.flatMap((_, index) => [
      { kind: "source_remove_intent", evidence: fileEvidence(input, index), observations: dbObservations(input, true) },
      { kind: "source_removed", evidence: fileEvidence(input, index, true), directorySynced: true }
    ])
  ];
}
function backup(store, id) {
  const claim = { operationId: id, archiveId: randomUUID(), size: 123, sha256: "a".repeat(64) };
  store.beginBackup(id, claim.archiveId);
  store.recordBackupReference(claim);
}
async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "mapper-copy-journal-"));
  const store = await OrganizationOperations.open(root);
  try { await run({ root, store }); } finally { store.close(); await rm(root, { recursive: true, force: true }); }
}
const advance = (store, group, event) => store.recordCopyEvent(group.intent.operationId, group.intent.id, group.revision, event);

test("target policies are immutable and durable but cannot advance without a verified filesystem driver", async () => {
  for (const policy of ["target-shared-users-immich-v1", "target-parent-scoped-users-immich-v1", "target-directory-inherited-v1"]) {
  await fixture(async ({ root, store }) => {
    const operation = store.reserve("move", "admin"), input = {
      ...intent(operation.id, 1), permissionPolicy: policy
    };
    backup(store, operation.id);
    for (const permissionPolicy of [null, undefined, "strict-preserve", "uid:1026", {}]) {
      assert.throws(() => store.recordCopyIntent({ ...input, permissionPolicy }), /Zielrechtepolitik/);
    }
    const group = store.recordCopyIntent(input);
    assert.equal(group.intent.permissionPolicy, input.permissionPolicy);
    const legacy = { ...input }; delete legacy.permissionPolicy;
    assert.throws(() => store.recordCopyIntent(legacy), /anderer Absicht/);
    const changed = { ...input, permissionPolicy: policy === "target-shared-users-immich-v1"
      ? "target-parent-scoped-users-immich-v1" : "target-shared-users-immich-v1" };
    assert.throws(() => store.recordCopyIntent(changed), /anderer Absicht/);
    const reopened = await OrganizationOperations.open(root);
    try {
      assert.deepEqual(reopened.copyGroup(operation.id, input.id), group);
      assert.equal(reopened.unresolvedStatus().copyProgress.permissionPolicy, input.permissionPolicy);
      assert.deepEqual(parseOrganizationOperationResponse(reopened.unresolvedStatus()), reopened.unresolvedStatus());
      assert.throws(() => parseOrganizationOperationResponse({
        ...reopened.unresolvedStatus(), copyProgress: { ...reopened.unresolvedStatus().copyProgress, permissionPolicy: "uid:1026" }
      }), /Zielrechtepolitik/);
      for (const event of events(input)) {
        assert.throws(() => advance(reopened, group, event), { code: "TARGET_PERMISSION_ADAPTER_REQUIRED" });
        assert.equal(reopened.copyGroup(operation.id, input.id).events.length, 0);
      }
      assert.throws(() => reopened.finish(operation.id, "completed"), /Abschlussprüfung/);
      const failed = advance(reopened, group, { kind: "failure", code: "TARGET_PERMISSION_ADAPTER_REQUIRED" });
      assert.equal(failed.intent.permissionPolicy, input.permissionPolicy);
      assert.equal(reopened.get(operation.id).state, "recovery_required");
    } finally { reopened.close(); }
  });
  }
});

test("cross-library intents remain durable but cannot advance before execution support exists", async () => {
  await fixture(async ({ root, store }) => {
    const operation = store.reserve("move", "admin"), input = intent(operation.id, 2);
    for (const file of input.files) file.targetLibraryId = "other-library";
    input.database.changes.at(-1).after = "other-library";
    backup(store, operation.id);
    const group = store.recordCopyIntent(input);
    assert.throws(() => advance(store, group, { kind: "target_intent", fileId: input.files[0].id }),
      { code: "CROSS_LIBRARY_EXECUTION_UNAVAILABLE" });
    const reopened = await OrganizationOperations.open(root);
    try {
      assert.deepEqual(reopened.copyGroup(operation.id, input.id), group);
      assert.throws(() => advance(reopened, group, { kind: "target_intent", fileId: input.files[0].id }),
        { code: "CROSS_LIBRARY_EXECUTION_UNAVAILABLE" });
    } finally { reopened.close(); }
  });
});

test("copy groups require a recorded DB backup, preserve immutable intents and serialize open groups", async () => {
  await fixture(async ({ root, store }) => {
    const operation = store.reserve("move", "admin"), input = intent(operation.id);
    assert.throws(() => store.recordCopyIntent(input), /DB-Sicherung/);
    const archiveId = randomUUID();
    store.beginBackup(operation.id, archiveId);
    assert.throws(() => store.recordCopyIntent(input), /DB-Sicherung/);
    store.recordBackupReference({ operationId: operation.id, archiveId, size: 1, sha256: "a".repeat(64) });
    const group = store.recordCopyIntent(input);
    assert.equal(group.phase, "copying");
    assert.deepEqual(group.events, []);
    assert.deepEqual(store.copyGroups(operation.id), [group]);
    assert.throws(() => store.copyGroups("missing"), /nicht gefunden/);
    assert.deepEqual(group.intent.files[0].albumIds, ["album-a", "album-b"]);
    assert.deepEqual(store.recordCopyIntent(input), group);
    assert.throws(() => store.recordCopyIntent({ ...input, planRevision: "e".repeat(64) }), /anderer Absicht/);
    assert.throws(() => store.recordCopyIntent({ ...input, id: "next" }), /ungeklärt/);
    const other = await OrganizationOperations.open(root);
    try {
      assert.deepEqual(other.copyGroup(operation.id, input.id), group);
      const status = store.unresolvedStatus();
      assert.deepEqual(parseOrganizationOperationResponse(status), status);
      assert.equal(status.copyProgress.fileCount, 3);
      assert.ok(!JSON.stringify(status).includes("/source/"));
      assert.equal(other.copyGroup("unknown", input.id), null);
      assert.throws(() => other.recordFileIntent(input.files[0]), /vermischt/);
      assert.throws(() => other.recordDatabaseIntent(input.database), /vermischt/);
      assert.throws(() => other.finish(operation.id, "completed"), /Abschlussprüfung/);
      assert.throws(() => other.lockMapperRestore(), /gesperrt/);
    } finally { other.close(); }
  });
});

test("admin operation status exposes bounded copy counters without journal paths or identities", async () => {
  await fixture(async ({ root, store }) => {
    const config = testConfig(join(root, "mapper"));
    const database = await openDatabase(config), app = Fastify();
    try {
      const { encryptionKey } = await registerTestAuth(app, database, config);
      registerAccessRoutes(app, database, encryptionKey);
      registerAlbumOrganizationRoutes(app, config, database, encryptionKey, store);
      const url = "/api/admin/album-organization/operation";
      assert.equal((await app.inject({ url })).statusCode, 401);
      const headers = await login(app);
      const operation = store.reserve("move", "admin");
      backup(store, operation.id);
      const input = intent(operation.id, 1);
      let group = store.recordCopyIntent(input);
      for (const event of events(input).slice(0, 4)) group = advance(store, group, event);
      const response = await app.inject({ url, headers });
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers["cache-control"], "no-store");
      const parsed = parseOrganizationOperationResponse(response.json());
      assert.deepEqual(parsed.copyProgress, { groupCount: 1, fileCount: 1, verifiedTargetCount: 1,
        removedSourceCount: 0, completeGroupCount: 0, pendingPhase: "database_intent", failureCode: null });
      assert.ok(!response.body.includes("/source/"));
      assert.ok(!response.body.includes("/target/"));
      assert.ok(!response.body.includes("sourceFileId"));
      assert.ok(!response.body.includes(input.planRevision));
      for (const patch of [
        { fileCount: 4 }, { removedSourceCount: 2 }, { verifiedTargetCount: -1 }, { groupCount: 1001 },
        { pendingPhase: "future" }, { pendingPhase: null }, { failureCode: "COPY_FAILED" }, { completeGroupCount: 1 }
      ]) assert.throws(() => parseOrganizationOperationResponse({ ...parsed, copyProgress: { ...parsed.copyProgress, ...patch } }), /Kopierjournal/);
      assert.throws(() => parseOrganizationOperationResponse({ ...parsed, operation: null }));
      assert.throws(() => parseOrganizationOperationResponse({ ...parsed, backupAttempt: null }));
      group = advance(store, group, { kind: "failure", code: "COMMIT_UNKNOWN" });
      const failed = parseOrganizationOperationResponse((await app.inject({ url, headers })).json());
      assert.equal(failed.operation.state, "recovery_required");
      assert.equal(failed.copyProgress.failureCode, "COMMIT_UNKNOWN");
      assert.equal(failed.operation.updatedAt, group.events.at(-1).recordedAt);
      assert.equal(group.phase, "database_intent");
      const journal = new DatabaseSync(join(root, "organization-operations.sqlite"));
      try {
        journal.prepare("UPDATE copy_events SET event_json=? WHERE sequence=1").run('{"kind": /source/private-corruption');
        const corrupted = await app.inject({ url, headers });
        assert.equal(corrupted.statusCode, 500);
        assert.ok(!corrupted.body.includes("/source/"));
        assert.match(corrupted.body, /ungültiges JSON/);
      } finally { journal.close(); }
    } finally { await app.close(); database.close(); }
  });
});

test("original and both sidecars pass durable copy, commit and removal phases without premature file confirmation", async () => {
  await fixture(async ({ root, store }) => {
    const operation = store.reserve("move", "admin");
    backup(store, operation.id);
    const input = intent(operation.id);
    let group = store.recordCopyIntent(input);
    const other = await OrganizationOperations.open(root);
    try {
      for (const [index, event] of events(input).entries()) {
        const previous = group;
        group = advance(store, group, event);
        assert.notEqual(group.revision, previous.revision);
        assert.equal(group.events.length, index + 1);
        assert.deepEqual(other.copyGroup(operation.id, input.id), group);
        assert.deepEqual(other.recordCopyIntent(input), group);
        assert.throws(() => advance(other, previous, event), { statusCode: 409 });
        if (index < events(input).length - 1) assert.notEqual(group.phase, "files_complete");
      }
      assert.equal(group.phase, "files_complete");
      assert.deepEqual(store.copyGroups(operation.id), [group]);
      assert.ok(group.files.every(file => file.phase === "source_removed"));
      assert.deepEqual(store.fileSteps(operation.id), []);
      assert.deepEqual(store.databaseSteps(operation.id), []);
      assert.throws(() => store.finish(operation.id, "completed"), /Abschlussprüfung/);
      assert.equal(store.unresolved().id, operation.id);
    } finally { other.close(); }
  });
});

test("successive groups bind the same plan and do not reuse assets, paths or observed sources", async () => {
  await fixture(({ store }) => {
    const operation = store.reserve("move", "admin");
    backup(store, operation.id);
    const input = intent(operation.id, 1);
    let group = store.recordCopyIntent(input);
    for (const event of events(input)) group = advance(store, group, event);
    const next = structuredClone(input);
    next.id = "next";
    next.database.id = "next-db";
    next.database.changes[0].field.id = "other-asset";
    next.files[0].id = "next-file";
    next.files[0].assetId = "other-asset";
    next.files[0].sourcePath = "/other-source/photo";
    next.files[0].targetPath = "/other-target/photo";
    next.database.changes[0].before = next.files[0].sourcePath;
    next.database.changes[0].after = next.files[0].targetPath;
    next.database.changes[1].field.id = "other-asset";
    next.identities[0].stepId = "next-file";
    next.identities[0].sourceFileId = "9".repeat(64);
    for (const mutate of [
      value => { value.planRevision = "e".repeat(64); },
      value => { value.database.id = input.database.id; },
      value => { value.identities[0].sourceFileId = input.identities[0].sourceFileId; },
      value => { value.identities[0].sourceFileId = "4".repeat(64); },
      value => { value.files[0].sourcePath = "/source/photo-0"; value.database.changes[0].before = "/source/photo-0"; }
    ]) {
      const invalid = structuredClone(next);
      mutate(invalid);
      assert.throws(() => store.recordCopyIntent(invalid));
      assert.equal(store.copyGroups(operation.id).length, 1);
    }
    let second = store.recordCopyIntent(next);
    second = advance(store, second, { kind: "target_intent", fileId: "next-file" });
    for (const targetFileId of [input.identities[0].sourceFileId, "4".repeat(64)]) {
      assert.throws(() => advance(store, second, { kind: "target_created", fileId: "next-file", targetFileId }), /frühere/);
      assert.deepEqual(store.copyGroup(operation.id, next.id), second);
    }
    advance(store, second, { kind: "target_created", fileId: "next-file", targetFileId: "8".repeat(64) });
    assert.equal(store.copyGroups(operation.id).length, 2);
    const status = store.unresolvedStatus();
    assert.deepEqual(parseOrganizationOperationResponse(status), status);
    assert.deepEqual(status.copyProgress, { groupCount: 2, fileCount: 2, verifiedTargetCount: 1,
      removedSourceCount: 1, completeGroupCount: 1, pendingPhase: "copying", failureCode: null });
  });
});

test("phase order, exact hashes, source identity, target ownership, directory sync and DB values cannot be bypassed", async () => {
  const baseline = intent("op", 1), sequence = events(baseline);
  const changes = [
    [0, { kind: "target_created", fileId: "file-0", targetFileId: "4".repeat(64) }],
    [1, { kind: "target_created", fileId: "file-0", targetFileId: "1".repeat(64) }],
    [1, { kind: "target_created", fileId: "file-0", targetFileId: "bad" }],
    [2, { ...sequence[2], targetSynced: false }],
    [2, { ...sequence[2], directorySynced: false }],
    [2, { ...sequence[2], evidence: { ...sequence[2].evidence, sourceFileId: "9".repeat(64) } }],
    [2, { ...sequence[2], evidence: { ...sequence[2].evidence, targetFileId: "9".repeat(64) } }],
    [2, { ...sequence[2], evidence: { ...sequence[2].evidence, targetParentId: "9".repeat(64) } }],
    [2, { ...sequence[2], evidence: { ...sequence[2].evidence, sourceParentId: "9".repeat(64) } }],
    [2, { ...sequence[2], evidence: { ...sequence[2].evidence, target: { kind: "file", size: 1, sha256: "9".repeat(64) } } }],
    [2, { ...sequence[2], evidence: { ...sequence[2].evidence, source: { kind: "missing" } } }],
    [2, sequence[3]],
    [3, { ...sequence[3], observations: dbObservations(baseline, true) }],
    [3, { ...sequence[3], files: [] }],
    [3, sequence[5]],
    [4, { ...sequence[4], observations: dbObservations(baseline) }],
    [4, sequence[5]],
    [5, { ...sequence[5], observations: dbObservations(baseline) }],
    [5, sequence[6]],
    [6, { ...sequence[6], directorySynced: false }],
    [6, { ...sequence[6], evidence: fileEvidence(baseline, 0) }]
  ];
  for (const [at, event] of changes) await fixture(({ store }) => {
    const operation = store.reserve("move", "admin");
    backup(store, operation.id);
    const input = intent(operation.id, 1);
    let group = store.recordCopyIntent(input);
    for (const step of events(input).slice(0, at)) group = advance(store, group, step);
    const before = structuredClone(group);
    assert.throws(() => advance(store, group, event), undefined, `event at ${at}`);
    assert.deepEqual(store.copyGroup(operation.id, input.id), before);
    assert.equal(store.unresolved().state, "running");
  });
});

test("duplicate per-file ownership and incomplete or divergent transaction evidence are refused", async () => {
  await fixture(({ store }) => {
    const operation = store.reserve("move", "admin");
    backup(store, operation.id);
    const input = intent(operation.id);
    let group = store.recordCopyIntent(input);
    const sequence = events(input);
    for (const event of sequence.slice(0, 4)) group = advance(store, group, event);
    assert.throws(() => advance(store, group, { ...sequence[4], targetFileId: "4".repeat(64) }), /Zielbesitz/);
    for (const event of sequence.slice(4, 9)) group = advance(store, group, event);
    const db = sequence[9];
    for (const files of [[db.files[0], db.files[0], db.files[2]], db.files.slice(1)]) {
      assert.throws(() => advance(store, group, { ...db, files }), /DB-Absicht/);
    }
    for (const observations of [db.observations.slice(1), dbObservations(input, true),
      [...db.observations.slice(0, -1), { ...db.observations.at(-1), result: { kind: "unreadable" } }]]) {
      assert.throws(() => advance(store, group, { ...db, observations }));
    }
    assert.equal(store.copyGroup(operation.id, input.id).phase, "copying");
  });
});

test("event persistence and recovery transition roll back atomically on injected SQLite failure", async () => {
  await fixture(({ root, store }) => {
    const operation = store.reserve("move", "admin");
    backup(store, operation.id);
    const input = intent(operation.id);
    const group = store.recordCopyIntent(input);
    const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
    try {
      db.exec("CREATE TRIGGER reject_event BEFORE INSERT ON copy_events BEGIN SELECT RAISE(ABORT, 'injected event'); END");
      assert.throws(() => advance(store, group, events(input)[0]), /injected event/);
      assert.deepEqual(store.copyGroup(operation.id, input.id), group);
      db.exec("DROP TRIGGER reject_event");
      db.exec("CREATE TRIGGER reject_recovery BEFORE UPDATE ON operations BEGIN SELECT RAISE(ABORT, 'injected recovery'); END");
      assert.throws(() => advance(store, group, { kind: "failure", code: "COPY_FAILED" }), /injected recovery/);
      assert.equal(store.unresolved().state, "running");
      assert.deepEqual(store.copyGroup(operation.id, input.id), group);
      db.exec("DROP TRIGGER reject_recovery");
      const failed = advance(store, group, { kind: "failure", code: "COPY_FAILED" });
      assert.equal(failed.failureCode, "COPY_FAILED");
      assert.equal(store.unresolved().state, "recovery_required");
      assert.throws(() => advance(store, failed, events(input)[0]), /nicht verfügbar|nach Fehler/);
      assert.throws(() => store.finish(operation.id, "rolled_back"), /Abschlussprüfung/);
    } finally { db.close(); }
  });
});

test("registration is atomic, bounded, and disallows malformed identities or mixing legacy journal directions", async () => {
  await fixture(({ root, store }) => {
    const operation = store.reserve("move", "admin");
    backup(store, operation.id);
    const input = intent(operation.id);
    for (const mutate of [
      value => { value.identities.pop(); },
      value => { value.identities[0].sourceFileId = "bad"; },
      value => { value.identities[1].sourceFileId = value.identities[0].sourceFileId; },
      value => { value.identities[1].stepId = value.identities[0].stepId; },
      value => { value.files[1].id = value.files[0].id; },
      value => { value.planRevision = "bad"; },
      value => { value.files[0].size = -1; },
      value => { value.files[0].sourceLibraryId = null; },
      value => { value.database.operationId = "other"; }
    ]) {
      const invalid = structuredClone(input);
      mutate(invalid);
      assert.throws(() => store.recordCopyIntent(invalid));
      assert.equal(store.copyGroup(operation.id, input.id), null);
    }
    const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
    try {
      db.exec("CREATE TRIGGER reject_group BEFORE INSERT ON copy_groups BEGIN SELECT RAISE(ABORT, 'injected group'); END");
      assert.throws(() => store.recordCopyIntent(input), /injected group/);
      assert.equal(store.copyGroup(operation.id, input.id), null);
      db.exec("DROP TRIGGER reject_group");
      store.recordFileIntent(input.files[0]);
      assert.throws(() => store.recordCopyIntent(input), /vermischt/);
    } finally { db.close(); }
  });
});

test("recovery state freezes forward mutations without silently confirming an unknown commit", async () => {
  await fixture(({ store }) => {
    const operation = store.reserve("move", "admin");
    backup(store, operation.id);
    const input = intent(operation.id, 1);
    let group = store.recordCopyIntent(input);
    for (const event of events(input).slice(0, 4)) group = advance(store, group, event);
    assert.equal(group.phase, "database_intent");
    store.requireRecovery(operation.id);
    assert.throws(() => advance(store, group, events(input)[4]), /nicht verfügbar/);
    assert.deepEqual(store.recordCopyIntent(input), group);
    assert.equal(store.copyGroup(operation.id, input.id).phase, "database_intent");
  });
});

test("each journal phase survives abrupt process exit and remains unfinalizable after reopen", async () => {
  const moduleUrl = pathToFileURL(resolve("backend", "dist", "organization-operations.js")).href;
  for (let count = 0; count <= 7; count++) {
    const root = await mkdtemp(join(tmpdir(), "mapper-copy-crash-"));
    try {
      const input = intent("placeholder", 1);
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import { randomUUID } from 'node:crypto';
        const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl)});
        const store = await OrganizationOperations.open(process.argv[1]);
        const op = store.reserve('move', 'admin');
        const archive = randomUUID();
        store.beginBackup(op.id, archive);
        store.recordBackupReference({operationId:op.id, archiveId:archive,size:1,sha256:'a'.repeat(64)});
        const input = JSON.parse(process.argv[2]);
        input.operationId=op.id; input.database.operationId=op.id; input.files.forEach(f=>f.operationId=op.id);
        let group = store.recordCopyIntent(input);
        for (const event of JSON.parse(process.argv[3])) group=store.recordCopyEvent(op.id,input.id,group.revision,event);
        process.stdout.write(JSON.stringify({id:op.id, revision:group.revision}));
        process.exit(0);
      `, root, JSON.stringify(input), JSON.stringify(events(input).slice(0, count))], { encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr);
      const result = JSON.parse(child.stdout);
      const store = await OrganizationOperations.open(root);
      try {
        const group = store.copyGroup(result.id, input.id);
        assert.equal(group.revision, result.revision);
        assert.equal(group.events.length, count);
        assert.equal(group.phase, count === 7 ? "files_complete" : count >= 5 ? "database_confirmed" : count === 4 ? "database_intent" : "copying");
        assert.equal(store.unresolved().id, result.id);
        assert.throws(() => store.finish(result.id, "completed"), /Abschlussprüfung/);
      } finally { store.close(); }
    } finally { await rm(root, { recursive: true, force: true }); }
  }
});

test("corrupted stored intent, unknown events and broken sequence fail closed", async () => {
  await fixture(({ root, store }) => {
    const operation = store.reserve("move", "admin");
    backup(store, operation.id);
    const input = intent(operation.id, 1);
    const group = store.recordCopyIntent(input);
    advance(store, group, events(input)[0]);
    const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
    try {
      const original = db.prepare("SELECT intent_json FROM copy_groups").get().intent_json;
      db.prepare("UPDATE copy_groups SET intent_json=?").run("{}");
      assert.throws(() => store.copyGroup(operation.id, input.id));
      db.prepare("UPDATE copy_groups SET intent_json=?").run(original);
      db.prepare("UPDATE copy_events SET event_json=?").run('{"kind":"future"}');
      assert.throws(() => store.copyGroup(operation.id, input.id), /Unbekannte/);
      db.prepare("UPDATE copy_events SET event_json=?, sequence=2").run(JSON.stringify(events(input)[0]));
      assert.throws(() => store.copyGroup(operation.id, input.id), /Reihenfolge/);
    } finally { db.close(); }
  });
});
