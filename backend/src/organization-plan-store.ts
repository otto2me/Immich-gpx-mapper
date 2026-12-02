import type { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { encryptSecret, decryptSecret } from "./crypto.js";
import { isOrganizationUuid } from "./organization-album-snapshot.js";
import { isOrganizationMovePreview } from "./organization-preview-store.js";
import { buildOrganizationPreviewComparison, resolveOrganizationPreviewComparison,
  type OrganizationPreviewComparison, type OrganizationComparisonResolution } from "./organization-preview-comparison.js";
import type { ConflictDecision } from "./organization-conflicts.js";

export type OrganizationPlan = {
  schemaVersion: 1; planId: string; revision: string; versionId: string; savedAt: string;
  state: "draft"; executionAllowed: false;
  comparison: OrganizationPreviewComparison;
  resolution: OrganizationComparisonResolution;
};
const maxPlanBytes = 16 * 1024 * 1024;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function isOrganizationGlobalDecision(value: unknown): value is ConflictDecision {
  return record(value) && isOrganizationUuid(value.assetId) &&
    (value.action === "skip" || value.action === "move" && typeof value.targetId === "string" &&
      value.targetId.length > 0 && value.targetId.length <= 4096) &&
    Array.isArray(value.expectedTargets) && value.expectedTargets.length >= 2 && value.expectedTargets.length <= 10 &&
    value.expectedTargets.every((target: unknown) => record(target) && typeof target.targetId === "string" &&
      target.targetId.length > 0 && target.targetId.length <= 4096 && Array.isArray(target.albumIds) &&
      target.albumIds.length > 0 && target.albumIds.length <= 10 && target.albumIds.every(isOrganizationUuid));
}

export function organizationPlanId(albumIds: readonly string[]): string {
  if (albumIds.length < 2 || albumIds.length > 10 || !albumIds.every(isOrganizationUuid) || new Set(albumIds).size !== albumIds.length) {
    throw Object.assign(new Error("Zwei bis zehn eindeutige Albumkennungen für Gesamtplanung erforderlich"), { statusCode: 400 });
  }
  return digest([...albumIds].sort());
}

function validatePlan(value: unknown): OrganizationPlan {
  if (!record(value) || value.schemaVersion !== 1 || !hash(value.planId) || !hash(value.revision) ||
      !isOrganizationUuid(value.versionId) || typeof value.savedAt !== "string" || !Number.isFinite(Date.parse(value.savedAt)) ||
      value.state !== "draft" || value.executionAllowed !== false || !record(value.comparison) ||
      !Array.isArray(value.comparison.previews) || !value.comparison.previews.every(isOrganizationMovePreview) ||
      !record(value.resolution) || !Array.isArray(value.resolution.decisions) || value.resolution.decisions.length > 1000 ||
      !value.resolution.decisions.every(isOrganizationGlobalDecision)) {
    throw new Error("Gespeicherte Gesamtplanung ist ungültig");
  }
  const comparison = buildOrganizationPreviewComparison(value.comparison.previews);
  if ("confirmedSourceExclusions" in value.resolution && (!Array.isArray(value.resolution.confirmedSourceExclusions) ||
      !value.resolution.confirmedSourceExclusions.every(isOrganizationUuid))) throw new Error("Ungültige globale Quell-Ausschlüsse");
  const resolution = resolveOrganizationPreviewComparison(comparison, comparison.comparisonId, value.resolution.decisions,
    Array.isArray(value.resolution.confirmedSourceExclusions) ? value.resolution.confirmedSourceExclusions : []);
  const planId = organizationPlanId(comparison.previews.map((preview) => preview.albumId));
  const content = { schemaVersion: 1 as const, planId, versionId: value.versionId, savedAt: value.savedAt,
    state: "draft" as const, executionAllowed: false as const, comparison, resolution };
  if (value.planId !== planId || JSON.stringify(value.comparison) !== JSON.stringify(comparison) ||
      JSON.stringify(value.resolution) !== JSON.stringify(resolution) || value.revision !== digest(content)) {
    throw new Error("Gespeicherte Gesamtplanung stimmt nicht mit ihrer Evidenz oder Version überein");
  }
  return { ...content, revision: value.revision };
}

export function readOrganizationPlan(database: DatabaseSync, key: Buffer, userId: string, planId: string): OrganizationPlan | null {
  const row = database.prepare("SELECT revision, payload FROM organization_plans WHERE user_id = ? AND plan_id = ?").get(userId, planId);
  if (!row) return null;
  let envelope: unknown;
  try {
    if (typeof row.payload !== "string" || row.payload.length > maxPlanBytes * 2) throw new Error("Invalid plan payload");
    const plaintext = decryptSecret(row.payload, key);
    if (Buffer.byteLength(plaintext) > maxPlanBytes) throw new Error("Oversized plan payload");
    envelope = JSON.parse(plaintext);
  } catch (cause) { throw new Error("Gespeicherte Gesamtplanung konnte nicht sicher gelesen werden", { cause }); }
  if (!record(envelope) || envelope.userId !== userId) throw new Error("Gespeicherte Gesamtplanung gehört zu einem anderen Konto");
  const plan = validatePlan(envelope.plan);
  if (plan.planId !== planId || plan.revision !== row.revision) throw new Error("Gespeicherte Gesamtplanung ist falsch zugeordnet");
  return plan;
}

export function saveOrganizationPlan(
  database: DatabaseSync, key: Buffer, userId: string, comparison: OrganizationPreviewComparison,
  resolution: OrganizationComparisonResolution, expectedRevision: string | null
): OrganizationPlan {
  const content = { schemaVersion: 1 as const, planId: organizationPlanId(comparison.previews.map((preview) => preview.albumId)),
    versionId: randomUUID(), savedAt: new Date().toISOString(), state: "draft" as const, executionAllowed: false as const,
    comparison, resolution };
  const plan = validatePlan({ ...content, revision: digest(content) });
  const plaintext = JSON.stringify({ userId, plan });
  if (Buffer.byteLength(plaintext) > maxPlanBytes) {
    throw Object.assign(new Error("Gesamtplanung überschreitet die Speichergrenze"), { statusCode: 422 });
  }
  const payload = encryptSecret(plaintext, key);
  database.exec("BEGIN IMMEDIATE");
  try {
    const current = database.prepare("SELECT revision FROM organization_plans WHERE user_id = ? AND plan_id = ?").get(userId, plan.planId);
    if ((current?.revision ?? null) !== expectedRevision) {
      throw Object.assign(new Error("Gesamtplanung wurde geändert; gespeicherten Stand erneut laden"), { statusCode: 409 });
    }
    const count = database.prepare("SELECT COUNT(*) AS count FROM organization_plans WHERE user_id = ?").get(userId);
    if (!count || typeof count.count !== "number" || !Number.isSafeInteger(count.count) || count.count < 0) {
      throw new Error("Anzahl gespeicherter Gesamtplanungen konnte nicht geprüft werden");
    }
    if (!current && count.count >= 100) throw Object.assign(new Error("Höchstens 100 Gesamtplanungen je Konto erlaubt"), { statusCode: 422 });
    database.prepare(`INSERT INTO organization_plans(user_id, plan_id, revision, payload) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, plan_id) DO UPDATE SET revision = excluded.revision, payload = excluded.payload`)
      .run(userId, plan.planId, plan.revision, payload);
    database.exec("COMMIT");
  } catch (error) { database.exec("ROLLBACK"); throw error; }
  return plan;
}

export function deleteOrganizationPlan(database: DatabaseSync, userId: string, planId: string, expectedRevision: string): void {
  if (database.prepare("DELETE FROM organization_plans WHERE user_id = ? AND plan_id = ? AND revision = ?")
    .run(userId, planId, expectedRevision).changes !== 1) {
    throw Object.assign(new Error("Gesamtplanung wurde geändert; gespeicherten Stand erneut laden"), { statusCode: 409 });
  }
}
