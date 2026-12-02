import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { lstat, open, opendir, type FileHandle } from "node:fs/promises";
import { posix } from "node:path";
import { inspectOrganizationCapacity } from "./organization-capacity.js";
import { compareOrganizationDirectoryIdentities, inspectOrganizationDirectoryIdentity, type OrganizationDirectoryIdentity } from "./organization-directory-identity.js";
import { linuxMountId } from "./organization-linux-filesystem.js";
import { observeOrganizationTargetNames, type TargetNameObservation } from "./organization-target-observation.js";
import { fingerprintOrganizationFile } from "./organization-file-fingerprint.js";
import { sameFileSnapshot } from "./organization-file-snapshot.js";

export type OrganizationRoot = { id: string; label: string; path: string; capacityPoolId?: string };
export type FolderEntry = { name: string; available: boolean; reason: "unreadable" | "mount" | null };
export type FolderListing = { rootId: string; segments: string[]; entries: FolderEntry[] };

function failure(message: string, statusCode: number, cause?: unknown): Error {
  return Object.assign(new Error(message, { cause }), { statusCode });
}

export function parseOrganizationRoots(value: string | undefined): OrganizationRoot[] {
  if (value === undefined || value === "") return [];
  let parsed: unknown;
  try { parsed = JSON.parse(value); }
  catch (error) { throw new Error("ORGANIZATION_ROOTS muss ein JSON-Array sein", { cause: error }); }
  if (!Array.isArray(parsed) || parsed.length > 32) throw new Error("ORGANIZATION_ROOTS muss ein JSON-Array mit höchstens 32 Einträgen sein");
  const ids = new Set<string>();
  return parsed.map((item: unknown) => {
    if (!item || typeof item !== "object" || !("id" in item) || !("label" in item) || !("path" in item) ||
        typeof item.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) || ids.has(item.id) ||
        typeof item.label !== "string" || !item.label.trim() || item.label.length > 128 ||
        typeof item.path !== "string" || !posix.isAbsolute(item.path) || item.path.includes("\0") ||
        posix.normalize(item.path) !== item.path || item.path.endsWith("/") ||
        ("capacityPoolId" in item && (typeof item.capacityPoolId !== "string" ||
          !/^[a-zA-Z0-9_-]{1,64}$/.test(item.capacityPoolId)))) {
      throw new Error("Ungültige oder doppelte Ordnerfreigabe in ORGANIZATION_ROOTS");
    }
    ids.add(item.id);
    return { id: item.id, label: item.label, path: item.path,
      ...("capacityPoolId" in item && typeof item.capacityPoolId === "string" ? { capacityPoolId: item.capacityPoolId } : {}) };
  });
}

function validSegment(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value !== "." && value !== ".." &&
    !value.includes("/") && !value.includes("\0");
}

function code(error: unknown): string | undefined {
  return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;
}

const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
// Linux O_PATH pins the inode without opening a potentially substituted device or FIFO.
const linuxPathFlag = 0o10000000;

async function withOrganizationFolder<T>(
  roots: readonly OrganizationRoot[], rootId: unknown, segments: unknown,
  use: (directory: FileHandle, rootId: string, segments: string[]) => Promise<T>
): Promise<T> {
  if (typeof rootId !== "string" || !Array.isArray(segments) || segments.length > 64 || !segments.every(validSegment)) {
    throw failure("Ungültige Ordnerauswahl", 400);
  }
  const root = roots.find((item) => item.id === rootId);
  if (!root) throw failure("Ordnerfreigabe nicht gefunden", 404);
  if (process.platform !== "linux") throw failure("Ordnerbrowser benötigt Linux", 503);
  const handles: FileHandle[] = [];
  try {
    const rootHandle = await open(root.path, directoryFlags);
    handles.push(rootHandle);
    const rootMount = await linuxMountId(rootHandle);
    let current = rootHandle;
    for (const segment of segments) {
      const child = await open(`/proc/self/fd/${current.fd}/${segment}`, directoryFlags);
      handles.push(child);
      if (await linuxMountId(child) !== rootMount) throw failure("Mount-Grenze darf nicht überschritten werden", 403);
      current = child;
    }
    return await use(current, rootId, segments);
  } catch (error) {
    if (error instanceof Error && "statusCode" in error) throw error;
    throw failure("Ordner konnte nicht sicher gelesen werden", 503, error);
  } finally {
    for (const handle of handles.reverse()) await handle.close();
  }
}

export async function listOrganizationFolders(
  roots: readonly OrganizationRoot[], rootId: unknown, segments: unknown
): Promise<FolderListing> {
  return withOrganizationFolder(roots, rootId, segments, async (current, selectedRootId, selectedSegments) => {
    const rootMount = await linuxMountId(current);
    const directory = await opendir(`/proc/self/fd/${current.fd}`);
    const entries: FolderEntry[] = [];
    let count = 0;
    for await (const entry of directory) {
      if (++count > 1000) throw failure("Verzeichnis enthält mehr als 1000 Einträge", 422);
      if (!entry.isDirectory()) continue;
      if (!validSegment(entry.name)) throw failure("Verzeichnis enthält einen ungültigen Namen", 422);
      let child: FileHandle;
      try {
        child = await open(`/proc/self/fd/${current.fd}/${entry.name}`, directoryFlags);
      } catch (error) {
        if (code(error) === "EACCES" || code(error) === "EPERM") {
          entries.push({ name: entry.name, available: false, reason: "unreadable" });
          continue;
        }
        throw error;
      }
      try {
        const sameMount = await linuxMountId(child) === rootMount;
        entries.push({ name: entry.name, available: sameMount, reason: sameMount ? null : "mount" });
      } finally { await child.close(); }
    }
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    return { rootId: selectedRootId, segments: selectedSegments, entries };
  });
}

export async function getOrganizationFolderCapacity(
  roots: readonly OrganizationRoot[], rootId: unknown, segments: unknown
): Promise<{ rootId: string; segments: string[]; availableBytes: string }> {
  return withOrganizationFolder(roots, rootId, segments, async (directory, selectedRootId, selectedSegments) => {
    const capacity = await inspectOrganizationCapacity(directory, 0n);
    return { rootId: selectedRootId, segments: selectedSegments, availableBytes: capacity.availableBytes.toString() };
  });
}

export async function inspectOrganizationPreviewFolder(
  roots: readonly OrganizationRoot[], rootId: string, segments: readonly string[]
): Promise<{ identity: OrganizationDirectoryIdentity; availableBytes: string; capacityPoolId?: string }> {
  return withOrganizationFolder(roots, rootId, [...segments], async (directory) => {
    const before = await inspectOrganizationDirectoryIdentity(directory);
    const capacity = await inspectOrganizationCapacity(directory, 0n);
    const identity = await inspectOrganizationDirectoryIdentity(directory);
    if (compareOrganizationDirectoryIdentities(before, identity) !== "matching_identity" ||
        before.mountId !== identity.mountId) throw new Error("Vorschau-Zielverzeichnis wurde verändert");
    const root = roots.find((item) => item.id === rootId);
    if (!root) throw new Error("Vorschau-Ordnerfreigabe fehlt");
    return { identity, availableBytes: capacity.availableBytes.toString(),
      ...(root.capacityPoolId !== undefined ? {
        capacityPoolId: createHash("sha256").update(`capacity-pool:${root.capacityPoolId}`).digest("hex")
      } : {}) };
  });
}

export async function observeOrganizationFolderTargets(
  roots: readonly OrganizationRoot[], rootId: unknown, segments: unknown, names: readonly string[]
): Promise<TargetNameObservation[]> {
  return withOrganizationFolder(roots, rootId, segments, async (directory) =>
    observeOrganizationTargetNames(directory, names));
}

export async function inspectOrganizationFolderTargets(
  roots: readonly OrganizationRoot[], rootId: unknown, segments: unknown, names: readonly string[]
): Promise<{ identity: OrganizationDirectoryIdentity; names: TargetNameObservation[] }> {
  return withOrganizationFolder(roots, rootId, segments, async (directory) => {
    const before = await inspectOrganizationDirectoryIdentity(directory);
    const observations = await observeOrganizationTargetNames(directory, names);
    const after = await inspectOrganizationDirectoryIdentity(directory);
    if (compareOrganizationDirectoryIdentities(before, after) !== "matching_identity" ||
        before.mountId !== after.mountId) throw new Error("Zielverzeichnis wurde während der Prüfung verändert");
    return { identity: after, names: observations };
  });
}

export async function fingerprintOrganizationFolderFile(
  roots: readonly OrganizationRoot[], rootId: unknown, segments: unknown, name: unknown, signal?: AbortSignal,
  maxBytes?: number
): Promise<{ kind: "file"; size: number; sha256: string }> {
  const { fingerprint } = await inspectOrganizationFolderFile(roots, rootId, segments, name, signal, maxBytes);
  return fingerprint;
}

export async function inspectOrganizationFolderFile(
  roots: readonly OrganizationRoot[], rootId: unknown, segments: unknown, name: unknown, signal?: AbortSignal,
  maxBytes?: number
): Promise<{
  fingerprint: { kind: "file"; size: number; sha256: string };
  identity: { device: bigint; inode: bigint };
  parentIdentity: { device: bigint; inode: bigint };
}> {
  if (!validSegment(name)) throw failure("Ungültiger Quelldateiname", 400);
  return withOrganizationFolder(roots, rootId, segments, async (directory) => {
    signal?.throwIfAborted();
    const path = `/proc/self/fd/${directory.fd}/${name}`;
    const directoryBefore = await directory.stat({ bigint: true });
    const mount = await linuxMountId(directory);
    const before = await lstat(path, { bigint: true });
    if (!before.isFile() || before.nlink === 0n) throw new Error("Quelldatei ist keine zugängliche reguläre Datei");
    const pinned = await open(path, linuxPathFlag | constants.O_NOFOLLOW);
    try {
      const pinnedStat = await pinned.stat({ bigint: true });
      if (!pinnedStat.isFile() || pinnedStat.nlink === 0n || !sameFileSnapshot(before, pinnedStat) ||
          await linuxMountId(pinned) !== mount) throw new Error("Quelldatei oder Mount wurde verändert");
      const file = await open(`/proc/self/fd/${pinned.fd}`, constants.O_RDONLY | constants.O_NONBLOCK);
      try {
        const opened = await file.stat({ bigint: true });
        if (opened.nlink === 0n || !sameFileSnapshot(pinnedStat, opened) ||
            await linuxMountId(file) !== mount) throw new Error("Quelldatei oder Mount wurde verändert");
        const fingerprint = await fingerprintOrganizationFile(file, signal, maxBytes);
        const after = await lstat(path, { bigint: true });
        const fileAfter = await file.stat({ bigint: true });
        const directoryAfter = await directory.stat({ bigint: true });
        if (after.nlink === 0n || fileAfter.nlink === 0n || !sameFileSnapshot(opened, fileAfter) ||
            !sameFileSnapshot(fileAfter, after) ||
            !directoryAfter.isDirectory() || directoryAfter.nlink === 0n ||
            directoryBefore.dev !== directoryAfter.dev || directoryBefore.ino !== directoryAfter.ino ||
            directoryBefore.mtimeNs !== directoryAfter.mtimeNs || directoryBefore.ctimeNs !== directoryAfter.ctimeNs ||
            mount !== await linuxMountId(directory) || mount !== await linuxMountId(file)) {
          throw new Error("Quelldatei oder Verzeichnis wurde während der Prüfung verändert");
        }
        signal?.throwIfAborted();
        return { fingerprint, identity: { device: fileAfter.dev, inode: fileAfter.ino },
          parentIdentity: { device: directoryAfter.dev, inode: directoryAfter.ino } };
      } finally { await file.close(); }
    } finally { await pinned.close(); }
  });
}
