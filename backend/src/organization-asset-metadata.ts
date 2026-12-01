import type { AppConfig } from "./config.js";
import { immichFetch } from "./immich-client.js";
import { isOrganizationUuid, supportedOrganizationImmichVersion } from "./organization-album-snapshot.js";

export type OrganizationAssetMetadata = {
  id: string;
  ownerId: string;
  originalPath: string;
  originalFileName: string;
  libraryId: string | null;
  livePhotoVideoId: string | null;
  updatedAt: string;
  isTrashed: boolean;
  isOffline: boolean;
};

function invalidResponse(): Error {
  return Object.assign(new Error("Immich liefert ungültige oder unvollständige Asset-Metadaten"), { statusCode: 502 });
}

function nullableId(value: unknown): value is string | null {
  return value === null || isOrganizationUuid(value);
}

function metadata(value: unknown, id: string): OrganizationAssetMetadata {
  if (!value || typeof value !== "object" || !("id" in value) || value.id !== id ||
      !("ownerId" in value) || !isOrganizationUuid(value.ownerId) ||
      !("originalPath" in value) || typeof value.originalPath !== "string" ||
      !value.originalPath || value.originalPath.includes("\0") ||
      !("originalFileName" in value) || typeof value.originalFileName !== "string" ||
      !value.originalFileName || value.originalFileName.includes("\0") ||
      !("libraryId" in value) || !nullableId(value.libraryId) ||
      !("livePhotoVideoId" in value) || !nullableId(value.livePhotoVideoId) ||
      !("updatedAt" in value) || typeof value.updatedAt !== "string" ||
      !Number.isFinite(Date.parse(value.updatedAt)) ||
      !("isTrashed" in value) || typeof value.isTrashed !== "boolean" ||
      !("isOffline" in value) || typeof value.isOffline !== "boolean") {
    throw invalidResponse();
  }
  return {
    id, ownerId: value.ownerId, originalPath: value.originalPath, originalFileName: value.originalFileName,
    libraryId: value.libraryId, livePhotoVideoId: value.livePhotoVideoId, updatedAt: value.updatedAt,
    isTrashed: value.isTrashed, isOffline: value.isOffline
  };
}

export async function collectOrganizationAssetMetadata(
  config: AppConfig, apiKey: string, version: string, assetIds: readonly string[], signal?: AbortSignal
): Promise<OrganizationAssetMetadata[]> {
  if (version !== supportedOrganizationImmichVersion) throw new Error("Immich-Version für die Assetprüfung nicht unterstützt");
  if (!apiKey) throw new Error("Immich API ist nicht konfiguriert");
  if (!Array.isArray(assetIds) || assetIds.length === 0 || assetIds.length > 1000 ||
      !assetIds.every(isOrganizationUuid) || new Set(assetIds).size !== assetIds.length) {
    throw Object.assign(new Error("Ungültige, doppelte oder zu große Assetauswahl"), { statusCode: 400 });
  }
  const ids = [...assetIds].sort();
  const result: OrganizationAssetMetadata[] = [];
  for (const id of ids) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(10000);
    const response = await immichFetch(config, `assets/${encodeURIComponent(id)}`, apiKey, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    let data: unknown;
    try { data = await response.json(); }
    catch (error) { throw Object.assign(new Error("Immich liefert eine ungültige JSON-Antwort", { cause: error }), { statusCode: 502 }); }
    result.push(metadata(data, id));
  }
  signal?.throwIfAborted();
  return result;
}
