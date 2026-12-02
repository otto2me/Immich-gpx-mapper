import { posix } from "node:path";
import type { AppConfig } from "./config.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { analyzeAssetAssignments, type AssetConflict } from "./organization-conflicts.js";
import { collectOrganizationMovePreview, type OrganizationMovePreview } from "./organization-move-preview.js";

export type OrganizationPreviewComparison = {
  previews: OrganizationMovePreview[];
  assetCount: number;
  assignmentCount: number;
  conflicts: AssetConflict[];
};

export async function collectOrganizationPreviewComparison(
  config: AppConfig, postgres: OrganizationPostgresConfig, apiKey: string, version: string,
  previews: readonly OrganizationMovePreview[], maxBytes: number, signal?: AbortSignal,
  collectPreview = collectOrganizationMovePreview
): Promise<OrganizationPreviewComparison> {
  const stable = structuredClone(previews);
  if (stable.length < 2 || stable.length > 10 ||
      new Set(stable.map((preview) => preview.albumId)).size !== stable.length) {
    throw Object.assign(new Error("Zwei bis zehn unterschiedliche gespeicherte Albumvorschauen erforderlich"), { statusCode: 400 });
  }
  const files = stable.flatMap((preview) => preview.assets.flatMap((asset) => asset.files));
  if (files.length > 1000) {
    throw Object.assign(new Error("Ausgewählte Vorschauen überschreiten zusammen 1000 Dateizuordnungen"), { statusCode: 422 });
  }
  const expectedReadBytes = files.reduce((total, file) => total + BigInt(file.size), 0n) * 2n;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || expectedReadBytes > BigInt(maxBytes)) {
    throw Object.assign(new Error("Erneute Prüfung aller Vorschauen überschreitet das gemeinsame Leselimit"), { statusCode: 422 });
  }
  let remainingBytes = BigInt(maxBytes);
  let fresh: OrganizationMovePreview[] = [];
  // Revisit earlier albums after the complete first pass; this is still not an atomic snapshot.
  for (let pass = 0; pass < 2; pass++) {
    fresh = [];
    for (const expected of stable) {
      signal?.throwIfAborted();
      const current = await collectPreview(config, postgres, apiKey, version, expected.albumId,
        expected.selection, maxBytes, expected.skippedAssetIds, signal, undefined, undefined, Number(remainingBytes));
      if (current.albumId !== expected.albumId || current.snapshotId !== expected.snapshotId ||
          current.revision !== expected.revision) {
        throw Object.assign(new Error("Eine Albumvorschau ist veraltet; einzeln neu berechnen und Vergleich erneut starten"), { statusCode: 409 });
      }
      const readBytes = current.assets.flatMap((asset) => asset.files).reduce((total, file) => total + BigInt(file.size), 0n);
      remainingBytes -= readBytes;
      if (remainingBytes < 0n) {
        throw Object.assign(new Error("Gemeinsames Leselimit der Vorschauprüfung überschritten"), { statusCode: 422 });
      }
      fresh.push(current);
    }
  }
  signal?.throwIfAborted();
  const sourceEvidence = new Map<string, string>();
  const assignments = fresh.flatMap((preview) => preview.assets.map((asset) => {
    const source = JSON.stringify({
      libraryId: asset.libraryId, livePhotoVideoId: asset.livePhotoVideoId,
      files: asset.files.map(({ stepId, kind, sidecarId, isEdited, sourcePath, size, sha256 }) =>
        ({ stepId, kind, sidecarId, isEdited, sourcePath, size, sha256 })).sort((a, b) => a.stepId.localeCompare(b.stepId))
    });
    const previous = sourceEvidence.get(asset.assetId);
    if (previous !== undefined && previous !== source) {
      throw Object.assign(new Error("Gemeinsames Asset hat widersprüchliche Quellevidenz"), { statusCode: 409 });
    }
    sourceEvidence.set(asset.assetId, source);
    const original = asset.files.find((file) => file.kind === "original");
    if (!original) throw new Error("Originaldatei fehlt im geprüften Vorschau-Stand");
    return { assetId: asset.assetId, albumId: preview.albumId, targetId: posix.dirname(original.targetPath) };
  }));
  const analysis = analyzeAssetAssignments(assignments);
  return {
    previews: fresh.sort((a, b) => a.albumId.localeCompare(b.albumId)),
    assetCount: sourceEvidence.size,
    assignmentCount: analysis.moves.length + analysis.conflicts.reduce((total, conflict) => total + conflict.targets.length, 0),
    conflicts: analysis.conflicts
  };
}
