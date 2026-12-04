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
import { readOrganizationCreatorProfiles, type OrganizationCreatorProfile } from "./organization-creator-profiles.js";
import { resolveOrganizationTargetPaths } from "./organization-source-paths.js";
import { runNativeCreator, type NativeCreatorPreview, type NativeCreatorRoot } from "./organization-creator-native.js";
import type { OrganizationOperations } from "./organization-operations.js";
import type { BackupManager } from "./backups.js";
import { withOrganizationReadDeadline } from "./organization-read-deadline.js";

type CachedPreview = {
  id: string; userId: string; profileId: string; revision: string; keyHash: string;
  roots: NativeCreatorRoot[]; preview: NativeCreatorPreview; expires: number;
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const digest = (key: string) => createHash("sha256").update(key).digest("hex");
function fail(message: string, statusCode = 409): never {
  throw Object.assign(new Error(message), { statusCode });
}
async function checkImmich(config: AppConfig, key: string, signal: AbortSignal): Promise<string[]> {
  const [versionResponse, keyResponse] = await Promise.all([
    immichFetch(config, "server/version", key, { signal }),
    immichFetch(config, "api-keys/me", key, { signal })
  ]);
  const version: unknown = await versionResponse.json();
  const info: unknown = await keyResponse.json();
  if (!record(version) || `${version.major}.${version.minor}.${version.patch}` !== supportedOrganizationImmichVersion) {
    fail("Immich-Version für Creator nicht unterstützt");
  }
  if (!record(info) || !Array.isArray(info.permissions) || !info.permissions.every((item: unknown) => typeof item === "string")) {
    fail("Immich-API-Key konnte nicht geprüft werden", 502);
  }
  const permissions: string[] = info.permissions;
  const missing = (required: string[]) => permissions.includes("all") ? [] : required.filter((permission) => !permissions.includes(permission));
  if (missing(["asset.read", "album.read", "library.read", "user.read"]).length) {
    fail("Immich-API-Key benötigt asset.read, album.read, library.read und user.read", 403);
  }
  return missing(["album.create", "album.update", "albumAsset.create"]);
}
async function resolveRoots(
  config: AppConfig, key: string, profile: OrganizationCreatorProfile, signal: AbortSignal
): Promise<NativeCreatorRoot[]> {
  organizationCreatorAlbumName([], profile.albumLevels, profile.albumSeparator);
  const libraries = await collectCreatorLibraryRoots(config, key, signal);
  return profile.roots.map((root) => {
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
  function current(request: FastifyRequest, userId: string, profileId: string, revision: string, key: string): OrganizationCreatorProfile {
    const session = getSession(request);
    const row = database.prepare("SELECT role FROM users WHERE id=?").get(userId);
    if (!session || session.id !== userId || row?.role !== "admin" || getImmichApiKey(database, userId, encryptionKey) !== key) {
      fail("Administratorrechte oder persönlicher Immich-Key wurden geändert", 403);
    }
    const profiles = readOrganizationCreatorProfiles(database, encryptionKey, userId);
    if (profiles.revision !== revision) fail("Creator-Profil wurde geändert; erneut prüfen");
    const profile = profiles.profiles.find((item) => item.id === profileId);
    if (!profile) fail("Creator-Profil nicht gefunden", 404);
    return profile;
  }
  app.post("/api/admin/album-organization/creator-native-preview", {
    bodyLimit: 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body, user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    if (!record(body) || Object.keys(body).length !== 2 || !isOrganizationUuid(body.profileId) ||
        typeof body.expectedRevision !== "string" || !/^[0-9a-f]{64}$/.test(body.expectedRevision)) {
      return reply.code(400).send({ message: "Gespeichertes Creator-Profil mit aktueller Revision erforderlich" });
    }
    if (operations.unresolved()) return reply.code(423).send({ message: "Ein Organisationsvorgang ist noch ungelöst" });
    if (previewActive) return reply.code(409).send({ message: "Eine Creator-Vorschau läuft bereits" });
    const key = getImmichApiKey(database, user.id, encryptionKey);
    if (!key) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    const profileId = body.profileId, revision = body.expectedRevision;
    const profile = current(request, user.id, profileId, revision, key);
    previews.delete(user.id);
    previewActive = true;
    try {
      const { roots, preview, missing } = await withOrganizationReadDeadline(async (signal) => {
        const [roots, missing] = await Promise.all([
          resolveRoots(config, key, profile, signal), checkImmich(config, key, signal)
        ]);
        const preview = await runNativeCreator(config, key, profile, roots, signal);
        return { roots, preview, missing };
      });
      current(request, user.id, profileId, revision, key);
      if (operations.unresolved()) fail("Ein Organisationsvorgang wurde gestartet");
      const id = randomUUID();
      previews.set(user.id, { id, userId: user.id, profileId, revision, keyHash: digest(key),
        roots, preview, expires: Date.now() + 10 * 60 * 1000 });
      return { previewId: id, albums: preview.albums, missingWritePermissions: missing };
    } finally { previewActive = false; }
  });
  app.post("/api/admin/album-organization/creator-native-run", {
    bodyLimit: 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body, user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    if (!record(body) || Object.keys(body).length !== 3 || !isOrganizationUuid(body.profileId) ||
        !isOrganizationUuid(body.previewId) || typeof body.expectedRevision !== "string" ||
        !/^[0-9a-f]{64}$/.test(body.expectedRevision)) {
      return reply.code(400).send({ message: "Bestätigte Creator-Vorschau erforderlich" });
    }
    const cached = previews.get(user.id), key = getImmichApiKey(database, user.id, encryptionKey);
    if (!key) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    if (!cached || cached.id !== body.previewId || cached.profileId !== body.profileId ||
        cached.revision !== body.expectedRevision || cached.keyHash !== digest(key) || cached.expires <= Date.now()) {
      return reply.code(409).send({ message: "Creator-Vorschau ist abgelaufen oder wurde geändert; erneut prüfen" });
    }
    if (!cached.preview.albums.length) return reply.code(409).send({ message: "Keine Alben zur Ausführung gefunden" });
    if (operations.unresolved()) return reply.code(423).send({ message: "Ein Organisationsvorgang ist noch ungelöst" });
    const profileId = body.profileId, revision = body.expectedRevision;
    const profile = current(request, user.id, profileId, revision, key);
    await withOrganizationReadDeadline(async (signal) => {
      const [roots, missing] = await Promise.all([
        resolveRoots(config, key, profile, signal), checkImmich(config, key, signal)
      ]);
      if (missing.length) fail(`Immich-Schreibberechtigungen fehlen: ${missing.join(", ")}`, 403);
      if (JSON.stringify(roots) !== JSON.stringify(cached.roots)) fail("Immich-Quellordner wurden geändert; erneut prüfen");
    });
    current(request, user.id, profileId, revision, key);
    if (operations.unresolved() || previews.get(user.id) !== cached) fail("Voraussetzungen wurden geändert; erneut prüfen");
    const operation = backups.reserveOrganizationForCurrentWrite("creator", user.id);
    previews.delete(user.id);
    try {
      operations.beginNativeCreator(operation.id, profileId, revision, cached.roots.map((root) => root.path), cached.preview.albums);
      await runNativeCreator(config, key, profile, cached.roots, AbortSignal.timeout(600000), {
        operationId: operation.id, operations, preview: cached.preview,
        verify: () => {
          current(request, user.id, profileId, revision, key);
          if (operations.get(operation.id)?.state !== "running") fail("Creator-Operation ist nicht mehr aktiv");
        }
      });
      operations.finishNativeCreator(operation.id);
      return { operationId: operation.id, albumCount: cached.preview.albums.length };
    } catch (cause) {
      request.log.error({ err: cause, operationId: operation.id }, "Creator-Lauf fehlgeschlagen");
      try { operations.requireRecovery(operation.id); }
      catch (recoveryError) { throw new AggregateError([cause, recoveryError], "Creator fehlgeschlagen; Recovery-Markierung fehlgeschlagen"); }
      throw Object.assign(new Error("Creator fehlgeschlagen; Ergebnis prüfen, keine automatische Wiederholung", { cause }), { statusCode: 502 });
    }
  });
}
