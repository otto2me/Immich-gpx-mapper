import { posix } from "node:path";
import { createHash } from "node:crypto";
import type { AppConfig } from "./config.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { analyzeAssetAssignments, findPlannedFileTargetCollisions,
  type AssetConflict, type ConflictDecision, type AssignmentAnalysis } from "./organization-conflicts.js";
import { collectOrganizationMovePreview, type OrganizationMovePreview, type OrganizationMovePreviewBlocker } from "./organization-move-preview.js";

export type OrganizationPreviewComparison = {
  previews: OrganizationMovePreview[];
  assetCount: number;
  assignmentCount: number;
  conflicts: AssetConflict[];
  comparisonId: string;
  filesystemChecked?: true;
};

export type OrganizationComparisonResolution = AssignmentAnalysis & {
  decisions: ConflictDecision[];
  fileCount: number;
  requiredBytes: string;
  blockers: Array<{ assetId: string; stepId: string; targetPath: string; reasons: OrganizationMovePreviewBlocker[] }>;
  capacity?: {
    filesystems: Array<{ filesystemId: string; requiredBytes: string; availableBytes: string; sufficient: boolean }>;
    sufficient: boolean;
    fileBackupBytes: string;
  };
};

export function resolveOrganizationPreviewComparison(
  comparison: OrganizationPreviewComparison, expectedComparisonId: string, decisions: readonly ConflictDecision[]
): OrganizationComparisonResolution {
  if (comparison.comparisonId !== expectedComparisonId) {
    throw Object.assign(new Error("Mehralbum-Stand hat sich geändert; neu vergleichen und Entscheidungen erneut treffen"), { statusCode: 409 });
  }
  const assignments = comparison.previews.flatMap((preview) => preview.assets.map((asset) => {
    const original = asset.files.find((file) => file.kind === "original");
    if (!original) throw new Error("Originaldatei fehlt im geprüften Vorschau-Stand");
    return { assetId: asset.assetId, albumId: preview.albumId, targetId: posix.dirname(original.targetPath) };
  }));
  let analysis: AssignmentAnalysis;
  try { analysis = analyzeAssetAssignments(assignments, decisions); }
  catch (cause) {
    throw Object.assign(new Error(cause instanceof Error ? cause.message : "Ungültige globale Zielentscheidungen", { cause }), { statusCode: 400 });
  }
  const moves = new Map(analysis.moves.map((move) => [move.assetId, move]));
  const skipped = new Set(analysis.skipped);
  const assets = comparison.previews.flatMap((preview) => preview.assets);
  for (const asset of assets) {
    if (asset.livePhotoVideoId) {
      const counterpart = assets.find((pair) => pair.assetId === asset.livePhotoVideoId);
      if (!counterpart) throw new Error("Live-Photo-Gegenstück fehlt im geprüften Vergleich");
      const first = moves.get(asset.assetId);
      const second = moves.get(counterpart.assetId);
      if (skipped.has(asset.assetId) !== skipped.has(counterpart.assetId) ||
          first && second && first.targetId !== second.targetId) {
        throw Object.assign(new Error("Live-Photo-Paare benötigen gemeinsam dasselbe Ziel oder eine gemeinsame Überspringen-Entscheidung"),
          { statusCode: 400 });
      }
    }
  }
  const files = analysis.moves.flatMap((move) => {
    const candidates = assets.filter((asset) => asset.assetId === move.assetId &&
      asset.files.some((file) => file.kind === "original" && posix.dirname(file.targetPath) === move.targetId));
    const selected = candidates[0];
    if (!selected) throw new Error("Gewähltes Ziel fehlt in der geprüften Quellevidenz");
    return selected.files.map((file) => ({
      ...file, assetId: move.assetId,
      blockers: [...new Set(candidates.flatMap((asset) => asset.files.filter((candidate) => candidate.stepId === file.stepId)
        .flatMap((candidate) => candidate.blockers.filter((reason) => reason !== "target_name_collision"))))]
    }));
  });
  const collisions = findPlannedFileTargetCollisions(files.map((file) => ({
    assetId: file.assetId, stepId: file.stepId, targetDirectoryId: posix.dirname(file.targetPath), name: posix.basename(file.targetPath)
  })));
  const collided = new Set(collisions.flatMap((collision) => collision.files.map((file) => file.stepId)));
  const blockers = files.flatMap((file) => {
    const reasons: OrganizationMovePreviewBlocker[] = [...file.blockers];
    if (collided.has(file.stepId)) reasons.push("target_name_collision");
    return reasons.length ? [{ assetId: file.assetId, stepId: file.stepId, targetPath: file.targetPath, reasons: reasons.sort() }] : [];
  });
  const requiredBytes = files.reduce((total, file) => total + BigInt(file.size), 0n).toString();
  const capacity = assessComparisonCapacity(comparison.previews, files);
  return { ...analysis, decisions: structuredClone([...decisions]).sort((a, b) => a.assetId.localeCompare(b.assetId)),
    fileCount: files.length, requiredBytes, blockers, ...(capacity ? { capacity } : {}) };
}

function assessComparisonCapacity(
  previews: readonly OrganizationMovePreview[],
  files: ReadonlyArray<{ targetPath: string; size: number }>
): OrganizationComparisonResolution["capacity"] {
  if (!previews.every((preview) => preview.filesystem?.targetDeviceId !== undefined)) return undefined;
  const available = new Map<string, bigint>();
  const devices = new Map<string, string>();
  for (const preview of previews) {
    const id = preview.filesystem?.targetDeviceId;
    if (!id) throw new Error("Dateisystem-Gerätekennung fehlt");
    const bytes = BigInt(preview.availableBytes);
    const previous = available.get(id);
    available.set(id, previous === undefined || bytes < previous ? bytes : previous);
    for (const asset of preview.assets) for (const file of asset.files) devices.set(posix.dirname(file.targetPath), id);
  }
  const required = new Map<string, bigint>();
  for (const file of files) {
    const id = devices.get(posix.dirname(file.targetPath));
    if (!id) throw new Error("Dateisystemzuordnung des Ziels fehlt");
    required.set(id, (required.get(id) ?? 0n) + BigInt(file.size));
  }
  const filesystems = [...required].sort(([a], [b]) => a.localeCompare(b)).map(([filesystemId, bytes]) => {
    const free = available.get(filesystemId);
    if (free === undefined) throw new Error("Kapazitätsbeobachtung des Ziels fehlt");
    return { filesystemId, requiredBytes: bytes.toString(), availableBytes: free.toString(), sufficient: free >= bytes };
  });
  return { filesystems, sufficient: filesystems.every((group) => group.sufficient),
    fileBackupBytes: files.reduce((total, file) => total + BigInt(file.size), 0n).toString() };
}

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
  return buildOrganizationPreviewComparison(fresh);
}

export function buildOrganizationPreviewComparison(previews: readonly OrganizationMovePreview[]): OrganizationPreviewComparison {
  if (previews.length < 2 || previews.length > 10 || new Set(previews.map((preview) => preview.albumId)).size !== previews.length ||
      previews.reduce((total, preview) => total + preview.assets.reduce((count, asset) => count + asset.files.length, 0), 0) > 1000) {
    throw new Error("Ungültige Albumvorschauen für Gesamtplanung");
  }
  const sourceEvidence = new Map<string, string>();
  const filesystemChecked = verifyOrganizationComparisonIdentities(previews);
  const assignments = previews.flatMap((preview) => preview.assets.map((asset) => {
    const source = JSON.stringify({
      libraryId: asset.libraryId, livePhotoVideoId: asset.livePhotoVideoId,
      files: asset.files.map(({ stepId, kind, sidecarId, isEdited, sourcePath, size, sha256 }) =>
        ({ stepId, kind, sidecarId, isEdited, sourcePath, size, sha256,
          ...(preview.filesystem ? { identity: preview.filesystem.sources.find((source) => source.stepId === stepId) } : {})
        })).sort((a, b) => a.stepId.localeCompare(b.stepId))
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
    previews: structuredClone([...previews]).sort((a, b) => a.albumId.localeCompare(b.albumId)),
    assetCount: sourceEvidence.size,
    assignmentCount: analysis.moves.length + analysis.conflicts.reduce((total, conflict) => total + conflict.targets.length, 0),
    conflicts: analysis.conflicts,
    comparisonId: createHash("sha256").update(JSON.stringify(previews.map(({ albumId, revision }) => ({ albumId, revision }))
      .sort((a, b) => a.albumId.localeCompare(b.albumId)))).digest("hex"),
    ...(filesystemChecked ? { filesystemChecked: true as const } : {})
  };
}

export function verifyOrganizationComparisonIdentities(previews: readonly OrganizationMovePreview[]): boolean {
  const sourceFiles = new Map<string, string>();
  const sourceEntries = new Map<string, string>();
  const targets = new Map<string, string>();
  const targetPaths = new Map<string, string>();
  const identitiesByPath = new Map<string, string>();
  const identitiesByTarget = new Map<string, string>();
  const devicesByTarget = new Map<string, string>();
  let complete = true;
  const failure = (message: string) => Object.assign(new Error(message), { statusCode: 409 });
  for (const preview of previews) {
    if (!preview.filesystem) { complete = false; continue; }
    if (preview.filesystem.targetDeviceId !== undefined) {
      const previousDevice = devicesByTarget.get(preview.filesystem.targetId);
      if (previousDevice !== undefined && previousDevice !== preview.filesystem.targetDeviceId) {
        throw failure("Zielverzeichnis hat widersprüchliche Dateisystem-Gerätekennungen; Vorschauen neu berechnen");
      }
      devicesByTarget.set(preview.filesystem.targetId, preview.filesystem.targetDeviceId);
    }
    const sources = new Map(preview.filesystem.sources.map((source) => [source.stepId, source]));
    for (const asset of preview.assets) for (const file of asset.files) {
      const source = sources.get(file.stepId);
      if (!source) throw failure("Dateisystemidentität einer Quelldatei fehlt; Vorschau neu berechnen");
      const previous = sourceFiles.get(source.fileId);
      if (previous !== undefined && previous !== file.stepId) {
        throw failure("Unterschiedliche Originale oder Sidecars bezeichnen dieselbe Dateisystemquelle; Quellzuordnung manuell klären");
      }
      sourceFiles.set(source.fileId, file.stepId);
      const previousIdentity = identitiesByPath.get(file.sourcePath);
      if (previousIdentity !== undefined && previousIdentity !== source.fileId) {
        throw failure("Gemeinsamer Quellpfad hat widersprüchliche Dateisystemidentität; Vorschauen neu berechnen");
      }
      identitiesByPath.set(file.sourcePath, source.fileId);
      const sourceEntry = `${source.parentId}:${posix.basename(file.sourcePath)}`;
      const previousPath = sourceEntries.get(sourceEntry);
      if (previousPath !== undefined && previousPath !== file.sourcePath) {
        throw failure("Unterschiedliche Quellpfade bezeichnen denselben Verzeichniseintrag; Quellzuordnung manuell klären");
      }
      sourceEntries.set(sourceEntry, file.sourcePath);
      const targetDirectory = posix.dirname(file.targetPath);
      const previousTargetIdentity = identitiesByTarget.get(targetDirectory);
      if (previousTargetIdentity !== undefined && previousTargetIdentity !== preview.filesystem.targetId) {
        throw failure("Gemeinsamer Immich-Zielpfad hat widersprüchliche Verzeichnisidentität; Vorschauen neu berechnen");
      }
      identitiesByTarget.set(targetDirectory, preview.filesystem.targetId);
      const previousDirectory = targets.get(preview.filesystem.targetId);
      if (previousDirectory !== undefined && previousDirectory !== targetDirectory) {
        throw failure("Unterschiedliche Immich-Zielpfade bezeichnen dasselbe Dateisystemverzeichnis; Zielzuordnung manuell klären");
      }
      targets.set(preview.filesystem.targetId, targetDirectory);
      const targetEntry = `${preview.filesystem.targetId}:${posix.basename(file.targetPath)}`;
      targetPaths.set(targetEntry, file.targetPath);
    }
  }
  for (const [entry, path] of targetPaths) {
    const sourcePath = sourceEntries.get(entry);
    if (sourcePath !== undefined && sourcePath !== path) {
      throw failure("Ziel- und Quellpfad bezeichnen denselben Dateisystemeintrag über unterschiedliche Pfade; Zuordnung manuell klären");
    }
  }
  return complete;
}
