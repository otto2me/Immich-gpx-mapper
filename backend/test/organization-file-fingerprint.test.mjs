import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assessFileEvidence } from "../dist/organization-file-evidence.js";
import { fingerprintOrganizationFile } from "../dist/organization-file-fingerprint.js";

const digest = (data) => createHash("sha256").update(data).digest("hex");

test("fingerprints regular files including empty and multi-chunk files without changing file position", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-fingerprint-"));
  const path = join(root, "fixture");
  try {
    for (const data of [Buffer.alloc(0), Buffer.alloc(2 * 1024 * 1024 + 17, 0xa5)]) {
      await writeFile(path, data);
      const handle = await open(path, "r");
      try {
        if (data.length) await handle.read(Buffer.alloc(3), 0, 3, null);
        const fingerprint = await fingerprintOrganizationFile(handle);
        assert.deepEqual(fingerprint, { kind: "file", size: data.length, sha256: digest(data) });
        assert.equal(assessFileEvidence({ state: "intent", size: data.length, sha256: digest(data) },
          fingerprint, { kind: "missing" }).pattern, "source_only");
        if (data.length) {
          const next = Buffer.alloc(1);
          assert.equal((await handle.read(next, 0, 1, null)).bytesRead, 1);
          assert.equal(next[0], data[3]);
        }
      } finally { await handle.close(); }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects mutations, truncation, cancellation and unavailable handles", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-fingerprint-"));
  const path = join(root, "fixture");
  const data = Buffer.alloc(2 * 1024 * 1024, 0x31);
  await writeFile(path, data);
  const handle = await open(path, "r");
  const writer = await open(path, "r+");
  try {
    let injected = false;
    const changing = {
      stat: (...args) => handle.stat(...args),
      read: async (...args) => {
        const result = await handle.read(...args);
        if (!injected) {
          injected = true;
          await writer.write(Buffer.from("x"), 0, 1, 0);
          await writer.utimes(0, 0);
        }
        return result;
      }
    };
    await assert.rejects(fingerprintOrganizationFile(changing), /verändert/);
    await writeFile(path, data);
    injected = false;
    const truncated = {
      stat: (...args) => handle.stat(...args),
      read: async (...args) => {
        const result = await handle.read(...args);
        if (!injected) {
          injected = true;
          await writer.truncate(0);
        }
        return result;
      }
    };
    await assert.rejects(fingerprintOrganizationFile(truncated), /verkürzt|verändert/);
    await writeFile(path, data);
    const controller = new AbortController();
    const cancelled = {
      stat: (...args) => handle.stat(...args),
      read: async (...args) => {
        const result = await handle.read(...args);
        controller.abort(new Error("synthetic cancellation"));
        return result;
      }
    };
    await assert.rejects(fingerprintOrganizationFile(cancelled, controller.signal), /synthetic cancellation/);
    await assert.rejects(fingerprintOrganizationFile(handle, controller.signal), /synthetic cancellation/);
    if (process.platform !== "win32") {
      const directory = await open(root, "r");
      try { await assert.rejects(fingerprintOrganizationFile(directory), /reguläre Datei/); }
      finally { await directory.close(); }
    }
    await handle.close();
    await assert.rejects(fingerprintOrganizationFile(handle), /closed|EBADF/i);
  } finally {
    await writer.close();
    await handle.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects unsupported file sizes before reading", async () => {
  let reads = 0;
  const handle = {
    stat: async () => ({ isFile: () => true, size: BigInt(Number.MAX_SAFE_INTEGER) + 1n }),
    read: async () => { reads++; throw new Error("unexpected read"); }
  };
  await assert.rejects(fingerprintOrganizationFile(handle), /Dateigröße/);
  assert.equal(reads, 0);
});

test("enforces the read budget before reading file content", async () => {
  let reads = 0;
  const handle = {
    stat: async () => ({ isFile: () => true, size: 3n }),
    read: async () => { reads++; throw new Error("unexpected read"); }
  };
  await assert.rejects(fingerprintOrganizationFile(handle, undefined, 2), { statusCode: 422 });
  for (const limit of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(fingerprintOrganizationFile(handle, undefined, limit), /Lesegrenze/);
  }
  assert.equal(reads, 0);
});

test("handles short reads and detects a zero-length file changed during inspection", async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-file-fingerprint-"));
  const path = join(root, "fixture");
  await writeFile(path, "synthetic");
  const handle = await open(path, "r");
  try {
    const shortReads = {
      stat: (...args) => handle.stat(...args),
      read: (buffer, offset, length, position) => handle.read(buffer, offset, Math.min(1, length), position)
    };
    assert.deepEqual(await fingerprintOrganizationFile(shortReads),
      { kind: "file", size: 9, sha256: digest("synthetic") });
    await writeFile(path, "");
    let stats = 0;
    const changedEmpty = {
      stat: async (...args) => {
        if (++stats === 2) await writeFile(path, "x");
        return handle.stat(...args);
      },
      read: () => { throw new Error("empty file must not be read"); }
    };
    await assert.rejects(fingerprintOrganizationFile(changedEmpty), /verändert/);
  } finally { await handle.close(); await rm(root, { recursive: true, force: true }); }
});
