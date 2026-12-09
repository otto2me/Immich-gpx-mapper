import { createHash, randomUUID } from "node:crypto";
import { posix } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import type { AppConfig } from "./config.js";
import { requireAdmin } from "./access.js";
import { getImmichApiKey, getSession } from "./auth.js";
import { immichFetch } from "./immich-client.js";
import { collectCreatorLibraryRoots } from "./organization-creator-folders.js";
import { isOrganizationUuid, supportedOrganizationImmichVersion } from "./organization-album-snapshot.js";
import { organizationCreatorAlbumName } from "./organization-creator-preview.js";
import { parseOrganizationCreatorProfiles, readOrganizationCreatorProfiles, type OrganizationCreatorProfile } from "./organization-creator-profiles.js";
import { resolveOrganizationTargetPaths } from "./organization-source-paths.js";
import { runNativeCreator, type NativeCreatorPreview, type NativeCreatorRoot } from "./organization-creator-native.js";
import type { OrganizationOperations } from "./organization-operations.js";
import type { BackupManager } from "./backups.js";
import { withOrganizationReadDeadline } from "./organization-read-deadline.js";
import { collectFolderAlbumPlan, collectFolderAlbumTargets, collectFolderAlbumUsers, parseFolderAlbumMembers,
  runFolderAlbum, type FolderAlbumPlan } from "./organization-folder-album.js";
import { creatorSourceKey } from "./organization-creator-connections.js";

type CachedPreview = {
  id: string; userId: string; profileId: string; revision: string; keyHash: string; sourceKeyHash: string;
  roots: NativeCreatorRoot[]; preview: NativeCreatorPreview; expires: number;
  folderAlbum?: FolderAlbumPlan;
  draft?: OrganizationCreatorProfile;
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const digest = (key: string) => createHash("sha256").update(key).digest("hex");
function fail(message: string, statusCode = 409): never {
  throw Object.assign(new Error(message), { statusCode });
}
async function checkCreatorImmich(
  config: AppConfig, key: string, signal: AbortSignal, singleAlbum = false, updating = false, externalSource = false
): Promise<string[]> {
  const [versionResponse, keyResponse] = await Promise.all([
    immichFetch(config, "server/version", key, { signal }),
    immichFetch(config, "api-keys/me", key, { signal })
  ]);
  const version: unknown = await versionResponse.json();
  const info: unknown = await keyResponse.json();
  const versionName = record(version) ? `${version.major}.${version.minor}.${version.patch}` : "";
  if (!record(version) || version.prerelease != null ||
      versionName !== supportedOrganizationImmichVersion && !(singleAlbum && versionName === "3.4.2")) {
    fail("Immich-Version für Creator nicht unterstützt");
  }
  if (externalSource && versionName !== "3.4.2") {
    fail("Zusätzliche Quellverbindungen benötigen Immich 3.4.2 mit geprüften kontoübergreifenden Freigaberechten");
  }
  if (!record(info) || !Array.isArray(info.permissions) || !info.permissions.every((item: unknown) => typeof item === "string")) {
    fail("Immich-API-Key konnte nicht geprüft werden", 502);
  }
  const permissions: string[] = info.permissions;
  const missing = (required: string[]) => permissions.includes("all") ? [] : required.filter((permission) => !permissions.includes(permission));
  if (missing(["asset.read", "album.read", "library.read", "user.read"]).length) {
    fail("Immich-Ziel-Key benötigt asset.read, album.read, library.read und user.read", 403);
  }
  return missing(singleAlbum ? [...(updating ? [] : ["album.create"]), "albumAsset.create", "asset.share"] : ["album.create", "album.update", "albumAsset.create"]);
}
async function checkSourcePermissions(config: AppConfig, key: string, signal: AbortSignal): Promise<void> {
  const info: unknown = await (await immichFetch(config, "api-keys/me", key, { signal })).json();
  if (!record(info) || !Array.isArray(info.permissions) || !info.permissions.every((item: unknown) => typeof item === "string")) {
    fail("Quell-Key konnte nicht geprüft werden", 502);
  }
  const permissions: string[] = info.permissions;
  if (!permissions.includes("all") && ["asset.read", "user.read"].some((item) => !permissions.includes(item))) {
    fail("Quell-Key benötigt asset.read und user.read", 403);
  }
}
async function resolveCreatorRoots(
  config: AppConfig, key: string, selections: OrganizationCreatorProfile["roots"], signal: AbortSignal, catalogKey = key
): Promise<NativeCreatorRoot[]> {
  const libraries = await collectCreatorLibraryRoots(config, key, signal, catalogKey);
  return selections.map((root) => {
    const library = libraries.find((item) => item.id === root.rootId);
    if (library) return { path: [library.path, ...root.segments].join("/"), libraryId: library.libraryId, ownerId: library.ownerId };
    if (!config.organizationRoots.some((item) => item.id === root.rootId)) fail("Immich-Quellordner ist nicht mehr verfügbar");
    const path = posix.dirname(resolveOrganizationTargetPaths(config.organizationRoots, config.organizationSourceMappings,
      [{ ...root, name: "__creator_mapping_probe__" }])[0]);
    const matches = libraries.filter((item) => path === item.path || path.startsWith(`${item.path}/`));
    if (matches.length !== 1) fail("Quellordner gehört nicht zu genau einer eigenen externen Immich-Bibliothek");
    return { path, libraryId: matches[0].libraryId, ownerId: matches[0].ownerId };
  });
}

export function registerNativeCreatorRoutes(
  app: FastifyInstance, config: AppConfig, database: DatabaseSync, encryptionKey: Buffer,
  operations: OrganizationOperations, backups: BackupManager
): void {
  const previews = new Map<string, CachedPreview>();
  let previewActive = false;
  app.get("/api/admin/album-organization/creator-native-recovery", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async () => ({ recovery: operations.nativeCreatorRecovery() }));
  app.post("/api/admin/album-organization/creator-native-recovery/close-empty", {
    bodyLimit: 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const user = getSession(request), body = request.body;
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    if (!record(body) || Object.keys(body).length !== 2 ||
        !isOrganizationUuid(body.operationId) || body.confirmNoChanges !== true) {
      return reply.code(400).send({ message: "Vorgangs-ID und ausdrückliche Bestätigung erforderlich" });
    }
    const operation = operations.closeEmptyNativeCreator(body.operationId, user.id);
    request.log.info({ operationId: operation.id, userId: user.id }, "Creator-Fehlversuch ohne Schreibschritte beendet");
    return { operationId: operation.id, outcome: "no_changes" };
  });
  function verifyIdentity(request: FastifyRequest, userId: string, key: string): void {
    const session = getSession(request);
    const row = database.prepare("SELECT role FROM users WHERE id=?").get(userId);
    if (!session || session.id !== userId || row?.role !== "admin" || getImmichApiKey(database, userId, encryptionKey) !== key) {
      fail("Administratorrechte oder persönlicher Immich-Key wurden geändert", 403);
    }
  }
  async function checkMissingAlbum(request: FastifyRequest, operationId: string) {
    const user = getSession(request);
    if (!user) fail("Anmeldung erforderlich", 401);
    const key = getImmichApiKey(database, user.id, encryptionKey);
    if (!key) fail("Persönlicher Immich-API-Key ist nicht konfiguriert", 503);
    const creation = operations.unconfirmedNativeAlbumCreation(operationId);
    const result = await withOrganizationReadDeadline(async (signal) => {
      const owner: unknown = await (await immichFetch(config, "users/me", key, { signal })).json();
      const albums: unknown = await (await immichFetch(config, "albums", key, { signal })).json();
      if (!record(owner) || !isOrganizationUuid(owner.id) || !Array.isArray(albums) ||
          !albums.every((album: unknown) => record(album) && isOrganizationUuid(album.id) && typeof album.albumName === "string")) {
        fail("Immich-Konto und Alben konnten nicht vollständig geprüft werden", 502);
      }
      return {
        ownerId: owner.id, albumExists: albums.some((album: { albumName: string }) =>
          album.albumName.normalize("NFC") === creation.albumName.normalize("NFC"))
      };
    });
    verifyIdentity(request, user.id, key);
    const current = operations.unconfirmedNativeAlbumCreation(operationId);
    if (JSON.stringify(current) !== JSON.stringify(creation)) fail("Creator-Schreibschritt wurde geändert; erneut prüfen");
    return { operationId, ...creation, ...result, userId: user.id };
  }
  app.post("/api/admin/album-organization/creator-native-recovery/check-missing-album", {
    bodyLimit: 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body;
    if (!record(body) || Object.keys(body).length !== 1 || !isOrganizationUuid(body.operationId)) {
      return reply.code(400).send({ message: "Vorgangs-ID erforderlich" });
    }
    const result = await checkMissingAlbum(request, body.operationId);
    return { operationId: result.operationId, albumName: result.albumName, ownerId: result.ownerId, albumExists: result.albumExists };
  });
  app.post("/api/admin/album-organization/creator-native-recovery/close-missing-album", {
    bodyLimit: 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body;
    if (!record(body) || Object.keys(body).length !== 3 || !isOrganizationUuid(body.operationId) ||
        !isOrganizationUuid(body.expectedOwnerId) || body.confirmSameAccount !== true) {
      return reply.code(400).send({ message: "Vorgangs-ID und ausdrückliche Bestätigung desselben Immich-Kontos erforderlich" });
    }
    const result = await checkMissingAlbum(request, body.operationId);
    if (result.ownerId !== body.expectedOwnerId || result.albumExists) {
      fail("Immich-Konto wurde geändert oder Album existiert; keine Freigabe");
    }
    operations.closeMissingNativeAlbum(result.operationId, result, result.ownerId, result.userId);
    request.log.info({ operationId: result.operationId, userId: result.userId }, "Ungeklärte einzelne Albumanlage nach bestätigter Kontozuordnung ohne vorhandenes Zielalbum beendet");
    return { operationId: result.operationId, outcome: "album_absent" };
  });
  app.get("/api/admin/album-organization/folder-album-targets", {
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const user = getSession(request);
    if (!user) fail("Anmeldung erforderlich", 401);
    const key = getImmichApiKey(database, user.id, encryptionKey);
    if (!key) fail("Persönlicher Immich-Key fehlt", 503);
    const albums = await withOrganizationReadDeadline((signal) => collectFolderAlbumTargets(config, key, signal));
    verifyIdentity(request, user.id, key);
    return { albums };
  });
  app.get("/api/admin/album-organization/folder-album-users", {
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const user = getSession(request);
    if (!user) fail("Anmeldung erforderlich", 401);
    const key = getImmichApiKey(database, user.id, encryptionKey);
    if (!key) fail("Persönlicher Immich-Key fehlt", 503);
    const users = await withOrganizationReadDeadline((signal) => collectFolderAlbumUsers(config, key, signal));
    verifyIdentity(request, user.id, key);
    return { users };
  });
  function current(request: FastifyRequest, userId: string, profileId: string, revision: string, key: string, draft?: OrganizationCreatorProfile): OrganizationCreatorProfile {
    verifyIdentity(request, userId, key);
    if (draft) return draft;
    const profiles = readOrganizationCreatorProfiles(database, encryptionKey, userId);
    if (profiles.revision !== revision) fail("Creator-Profil wurde geändert; erneut prüfen");
    const profile = profiles.profiles.find((item) => item.id === profileId);
    if (!profile) fail("Creator-Profil nicht gefunden", 404);
    return profile;
  }
  app.post("/api/admin/album-organization/creator-native-preview", {
    bodyLimit: 32 * 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body, user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const draftRequest = record(body) && "profile" in body;
    const withMembers = record(body) && "albumUsers" in body;
    const memberFields = withMembers ? 1 : 0;
    if (!record(body) || (draftRequest
      ? Object.keys(body).length !== 2 + memberFields || typeof body.includeSubfolders !== "boolean"
      : !(Object.keys(body).length === 2 + memberFields || Object.keys(body).length === 3 + memberFields && typeof body.includeSubfolders === "boolean") ||
        !isOrganizationUuid(body.profileId) || typeof body.expectedRevision !== "string" || !/^[0-9a-f]{64}$/.test(body.expectedRevision))) {
      return reply.code(400).send({ message: "Gespeichertes Creator-Profil mit aktueller Revision erforderlich" });
    }
    if (operations.unresolved()) return reply.code(423).send({ message: "Ein Organisationsvorgang ist noch ungelöst" });
    if (previewActive) return reply.code(409).send({ message: "Eine Creator-Vorschau läuft bereits" });
    const key = getImmichApiKey(database, user.id, encryptionKey);
    if (!key) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    const draft = draftRequest ? parseOrganizationCreatorProfiles([body.profile])[0] : undefined;
    const profileId = draft?.id ?? String(body.profileId), revision = draft ? digest(JSON.stringify(draft)) : String(body.expectedRevision);
    const profile = current(request, user.id, profileId, revision, key, draft);
    const includeSubfolders = typeof body.includeSubfolders === "boolean" ? body.includeSubfolders : undefined;
    const members = withMembers ? parseFolderAlbumMembers(body.albumUsers) : [];
    if (withMembers && (includeSubfolders === undefined || profile.folderAlbum?.albumId)) {
      fail("Mitgliederauswahl ist nur beim Anlegen eines neuen Einzelordner-Albums möglich", 400);
    }
    if (profile.folderAlbum && includeSubfolders !== undefined && profile.folderAlbum.includeSubfolders !== includeSubfolders) {
      fail("Ordnerumfang stimmt nicht mit der Auswahl überein", 400);
    }
    if (includeSubfolders !== undefined && profile.roots.length !== 1) fail("Für ein einzelnes Album genau einen Ordner auswählen", 400);
    if (includeSubfolders === undefined && profile.folderAlbum?.sourceConnectionId) fail("Zusätzliche Quellverbindungen sind nur im Einzelordner-Modus verfügbar", 400);
    if (includeSubfolders === undefined) organizationCreatorAlbumName([], profile.albumLevels, profile.albumSeparator);
    const sourceId = profile.folderAlbum?.sourceConnectionId;
    const sourceKey = creatorSourceKey(database, encryptionKey, user.id, sourceId);
    if (!sourceKey) fail("Quell-Key fehlt", 503);
    if (sourceId && profile.roots.some((root) => config.organizationRoots.some((item) => item.id === root.rootId))) {
      fail("Zusätzliche Quellverbindungen benötigen einen Ordner aus ihrer Immich-Bibliothek", 400);
    }
    previews.delete(user.id);
    previewActive = true;
    try {
      const { roots, preview, missing, folderAlbum } = await withOrganizationReadDeadline(async (signal) => {
        const [roots, missing] = await Promise.all([
          resolveCreatorRoots(config, sourceKey, profile.roots, signal, key),
          checkCreatorImmich(config, key, signal, includeSubfolders !== undefined, !!profile.folderAlbum?.albumId, !!sourceId),
          sourceId ? checkSourcePermissions(config, sourceKey, signal) : Promise.resolve()
        ]);
        const folderAlbum = includeSubfolders === undefined ? undefined :
          await collectFolderAlbumPlan(config, key, roots[0], includeSubfolders, signal, profile.folderAlbum?.albumId, sourceKey, members);
        const preview = folderAlbum
          ? { albums: folderAlbum.assetIds.length || folderAlbum.albumId ? [folderAlbum.name] : [], literal: "" }
          : await runNativeCreator(config, key, profile, roots, signal);
        return { roots, preview, missing, folderAlbum };
      });
      current(request, user.id, profileId, revision, key, draft);
      if (creatorSourceKey(database, encryptionKey, user.id, sourceId) !== sourceKey) fail("Quell-Key wurde geändert; erneut prüfen");
      if (operations.unresolved()) fail("Ein Organisationsvorgang wurde gestartet");
      const id = randomUUID();
      previews.set(user.id, { id, userId: user.id, profileId, revision, keyHash: digest(key), sourceKeyHash: digest(sourceKey),
        roots, preview, folderAlbum, draft, expires: Date.now() + 10 * 60 * 1000 });
      const existing = new Set(folderAlbum?.existingAssetIds);
      return { previewId: id, albums: preview.albums, missingWritePermissions: missing,
        ...(folderAlbum ? { assetCount: folderAlbum.assetIds.length, includeSubfolders: folderAlbum.includeSubfolders,
          ...(folderAlbum.albumUsers ? { albumUsers: folderAlbum.albumUsers } : {}),
          ...(folderAlbum.albumId ? { albumId: folderAlbum.albumId, existingCount: existing.size,
            addCount: folderAlbum.assetIds.filter((id) => !existing.has(id)).length } : {}) } : {}) };
    } finally { previewActive = false; }
  });
  app.post("/api/admin/album-organization/creator-native-run", {
    bodyLimit: 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body, user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    if (!record(body) || !isOrganizationUuid(body.previewId) || !(Object.keys(body).length === 1 ||
        Object.keys(body).length === 3 && isOrganizationUuid(body.profileId) && typeof body.expectedRevision === "string" &&
        /^[0-9a-f]{64}$/.test(body.expectedRevision))) {
      return reply.code(400).send({ message: "Bestätigte Creator-Vorschau erforderlich" });
    }
    const cached = previews.get(user.id), key = getImmichApiKey(database, user.id, encryptionKey);
    if (!key) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    if (!cached || cached.id !== body.previewId || (cached.draft ? Object.keys(body).length !== 1 :
        cached.profileId !== body.profileId || cached.revision !== body.expectedRevision) ||
        cached.keyHash !== digest(key) || cached.expires <= Date.now()) {
      return reply.code(409).send({ message: "Creator-Vorschau ist abgelaufen oder wurde geändert; erneut prüfen" });
    }
    if (!cached.preview.albums.length) return reply.code(409).send({ message: "Keine Alben zur Ausführung gefunden" });
    if (operations.unresolved()) return reply.code(423).send({ message: "Ein Organisationsvorgang ist noch ungelöst" });
    const profileId = cached.profileId, revision = cached.revision;
    const profile = current(request, user.id, profileId, revision, key, cached.draft);
    const sourceId = profile.folderAlbum?.sourceConnectionId;
    const sourceKey = creatorSourceKey(database, encryptionKey, user.id, sourceId);
    const verifySource = () => {
      if (digest(creatorSourceKey(database, encryptionKey, user.id, sourceId)) !== cached.sourceKeyHash) {
        fail("Quell-Key wurde geändert; erneut prüfen");
      }
    };
    verifySource();
    const existing = new Set(cached.folderAlbum?.existingAssetIds);
    if (cached.folderAlbum?.albumId && cached.folderAlbum.assetIds.every((id) => existing.has(id))) fail("Keine neuen Bilder zum Ergänzen");
    await withOrganizationReadDeadline(async (signal) => {
      const [roots, missing] = await Promise.all([
        resolveCreatorRoots(config, sourceKey, profile.roots, signal, key),
        checkCreatorImmich(config, key, signal, !!cached.folderAlbum, !!cached.folderAlbum?.albumId, !!sourceId),
        sourceId ? checkSourcePermissions(config, sourceKey, signal) : Promise.resolve()
      ]);
      if (missing.length) fail(`Immich-Schreibberechtigungen fehlen: ${missing.join(", ")}`, 403);
      if (JSON.stringify(roots) !== JSON.stringify(cached.roots)) fail("Immich-Quellordner wurden geändert; erneut prüfen");
      if (cached.folderAlbum) {
        const fresh = await collectFolderAlbumPlan(config, key, roots[0], cached.folderAlbum.includeSubfolders, signal,
          cached.folderAlbum.albumId, sourceKey, cached.folderAlbum.albumUsers?.map(({ userId, role }) => ({ userId, role })));
        if (JSON.stringify(fresh) !== JSON.stringify(cached.folderAlbum)) fail("Ordnerinhalt wurde geändert; erneut prüfen");
      }
    });
    current(request, user.id, profileId, revision, key, cached.draft);
    verifySource();
    if (operations.unresolved() || previews.get(user.id) !== cached) fail("Voraussetzungen wurden geändert; erneut prüfen");
    const operation = backups.reserveOrganizationForCurrentWrite("creator", user.id);
    previews.delete(user.id);
    try {
      operations.beginNativeCreator(operation.id, profileId, revision, cached.roots.map((root) => root.path), cached.preview.albums);
      const verify = () => {
        current(request, user.id, profileId, revision, key, cached.draft);
        verifySource();
        if (operations.get(operation.id)?.state !== "running") fail("Creator-Operation ist nicht mehr aktiv");
      };
      let albumId: string | undefined;
      if (cached.folderAlbum) {
        albumId = await runFolderAlbum(config, key, cached.roots[0], cached.folderAlbum, operation.id, operations, verify, AbortSignal.timeout(600000));
      } else {
        await runNativeCreator(config, key, profile, cached.roots, AbortSignal.timeout(600000), {
          operationId: operation.id, operations, preview: cached.preview, verify
        });
      }
      operations.finishNativeCreator(operation.id);
      return { operationId: operation.id, albumCount: cached.preview.albums.length, ...(albumId ? { albumId } : {}) };
    } catch (cause) {
      request.log.error({ err: cause, operationId: operation.id }, "Creator-Lauf fehlgeschlagen");
      try { operations.requireRecovery(operation.id); }
      catch (recoveryError) { throw new AggregateError([cause, recoveryError], "Creator fehlgeschlagen; Recovery-Markierung fehlgeschlagen"); }
      throw Object.assign(new Error("Creator fehlgeschlagen; Ergebnis prüfen, keine automatische Wiederholung", { cause }), { statusCode: 502 });
    }
  });
}
