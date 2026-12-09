import type { AppConfig } from "./config.js";
import { immichFetch } from "./immich-client.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const pageSize = 1000;
const maxAssets = 100_000;

export const supportedOrganizationImmichVersion = "3.3.5";
export function isOrganizationUuid(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export function organizationAlbumOwnedBy(value: Record<string, unknown>, ownerId: string): boolean {
  if (!Array.isArray(value.albumUsers) || !value.albumUsers.length) return false;
  const owners: string[] = [], users = new Set<string>();
  for (const entry of value.albumUsers) {
    if (!entry || typeof entry !== "object" || !entry.user || typeof entry.user !== "object" ||
        !isOrganizationUuid(entry.user.id) || users.has(entry.user.id) ||
        !["owner", "editor", "viewer"].includes(entry.role)) return false;
    users.add(entry.user.id);
    if (entry.role === "owner") owners.push(entry.user.id);
  }
  return owners.length === 1 && owners[0] === ownerId && (!("ownerId" in value) || value.ownerId === ownerId);
}

type AlbumMarker = { id: string; updatedAt: string; assetCount: number };
export type OrganizationAlbumSnapshot = { albumId: string; updatedAt: string; assetIds: string[] };

function invalidResponse(): Error {
  return Object.assign(new Error("Immich liefert eine ungültige oder unvollständige Albumantwort"), { statusCode: 502 });
}

function marker(value: unknown, albumId: string): AlbumMarker {
  if (!value || typeof value !== "object" || !("id" in value) || value.id !== albumId ||
      !("updatedAt" in value) || typeof value.updatedAt !== "string" ||
      !Number.isFinite(Date.parse(value.updatedAt)) ||
      !("assetCount" in value) || typeof value.assetCount !== "number" ||
      !Number.isSafeInteger(value.assetCount) || value.assetCount < 0) {
    throw invalidResponse();
  }
  if (value.assetCount > maxAssets) {
    throw Object.assign(new Error(`Album überschreitet die Prüfgrenze von ${maxAssets} Assets`), { statusCode: 422 });
  }
  return { id: albumId, updatedAt: value.updatedAt, assetCount: value.assetCount };
}

async function json(response: Response): Promise<unknown> {
  try { return await response.json(); }
  catch (error) { throw Object.assign(new Error("Immich liefert eine ungültige JSON-Antwort", { cause: error }), { statusCode: 502 }); }
}

function readSignal(signal?: AbortSignal): AbortSignal {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(10000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function readAlbumMarker(config: AppConfig, apiKey: string, albumId: string, signal?: AbortSignal): Promise<AlbumMarker> {
  const albumPath = `albums/${encodeURIComponent(albumId)}`;
  return marker(await json(await immichFetch(config, albumPath, apiKey, {
    signal: readSignal(signal)
  })), albumId);
}

export async function verifyOrganizationAlbumSnapshotMarker(
  config: AppConfig, apiKey: string, snapshot: OrganizationAlbumSnapshot, signal?: AbortSignal
): Promise<void> {
  if (!isOrganizationUuid(snapshot.albumId)) {
    throw Object.assign(new Error("Ungültige Albumkennung"), { statusCode: 400 });
  }
  const current = await readAlbumMarker(config, apiKey, snapshot.albumId, signal);
  if (current.updatedAt !== snapshot.updatedAt || current.assetCount !== snapshot.assetIds.length) {
    throw Object.assign(new Error("Album hat sich während der Prüfung mehrerer Alben geändert"), { statusCode: 409 });
  }
}

export async function collectOrganizationAlbumSnapshot(
  config: AppConfig, apiKey: string, version: string, albumId: string, signal?: AbortSignal
): Promise<OrganizationAlbumSnapshot> {
  if (version !== supportedOrganizationImmichVersion) throw new Error("Immich-Version für die Albumprüfung nicht unterstützt");
  if (!isOrganizationUuid(albumId)) {
    throw Object.assign(new Error("Ungültige Albumkennung"), { statusCode: 400 });
  }
  const before = await readAlbumMarker(config, apiKey, albumId, signal);
  const ids = new Set<string>();
  for (let page = 1; ; page++) {
    const data = await json(await immichFetch(config, "search/metadata", apiKey, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ albumIds: [albumId], page, size: pageSize }),
      signal: readSignal(signal)
    }));
    if (!data || typeof data !== "object" || !("assets" in data) || !data.assets ||
        typeof data.assets !== "object" || !("items" in data.assets) || !Array.isArray(data.assets.items) ||
        data.assets.items.length > pageSize || !("count" in data.assets) || data.assets.count !== data.assets.items.length ||
        !("total" in data.assets) || data.assets.total !== data.assets.items.length ||
        !("nextPage" in data.assets) ||
        !(data.assets.nextPage === null || data.assets.nextPage === String(page + 1))) {
      throw invalidResponse();
    }
    for (const asset of data.assets.items) {
      if (!asset || typeof asset !== "object" || !("id" in asset) ||
          typeof asset.id !== "string" || !uuid.test(asset.id) || ids.has(asset.id)) throw invalidResponse();
      ids.add(asset.id);
      if (ids.size > before.assetCount || ids.size > maxAssets) throw invalidResponse();
    }
    if (data.assets.nextPage === null) break;
    if (data.assets.items.length !== pageSize || ids.size >= before.assetCount) throw invalidResponse();
  }
  const after = await readAlbumMarker(config, apiKey, albumId, signal);
  signal?.throwIfAborted();
  if (before.assetCount !== ids.size || after.assetCount !== before.assetCount || after.updatedAt !== before.updatedAt) {
    throw Object.assign(new Error("Album oder Asset-Liste ist unvollständig oder hat sich während der Prüfung geändert"), { statusCode: 409 });
  }
  return { albumId, updatedAt: before.updatedAt, assetIds: [...ids].sort() };
}
