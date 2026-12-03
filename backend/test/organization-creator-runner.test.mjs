import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { normalizeOrganizationCreatorIntent } from "../dist/organization-creator-journal.js";
import { runOrganizationCreator } from "../dist/organization-creator-runner.js";
import { parseOrganizationOperationResponse } from "../../frontend/src/lib/api.ts";
import Fastify from "fastify";
import { registerAlbumOrganizationRoutes } from "../dist/album-organization.js";
import { registerAccessRoutes } from "../dist/access.js";
import { openDatabase } from "../dist/database.js";
import { registerTestAuth, login, testConfig } from "./support.mjs";

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "mapper-creator-run-"));
  const store = await OrganizationOperations.open(root);
  try { await run({ root, store }); } finally { store.close(); await rm(root, { recursive: true, force: true }); }
}
function plan(store) {
  return { operationId: store.reserve("creator", "admin").id, profileId: randomUUID(),
    profileRevision: "a".repeat(64), previewId: "b".repeat(64), ownerId: randomUUID(),
    albums: [
      { name: "New album", albumId: null, beforeAssetIds: [], addAssetIds: [randomUUID(), randomUUID()] },
      { name: "Existing album", albumId: randomUUID(), beforeAssetIds: [randomUUID()], addAssetIds: [randomUUID()] },
      { name: "No changes", albumId: randomUUID(), beforeAssetIds: [randomUUID()], addAssetIds: [] }
    ] };
}
function driverFor(input) {
  const albums = new Map(input.albums.filter(a => a.albumId).map(a => [a.albumId,
    { albumId: a.albumId, ownerId: input.ownerId, name: a.name, assetIds: [...a.beforeAssetIds] }]));
  const calls = [];
  const driver = {
    async verifyPrerequisites(intent) { calls.push("gate"); assert.deepEqual(intent, normalizeOrganizationCreatorIntent(input)); },
    async verifyNameAvailable(name) { calls.push("name"); assert.equal([...albums.values()].some(a => a.name === name), false); },
    async createAlbum(name) {
      calls.push("create"); const albumId = randomUUID();
      albums.set(albumId, { albumId, name, ownerId: input.ownerId, assetIds: [] }); return { albumId };
    },
    async observeAlbum(id) { calls.push("observe"); assert.ok(albums.has(id)); return structuredClone(albums.get(id)); },
    async addAssets(id, ids) { calls.push("add"); albums.get(id).assetIds.push(...ids); }
  };
  return { driver, calls, albums };
}
const advance = (store, j, event) => store.recordCreatorEvent(j.intent.operationId, j.revision, event);

test("CREATE sequences durable intents, exact snapshots, final completion and sanitized status", async () => {
  await fixture(async ({ root, store }) => {
    const input = plan(store), { driver, calls } = driverFor(input);
    const seen = [];
    for (const method of ["createAlbum", "addAssets"]) {
      const original = driver[method];
      driver[method] = async (...args) => {
        const status = store.unresolvedStatus();
        const parsed = parseOrganizationOperationResponse(status);
        assert.deepEqual(parsed, status);
        assert.equal(status.creatorProgress.pendingPhase, method === "createAlbum" ? "create_intent" : "add_intent");
        const serialized = JSON.stringify(status.creatorProgress);
        for (const secret of [input.ownerId, input.profileId, input.albums[0].addAssetIds[0], input.albums[0].name]) {
          assert.equal(serialized.includes(secret), false);
        }
        seen.push(status.creatorProgress);
        return original(...args);
      };
    }
    const result = await runOrganizationCreator(store, input, driver);
    assert.equal(result.finalVerified, true);
    assert.equal(store.get(input.operationId).state, "completed");
    assert.equal(store.unresolved(), null);
    assert.equal(calls.filter(c => c === "create").length, 1);
    assert.equal(calls.filter(c => c === "add").length, 2);
    assert.equal(seen.length, 3);
    assert.throws(() => store.finish(input.operationId, "rolled_back"), /Abschlussprüfung/);
    assert.throws(() => store.finish(input.operationId, "completed"), /Abschlussprüfung/);
    const reopened = await OrganizationOperations.open(root);
    try { assert.deepEqual(reopened.creatorJournal(input.operationId), result); } finally { reopened.close(); }
    await assert.rejects(runOrganizationCreator(store, input, driver));
    assert.equal(calls.filter(c => c === "create").length, 1);
  });
});

test("Creator journal rejects invalid plans, changes, event skips, stale writers and generic finish", async () => {
  await fixture(async ({ root, store }) => {
    const input = plan(store), j = store.recordCreatorIntent(input);
    assert.deepEqual(j.intent, normalizeOrganizationCreatorIntent(input));
    assert.equal(store.recordCreatorIntent(structuredClone(input)).revision, j.revision);
    for (const changed of [
      { ...input, ownerId: "bad" }, { ...input, previewId: "no" }, { ...input, secret: "not persisted" },
      { ...input, albums: [] }, { ...input, albums: Array(101).fill(input.albums[0]) },
      { ...input, albums: [{ ...input.albums[0], beforeAssetIds: [randomUUID()] }] },
      { ...input, albums: [{ ...input.albums[0], addAssetIds: Array(1001).fill(randomUUID()) }] },
      { ...input, albums: [input.albums[0], { ...input.albums[1], name: input.albums[0].name }] },
      { ...input, albums: [input.albums[0], { ...input.albums[1], addAssetIds: input.albums[0].addAssetIds }] }
    ]) assert.throws(() => store.recordCreatorIntent(changed));
    assert.throws(() => store.recordCreatorIntent({ ...input, ownerId: randomUUID() }));
    assert.throws(() => advance(store, j, { kind: "create_recorded", index: 0, albumId: randomUUID() }));
    assert.throws(() => advance(store, j, { kind: "final_verified", observations: [] }));
    assert.throws(() => advance(store, j, { kind: "create_intent", index: 1 }));
    assert.throws(() => advance(store, j, { kind: "failure", code: "KEY_WITH_SECRET" }));
    assert.throws(() => store.finish(input.operationId, "completed"), /Abschlussprüfung/);
    assert.throws(() => store.finish(input.operationId, "rolled_back"), /Abschlussprüfung/);
    assert.throws(() => store.lockMapperRestore(), /ungelöst/);
    const other = await OrganizationOperations.open(root);
    try {
      const next = advance(store, j, { kind: "create_intent", index: 0 });
      assert.throws(() => advance(other, j, { kind: "create_intent", index: 0 }), { statusCode: 409 });
      assert.throws(() => advance(store, next, { kind: "create_recorded", index: 0, albumId: input.albums[1].albumId }));
      store.requireRecovery(input.operationId);
      assert.throws(() => advance(store, next, { kind: "create_recorded", index: 0, albumId: randomUUID() }));
      assert.equal(other.unresolvedStatus().creatorProgress.pendingPhase, "create_intent");
    } finally { other.close(); }
  });
});

test("failure before and after each awaited driver step freezes writes; no retry or deletion", async () => {
  let stepCount = 0;
  await fixture(async ({ store }) => {
    const input = plan(store), { driver, calls } = driverFor(input);
    await runOrganizationCreator(store, input, driver); stepCount = calls.length;
  });
  assert.ok(stepCount > 20);
  for (const after of [false, true]) {
    for (let failureAt = 1; failureAt <= stepCount; failureAt++) {
      await fixture(async ({ root, store }) => {
        const input = plan(store), { driver, calls, albums } = driverFor(input);
        let step = 0;
        const wrapped = Object.fromEntries(Object.entries(driver).map(([method, fn]) => [method, async (...args) => {
          const current = ++step;
          if (current === failureAt && !after) throw new Error("Injected before");
          const result = await fn(...args);
          if (current === failureAt && after) throw new Error("Injected after");
          return result;
        }]));
        await assert.rejects(runOrganizationCreator(store, input, wrapped), undefined, `step ${failureAt} after=${after}`);
        const journal = store.creatorJournal(input.operationId);
        if (!journal) {
          assert.equal(calls.filter(c => c === "create" || c === "add").length, 0);
          store.finish(input.operationId, "rolled_back");
          return;
        }
        assert.equal(store.get(input.operationId).state, "recovery_required");
        const writes = calls.filter(c => c === "create" || c === "add").length;
        const snapshot = structuredClone([...albums]);
        const reopened = await OrganizationOperations.open(root);
        try {
          assert.deepEqual(reopened.creatorJournal(input.operationId), journal);
          assert.throws(() => reopened.reserve("move", "other"));
          assert.throws(() => reopened.finish(input.operationId, "completed"));
          assert.throws(() => reopened.lockMapperRestore());
          await assert.rejects(runOrganizationCreator(reopened, input, driver));
          assert.equal(calls.filter(c => c === "create" || c === "add").length, writes);
          assert.deepEqual([...albums], snapshot);
          assert.equal(reopened.unresolvedStatus().creatorProgress.automaticRecoveryAllowed, false);
        } finally { reopened.close(); }
      });
    }
  }
});

test("failure at each journal write preserves uncertainty and blocks duplicate mutations", async () => {
  let eventCount;
  await fixture(async ({ store }) => {
    const input = plan(store), { driver } = driverFor(input);
    eventCount = (await runOrganizationCreator(store, input, driver)).events.length;
  });
  for (let failureAt = 1; failureAt <= eventCount; failureAt++) {
    await fixture(async ({ store }) => {
      const input = plan(store), { driver, calls } = driverFor(input);
      const original = store.recordCreatorEvent.bind(store);
      let step = 0;
      store.recordCreatorEvent = (...args) => { if (++step === failureAt) throw new Error("SQLite write failed"); return original(...args); };
      await assert.rejects(runOrganizationCreator(store, input, driver));
      assert.equal(store.get(input.operationId).state, "recovery_required");
      const writes = calls.filter(c => ["create", "add"].includes(c)).length;
      await assert.rejects(runOrganizationCreator(store, input, driver));
      assert.equal(calls.filter(c => ["create", "add"].includes(c)).length, writes);
      assert.throws(() => store.finish(input.operationId, "completed"));
    });
  }
  await fixture(async ({ store }) => {
    const input = plan(store), { driver } = driverFor(input);
    store.recordCreatorEvent = () => { throw new Error("Journal unavailable"); };
    await assert.rejects(runOrganizationCreator(store, input, driver), AggregateError);
    assert.equal(store.get(input.operationId).state, "recovery_required");
    assert.equal(store.creatorJournal(input.operationId).events.length, 0);
  });
});

test("foreign ownership, name drift, extra/missing members and reused create IDs freeze without compensation", async () => {
  for (const field of ["ownerId", "name", "assetIds", "missing", "duplicate", "albumId", "reuse"]) {
    await fixture(async ({ store }) => {
      const input = plan(store), { driver, calls } = driverFor(input);
      const original = driver.observeAlbum;
      if (field === "reuse") driver.createAlbum = async () => ({ albumId: input.albums[1].albumId });
      else driver.observeAlbum = async (id) => {
        const observation = await original(id);
        if (field === "ownerId" || field === "albumId") observation[field] = randomUUID();
        if (field === "name") observation.name += " changed";
        if (field === "assetIds") observation.assetIds.push(randomUUID());
        if (field === "duplicate") observation.assetIds.push(randomUUID(), ...observation.assetIds, randomUUID());
        if (field === "duplicate") observation.assetIds.push(observation.assetIds[0]);
        if (field === "missing") return { ...observation, albumId: null };
        return observation;
      };
      await assert.rejects(runOrganizationCreator(store, input, driver));
      assert.equal(calls.includes("add"), false);
      assert.equal(store.get(input.operationId).state, "recovery_required");
    });
  }
});

test("aborts, final reread drift and journal corruption cannot become success", async () => {
  await fixture(async ({ store }) => {
    const input = plan(store), { driver } = driverFor(input), controller = new AbortController();
    const original = driver.addAssets;
    driver.addAssets = async (...args) => { await original(...args); controller.abort(); };
    await assert.rejects(runOrganizationCreator(store, input, driver, controller.signal));
    assert.equal(store.creatorJournal(input.operationId).failureCode, "CREATOR_ABORTED");
  });
  await fixture(async ({ store }) => {
    const input = plan(store), { driver, albums } = driverFor(input);
    const original = driver.observeAlbum;
    driver.observeAlbum = async (id) => {
      if (albums.size === 3 && [...albums.values()].every(a => a.assetIds.length)) {
        const first = [...albums.values()].find(a => a.name === "New album");
        first.assetIds.push(randomUUID());
      }
      return original(id);
    };
    await assert.rejects(runOrganizationCreator(store, input, driver));
    assert.equal(store.get(input.operationId).state, "recovery_required");
  });
  await fixture(async ({ root, store }) => {
    const input = plan(store), j = store.recordCreatorIntent(input);
    advance(store, j, { kind: "create_intent", index: 0 });
    const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
    try {
      db.prepare("UPDATE creator_events SET event_json=? WHERE operation_id=?").run('{"kind":"add_verified","index":0}', input.operationId);
      assert.throws(() => store.creatorJournal(input.operationId));
      assert.throws(() => store.unresolvedStatus());
    } finally { db.close(); }
  });
});

test("status parser rejects forged progress and permits legacy no-journal creator reservations", async () => {
  await fixture(async ({ store }) => {
    const input = plan(store);
    assert.deepEqual(parseOrganizationOperationResponse(store.unresolvedStatus()), store.unresolvedStatus());
    store.recordCreatorIntent(input);
    const status = store.unresolvedStatus();
    assert.deepEqual(parseOrganizationOperationResponse(status), status);
    for (const fields of [
      { automaticRecoveryAllowed: true }, { albumCount: 0 }, { albumCount: 101 }, { createdAlbumCount: 4 },
      { verifiedAlbumCount: 4 }, { plannedAdditionCount: 1001 }, { verifiedAdditionCount: 1 },
      { createdAlbumCount: 1 },
      { pendingPhase: "final_verification" }, { failureCode: "CREATOR_ABORTED" }, { token: "hidden" }
    ]) assert.throws(() => parseOrganizationOperationResponse({ ...status, creatorProgress: { ...status.creatorProgress, ...fields } }));
    assert.throws(() => parseOrganizationOperationResponse({ ...status, operation: null }));
    assert.throws(() => parseOrganizationOperationResponse({ ...status, operation: { ...status.operation, kind: "move" } }));
  });

  test("parallel invocations cannot issue duplicate album creation or asset additions", async () => {
    await fixture(async ({ store }) => {
      const input = plan(store), { driver, calls } = driverFor(input);
      const results = await Promise.allSettled([
        runOrganizationCreator(store, input, driver), runOrganizationCreator(store, input, driver)
      ]);
      assert.ok(results.some(result => result.status === "rejected"));
      assert.ok(calls.filter(c => c === "create").length <= 1);
      assert.ok(calls.filter(c => c === "add").length <= 2);
      const operation = store.get(input.operationId);
      assert.ok(["completed", "recovery_required"].includes(operation.state));
      if (operation.state === "completed") assert.equal(store.creatorJournal(input.operationId).finalVerified, true);
    });
  });

  test("SQLite failures roll back event and operation transitions atomically, including final completion", async () => {
    await fixture(async ({ root, store }) => {
      const input = plan(store), journal = store.recordCreatorIntent(input);
      const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
      try {
        db.exec("CREATE TRIGGER reject_creator_update BEFORE UPDATE ON operations BEGIN SELECT RAISE(ABORT, 'injected update error'); END;");
        assert.throws(() => advance(store, journal, { kind: "create_intent", index: 0 }), /injected/);
        assert.deepEqual(store.creatorJournal(input.operationId), journal);
        assert.equal(store.get(input.operationId).state, "running");
        db.exec("DROP TRIGGER reject_creator_update;");
        db.exec("CREATE TRIGGER reject_creator_complete BEFORE UPDATE ON operations WHEN NEW.state='completed' BEGIN SELECT RAISE(ABORT, 'injected completion error'); END;");
        const { driver } = driverFor(input);
        await assert.rejects(runOrganizationCreator(store, input, driver));
        const failed = store.creatorJournal(input.operationId);
        assert.equal(failed.finalVerified, false);
        assert.equal(failed.events.some(e => e.event.kind === "final_verified"), false);
        assert.equal(failed.events.at(-1).event.kind, "failure");
        assert.equal(store.get(input.operationId).state, "recovery_required");
        const progress = parseOrganizationOperationResponse(store.unresolvedStatus()).creatorProgress;
        assert.equal(progress.verifiedAlbumCount, input.albums.length);
        assert.equal(progress.pendingPhase, "final_verification");
      } finally { db.close(); }
    });
  });
});

test("every persisted CREATE phase survives abrupt process exit and startup recovery never retries", async () => {
  let eventCount;
  await fixture(async ({ store }) => {
    const input = plan(store), { driver } = driverFor(input);
    eventCount = (await runOrganizationCreator(store, input, driver)).events.length;
  });
  const moduleUrl = (file) => pathToFileURL(resolve("backend", "dist", file)).href;
  for (let crashAt = 1; crashAt <= eventCount; crashAt++) {
    await fixture(async ({ root, store }) => {
      const input = plan(store);
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import assert from "node:assert/strict";
        import { randomUUID } from "node:crypto";
        const { OrganizationOperations } = await import(${JSON.stringify(moduleUrl("organization-operations.js"))});
        const { runOrganizationCreator } = await import(${JSON.stringify(moduleUrl("organization-creator-runner.js"))});
        const { normalizeOrganizationCreatorIntent } = await import(${JSON.stringify(moduleUrl("organization-creator-journal.js"))});
        const store = await OrganizationOperations.open(process.argv[1]);
        const input = JSON.parse(process.argv[2]);
        const {driver} = (${driverFor.toString()})(input);
        const original = store.recordCreatorEvent.bind(store);
        let step = 0;
        store.recordCreatorEvent = (...args) => {
          const result = original(...args);
          if (++step === ${crashAt}) process.exit(91);
          return result;
        };
        await runOrganizationCreator(store, input, driver);
        process.exit(92);
      `, root, JSON.stringify(input)], { encoding: "utf8", timeout: 15000 });
      assert.equal(child.status, 91, child.stderr);
      const journal = store.creatorJournal(input.operationId);
      assert.equal(journal.events.length, crashAt);
      if (crashAt === eventCount) {
        assert.equal(store.get(input.operationId).state, "completed");
        assert.equal(journal.finalVerified, true);
        assert.equal(store.unresolved(), null);
      } else {
        assert.equal(store.get(input.operationId).state, "running");
        store.requireRecovery(input.operationId);
        assert.equal(store.get(input.operationId).state, "recovery_required");
        assert.throws(() => store.reserve("move", "other"));
        assert.throws(() => store.finish(input.operationId, "rolled_back"));
        const { driver, calls } = driverFor(input);
        await assert.rejects(runOrganizationCreator(store, input, driver));
        assert.equal(calls.some(c => ["create", "add"].includes(c)), false);
        assert.equal(store.creatorJournal(input.operationId).revision, journal.revision);
      }
    });
  }
});

test("exact plan limits are accepted, overflow/Unicode collisions are rejected", async () => {
  await fixture(async ({ store }) => {
    const input = plan(store);
    const albums = Array.from({ length: 100 }, (_, i) => ({ name: `Album ${i}`, albumId: null,
      beforeAssetIds: [], addAssetIds: Array.from({ length: 10 }, () => randomUUID()) }));
    assert.equal(normalizeOrganizationCreatorIntent({ ...input, albums }).albums.length, 100);
    const tooManyAssets = structuredClone(albums); tooManyAssets[0].addAssetIds.push(randomUUID());
    assert.throws(() => normalizeOrganizationCreatorIntent({ ...input, albums: tooManyAssets }));
    assert.throws(() => normalizeOrganizationCreatorIntent({ ...input, albums: [albums[0], { ...albums[1], name: " " }] }));
    assert.throws(() => normalizeOrganizationCreatorIntent({ ...input, albums: [
      { ...albums[0], name: "caf\u00e9" }, { ...albums[1], name: "cafe\u0301" }
    ] }));
  });
});

test("admin status exposes CREATE progress read-only and redacts malformed journal data", async () => {
  await fixture(async ({ root, store }) => {
    const config = testConfig(join(root, "mapper")), database = await openDatabase(config), app = Fastify();
    try {
      const { encryptionKey } = await registerTestAuth(app, database, config);
      registerAccessRoutes(app, database, encryptionKey);
      registerAlbumOrganizationRoutes(app, config, database, encryptionKey, store);
      const url = "/api/admin/album-organization/operation";
      assert.equal((await app.inject({ url })).statusCode, 401);
      const headers = await login(app), input = plan(store);
      const j = store.recordCreatorIntent(input);
      advance(store, j, { kind: "create_intent", index: 0 });
      const response = await app.inject({ url, headers });
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers["cache-control"], "no-store");
      assert.equal(parseOrganizationOperationResponse(response.json()).creatorProgress.pendingPhase, "create_intent");
      for (const hidden of [input.profileId, input.ownerId, input.albums[0].name, input.albums[0].addAssetIds[0], input.previewId]) {
        assert.equal(response.body.includes(hidden), false);
      }
      const db = new DatabaseSync(join(root, "organization-operations.sqlite"));
      try {
        db.prepare("UPDATE creator_events SET event_json=?").run('{"kind": /private-secret-path');
        const corrupted = await app.inject({ url, headers });
        assert.equal(corrupted.statusCode, 500);
        assert.equal(corrupted.body.includes("private-secret"), false);
        assert.match(corrupted.body, /Creator-Journal/);
      } finally { db.close(); }
    } finally { await app.close(); database.close(); }
  });
});
