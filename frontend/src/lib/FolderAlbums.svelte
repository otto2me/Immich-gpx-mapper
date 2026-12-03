<script lang="ts">
  import { onMount } from "svelte";
  import OrganizationCreatorStatus from "./OrganizationCreatorStatus.svelte";
  import type { OrganizationCreatorProgress, UnresolvedOrganizationOperation } from "./api.js";
  import { api, parseOrganizationCreatorProfiles, type OrganizationCreatorProfile, type OrganizationCreatorProfiles,
    type FolderRoot, type FolderListing, type OrganizationCreatorPreview, type CreatorAlbumConflict } from "./api.js";
  let { busy = $bindable(false), dirty = $bindable(false) }: { busy?: boolean; dirty?: boolean } = $props();
  let saved = $state<OrganizationCreatorProfiles>({ revision: null, profiles: [] });
  let roots = $state<FolderRoot[]>([]);
  let listing = $state<FolderListing | null>(null);
  let loading = $state(true);
  let operation = $state<UnresolvedOrganizationOperation | null>(null);
  let creatorProgress = $state<OrganizationCreatorProgress | null>(null);
  let operationError = $state("");
  let operationLoading = $state(true);
  let operationRevision = 0;
  let browsing = $state(false);
  let error = $state("");
  let folderError = $state("");
  let notice = $state("");
  let ready = $state(false);
  let editingId = $state("");
  let name = $state("");
  let selected = $state<OrganizationCreatorProfile["roots"]>([]);
  let levels = $state("-1");
  let separator = $state(" ");
  let includeAssigned = $state(false);
  let transfer = $state("");
  let preview = $state<OrganizationCreatorPreview | null>(null);
  let previewRevision = 0;
  let browseRevision = 0;
  let loadRevision = 0;
  const unavailable = $derived(selected.some((selection) => !roots.some((root) => root.id === selection.rootId)));
  const edited = () => { dirty = true; notice = ""; preview = null; ++previewRevision; };
  const message = (reason: unknown) => reason instanceof Error ? reason.message : "Creator-Konfiguration konnte nicht verarbeitet werden";
  function discard(): boolean { return !dirty || confirm("Ungespeicherte Creator-Konfiguration verwerfen?"); }
  function edit(profile?: OrganizationCreatorProfile) {
    if (!discard()) return false;
    preview = null; ++previewRevision;
    editingId = profile?.id ?? "";
    name = profile?.name ?? "";
    selected = profile ? structuredClone($state.snapshot(profile.roots)) : [];
    levels = profile?.albumLevels.join(",") ?? "-1";
    separator = profile?.albumSeparator ?? " ";
    includeAssigned = profile?.includeAssignedAssets ?? false;
    dirty = false; error = ""; notice = ""; transfer = "";
    return true;
  }
  async function load() {
    if (!discard()) return;
    const revision = ++loadRevision;
    preview = null; ++previewRevision;
    ++browseRevision;
    listing = null; browsing = false; folderError = "";
    ready = false; loading = true; error = ""; notice = "";
    try {
      const [profiles, allowed] = await Promise.all([api.organizationCreatorProfiles(), api.organizationCreatorRoots()]);
      if (revision !== loadRevision) return;
      saved = profiles; roots = allowed; dirty = false; edit(); ready = true;
    } catch (reason) { if (revision === loadRevision) error = message(reason); }
    finally { if (revision === loadRevision) loading = false; }
  }
  async function checkOperation() {
    const revision = ++operationRevision;
    preview = null; ++previewRevision;
    operationLoading = true; operationError = ""; operation = null; creatorProgress = null;
    try {
      const result = await api.albumOrganizationOperation();
      if (revision !== operationRevision) return;
      operation = result.operation; creatorProgress = result.creatorProgress ?? null;
    } catch (reason) { if (revision === operationRevision) operationError = message(reason); }
    finally { if (revision === operationRevision) operationLoading = false; }
  }
  async function browse(rootId: string, segments: string[]) {
    const revision = ++browseRevision;
    browsing = true; folderError = ""; listing = null;
    try {
      const result = await api.organizationCreatorFolders(rootId, segments);
      if (revision === browseRevision) listing = result;
    } catch (reason) { if (revision === browseRevision) folderError = message(reason); }
    finally { if (revision === browseRevision) browsing = false; }
  }
  function addFolder() {
    if (!listing) return;
    const candidate = { rootId: listing.rootId, segments: [...listing.segments] };
    if (selected.length >= 10 || selected.some((root) => root.rootId === candidate.rootId &&
      (root.segments.every((part, i) => candidate.segments[i] === part) ||
       candidate.segments.every((part, i) => root.segments[i] === part)))) {
      folderError = "Höchstens zehn Quellordner; gleiche oder überlappende Auswahl innerhalb einer Root ist nicht erlaubt.";
      return;
    }
    selected = [...selected, candidate]; edited(); folderError = "";
  }
  function profile(): OrganizationCreatorProfile {
    if (!/^(?:-1|[1-9]\d*(?:\s*,\s*[1-9]\d*)?)$/.test(levels.trim())) {
      throw new Error("Albumebenen: -1, eine positive Anzahl oder Start,Ende als zusammenhängender Bereich.");
    }
    const albumLevels = levels.split(",").map((part) => Number(part.trim()));
    if (albumLevels.length > 2 || albumLevels.length === 2 && albumLevels[1] <= albumLevels[0] ||
        albumLevels.some((level) => !Number.isInteger(level) || level !== -1 && (level < 1 || level > 64))) {
      throw new Error("Albumebenen: Anzahl von 1 bis 64, aufsteigender Bereich Start,Ende oder -1 allein.");
    }
    if (!name.trim() || name.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
      throw new Error("Profilname: 1 bis 80 Zeichen ohne Steuerzeichen erforderlich.");
    }
    if (!selected.length) throw new Error("Mindestens einen freigegebenen Quellordner auswählen.");
    if (!separator.length || separator.length > 16 || /[\u0000-\u001f\u007f/\\]/.test(separator)) {
      throw new Error("Trennzeichen: 1 bis 16 Zeichen ohne Pfadtrenner oder Steuerzeichen erforderlich.");
    }
    const candidate = { id: editingId || crypto.randomUUID(), name: name.trim(), roots: $state.snapshot(selected),
      albumLevels, albumSeparator: separator, includeAssignedAssets: includeAssigned };
    return parseOrganizationCreatorProfiles({ revision: "a".repeat(64), profiles: [candidate] }).profiles[0];
  }
  async function persist(profiles: OrganizationCreatorProfile[]) {
    preview = null; ++previewRevision;
    busy = true; error = ""; notice = "";
    try {
      saved = await api.saveOrganizationCreatorProfiles({ revision: saved.revision, profiles });
      dirty = false;
      const current = saved.profiles.find((item) => item.id === editingId);
      edit(current);
      notice = "Konfiguration gespeichert. Keine Immich-Alben oder Dateien geändert. Die rein lesende Vorschau kann jetzt ausdrücklich gestartet werden.";
    } catch (reason) { error = message(reason); }
    finally { busy = false; }
  }
  async function save(event: SubmitEvent) {
    event.preventDefault();
    try {
      const candidate = profile();
      const next = saved.profiles.filter((item) => item.id !== candidate.id).concat(candidate);
      if (next.length > 20) throw new Error("Höchstens 20 persönliche Profile erlaubt.");
      if (next.some((item) => item.id !== candidate.id && item.name.toLocaleLowerCase("de-DE") === candidate.name.toLocaleLowerCase("de-DE"))) {
        throw new Error("Dieser Profilname ist bereits vergeben.");
      }
      parseOrganizationCreatorProfiles({ revision: "a".repeat(64), profiles: next });
      editingId = candidate.id;
      await persist(next);
    } catch (reason) { error = message(reason); }
  }
  async function remove() {
    if (!editingId || !confirm("Dieses gespeicherte Creator-Profil löschen? Immich-Alben und Dateien bleiben unverändert.")) return;
    await persist(saved.profiles.filter((item) => item.id !== editingId));
  }
  function exportProfile() {
    try { transfer = JSON.stringify({ schemaVersion: 1, profile: profile() }, null, 2); error = ""; }
    catch (reason) { error = message(reason); }
  }
  function importProfile() {
    try {
      if (transfer.length > 128 * 1024) throw new Error("Profilimport überschreitet die Speichergrenze.");
      const value: unknown = JSON.parse(transfer);
      if (!value || typeof value !== "object" || !("schemaVersion" in value) || value.schemaVersion !== 1 ||
          !("profile" in value) || Object.keys(value).length !== 2) throw new Error("Ungültiges Profilformat.");
      const imported = parseOrganizationCreatorProfiles({ revision: "a".repeat(64), profiles: [value.profile] }).profiles[0];
      if (!edit(imported)) return;
      editingId = ""; edited();
      notice = "Import als ungespeicherte Kopie geladen. Roots und Parameter prüfen; es wurde nichts ausgeführt.";
    } catch (reason) { error = message(reason); }
  }
  async function previewProfile() {
    if (busy || dirty || !saved.revision || !editingId || operationLoading || operationError || operation) return;
    const revision = ++previewRevision;
    preview = null; error = ""; notice = ""; busy = true;
    try {
      const result = await api.organizationCreatorPreview(editingId, saved.revision);
      if (revision === previewRevision) preview = result;
    } catch (reason) { if (revision === previewRevision) error = message(reason); }
    finally { if (revision === previewRevision) busy = false; }
  }
  const conflictLabel: Record<CreatorAlbumConflict, string> = {
    multiple_source_folders: "Mehrere Quellordner ergeben denselben Albumnamen; Profil enger auswählen oder Benennung ändern.",
    ambiguous_existing_album: "Mehrere bestehende Alben haben denselben normalisierten Namen; keine automatische Auswahl.",
    foreign_album: "Namensgleiches Album gehört nicht dem persönlichen Immich-Konto.",
    normalized_name_collision: "Unterschiedliche Schreibweisen ergeben denselben Unicode-normalisierten Namen."
  };
  onMount(() => { void load(); void checkOperation(); return () => { browseRevision++; loadRevision++; previewRevision++; operationRevision++; }; });
</script>

<svelte:window onbeforeunload={(event) => { if (dirty || busy) event.preventDefault(); }} />
<section class="creator" aria-labelledby="folder-albums-title">
  <p class="eyebrow">Adminbereich</p>
  <h1 id="folder-albums-title">Folder Album Creator</h1>
  <p>Wähle vorhandene Ordner und lege fest, wie daraus Immich-Alben benannt werden sollen.
    Speichere die Einstellungen als Profil und prüfe anschließend die Vorschau.</p>
  <div class="warning" role="note">
    <strong>Aktuell nur Konfiguration und Vorschau</strong>
    <p>Es werden noch keine Immich-Alben angelegt oder geändert und keine Dateien verschoben.</p>
  </div>
  <details class="technical">
    <summary>Hinweise zur geplanten Ausführung</summary>
    <p>Das Mapper-Docker-Image enthält die Laufzeit für Creator 2.0.3 mit immichpy 9.2.4.
      Ein Aufruf ist noch nicht angebunden. Dessen Dry-Run schützt CREATE nicht.
      Die Vorschau wird deshalb separat im Mapper berechnet, ohne das Skript auszuführen.
      Profil speichern ist weder Vorschau noch Freigabe. CLEANUP, DELETE_ALL und synchronisierendes Entfernen sind nicht verfügbar.</p>
    <p>Vor einem Lauf müssen persönliche Immich-Rechte, kompatible Version, Quellzuordnung, Auswahlkonflikte und Operationssperre erneut geprüft werden.
      Ein Profil enthält keine API-Keys, Passwörter oder ausführbaren Befehle.</p>
  </details>
  <section aria-label="Organisationssperre">
    {#if operationLoading}<p role="status">Operationsregister wird geprüft ...</p>
    {:else if operationError}<p class="error" role="alert">{operationError} Die Vorschau bleibt bis zur erfolgreichen Prüfung gesperrt.</p>
    {:else if operation}
      <p role="alert">Ein {operation.kind === "creator" ? "Creator-" : "Move-"}Vorgang ist noch
        {operation.state === "recovery_required" ? "ungeklärt und benötigt Recovery" : "aktiv"}.
        Neue Vorschauen bleiben gesperrt.</p>
      {#if creatorProgress}<OrganizationCreatorStatus progress={creatorProgress} />{/if}
    {:else}<p>Kein ungelöster Organisationsvorgang registriert. Dies ist keine Ausführungsfreigabe.</p>{/if}
    <button type="button" disabled={busy || operationLoading} onclick={checkOperation}>Operationsstatus erneut prüfen</button>
  </section>
  {#if loading}<p role="status">Creator-Konfiguration wird geladen ...</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  <h2>1. Profil auswählen oder erstellen</h2>
  <p>Profile sind persönlich und speichern die Ordnerauswahl und Albumbenennung.</p>
  <div class="actions">
    <button type="button" disabled={busy || loading} onclick={load}>Profile erneut laden</button>
    <button type="button" disabled={!ready || busy} onclick={() => edit()}>Neues Profil</button>
  </div>
  {#if ready}
    <nav class="actions" aria-label="Gespeicherte Creator-Profile">
      {#each saved.profiles as item (item.id)}
        <button type="button" aria-pressed={editingId === item.id} disabled={busy} onclick={() => edit(item)}>{item.name}</button>
      {/each}
      {#if !saved.profiles.length}<p>Noch keine Profile gespeichert.</p>{/if}
    </nav>
    <form onsubmit={save}>
      <fieldset disabled={busy}>
        <legend>{editingId ? "Profil bearbeiten" : "Neues Profil konfigurieren"}{dirty ? " – ungespeichert" : ""}</legend>
        <label>Profilname<input required maxlength="80" bind:value={name} oninput={edited} /></label>
        <h2>2. Quellordner auswählen</h2>
        <p>Wähle einen Importpfad deiner Immich-Bibliotheken und darin einen bereits indexierten Ordner. Dafür sind keine zusätzlichen Mounts im Mapper nötig. Leere oder noch nicht indexierte Ordner werden nicht angezeigt.</p>
        <div class="actions" aria-label="Freigegebene Quellroots">
          {#each roots as root (root.id)}<button type="button" disabled={browsing} onclick={() => browse(root.id, [])}>{root.label}</button>{/each}
        </div>
        {#if !roots.length}<p>Keine eigenen externen Immich-Bibliothekspfade gefunden.</p>{/if}
        {#if browsing}<p role="status">Ordner werden gelesen ...</p>{/if}
        {#if folderError}<p class="error" role="alert">{folderError}</p>{/if}
        {#if listing}
          <p>Geöffnet: {roots.find((root) => root.id === listing?.rootId)?.label ?? listing.rootId} / {listing.segments.join(" / ")}</p>
          <div class="actions">
            {#if listing.segments.length}<button type="button" onclick={() => { if (listing) void browse(listing.rootId, listing.segments.slice(0, -1)); }}>Eine Ebene höher</button>{/if}
            <button type="button" onclick={addFolder}>Diesen Quellordner hinzufügen</button>
          </div>
          <ul>{#each listing.entries as entry (entry.name)}
            <li><button type="button" disabled={!entry.available} onclick={() => { if (listing) void browse(listing.rootId, [...listing.segments, entry.name]); }}>{entry.name}</button>
              {#if !entry.available} – {entry.reason === "mount" ? "Mount-Grenze" : "nicht lesbar"}{/if}</li>
          {/each}</ul>
        {/if}
        <ul aria-label="Ausgewählte Quellordner">
          {#each selected as selection, index}
            <li>{roots.find((root) => root.id === selection.rootId)?.label ?? `Nicht mehr freigegeben: ${selection.rootId}`} / {selection.segments.join(" / ")}
              <button type="button" aria-label={`Quellordner ${index + 1} entfernen`} onclick={() => { selected = selected.filter((_, i) => i !== index); edited(); }}>Entfernen</button></li>
          {/each}
        </ul>
        {#if unavailable}<p class="error" role="alert">Mindestens eine Root ist nicht mehr freigegeben. Vor dem Speichern entfernen oder neu auswählen.</p>{/if}
        <h2>3. Albumbenennung und Auswahl</h2>
        <label>Albumebenen<input required bind:value={levels} oninput={edited} aria-describedby="creator-level-help" /></label>
        <p id="creator-level-help">ALBUM_LEVELS gemäß Creator 2.0.3: -1 für den untersten Ordnernamen; eine positive Zahl ist die Anzahl der ersten Ebenen; zwei Zahlen sind Start,Ende eines zusammenhängenden Bereichs (1 bis 64). Beispiel für Jahr / Reise / Tag: 2 → Jahr Reise, 2,3 → Reise Tag. Keine frei wählbare Ebenenliste. Dateien direkt im ausgewählten Quellordner bilden kein Album.</p>
        <label>Trennzeichen<input required maxlength="16" bind:value={separator} oninput={edited} /></label>
        <label class="toggle"><input type="checkbox" bind:checked={includeAssigned} onchange={edited} /> Auch bereits Alben zugeordnete Assets berücksichtigen (FIND_ASSETS_IN_ALBUMS)</label>
        <p>Weitere Filter, Regex-Regeln, Albumdarstellung und lokale .albumprops-Dateien sind noch nicht integriert; keine ungeprüften CLI-Parameter möglich.</p>
        <div class="actions">
          <button type="submit" disabled={!selected.length || unavailable || !name.trim() || !dirty}>{busy ? "Wird gespeichert ..." : "Profil speichern"}</button>
          <button type="button" disabled={!editingId} onclick={remove}>Gespeichertes Profil löschen</button>
        </div>
      </fieldset>
    </form>
    <section aria-labelledby="creator-preview-title">
      <h2 id="creator-preview-title">4. Vorschau prüfen</h2>
      <p>Die Vorschau zeigt geplante Albumzuordnungen und Konflikte für eigene, bereits in Immich
        indexierte Dateien. Sie verändert keine Alben.</p>
      <details class="technical">
        <summary>Umfang und Grenzen der Vorschau</summary>
        <p>Nur gespeichertes, unverändertes Profil. Für Albumzuordnungen werden ausschließlich eigene, bereits indexierte Timeline-Assets berücksichtigt. Die API kann auch Partnerassets liefern; diese werden nicht zugeordnet. Archivassets dienen ausschließlich der Erkennung von Live-Photo-Videos. Nicht indexierte Dateien, Filter/Regex und .albumprops werden nicht ausgewertet. Höchstens 1000 sichtbare Timeline-/Archivassets im gesamten API-Bestand (nicht nur im ausgewählten Ordner), 1000 bestehende Zielalbum-Zuordnungen und 120 Sekunden; bei Überschreitung kein Teilergebnis.</p>
        <p>Diese Momentaufnahme ist keine Lauf-Freigabe und kein atomarer Immich-Snapshot. Dateiinhalte, vollständige NAS-ACLs und physische Überschneidungen verschiedener Rootpfade werden nicht nachgewiesen. Es gibt keine automatische Zusammenführung mehrdeutiger Albumzuordnungen.</p>
      </details>
      <button type="button" disabled={busy || dirty || !saved.revision || !editingId || unavailable || operationLoading || !!operationError || !!operation} onclick={previewProfile}>{busy ? "Prüfung läuft ..." : "Rein lesende Vorschau berechnen"}</button>
      {#if dirty}<p>Änderungen zuerst speichern; eine frühere Vorschau ist nicht mehr gültig.</p>{/if}
      {#if preview}
        <div role="status">Vorschau berechnet: {preview.albums.length} Albumziele, {preview.selectedAssetCount} zugeordnete Assets aus {preview.scannedAssetCount} gelesenen Timeline-/Archivassets. Es wurde nichts ausgeführt.</div>
        <p>Ausgelassen: außerhalb der Auswahl {preview.skipped.outsideSelection}, direkt im Quellordner {preview.skipped.directlyInRoot}, Live-Photo-Videos {preview.skipped.livePhotoVideo}, ohne Albumname {preview.skipped.emptyName}.</p>
        {#if preview.missingWritePermissions.length}<p class="warning">Für einen späteren Lauf fehlen mindestens: {preview.missingWritePermissions.join(", ")}. Auch vollständige Rechte entsperren keine Ausführung.</p>{/if}
        {#if !preview.albums.length}<p>Keine Albumzuordnungen für diese Auswahl gefunden. Das ist keine Aussage über noch nicht indexierte Dateien.</p>{/if}
        <ul class="preview-albums">
          {#each preview.albums as album (album.name)}
            <li><strong>{album.name}</strong> — {album.action === "create" ? "Neues Album vorgesehen" : album.action === "append" ? "Bestehendes eigenes Album ergänzen" : "Konflikt – gesperrt"}
              <p>{album.assetCount} ausgewählte Assets{album.addCount !== null ? `, davon ${album.addCount} neu zuzuordnen; ${album.existingAssetCount} bereits im Zielalbum` : "; keine eindeutige Zielzuordnung"}.</p>
              {#each album.conflicts as conflict}<p class="error">{conflictLabel[conflict]}</p>{/each}
            </li>
          {/each}
        </ul>
        <p>Vorschau-ID: <code>{preview.previewId}</code>. Bei Profil-, Bestands- oder Rechteänderungen erneut prüfen. Live-Ausführung bleibt gesperrt.</p>
      {/if}
    </section>
    <details class="technical">
      <summary>Profil importieren / exportieren</summary>
      <p>Nur JSON-Konfiguration ohne Secrets. Import wird als ungespeicherte Kopie geladen und erneut validiert.</p>
      <label>Profil-JSON<textarea rows="10" maxlength={128 * 1024} bind:value={transfer} disabled={busy}></textarea></label>
      <div class="actions">
        <button type="button" disabled={busy} onclick={exportProfile}>Aktuelles Profil als JSON anzeigen</button>
        <button type="button" disabled={busy || !transfer.trim()} onclick={importProfile}>JSON als Kopie übernehmen</button>
      </div>
    </details>
  {/if}
</section>

<style>
  .creator { max-width: 950px; margin: 1.5rem auto 2rem; overflow-wrap: anywhere; }
  .eyebrow { color: #64856b; font-size: .8rem; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; }
  .warning { background: #fff7e6; border: 1px solid #d6aa54; border-radius: 12px; padding: 1rem; margin: 1rem 0; }
  .warning p { margin-bottom: 0; }
  .technical { margin: 1rem 0; }
  summary { cursor: pointer; font-weight: 600; }
  .actions { display: flex; flex-wrap: wrap; gap: .6rem; margin: 1rem 0; }
  fieldset { display: grid; gap: .8rem; min-width: 0; border: 1px solid #ced8d3; border-radius: 12px; padding: 1rem; }
  label { display: grid; gap: .4rem; }
  input, textarea { box-sizing: border-box; max-width: 100%; min-width: 0; padding: .6rem; }
  textarea { width: 100%; font-family: monospace; }
  button { max-width: 100%; overflow-wrap: anywhere; padding: .5rem .8rem; cursor: pointer; }
  button:disabled { cursor: not-allowed; opacity: .6; }
  .toggle { display: flex; align-items: flex-start; }
  .error { color: #a02020; }
  li { margin: .5rem 0; }
</style>
