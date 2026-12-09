<script lang="ts">
  import { onMount } from "svelte";
  import OrganizationCreatorStatus from "./OrganizationCreatorStatus.svelte";
  import FolderExplorer from "./FolderExplorer.svelte";
  import type { MissingCreatorAlbumCheck, NativeCreatorRecovery, OrganizationCreatorProgress, UnresolvedOrganizationOperation } from "./api.js";
  import { api, parseOrganizationCreatorProfiles, type OrganizationCreatorProfile, type OrganizationCreatorProfiles,
    type FolderRoot, type CreatorConnection, type NativeCreatorPreview, type FolderAlbumMember, type FolderAlbumUser } from "./api.js";
  let { busy = $bindable(false), dirty = $bindable(false), onRecoveryCompleted }:
    { busy?: boolean; dirty?: boolean; onRecoveryCompleted?: () => void } = $props();
  let saved = $state<OrganizationCreatorProfiles>({ revision: null, profiles: [] });
  let roots = $state<FolderRoot[]>([]);
  let loading = $state(true);
  let operation = $state<UnresolvedOrganizationOperation | null>(null);
  let creatorProgress = $state<OrganizationCreatorProgress | null>(null);
  let recovery = $state<NativeCreatorRecovery | null>(null);
  let missingAlbumCheck = $state<MissingCreatorAlbumCheck | null>(null);
  let operationError = $state("");
  let operationLoading = $state(true);
  let operationRevision = 0;
  let rootsLoading = $state(false);
  let sourceConnectionId = $state("");
  let connections = $state<CreatorConnection[]>([]);
  let connectionLabel = $state("");
  let connectionKey = $state("");
  let connectionBusy = $state(false);
  let rootsRevision = 0;
  let error = $state("");
  let notice = $state("");
  let ready = $state(false);
  let editingId = $state("");
  let name = $state("");
  let selected = $state<OrganizationCreatorProfile["roots"]>([]);
  let levels = $state("-1");
  let separator = $state(" ");
  let includeAssigned = $state(false);
  let singleAlbum = $state(true);
  let includeSubfolders = $state(false);
  let targetAlbumId = $state("");
  let targets = $state<Array<{ id: string; albumName: string }>>([]);
  let shareNewAlbum = $state(false);
  let shareUsers = $state<FolderAlbumUser[]>([]);
  let albumUsers = $state<FolderAlbumMember[]>([]);
  let sharedResult = $state(false);
  let remember = $state(false);
  let step = $state(1);
  const steps = ["Ordner wählen", "Album und Umfang", "Änderungen prüfen", "Ausführen", "Ergebnis"];
  let transfer = $state("");
  let preview = $state<NativeCreatorPreview | null>(null);
  let previewRevision = 0;
  let loadRevision = 0;
  const unavailable = $derived(selected.some((selection) => !roots.some((root) => root.id === selection.rootId)));
  const edited = () => { dirty = true; notice = ""; preview = null; ++previewRevision; };
  const message = (reason: unknown) => reason instanceof Error ? reason.message : "Creator-Konfiguration konnte nicht verarbeitet werden";
  function invalidatePreview() { preview = null; ++previewRevision; error = ""; notice = ""; }
  function discard(): boolean { return !dirty || confirm("Ungespeicherte Creator-Konfiguration verwerfen?"); }
  function edit(profile?: OrganizationCreatorProfile, sourceId = profile?.folderAlbum?.sourceConnectionId ?? "") {
    if (!discard()) return false;
    preview = null; ++previewRevision;
    editingId = profile?.id ?? "";
    name = profile?.name ?? "";
    selected = profile ? structuredClone($state.snapshot(profile.roots)) : [];
    levels = profile?.albumLevels.join(",") ?? "-1";
    separator = profile?.albumSeparator ?? " ";
    includeAssigned = profile?.includeAssignedAssets ?? false;
    includeSubfolders = profile?.folderAlbum?.includeSubfolders ?? false;
    targetAlbumId = profile?.folderAlbum?.albumId ?? "";
    shareNewAlbum = false; albumUsers = []; shareUsers = []; sharedResult = false;
    if (sourceConnectionId !== sourceId) {
      sourceConnectionId = sourceId;
      void loadRoots(sourceId);
    }
    remember = !!profile;
    step = 1;
    dirty = false; error = ""; notice = ""; transfer = "";
    return true;
  }
  async function load() {
    if (!discard()) return;
    const revision = ++loadRevision;
    preview = null; ++previewRevision;
    ++rootsRevision; rootsLoading = false;
    ready = false; loading = true; error = ""; notice = "";
    try {
      const [profiles, albums, sources] = await Promise.all([
        api.organizationCreatorProfiles(), api.folderAlbumTargets(), api.creatorConnections()
      ]);
      if (revision !== loadRevision) return;
      saved = profiles; roots = []; targets = albums; connections = sources;
      sourceConnectionId = ""; dirty = false; edit(); ready = true;
      await loadRoots("");
    } catch (reason) { if (revision === loadRevision) error = message(reason); }
    finally { if (revision === loadRevision) loading = false; }
  }
  async function loadRoots(sourceId: string) {
    const revision = ++rootsRevision;
    rootsLoading = true; roots = []; error = "";
    try {
      const result = await api.organizationCreatorRoots(sourceId || undefined);
      if (revision === rootsRevision) roots = result;
    } catch (reason) { if (revision === rootsRevision) error = message(reason); }
    finally { if (revision === rootsRevision) rootsLoading = false; }
  }
  async function toggleSharing() {
    edited(); albumUsers = []; shareUsers = [];
    if (!shareNewAlbum) return;
    remember = false;
    busy = true;
    try { shareUsers = await api.folderAlbumUsers(); }
    catch (reason) { error = message(reason); }
    finally { busy = false; }
  }
  function selectMember(userId: string, selected: boolean) {
    albumUsers = albumUsers.filter((member) => member.userId !== userId);
    if (selected) albumUsers = [...albumUsers, { userId, role: "viewer" }];
    edited();
  }
  function memberRole(userId: string, role: string) {
    if (role !== "viewer" && role !== "editor") {
      preview = null; ++previewRevision; error = "Ungültige Mitgliedsrolle; erneut auswählen.";
      return;
    }
    albumUsers = albumUsers.map((member) => member.userId === userId ? { ...member, role } : member);
    edited();
  }
  async function addConnection() {
    connectionBusy = true; busy = true; error = ""; notice = "";
    try {
      const connection = await api.addCreatorConnection(connectionLabel.trim(), connectionKey.trim());
      connections = [...connections, connection];
      connectionLabel = ""; connectionKey = "";
      notice = "Quellverbindung verschlüsselt gespeichert. Du kannst sie jetzt im Ordnerbrowser auswählen; das Zielkonto bleibt unverändert.";
    } catch (reason) { error = message(reason); }
    finally { connectionBusy = false; busy = false; }
  }
  async function deleteConnection(connection: CreatorConnection) {
    if (!confirm(`Quellverbindung „${connection.label}“ entfernen? Zugehörige gemerkte Auswahlen müssen vorher gelöscht werden. Immich-Alben und Dateien bleiben unverändert.`)) return;
    if (sourceConnectionId === connection.id && !discard()) return;
    connectionBusy = true; busy = true; error = ""; notice = "";
    try {
      await api.deleteCreatorConnection(connection.id);
      connections = connections.filter((item) => item.id !== connection.id);
      if (sourceConnectionId === connection.id) { dirty = false; edit(); }
      notice = "Quellverbindung entfernt. Keine Immich-Alben oder Dateien geändert.";
    } catch (reason) { error = message(reason); }
    finally { connectionBusy = false; busy = false; }
  }
  async function checkOperation() {
    const revision = ++operationRevision;
    preview = null; ++previewRevision;
    operationLoading = true; operationError = ""; operation = null; creatorProgress = null; recovery = null; missingAlbumCheck = null;
    try {
      const result = await api.albumOrganizationOperation();
      if (revision !== operationRevision) return;
      operation = result.operation; creatorProgress = result.creatorProgress ?? null;
      if (operation?.kind === "creator" && operation.state === "recovery_required" && !creatorProgress) {
        const diagnosis = await api.nativeCreatorRecovery();
        if (revision !== operationRevision) return;
        if (diagnosis && diagnosis.operationId !== operation.id) throw new Error("Creator-Vorgang wurde geändert; Status erneut prüfen.");
        recovery = diagnosis;
      }
    } catch (reason) { if (revision === operationRevision) operationError = message(reason); }
    finally { if (revision === operationRevision) operationLoading = false; }
  }
  async function closeEmptyCreator() {
    if (busy || operationLoading || !recovery?.canCloseWithoutChanges || recovery.operationId !== operation?.id) return;
    if (!confirm("Diesen fehlgeschlagenen Creator-Lauf ohne Schreibschritte beenden und die Mapper-Sperre aufheben? Immich und Dateien werden nicht geändert. Das Journal bleibt erhalten.")) return;
    busy = true; error = ""; notice = "";
    try {
      await api.closeEmptyNativeCreator(recovery.operationId);
      await checkOperation();
      if (!operation && !operationError) onRecoveryCompleted?.();
      notice = "Fehlversuch ohne Schreibschritte beendet. Immich und Dateien wurden nicht geändert; das Journal bleibt erhalten.";
    } catch (reason) { error = message(reason); await checkOperation(); }
    finally { busy = false; }
  }
  async function checkMissingAlbum() {
    if (busy || !recovery?.canCheckMissingAlbum || recovery.operationId !== operation?.id) return;
    busy = true; error = ""; missingAlbumCheck = null;
    try { missingAlbumCheck = await api.checkMissingCreatorAlbum(recovery.operationId); }
    catch (reason) { error = message(reason); }
    finally { busy = false; }
  }
  async function closeMissingAlbum() {
    if (busy || !missingAlbumCheck || missingAlbumCheck.albumExists || missingAlbumCheck.operationId !== operation?.id) return;
    if (!confirm(`Bestätigst du, dass der Mapper weiterhin dasselbe Immich-Konto wie beim Fehlversuch verwendet? Konto-ID: ${missingAlbumCheck.ownerId}. Das fehlende Album „${missingAlbumCheck.albumName}“ wird nochmals geprüft. Es werden keine Immich-Daten geändert; der alte Versuch wird ohne Wiederholung beendet und bleibt journalisiert.`)) return;
    busy = true; error = ""; notice = "";
    try {
      await api.closeMissingCreatorAlbum(missingAlbumCheck.operationId, missingAlbumCheck.ownerId);
      await checkOperation();
      if (!operation && !operationError) onRecoveryCompleted?.();
      notice = "Einzelne fehlgeschlagene Albumanlage nach erneuter Prüfung beendet. Keine Immich-Daten geändert; Journal und Kontobestätigung bleiben erhalten.";
    } catch (reason) { error = message(reason); await checkOperation(); }
    finally { busy = false; }
  }
  function addFolder(rootId: string, segments: string[]) {
    const candidate = { rootId, segments: [...segments] };
    if (singleAlbum) {
      selected = [candidate];
      targetAlbumId = "";
      if (!name.trim()) name = (candidate.segments.at(-1) ?? roots.find((root) => root.id === candidate.rootId)?.label.split("/").filter(Boolean).at(-1) ?? "").slice(0, 80);
      edited(); step = 2;
      return;
    }
    if (selected.length >= 10 || selected.some((root) => root.rootId === candidate.rootId &&
      (root.segments.every((part, i) => candidate.segments[i] === part) ||
       candidate.segments.every((part, i) => root.segments[i] === part)))) {
      error = "Höchstens zehn Quellordner; gleiche oder überlappende Auswahl innerhalb einer Root ist nicht erlaubt.";
      return;
    }
    selected = [...selected, candidate]; edited(); error = "";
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
    const profileName = name.trim() || (singleAlbum ? selected[0]?.segments.at(-1)?.slice(0, 80) : "");
    if (!profileName || profileName.length > 80 || /[\u0000-\u001f\u007f]/.test(profileName)) {
      throw new Error("Profilname: 1 bis 80 Zeichen ohne Steuerzeichen erforderlich.");
    }
    if (!selected.length) throw new Error("Mindestens einen freigegebenen Quellordner auswählen.");
    if (!separator.length || separator.length > 16 || /[\u0000-\u001f\u007f/\\]/.test(separator)) {
      throw new Error("Trennzeichen: 1 bis 16 Zeichen ohne Pfadtrenner oder Steuerzeichen erforderlich.");
    }
    const candidate = { id: editingId || crypto.randomUUID(), name: profileName, roots: $state.snapshot(selected),
      albumLevels, albumSeparator: separator, includeAssignedAssets: includeAssigned,
      ...(singleAlbum ? { folderAlbum: { includeSubfolders, ...(targetAlbumId ? { albumId: targetAlbumId } : {}),
        ...(sourceConnectionId ? { sourceConnectionId } : {}) } } : {}) };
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
      return true;
    } catch (reason) { error = message(reason); }
    finally { busy = false; }
    return false;
  }
  async function save(event?: SubmitEvent) {
    event?.preventDefault();
    try {
      const candidate = profile();
      const next = saved.profiles.filter((item) => item.id !== candidate.id).concat(candidate);
      if (next.length > 20) throw new Error("Höchstens 20 persönliche Profile erlaubt.");
      if (next.some((item) => item.id !== candidate.id && item.name.toLocaleLowerCase("de-DE") === candidate.name.toLocaleLowerCase("de-DE"))) {
        throw new Error("Dieser Profilname ist bereits vergeben.");
      }
      parseOrganizationCreatorProfiles({ revision: "a".repeat(64), profiles: next });
      editingId = candidate.id;
      const previousStep = step;
      await persist(next);
      if (singleAlbum) step = previousStep;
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
    if (busy || !singleAlbum && (dirty || !saved.revision || !editingId) || operationLoading || operationError || operation) return;
    const revision = ++previewRevision;
    preview = null; error = ""; notice = ""; busy = true;
    try {
      if (singleAlbum && selected.length !== 1) throw new Error("Für ein Album genau einen Ordner auswählen.");
      if (singleAlbum && !targetAlbumId && shareNewAlbum && !albumUsers.length) {
        throw new Error("Mindestens ein Immich-Mitglied auswählen oder die Freigabe deaktivieren.");
      }
      let result: NativeCreatorPreview;
      if (singleAlbum) result = await api.folderAlbumPreview(profile(), shareNewAlbum && !targetAlbumId ? $state.snapshot(albumUsers) : []);
      else {
        if (!saved.revision) throw new Error("Gespeichertes Profil erforderlich");
        result = await api.nativeCreatorPreview(editingId, saved.revision);
      }
      if (revision === previewRevision) { preview = result; step = 3; }
    } catch (reason) { if (revision === previewRevision) error = message(reason); }
    finally { if (revision === previewRevision) busy = false; }
  }
  async function runCreator() {
    if (busy || !singleAlbum && (dirty || !saved.revision || !editingId) || !preview || !preview.albums.length ||
        singleAlbum && preview.addCount === 0 ||
        preview.missingWritePermissions.length || operationLoading || operationError || operation) return;
    if (!confirm(singleAlbum
      ? preview.albumId
        ? `Album „${preview.albums[0]}“ um ${preview.addCount} Fotos/Videos ergänzen? Bestehende Zuordnungen bleiben erhalten. Es wird nichts gelöscht.`
        : `${preview.albumUsers?.length ? "Geteiltes" : "Privates"} Album „${preview.albums[0]}“ mit ${preview.assetCount} Fotos/Videos erstellen? ${preview.albumUsers?.length ? `Zugriff: ${preview.albumUsers.map((member) => `${member.name} (${member.role === "viewer" ? "Ansehen" : "Bearbeiten"})`).join(", ")}. ` : ""}${includeSubfolders ? "Unterordner sind einbezogen." : "Nur der gewählte Ordner wird verwendet."} Dateien werden nicht verschoben.`
      : `Der Original-Creator legt bis zu ${preview.albums.length} Alben an oder ergänzt sie. Dateien werden nicht verschoben. Jetzt starten?`)) return;
    const accepted = preview;
    busy = true; error = ""; notice = "";
    step = 4;
    try {
      if (singleAlbum) {
        const result = await api.folderAlbumRun(accepted.previewId);
        sharedResult = !!accepted.albumUsers?.length;
        targetAlbumId = result.albumId;
        if (!sharedResult && !targets.some((album) => album.id === result.albumId)) {
          targets = [...targets, { id: result.albumId, albumName: accepted.albums[0] }];
        }
        preview = null; ++previewRevision;
        dirty = false;
        const success = accepted.albumId ? `Album ergänzt: ${accepted.addCount} neue Fotos/Videos. Bestehende Zuordnungen bleiben erhalten.`
          : `${sharedResult ? "Geteiltes" : "Privates"} Album erstellt: ${accepted.assetCount} Fotos/Videos.${sharedResult ? " Ausgewählte Mitgliedsrechte wurden geprüft." : ""}`;
        if (remember) {
          const candidate = profile();
          editingId = candidate.id;
          const remembered = await persist(saved.profiles.filter((item) => item.id !== candidate.id).concat(candidate));
          if (!remembered) error = `Album erfolgreich geändert, aber Auswahl nicht gespeichert: ${error}`;
        }
        notice = success;
        step = 5;
        return;
      }
      if (!saved.revision) throw new Error("Gespeichertes Profil erforderlich");
      const result = await api.nativeCreatorRun(editingId, saved.revision, accepted.previewId);
      preview = null; ++previewRevision;
      notice = singleAlbum ? "Privates Album erstellt und Bildzuordnungen geprüft."
        : `Creator-Lauf abgeschlossen: ${result.albumCount} Albumziele geprüft.`;
    } catch (reason) {
      error = message(reason);
      await checkOperation();
      step = 3;
    } finally { busy = false; }
  }
  onMount(() => { void load(); void checkOperation(); return () => { browseRevision++; loadRevision++; previewRevision++; operationRevision++; }; });
</script>

<svelte:window onbeforeunload={(event) => { if (dirty || busy) event.preventDefault(); }} />
<section class="creator" aria-labelledby="folder-albums-title">
  <p class="eyebrow">Adminbereich</p>
  <h1 id="folder-albums-title">Folder Album Creator</h1>
  <p>Erstelle ein Album aus einem Ordner, auf Wunsch mit ausgewählten Immich-Mitgliedern geteilt, oder ergänze neue Bilder in einem bestehenden privaten Album.
    Dateien und bestehende Albumzuordnungen bleiben erhalten.</p>
  <details class="technical">
    <summary>Erweiterter Modus</summary>
  <label>Modus
    <select bind:value={singleAlbum} disabled={busy} onchange={() => {
      if (!singleAlbum && sourceConnectionId && !edit()) singleAlbum = true;
      invalidatePreview();
    }}>
      <option value={true}>Gewählten Ordner als ein Album erstellen</option>
      <option value={false}>Erweitert: Original-Creator für Unterordner</option>
    </select>
  </label>
  </details>
  {#if singleAlbum}
    <p>Neue Alben erhalten den Ordnernamen. Standardmäßig werden nur Fotos und Videos direkt
      in diesem Ordner verwendet, auch wenn sie bereits in anderen Alben sind.
      Vor dem Ergänzen muss Immich neue Dateien durch einen Bibliotheksscan eingelesen haben.</p>
    <ol class="timeline" aria-label="Albumablauf">
      {#each steps as title, index}
        <li class:current={step === index + 1} class:done={step > index + 1}>
          <button type="button" aria-current={step === index + 1 ? "step" : undefined}
            disabled={busy || index > 2 || index === 1 && !selected.length || index === 2 && !preview}
            onclick={() => { step = index + 1; }}>{index + 1}. {title}</button>
        </li>
      {/each}
    </ol>
  {:else}
  <details class="technical">
    <summary>Hinweise zur Ausführung</summary>
    <p>Das Mapper-Docker-Image enthält die Laufzeit für Creator 2.0.3 mit immichpy 9.2.4.
      Die Vorschau führt den Original-Creator ohne Schreibmodus aus und zeigt dessen Albumnamen.
      Profil speichern ist weder Vorschau noch Freigabe. CLEANUP, DELETE_ALL und synchronisierendes Entfernen sind nicht verfügbar.</p>
    <p>Vor einem Lauf werden persönliche Immich-Rechte, kompatible Version, Quellordner und Operationssperre erneut geprüft.
      Ein Profil enthält keine API-Keys, Passwörter oder ausführbaren Befehle.</p>
  </details>
  {/if}
  <details class="technical" open={!!operation || !!operationError}>
    <summary>Operationsstatus und technische Diagnose</summary>
    <section aria-label="Organisationssperre">
    {#if operationLoading}<p role="status">Operationsregister wird geprüft ...</p>
    {:else if operationError}<p class="error" role="alert">{operationError} Die Vorschau bleibt bis zur erfolgreichen Prüfung gesperrt.</p>
    {:else if operation}
      <p role="alert">Ein {operation.kind === "creator" ? "Creator-" : "Move-"}Vorgang ist noch
        {operation.state === "recovery_required" ? "ungeklärt und benötigt Recovery" : "aktiv"}.
        Neue Vorschauen bleiben gesperrt.</p>
      {#if operation.kind === "creator" && operation.state === "recovery_required" && !creatorProgress}
        <p>Vorgang <code>{operation.id}</code>: Immich-Alben und Zuordnungen prüfen.
          Es erfolgt keine automatische Wiederholung.</p>
        {#if recovery}
          <p>Schreibjournal: {recovery.stepCount} begonnene Schreibaufrufe,
            davon {recovery.unconfirmedStepCount} ohne bestätigte Antwort.</p>
          {#if recovery.albumNames.length}<p>Geplante Albumziele: {recovery.albumNames.join(", ")}</p>{/if}
          {#if recovery.lastStep}
            <p>Letzter Schreibaufruf: <code>{recovery.lastStep.method} {recovery.lastStep.path}</code>
              – {recovery.lastStep.confirmed ? "Antwort bestätigt" : "Ergebnis ungeklärt"}.</p>
          {/if}
          {#if recovery.canCloseWithoutChanges}
            <p>Es wurde kein Schreibaufruf begonnen. Der Fehlversuch kann ohne Änderungen an Immich beendet werden.</p>
            <button type="button" disabled={busy || operationLoading} onclick={closeEmptyCreator}>Fehlversuch ohne Änderungen beenden</button>
          {:else if recovery.canCheckMissingAlbum}
            <p>Es wurde ausschließlich eine einzelne Albumanlage ohne Bildzuordnungen begonnen.
              Falls dieses Album nicht existiert und weiterhin dasselbe Immich-Konto verwendet wird,
              kann der alte Versuch nach erneuter Prüfung beendet werden.</p>
            <button type="button" disabled={busy || operationLoading} onclick={checkMissingAlbum}>Ungeklärte Albumanlage prüfen</button>
            {#if missingAlbumCheck}
              {#if missingAlbumCheck.albumExists}
                <p>Das Album „{missingAlbumCheck.albumName}“ existiert. Keine Freigabe und keine automatische Löschung.</p>
              {:else}
                <p>Album „{missingAlbumCheck.albumName}“ nicht gefunden. Immich-Konto: <code>{missingAlbumCheck.ownerId}</code>.
                  Nur fortfahren, wenn dies dasselbe Konto wie beim Fehlversuch ist.</p>
                <button type="button" disabled={busy || operationLoading} onclick={closeMissingAlbum}>Kontozuordnung bestätigen und alten Versuch beenden</button>
              {/if}
            {/if}
          {:else}
            <p>Eine Freigabe ist hier nicht möglich: Änderungen können nicht ausgeschlossen werden.
              Erst das Teilergebnis prüfen; keine automatische Wiederholung oder Rücknahme.</p>
          {/if}
        {/if}
      {/if}
      {#if creatorProgress}<OrganizationCreatorStatus progress={creatorProgress} />{/if}
    {:else}<p>Kein ungelöster Organisationsvorgang registriert. Dies ist keine Ausführungsfreigabe.</p>{/if}
    <button type="button" disabled={busy || operationLoading} onclick={checkOperation}>Operationsstatus erneut prüfen</button>
  </section>
  </details>
  {#if loading}<p role="status">Creator-Konfiguration wird geladen ...</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  {#if !singleAlbum}<h2>Profil auswählen oder erstellen</h2>{/if}
  <details class="technical">
  <summary>{singleAlbum ? "Gemerkte Auswahl verwenden (optional)" : "Gespeicherte Profile"}</summary>
  <div class="actions">
    <button type="button" disabled={busy || loading} onclick={load}>Profile erneut laden</button>
    <button type="button" disabled={!ready || busy} onclick={() => edit()}>{singleAlbum ? "Neue Auswahl" : "Neues Profil"}</button>
    {#if singleAlbum}<button type="button" disabled={!editingId || busy} onclick={remove}>Gemerkte Auswahl löschen</button>{/if}
  </div>
  {#if ready}
    <nav class="actions" aria-label="Gespeicherte Creator-Profile">
      {#each saved.profiles as item (item.id)}
        <button type="button" aria-pressed={editingId === item.id} disabled={busy} onclick={() => edit(item)}>{item.name}</button>
      {/each}
      {#if !saved.profiles.length}<p>Noch keine Profile gespeichert.</p>{/if}
    </nav>
  {/if}
  </details>
  {#if singleAlbum && ready}
    <details class="technical">
      <summary>Weitere Immich-Quellzugänge verwalten</summary>
      <p>Zusätzliche Keys öffnen mit Immich 3.4.2 Bibliotheken anderer Konten auf demselben Immich-Server.
        Sie werden verschlüsselt und nur für deine Ordner-Alben gespeichert.
        Ziel bleibt dein persönliches Immich-Konto. Dieses benötigt selbst Zugriff auf die Bilder,
        etwa über eine Partner- oder Albumfreigabe. Quell-Keys benötigen user.read, asset.read und folder.read.
        Der persönliche Key muss den Bibliothekskatalog als Immich-Administrator mit library.read lesen dürfen;
        das zusätzliche Quellkonto benötigt keine Administratorrolle.</p>
      <form onsubmit={(event) => { event.preventDefault(); void addConnection(); }}>
        <fieldset disabled={busy}>
          <legend>Quellzugang hinzufügen</legend>
          <label>Name<input required maxlength="80" bind:value={connectionLabel} placeholder="Zum Beispiel: Familienordner" /></label>
          <label>Immich-API-Key<input required type="password" maxlength="4096" autocomplete="off" bind:value={connectionKey} /></label>
          <button type="submit" disabled={busy || connections.length >= 8 || !connectionLabel.trim() || !connectionKey.trim()}>
            {connectionBusy ? "Wird geprüft ..." : "Key prüfen und speichern"}
          </button>
        </fieldset>
      </form>
      <ul aria-label="Zusätzliche Quellzugänge">
        {#each connections as connection (connection.id)}
          <li>{connection.label}
            <button type="button" disabled={busy} onclick={() => deleteConnection(connection)}>Entfernen</button>
          </li>
        {/each}
      </ul>
    </details>
  {/if}
  {#if ready}
    {#if !singleAlbum || step <= 2}
    <form onsubmit={(event) => { if (singleAlbum) { event.preventDefault(); void previewProfile(); } else void save(event); }}>
      <fieldset disabled={busy}>
        <legend>{singleAlbum ? steps[step - 1] : editingId ? "Profil bearbeiten" : "Neues Profil konfigurieren"}</legend>
        {#if !singleAlbum}<label>Profilname<input required maxlength="80" bind:value={name} oninput={edited} /></label>{/if}
        {#if !singleAlbum || step === 1}
        <h2>1. Quellordner auswählen</h2>
        <p>Wähle einen Importpfad deiner Immich-Bibliotheken und darin einen bereits indexierten Ordner. Dafür sind keine zusätzlichen Mounts im Mapper nötig. Immich liefert Ordner mit Timeline-Bildern; leere, noch nicht indexierte und reine Archivordner werden nicht angezeigt.</p>
        {#if singleAlbum}
          <label>Quellzugang
            <select value={sourceConnectionId} disabled={busy || rootsLoading} onchange={(event) => {
              if (!edit(undefined, event.currentTarget.value)) event.currentTarget.value = sourceConnectionId;
            }}>
              <option value="">Mein persönliches Immich-Konto</option>
              {#each connections as connection (connection.id)}<option value={connection.id}>{connection.label}</option>{/each}
              {#if sourceConnectionId && !connections.some((item) => item.id === sourceConnectionId)}
                <option value={sourceConnectionId} disabled>Gespeicherter Quellzugang nicht verfügbar</option>
              {/if}
            </select>
          </label>
          <p>Das Zielalbum wird weiterhin in deinem persönlichen Immich-Konto angelegt oder ergänzt.</p>
        {/if}
        <button type="button" disabled={busy || rootsLoading} onclick={() => loadRoots(sourceConnectionId)}>Bibliotheken neu laden</button>
        {#if rootsLoading}<p role="status">Bibliotheken werden geladen ...</p>{/if}
        <FolderExplorer {roots} sourceConnectionId={sourceConnectionId || undefined} disabled={busy || rootsLoading} onselect={addFolder} />
        <ul aria-label="Ausgewählte Quellordner">
          {#each selected as selection, index}
            <li>{roots.find((root) => root.id === selection.rootId)?.label ?? `Nicht mehr freigegeben: ${selection.rootId}`} / {selection.segments.join(" / ")}
              <button type="button" aria-label={`Quellordner ${index + 1} entfernen`} onclick={() => { selected = selected.filter((_, i) => i !== index); edited(); }}>Entfernen</button></li>
          {/each}
        </ul>
        {#if unavailable}<p class="error" role="alert">Mindestens eine Root ist nicht mehr freigegeben. Vor dem Speichern entfernen oder neu auswählen.</p>{/if}
        {#if singleAlbum}
          <button type="button" disabled={selected.length !== 1 || unavailable} onclick={() => { step = 2; }}>Weiter: Album und Umfang</button>
        {/if}
        {/if}
        {#if singleAlbum && step === 2}
          <h2>2. Album und Umfang</h2>
          <p>Quelle: {connections.find((item) => item.id === sourceConnectionId)?.label ?? (sourceConnectionId ? "Nicht mehr verfügbar" : "Mein persönliches Immich-Konto")}.
            Ziel: mein persönliches Immich-Konto.</p>
          <p>Ordner: {selected[0]?.segments.join(" / ") || roots.find((root) => root.id === selected[0]?.rootId)?.label}</p>
          <label>Zielalbum
            <select bind:value={targetAlbumId} onchange={() => { shareNewAlbum = false; albumUsers = []; edited(); }}>
              <option value="">Neues Album erstellen</option>
              {#each targets as album (album.id)}<option value={album.id}>{album.albumName} – ergänzen</option>{/each}
              {#if targetAlbumId && !targets.some((album) => album.id === targetAlbumId)}
                <option value={targetAlbumId} disabled>Gespeichertes Zielalbum nicht verfügbar</option>
              {/if}
            </select>
          </label>
          <p>Bestehende Alben werden gezielt ausgewählt, niemals nur anhand ihres Namens übernommen.
            Manuell zugeordnete Bilder bleiben erhalten. Es wird nichts entfernt oder umbenannt.</p>
          <label class="toggle"><input type="checkbox" bind:checked={includeSubfolders} onchange={edited} />
            Unterordner einbeziehen – alle Bilder zusammen in einem Album</label>
          {#if !targetAlbumId}
            <label class="toggle"><input type="checkbox" bind:checked={shareNewAlbum} onchange={toggleSharing} />
              Neues Album mit Immich-Mitgliedern teilen</label>
            {#if shareNewAlbum}
              <fieldset class="members">
                <legend>Mitglieder und Rechte</legend>
                <p>Das Album bleibt in deinem Konto. Es entsteht kein öffentlicher Freigabelink.
                  „Bearbeiten“ erlaubt Änderungen an Albuminhalten gemäß den Immich-Rechten.
                  Mitglieder können das Album bereits während des Befüllens sehen.</p>
                {#each shareUsers as user (user.id)}
                  <div class="member">
                    <label class="toggle"><input type="checkbox" checked={albumUsers.some((member) => member.userId === user.id)}
                      onchange={(event) => selectMember(user.id, event.currentTarget.checked)} />{user.name}</label>
                    {#if albumUsers.some((member) => member.userId === user.id)}
                      <label>Rechte für {user.name}
                        <select value={albumUsers.find((member) => member.userId === user.id)?.role}
                          onchange={(event) => memberRole(user.id, event.currentTarget.value)}>
                          <option value="viewer">Ansehen</option>
                          <option value="editor">Bearbeiten</option>
                        </select>
                      </label>
                    {/if}
                  </div>
                {/each}
                {#if !shareUsers.length}<p>Keine weiteren Mitglieder geladen. Freigabe deaktivieren und erneut aktivieren, um nochmals zu laden.</p>{/if}
              </fieldset>
              <p>Diese Freigabe gilt nur für das neue Album und wird nicht in gemerkten Auswahlen gespeichert.
                Spätere Änderungen und Freigaben geteilter Alben verwaltest du direkt in Immich.</p>
            {:else}<p>Ohne ausgewählte Freigabe bleibt das neue Album privat.</p>{/if}
          {:else}<p>Mitgliedsrechte bestehender Alben werden hier nicht geändert.</p>{/if}
          {#if selected.length > 1}<p class="error" role="alert">Bitte im Ordnerbrowser genau einen Ordner neu auswählen.</p>{/if}
          <label class="toggle"><input type="checkbox" bind:checked={remember} disabled={shareNewAlbum && !targetAlbumId} /> Auswahl für später merken</label>
          {#if remember}<label>Name der gemerkten Auswahl<input maxlength="80" bind:value={name} oninput={edited} /></label>
            <p>Nach erfolgreichem Lauf werden Ordner, Unterordneroption und die feste Albumzuordnung gespeichert.</p>{/if}
          <div class="actions">
            <button type="button" onclick={() => { step = 1; }}>Zurück</button>
            <button type="submit" disabled={selected.length !== 1 || unavailable || operationLoading || !!operationError || !!operation}>Änderungen prüfen</button>
          </div>
        {:else if !singleAlbum}
          <h2>Albumbenennung und Auswahl</h2>
        <label>Albumebenen<input required bind:value={levels} oninput={edited} aria-describedby="creator-level-help" /></label>
        <p id="creator-level-help">ALBUM_LEVELS gemäß Creator 2.0.3: -1 für den untersten Ordnernamen; eine positive Zahl ist die Anzahl der ersten Ebenen; zwei Zahlen sind Start,Ende eines zusammenhängenden Bereichs (1 bis 64). Beispiel für Jahr / Reise / Tag: 2 → Jahr Reise, 2,3 → Reise Tag. Keine frei wählbare Ebenenliste. Dateien direkt im ausgewählten Quellordner bilden kein Album.</p>
        <label>Trennzeichen<input required maxlength="16" bind:value={separator} oninput={edited} /></label>
        <label class="toggle"><input type="checkbox" bind:checked={includeAssigned} onchange={edited} /> Auch bereits Alben zugeordnete Assets berücksichtigen (FIND_ASSETS_IN_ALBUMS)</label>
        <p>Weitere Filter, Regex-Regeln, Albumdarstellung und lokale .albumprops-Dateien sind noch nicht integriert; keine ungeprüften CLI-Parameter möglich.</p>
        {/if}
        {#if !singleAlbum}<div class="actions">
          <button type="submit" disabled={!selected.length || unavailable || !name.trim() || !dirty}>{busy ? "Wird gespeichert ..." : "Profil speichern"}</button>
          <button type="button" disabled={!editingId} onclick={remove}>Gespeichertes Profil löschen</button>
        </div>{/if}
      </fieldset>
    </form>
    {/if}
    {#if !singleAlbum || step === 3 || step === 4}
    <section aria-labelledby="creator-preview-title" aria-busy={busy}>
      <h2 id="creator-preview-title">{singleAlbum ? step === 4 ? "4. Album wird verarbeitet" : "3. Änderungen prüfen" : "Vorschau prüfen"}</h2>
      {#if singleAlbum && step === 4}
        <p role="status">Die bestätigten Bildzuordnungen werden geschrieben und anschließend geprüft. Bitte diesen Tab geöffnet lassen.</p>
      {:else}
      {#if singleAlbum}
        <p>Die Vorschau verändert keine Alben. Erst nach deiner Bestätigung werden Bilder zugeordnet.
          Neue Dateien müssen zuvor von Immich eingelesen worden sein.</p>
      {:else}
      <p>Der Original-Creator zeigt die erkannten Albumnamen. Die Vorschau verändert keine Alben;
        einzelne Bildzuordnungen werden nicht angezeigt.</p>
      <details class="technical">
        <summary>Umfang und Grenzen der Vorschau</summary>
          <p>Nur gespeicherte, unveränderte Profile und bereits in Immich indexierte Assets. Die Auswahl ist auf die eigenen externen Bibliotheksordner begrenzt. Die Vorschau ist zehn Minuten gültig und kein atomarer Immich-Snapshot.</p>
          <p>Der Creator kann bestehende eigene Alben mit gleichem Namen ergänzen. Dateien werden nicht verschoben. Bei Fehlern wird der Vorgang gesperrt und muss geprüft werden; es erfolgt keine automatische Wiederholung.</p>
      </details>
      {/if}
        <button type="button" disabled={busy || !singleAlbum && (dirty || !saved.revision || !editingId) || unavailable ||
          singleAlbum && selected.length !== 1 || operationLoading || !!operationError || !!operation}
          onclick={previewProfile}>{busy ? "Creator läuft ..." : singleAlbum ? "Albumvorschau anzeigen" : "Original-Creator-Vorschau anzeigen"}</button>
      {#if dirty && !singleAlbum}<p>Änderungen zuerst speichern; eine frühere Vorschau ist nicht mehr gültig.</p>{/if}
      {#if preview}
        {#if singleAlbum}<p>Quellzugang: {connections.find((item) => item.id === sourceConnectionId)?.label ?? "Mein persönliches Immich-Konto"}.
          Das Zielalbum gehört deinem persönlichen Immich-Konto; der Quellzugang wird nicht zum Schreiben verwendet.</p>{/if}
        <div role="status">{singleAlbum ? `Albumvorschau: ${preview.assetCount} Fotos/Videos, ${preview.includeSubfolders ? "einschließlich Unterordner" : "nur im gewählten Ordner"}.` :
          `Original-Creator-Vorschau: ${preview.albums.length} Albumziele.`} Es wurden noch keine Alben geändert.</div>
        {#if preview.albumId}
          <p>{preview.existingCount} Bilder bereits im Zielalbum, <strong>{preview.addCount} neue Fotos/Videos</strong> werden ergänzt.
            Bestehende Zuordnungen bleiben erhalten.</p>
          {#if preview.addCount === 0}<p role="status">Bereits aktuell – keine neuen Bilder zum Ergänzen.</p>{/if}
        {/if}
        {#if preview.albumUsers?.length}
          <p>Freigabe an folgende Immich-Mitglieder, ohne öffentlichen Link:</p>
          <ul aria-label="Bestätigte Albummitglieder">
            {#each preview.albumUsers as member (member.userId)}
              <li>{member.name} – {member.role === "viewer" ? "Ansehen" : "Bearbeiten"}</li>
            {/each}
          </ul>
        {:else if singleAlbum && !preview.albumId}<p>Privates Album – keine weiteren Mitglieder.</p>{/if}
        {#if preview.missingWritePermissions.length}<p class="warning">Zum Start fehlen: {preview.missingWritePermissions.join(", ")}.</p>{/if}
        {#if !preview.albums.length}<p>Keine Albumzuordnungen für diese Auswahl gefunden. Das ist keine Aussage über noch nicht indexierte Dateien.</p>{/if}
        <ul class="preview-albums">
          {#each preview.albums as album (album)}
            <li>{album}</li>
          {/each}
        </ul>
        <button type="button" disabled={busy || !singleAlbum && dirty || !preview.albums.length || preview.addCount === 0 ||
          !!preview.missingWritePermissions.length || operationLoading || !!operationError || !!operation}
          onclick={runCreator}>{busy ? "Wird verarbeitet ..." : singleAlbum ? preview.albumId ? "Album ergänzen" : preview.albumUsers?.length ? "Geteiltes Album erstellen" : "Privates Album erstellen" : "Creator starten"}</button>
      {/if}
      {#if singleAlbum}
        <button type="button" disabled={busy} onclick={() => { step = 2; }}>Auswahl ändern</button>
        {#if remember}<button type="button" disabled={busy} onclick={() => save()}>Auswahl für später speichern</button>{/if}
      {/if}
      {/if}
    </section>
    {/if}
    {#if singleAlbum && step === 5}
      <section aria-label="Ergebnis">
        <h2>5. Fertig</h2>
        <p>Dateien wurden nicht verschoben. Das Album ist in Immich verfügbar.</p>
        {#if sharedResult}<p>Die gewählten Mitglieder haben die bestätigten Rechte. Weitere Änderungen am geteilten Album nimmst du direkt in Immich vor.</p>{/if}
        <div class="actions">
          {#if !sharedResult}<button type="button" onclick={() => { step = 2; }}>Erneut auf neue Bilder prüfen</button>{/if}
          <button type="button" onclick={() => edit()}>Anderen Ordner auswählen</button>
          {#if remember && error}<button type="button" onclick={() => save()}>Auswahl erneut speichern</button>{/if}
        </div>
      </section>
    {/if}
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
  .technical { margin: 1rem 0; }
  .timeline { list-style: none; padding: 0; margin: 1.5rem 0; display: flex; flex-wrap: wrap; gap: .5rem; }
  .timeline li { flex: 1 1 130px; border-top: 3px solid #ced8d3; padding-top: .5rem; }
  .timeline li.current { border-color: #3a7956; font-weight: 700; }
  .timeline li.done { border-color: #7eaa8d; }
  .timeline button { width: 100%; text-align: left; }
  summary { cursor: pointer; font-weight: 600; }
  .actions { display: flex; flex-wrap: wrap; gap: .6rem; margin: 1rem 0; }
  fieldset { display: grid; gap: .8rem; min-width: 0; border: 1px solid #ced8d3; border-radius: 12px; padding: 1rem; }
  label { display: grid; gap: .4rem; }
  input, textarea, select { box-sizing: border-box; max-width: 100%; min-width: 0; padding: .6rem; }
  textarea { width: 100%; font-family: monospace; }
  button { max-width: 100%; overflow-wrap: anywhere; padding: .5rem .8rem; cursor: pointer; }
  button:disabled { cursor: not-allowed; opacity: .6; }
  .toggle { display: flex; align-items: flex-start; }
  .error { color: #a02020; }
  li { margin: .5rem 0; }
</style>
