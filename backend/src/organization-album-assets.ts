import type { AppConfig } from "./config.js";
import {
  collectOrganizationAlbumSnapshot, verifyOrganizationAlbumSnapshotMarker, isOrganizationUuid,
  type OrganizationAlbumSnapshot
} from "./organization-album-snapshot.js";
import { collectOrganizationAssetMetadata, type OrganizationAssetMetadata } from "./organization-asset-metadata.js";

export type OrganizationAlbumAssetInventory = {
  album: OrganizationAlbumSnapshot;
  assets: OrganizationAssetMetadata[];
};

export type OrganizationMultiAlbumAssetInventory = {
  albums: OrganizationAlbumSnapshot[];
  assets: OrganizationAssetMetadata[];
};

export async function collectOrganizationMultiAlbumAssetInventory(
  config: AppConfig, apiKey: string, version: string, albumIds: readonly string[], signal?: AbortSignal
): Promise<OrganizationMultiAlbumAssetInventory> {
  if (!Array.isArray(albumIds) || albumIds.length === 0 || albumIds.length > 10 ||
      !albumIds.every(isOrganizationUuid) || new Set(albumIds).size !== albumIds.length) {
    throw Object.assign(new Error("Ungültige, doppelte oder zu große Albumauswahl"), { statusCode: 400 });
  }
  const albums: OrganizationAlbumSnapshot[] = [];
  const uniqueIds = new Set<string>();
  for (const albumId of [...albumIds].sort()) {
    const album = await collectOrganizationAlbumSnapshot(config, apiKey, version, albumId, signal);
    for (const assetId of album.assetIds) uniqueIds.add(assetId);
    if (uniqueIds.size > 1000) {
      throw Object.assign(new Error("Ausgewählte Alben überschreiten die Prüfgrenze von 1000 Asset-Metadaten"), { statusCode: 422 });
    }
    albums.push(album);
  }
  const ids = [...uniqueIds].sort();
  const assets = ids.length ? await collectOrganizationAssetMetadata(config, apiKey, version, ids, signal) : [];
  for (const album of albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  const rechecked = ids.length ? await collectOrganizationAssetMetadata(config, apiKey, version, ids, signal) : [];
  if (JSON.stringify(assets) !== JSON.stringify(rechecked)) {
    throw Object.assign(new Error("Asset-Metadaten haben sich während der Prüfung geändert"), { statusCode: 409 });
  }
  for (const album of albums) await verifyOrganizationAlbumSnapshotMarker(config, apiKey, album, signal);
  signal?.throwIfAborted();
  return { albums, assets };
}

export async function collectOrganizationAlbumAssetInventory(
  config: AppConfig, apiKey: string, version: string, albumId: string, signal?: AbortSignal
): Promise<OrganizationAlbumAssetInventory> {
  const { albums, assets } = await collectOrganizationMultiAlbumAssetInventory(config, apiKey, version, [albumId], signal);
  const album = albums[0];
  return { album, assets };
}
