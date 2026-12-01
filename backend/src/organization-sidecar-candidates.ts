import { posix } from "node:path";
import { supportedOrganizationImmichVersion } from "./organization-album-snapshot.js";
import { observeOrganizationFolderTargets, type OrganizationRoot } from "./organization-folders.js";
import {
  isCanonicalOrganizationAbsolutePath, resolveOrganizationSourcePaths, type OrganizationSourceMapping
} from "./organization-source-paths.js";

type SidecarCandidateKind = "reference" | "preferred" | "fallback";
export type OrganizationSidecarCandidate = { path: string; kinds: SidecarCandidateKind[] };

export function organizationSidecarCandidates(
  version: string, originalPath: string, reference: string | null
): OrganizationSidecarCandidate[] {
  if (version !== supportedOrganizationImmichVersion || !isCanonicalOrganizationAbsolutePath(originalPath) ||
      !(reference === null || isCanonicalOrganizationAbsolutePath(reference))) {
    throw new Error("Unbekannte Version oder ungültiger Sidecar-Pfad");
  }
  const parsed = posix.parse(originalPath);
  const candidates: Array<{ path: string; kind: SidecarCandidateKind }> = [];
  if (reference !== null) candidates.push({ path: reference, kind: "reference" });
  candidates.push(
    { path: `${originalPath}.xmp`, kind: "preferred" },
    { path: `${posix.join(parsed.dir, parsed.name)}.xmp`, kind: "fallback" }
  );
  const grouped = new Map<string, OrganizationSidecarCandidate>();
  for (const { path, kind } of candidates) {
    const existing = grouped.get(path);
    if (existing) existing.kinds.push(kind);
    else grouped.set(path, { path, kinds: [kind] });
  }
  return [...grouped.values()];
}

export async function inspectOrganizationSidecarCandidates(
  version: string, roots: readonly OrganizationRoot[], mappings: readonly OrganizationSourceMapping[],
  originalPath: string, reference: string | null, signal?: AbortSignal
): Promise<Array<OrganizationSidecarCandidate & { state: "occupied" | "missing" }>> {
  signal?.throwIfAborted();
  const stableRoots = structuredClone(roots);
  const candidates = organizationSidecarCandidates(version, originalPath, reference);
  const locations = resolveOrganizationSourcePaths(stableRoots, mappings, candidates.map((candidate) => candidate.path));
  const groups = new Map<string, { rootId: string; segments: string[]; names: string[] }>();
  for (const location of locations) {
    const key = JSON.stringify([location.rootId, location.segments]);
    const group = groups.get(key);
    if (group) group.names.push(location.name);
    else groups.set(key, { rootId: location.rootId, segments: [...location.segments], names: [location.name] });
  }
  const observations = new Map<string, "occupied" | "missing">();
  for (const group of groups.values()) {
    signal?.throwIfAborted();
    const result = await observeOrganizationFolderTargets(stableRoots, group.rootId, group.segments, group.names);
    for (const observation of result) {
      observations.set(JSON.stringify([group.rootId, group.segments, observation.name]), observation.state);
    }
    signal?.throwIfAborted();
  }
  return candidates.map((candidate, index) => {
    const location = locations[index];
    const state = observations.get(JSON.stringify([location.rootId, location.segments, location.name]));
    if (state === undefined) throw new Error("Sidecar-Beobachtung fehlt");
    return { ...candidate, state };
  });
}
