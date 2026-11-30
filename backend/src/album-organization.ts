import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import type { AppConfig } from "./config.js";
import { requireAdmin } from "./access.js";
import { getImmichApiKey, getSession } from "./auth.js";
import { immichFetch } from "./immich.js";
import type { OrganizationOperations } from "./organization-operations.js";
import { inspectPostgresTools } from "./postgres-tools.js";

const requiredReadPermissions = ["album.read", "asset.read", "library.read"];

export function registerAlbumOrganizationRoutes(
  app: FastifyInstance,
  config: AppConfig,
  database: DatabaseSync,
  encryptionKey: Buffer,
  operations: OrganizationOperations,
  inspectTools = inspectPostgresTools
) {
  app.get("/api/admin/album-organization/postgres-tools", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async () => inspectTools());

  app.get("/api/admin/album-organization/operation", {
    onRequest: async (_request, reply) => { reply.header("cache-control", "no-store"); },
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async () => ({ operation: operations.unresolved() }));

  app.get("/api/admin/album-organization/status", {
    preHandler: async (request, reply) => requireAdmin(database, request, reply)
  }, async (request, reply) => {
    reply.header("cache-control", "no-store");
    const user = getSession(request);
    if (!user) return reply.code(401).send({ message: "Anmeldung erforderlich" });
    const apiKey = getImmichApiKey(database, user.id, encryptionKey);
    if (!apiKey) return { immichApiKeyConfigured: false, immichVersion: null, keyVerification: "unconfigured", missingReadPermissions: [] };

    let response: Response;
    try {
      response = await immichFetch(config, "server/version", apiKey, { signal: AbortSignal.timeout(10000) });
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

    const immichVersion = `${version.major}.${version.minor}.${version.patch}`;
    if (immichVersion !== "3.3.5") {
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
