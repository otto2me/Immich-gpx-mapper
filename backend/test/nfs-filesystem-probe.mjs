import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, mkdir, open, readdir, readFile, rmdir, statfs, unlink } from "node:fs/promises";
import { join } from "node:path";

const root = "/synthetic-nfs";
if (process.env.MAPPER_NFS_SYNTHETIC_PROBE !== "1" || process.platform !== "linux" ||
    (await statfs(root)).type !== 0x6969) {
  throw new Error("Nur für ausdrücklich freigegebene synthetische Tests auf einem NFS-Testmount");
}

const name = `mapper-nfs-probe-${randomUUID()}`;
const directory = join(root, name);
const allowSharedFixture = process.env.MAPPER_NFS_SHARED_SYNTHETIC_FIXTURE === "1";
const expected = Buffer.from(`synthetic fixture ${randomUUID()}`, "utf8");
const collision = Buffer.from(`synthetic collision ${randomUUID()}`, "utf8");
await mkdir(directory, { mode: 0o700 });
console.log(`Künstlicher Testunterordner: ${name}`);

const dir = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
try {
  const info = await dir.stat();
  if (!info.isDirectory()) throw new Error("Testverzeichnis ist kein Verzeichnis");
  if (info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
    if (!allowSharedFixture) {
      throw new Error("Testverzeichnis hat unerwartete Eigentümer oder Rechte");
    }
    console.log("Testverzeichnis ist nicht privat; nur künstliche, nicht vertrauliche Daten verwenden.");
  }
  const path = (entry) => `/proc/self/fd/${dir.fd}/${entry}`;
  const first = await open(path("first"), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    await first.writeFile(expected);
    await first.sync();
  } finally { await first.close(); }
  await dir.sync();
  await assert.rejects(open(path("first"), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600),
    (error) => error.code === "EEXIST");
  const second = await open(path("second"), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    await second.writeFile(collision);
    await second.sync();
  } finally { await second.close(); }
  await dir.sync();
  await assert.rejects(link(path("first"), path("second")), (error) => error.code === "EEXIST");
  assert.deepEqual(await readFile(path("first")), expected);
  assert.deepEqual(await readFile(path("second")), collision);
  await link(path("first"), path("published"));
  await dir.sync();
  await unlink(path("first"));
  await dir.sync();
  assert.deepEqual(await readFile(path("published")), expected);
  assert.deepEqual(await readFile(path("second")), collision);
  assert.deepEqual((await readdir(path("."))).sort(), ["published", "second"]);
  const current = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const snapshot = await current.stat({ bigint: true });
    const original = await dir.stat({ bigint: true });
    if (snapshot.dev !== original.dev || snapshot.ino !== original.ino) {
      throw new Error("Testverzeichnis wurde ausgetauscht");
    }
  } finally { await current.close(); }
  await unlink(path("published"));
  await unlink(path("second"));
  await dir.sync();
  assert.deepEqual(await readdir(path(".")), []);
} catch (error) {
  throw new Error(`NFS-Test fehlgeschlagen; Testunterordner ${name} bleibt zur Prüfung erhalten`, { cause: error });
} finally {
  await dir.close();
}
await rmdir(directory);
console.log("NFS-Test: exklusive Anlage, Kollision, Link, Sync und gezielte Bereinigung erfolgreich.");
