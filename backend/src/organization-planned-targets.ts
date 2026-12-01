import {
  findOccupiedPlannedFileTargets, findPlannedFileTargetCollisions,
  type DirectoryTargetObservations, type FileTargetCollision, type PlannedFileTarget
} from "./organization-conflicts.js";
import { inspectOrganizationFolderTargets, type OrganizationRoot } from "./organization-folders.js";
import { compareOrganizationDirectoryIdentities, type OrganizationDirectoryIdentity } from "./organization-directory-identity.js";
import { resolveOrganizationTargetPaths, type OrganizationSourceMapping } from "./organization-source-paths.js";

export type PlannedTargetDirectory = { targetDirectoryId: string; rootId: string; segments: string[] };
export type PlannedTargetInspection = {
  plannedCollisions: FileTargetCollision[];
  occupiedTargets: FileTargetCollision[];
};

export async function inspectMappedPlannedOrganizationFileTargets(
  roots: readonly OrganizationRoot[], mappings: readonly OrganizationSourceMapping[],
  directories: readonly PlannedTargetDirectory[], files: readonly PlannedFileTarget[]
): Promise<PlannedTargetInspection & { paths: Array<{ stepId: string; immichPath: string }> }> {
  if (!Array.isArray(files) || files.length === 0 || files.length > 1000 ||
      !Array.isArray(directories) || directories.length === 0 || directories.length > 32) {
    throw new Error("Ungültige oder zu große zugeordnete Dateizielauswahl");
  }
  const stableRoots = structuredClone(roots);
  const stableMappings = structuredClone(mappings);
  const stableDirectories = structuredClone(directories);
  const stableFiles = structuredClone(files);
  const locations = stableFiles.map((file) => {
    const matches = stableDirectories.filter((directory) =>
      directory && file && directory.targetDirectoryId === file.targetDirectoryId);
    if (matches.length !== 1) throw new Error("Zielverzeichnisauswahl ist unvollständig oder mehrdeutig");
    return { rootId: matches[0].rootId, segments: matches[0].segments, name: file.name };
  });
  const paths = resolveOrganizationTargetPaths(stableRoots, stableMappings, locations)
    .map((immichPath, index) => ({ stepId: stableFiles[index].stepId, immichPath }));
  const inspection = await inspectPlannedOrganizationFileTargets(stableRoots, stableDirectories, stableFiles);
  return { ...inspection, paths };
}

export async function inspectPlannedOrganizationFileTargets(
  roots: readonly OrganizationRoot[], directories: readonly PlannedTargetDirectory[],
  files: readonly PlannedFileTarget[]
): Promise<PlannedTargetInspection> {
  if (!Array.isArray(files) || files.length === 0 || files.length > 10_000 ||
      !Array.isArray(directories) || directories.length === 0 || directories.length > 32) {
    throw new Error("Ungültige oder zu große Dateizielauswahl");
  }
  const stableFiles = files.map((file) => file && typeof file === "object" ? { ...file } : file);
  const plannedCollisions = findPlannedFileTargetCollisions(stableFiles);
  const namesByDirectory = new Map<string, Set<string>>();
  for (const file of stableFiles) {
    let names = namesByDirectory.get(file.targetDirectoryId);
    if (!names) {
      names = new Set();
      namesByDirectory.set(file.targetDirectoryId, names);
    }
    names.add(file.name);
    if (names.size > 1000) throw new Error("Zu viele Dateizielnamen pro Verzeichnis");
  }
  const selections = new Map<string, PlannedTargetDirectory>();
  const paths = new Set<string>();
  for (const directory of directories) {
    if (!directory || typeof directory !== "object" || typeof directory.targetDirectoryId !== "string" ||
        !namesByDirectory.has(directory.targetDirectoryId) || selections.has(directory.targetDirectoryId) ||
        typeof directory.rootId !== "string" || !Array.isArray(directory.segments) ||
        directory.segments.length > 64 || directory.segments.some((segment: unknown) =>
          typeof segment !== "string" || !segment || segment === "." || segment === ".." ||
          segment.includes("/") || segment.includes("\0"))) {
      throw new Error("Ungültige, doppelte oder unbekannte Zielverzeichnisauswahl");
    }
    const path = JSON.stringify([directory.rootId, directory.segments]);
    if (paths.has(path)) throw new Error("Dasselbe Zielverzeichnis hat mehrere Zielkennungen");
    paths.add(path);
    selections.set(directory.targetDirectoryId, { ...directory, segments: [...directory.segments] });
  }
  if (selections.size !== namesByDirectory.size) throw new Error("Zielverzeichnisauswahl ist unvollständig");
  const observations: DirectoryTargetObservations[] = [];
  const identities: OrganizationDirectoryIdentity[] = [];
  for (const [targetDirectoryId, selection] of [...selections].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const names = namesByDirectory.get(targetDirectoryId);
    if (!names) throw new Error("Dateizielnamen fehlen");
    const observed = await inspectOrganizationFolderTargets(roots, selection.rootId, selection.segments, [...names].sort());
    if (identities.some((identity) => compareOrganizationDirectoryIdentities(identity, observed.identity) === "matching_identity")) {
      throw new Error("Zielverzeichnisse haben übereinstimmende Dateisystemidentität");
    }
    identities.push(observed.identity);
    observations.push({ targetDirectoryId, names: observed.names });
  }
  return { plannedCollisions, occupiedTargets: findOccupiedPlannedFileTargets(stableFiles, observations) };
}
