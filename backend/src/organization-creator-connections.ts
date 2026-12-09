import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import type { AppConfig } from "./config.js";
import { requireAdmin } from "./access.js";
import { getImmichApiKey, getSession } from "./auth.js";
import { encryptSecret, decryptSecret } from "./crypto.js";
import { immichFetch } from "./immich-client.js";
import { isOrganizationUuid } from "./organization-album-snapshot.js";
import { withOrganizationReadDeadline } from "./organization-read-deadline.js";
import { readOrganizationCreatorProfiles } from "./organization-creator-profiles.js";

type CreatorConnection = { id: string; label: string; ownerId: string; apiKey: string };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function fail(message: string, statusCode = 409): never {
  throw Object.assign(new Error(message), { statusCode });
}
function validLabel(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && value.length > 0 &&
    value.length <= 80 && !/[\u0000-\u001f\u007f]/.test(value);
}
function validKey(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4096 && !/[\s\u0000-\u001f\u007f]/.test(value);
}
export function readCreatorConnections(database: DatabaseSync, key: Buffer, userId: string): CreatorConnection[] {
  const rows = database.prepare("SELECT id, payload FROM organization_creator_connections WHERE user_id=? ORDER BY id").all(userId);
  if (rows.length > 8) fail("Zu viele gespeicherte Quellverbindungen", 500);
  return rows.map((row) => {
    if (!isOrganizationUuid(row.id) || typeof row.payload !== "string" || row.payload.length > 16384) {
      fail("Ungültige gespeicherte Quellverbindung", 500);
    }
    const value: unknown = JSON.parse(decryptSecret(row.payload, key));
    if (!record(value) || Object.keys(value).length !== 6 || value.userId !== userId || value.id !== row.id ||
        value.schemaVersion !== 1 || !validLabel(value.label) || !isOrganizationUuid(value.ownerId) || !validKey(value.apiKey)) {
      fail("Gespeicherte Quellverbindung konnte nicht sicher gelesen werden", 500);
    }
    return { id: row.id, label: value.label, ownerId: value.ownerId, apiKey: value.apiKey };
  });
}
export function creatorSourceKey(database: DatabaseSync, key: Buffer, userId: string, connectionId?: string): string {
  if (connectionId === undefined) return getImmichApiKey(database, userId, key);
  if (!isOrganizationUuid(connectionId)) fail("Ungültige Quellverbindung", 400);
  const connection = readCreatorConnections(database, key, userId).find((item) => item.id === connectionId);
  if (!connection) fail("Quellverbindung ist nicht mehr verfügbar; Auswahl aktualisieren");
  return connection.apiKey;
}
export function registerCreatorConnectionRoutes(
  app: FastifyInstance, config: AppConfig, database: DatabaseSync, encryptionKey: Buffer
): void {
  const options = {
    onRequest: async (_request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) => requireAdmin(database, request, reply)
  };
  app.get("/api/admin/album-organization/creator-connections", options, async (request) => {
    const user = getSession(request);
    if (!user) fail("Anmeldung erforderlich", 401);
    return { connections: readCreatorConnections(database, encryptionKey, user.id).map(({ id, label, ownerId }) => ({ id, label, ownerId })) };
  });
  app.post("/api/admin/album-organization/creator-connections", { ...options, bodyLimit: 8192 }, async (request, reply) => {
    const user = getSession(request), body = request.body;
    if (!user) fail("Anmeldung erforderlich", 401);
    if (!record(body) || Object.keys(body).length !== 2 || !validLabel(body.label) || !validKey(body.apiKey)) {
      fail("Name und gültiger Quell-API-Key erforderlich", 400);
    }
    const { label, apiKey } = body;
    const ownerId = await withOrganizationReadDeadline(async (signal) => {
      const owner: unknown = await (await immichFetch(config, "users/me", apiKey, { signal })).json();
      const info: unknown = await (await immichFetch(config, "api-keys/me", apiKey, { signal })).json();
      if (!record(owner) || !isOrganizationUuid(owner.id) || !record(info) || !Array.isArray(info.permissions) ||
          !info.permissions.every((permission: unknown) => typeof permission === "string")) {
        fail("Quellkonto konnte nicht geprüft werden", 502);
      }
      const permissions: string[] = info.permissions;
      if (!permissions.includes("all") && ["user.read", "asset.read", "folder.read"].some((permission) => !permissions.includes(permission))) {
        fail("Quell-Key benötigt user.read, asset.read und folder.read", 403);
      }
      return owner.id;
    });
    const denied = requireAdmin(database, request, reply);
    if (denied) return denied;
    if (getSession(request)?.id !== user.id) fail("Anmeldung wurde geändert", 403);
    const connections = readCreatorConnections(database, encryptionKey, user.id);
    if (connections.length >= 8) fail("Höchstens acht zusätzliche Quellverbindungen erlaubt", 422);
    if (connections.some((item) => item.label.toLocaleLowerCase("de-DE") === label.toLocaleLowerCase("de-DE") || item.apiKey === apiKey)) {
      fail("Name oder Quell-Key ist bereits gespeichert");
    }
    const id = randomUUID();
    const payload = encryptSecret(JSON.stringify({ schemaVersion: 1, userId: user.id, id, label, ownerId, apiKey }), encryptionKey);
    database.prepare("INSERT INTO organization_creator_connections(user_id,id,payload) VALUES(?,?,?)").run(user.id, id, payload);
    return reply.code(201).send({ id, label, ownerId });
  });
  app.delete<{ Params: { id: string } }>("/api/admin/album-organization/creator-connections/:id", options, async (request) => {
    const user = getSession(request);
    if (!user) fail("Anmeldung erforderlich", 401);
    if (!isOrganizationUuid(request.params.id)) fail("Ungültige Quellverbindung", 400);
    if (readOrganizationCreatorProfiles(database, encryptionKey, user.id).profiles.some(
      (profile) => profile.folderAlbum?.sourceConnectionId === request.params.id)) {
      fail("Quellverbindung wird noch von gemerkten Auswahlen verwendet. Diese zuerst löschen; Immich-Alben bleiben erhalten.");
    }
    const result = database.prepare("DELETE FROM organization_creator_connections WHERE user_id=? AND id=?").run(user.id, request.params.id);
    if (result.changes !== 1) fail("Quellverbindung nicht gefunden", 404);
    return { deleted: true };
  });
}
