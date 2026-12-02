import type { AppConfig } from "./config.js";
import type { OrganizationPostgresConfig } from "./organization-postgres-connection.js";
import { collectOrganizationAlbumEligibility } from "./organization-album-file-evidence.js";
import { collectOrganizationMovePreview, type OrganizationMovePreview } from "./organization-move-preview.js";
import { buildOrganizationPreviewComparison, collectOrganizationPreviewComparison, resolveOrganizationPreviewComparison } from "./organization-preview-comparison.js";

export async function refreshOrganizationSourceExclusions(
  config: AppConfig, postgres: OrganizationPostgresConfig, apiKey: string, version: string,
  previews: readonly OrganizationMovePreview[], expectedComparisonId: string, confirmed: readonly string[],
  maxBytes: number, signal?: AbortSignal,
  collectEligibility = collectOrganizationAlbumEligibility, collectPreview = collectOrganizationMovePreview
) {
  const stable = structuredClone(previews);
  const prior = buildOrganizationPreviewComparison(stable);
  const expected = prior.sourceExclusions?.map((source) => source.assetId) ?? [];
  const expectedReasons = new Map<string, Set<string>>();
  for (const preview of stable) for (const asset of preview.sourceExclusions?.assets ?? []) {
    const reasons = expectedReasons.get(asset.assetId) ?? new Set<string>();
    reasons.add(JSON.stringify([...asset.reasons].sort()));
    expectedReasons.set(asset.assetId, reasons);
  }
  if (prior.comparisonId !== expectedComparisonId || expected.length === 0 ||
      JSON.stringify([...confirmed].sort()) !== JSON.stringify(expected)) {
    throw Object.assign(new Error("Alle angezeigten Quell-Ausschlüsse am exakten Vergleichsstand bestätigen"), { statusCode: 409 });
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new Error("Ungültiges gemeinsames Leselimit");
  let remaining = BigInt(maxBytes);
  const fresh: OrganizationMovePreview[] = [];
  for (const previous of stable) {
    signal?.throwIfAborted();
    const evidence = await collectEligibility(config, postgres, apiKey, version,
      [{ albumId: previous.albumId, targetId: "evidence-only" }], config.organizationRoots,
      config.organizationSourceMappings, [], signal);
    const selected = evidence.eligibility.assets.filter((asset) => confirmed.includes(asset.assetId));
    if (selected.some((asset) => asset.state === "eligible" || expectedReasons.has(asset.assetId) &&
          (expectedReasons.get(asset.assetId)?.size !== 1 ||
            !expectedReasons.get(asset.assetId)?.has(JSON.stringify([...asset.reasons].sort())))) ||
        evidence.eligibility.assets.some((asset) => asset.state === "blocked" && !confirmed.includes(asset.assetId))) {
      throw Object.assign(new Error("Quellgründe oder Inventar passen nicht mehr; Einzelalben ohne Überspringen prüfen und Auswahl neu treffen"),
        { statusCode: 409 });
    }
    const sourceSelection = selected.length ? {
      revision: evidence.revision, decisions: selected.map((asset) => ({
        assetId: asset.assetId, action: "skip" as const, expectedReasons: asset.reasons
      }))
    } : undefined;
    const preview = await collectPreview(config, postgres, apiKey, version, previous.albumId, previous.selection,
      maxBytes, previous.skippedAssetIds.filter((id) => !confirmed.includes(id)), signal, undefined, undefined, Number(remaining), sourceSelection);
    remaining -= preview.assets.flatMap((asset) => asset.files).reduce((total, file) => total + BigInt(file.size), 0n);
    if (remaining < 0n) throw Object.assign(new Error("Gemeinsames Quell-Ausschluss-Leselimit überschritten"), { statusCode: 422 });
    fresh.push(preview);
  }
  // Two final full passes protect earlier albums while retaining one shared byte budget.
  const comparison = await collectOrganizationPreviewComparison(config, postgres, apiKey, version, fresh,
    maxBytes, signal, collectPreview, Number(remaining));
  if (comparison.sourceExclusionsRequireRefresh ||
      JSON.stringify(comparison.sourceExclusions?.map((source) => source.assetId) ?? []) !== JSON.stringify(expected)) {
    throw Object.assign(new Error("Globale Quell-Ausschlüsse haben sich während der Prüfung geändert"), { statusCode: 409 });
  }
  return { ...comparison, resolution: resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, [], confirmed) };
}
