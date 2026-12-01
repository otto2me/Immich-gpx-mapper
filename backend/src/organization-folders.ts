import { constants } from "node:fs";
import { open, opendir, type FileHandle } from "node:fs/promises";
import { posix } from "node:path";
import { inspectOrganizationCapacity } from "./organization-capacity.js";
import { linuxMountId } from "./organization-linux-filesystem.js";
import { observeOrganizationTargetNames, type TargetNameObservation } from "./organization-target-observation.js";

export type OrganizationRoot = { id: string; label: string; path: string };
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
        posix.normalize(item.path) !== item.path || item.path.endsWith("/")) {
      throw new Error("Ungültige oder doppelte Ordnerfreigabe in ORGANIZATION_ROOTS");
    }
    ids.add(item.id);
    return { id: item.id, label: item.label, path: item.path };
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

export async function observeOrganizationFolderTargets(
  roots: readonly OrganizationRoot[], rootId: unknown, segments: unknown, names: readonly string[]
): Promise<TargetNameObservation[]> {
  return withOrganizationFolder(roots, rootId, segments, async (directory) =>
    observeOrganizationTargetNames(directory, names));
}
