import { isOrganizationUuid } from "./organization-album-snapshot.js";
import { isOrganizationAssetBlocker, type OrganizationAssetBlocker, type OrganizationAssetSkipDecision } from "./organization-asset-eligibility.js";

export type OrganizationSourceSelection = { revision: string; decisions: OrganizationAssetSkipDecision[] };

export function parseOrganizationSourceSelection(value: unknown): OrganizationSourceSelection {
  const invalid = () => Object.assign(new Error("Ungültige geprüfte Quell-Ausschlussauswahl"), { statusCode: 400 });
  if (!value || typeof value !== "object" || !("revision" in value) || typeof value.revision !== "string" ||
      !/^[0-9a-f]{64}$/.test(value.revision) || !("decisions" in value) || !Array.isArray(value.decisions) ||
      value.decisions.length === 0 || value.decisions.length > 1000 ||
      Object.keys(value).some((key) => key !== "revision" && key !== "decisions")) throw invalid();
  const ids = new Set<string>();
  const decisions = value.decisions.map((decision: unknown): OrganizationAssetSkipDecision => {
    if (!decision || typeof decision !== "object" || !("assetId" in decision) || !isOrganizationUuid(decision.assetId) ||
        ids.has(decision.assetId) || !("action" in decision) || decision.action !== "skip" ||
        !("expectedReasons" in decision) || !Array.isArray(decision.expectedReasons) ||
        decision.expectedReasons.length === 0 || decision.expectedReasons.length > 12 ||
        !decision.expectedReasons.every(isOrganizationAssetBlocker) ||
        new Set(decision.expectedReasons).size !== decision.expectedReasons.length ||
        Object.keys(decision).some((key) => key !== "assetId" && key !== "action" && key !== "expectedReasons")) throw invalid();
    ids.add(decision.assetId);
    return { assetId: decision.assetId, action: "skip", expectedReasons: [...decision.expectedReasons] };
  });
  return { revision: value.revision, decisions };
}

export type OrganizationSourceExclusions = {
  revision: string;
  assets: Array<{ assetId: string; livePhotoVideoId: string | null; reasons: OrganizationAssetBlocker[] }>;
};

export function isOrganizationSourceExclusions(value: unknown): value is OrganizationSourceExclusions {
  if (!value || typeof value !== "object" || !("revision" in value) || typeof value.revision !== "string" ||
      !/^[0-9a-f]{64}$/.test(value.revision) || !("assets" in value) || !Array.isArray(value.assets) ||
      value.assets.length === 0 || value.assets.length > 1000) return false;
  const ids = new Set<string>();
  for (const asset of value.assets) {
    if (!asset || typeof asset !== "object" || !isOrganizationUuid(asset.assetId) || ids.has(asset.assetId) ||
        !(asset.livePhotoVideoId === null || isOrganizationUuid(asset.livePhotoVideoId)) ||
        !Array.isArray(asset.reasons) || asset.reasons.length === 0 || asset.reasons.length > 12 ||
        !asset.reasons.every(isOrganizationAssetBlocker) || new Set(asset.reasons).size !== asset.reasons.length) return false;
    ids.add(asset.assetId);
  }
  return true;
}
