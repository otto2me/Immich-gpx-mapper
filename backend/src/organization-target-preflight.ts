import type { OrganizationRoot } from "./organization-folders.js";
import type { OrganizationSourceMapping } from "./organization-source-paths.js";
import type { OrganizationDatabaseAsset } from "./organization-postgres-assets.js";
import { collectOrganizationPostgresLibraries } from "./organization-postgres-assets.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { inspectMappedPlannedOrganizationFileTargets, type PlannedTargetDirectory } from "./organization-planned-targets.js";
import type { PlannedFileTarget } from "./organization-conflicts.js";
import { inspectOrganizationTargetLibraries } from "./organization-target-libraries.js";

export async function inspectOrganizationTargetPreflight(
  postgres: OrganizationPostgresConfig, version: string, roots: readonly OrganizationRoot[],
  mappings: readonly OrganizationSourceMapping[], assets: readonly OrganizationDatabaseAsset[],
  directories: readonly PlannedTargetDirectory[], files: readonly PlannedFileTarget[], signal?: AbortSignal,
  readLibraries = collectOrganizationPostgresLibraries
) {
  const stable = structuredClone({ postgres, roots, mappings, assets, directories, files });
  signal?.throwIfAborted();
  const libraries = structuredClone(await readLibraries(stable.postgres, version, signal));
  const targets = await inspectMappedPlannedOrganizationFileTargets(
    stable.roots, stable.mappings, stable.directories, stable.files
  );
  signal?.throwIfAborted();
  const fileAssets = new Map(stable.files.map((file) => [file.stepId, file.assetId]));
  const libraryInspection = inspectOrganizationTargetLibraries(
    version, stable.assets, libraries,
    targets.paths.map((target) => {
      const assetId = fileAssets.get(target.stepId);
      if (!assetId) throw new Error("Assetzuordnung der Zieldatei fehlt");
      return { ...target, assetId };
    })
  );
  const rechecked = await readLibraries(stable.postgres, version, signal);
  if (JSON.stringify(libraries) !== JSON.stringify(rechecked)) {
    throw Object.assign(new Error("Librarydaten haben sich während der Zielprüfung geändert"), { statusCode: 409 });
  }
  signal?.throwIfAborted();
  return {
    checksPassed: libraryInspection.ready && targets.plannedCollisions.length === 0 && targets.occupiedTargets.length === 0,
    targets, libraryInspection, libraries
  };
}
