import { createHash } from "node:crypto";
import type { AppConfig } from "./config.js";
import { immichFetch } from "./immich-client.js";
import { isOrganizationUuid } from "./organization-album-snapshot.js";
import { isCanonicalOrganizationAbsolutePath } from "./organization-source-paths.js";

export type CreatorLibraryRoot = { id: string; label: string; libraryId: string; ownerId: string; path: string };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const segment = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 255 && value !== "." && value !== ".." &&
  !value.includes("/") && !/[\u0000-\u001f\u007f]/.test(value);
function fail(message: string, statusCode = 502): never {
  throw Object.assign(new Error(message), { statusCode });
}
async function read(config: AppConfig, key: string, path: string, signal: AbortSignal, body?: unknown): Promise<unknown> {
  const response = await immichFetch(config, path, key, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  });
  try { return await response.json(); }
  catch (cause) { throw Object.assign(new Error("Ungültige Immich-Antwort für Creator-Ordner", { cause }), { statusCode: 502 }); }
}

export async function collectCreatorLibraryRoots(
  config: AppConfig, key: string, signal: AbortSignal, catalogKey = key
): Promise<CreatorLibraryRoot[]> {
  const user = await read(config, key, "users/me", signal);
  if (!record(user) || !isOrganizationUuid(user.id)) fail("Ungültige persönliche Immich-Identität");
  let libraries: unknown;
  try { libraries = await read(config, catalogKey, "libraries", signal); }
  catch (error) {
    if (record(error) && [401, 403].includes(Number(error.upstreamStatus))) {
      fail("Der Bibliothekskatalog benötigt den persönlichen Key eines Immich-Administrators mit library.read", 403);
    }
    throw error;
  }
  if (!Array.isArray(libraries) || libraries.length > 1000) fail("Ungültige Immich-Bibliotheksliste");
  const roots: CreatorLibraryRoot[] = [];
  const ids = new Set<string>();
  for (const library of libraries) {
    if (!record(library) || !isOrganizationUuid(library.id) || ids.has(library.id) ||
        !isOrganizationUuid(library.ownerId) || !Array.isArray(library.importPaths) ||
        !library.importPaths.every(isCanonicalOrganizationAbsolutePath)) fail("Ungültige Immich-Bibliotheksdaten");
    ids.add(library.id);
    if (library.ownerId !== user.id) continue;
    for (const path of library.importPaths) {
      if (path.length > 128 || /[\u0000-\u001f\u007f]/.test(path)) fail("Immich-Bibliothekspfad kann nicht angezeigt werden", 422);
      if (roots.some((root) => root.path === path)) fail("Mehrere eigene Bibliotheken verwenden denselben Importpfad", 409);
      const id = `immich_${createHash("sha256").update(JSON.stringify([library.id, path])).digest("hex").slice(0, 32)}`;
      roots.push({ id, label: path, libraryId: library.id, ownerId: user.id, path });
    }
  }
  if (roots.length > 32) fail("Mehr als 32 Immich-Importpfade sind nicht unterstützt", 422);
  return roots.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export async function* searchCreatorFolderAssets(
  config: AppConfig, key: string, root: { path: string; libraryId: string; ownerId: string }, signal: AbortSignal,
  includeSubfolders = true
): AsyncGenerator<Record<string, unknown> & { id: string; originalPath: string }> {
  const directory = root.path, ids = new Set<string>();
  const escapedDirectory = directory.replace(/[\\%_]/g, "\\$&");
  for (const visibility of ["timeline", "archive"]) {
    let cursor: string | undefined;
    const cursors = new Set<string>();
    for (let page = 1; page <= 101; page++) {
      const data = await read(config, key, "search/metadata", signal, {
        size: 1000, withExif: false,
        filter: { libraryId: { eq: root.libraryId },
          originalPath: { startsWith: `${directory}/`, ...(!includeSubfolders ? { notLike: `${escapedDirectory}/%/%` } : {}) },
          visibility: { eq: visibility } },
        ...(cursor === undefined ? {} : { cursor })
      });
      if (!record(data) || !record(data.assets) || !Array.isArray(data.assets.items) ||
          data.assets.items.length > 1000 || data.assets.count !== data.assets.items.length ||
          data.assets.total !== data.assets.items.length ||
          data.assets.nextPage !== null ||
          !(data.assets.nextCursor === null || typeof data.assets.nextCursor === "string" &&
            data.assets.nextCursor.length > 0 && data.assets.nextCursor.length <= 4096 && !cursors.has(data.assets.nextCursor))) {
        fail("Unvollständige Immich-Assetsuche für Creator-Ordner");
      }
      for (const asset of data.assets.items) {
        if (!record(asset) || !isOrganizationUuid(asset.id) || ids.has(asset.id) ||
            !isOrganizationUuid(asset.ownerId) || typeof asset.originalPath !== "string" ||
            !(asset.libraryId === null || isOrganizationUuid(asset.libraryId))) fail("Ungültige Immich-Assetdaten");
        ids.add(asset.id);
        if (ids.size > 100_000) fail("Albumauswahl überschreitet 100000 Assets im ausgewählten Ordner", 422);
        if (asset.ownerId !== root.ownerId || asset.libraryId !== root.libraryId) continue;
        if (!isCanonicalOrganizationAbsolutePath(asset.originalPath)) fail("Ungültiger externer Immich-Assetpfad");
        if (!asset.originalPath.startsWith(`${directory}/`)) continue;
        const relative = asset.originalPath.slice(directory.length + 1).split("/");
        if (!relative.every(segment)) fail("Immich-Assetpfad enthält ungültige Verzeichnisnamen", 422);
        if (!includeSubfolders && relative.length > 1) continue;
        yield { ...asset, id: asset.id, originalPath: asset.originalPath };
      }
      if (data.assets.nextCursor === null) break;
      if (page === 101 || data.assets.items.length !== 1000) fail("Unvollständige Immich-Assetsuche für Creator-Ordner");
      cursor = data.assets.nextCursor;
      cursors.add(cursor);
    }
  }
}

export async function listCreatorLibraryFolders(
  config: AppConfig, key: string, root: CreatorLibraryRoot, input: unknown, signal: AbortSignal
): Promise<{ rootId: string; segments: string[]; entries: Array<{ name: string; available: true; reason: null }> }> {
  if (!Array.isArray(input) || input.length > 64 || !input.every(segment)) fail("Ungültige Ordnerauswahl", 400);
  const segments: string[] = [...input], directory = [root.path, ...segments].join("/");
  let paths: unknown;
  try { paths = await read(config, key, "view/folder/unique-paths", signal); }
  catch (error) {
    if (record(error) && [401, 403].includes(Number(error.upstreamStatus))) {
      fail("Der Immich-Ordnerbrowser benötigt folder.read für den gewählten Quell-Key", 403);
    }
    throw error;
  }
  if (!Array.isArray(paths) || !paths.every((path: unknown) => typeof path === "string")) {
    fail("Ungültige Immich-Ordnerliste");
  }
  const entries = new Set<string>();
  let directoryFound = segments.length === 0;
  for (const path of paths) {
    if (path !== directory && !path.startsWith(`${directory}/`)) continue;
    if (!isCanonicalOrganizationAbsolutePath(path)) fail("Ungültiger externer Immich-Ordnerpfad");
    const relative = path === directory ? [] : path.slice(directory.length + 1).split("/");
    if (!relative.every(segment)) fail("Immich-Ordnerpfad enthält ungültige Verzeichnisnamen", 422);
    directoryFound = true;
    if (relative.length > 0) entries.add(relative[0]);
    if (entries.size > 1000) fail("Verzeichnis enthält mehr als 1000 indexierte Unterordner", 422);
  }
  if (!directoryFound) fail("Indexierter Immich-Ordner nicht gefunden", 404);
  return { rootId: root.id, segments, entries: [...entries].sort().map((name) => ({ name, available: true, reason: null })) };
}
