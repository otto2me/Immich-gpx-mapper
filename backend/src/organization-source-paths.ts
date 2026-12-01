import { posix } from "node:path";
import type { OrganizationRoot } from "./organization-folders.js";
import { findPlannedFileTargetCollisions } from "./organization-conflicts.js";

export type OrganizationSourceMapping = {
  immichPrefix: string;
  rootId: string;
  segments: string[];
};

export type OrganizationSourceLocation = { rootId: string; segments: string[]; name: string };
export type OrganizationSourcePathCollision = OrganizationSourceLocation & { assetIds: string[] };

function validSegment(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value !== "." && value !== ".." &&
    !value.includes("/") && !value.includes("\0");
}

export function isCanonicalOrganizationAbsolutePath(value: unknown): value is string {
  return typeof value === "string" && value !== "/" && value.startsWith("/") &&
    !value.includes("\0") && !value.endsWith("/") && posix.normalize(value) === value;
}

function validRootId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

function containsPath(parent: string, child: string): boolean {
  return child === parent || child.startsWith(`${parent}/`);
}

function containsSegments(parent: readonly string[], child: readonly string[]): boolean {
  return parent.length <= child.length && parent.every((segment, index) => segment === child[index]);
}

export function resolveOrganizationSourcePaths(
  roots: readonly OrganizationRoot[], mappings: readonly OrganizationSourceMapping[], paths: readonly string[]
): OrganizationSourceLocation[] {
  if (!Array.isArray(roots) || !Array.isArray(mappings) || mappings.length === 0 || mappings.length > 32 ||
      !Array.isArray(paths) || paths.length > 1000) {
    throw new Error("Ungültige oder zu große Quellpfadauswahl");
  }
  const stableMappings: OrganizationSourceMapping[] = [];
  for (const mapping of mappings) {
    if (!mapping || typeof mapping !== "object" || !isCanonicalOrganizationAbsolutePath(mapping.immichPrefix) ||
        !validRootId(mapping.rootId) || roots.filter((root) => root?.id === mapping.rootId).length !== 1 ||
        !Array.isArray(mapping.segments) || mapping.segments.length > 64 || !mapping.segments.every(validSegment)) {
      throw new Error("Ungültige Quellpfadzuordnung");
    }
    const stable = { immichPrefix: mapping.immichPrefix, rootId: mapping.rootId, segments: [...mapping.segments] };
    if (stableMappings.some((previous) =>
      containsPath(previous.immichPrefix, stable.immichPrefix) ||
      containsPath(stable.immichPrefix, previous.immichPrefix) ||
      (previous.rootId === stable.rootId &&
        (containsSegments(previous.segments, stable.segments) || containsSegments(stable.segments, previous.segments))))) {
      throw new Error("Mehrdeutige oder überlappende Quellpfadzuordnung");
    }
    stableMappings.push(stable);
  }
  return paths.map((path) => {
    if (!isCanonicalOrganizationAbsolutePath(path)) throw new Error("Ungültiger Immich-Quelldateipfad");
    const mapping = stableMappings.find((entry) => path.startsWith(`${entry.immichPrefix}/`));
    if (!mapping) throw new Error("Für den Immich-Quelldateipfad fehlt eine eindeutige Zuordnung");
    const relative = path.slice(mapping.immichPrefix.length + 1).split("/");
    if (!relative.every(validSegment) || mapping.segments.length + relative.length - 1 > 64) {
      throw new Error("Immich-Quelldateipfad überschreitet die Grenzen");
    }
    const name = relative.pop();
    if (name === undefined) throw new Error("Quelldateiname fehlt");
    return { rootId: mapping.rootId, segments: [...mapping.segments, ...relative], name };
  });
}

export function findOrganizationSourcePathCollisions(
  sources: readonly { assetId: string; location: OrganizationSourceLocation }[]
): OrganizationSourcePathCollision[] {
  if (!Array.isArray(sources) || sources.length > 2000) throw new Error("Ungültige Quellpfadauswahl");
  const directories = new Map<string, { rootId: string; segments: string[] }>();
  const files = sources.map((source) => {
    if (!source || typeof source !== "object" || typeof source.assetId !== "string" ||
        !source.assetId || source.assetId.trim() !== source.assetId || source.assetId.includes("\0") ||
        !source.location || typeof source.location !== "object" ||
        !validRootId(source.location.rootId) ||
        !Array.isArray(source.location.segments) || source.location.segments.length > 64 ||
        !source.location.segments.every(validSegment) || !validSegment(source.location.name)) {
      throw new Error("Ungültige Quelldateizuordnung");
    }

    const { rootId, segments, name } = source.location;
    const directoryId = JSON.stringify([rootId, segments]);
    directories.set(directoryId, { rootId, segments: [...segments] });
    return { stepId: source.assetId, assetId: source.assetId, targetDirectoryId: directoryId, name };
  });
  return findPlannedFileTargetCollisions(files).map((collision) => {
    const directory = directories.get(collision.targetDirectoryId);
    if (!directory) throw new Error("Quellverzeichnis fehlt");
    return { ...directory, name: collision.name, assetIds: collision.files.map((file) => file.assetId) };
  });
}

export function resolveOrganizationTargetPaths(
  roots: readonly OrganizationRoot[], mappings: readonly OrganizationSourceMapping[],
  locations: readonly OrganizationSourceLocation[]
): string[] {
  resolveOrganizationSourcePaths(roots, mappings, []);
  if (!Array.isArray(locations) || locations.length > 1000) {
    throw new Error("Ungültige oder zu große Zieldateiauswahl");
  }
  const paths = locations.map((location) => {
    if (!location || !validRootId(location.rootId) || !Array.isArray(location.segments) ||
        location.segments.length > 64 || !location.segments.every(validSegment) || !validSegment(location.name)) {
      throw new Error("Ungültige Zieldateizuordnung");
    }
    const mapping = mappings.find((item) =>
      item.rootId === location.rootId && containsSegments(item.segments, location.segments));
    if (!mapping) throw new Error("Für den Zieldateipfad fehlt eine eindeutige Immich-Zuordnung");
    return `${mapping.immichPrefix}/${[...location.segments.slice(mapping.segments.length), location.name].join("/")}`;
  });
  const resolved = resolveOrganizationSourcePaths(roots, mappings, paths);
  if (resolved.some((location, index) => location.rootId !== locations[index].rootId ||
      location.name !== locations[index].name ||
      JSON.stringify(location.segments) !== JSON.stringify(locations[index].segments))) {
    throw new Error("Immich-Zieldateipfad stimmt nicht mit der Ordnerauswahl überein");
  }
  return paths;
}
