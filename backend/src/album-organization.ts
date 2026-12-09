import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import type { AppConfig } from "./config.js";
import { requireAdmin } from "./access.js";
import { getImmichApiKey, getSession } from "./auth.js";
import { immichFetch } from "./immich-client.js";
import type { OrganizationOperations } from "./organization-operations.js";
import { inspectPostgresTools } from "./postgres-tools.js";
import { getOrganizationFolderCapacity, listOrganizationFolders } from "./organization-folders.js";
import { collectOrganizationAlbumSnapshot, isOrganizationUuid, supportedOrganizationImmichVersion } from "./organization-album-snapshot.js";
import { collectAlbumAssignmentAnalysis } from "./organization-album-assignments.js";
import { collectOrganizationAlbumAssetInventory } from "./organization-album-assets.js";
import { withOrganizationReadDeadline } from "./organization-read-deadline.js";
import { inspectOrganizationPostgresSchema } from "./organization-postgres-schema.js";
import { collectOrganizationAlbumFileEvidence, collectOrganizationAlbumEligibility } from "./organization-album-file-evidence.js";
import { isOrganizationAssetBlocker, type OrganizationAssetSkipDecision } from "./organization-asset-eligibility.js";
import { parseOrganizationSourceSelection, type OrganizationSourceSelection } from "./organization-source-exclusions.js";
import { readSettings } from "./settings.js";
import { collectOrganizationAlbumTargetPreflight } from "./organization-album-target-preflight.js";
import { collectOrganizationMovePreview } from "./organization-move-preview.js";
import { readOrganizationMovePreview, saveOrganizationMovePreview, deleteOrganizationMovePreview, saveOrganizationMovePreviewBatch } from "./organization-preview-store.js";
import { buildOrganizationPreviewComparison, collectOrganizationPreviewComparison, resolveOrganizationPreviewComparison } from "./organization-preview-comparison.js";
import { refreshOrganizationSourceExclusions } from "./organization-source-exclusion-refresh.js";
import type { ConflictDecision } from "./organization-conflicts.js";
import { organizationPlanId, isOrganizationGlobalDecision, readOrganizationPlan, saveOrganizationPlan,
  deleteOrganizationPlan } from "./organization-plan-store.js";
import { parseOrganizationCreatorProfiles, readOrganizationCreatorProfiles, saveOrganizationCreatorProfiles } from "./organization-creator-profiles.js";
import { collectOrganizationCreatorPreview } from "./organization-creator-preview.js";
import { collectCreatorLibraryRoots, listCreatorLibraryFolders } from "./organization-creator-folders.js";
import { creatorSourceKey, registerCreatorConnectionRoutes } from "./organization-creator-connections.js";

const requiredReadPermissions = ["album.read", "asset.read", "library.read"];

function parseFolderSegments(value: string | undefined): unknown {
  try { return JSON.parse(value ?? ""); }
  catch (error) { throw Object.assign(new Error("Ungültige Ordnerauswahl", { cause: error }), { statusCode: 400 }); }
}

async function readImmichVersion(config: AppConfig, apiKey: string, signal?: AbortSignal): Promise<string> {
  let response: Response;
  try {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(10000);
    response = await immichFetch(config, "server/version", apiKey, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (error) {
    throw Object.assign(new Error("Immich-Version konnte nicht abgefragt werden"), { statusCode: 502, cause: error });
  }
  let version: unknown;
  try {
    version = await response.json();
  } catch (error) {
    throw Object.assign(new Error("Immich liefert eine ungültige Versionsantwort"), { statusCode: 502, cause: error });
  }
  if (!version || typeof version !== "object" || !("major" in version) || !("minor" in version) || !("patch" in version) ||
      ![version.major, version.minor, version.patch].every((part) => typeof part === "number" && Number.isSafeInteger(part) && part >= 0)) {
    throw Object.assign(new Error("Immich liefert eine ungültige Versionsantwort"), { statusCode: 502 });
  }
  signal?.throwIfAborted();
  return `${version.major}.${version.minor}.${version.patch}`;
}

async function requireOrganizationVersion(config: AppConfig, apiKey: string, signal: AbortSignal): Promise<string> {
  const version = await readImmichVersion(config, apiKey, signal);
  if (version !== supportedOrganizationImmichVersion) {
    throw Object.assign(new Error("Immich-Version für die Albumprüfung nicht unterstützt"), { statusCode: 409 });
  }
  return version;
}

export function registerAlbumOrganizationRoutes(
  app: FastifyInstance,
  config: AppConfig,
  database: DatabaseSync,
  encryptionKey: Buffer,
  operations: OrganizationOperations,
  inspectTools = inspectPostgresTools,
  inspectSchema = inspectOrganizationPostgresSchema,
  collectFileEvidence = collectOrganizationAlbumFileEvidence,
  collectTargetPreflight = collectOrganizationAlbumTargetPreflight,
  collectPreview = collectOrganizationMovePreview,
  collectEligibility = collectOrganizationAlbumEligibility,
  collectCreatorPreview = collectOrganizationCreatorPreview
) {
  registerCreatorConnectionRoutes(app, config, database, encryptionKey);
  let creatorPreviewActive = false;
  app.post("/api/admin/album-organization/creator-preview", {
    bodyLimit: 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 2 ||
        !("profileId" in body) || !isOrganizationUuid(body.profileId) ||
        !("expectedRevision" in body) || typeof body.expectedRevision !== "string" || !/^[0-9a-f]{64}$/.test(body.expectedRevision)) {
      return reply.code(400).send({ message: "Gespeichertes Creator-Profil mit aktueller Revision erforderlich" });
    }
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    if (operations.unresolved()) return reply.code(423).send({ message: "Ungelöster Organisationsvorgang sperrt die Creator-Vorschau" });
    const profiles = readOrganizationCreatorProfiles(database, encryptionKey, user.id);
    if (profiles.revision !== body.expectedRevision) return reply.code(409).send({ message: "Creator-Profile wurden geändert; erneut laden" });
    const profile = profiles.profiles.find((item) => item.id === body.profileId);
    if (!profile) return reply.code(404).send({ message: "Persönliches Creator-Profil nicht gefunden" });
    if (profile.folderAlbum?.sourceConnectionId) return reply.code(400).send({ message: "Zusätzliche Quellverbindungen sind nur im Einzelordner-Modus verfügbar" });
    const apiKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    if (creatorPreviewActive) return reply.code(409).send({ message: "Eine Creator-Vorschau läuft bereits; später erneut versuchen" });
    const expectedRevision = body.expectedRevision;
    creatorPreviewActive = true;
    try {
      const result = await withOrganizationReadDeadline((signal) =>
        collectCreatorPreview(config, apiKey, profile, expectedRevision, signal));
      const denied = requireAdmin(database, request, reply);
      if (denied) return denied;
      if (operations.unresolved() || readOrganizationCreatorProfiles(database, encryptionKey, user.id).revision !== profiles.revision ||
          getImmichApiKey(database, user.id, encryptionKey) !== apiKey || getSession(request)?.role !== "admin") {
        return reply.code(409).send({ message: "Voraussetzungen der Creator-Vorschau wurden geändert; erneut prüfen" });
      }
      return result;
    } finally { creatorPreviewActive = false; }
  });
  app.get("/api/admin/album-organization/creator-profiles", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    return readOrganizationCreatorProfiles(database, encryptionKey, user.id);
  });
  app.put("/api/admin/album-organization/creator-profiles", {
    bodyLimit: 160 * 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    if (operations.unresolved()) return reply.code(423).send({ message: "Ungelöster Organisationsvorgang sperrt Profiländerungen" });
    const body = request.body;
    const profiles = body && typeof body === "object" && "profiles" in body
      ? parseOrganizationCreatorProfiles(body.profiles) : [];
    let roots = [...config.organizationRoots];
    if (profiles.some((profile) => profile.folderAlbum?.sourceConnectionId ||
        profile.roots.some((root) => !roots.some((allowed) => allowed.id === root.rootId)))) {
      const connectionIds = [...new Set(profiles.map((profile) => profile.folderAlbum?.sourceConnectionId))];
      const keys = connectionIds.map((id) => ({ id, key: creatorSourceKey(database, encryptionKey, user.id, id) }));
      const catalogKey = getImmichApiKey(database, user.id, encryptionKey);
      if (!catalogKey || keys.some((item) => !item.key)) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
      const sources = await withOrganizationReadDeadline((signal) => Promise.all(keys.map(async ({ id, key }) =>
        ({ id, libraries: await collectCreatorLibraryRoots(config, key, signal, catalogKey) }))));
      const denied = requireAdmin(database, request, reply);
      if (denied) return denied;
      if (getImmichApiKey(database, user.id, encryptionKey) !== catalogKey ||
          keys.some(({ id, key }) => creatorSourceKey(database, encryptionKey, user.id, id) !== key) ||
          getSession(request)?.id !== user.id || operations.unresolved()) {
        return reply.code(409).send({ message: "Voraussetzungen wurden geändert; erneut prüfen" });
      }
      for (const profile of profiles) {
        const source = sources.find((item) => item.id === profile.folderAlbum?.sourceConnectionId);
        const allowed = [...(source?.libraries ?? []), ...(profile.folderAlbum?.sourceConnectionId ? [] : config.organizationRoots)];
        if (profile.roots.some((root) => !allowed.some((item) => item.id === root.rootId))) {
          return reply.code(409).send({ message: "Quellordner gehört nicht zur gewählten Verbindung; Auswahl aktualisieren" });
        }
      }
      roots = [...roots, ...sources.flatMap(({ libraries }) => libraries.map(({ id, label, path }) => ({ id, label, path })))];
    }
    return saveOrganizationCreatorProfiles(database, encryptionKey, user.id, body, roots);
  });
  app.get<{ Querystring: { sourceConnectionId?: string } }>("/api/admin/album-organization/creator-roots", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const sourceId = request.query.sourceConnectionId;
    const apiKey = creatorSourceKey(database, encryptionKey, user.id, sourceId);
    const catalogKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) {
      if (config.organizationRoots.length) return { roots: config.organizationRoots.map(({ id, label }) => ({ id, label })) };
      return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    }
    if (!catalogKey) return reply.code(503).send({ message: "Persönlicher Immich-Key für den Bibliothekskatalog fehlt" });
    const libraries = await withOrganizationReadDeadline((signal) => collectCreatorLibraryRoots(config, apiKey, signal, catalogKey));
    const denied = requireAdmin(database, request, reply);
    if (denied) return denied;
    if (creatorSourceKey(database, encryptionKey, user.id, sourceId) !== apiKey ||
        getImmichApiKey(database, user.id, encryptionKey) !== catalogKey || getSession(request)?.id !== user.id) {
      return reply.code(409).send({ message: "Voraussetzungen wurden geändert; erneut prüfen" });
    }
    const roots = [...(sourceId ? [] : config.organizationRoots.map(({ id, label }) => ({ id, label }))),
      ...libraries.map(({ id, label }) => ({ id, label }))];
    if (roots.length > 32 || new Set(roots.map((root) => root.id)).size !== roots.length) {
      return reply.code(409).send({ message: "Creator-Ordnerroots sind mehrdeutig oder überschreiten die Grenze" });
    }
    return { roots };
  });
  app.get<{ Querystring: { rootId?: string; segments?: string; sourceConnectionId?: string } }>("/api/admin/album-organization/creator-folders", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const segments = parseFolderSegments(request.query.segments);
    const sourceId = request.query.sourceConnectionId;
    if (!sourceId && config.organizationRoots.some((root) => root.id === request.query.rootId)) {
      return listOrganizationFolders(config.organizationRoots, request.query.rootId, segments);
    }
    const apiKey = creatorSourceKey(database, encryptionKey, user.id, sourceId);
    if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    const catalogKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!catalogKey) return reply.code(503).send({ message: "Persönlicher Immich-Key für den Bibliothekskatalog fehlt" });
    const result = await withOrganizationReadDeadline(async (signal) => {
      const roots = await collectCreatorLibraryRoots(config, apiKey, signal, catalogKey);
      const root = roots.find((item) => item.id === request.query.rootId);
      if (!root) throw Object.assign(new Error("Immich-Bibliothekspfad nicht gefunden"), { statusCode: 404 });
      return listCreatorLibraryFolders(config, apiKey, root, segments, signal);
    });
    const denied = requireAdmin(database, request, reply);
    if (denied) return denied;
    if (creatorSourceKey(database, encryptionKey, user.id, sourceId) !== apiKey ||
        getImmichApiKey(database, user.id, encryptionKey) !== catalogKey || getSession(request)?.id !== user.id) {
      return reply.code(409).send({ message: "Voraussetzungen wurden geändert; erneut prüfen" });
    }
    return result;
  });
  app.get("/api/admin/album-organization/folder-roots", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async () => ({ roots: config.organizationRoots.map(({ id, label }) => ({ id, label })) }));

  app.get<{ Querystring: { rootId?: string; segments?: string } }>("/api/admin/album-organization/folders", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request) => {
    return listOrganizationFolders(config.organizationRoots, request.query.rootId, parseFolderSegments(request.query.segments));
  });

  app.get<{ Querystring: { rootId?: string; segments?: string } }>("/api/admin/album-organization/folder-capacity", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request) => {
    return getOrganizationFolderCapacity(config.organizationRoots, request.query.rootId, parseFolderSegments(request.query.segments));
  });

  app.get("/api/admin/album-organization/postgres-tools", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async () => inspectTools());

  app.get("/api/admin/album-organization/operation", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async () => operations.unresolvedStatus());

  app.get<{ Params: { albumId: string } }>("/api/admin/album-organization/albums/:albumId/inventory", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const apiKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    const snapshot = await withOrganizationReadDeadline(async (signal) => {
      const version = await requireOrganizationVersion(config, apiKey, signal);
      return collectOrganizationAlbumSnapshot(config, apiKey, version, request.params.albumId, signal);
    });
    return { albumId: snapshot.albumId, assetCount: snapshot.assetIds.length };
  });

  app.get<{ Params: { albumId: string } }>("/api/admin/album-organization/albums/:albumId/asset-details", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const apiKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    const inventory = await withOrganizationReadDeadline(async (signal) => {
      const version = await requireOrganizationVersion(config, apiKey, signal);
      return collectOrganizationAlbumAssetInventory(config, apiKey, version, request.params.albumId, signal);
    });
    return {
      albumId: inventory.album.albumId, assetCount: inventory.assets.length,
      trashedCount: inventory.assets.filter((asset) => asset.isTrashed).length,
      offlineCount: inventory.assets.filter((asset) => asset.isOffline).length,
      livePhotoCount: inventory.assets.filter((asset) => asset.livePhotoVideoId !== null).length,
      withoutLibraryCount: inventory.assets.filter((asset) => asset.libraryId === null).length
    };
  });

  app.get("/api/admin/album-organization/available-albums", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const apiKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    const version = await readImmichVersion(config, apiKey);
    if (version !== supportedOrganizationImmichVersion) return reply.code(409).send({ message: "Immich-Version für die Albumprüfung nicht unterstützt" });
    const response = await immichFetch(config, "albums", apiKey, { signal: AbortSignal.timeout(10000) });
    let data: unknown;
    try { data = await response.json(); }
    catch (error) { throw Object.assign(new Error("Immich liefert eine ungültige Albumliste"), { statusCode: 502, cause: error }); }
    if (!Array.isArray(data) || data.length > 10_000) {
      throw Object.assign(new Error("Immich liefert eine ungültige oder zu große Albumliste"), { statusCode: 502 });
    }
    const seen = new Set<string>();
    const albums = data.map((item: unknown) => {
      if (!item || typeof item !== "object" || !("id" in item) || !isOrganizationUuid(item.id) ||
          seen.has(item.id) || !("albumName" in item) || typeof item.albumName !== "string" ||
          item.albumName.length > 1024) {
        throw Object.assign(new Error("Immich liefert eine ungültige Albumliste"), { statusCode: 502 });
      }
      seen.add(item.id);
      return { id: item.id, albumName: item.albumName };
    });
    return { albums };
  });

  app.post<{ Body: unknown }>("/api/admin/album-organization/album-overlaps", {
    bodyLimit: 8192,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== "object" || !("albumIds" in body) || !Array.isArray(body.albumIds) ||
        body.albumIds.length < 2 || body.albumIds.length > 10 || !body.albumIds.every(isOrganizationUuid) ||
        new Set(body.albumIds).size !== body.albumIds.length) {
      return reply.code(400).send({ message: "Bitte zwei bis zehn unterschiedliche Alben auswählen" });
    }
    const albumIds: string[] = [...body.albumIds].sort();
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const apiKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    const analysis = await withOrganizationReadDeadline(async (signal) => {
      const version = await requireOrganizationVersion(config, apiKey, signal);
      return collectAlbumAssignmentAnalysis(config, apiKey, version, albumIds.map((albumId) => ({ albumId, targetId: albumId })), [], signal);
    });
    const groups = new Map<string, { albumIds: string[]; assetCount: number }>();
    for (const conflict of analysis.conflicts) {
      const ids = conflict.targets.flatMap((target) => target.albumIds).sort();
      const key = JSON.stringify(ids);
      const group = groups.get(key);
      if (group) group.assetCount++;
      else groups.set(key, { albumIds: ids, assetCount: 1 });
    }
    return { albumIds, groups: [...groups.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, group]) => group) };
  });

  app.post<{ Params: { albumId: string } }>("/api/admin/album-organization/albums/:albumId/file-evidence", {
    bodyLimit: 524288,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const { albumId } = request.params;
    if (!isOrganizationUuid(albumId)) return reply.code(400).send({ message: "Ungültige Albumkennung" });
    const body = request.body;
    const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
    const decisions: OrganizationAssetSkipDecision[] = [];
    let expectedRevision: string | undefined;
    if (body !== undefined) {
      if (!record(body) || Object.keys(body).some((key) => key !== "decisions" && key !== "expectedRevision") ||
          !Array.isArray(body.decisions) || body.decisions.length > 1000 ||
          ("expectedRevision" in body && (typeof body.expectedRevision !== "string" || !/^[0-9a-f]{64}$/.test(body.expectedRevision)))) {
        return reply.code(400).send({ message: "Ungültige Quell-Überspringauswahl" });
      }
      expectedRevision = typeof body.expectedRevision === "string" ? body.expectedRevision : undefined;
      const ids = new Set<string>();
      for (const choice of body.decisions) {
        if (!record(choice) || !isOrganizationUuid(choice.assetId) || choice.action !== "skip" || ids.has(choice.assetId) ||
            Object.keys(choice).some((key) => key !== "assetId" && key !== "action" && key !== "expectedReasons") ||
            !Array.isArray(choice.expectedReasons) || choice.expectedReasons.length === 0 || choice.expectedReasons.length > 12 ||
            !choice.expectedReasons.every(isOrganizationAssetBlocker) ||
            new Set(choice.expectedReasons).size !== choice.expectedReasons.length) {
          return reply.code(400).send({ message: "Ungültige Quell-Überspringauswahl" });
        }
        ids.add(choice.assetId);
        decisions.push({ assetId: choice.assetId, action: "skip", expectedReasons: choice.expectedReasons });
      }
      if (decisions.length > 0 && expectedRevision === undefined) {
        return reply.code(400).send({ message: "Geprüfte Quell-Evidenzversion für Überspringauswahl erforderlich" });
      }
    }
    if (!config.organizationPostgres) {
      return reply.code(503).send({ message: "PostgreSQL-Verbindung für die Albumprüfung ist nicht konfiguriert" });
    }
    const postgres = config.organizationPostgres;
    if (config.organizationRoots.length === 0 || config.organizationSourceMappings.length === 0) {
      return reply.code(503).send({ message: "Quellordner und Immich-Quellpfadzuordnungen sind nicht konfiguriert" });
    }
    if (operations.unresolved()) {
      return reply.code(409).send({ message: "Albumprüfung gesperrt: Ein Organisationsvorgang ist ungelöst" });
    }
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const apiKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    const settings = readSettings(database);
    const maxBytes = settings.organizationPreviewMaxGb * 1_000_000_000;
    const evidence = await withOrganizationReadDeadline(async (signal) => {
      const version = await requireOrganizationVersion(config, apiKey, signal);
      const schema = await inspectSchema(postgres, version, signal);
      const result = await collectFileEvidence(
        config, postgres, apiKey, version,
        [{ albumId, targetId: "evidence-only" }],
        config.organizationRoots, config.organizationSourceMappings, maxBytes, [], signal,
        undefined, undefined, decisions, expectedRevision
      );
      return { version, schema, result };
    });
    const originalBytes = evidence.result.fingerprints.reduce((total, file) => total + file.size, 0);
    const sidecarBytes = evidence.result.sidecarFingerprints.reduce((total, file) => total + file.size, 0);
    if (!Number.isSafeInteger(originalBytes) || !Number.isSafeInteger(sidecarBytes) ||
        originalBytes + sidecarBytes > maxBytes) {
      throw Object.assign(new Error("Dateiprüfung überschreitet das konfigurierte Leselimit"), { statusCode: 422 });
    }
    return {
      albumId, immichVersion: evidence.version, schemaChecked: evidence.schema.checked,
      maxBytes, ready: evidence.result.eligibility.ready, partial: evidence.result.eligibility.partial,
      revision: evidence.result.revision, skipGroups: evidence.result.eligibility.skipGroups,
      eligibility: evidence.result.eligibility.assets.map(({ assetId, reasons, state }) => ({ assetId, reasons, state })),
      counts: {
        assets: evidence.result.eligibility.assets.length,
        eligible: evidence.result.eligibility.eligibleAssetIds.length,
        blocked: evidence.result.eligibility.blockedAssetIds.length,
        skipped: evidence.result.eligibility.skippedAssetIds.length,
        originals: evidence.result.fingerprints.length, originalBytes,
        sidecars: evidence.result.sidecarFingerprints.length, sidecarBytes
      }
    };
  });

  app.post<{ Params: { albumId: string } }>("/api/admin/album-organization/albums/:albumId/target-preflight", {
    bodyLimit: 16384,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body;
    if (!isOrganizationUuid(request.params.albumId) || !body || typeof body !== "object" ||
        !("rootId" in body) || typeof body.rootId !== "string" ||
        !config.organizationRoots.some((root) => root.id === body.rootId) ||
        !("segments" in body) || !Array.isArray(body.segments) || body.segments.length > 64 ||
        !body.segments.every((segment: unknown): segment is string => typeof segment === "string" &&
          segment.length > 0 && segment !== "." && segment !== ".." && !segment.includes("/") && !segment.includes("\0"))) {
      return reply.code(400).send({ message: "Ungültige Album-/Zielordnerauswahl" });
    }
    if (!config.organizationPostgres || config.organizationSourceMappings.length === 0) {
      return reply.code(503).send({ message: "PostgreSQL-Verbindung oder Quellpfadzuordnungen sind nicht konfiguriert" });
    }
    if (operations.unresolved()) {
      return reply.code(409).send({ message: "Zielprüfung gesperrt: Ein Organisationsvorgang ist ungelöst" });
    }
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const apiKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
    const postgres = config.organizationPostgres;
    const selection = { rootId: body.rootId, segments: [...body.segments] };
    const maxBytes = readSettings(database).organizationPreviewMaxGb * 1_000_000_000;
    return withOrganizationReadDeadline(async (signal) => {
      const version = await requireOrganizationVersion(config, apiKey, signal);
      await inspectSchema(postgres, version, signal);
      return collectTargetPreflight(
        config, postgres, apiKey, version, request.params.albumId, selection, maxBytes, signal
      );
    });
  });

  app.get<{ Params: { albumId: string } }>("/api/admin/album-organization/albums/:albumId/preview", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    if (!isOrganizationUuid(request.params.albumId)) return reply.code(400).send({ message: "Ungültige Albumkennung" });
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    return { preview: readOrganizationMovePreview(database, encryptionKey, user.id, request.params.albumId) };
  });

  app.delete<{ Params: { albumId: string } }>("/api/admin/album-organization/albums/:albumId/preview", {
    bodyLimit: 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body;
    if (!isOrganizationUuid(request.params.albumId) || !body || typeof body !== "object" ||
        !("expectedRevision" in body) || typeof body.expectedRevision !== "string" || !/^[0-9a-f]{64}$/.test(body.expectedRevision)) {
      return reply.code(400).send({ message: "Ungültige Vorschau-Version" });
    }
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    deleteOrganizationMovePreview(database, user.id, request.params.albumId, body.expectedRevision);
    return { preview: null };
  });

  for (const method of ["POST", "PUT"] as const) {
    app.route<{ Params: { albumId: string } }>({
      method, url: "/api/admin/album-organization/albums/:albumId/preview", bodyLimit: 524288,
      onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
      preHandler: async (request, reply) => requireAdmin(database, request, reply),
      handler: async (request, reply) => {
        const body = request.body;
        if (!isOrganizationUuid(request.params.albumId) || !body || typeof body !== "object" ||
            !("expectedRevision" in body) || !(body.expectedRevision === null ||
              typeof body.expectedRevision === "string" && /^[0-9a-f]{64}$/.test(body.expectedRevision))) {
          return reply.code(400).send({ message: "Ungültige Vorschau-Version" });
        }
        const user = getSession(request);
        if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
        const current = readOrganizationMovePreview(database, encryptionKey, user.id, request.params.albumId);
        if ((current?.revision ?? null) !== body.expectedRevision) {
          return reply.code(409).send({ message: "Gespeicherte Vorschau wurde geändert; bitte erneut laden" });
        }
        let selection: { rootId: string; segments: string[] };
        let skippedAssetIds: string[] = [];
        let sourceSelection: OrganizationSourceSelection | undefined;
        if (method === "POST") {
          if (!("rootId" in body) || typeof body.rootId !== "string" ||
              !config.organizationRoots.some((root) => root.id === body.rootId) ||
              !("segments" in body) || !Array.isArray(body.segments) || body.segments.length > 64 ||
              !body.segments.every((segment: unknown): segment is string => typeof segment === "string" &&
                segment.length > 0 && segment !== "." && segment !== ".." && !segment.includes("/") && !segment.includes("\0"))) {
            return reply.code(400).send({ message: "Ungültige Vorschau-Zielauswahl" });
          }
          selection = { rootId: body.rootId, segments: [...body.segments] };
          if ("sourceSelection" in body) sourceSelection = parseOrganizationSourceSelection(body.sourceSelection);
        } else {
          if (!current || !("skippedAssetIds" in body) || !Array.isArray(body.skippedAssetIds) ||
              body.skippedAssetIds.length > current.assets.length || !body.skippedAssetIds.every(isOrganizationUuid) ||
              new Set(body.skippedAssetIds).size !== body.skippedAssetIds.length ||
              body.skippedAssetIds.some((id: string) => !current.assets.some((asset) => asset.assetId === id))) {
            return reply.code(400).send({ message: "Ungültige Vorschau-Entscheidungen" });
          }
          selection = structuredClone(current.selection);
          skippedAssetIds = [...body.skippedAssetIds];
          if ("sourceSelection" in body) return reply.code(400).send({ message: "Quell-Ausschlüsse nur durch neue Vorschau ändern" });
          if (current.sourceExclusions) sourceSelection = {
            revision: current.sourceExclusions.revision,
            decisions: current.sourceExclusions.assets.map((asset) => ({
              assetId: asset.assetId, action: "skip", expectedReasons: asset.reasons
            }))
          };
        }
        if (!config.organizationPostgres || !config.organizationSourceMappings.length) {
          return reply.code(503).send({ message: "PostgreSQL-Verbindung oder Quellpfadzuordnungen sind nicht konfiguriert" });
        }
        if (operations.unresolved()) return reply.code(409).send({ message: "Vorschau gesperrt: Ein Organisationsvorgang ist ungelöst" });
        const apiKey = getImmichApiKey(database, user.id, encryptionKey);
        if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
        const postgres = config.organizationPostgres;
        const expectedRevision = body.expectedRevision;
        const maxBytes = readSettings(database).organizationPreviewMaxGb * 1_000_000_000;
        return withOrganizationReadDeadline(async (signal) => {
          const version = await requireOrganizationVersion(config, apiKey, signal);
          await inspectSchema(postgres, version, signal);
          const preview = await collectPreview(
            config, postgres, apiKey, version, request.params.albumId, selection, maxBytes, skippedAssetIds, signal,
            undefined, undefined, maxBytes, sourceSelection
          );
          if (method === "PUT" && current && preview.snapshotId !== current.snapshotId) {
            throw Object.assign(new Error("Quellen oder Ziele haben sich geändert; Vorschau neu berechnen und Entscheidungen erneut treffen"),
              { statusCode: 409 });
          }
          signal.throwIfAborted();
          requireAdmin(database, request, reply);
          if (reply.sent) return reply;
          if (operations.unresolved() || getImmichApiKey(database, user.id, encryptionKey) !== apiKey) {
            return reply.code(409).send({ message: "Operationsstatus oder persönlicher Key wurde während der Vorschau geändert" });
          }
          saveOrganizationMovePreview(database, encryptionKey, user.id, preview, expectedRevision);
          return { preview };
        });
      }
    });
  }

  app.get<{ Querystring: { albumIds?: string } }>("/api/admin/album-organization/plans", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const ids: unknown = parseFolderSegments(request.query.albumIds);
    if (!Array.isArray(ids) || !ids.every(isOrganizationUuid)) return reply.code(400).send({ message: "Ungültige Albumkennungen" });
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    return { plan: readOrganizationPlan(database, encryptionKey, user.id, organizationPlanId(ids)) };
  });

  app.delete<{ Params: { planId: string } }>("/api/admin/album-organization/plans/:planId", {
    bodyLimit: 1024,
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    const body = request.body;
    if (!/^[0-9a-f]{64}$/.test(request.params.planId) || !body || typeof body !== "object" ||
        !("expectedRevision" in body) || typeof body.expectedRevision !== "string" || !/^[0-9a-f]{64}$/.test(body.expectedRevision)) {
      return reply.code(400).send({ message: "Ungültige Gesamtplan-Version" });
    }
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    if (operations.unresolved()) return reply.code(409).send({ message: "Gesamtplanung gesperrt: Ein Organisationsvorgang ist ungelöst" });
    deleteOrganizationPlan(database, user.id, request.params.planId, body.expectedRevision);
    return { plan: null };
  });

  for (const url of ["/api/admin/album-organization/preview-comparison", "/api/admin/album-organization/plans",
    "/api/admin/album-organization/source-exclusions"]) {
    app.post(url, {
      bodyLimit: 1024 * 1024,
      onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
      preHandler: async (request, reply) => requireAdmin(database, request, reply)
    }, async (request, reply) => {
      const body = request.body;
      if (!body || typeof body !== "object" || !("previews" in body) || !Array.isArray(body.previews) ||
          body.previews.length < 2 || body.previews.length > 10 ||
          !body.previews.every((item: unknown): item is { albumId: string; expectedRevision: string } =>
            item !== null && typeof item === "object" && "albumId" in item && isOrganizationUuid(item.albumId) &&
            "expectedRevision" in item && typeof item.expectedRevision === "string" && /^[0-9a-f]{64}$/.test(item.expectedRevision)) ||
          new Set(body.previews.map((item) => item.albumId)).size !== body.previews.length) {
        return reply.code(400).send({ message: "Zwei bis zehn eindeutige Albumvorschauen mit gültigen Versionen erforderlich" });
      }
      const hasDecisions = "decisions" in body;
      let confirmedSourceExclusions: string[] = [];
      if ("confirmedSourceExclusions" in body) {
        if (!hasDecisions || !Array.isArray(body.confirmedSourceExclusions) || body.confirmedSourceExclusions.length > 1000 ||
            !body.confirmedSourceExclusions.every(isOrganizationUuid) ||
            new Set(body.confirmedSourceExclusions).size !== body.confirmedSourceExclusions.length) {
          return reply.code(400).send({ message: "Ungültige globale Quell-Ausschlussbestätigung" });
        }
        confirmedSourceExclusions = [...body.confirmedSourceExclusions];
      }
      let decisions: ConflictDecision[] = [];
      let expectedComparisonId = "";
      if (hasDecisions) {
        if (!("expectedComparisonId" in body) || typeof body.expectedComparisonId !== "string" ||
            !/^[0-9a-f]{64}$/.test(body.expectedComparisonId) || !Array.isArray(body.decisions) || body.decisions.length > 1000 ||
            !body.decisions.every(isOrganizationGlobalDecision)) {
          return reply.code(400).send({ message: "Ungültige globale Zielentscheidungen oder Vergleichskennung" });
        }
        decisions = structuredClone(body.decisions);
        expectedComparisonId = body.expectedComparisonId;
      } else if ("expectedComparisonId" in body) {
        return reply.code(400).send({ message: "Globale Zielentscheidungen fehlen" });
      }
      const persist = url.endsWith("/plans");
      const refreshSources = url.endsWith("/source-exclusions");
      if (refreshSources && (!hasDecisions || decisions.length !== 0 || confirmedSourceExclusions.length === 0)) {
        return reply.code(400).send({ message: "Ausdrückliche globale Quell-Bestätigung ohne Zielentscheidungen erforderlich" });
      }
      let expectedPlanRevision: string | null = null;
      if (persist) {
        if (!hasDecisions || !("expectedPlanRevision" in body) || !(body.expectedPlanRevision === null ||
            typeof body.expectedPlanRevision === "string" && /^[0-9a-f]{64}$/.test(body.expectedPlanRevision))) {
          return reply.code(400).send({ message: "Geprüfte Entscheidungen und erwartete Gesamtplan-Version erforderlich" });
        }
        expectedPlanRevision = body.expectedPlanRevision;
      } else if ("expectedPlanRevision" in body) {
        return reply.code(400).send({ message: "Gesamtplanung nur am Speicher-Endpunkt erlaubt" });
      }
      const user = getSession(request);
      if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
      const references = structuredClone(body.previews);
      if (persist && (readOrganizationPlan(database, encryptionKey, user.id,
        organizationPlanId(references.map((reference) => reference.albumId)))?.revision ?? null) !== expectedPlanRevision) {
        return reply.code(409).send({ message: "Gesamtplanung wurde geändert; gespeicherten Stand erneut laden" });
      }
      const previews = references.map(({ albumId, expectedRevision }) => {
        const preview = readOrganizationMovePreview(database, encryptionKey, user.id, albumId);
        if (!preview || preview.revision !== expectedRevision) {
          throw Object.assign(new Error("Eigene gespeicherte Albumvorschau fehlt oder wurde geändert; erneut laden"), { statusCode: 409 });
        }
        return preview;
      });
      if (!config.organizationPostgres || !config.organizationSourceMappings.length) {
        return reply.code(503).send({ message: "PostgreSQL-Verbindung oder Quellpfadzuordnungen sind nicht konfiguriert" });
      }
      if (operations.unresolved()) return reply.code(409).send({ message: "Vergleich gesperrt: Ein Organisationsvorgang ist ungelöst" });
      const apiKey = getImmichApiKey(database, user.id, encryptionKey);
      if (!apiKey) return reply.code(503).send({ message: "Persönlicher Immich-API-Key ist nicht konfiguriert" });
      const postgres = config.organizationPostgres;
      const maxBytes = readSettings(database).organizationPreviewMaxGb * 1_000_000_000;
      return withOrganizationReadDeadline(async (signal) => {
        const version = await requireOrganizationVersion(config, apiKey, signal);
        await inspectSchema(postgres, version, signal);
        const storedComparison = buildOrganizationPreviewComparison(previews);
        const result = refreshSources ? await refreshOrganizationSourceExclusions(
          config, postgres, apiKey, version, previews, expectedComparisonId, confirmedSourceExclusions,
          maxBytes, signal, collectEligibility, collectPreview
        ) : storedComparison.sourceExclusionsRequireRefresh ? storedComparison :
          await collectOrganizationPreviewComparison(config, postgres, apiKey, version, previews, maxBytes, signal, collectPreview);
        signal.throwIfAborted();
        requireAdmin(database, request, reply);
        if (reply.sent) return reply;
        if (operations.unresolved() || getImmichApiKey(database, user.id, encryptionKey) !== apiKey ||
            references.some(({ albumId, expectedRevision }) =>
              readOrganizationMovePreview(database, encryptionKey, user.id, albumId)?.revision !== expectedRevision)) {
          return reply.code(409).send({ message: "Operationsstatus, persönlicher Key oder gespeicherte Vorschauen wurden während des Vergleichs geändert" });
        }
        if (refreshSources) {
          saveOrganizationMovePreviewBatch(database, encryptionKey, user.id, result.previews,
            new Map(references.map((reference) => [reference.albumId, reference.expectedRevision])));
          return result;
        }
        if (result.sourceExclusionsRequireRefresh && hasDecisions) {
          return reply.code(409).send({ message: "Widersprüchliche Quell-Auswahl zuerst ausdrücklich für alle Alben neu berechnen" });
        }
        if (!hasDecisions) return result;
        const resolution = resolveOrganizationPreviewComparison(result, expectedComparisonId, decisions, confirmedSourceExclusions);
        return persist ? { plan: saveOrganizationPlan(database, encryptionKey, user.id, result, resolution, expectedPlanRevision) } :
          { ...result, resolution };
      });
    });
  }

  app.get("/api/admin/album-organization/status", {
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const apiKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) return { immichApiKeyConfigured: false, immichVersion: null, keyVerification: "unconfigured", missingReadPermissions: [] };

    const immichVersion = await readImmichVersion(config, apiKey);
    if (immichVersion !== supportedOrganizationImmichVersion) {
      return { immichApiKeyConfigured: true, immichVersion, keyVerification: "unsupported", missingReadPermissions: [] };
    }

    let keyData: unknown;
    try {
      const keyResponse = await immichFetch(config, "api-keys/me", apiKey, { signal: AbortSignal.timeout(10000) });
      keyData = await keyResponse.json();
    } catch (error) {
      throw Object.assign(new Error("Immich-API-Key konnte nicht geprüft werden"), { statusCode: 502, cause: error });
    }
    if (!keyData || typeof keyData !== "object" || !("permissions" in keyData) ||
        !Array.isArray(keyData.permissions) || !keyData.permissions.every((permission: unknown) => typeof permission === "string")) {
      throw Object.assign(new Error("Immich liefert eine ungültige Antwort zur API-Key-Prüfung"), { statusCode: 502 });
    }
    const permissions: string[] = keyData.permissions;
    const missingReadPermissions = permissions.includes("all")
      ? []
      : requiredReadPermissions.filter((permission) => !permissions.includes(permission));
    return { immichApiKeyConfigured: true, immichVersion, keyVerification: "verified", missingReadPermissions };
  });
}
