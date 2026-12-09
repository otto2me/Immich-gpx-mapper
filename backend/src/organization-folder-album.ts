import { posix } from "node:path";
import type { AppConfig } from "./config.js";
import { immichFetch } from "./immich-client.js";
import { isOrganizationUuid, organizationAlbumOwnedBy } from "./organization-album-snapshot.js";
import { searchCreatorFolderAssets } from "./organization-creator-folders.js";
import type { NativeCreatorRoot } from "./organization-creator-native.js";
import type { OrganizationOperations } from "./organization-operations.js";
import { isCanonicalOrganizationAbsolutePath } from "./organization-source-paths.js";

export type FolderAlbumPlan = {
  name: string; ownerId: string; includeSubfolders: boolean; assetIds: string[];
  albumId?: string; existingAssetIds: string[];
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function fail(message: string, statusCode = 409): never {
  throw Object.assign(new Error(message), { statusCode });
}
async function read(config: AppConfig, key: string, path: string, signal: AbortSignal, data?: unknown): Promise<unknown> {
  const response = await immichFetch(config, path, key, {
    signal, ...(data === undefined ? {} : {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data)
    })
  });
  return response.json();
}
export async function verifyFolderAlbumName(config: AppConfig, key: string, name: string, signal: AbortSignal): Promise<void> {
  const albums = await read(config, key, "albums", signal);
  if (!Array.isArray(albums) || !albums.every((item: unknown) =>
    record(item) && isOrganizationUuid(item.id) && typeof item.albumName === "string")) {
    fail("Immich-Alben konnten nicht geprüft werden", 502);
  }
  if (albums.some((item: { albumName: string }) => item.albumName.normalize("NFC") === name.normalize("NFC"))) {
    fail(`Ein Album mit dem Namen „${name}“ existiert bereits; es wird nicht automatisch ergänzt`);
  }
}
export async function collectFolderAlbumPlan(
  config: AppConfig, key: string, root: NativeCreatorRoot, includeSubfolders: boolean, signal: AbortSignal,
  albumId?: string, sourceKey = key
): Promise<FolderAlbumPlan> {
  const name = posix.basename(root.path);
  if (!name.trim() || name !== name.trim() || name.length > 255 || /[\u0000-\u001f\u007f]/.test(name)) {
    fail("Der Ordnername kann nicht als Albumname verwendet werden", 422);
  }
  const ids = new Set<string>(), companions = new Set<string>();
  const owner = await read(config, key, "users/me", signal);
  if (!record(owner) || !isOrganizationUuid(owner.id)) fail("Immich-Zielkonto konnte nicht geprüft werden", 502);
  const ownerId = owner.id;
  for await (const asset of searchCreatorFolderAssets(config, sourceKey, root, signal, includeSubfolders)) {
    if (!(asset.type === "IMAGE" || asset.type === "VIDEO") || typeof asset.isTrashed !== "boolean" ||
        typeof asset.isOffline !== "boolean" || !(asset.livePhotoVideoId === null || isOrganizationUuid(asset.livePhotoVideoId))) {
      fail("Ungültige Immich-Assetdaten", 502);
    }
    if (asset.isTrashed || asset.isOffline) fail("Ausgewählter Ordner enthält gelöschte oder offline gemeldete Assets", 422);
    ids.add(asset.id);
    if (asset.livePhotoVideoId) companions.add(asset.livePhotoVideoId);
  }
  const assetIds = [...ids].filter((id) => !companions.has(id)).sort();
  if (sourceKey !== key) await verifyFolderAlbumAssets(config, key, root, assetIds, includeSubfolders, signal);
  if (albumId !== undefined) {
    if (!isOrganizationUuid(albumId)) fail("Ungültiges Zielalbum", 400);
    const album = await read(config, key, `albums/${albumId}`, signal);
    if (!privateOwnedAlbum(album, ownerId, albumId) || typeof album.albumName !== "string" || !album.albumName.trim()) {
      fail("Zielalbum ist nicht dein eigenes privates Album");
    }
    const existingAssetIds = await readAlbumMembers(config, key, albumId, signal);
    if (new Set([...existingAssetIds, ...assetIds]).size > 100_000) fail("Zielalbum würde die Prüfgrenze von 100000 Assets überschreiten", 422);
    return { name: album.albumName, ownerId, includeSubfolders, assetIds, albumId, existingAssetIds };
  }
  await verifyFolderAlbumName(config, key, name, signal);
  return { name, ownerId, includeSubfolders, assetIds, existingAssetIds: [] };
}
async function verifyFolderAlbumAssets(
  config: AppConfig, key: string, root: NativeCreatorRoot, ids: string[], includeSubfolders: boolean, signal: AbortSignal
): Promise<void> {
  for (let index = 0; index < ids.length; index += 10) {
    const batch = ids.slice(index, index + 10);
    let assets: unknown[];
    try { assets = await Promise.all(batch.map((id) => read(config, key, `assets/${id}`, signal))); }
    catch (error) {
      if (record(error) && [400, 403, 404].includes(Number(error.upstreamStatus))) {
        fail("Dein Zielkonto darf nicht auf alle Quellbilder zugreifen. In Immich zuerst eine passende Partner- oder Albumfreigabe einrichten; der zusätzliche Quell-Key allein genügt nicht.", 403);
      }
      throw error;
    }
    assets.forEach((asset, offset) => {
      if (!record(asset) || asset.id !== batch[offset] || asset.ownerId !== root.ownerId || asset.libraryId !== root.libraryId ||
          !isCanonicalOrganizationAbsolutePath(asset.originalPath) || !asset.originalPath.startsWith(`${root.path}/`) ||
          /[\u0000-\u001f\u007f]/.test(asset.originalPath) ||
          !includeSubfolders && posix.dirname(asset.originalPath) !== root.path ||
          asset.isTrashed !== false || asset.isOffline !== false || !(asset.visibility === "timeline" || asset.visibility === "archive")) {
        fail("Quellbild wurde geändert oder ist im Zielkonto nicht verwendbar; erneut prüfen");
      }
    });
  }
}
function privateOwnedAlbum(album: unknown, ownerId: string, id?: string): album is Record<string, unknown> & { id: string } {
  return record(album) && isOrganizationUuid(album.id) && (id === undefined || album.id === id) &&
    organizationAlbumOwnedBy(album, ownerId) && album.shared === false && album.hasSharedLink === false;
}
export async function collectFolderAlbumTargets(config: AppConfig, key: string, signal: AbortSignal) {
  const owner = await read(config, key, "users/me", signal), albums = await read(config, key, "albums", signal);
  if (!record(owner) || !isOrganizationUuid(owner.id) || !Array.isArray(albums) ||
      !albums.every((album: unknown) => record(album) && isOrganizationUuid(album.id) && typeof album.albumName === "string")) {
    fail("Immich-Zielalben konnten nicht geprüft werden", 502);
  }
  const ownerId = owner.id;
  const targets: Array<{ id: string; albumName: string }> = [];
  for (const album of albums) if (privateOwnedAlbum(album, ownerId) && typeof album.albumName === "string") {
    targets.push({ id: album.id, albumName: album.albumName });
  }
  return targets;
}
export async function runFolderAlbum(
  config: AppConfig, key: string, root: NativeCreatorRoot, plan: FolderAlbumPlan,
  operationId: string, operations: OrganizationOperations, verify: () => void, signal: AbortSignal
): Promise<string> {
  const gate = () => { signal.throwIfAborted(); verify(); };
  const mutate = async (method: string, path: string, body: unknown): Promise<{ step: string; data: unknown }> => {
    gate();
    const step = operations.beginNativeCreatorStep(operationId, method, `/api/${path}`, body);
    const response = await immichFetch(config, path, key, {
      method, signal, headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    });
    return { step, data: await response.json() };
  };
  const privateAlbum = (album: unknown, id?: string): album is Record<string, unknown> & { id: string } =>
    privateOwnedAlbum(album, plan.ownerId, id) && album.albumName === plan.name;
  gate();
  let albumId = plan.albumId;
  if (albumId) {
    if (!privateAlbum(await read(config, key, `albums/${albumId}`, signal), albumId) ||
        JSON.stringify(await readAlbumMembers(config, key, albumId, signal)) !== JSON.stringify(plan.existingAssetIds)) {
      fail("Zielalbum wurde seit der Vorschau geändert; erneut prüfen");
    }
  } else {
    await verifyFolderAlbumName(config, key, plan.name, signal);
    const created = await mutate("POST", "albums", { albumName: plan.name });
    if (!privateAlbum(created.data)) fail("Immich hat kein passendes privates Album bestätigt", 502);
    albumId = created.data.id;
    operations.confirmNativeCreatorStep(operationId, created.step, { albumId });
  }
  const existing = new Set(plan.existingAssetIds);
  const additions = plan.assetIds.filter((id) => !existing.has(id));
  for (let offset = 0; offset < additions.length; offset += 100) {
    const ids = additions.slice(offset, offset + 100);
    await verifyFolderAlbumAssets(config, key, root, ids, plan.includeSubfolders, signal);
    if (!privateAlbum(await read(config, key, `albums/${albumId}`, signal), albumId)) {
      fail("Zielalbum wurde geändert oder freigegeben; Ergebnis prüfen");
    }
    const added = await mutate("PUT", `albums/${albumId}/assets`, { ids });
    if (!Array.isArray(added.data) || added.data.length !== ids.length ||
        added.data.some((item: unknown) => !record(item) || !ids.includes(String(item.id)) ||
          !(item.success === true || item.success === false && item.error === "duplicate")) ||
        new Set(added.data.map((item: { id: string }) => item.id)).size !== ids.length) {
      fail("Immich hat nicht alle Bildzuordnungen bestätigt", 502);
    }
    operations.confirmNativeCreatorStep(operationId, added.step, added.data);
  }
  const members = new Set(await readAlbumMembers(config, key, albumId, signal));
  const expected = new Set([...plan.existingAssetIds, ...plan.assetIds]);
  if ((!plan.albumId && members.size !== expected.size) || [...expected].some((id) => !members.has(id)) ||
      !privateAlbum(await read(config, key, `albums/${albumId}`, signal), albumId)) {
    fail("Privates Album oder Bildzuordnungen stimmen nicht mit der Vorschau überein");
  }
  gate();
  return albumId;
}
async function readAlbumMembers(config: AppConfig, key: string, albumId: string, signal: AbortSignal): Promise<string[]> {
  const members = new Set<string>(), cursors = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const result = await read(config, key, "search/metadata", signal, {
      size: 1000, withExif: false, filter: { albumIds: { any: [albumId] } },
      ...(cursor === undefined ? {} : { cursor })
    });
    if (!record(result) || !record(result.assets) || !Array.isArray(result.assets.items) ||
        result.assets.items.length > 1000 ||
        !(result.assets.nextCursor === null || typeof result.assets.nextCursor === "string" &&
          result.assets.nextCursor.length > 0 && result.assets.nextCursor.length <= 4096 && !cursors.has(result.assets.nextCursor))) {
      fail("Albumzuordnungen konnten nicht vollständig nachgeprüft werden", 502);
    }
    for (const asset of result.assets.items) {
      if (!record(asset) || !isOrganizationUuid(asset.id) || members.has(asset.id)) fail("Ungültige Albumzuordnung", 502);
      members.add(asset.id);
    }
    if (members.size > 100_000) fail("Album überschreitet die Prüfgrenze von 100000 Assets", 422);
    if (result.assets.nextCursor === null) break;
    if (result.assets.items.length !== 1000) fail("Unvollständige Albumzuordnung", 502);
    cursor = result.assets.nextCursor;
    cursors.add(cursor);
  }
  return [...members].sort();
}
