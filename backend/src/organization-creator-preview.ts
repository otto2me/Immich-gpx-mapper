import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { AppConfig } from "./config.js";
import { immichFetch } from "./immich-client.js";
import { collectOrganizationAlbumSnapshot, isOrganizationUuid, supportedOrganizationImmichVersion } from "./organization-album-snapshot.js";
import { collectOrganizationAssetMetadata, type OrganizationAssetMetadata } from "./organization-asset-metadata.js";
import { parseOrganizationCreatorProfiles, type OrganizationCreatorProfile } from "./organization-creator-profiles.js";
import { inspectOrganizationPreviewFolder } from "./organization-folders.js";
import { compareOrganizationDirectoryIdentities } from "./organization-directory-identity.js";
import { isCanonicalOrganizationAbsolutePath, resolveOrganizationTargetPaths } from "./organization-source-paths.js";

type CreatorAsset = OrganizationAssetMetadata & { visibility: "timeline" | "archive"; type: "IMAGE" | "VIDEO" };
type CreatorAlbum = { id: string; name: string; ownerId: string; updatedAt: string; assetCount: number };
type CreatorLibrary = { id: string; ownerId: string; importPaths: string[]; updatedAt: string };
export type CreatorAlbumConflict = "multiple_source_folders" | "ambiguous_existing_album" | "foreign_album" | "normalized_name_collision";
export type OrganizationCreatorPreview = {
  schemaVersion: 1;
  mode: "CREATE";
  executionAllowed: false;
  profileId: string;
  profileRevision: string;
  previewId: string;
  immichVersion: string;
  checkedAt: string;
  scannedAssetCount: number;
  selectedAssetCount: number;
  skipped: { outsideSelection: number; directlyInRoot: number; livePhotoVideo: number; emptyName: number };
  missingWritePermissions: string[];
  albums: Array<{ name: string; action: "create" | "append" | "conflict"; assetCount: number; addCount: number | null;
    existingAssetCount: number | null; conflicts: CreatorAlbumConflict[] }>;
};
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const date = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const inside = (parent: string, path: string) => path.startsWith(`${parent}/`);
function fail(message: string, statusCode = 502): never { throw Object.assign(new Error(message), { statusCode }); }

export function organizationCreatorAlbumName(chunks: readonly string[], levels: readonly number[], separator: string): string | null {
  if (!levels.length || levels.length > 2 || !levels.every((n) => Number.isInteger(n) && (n === -1 || n >= 1 && n <= 64)) ||
      levels.length === 2 && (levels[0] < 1 || levels[1] < levels[0])) {
    fail("Albumebenen für die Vorschau: -1, eine positive Anzahl oder aufsteigender Bereich Start,Ende (1 bis 64); keine Ebenenliste", 400);
  }
  if (!chunks.length) return null;
  const selected = levels.length === 1
    ? levels[0] === -1 ? chunks.slice(-1) : chunks.slice(0, levels[0])
    : chunks.slice(levels[0] - 1, levels[1]);
  const name = selected.join(separator).trim();
  if (!name) return null;
  if (name.length > 255 || /[\u0000-\u001f\u007f]/.test(name)) fail("Albumname überschreitet die Vorschaugrenzen", 422);
  return name;
}

async function read(config: AppConfig, apiKey: string, path: string, signal: AbortSignal, body?: unknown): Promise<unknown> {
  signal.throwIfAborted();
  const response = await immichFetch(config, path, apiKey, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  });
  try { return await response.json(); }
  catch (cause) { throw Object.assign(new Error("Ungültige Immich-Antwort zur Creator-Vorschau", { cause }), { statusCode: 502 }); }
}

async function assets(config: AppConfig, key: string, visibility: "timeline" | "archive", signal: AbortSignal,
  notInAlbum = false): Promise<CreatorAsset[]> {
  const result: CreatorAsset[] = [], ids = new Set<string>();
  const size = 1000;
  for (let page = 1; page <= 2; page++) {
    const data = await read(config, key, "search/metadata", signal, {
      page, size, visibility, isNotInAlbum: notInAlbum, withExif: false
    });
    if (!record(data) || !record(data.assets) || !Array.isArray(data.assets.items) || data.assets.items.length > size ||
        data.assets.count !== data.assets.items.length || data.assets.total !== data.assets.items.length ||
        !(data.assets.nextPage === null || data.assets.nextPage === String(page + 1))) fail("Unvollständige Creator-Assetsuche");
    for (const asset of data.assets.items) {
      if (!record(asset) || !isOrganizationUuid(asset.id) || ids.has(asset.id) || !isOrganizationUuid(asset.ownerId) ||
          typeof asset.originalPath !== "string" || !asset.originalPath || asset.originalPath.includes("\0") || asset.originalPath.length > 16384 ||
          typeof asset.originalFileName !== "string" || !asset.originalFileName || asset.originalFileName.includes("\0") ||
          !(asset.libraryId === null || isOrganizationUuid(asset.libraryId)) ||
          !(asset.livePhotoVideoId === null || isOrganizationUuid(asset.livePhotoVideoId)) || !date(asset.updatedAt) ||
          typeof asset.isTrashed !== "boolean" || typeof asset.isOffline !== "boolean" ||
          asset.libraryId !== null && !isCanonicalOrganizationAbsolutePath(asset.originalPath) ||
          asset.visibility !== visibility || !(asset.type === "IMAGE" || asset.type === "VIDEO")) fail("Ungültige Creator-Assetdaten");
      ids.add(asset.id);
      result.push({ id: asset.id, ownerId: asset.ownerId, originalPath: asset.originalPath, originalFileName: asset.originalFileName,
        libraryId: asset.libraryId, livePhotoVideoId: asset.livePhotoVideoId, updatedAt: asset.updatedAt,
        isTrashed: asset.isTrashed, isOffline: asset.isOffline, visibility, type: asset.type });
      if (result.length > 1000) fail("Creator-Vorschau ist auf 1000 sichtbare Assets je Suchbestand begrenzt; kein Teilergebnis", 422);
    }
    if (data.assets.nextPage === null) return result.sort((a, b) => compare(a.id, b.id));
    if (data.assets.items.length !== size) fail("Unvollständige Creator-Assetsuche");
  }
  fail("Creator-Assetsuche überschreitet die Seitengrenze", 422);
}
async function albums(config: AppConfig, key: string, signal: AbortSignal): Promise<CreatorAlbum[]> {
  const data = await read(config, key, "albums", signal);
  if (!Array.isArray(data) || data.length > 1000) fail("Ungültige oder zu große Creator-Albumauswahl");
  const ids = new Set<string>();
  return data.map((album: unknown) => {
    if (!record(album) || !isOrganizationUuid(album.id) || ids.has(album.id) ||
        typeof album.albumName !== "string" || !album.albumName || album.albumName.length > 255 ||
        /[\u0000-\u001f\u007f]/.test(album.albumName) || !isOrganizationUuid(album.ownerId) ||
        !date(album.updatedAt) || typeof album.assetCount !== "number" || !Number.isSafeInteger(album.assetCount) || album.assetCount < 0) {
      fail("Ungültige Creator-Albumdaten");
    }
    ids.add(album.id);
    return { id: album.id, name: album.albumName, ownerId: album.ownerId, updatedAt: album.updatedAt, assetCount: album.assetCount };
  }).sort((a, b) => compare(a.id, b.id));
}
async function libraries(config: AppConfig, key: string, signal: AbortSignal): Promise<CreatorLibrary[]> {
  const data = await read(config, key, "libraries", signal);
  if (!Array.isArray(data) || data.length > 1000) fail("Ungültige oder zu große Creator-Libraryauswahl");
  const ids = new Set<string>();
  return data.map((library: unknown) => {
    if (!record(library) || !isOrganizationUuid(library.id) || ids.has(library.id) || !isOrganizationUuid(library.ownerId) ||
        !date(library.updatedAt) || !Array.isArray(library.importPaths) || library.importPaths.length > 128 ||
        !library.importPaths.every(isCanonicalOrganizationAbsolutePath)) fail("Ungültige Creator-Librarydaten");
    ids.add(library.id);
    return { id: library.id, ownerId: library.ownerId, importPaths: [...library.importPaths].sort(), updatedAt: library.updatedAt };
  }).sort((a, b) => compare(a.id, b.id));
}

export async function collectOrganizationCreatorPreview(
  config: AppConfig, apiKey: string, profileInput: OrganizationCreatorProfile, profileRevision: string, signal: AbortSignal,
  inspectFolder = inspectOrganizationPreviewFolder
): Promise<OrganizationCreatorPreview> {
  const profile = parseOrganizationCreatorProfiles([profileInput])[0];
  if (!/^[0-9a-f]{64}$/.test(profileRevision)) fail("Ungültige Creator-Profilrevision", 400);
  organizationCreatorAlbumName([], profile.albumLevels, profile.albumSeparator);
  if (!config.organizationRoots.length || !config.organizationSourceMappings.length) fail("Quellroots und Immich-Quellpfadzuordnungen für Creator-Vorschau fehlen", 503);
  if (profile.roots.some((root) => !config.organizationRoots.some((allowed) => allowed.id === root.rootId))) {
    fail("Creator-Profil enthält eine nicht mehr freigegebene Root", 409);
  }
  // Resolve a synthetic leaf through the same bijective mapping used by move targets; no file is created.
  const prefixes = resolveOrganizationTargetPaths(config.organizationRoots, config.organizationSourceMappings,
    profile.roots.map((root) => ({ ...root, name: "__creator_mapping_probe__" }))).map((path) => posix.dirname(path));
  if (prefixes.some((path, i) => prefixes.some((other, j) => i !== j && (path === other || inside(path, other))))) {
    fail("Creator-Quellzuordnungen überlappen; Auswahl auflösen", 409);
  }
  const folders: Awaited<ReturnType<typeof inspectOrganizationPreviewFolder>>[] = [];
  for (const root of profile.roots) {
    signal.throwIfAborted();
    const folder = await inspectFolder(config.organizationRoots, root.rootId, root.segments);
    if (folders.some((previous) => compareOrganizationDirectoryIdentities(previous.identity, folder.identity) === "matching_identity")) {
      fail("Creator-Quellordner bezeichnen dieselbe Dateisystemidentität", 409);
    }
    folders.push(folder);
  }
  const version = await read(config, apiKey, "server/version", signal);
  if (!record(version) || version.major !== 3 || version.minor !== 3 || version.patch !== 5) fail("Immich-Version für Creator-Vorschau nicht unterstützt", 409);
  const keyInfo = await read(config, apiKey, "api-keys/me", signal);
  if (!record(keyInfo) || !Array.isArray(keyInfo.permissions) || !keyInfo.permissions.every((p: unknown) => typeof p === "string")) {
    fail("Ungültige Creator-API-Key-Prüfung");
  }
  const permissions: string[] = keyInfo.permissions;
  const missing = (required: string[]) => permissions.includes("all") ? [] : required.filter((p) => !permissions.includes(p));
  if (missing(["asset.read", "album.read", "library.read", "user.read"]).length) fail("Creator-Vorschau benötigt asset.read, album.read, library.read und user.read", 403);
  const user = await read(config, apiKey, "users/me", signal);
  if (!record(user) || !isOrganizationUuid(user.id)) fail("Ungültige persönliche Immich-Identität");
  const ownerId = user.id;
  const knownLibraries = await libraries(config, apiKey, signal), knownAlbums = await albums(config, apiKey, signal);
  const timeline = await assets(config, apiKey, "timeline", signal);
  const archive = await assets(config, apiKey, "archive", signal);
  if (timeline.length + archive.length > 1000) fail("Creator-Vorschau ist auf zusammen 1000 Timeline-/Archivassets begrenzt", 422);
  const candidateAssets = profile.includeAssignedAssets ? timeline : await assets(config, apiKey, "timeline", signal, true);
  const timelineById = new Map(timeline.map((asset) => [asset.id, asset]));
  if (archive.some((asset) => timelineById.has(asset.id)) ||
      candidateAssets.some((asset) => JSON.stringify(timelineById.get(asset.id)) !== JSON.stringify(asset))) {
    fail("Creator-Assetsuche hat sich während der Prüfung geändert", 409);
  }
  const companions = new Set([...timeline, ...archive].flatMap((asset) => asset.ownerId === ownerId && asset.livePhotoVideoId ? [asset.livePhotoVideoId] : []));
  const skipped = { outsideSelection: 0, directlyInRoot: 0, livePhotoVideo: 0, emptyName: 0 };
  const groups = new Map<string, { name: string; names: Set<string>; sources: Set<string>; ids: string[] }>();
  let selectedAssetCount = 0;
  for (const asset of candidateAssets) {
    if (asset.ownerId !== ownerId) { skipped.outsideSelection++; continue; }
    const rootIndex = prefixes.findIndex((prefix) => inside(prefix, asset.originalPath));
    if (rootIndex === -1) { skipped.outsideSelection++; continue; }
    const matching = knownLibraries.filter((library) => library.importPaths.some((path) => inside(path, asset.originalPath)));
    if (matching.length !== 1 || matching[0].id !== asset.libraryId || matching[0].ownerId !== ownerId || asset.isOffline || asset.isTrashed) {
      fail("Ausgewähltes Asset ist offline, gelöscht oder keiner eindeutigen eigenen externen Library zugeordnet", 409);
    }
    if (companions.has(asset.id)) { skipped.livePhotoVideo++; continue; }
    const chunks = asset.originalPath.slice(prefixes[rootIndex].length + 1).split("/").slice(0, -1);
    if (!chunks.length) { skipped.directlyInRoot++; continue; }
    const name = organizationCreatorAlbumName(chunks, profile.albumLevels, profile.albumSeparator);
    if (name === null) { skipped.emptyName++; continue; }
    selectedAssetCount++;
    const normalized = name.normalize("NFC");
    const group = groups.get(normalized) ?? { name, names: new Set<string>(), sources: new Set<string>(), ids: [] };
    group.names.add(name); group.sources.add(JSON.stringify([rootIndex, chunks])); group.ids.push(asset.id);
    groups.set(normalized, group);
  }
  const planned: OrganizationCreatorPreview["albums"] = [], snapshots = [];
  let existingTotal = 0;
  for (const [normalized, group] of [...groups].sort(([a], [b]) => compare(a, b))) {
    const matches = knownAlbums.filter((album) => album.name.normalize("NFC") === normalized);
    const conflicts: CreatorAlbumConflict[] = [];
    if (group.sources.size > 1) conflicts.push("multiple_source_folders");
    if (group.names.size > 1) conflicts.push("normalized_name_collision");
    if (matches.length > 1) conflicts.push("ambiguous_existing_album");
    if (matches.some((album) => album.ownerId !== ownerId)) conflicts.push("foreign_album");
    let addCount: number | null = group.ids.length, existingAssetCount: number | null = 0;
    if (matches.length === 1 && !conflicts.length) {
      const match = matches[0];
      existingTotal += match.assetCount;
      if (existingTotal > 1000) fail("Bestehende Zielalben überschreiten zusammen 1000 Asset-Zuordnungen", 422);
      const snapshot = await collectOrganizationAlbumSnapshot(config, apiKey, supportedOrganizationImmichVersion, match.id, signal);
      if (snapshot.updatedAt !== match.updatedAt || snapshot.assetIds.length !== match.assetCount) fail("Zielalbum wurde während der Creator-Vorschau geändert", 409);
      snapshots.push(snapshot);
      existingAssetCount = snapshot.assetIds.length;
      const ids = new Set(snapshot.assetIds);
      addCount = group.ids.filter((id) => !ids.has(id)).length;
    }
    if (conflicts.length) { addCount = null; existingAssetCount = null; }
    planned.push({ name: group.name, action: conflicts.length ? "conflict" : matches.length ? "append" : "create",
      assetCount: group.ids.length, addCount, existingAssetCount, conflicts });
  }
  const stable = (before: unknown, after: unknown) => {
    if (JSON.stringify(before) !== JSON.stringify(after)) fail("Creator-Bestand wurde während der Vorschau geändert; erneut prüfen", 409);
  };
  stable(timeline, await assets(config, apiKey, "timeline", signal));
  stable(archive, await assets(config, apiKey, "archive", signal));
  if (!profile.includeAssignedAssets) stable(candidateAssets, await assets(config, apiKey, "timeline", signal, true));
  const ownCandidates = candidateAssets.filter((asset) => asset.ownerId === ownerId);
  if (ownCandidates.length) {
    const metadata = ownCandidates.map(({ visibility: _visibility, type: _type, ...asset }) => asset);
    stable(metadata, await collectOrganizationAssetMetadata(config, apiKey, supportedOrganizationImmichVersion, metadata.map((a) => a.id), signal));
  }
  for (const snapshot of snapshots) stable(snapshot, await collectOrganizationAlbumSnapshot(config, apiKey, supportedOrganizationImmichVersion, snapshot.albumId, signal));
  stable(knownAlbums, await albums(config, apiKey, signal));
  stable(knownLibraries, await libraries(config, apiKey, signal));
  for (const [index, root] of profile.roots.entries()) {
    const after = await inspectFolder(config.organizationRoots, root.rootId, root.segments);
    if (compareOrganizationDirectoryIdentities(folders[index].identity, after.identity) !== "matching_identity" ||
        folders[index].identity.mountId !== after.identity.mountId) fail("Creator-Quellordner wurde während der Vorschau ersetzt", 409);
  }
  signal.throwIfAborted();
  const previewId = createHash("sha256").update(JSON.stringify({ profile, profileRevision, ownerId, timeline, archive, candidateAssets,
    knownAlbums, knownLibraries, snapshots, planned, folders: folders.map((f) => ({
      device: f.identity.device.toString(), inode: f.identity.inode.toString(), mountId: f.identity.mountId
    })) })).digest("hex");
  return { schemaVersion: 1, mode: "CREATE", executionAllowed: false, profileId: profile.id, profileRevision, previewId,
    immichVersion: supportedOrganizationImmichVersion, checkedAt: new Date().toISOString(), scannedAssetCount: timeline.length + archive.length,
    selectedAssetCount, skipped, missingWritePermissions: missing(["album.create", "albumAsset.create"]), albums: planned };
}
