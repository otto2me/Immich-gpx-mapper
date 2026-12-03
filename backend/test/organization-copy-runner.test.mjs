import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdtemp, open, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { OrganizationOperations } from "../dist/organization-operations.js";
import { runOrganizationCopyGroup } from "../dist/organization-copy-runner.js";
import { organizationFilesystemIdentityId } from "../dist/organization-directory-identity.js";

const hash = (value) => createHash("sha256").update(value).digest("hex");

test("cross-library execution is blocked before driver calls or journal writes", async () => {
  const intent = { files: [{ sourceLibraryId: "source", targetLibraryId: "target" }] };
  await assert.rejects(runOrganizationCopyGroup({}, intent, {}), {
    code: "CROSS_LIBRARY_EXECUTION_UNAVAILABLE", statusCode: 409
  });
});

async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "mapper-copy-runner-"));
  const operations = await OrganizationOperations.open(root);
  try {
    const operation = operations.reserve("move", "admin"), archiveId = randomUUID();
    operations.beginBackup(operation.id, archiveId);
    operations.recordBackupReference({ operationId: operation.id, archiveId, size: 1, sha256: hash("synthetic backup claim") });
    const files = [0, 1, 2].map(index => ({
      id: `file-${index}`, operationId: operation.id, assetId: "asset", albumIds: ["album"],
      fileKind: index ? "sidecar" : "original", direction: "forward", sourcePath: join(root, `source-${index}`),
      targetPath: join(root, `target-${index}`), sourceLibraryId: "library", targetLibraryId: "library",
      size: index + 1, sha256: hash("x".repeat(index + 1))
    }));
    // The test driver uses private Linux temp paths only, never configured media roots.
    for (const file of files) await writeFile(file.sourcePath, "x".repeat(file.size), { flag: "wx" });
    const identity = async path => {
      const info = await stat(path, { bigint: true });
      return organizationFilesystemIdentityId({ device: info.dev, inode: info.ino });
    };
    const parentId = await identity(root);
    const identities = await Promise.all(files.map(async file => ({
      stepId: file.id, sourceFileId: await identity(file.sourcePath), sourceParentId: parentId, targetParentId: parentId
    })));
    const intent = { id: "group", operationId: operation.id, planRevision: "f".repeat(64), files, identities,
      database: { id: "db", operationId: operation.id, direction: "forward", changes: files.map((file, index) => ({
        field: index ? { entity: "asset_file", id: `sidecar-${index}`, column: "path" } :
          { entity: "asset", id: "asset", column: "originalPath" }, before: file.sourcePath, after: file.targetPath
      })) } };
    let committed = false;
    const calls = [];
    const observe = async path => {
      try {
        const bytes = await readFile(path);
        return { kind: "file", size: bytes.length, sha256: hash(bytes) };
      } catch (error) {
        if (error.code === "ENOENT") return { kind: "missing" };
        throw error;
      }
    };
    const syncParent = async () => {
      const handle = await open(root, constants.O_RDONLY | constants.O_DIRECTORY);
      try { await handle.sync(); } finally { await handle.close(); }
    };
    const driver = {
      verifyPrerequisites: async () => { calls.push("gate"); },
      createTargetExclusive: async file => {
        calls.push(`create:${file.id}`);
        const handle = await open(file.targetPath, "wx", 0o600);
        try { return { targetFileId: await identity(file.targetPath) }; } finally { await handle.close(); }
      },
      copyAndSyncTarget: async file => {
        calls.push(`copy:${file.id}`);
        // Test driver has no concurrent writers; production requires pinned handles and identity checks.
        await copyFile(file.sourcePath, file.targetPath);
        const handle = await open(file.targetPath, "r+");
        try { await handle.sync(); } finally { await handle.close(); }
        await syncParent();
        return { targetSynced: true, directorySynced: true };
      },
      observeFile: async file => {
        calls.push(`observe:${file.id}`);
        const source = await observe(file.sourcePath), target = await observe(file.targetPath);
        return { fileId: file.id, source, target,
          sourceFileId: source.kind === "missing" ? null : await identity(file.sourcePath),
          targetFileId: await identity(file.targetPath), sourceParentId: parentId, targetParentId: parentId };
      },
      observeDatabase: async input => {
        calls.push("database-read");
        return input.database.changes.map(change => ({ field: change.field,
          result: { kind: "value", value: committed ? change.after : change.before } }));
      },
      commitDatabase: async () => {
        calls.push("commit");
        for (const file of files) {
          assert.equal((await observe(file.sourcePath)).kind, "file");
          assert.deepEqual(await observe(file.targetPath), await observe(file.sourcePath));
        }
        assert.equal(operations.copyGroup(operation.id, intent.id).phase, "database_intent");
        committed = true;
      },
      removeSource: async (file, evidence) => {
        calls.push(`remove:${file.id}`);
        assert.equal(committed, true);
        assert.equal(operations.copyGroup(operation.id, intent.id).files.find(item => item.id === file.id).phase, "source_remove_intent");
        assert.equal(evidence.sourceFileId, await identity(file.sourcePath));
        await unlink(file.sourcePath);
        await syncParent();
        return { directorySynced: true };
      }
    };
    await run({ root, operations, operation, intent, driver, calls, observe, isCommitted: () => committed });
  } finally { operations.close(); await rm(root, { recursive: true, force: true }); }
}

test("internal runner sequences real isolated copies around a simulated DB commit and retains operation lock", {
  skip: process.platform !== "linux"
}, async () => {
  await fixture(async ({ operations, operation, intent, driver, observe, calls }) => {
    const result = await runOrganizationCopyGroup(operations, intent, driver);
    assert.equal(result.phase, "files_complete");
    assert.equal(result.events.length, 17);
    for (const file of intent.files) {
      assert.equal((await observe(file.sourcePath)).kind, "missing");
      assert.equal((await observe(file.targetPath)).sha256, file.sha256);
    }
    assert.ok(calls.indexOf("commit") < calls.indexOf("remove:file-0"));
    assert.ok(calls.indexOf("copy:file-2") < calls.indexOf("commit"));
    assert.throws(() => operations.finish(operation.id, "completed"), /Abschlussprüfung/);
    const before = [...calls];
    await assert.rejects(runOrganizationCopyGroup(operations, intent, driver), { statusCode: 409 });
    assert.deepEqual(calls, [...before, "gate"]);
  });
});

test("a failed prerequisite or already aborted run performs no file creation or journal mutation", {
  skip: process.platform !== "linux"
}, async () => {
  await fixture(async ({ operations, operation, intent, driver, calls }) => {
    await assert.rejects(runOrganizationCopyGroup(operations, intent, {
      ...driver, verifyPrerequisites: async () => { throw new Error("maintenance not confirmed"); }
    }), /maintenance/);
    assert.equal(operations.copyGroup(operation.id, intent.id), null);
    await assert.rejects(runOrganizationCopyGroup(operations, intent, driver, AbortSignal.abort(new Error("cancelled"))), /cancelled/);
    assert.deepEqual(calls, []);
  });
});

test("target policies require adapter approval before any driver call or mutation", {
  skip: process.platform !== "linux"
}, async () => {
  for (const policy of ["target-shared-users-immich-v1", "target-parent-scoped-users-immich-v1", "target-directory-inherited-v1"]) {
  await fixture(async ({ operations, operation, intent, driver, calls, observe }) => {
    const shared = { ...intent, permissionPolicy: policy };
    await assert.rejects(runOrganizationCopyGroup(operations, shared, driver),
      { code: "TARGET_PERMISSION_ADAPTER_REQUIRED", statusCode: 409 });
    assert.deepEqual(calls, []);
    assert.equal(operations.copyGroup(operation.id, intent.id), null);
    assert.equal(operations.get(operation.id).state, "running");
    for (const file of intent.files) {
      assert.equal((await observe(file.sourcePath)).kind, "file");
      assert.equal((await observe(file.targetPath)).kind, "missing");
    }
  });
  }
});
test("all external failure boundaries retain recovery, original error and no premature source removal", {
  skip: process.platform !== "linux"
}, async () => {
  for (const method of ["createTargetExclusive", "copyAndSyncTarget", "observeFile", "observeDatabase", "commitDatabase", "removeSource"]) {
    for (const when of ["before", "after"]) await fixture(async ({ operations, operation, intent, driver, observe, calls }) => {
      const original = driver[method];
      let failed = false;
      driver[method] = async (...args) => {
        if (!failed) {
          failed = true;
          if (when === "after") await original(...args);
          throw new Error(`synthetic ${method} ${when}`);
        }
        return original(...args);
      };
      await assert.rejects(runOrganizationCopyGroup(operations, intent, driver), error => {
        assert.match(error.message, /benötigt Recovery/);
        assert.match(error.cause.message, new RegExp(`synthetic ${method} ${when}`));
        return true;
      });
      const group = operations.copyGroup(operation.id, intent.id);
      assert.equal(group.failureCode, "COPY_EXECUTION_FAILED");
      assert.equal(operations.unresolved().state, "recovery_required");
      if (method !== "removeSource") {
        assert.ok(!calls.some(call => call.startsWith("remove:")));
        for (const file of intent.files) assert.equal((await observe(file.sourcePath)).kind, "file");
      }
      assert.throws(() => operations.finish(operation.id, "completed"), /Abschlussprüfung/);
    });
  }
});

test("target collision, replacement identity, corrupt bytes and lying DB commit never reach source deletion", {
  skip: process.platform !== "linux"
}, async () => {
  for (const fault of ["occupied", "identity", "bytes", "database"]) await fixture(async context => {
    const { operations, operation, intent, driver, calls, observe } = context;
    if (fault === "occupied") await writeFile(intent.files[0].targetPath, "unrelated", { flag: "wx" });
    if (fault === "identity" || fault === "bytes") {
      const original = driver.observeFile;
      driver.observeFile = async (...args) => {
        const evidence = await original(...args);
        if (fault === "identity") evidence.targetFileId = "9".repeat(64);
        else evidence.target.sha256 = "9".repeat(64);
        return evidence;
      };
    }
    if (fault === "database") driver.commitDatabase = async () => { calls.push("commit-no-change"); };
    await assert.rejects(runOrganizationCopyGroup(operations, intent, driver), /benötigt Recovery/);
    assert.ok(!calls.some(call => call.startsWith("remove:")));
    for (const file of intent.files) assert.equal((await observe(file.sourcePath)).kind, "file");
    assert.equal(operations.copyGroup(operation.id, intent.id).failureCode, "COPY_EXECUTION_FAILED");
    if (fault === "occupied") assert.equal(await readFile(intent.files[0].targetPath, "utf8"), "unrelated");
  });
});

test("abort after creating a target is journalled explicitly and a later attempt cannot blindly resume", {
  skip: process.platform !== "linux"
}, async () => {
  await fixture(async ({ operations, operation, intent, driver, calls }) => {
    const controller = new AbortController(), original = driver.createTargetExclusive;
    driver.createTargetExclusive = async (...args) => {
      const result = await original(...args);
      controller.abort(new Error("synthetic cancel"));
      return result;
    };
    await assert.rejects(runOrganizationCopyGroup(operations, intent, driver, controller.signal), /benötigt Recovery/);
    const group = operations.copyGroup(operation.id, intent.id);
    assert.equal(group.failureCode, "COPY_ABORTED");
    assert.equal(group.files[0].phase, "target_created");
    assert.ok(!calls.some(call => call.startsWith("copy:")));
    await assert.rejects(runOrganizationCopyGroup(operations, intent, driver), { statusCode: 409 });
  });
});

test("changed maintenance or operation state stops before mutation and journal failures are not hidden", {
  skip: process.platform !== "linux"
}, async () => {
  await fixture(async ({ operations, operation, intent, driver, calls }) => {
    let checks = 0;
    driver.verifyPrerequisites = async () => {
      if (++checks === 2) throw new Error("maintenance ended");
    };
    await assert.rejects(runOrganizationCopyGroup(operations, intent, driver), /benötigt Recovery/);
    assert.equal(operations.unresolved().state, "recovery_required");
    assert.ok(!calls.some(call => call.startsWith("create:")));
  });
  await fixture(async ({ operations, operation, intent, driver, calls }) => {
    let checks = 0;
    driver.verifyPrerequisites = async () => {
      if (++checks === 2) operations.requireRecovery(operation.id);
    };
    await assert.rejects(runOrganizationCopyGroup(operations, intent, driver), /benötigt Recovery/);
    assert.ok(!calls.some(call => call.startsWith("create:")));
  });
  await fixture(async ({ operations, intent, driver }) => {
    driver.copyAndSyncTarget = async () => { throw new Error("external copy failed"); };
    const original = operations.recordCopyEvent.bind(operations);
    operations.recordCopyEvent = (...args) => {
      if (args[3].kind === "failure") throw new Error("journal disk full");
      return original(...args);
    };
    await assert.rejects(runOrganizationCopyGroup(operations, intent, driver), error => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.errors[0].message, "external copy failed");
      assert.equal(error.errors[1].message, "journal disk full");
      return true;
    });
  });
});
