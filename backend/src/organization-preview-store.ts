import type { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { encryptSecret, decryptSecret } from "./crypto.js";
import { isOrganizationUuid } from "./organization-album-snapshot.js";
import { isCanonicalOrganizationAbsolutePath } from "./organization-source-paths.js";
import type { OrganizationMovePreview } from "./organization-move-preview.js";
import { isOrganizationSourceExclusions } from "./organization-source-exclusions.js";
import { isOrganizationPermissionPolicy } from "./organization-permission-policy.js";

const maxPreviewBytes = 16 * 1024 * 1024;
const blockers = new Set(["target_library_missing", "target_library_ambiguous", "target_library_owner_mismatch",
  "target_library_change", "target_internal_asset", "target_excluded", "target_unchanged",
  "target_occupied", "target_name_collision"]);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const bytes = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && /^(0|[1-9]\d*)$/.test(value);

export function isOrganizationMovePreview(value: unknown): value is OrganizationMovePreview {
  if (!record(value) || value.schemaVersion !== 1 || value.immichVersion !== "3.3.5" ||
      !isOrganizationUuid(value.albumId) || !hash(value.snapshotId) || !hash(value.revision) ||
      typeof value.observedAt !== "string" || !Number.isFinite(Date.parse(value.observedAt)) ||
      !record(value.selection) || typeof value.selection.rootId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(value.selection.rootId) ||
      !Array.isArray(value.selection.segments) || value.selection.segments.length > 64 ||
      !value.selection.segments.every((segment: unknown) => typeof segment === "string" &&
        segment.length > 0 && segment !== "." && segment !== ".." && !segment.includes("/") && !segment.includes("\0")) ||
      !bytes(value.requiredBytes) || !bytes(value.availableBytes) ||
      typeof value.checksPassed !== "boolean" || typeof value.capacitySufficient !== "boolean" ||
      !Number.isSafeInteger(value.activeFileCount) || !Array.isArray(value.skippedAssetIds) ||
      !value.skippedAssetIds.every(isOrganizationUuid) || !Array.isArray(value.assets) ||
      value.assets.length === 0 || value.assets.length > 1000) return false;
  if ("permissionPolicy" in value && !isOrganizationPermissionPolicy(value.permissionPolicy)) return false;
  const ids = new Set<string>();
  const steps = new Set<string>();
  let required = 0n;
  let activeCount = 0;
  let activeBlocked = false;
  const skipped: string[] = [];
  for (const asset of value.assets) {
    if (!record(asset) || !isOrganizationUuid(asset.assetId) || ids.has(asset.assetId) ||
        !isOrganizationUuid(asset.libraryId) || !(asset.livePhotoVideoId === null || isOrganizationUuid(asset.livePhotoVideoId)) ||
        ("targetLibraryId" in asset && !(asset.targetLibraryId === null || isOrganizationUuid(asset.targetLibraryId))) ||
        typeof asset.skipped !== "boolean" || !Array.isArray(asset.files) || asset.files.length === 0 || asset.files.length > 3) return false;
    ids.add(asset.assetId);
    if (asset.skipped) skipped.push(asset.assetId);
    let originals = 0;
    for (const file of asset.files) {
      if (!record(file) || typeof file.stepId !== "string" || steps.has(file.stepId) ||
          (file.kind !== "original" && file.kind !== "sidecar") || typeof file.isEdited !== "boolean" ||
          !isCanonicalOrganizationAbsolutePath(file.sourcePath) || !isCanonicalOrganizationAbsolutePath(file.targetPath) ||
          typeof file.size !== "number" || !Number.isSafeInteger(file.size) || file.size < 0 || !hash(file.sha256) ||
          !Array.isArray(file.blockers) || !file.blockers.every((reason: unknown) => typeof reason === "string" && blockers.has(reason)) ||
          new Set(file.blockers).size !== file.blockers.length) return false;
      if (file.kind === "original") {
        if (file.stepId !== `original:${asset.assetId}` || file.sidecarId !== null || file.isEdited) return false;
        originals++;
      } else if (typeof file.sidecarId !== "string" ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(file.sidecarId) ||
          file.stepId !== `sidecar:${file.sidecarId}`) return false;
      steps.add(file.stepId);
      if (!asset.skipped) {
        required += BigInt(file.size);
        activeCount++;
        if (file.blockers.length) activeBlocked = true;
      }
    }
    if (originals !== 1) return false;
    if ("targetLibraryId" in asset) {
      const original = asset.files.find((file: Record<string, unknown>) => file.kind === "original");
      if (!original ||
          (asset.targetLibraryId === null) !==
            (original.blockers.includes("target_library_missing") || original.blockers.includes("target_library_ambiguous")) ||
          (asset.targetLibraryId !== null && asset.targetLibraryId !== asset.libraryId) !==
            original.blockers.includes("target_library_change")) return false;
    }
  }
  if (steps.size > 1000 || JSON.stringify([...skipped].sort()) !== JSON.stringify(value.skippedAssetIds)) return false;
  if ("sourceExclusions" in value) {
    if (!isOrganizationSourceExclusions(value.sourceExclusions) || ids.size + value.sourceExclusions.assets.length > 1000 ||
        value.sourceExclusions.assets.some((asset) => ids.has(asset.assetId) ||
          asset.livePhotoVideoId !== null && ids.has(asset.livePhotoVideoId))) return false;
    const excluded = new Set(value.sourceExclusions.assets.map((asset) => asset.assetId));
    if (value.assets.some((asset) => asset.livePhotoVideoId !== null && excluded.has(asset.livePhotoVideoId))) return false;
  }
  if ("filesystem" in value) {
    if (!record(value.filesystem) || !hash(value.filesystem.targetId) || !Array.isArray(value.filesystem.sources) ||
        ("targetDeviceId" in value.filesystem && !hash(value.filesystem.targetDeviceId)) ||
        ("capacityPoolId" in value.filesystem && (!hash(value.filesystem.capacityPoolId) || !hash(value.filesystem.targetDeviceId))) ||
        value.filesystem.sources.length !== steps.size) return false;
    const expected = [...steps].sort();
    if (!value.filesystem.sources.every((source: unknown, index: number) => record(source) &&
        source.stepId === expected[index] && hash(source.fileId) && hash(source.parentId))) return false;
  }
  for (const asset of value.assets) {
    if (asset.livePhotoVideoId !== null) {
      const pair = value.assets.find((candidate: Record<string, unknown>) => candidate.assetId === asset.livePhotoVideoId);
      if (!pair || pair.skipped !== asset.skipped) return false;
    }
  }
  const capacity = BigInt(value.availableBytes) >= required;
  const revision = createHash("sha256").update(JSON.stringify({
    snapshotId: value.snapshotId, skippedAssetIds: value.skippedAssetIds,
    ...("permissionPolicy" in value ? { permissionPolicy: value.permissionPolicy } : {})
  })).digest("hex");
  return value.requiredBytes === required.toString() && value.activeFileCount === activeCount &&
    value.capacitySufficient === capacity && value.checksPassed === (!("sourceExclusions" in value) && activeCount > 0 && capacity && !activeBlocked) &&
    value.revision === revision;
}

export function deleteOrganizationMovePreview(
  database: DatabaseSync, userId: string, albumId: string, expectedRevision: string
): void {
  const result = database.prepare("DELETE FROM organization_previews WHERE user_id = ? AND album_id = ? AND revision = ?")
    .run(userId, albumId, expectedRevision);
  if (result.changes !== 1) {
    throw Object.assign(new Error("Gespeicherte Vorschau wurde geändert; bitte erneut laden"), { statusCode: 409 });
  }
}

export function readOrganizationMovePreview(
  database: DatabaseSync, key: Buffer, userId: string, albumId: string
): OrganizationMovePreview | null {
  const row = database.prepare("SELECT revision, payload FROM organization_previews WHERE user_id = ? AND album_id = ?")
    .get(userId, albumId);
  if (!row) return null;
  let envelope: unknown;
  try {
    if (typeof row.payload !== "string" || row.payload.length > maxPreviewBytes * 2) throw new Error("Invalid preview payload");
    envelope = JSON.parse(decryptSecret(row.payload, key));
  } catch (cause) { throw new Error("Gespeicherte Vorschau konnte nicht sicher gelesen werden", { cause }); }
  if (!record(envelope) || envelope.userId !== userId || envelope.albumId !== albumId ||
      !isOrganizationMovePreview(envelope.preview) || envelope.preview.albumId !== albumId || envelope.preview.revision !== row.revision) {
    throw new Error("Gespeicherte Vorschau ist ungültig oder gehört zu einem anderen Konto");
  }
  return envelope.preview;
}

export function saveOrganizationMovePreview(
  database: DatabaseSync, key: Buffer, userId: string, preview: OrganizationMovePreview, expectedRevision: string | null
): void {
  if (!isOrganizationMovePreview(preview)) throw new Error("Ungültige Vorschau darf nicht gespeichert werden");
  const plaintext = JSON.stringify({ userId, albumId: preview.albumId, preview });
  if (Buffer.byteLength(plaintext) > maxPreviewBytes) {
    throw Object.assign(new Error("Vorschau überschreitet die Speichergrenze"), { statusCode: 422 });
  }

  const payload = encryptSecret(plaintext, key);
  database.exec("BEGIN IMMEDIATE");
  try {
    const current = database.prepare("SELECT revision FROM organization_previews WHERE user_id = ? AND album_id = ?")
      .get(userId, preview.albumId);
    if ((current?.revision ?? null) !== expectedRevision) {
      throw Object.assign(new Error("Gespeicherte Vorschau wurde zwischenzeitlich geändert; bitte erneut laden"), { statusCode: 409 });
    }
    const count = database.prepare("SELECT COUNT(*) AS count FROM organization_previews WHERE user_id = ?").get(userId);
    if (!count || typeof count.count !== "number" || !Number.isSafeInteger(count.count) || count.count < 0) {
      throw new Error("Anzahl gespeicherter Vorschauen konnte nicht geprüft werden");
    }
    if (!current && count.count >= 100) {
      throw Object.assign(new Error("Höchstens 100 gespeicherte Albumvorschauen je Konto erlaubt"), { statusCode: 422 });
    }
    database.prepare(`INSERT INTO organization_previews (user_id, album_id, revision, payload)
      VALUES (?, ?, ?, ?) ON CONFLICT(user_id, album_id) DO UPDATE SET revision = excluded.revision, payload = excluded.payload`)
      .run(userId, preview.albumId, preview.revision, payload);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function saveOrganizationMovePreviewBatch(
  database: DatabaseSync, key: Buffer, userId: string,
  previews: readonly OrganizationMovePreview[], expected: ReadonlyMap<string, string>
): void {
  if (previews.length < 2 || previews.length > 10 || new Set(previews.map((preview) => preview.albumId)).size !== previews.length ||
      expected.size !== previews.length || previews.some((preview) => !expected.has(preview.albumId) || !isOrganizationMovePreview(preview))) {
    throw new Error("Ungültige gemeinsame Vorschauaktualisierung");
  }
  const rows = previews.map((preview) => {
    const plaintext = JSON.stringify({ userId, albumId: preview.albumId, preview });
    if (Buffer.byteLength(plaintext) > maxPreviewBytes) throw Object.assign(new Error("Vorschau überschreitet die Speichergrenze"), { statusCode: 422 });
    return { preview, payload: encryptSecret(plaintext, key) };
  });
  database.exec("BEGIN IMMEDIATE");
  try {
    for (const { preview, payload } of rows) {
      const changed = database.prepare("UPDATE organization_previews SET revision=?, payload=? WHERE user_id=? AND album_id=? AND revision=?")
        .run(preview.revision, payload, userId, preview.albumId, expected.get(preview.albumId) ?? "");
      if (changed.changes !== 1) throw Object.assign(new Error("Albumvorschau wurde geändert; gesamte Auswahl erneut laden"), { statusCode: 409 });
    }
    database.exec("COMMIT");
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}
