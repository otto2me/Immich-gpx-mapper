import assert from "node:assert/strict";
import { mkdtemp, open, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assessOrganizationCapacity, inspectOrganizationCapacity } from "../dist/organization-capacity.js";

test("compares exact byte counts without rounding or number overflow", () => {
  const available = 4096n * 10000000000000n;
  assert.deepEqual(assessOrganizationCapacity(4096n, 10000000000000n, available),
    { availableBytes: available, requiredBytes: available, sufficient: true });
  assert.equal(assessOrganizationCapacity(4096n, 10000000000000n, available + 1n).sufficient, false);
  assert.deepEqual(assessOrganizationCapacity(4096n, 0n, 0n),
    { availableBytes: 0n, requiredBytes: 0n, sufficient: true });
  for (const args of [[0n, 1n, 1n], [-1n, 1n, 1n], [1n, -1n, 1n], [1n, 1n, -1n],
    [1, 1n, 1n], [1n, 1, 1n], [1n, 1n, 1]]) {
    assert.throws(() => assessOrganizationCapacity(...args), /Kapazität/);
  }
});

test("reads capacity of an already opened Linux directory without writing", {
  skip: process.platform !== "linux"
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-capacity-"));
  const path = join(root, "fixture");
  await writeFile(path, "synthetic");
  const directory = await open(root, "r");
  const file = await open(path, "r");
  try {
    const result = await inspectOrganizationCapacity(directory, 0n);
    assert.ok(result.availableBytes >= 0n);
    assert.equal(result.requiredBytes, 0n);
    assert.equal(result.sufficient, true);
    assert.equal((await inspectOrganizationCapacity(directory, 1n << 256n)).sufficient, false);
    assert.deepEqual(await readdir(root), ["fixture"]);
    assert.equal(await readFile(path, "utf8"), "synthetic");
    await assert.rejects(inspectOrganizationCapacity(file, 0n), /Verzeichnis/);
    await assert.rejects(inspectOrganizationCapacity(directory, -1n), /Speicherbedarf/);
    await directory.close();
    await assert.rejects(inspectOrganizationCapacity(directory, 0n), /closed|EBADF/i);
  } finally {
    await file.close();
    await directory.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("does not claim capacity is available on unsupported platforms", {
  skip: process.platform === "linux"
}, async () => {
  await assert.rejects(inspectOrganizationCapacity(null, 0n), /Linux/);
});

test("refuses an unlinked directory", { skip: process.platform !== "linux" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mapper-capacity-unlinked-"));
  const directory = await open(root, "r");
  try {
    await rm(root, { recursive: true });
    await assert.rejects(inspectOrganizationCapacity(directory, 0n), /zugängliches Verzeichnis/);
  } finally { await directory.close(); await rm(root, { recursive: true, force: true }); }
});
