import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { encryptSecret, decryptSecret } from "./crypto.js";
import type { OrganizationRoot } from "./organization-folders.js";

export type OrganizationCreatorProfile = {
  id: string;
  name: string;
  roots: Array<{ rootId: string; segments: string[] }>;
  albumLevels: number[];
  albumSeparator: string;
  includeAssignedAssets: boolean;
  folderAlbum?: { includeSubfolders: boolean; albumId?: string; sourceConnectionId?: string };
};
export type OrganizationCreatorProfiles = { revision: string | null; profiles: OrganizationCreatorProfile[] };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const revision = (value: unknown): value is string | null => value === null || typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const maxBytes = 128 * 1024;
function invalid(): never { throw Object.assign(new Error("Ungültige Creator-Profile"), { statusCode: 400 }); }
function exact(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => key in value);
}
export function parseOrganizationCreatorProfiles(value: unknown): OrganizationCreatorProfile[] {
  if (!Array.isArray(value) || value.length > 20 || Buffer.byteLength(JSON.stringify(value)) > maxBytes) invalid();
  const ids = new Set<string>(), names = new Set<string>();
  return value.map((profile: unknown) => {
    if (!record(profile) || !exact(profile, ["id", "name", "roots", "albumLevels", "albumSeparator", "includeAssignedAssets",
        ...("folderAlbum" in profile ? ["folderAlbum"] : [])]) ||
        !uuid(profile.id) || ids.has(profile.id) || typeof profile.name !== "string" || !profile.name.trim() ||
        profile.name !== profile.name.trim() || profile.name.length > 80 || /[\u0000-\u001f\u007f]/.test(profile.name) ||
        names.has(profile.name.toLocaleLowerCase("de-DE")) ||
        !Array.isArray(profile.roots) || profile.roots.length < 1 || profile.roots.length > 10 ||
        !Array.isArray(profile.albumLevels) || !profile.albumLevels.length || profile.albumLevels.length > 16 ||
        !profile.albumLevels.every((level: unknown) => typeof level === "number" && Number.isInteger(level) &&
          (level === -1 || level >= 1 && level <= 64)) ||
        new Set(profile.albumLevels).size !== profile.albumLevels.length ||
        profile.albumLevels.includes(-1) && profile.albumLevels.length !== 1 ||
        typeof profile.albumSeparator !== "string" || !profile.albumSeparator.length || profile.albumSeparator.length > 16 ||
        /[\u0000-\u001f\u007f/\\]/.test(profile.albumSeparator) || typeof profile.includeAssignedAssets !== "boolean") invalid();
    let folderAlbum: OrganizationCreatorProfile["folderAlbum"];
    if ("folderAlbum" in profile) {
      const options = profile.folderAlbum;
      if (!record(options) || !exact(options, ["includeSubfolders", ...("albumId" in options ? ["albumId"] : []),
          ...("sourceConnectionId" in options ? ["sourceConnectionId"] : [])]) ||
          typeof options.includeSubfolders !== "boolean" || "albumId" in options && !uuid(options.albumId) ||
          "sourceConnectionId" in options && !uuid(options.sourceConnectionId) ||
          profile.roots.length !== 1) invalid();
      folderAlbum = { includeSubfolders: options.includeSubfolders,
        ...(typeof options.albumId === "string" ? { albumId: options.albumId } : {}),
        ...(typeof options.sourceConnectionId === "string" ? { sourceConnectionId: options.sourceConnectionId } : {}) };
    }
    ids.add(profile.id); names.add(profile.name.toLocaleLowerCase("de-DE"));
    const roots = profile.roots.map((root: unknown) => {
      if (!record(root) || !exact(root, ["rootId", "segments"]) || typeof root.rootId !== "string" ||
          !/^[a-zA-Z0-9_-]{1,64}$/.test(root.rootId) || !Array.isArray(root.segments) || root.segments.length > 64 ||
          !root.segments.every((segment: unknown) => typeof segment === "string" && segment.length > 0 &&
            segment.length <= 255 && segment !== "." && segment !== ".." && !segment.includes("/") &&
            !/[\u0000-\u001f\u007f]/.test(segment))) invalid();
      return { rootId: root.rootId, segments: [...root.segments] as string[] };
    });
    for (const [index, root] of roots.entries()) {
      if (roots.slice(0, index).some((other) => root.rootId === other.rootId &&
          (root.segments.every((part, i) => other.segments[i] === part) ||
           other.segments.every((part, i) => root.segments[i] === part)))) invalid();
    }
    return { id: profile.id, name: profile.name, roots, albumLevels: [...profile.albumLevels] as number[],
      albumSeparator: profile.albumSeparator, includeAssignedAssets: profile.includeAssignedAssets,
      ...(folderAlbum ? { folderAlbum } : {}) };
  });
}
export function readOrganizationCreatorProfiles(database: DatabaseSync, key: Buffer, userId: string): OrganizationCreatorProfiles {
  const row = database.prepare("SELECT revision, payload FROM organization_creator_profiles WHERE user_id=?").get(userId);
  if (!row) return { revision: null, profiles: [] };
  try {
    if (!revision(row.revision) || row.revision === null || typeof row.payload !== "string" || row.payload.length > maxBytes * 2) {
      throw new Error("Ungültiger Profilumschlag");
    }
    const envelope: unknown = JSON.parse(decryptSecret(row.payload, key));
    if (!record(envelope) || !exact(envelope, ["schemaVersion", "userId", "revision", "profiles"]) ||
        envelope.schemaVersion !== 1 || envelope.userId !== userId || envelope.revision !== row.revision) {
      throw new Error("Profilzuordnung stimmt nicht überein");
    }
    return { revision: row.revision, profiles: parseOrganizationCreatorProfiles(envelope.profiles) };
  } catch (cause) { throw new Error("Gespeicherte Creator-Profile konnten nicht sicher gelesen werden", { cause }); }
}
export function saveOrganizationCreatorProfiles(
  database: DatabaseSync, key: Buffer, userId: string, value: unknown, roots: readonly OrganizationRoot[]
): OrganizationCreatorProfiles {
  if (!record(value) || !exact(value, ["expectedRevision", "profiles"]) || !revision(value.expectedRevision)) invalid();
  const profiles = parseOrganizationCreatorProfiles(value.profiles);
  if (profiles.some((profile) => profile.roots.some((root) => !roots.some((allowed) => allowed.id === root.rootId)))) {
    throw Object.assign(new Error("Creator-Profil enthält eine nicht mehr freigegebene Root; Auswahl aktualisieren"), { statusCode: 409 });
  }
  const next = createHash("sha256").update(randomUUID()).digest("hex");
  const payload = encryptSecret(JSON.stringify({ schemaVersion: 1, userId, revision: next, profiles }), key);
  database.exec("BEGIN IMMEDIATE");
  try {
    const current = readOrganizationCreatorProfiles(database, key, userId);
    if (current.revision !== value.expectedRevision) {
      throw Object.assign(new Error("Creator-Profile wurden geändert; bitte erneut laden"), { statusCode: 409 });
    }
    database.prepare(`INSERT INTO organization_creator_profiles(user_id, revision, payload) VALUES(?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision, payload=excluded.payload`).run(userId, next, payload);
    database.exec("COMMIT");
    return { revision: next, profiles };
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}
