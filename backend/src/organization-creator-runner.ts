import type { OrganizationOperations } from "./organization-operations.js";
import {
  normalizeOrganizationCreatorIntent, verifyOrganizationCreatorObservation,
  type OrganizationCreatorIntent, type OrganizationCreatorObservation, type OrganizationCreatorEvent,
  type OrganizationCreatorJournal
} from "./organization-creator-journal.js";

export type OrganizationCreatorDriver = {
  verifyPrerequisites: (intent: OrganizationCreatorIntent, signal?: AbortSignal) => Promise<void>;
  verifyNameAvailable: (name: string, signal?: AbortSignal) => Promise<void>;
  createAlbum: (name: string, signal?: AbortSignal) => Promise<{ albumId: string }>;
  observeAlbum: (albumId: string, signal?: AbortSignal) => Promise<OrganizationCreatorObservation>;
  addAssets: (albumId: string, assetIds: string[], signal?: AbortSignal) => Promise<void>;
};

/** Internal only: drivers must enforce current identity, permissions and selection at every mutation. */
export async function runOrganizationCreator(
  operations: OrganizationOperations, input: OrganizationCreatorIntent, driver: OrganizationCreatorDriver, signal?: AbortSignal
): Promise<OrganizationCreatorJournal> {
  const intent = normalizeOrganizationCreatorIntent(structuredClone(input));
  signal?.throwIfAborted();
  await driver.verifyPrerequisites(structuredClone(intent), signal);
  signal?.throwIfAborted();
  let journal = operations.recordCreatorIntent(intent);
  if (journal.events.length) throw Object.assign(new Error("Creator-Lauf wurde bereits begonnen; keine automatische Wiederholung"), { statusCode: 409 });
  const record = (event: OrganizationCreatorEvent) => { journal = operations.recordCreatorEvent(intent.operationId, journal.revision, event); };
  const gate = async () => {
    signal?.throwIfAborted();
    await driver.verifyPrerequisites(structuredClone(intent), signal);
    signal?.throwIfAborted();
    const operation = operations.get(intent.operationId), current = operations.creatorJournal(intent.operationId);
    if (operation?.kind !== "creator" || operation.state !== "running" || current?.revision !== journal.revision) {
      throw new Error("Creator-Voraussetzungen oder Journalversion wurden geändert");
    }
  };
  const observe = async (index: number, after: boolean) => {
    const id = journal.albums[index].albumId;
    if (!id) throw new Error("Creator-Zielalbumkennung fehlt");
    const observation = await driver.observeAlbum(id, signal);
    verifyOrganizationCreatorObservation(intent, index, id, observation, after);
    return observation;
  };
  try {
    for (const [index, album] of intent.albums.entries()) {
      await gate();
      if (album.albumId === null) {
        await driver.verifyNameAvailable(album.name, signal);
        await gate();
        record({ kind: "create_intent", index });
        const created = await driver.createAlbum(album.name, signal);
        record({ kind: "create_recorded", index, albumId: created.albumId });
      }
      record({ kind: "album_verified", index, observation: await observe(index, false) });
      if (album.addAssetIds.length) {
        await gate();
        record({ kind: "add_intent", index, observation: await observe(index, false) });
        await gate();
        const id = journal.albums[index].albumId;
        if (!id) throw new Error("Creator-Zielalbumkennung fehlt");
        await driver.addAssets(id, [...album.addAssetIds], signal);
        record({ kind: "add_verified", index, observation: await observe(index, true) });
      }
    }
    await gate();
    const observations: OrganizationCreatorObservation[] = [];
    for (let index = 0; index < intent.albums.length; index++) observations.push(await observe(index, true));
    await gate();
    record({ kind: "final_verified", observations });
    return journal;
  } catch (cause) {
    try { record({ kind: "failure", code: signal?.aborted ? "CREATOR_ABORTED" : "CREATOR_EXECUTION_FAILED" }); }
    catch (journalError) {
      try { operations.requireRecovery(intent.operationId); }
      catch (recoveryError) { throw new AggregateError([cause, journalError, recoveryError], "Creator fehlgeschlagen; Journal und Recovery-Markierung fehlgeschlagen"); }
      throw new AggregateError([cause, journalError], "Creator fehlgeschlagen; Journalfehler, Recovery erforderlich");
    }
    throw new Error("Creator fehlgeschlagen; keine automatische Wiederholung, Recovery erforderlich", { cause });
  }
}
