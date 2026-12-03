import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isOrganizationUuid } from "./organization-album-snapshot.js";

export type OrganizationCreatorIntent = {
  operationId: string;
  previewId: string;
  profileId: string;
  profileRevision: string;
  ownerId: string;
  albums: Array<{ name: string; albumId: string | null; beforeAssetIds: string[]; addAssetIds: string[] }>;
};
export type OrganizationCreatorObservation = { albumId: string; name: string; ownerId: string; assetIds: string[] };
export type OrganizationCreatorEvent =
  | { kind: "create_intent"; index: number }
  | { kind: "create_recorded"; index: number; albumId: string }
  | { kind: "album_verified"; index: number; observation: OrganizationCreatorObservation }
  | { kind: "add_intent"; index: number; observation: OrganizationCreatorObservation }
  | { kind: "add_verified"; index: number; observation: OrganizationCreatorObservation }
  | { kind: "final_verified"; observations: OrganizationCreatorObservation[] }
  | { kind: "failure"; code: "CREATOR_ABORTED" | "CREATOR_EXECUTION_FAILED" };
export type OrganizationCreatorJournal = {
  intent: OrganizationCreatorIntent;
  revision: string;
  albums: Array<{ albumId: string | null; phase: "planned" | "create_intent" | "create_recorded" | "ready" | "add_intent" | "verified" }>;
  finalVerified: boolean;
  failureCode: "CREATOR_ABORTED" | "CREATOR_EXECUTION_FAILED" | null;
  events: Array<{ sequence: number; recordedAt: string; event: OrganizationCreatorEvent }>;
};
export type OrganizationCreatorProgress = {
  albumCount: number; createdAlbumCount: number; verifiedAlbumCount: number; plannedAdditionCount: number;
  verifiedAdditionCount: number; pendingPhase: "planned" | "create_intent" | "create_recorded" | "ready" | "add_intent" | "final_verification";
  failureCode: "CREATOR_ABORTED" | "CREATOR_EXECUTION_FAILED" | null;
  automaticRecoveryAllowed: false;
};
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const hash = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every((k) => k in v);
const name = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.trim() === v && v.length <= 255 && !/[\u0000-\u001f\u007f]/.test(v);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
function fail(): never { throw new Error("Ungültiger oder widersprüchlicher Creator-Journalzustand"); }
function json(v: unknown): string {
  const result = JSON.stringify(v);
  if (typeof result !== "string" || Buffer.byteLength(result) > 256 * 1024) fail();
  return result;
}
function parse(value: string): unknown {
  try { return JSON.parse(value); }
  catch { throw new Error("Ungültiges JSON im Creator-Journal"); }
}
function ids(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 1000 || !v.every(isOrganizationUuid) || new Set(v).size !== v.length) fail();
  return [...v].sort(compare);
}
export function normalizeOrganizationCreatorIntent(v: unknown): OrganizationCreatorIntent {
  if (!record(v) || !exact(v, ["operationId", "previewId", "profileId", "profileRevision", "ownerId", "albums"]) ||
      !isOrganizationUuid(v.operationId) || !hash(v.previewId) || !isOrganizationUuid(v.profileId) ||
      !hash(v.profileRevision) || !isOrganizationUuid(v.ownerId) || !Array.isArray(v.albums) || !v.albums.length || v.albums.length > 100) fail();
  const names = new Set<string>(), albumIds = new Set<string>(), additions = new Set<string>();
  let totalBefore = 0, totalAdd = 0;
  const albums = v.albums.map((album: unknown) => {
    if (!record(album) || !exact(album, ["name", "albumId", "beforeAssetIds", "addAssetIds"]) ||
        !name(album.name) || names.has(album.name.normalize("NFC")) ||
        !(album.albumId === null || isOrganizationUuid(album.albumId))) fail();
    const beforeAssetIds = ids(album.beforeAssetIds), addAssetIds = ids(album.addAssetIds);
    if (album.albumId === null && beforeAssetIds.length || addAssetIds.some((id) => beforeAssetIds.includes(id) || additions.has(id)) ||
        beforeAssetIds.length + addAssetIds.length > 1000 || album.albumId !== null && albumIds.has(album.albumId)) fail();
    names.add(album.name.normalize("NFC"));
    if (album.albumId !== null) albumIds.add(album.albumId);
    addAssetIds.forEach((id) => additions.add(id));
    totalBefore += beforeAssetIds.length; totalAdd += addAssetIds.length;
    return { name: album.name, albumId: album.albumId, beforeAssetIds, addAssetIds };
  });
  if (totalBefore > 1000 || totalAdd > 1000) fail();
  const result = { operationId: v.operationId, previewId: v.previewId, profileId: v.profileId,
    profileRevision: v.profileRevision, ownerId: v.ownerId, albums };
  json(result);
  return result;
}
export function verifyOrganizationCreatorObservation(
  intent: OrganizationCreatorIntent, index: number, albumId: string | null, observation: OrganizationCreatorObservation, after: boolean
): void {
  const target = intent.albums[index];
  if (!target || !record(observation) || !exact(observation, ["albumId", "name", "ownerId", "assetIds"]) ||
      !isOrganizationUuid(albumId) || observation.albumId !== albumId ||
      observation.ownerId !== intent.ownerId || observation.name !== target.name) fail();
  const expected = [...target.beforeAssetIds, ...(after ? target.addAssetIds : [])].sort(compare);
  if (json(ids(observation.assetIds)) !== json(expected)) fail();
}
function apply(journal: OrganizationCreatorJournal, event: OrganizationCreatorEvent): void {
  if (!record(event) || journal.failureCode || journal.finalVerified) fail();
  if (event.kind === "failure") {
    if (!exact(event, ["kind", "code"]) || !["CREATOR_ABORTED", "CREATOR_EXECUTION_FAILED"].includes(event.code)) fail();
    journal.failureCode = event.code; return;
  }
  if (event.kind === "final_verified") {
    if (!exact(event, ["kind", "observations"]) || !Array.isArray(event.observations) ||
        event.observations.length !== journal.albums.length || journal.albums.some((a) => a.phase !== "verified")) fail();
    event.observations.forEach((o, index) => verifyOrganizationCreatorObservation(journal.intent, index, journal.albums[index].albumId, o, true));
    journal.finalVerified = true; return;
  }
  const index = event.index;
  if (!Number.isSafeInteger(index) || index < 0 || index >= journal.albums.length ||
      journal.albums.slice(0, index).some((a) => a.phase !== "verified") ||
      journal.albums.slice(index + 1).some((a) => a.phase !== "planned")) fail();
  const album = journal.albums[index], intent = journal.intent.albums[index];
  switch (event.kind) {
    case "create_intent":
      if (!exact(event, ["kind", "index"]) || album.phase !== "planned" || intent.albumId !== null) fail();
      album.phase = "create_intent"; break;
    case "create_recorded":
      if (!exact(event, ["kind", "index", "albumId"]) || album.phase !== "create_intent" || !isOrganizationUuid(event.albumId) ||
          journal.albums.some((a) => a.albumId === event.albumId)) fail();
      album.albumId = event.albumId; album.phase = "create_recorded"; break;
    case "album_verified":
      if (!exact(event, ["kind", "index", "observation"]) ||
          !(album.phase === "planned" && intent.albumId !== null || album.phase === "create_recorded")) fail();
      verifyOrganizationCreatorObservation(journal.intent, index, album.albumId, event.observation, false);
      album.phase = intent.addAssetIds.length ? "ready" : "verified"; break;
    case "add_intent":
      if (!exact(event, ["kind", "index", "observation"]) || album.phase !== "ready") fail();
      verifyOrganizationCreatorObservation(journal.intent, index, album.albumId, event.observation, false);
      album.phase = "add_intent"; break;
    case "add_verified":
      if (!exact(event, ["kind", "index", "observation"]) || album.phase !== "add_intent") fail();
      verifyOrganizationCreatorObservation(journal.intent, index, album.albumId, event.observation, true);
      album.phase = "verified"; break;
    default: fail();
  }
}
export function initializeOrganizationCreatorJournal(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS creator_runs (
      operation_id TEXT PRIMARY KEY REFERENCES operations(id),
      intent_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS creator_events (
      operation_id TEXT NOT NULL REFERENCES creator_runs(operation_id),
      sequence INTEGER NOT NULL CHECK(sequence > 0),
      event_json TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      PRIMARY KEY(operation_id, sequence)
    );
  `);
}
function read(database: DatabaseSync, operationId: string): OrganizationCreatorJournal | null {
  const row = database.prepare("SELECT intent_json, created_at FROM creator_runs WHERE operation_id=?").get(operationId);
  if (!row) return null;
  if (typeof row.intent_json !== "string" || Buffer.byteLength(row.intent_json) > 256 * 1024 ||
      typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at))) fail();
  const intent = normalizeOrganizationCreatorIntent(parse(row.intent_json));
  if (intent.operationId !== operationId) fail();
  const journal: OrganizationCreatorJournal = { intent, revision: digest(json(intent)),
    albums: intent.albums.map((a) => ({ albumId: a.albumId, phase: "planned" })), finalVerified: false, failureCode: null, events: [] };
  const events = database.prepare("SELECT sequence, event_json, recorded_at FROM creator_events WHERE operation_id=? ORDER BY sequence LIMIT 503").all(operationId);
  if (events.length > 502) fail();
  for (const [index, row] of events.entries()) {
    if (row.sequence !== index + 1 || typeof row.event_json !== "string" || Buffer.byteLength(row.event_json) > 256 * 1024 ||
        typeof row.recorded_at !== "string" || !Number.isFinite(Date.parse(row.recorded_at))) fail();
    const event = parse(row.event_json) as OrganizationCreatorEvent;
    apply(journal, event);
    journal.events.push({ sequence: index + 1, recordedAt: row.recorded_at, event });
    journal.revision = digest(`${journal.revision}:${index + 1}:${row.recorded_at}:${json(event)}`);
  }
  const operation = database.prepare("SELECT kind, state FROM operations WHERE id=?").get(operationId);
  if (!operation || operation.kind !== "creator" || operation.state === "rolled_back" ||
      journal.finalVerified && operation.state !== "completed" ||
      !journal.finalVerified && operation.state === "completed" ||
      journal.failureCode && operation.state !== "recovery_required") fail();
  return journal;
}
export function readOrganizationCreatorJournal(database: DatabaseSync, operationId: string): OrganizationCreatorJournal | null {
  database.exec("BEGIN");
  try { const result = read(database, operationId); database.exec("COMMIT"); return result; }
  catch (error) { database.exec("ROLLBACK"); throw error; }
}
export function recordOrganizationCreatorIntent(database: DatabaseSync, input: OrganizationCreatorIntent): OrganizationCreatorJournal {
  const intent = normalizeOrganizationCreatorIntent(input);
  database.exec("BEGIN IMMEDIATE");
  try {
    const operation = database.prepare("SELECT kind, state FROM operations WHERE id=?").get(intent.operationId);
    if (!operation || operation.kind !== "creator" || !["running", "recovery_required"].includes(String(operation.state))) fail();
    const existing = read(database, intent.operationId);
    if (existing) {
      if (json(existing.intent) !== json(intent)) fail();
      database.exec("COMMIT"); return existing;
    }
    if (operation.state !== "running") fail();
    const now = new Date().toISOString();
    database.prepare("INSERT INTO creator_runs(operation_id,intent_json,created_at) VALUES(?,?,?)").run(intent.operationId, json(intent), now);
    database.prepare("UPDATE operations SET updated_at=? WHERE id=?").run(now, intent.operationId);
    const result = read(database, intent.operationId);
    if (!result) fail();
    database.exec("COMMIT"); return result;
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}
export function recordOrganizationCreatorEvent(
  database: DatabaseSync, operationId: string, expectedRevision: string, input: OrganizationCreatorEvent
): OrganizationCreatorJournal {
  const event: OrganizationCreatorEvent = JSON.parse(json(input));
  database.exec("BEGIN IMMEDIATE");
  try {
    const journal = read(database, operationId);
    if (!journal || !hash(expectedRevision) || journal.revision !== expectedRevision) {
      throw Object.assign(new Error("Creator-Journalversion veraltet oder Lauf fehlt"), { statusCode: 409 });
    }
    const operation = database.prepare("SELECT state FROM operations WHERE id=?").get(operationId);
    if (journal.events.length >= 502 || operation?.state !== "running" && event.kind !== "failure") fail();
    apply(journal, event);
    const now = new Date().toISOString();
    database.prepare("INSERT INTO creator_events(operation_id,sequence,event_json,recorded_at) VALUES(?,?,?,?)")
      .run(operationId, journal.events.length + 1, json(event), now);
    database.prepare("UPDATE operations SET updated_at=?,state=? WHERE id=?")
      .run(now, event.kind === "failure" ? "recovery_required" : event.kind === "final_verified" ? "completed" : "running", operationId);
    const result = read(database, operationId);
    if (!result) fail();
    database.exec("COMMIT"); return result;
  } catch (error) { database.exec("ROLLBACK"); throw error; }
}
// Called inside the caller's status transaction.
export function organizationCreatorProgress(database: DatabaseSync, operationId: string): OrganizationCreatorProgress | undefined {
  const journal = read(database, operationId);
  if (!journal) return undefined;
  const pending = journal.albums.find((a) => a.phase !== "verified");
  return { albumCount: journal.albums.length,
    createdAlbumCount: journal.albums.filter((a, i) => journal.intent.albums[i].albumId === null && a.albumId !== null).length,
    verifiedAlbumCount: journal.albums.filter((a) => a.phase === "verified").length,
    plannedAdditionCount: journal.intent.albums.reduce((n, a) => n + a.addAssetIds.length, 0),
    verifiedAdditionCount: journal.albums.reduce((n, a, i) => n + (a.phase === "verified" ? journal.intent.albums[i].addAssetIds.length : 0), 0),
    pendingPhase: pending && pending.phase !== "verified" ? pending.phase : "final_verification",
    failureCode: journal.failureCode, automaticRecoveryAllowed: false };
}
