import picomatch from "picomatch";
import { isOrganizationUuid, supportedOrganizationImmichVersion } from "./organization-album-snapshot.js";
import {
  parseOrganizationDatabaseLibraries, type OrganizationDatabaseAsset, type OrganizationDatabaseLibrary
} from "./organization-postgres-assets.js";
import { isCanonicalOrganizationAbsolutePath } from "./organization-source-paths.js";

export type OrganizationLibraryTarget = { stepId: string; assetId: string; immichPath: string };
export type OrganizationTargetLibraryBlocker =
  | "target_library_missing"
  | "target_library_ambiguous"
  | "target_library_owner_mismatch"
  | "target_library_change"
  | "target_internal_asset"
  | "target_excluded"
  | "target_unchanged";

export function inspectOrganizationTargetLibraries(
  version: string, assets: readonly OrganizationDatabaseAsset[],
  libraries: readonly OrganizationDatabaseLibrary[], targets: readonly OrganizationLibraryTarget[]
) {
  if (version !== supportedOrganizationImmichVersion) {
    throw new Error("Immich-Version für die Ziel-Libraryprüfung nicht unterstützt");
  }
  if (!Array.isArray(assets) || assets.length > 1000 || !Array.isArray(targets) ||
      targets.length === 0 || targets.length > 1000) {
    throw new Error("Ungültige oder zu große Ziel-Libraryauswahl");
  }
  const byId = new Map<string, OrganizationDatabaseAsset>();
  for (const asset of assets) {
    if (!asset || !isOrganizationUuid(asset.id) || !isOrganizationUuid(asset.ownerId) ||
        typeof asset.isExternal !== "boolean" ||
        !(asset.libraryId === null || isOrganizationUuid(asset.libraryId)) ||
        !isCanonicalOrganizationAbsolutePath(asset.originalPath) || byId.has(asset.id)) {
      throw new Error("Ungültige Assetdaten für die Ziel-Libraryprüfung");
    }
    byId.set(asset.id, asset);
  }
  const activeLibraries = parseOrganizationDatabaseLibraries(libraries).filter((library) => library.deletedAt === null);
  const matchers = new Map<string, ReturnType<typeof picomatch>[]>();
  for (const library of activeLibraries) {
    if (!library.importPaths.every(isCanonicalOrganizationAbsolutePath) ||
        library.importPaths.length > 1000 || library.exclusionPatterns.length > 1000) {
      throw new Error("Ungültige oder zu große Import-/Ausschlussregeln der Zielbibliothek");
    }
    matchers.set(library.id, library.exclusionPatterns.map((pattern) => {
      if (!pattern || pattern.length > 4096) throw new Error("Ungültiges Ausschlussmuster der Zielbibliothek");
      try { return picomatch(pattern, { nocase: true, strictBrackets: true }); }
      catch (cause) { throw new Error("Ausschlussmuster der Zielbibliothek konnte nicht geprüft werden", { cause }); }
    }));
  }
  const steps = new Set<string>();
  const results = targets.map((target) => {
    if (!target || typeof target.stepId !== "string" || !target.stepId || target.stepId.trim() !== target.stepId ||
        target.stepId.includes("\0") || steps.has(target.stepId) ||
        !isCanonicalOrganizationAbsolutePath(target.immichPath) || !byId.has(target.assetId)) {
      throw new Error("Ungültige, doppelte oder unbekannte Zieldatei für die Libraryprüfung");
    }
    steps.add(target.stepId);
    const asset = byId.get(target.assetId)!;
    const candidates = activeLibraries.filter((library) =>
      library.importPaths.some((path) => target.immichPath.startsWith(`${path}/`)));
    const reasons: OrganizationTargetLibraryBlocker[] = [];
    if (!asset.isExternal) reasons.push("target_internal_asset");
    if (target.immichPath === asset.originalPath) reasons.push("target_unchanged");
    if (candidates.length === 0) reasons.push("target_library_missing");
    else if (candidates.length > 1) reasons.push("target_library_ambiguous");
    else {
      const library = candidates[0];
      if (library.ownerId !== asset.ownerId) reasons.push("target_library_owner_mismatch");
      if (library.id !== asset.libraryId) reasons.push("target_library_change");
      if (matchers.get(library.id)?.some((match) => match(target.immichPath))) reasons.push("target_excluded");
    }
    return {
      stepId: target.stepId, assetId: target.assetId,
      libraryId: candidates.length === 1 ? candidates[0].id : null, reasons
    };
  });
  return { ready: results.every((result) => result.reasons.length === 0), files: results };
}
