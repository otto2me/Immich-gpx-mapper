import type { OrganizationRoot } from "./organization-folders.js";
import {
  resolveOrganizationSourcePaths, type OrganizationSourceMapping
} from "./organization-source-paths.js";

export function parseOrganizationSourceMappings(
  value: string | undefined, roots: readonly OrganizationRoot[]
): OrganizationSourceMapping[] {
  if (value === undefined || value === "") return [];
  let parsed: unknown;
  try { parsed = JSON.parse(value); }
  catch (error) { throw new Error("ORGANIZATION_SOURCE_MAPPINGS muss ein JSON-Array sein", { cause: error }); }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 32) {
    throw new Error("ORGANIZATION_SOURCE_MAPPINGS muss ein nicht leeres JSON-Array mit höchstens 32 Einträgen sein");
  }
  const mappings = parsed.map((item: unknown) => {
    if (!item || typeof item !== "object" || !("immichPrefix" in item) ||
        typeof item.immichPrefix !== "string" || !("rootId" in item) ||
        typeof item.rootId !== "string" || !("segments" in item) || !Array.isArray(item.segments) ||
        !item.segments.every((segment: unknown): segment is string => typeof segment === "string")) {
      throw new Error("Ungültige Quellpfadzuordnung in ORGANIZATION_SOURCE_MAPPINGS");
    }
    return {
      immichPrefix: item.immichPrefix,
      rootId: item.rootId,
      segments: [...item.segments]
    };
  });
  resolveOrganizationSourcePaths(roots, mappings, []);
  return mappings;
}
