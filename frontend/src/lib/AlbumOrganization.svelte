<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { api, type AlbumOrganizationStatus, type FolderListing, type FolderRoot, type OrganizationAlbumAssetDetails, type OrganizationAlbumFileEvidence, type OrganizationBackupAttemptStatus, type PostgresToolStatus, type UnresolvedOrganizationOperation } from "./api.js";
  import OrganizationBackupStatus from "./OrganizationBackupStatus.svelte";
  import OrganizationCopyStatus from "./OrganizationCopyStatus.svelte";
  import OrganizationPermissionPolicy from "./OrganizationPermissionPolicy.svelte";
  import OrganizationCreatorStatus from "./OrganizationCreatorStatus.svelte";
  import type { OrganizationCreatorProgress } from "./api.js";
  import type { OrganizationCopyProgress } from "./api.js";
  import OrganizationAlbumOverlaps from "./OrganizationAlbumOverlaps.svelte";
  import OrganizationMovePreview from "./OrganizationMovePreview.svelte";
  import type { OrganizationAlbumTargetPreflight } from "./api.js";

  let { albumId, albumName }: { albumId: string; albumName: string } = $props();
  let loading = $state(true);
  let error = $state("");
  let status = $state<AlbumOrganizationStatus | null>(null);
  let operationLoading = $state(true);
  let operationError = $state("");
  let operation = $state<UnresolvedOrganizationOperation | null>(null);
  let backupAttempt = $state<OrganizationBackupAttemptStatus | null>(null);
  let copyProgress = $state<OrganizationCopyProgress | null>(null);
  let creatorProgress = $state<OrganizationCreatorProgress | null>(null);
  let toolsLoading = $state(true);
  let toolsError = $state("");
  let tools = $state<{ dump: PostgresToolStatus; restore: PostgresToolStatus } | null>(null);
  let roots = $state<FolderRoot[] | null>(null);
  let folderLoading = $state(false);
  let folderError = $state("");
  let listing = $state<FolderListing | null>(null);
  let selected = $state<{ rootId: string; segments: string[] } | null>(null);
  let capacityLoading = $state(false);
  let capacityError = $state("");
  let capacityBytes = $state<string | null>(null);
  let inventoryLoading = $state(false);
  let inventoryError = $state("");
  let inventoryCount = $state<number | null>(null);
  let detailLoading = $state(false);
  let detailError = $state("");
  let details = $state<OrganizationAlbumAssetDetails | null>(null);
  let evidenceLoading = $state(false);
  let evidenceError = $state("");
  let evidence = $state<OrganizationAlbumFileEvidence | null>(null);
  let evidenceSkips = $state<string[]>([]);
  let evidenceRequest = 0;
  const evidencePending = $derived(!!evidence && JSON.stringify([...evidenceSkips].sort()) !==
    JSON.stringify(evidence.eligibility.filter((asset) => asset.state === "skipped").map((asset) => asset.assetId).sort()));
  let targetLoading = $state(false);
  let targetError = $state("");
  let targetPreflight = $state<OrganizationAlbumTargetPreflight | null>(null);
  let targetRequest = 0;

  function resetTargetPreflight() {
    targetRequest++;
    targetPreflight = null;
    targetError = "";
    targetLoading = false;
  }

  async function checkTargetPreflight() {
    if (!selected) return;
    const request = ++targetRequest;
    const selection = { rootId: selected.rootId, segments: [...selected.segments] };
    const checkedAlbumId = albumId;
    targetLoading = true;
    targetError = "";
    targetPreflight = null;
    try {
      const result = await api.organizationAlbumTargetPreflight(checkedAlbumId, selection.rootId, selection.segments);
      if (request === targetRequest && checkedAlbumId === albumId) targetPreflight = result;
    } catch (reason) {
      if (request === targetRequest && checkedAlbumId === albumId) {
        targetError = reason instanceof Error ? reason.message : "Zielordnerprüfung fehlgeschlagen";
      }
    } finally { if (request === targetRequest) targetLoading = false; }
  }

  $effect(() => { void albumId; untrack(resetTargetPreflight); });

  async function checkAlbumInventory() {
    inventoryLoading = true;
    inventoryError = "";
    inventoryCount = null;
    try {
      inventoryCount = (await api.organizationAlbumInventory(albumId)).assetCount;
    } catch (reason) {
      inventoryError = reason instanceof Error ? reason.message : "Albumbestand konnte nicht geprüft werden";
    } finally { inventoryLoading = false; }
  }

  async function checkAssetDetails() {
    detailLoading = true;
    detailError = "";
    details = null;
    try { details = await api.organizationAlbumAssetDetails(albumId); }
    catch (reason) { detailError = reason instanceof Error ? reason.message : "Assetdetails konnten nicht geprüft werden"; }
    finally { detailLoading = false; }
  }

  function resetEvidence() {
    evidenceRequest++;
    evidence = null;
    evidenceSkips = [];
    evidenceError = "";
    evidenceLoading = false;
  }
  $effect(() => { void albumId; untrack(resetEvidence); });
  $effect(() => () => { evidenceRequest++; });

  function toggleEvidenceSkip(group: string[], checked: boolean) {
    const next = new Set(evidenceSkips);
    for (const id of group) { if (checked) next.add(id); else next.delete(id); }
    evidenceSkips = [...next].sort();
  }

  async function checkFileEvidence(applySelection = false) {
    const request = ++evidenceRequest;
    const checkedAlbumId = albumId;
    const selection = applySelection && evidence ? { evidence: $state.snapshot(evidence), skippedAssetIds: [...evidenceSkips] } : undefined;
    evidenceLoading = true;
    evidenceError = "";
    evidence = null;
    evidenceSkips = [];
    try {
      const result = await api.organizationAlbumFileEvidence(checkedAlbumId, selection);
      if (request === evidenceRequest && checkedAlbumId === albumId) {
        evidence = result;
        evidenceSkips = result.eligibility.filter((asset) => asset.state === "skipped").map((asset) => asset.assetId);
      }
    } catch (reason) {
      if (request === evidenceRequest && checkedAlbumId === albumId) {
        evidenceError = reason instanceof Error ? reason.message : "Datei- und Datenbankprüfung fehlgeschlagen";
      }
    } finally { if (request === evidenceRequest) evidenceLoading = false; }
  }

  function eligibilityReason(reason: string) {
    const labels: Record<string, string> = {
      external_library_unavailable: "Externe Bibliothek fehlt oder ist gelöscht",
      external_library_owner_mismatch: "Eigentümer von Datei und externer Bibliothek stimmen nicht überein",
      external_source_outside_library: "Quelldatei liegt nicht in einem gültigen Importpfad der externen Bibliothek",
      offline_asset: "Datei offline",
      trashed_asset: "Im Papierkorb",
      deleted_asset: "Gelöscht",
      inconsistent_asset_state: "Inkonsistenter Status",
      unknown_asset_status: "Unbekannter Status",
      unsupported_asset_type: "Nicht unterstützter Assettyp",
      live_photo_counterpart_not_selected: "Live-Photo-Gegenstück nicht ausgewählt",
      invalid_live_photo_counterpart: "Ungültige Live-Photo-Verknüpfung",
      live_photo_counterpart_not_movable: "Live-Photo-Paar nicht gemeinsam verschiebbar",
      target_library_missing: "Keine aktive Bibliothek für den Zielpfad",
      target_library_ambiguous: "Zielpfad gehört zu mehreren Bibliotheken",
      target_library_owner_mismatch: "Zielbibliothek gehört einem anderen Eigentümer",
      target_library_change: "Verschieben zwischen Bibliotheken wird in dieser Version nicht unterstützt",
      target_internal_asset: "Übergang eines verwalteten Uploads in eine externe Bibliothek ist noch nicht freigegeben",
      target_excluded: "Zieldatei wird durch ein Ausschlussmuster ignoriert",
      target_unchanged: "Original liegt bereits am gewählten Ziel",
      target_occupied: "Zieldateiname bereits belegt",
      target_name_collision: "Mehrere geplante Dateien mit demselben Zielnamen"
    };
    return labels[reason] ?? reason;
  }

  async function loadImmichStatus() {
    loading = true;
    error = "";
    status = null;
    try {
      status = await api.albumOrganizationStatus();
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "Status konnte nicht geladen werden";
    } finally {
      loading = false;
    }
  }

  async function loadOperation() {
    operationLoading = true;
    operationError = "";
    operation = null;
    backupAttempt = null;
    copyProgress = null;
    creatorProgress = null;
    try {
      const result = await api.albumOrganizationOperation();
      operation = result.operation;
      backupAttempt = result.backupAttempt;
      copyProgress = result.copyProgress ?? null;
      creatorProgress = result.creatorProgress ?? null;
    } catch (reason) {
      operationError = reason instanceof Error ? reason.message : "Operationsstatus konnte nicht geladen werden";
    } finally {
      operationLoading = false;
    }
  }

  async function loadTools() {
    toolsLoading = true;
    toolsError = "";
    tools = null;
    try {
      tools = await api.postgresTools();
    } catch (reason) {
      toolsError = reason instanceof Error ? reason.message : "PostgreSQL-Werkzeuge konnten nicht geprüft werden";
    } finally {
      toolsLoading = false;
    }
  }

  async function load() {
    await Promise.all([loadImmichStatus(), loadOperation(), loadTools()]);
  }

  async function loadRoots() {
    resetTargetPreflight();
    folderLoading = true;
    folderError = "";
    roots = null;
    listing = null;
    selected = null;
    capacityError = "";
    capacityBytes = null;
    try { roots = await api.organizationFolderRoots(); }
    catch (reason) { folderError = reason instanceof Error ? reason.message : "Ordnerfreigaben konnten nicht geladen werden"; }
    finally { folderLoading = false; }
  }

  async function browse(rootId: string, segments: string[]) {
    resetTargetPreflight();
    folderLoading = true;
    folderError = "";
    listing = null;
    selected = null;
    capacityError = "";
    capacityBytes = null;
    try { listing = await api.organizationFolders(rootId, segments); }
    catch (reason) {
      folderError = reason instanceof Error ? reason.message : "Ordner konnte nicht gelesen werden";
    } finally { folderLoading = false; }
  }

  function chooseFolder() {
    resetTargetPreflight();
    if (listing) {
      selected = { rootId: listing.rootId, segments: [...listing.segments] };
      capacityError = "";
      capacityBytes = null;
    }
  }

  async function checkCapacity() {
    if (!selected) return;
    capacityLoading = true;
    capacityError = "";
    capacityBytes = null;
    try {
      const result = await api.organizationFolderCapacity(selected.rootId, selected.segments);
      capacityBytes = result.availableBytes;
    } catch (reason) {
      capacityError = reason instanceof Error ? reason.message : "Kapazität konnte nicht geprüft werden";
    } finally { capacityLoading = false; }
  }

  onMount(() => { void load(); void loadRoots(); });
</script>

<section class="organization" aria-labelledby="organization-title">
  <h2 id="organization-title">Alben organisieren</h2>
  <p>Wähle einen Zielordner und prüfe anschließend die Dateivorschau. Das tatsächliche Verschieben ist noch nicht verfügbar; es werden keine Dateien oder Immich-Daten verändert.</p>
  <p>Auch Ziele in einer anderen externen Immich-Bibliothek können geprüft werden. Der Bibliothekswechsel selbst ist noch nicht ausführbar.</p>
  <div class="operation-warning"><OrganizationPermissionPolicy /></div>
  <div class="operation-warning">
    <strong>Vorgesehene manuelle Wartung</strong>
    <p>Vor einem späteren Verschieben oder Wiederherstellen müssen Immich-Schreibzugriffe und -Jobs, Scans sowie andere Programme und Geräte mit Schreibzugriff angehalten werden. Auch geplante Backups, Synchronisationen und automatische Neustarts berücksichtigen. Bis zur abgeschlossenen Wiederherstellung keine betroffenen Dateien bearbeiten.</p>
    <p>Der Mapper kann diese externen Zugriffe nicht sperren oder ihre Abwesenheit sicher nachweisen. Gleichzeitige Änderungen können Datenbank und Dateien in einen widersprüchlichen Zustand bringen. Eine ausdrückliche Bestätigung wird vor einer späteren Ausführung erforderlich sein; aktuell ist keine Ausführung verfügbar.</p>
  </div>
  {#if operationLoading}
    <p role="status">Operationsregister wird geladen ...</p>
  {:else if operationError}
    <p class="error" role="alert">Operationsregister konnte nicht geprüft werden: {operationError}</p>
  {:else if operation}
    <div class="operation-warning" role="alert">
      <strong>Ungelöster Vorgang im Operationsregister</strong>
      <p>{operation.kind === "move" ? "Album-Move" : "Ordner zu Alben"} · ID: {operation.id}</p>
      <p>{operation.state === "recovery_required" ? "Wiederherstellung erforderlich." : "Als laufend registriert; ob der Vorgang noch aktiv ist, wurde nicht geprüft."}</p>
      <p>Eintrag erstellt: {operation.createdAt} · Zuletzt geändert: {operation.updatedAt}</p>
      {#if backupAttempt}<OrganizationBackupStatus attempt={backupAttempt} />{/if}
      {#if copyProgress}<OrganizationCopyStatus progress={copyProgress} />{/if}
      {#if creatorProgress}<OrganizationCreatorStatus progress={creatorProgress} />{/if}
      <p>Keine automatische Wiederaufnahme oder Rücksetzung verfügbar. Den Eintrag und die zugehörigen Daten nicht manuell löschen. Der Status ist auch in den Einstellungen unter „Sicherung importieren“ sichtbar.</p>
    </div>
  {:else}
    <p>Im Operationsregister ist kein ungelöster Vorgang eingetragen. Das ist keine Freigabe für Änderungen.</p>
  {/if}
  {#if loading}<p role="status">Immich-Status wird geladen ...</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if status}
    {#if status.immichApiKeyConfigured}
      <p>Immich-Version: <strong>{status.immichVersion}</strong></p>
      {#if status.keyVerification === "unsupported"}
        <p>Für diese Immich-Version ist die Schlüsselprüfung noch nicht freigegeben. Alle Aktionen bleiben gesperrt.</p>
      {:else if status.missingReadPermissions.length}
        <p>Immich-API-Key geprüft. Für die spätere Vorprüfung fehlen Leserechte: {status.missingReadPermissions.join(", ")}.</p>
      {:else}
        <p>Immich-API-Key und grundlegende Leserechte sind geprüft. Weitere Rechte und das Datenbankschema sind noch nicht geprüft.</p>
      {/if}
    {:else}
      <p>Bitte zuerst den persönlichen Immich-API-Key in den Kontoeinstellungen hinterlegen.</p>
    {/if}
  {/if}
  {#if toolsLoading}
    <p role="status">PostgreSQL-Werkzeuge werden geprüft ...</p>
  {:else if toolsError}
    <p class="error" role="alert">PostgreSQL-Werkzeuge: {toolsError}</p>
  {:else if tools}
    <p>PostgreSQL-Werkzeuge im Mapper:
      pg_dump {tools.dump.available ? tools.dump.version : "nicht verfügbar"} ·
      pg_restore {tools.restore.available ? tools.restore.version : "nicht verfügbar"}.
      Die Datenbankverbindung, Version und Rechte wurden nicht geprüft; dies ist keine Freigabe.
    </p>
  {/if}
  <button type="button" disabled={loading || operationLoading || toolsLoading} onclick={load}>Status erneut prüfen</button>
  <details class="diagnostics">
  <summary>Zusätzliche Album- und Datei- / Datenbankprüfungen</summary>
  <section class="folders" aria-labelledby="inventory-title">
    <h3 id="inventory-title">Albumbestand prüfen</h3>
    <p>Der Mapper liest die Asset-Zuordnungen dieses Albums mit deinem persönlichen Immich-API-Key. Es werden keine Dateien oder Datenbankeinträge verändert. Die Prüfung wird nach 120 Sekunden abgebrochen.</p>
    <button type="button" disabled={inventoryLoading} onclick={checkAlbumInventory}>Albumbestand lesen</button>
    {#if inventoryLoading}<p role="status">Albumbestand wird gelesen ...</p>{/if}
    {#if inventoryError}<p class="error" role="alert">Albumbestand konnte nicht geprüft werden: {inventoryError}</p>{/if}
    {#if inventoryCount !== null}
      <p role="status">Bei dieser Prüfung erfasste Assets: {inventoryCount.toLocaleString("de-DE")}.</p>
      <p>Die Prüfung ist keine atomare Momentaufnahme und kann gleichzeitige Änderungen übersehen. Immich-Filter oder fehlende Rechte können den erfassten Bestand einschränken. Dateipfade, Sidecars, Library-Zuordnung und Schreibrechte sind nicht geprüft; dies ist weder eine Move-Vorschau noch eine Freigabe.</p>
    {/if}
    <p>Optional können Assetdetails dieses Albums erneut gelesen werden (höchstens 1.000 Assets). Die Details werden zur Erkennung von Änderungen zweimal abgefragt; nach 120 Sekunden wird die Prüfung abgebrochen.</p>
    <button type="button" disabled={detailLoading} onclick={checkAssetDetails}>Assetdetails prüfen</button>
    {#if detailLoading}<p role="status">Assetdetails werden geprüft ...</p>{/if}
    {#if detailError}<p class="error" role="alert">Assetdetails konnten nicht geprüft werden: {detailError}</p>{/if}
    {#if details}
      <p role="status">Geprüfte Assets: {details.assetCount.toLocaleString("de-DE")} ·
        Im Papierkorb: {details.trashedCount.toLocaleString("de-DE")} ·
        Offline: {details.offlineCount.toLocaleString("de-DE")} ·
        Mit Live-Photo-Video-Verweis: {details.livePhotoCount.toLocaleString("de-DE")} ·
        Ohne Library-ID: {details.withoutLibraryCount.toLocaleString("de-DE")}.</p>
      <p>Die Angaben sind nicht atomar und können durch Immich-Filter oder Rechte eingeschränkt sein; eine fehlende Library-ID allein ist kein Fehler. Verknüpfte Videos, Sidecars, Dateizugriff und Library-Zuordnung sind nicht geprüft. Die Anzeige ist keine Move-Vorschau oder Freigabe.</p>
    {/if}
    <p>Zusätzliche technische Vorprüfung: Immich-Metadaten, begrenzter PostgreSQL-Schema-/Asset-Snapshot, konfigurierte Quelldateien und referenzierte Sidecars werden lesend abgeglichen. Die Prüfung hält das globale, von Administratoren einstellbare Datenlimit ein und bricht nach 120 Sekunden ab.</p>
    <p>Externe NAS-Bibliotheken werden lesend unterstützt, wenn Bibliothek und Datei denselben Eigentümer haben, die Bibliothek nicht gelöscht ist und der Quellpfad innerhalb ihrer gültigen Importpfade sowie einer freigegebenen Quellpfadzuordnung liegt. Zielpfade, Ausschlussmuster und spätere Scans sind damit noch nicht für einen Move geprüft.</p>
    <button type="button" disabled={evidenceLoading || operationLoading || !!operation || !!operationError || status?.keyVerification !== "verified" || status.missingReadPermissions.length > 0} onclick={() => checkFileEvidence()}>Datei- und Datenbankevidenz prüfen</button>
    {#if evidenceLoading}<p role="status">Dateien und Datenbank werden lesend geprüft ...</p>{/if}
    {#if evidenceError}<p class="error" role="alert">Datei- und Datenbankprüfung fehlgeschlagen: {evidenceError}</p>{/if}
    {#if evidence}
      <p role="status">Immich {evidence.immichVersion} · geprüfte Schema-Tabelle: {evidence.schemaChecked} ·
        Assets: {evidence.counts.assets.toLocaleString("de-DE")} ·
        geeignet: {evidence.counts.eligible.toLocaleString("de-DE")} ·
        blockiert: {evidence.counts.blocked.toLocaleString("de-DE")} ·
        übersprungen: {evidence.counts.skipped.toLocaleString("de-DE")}.</p>
      <p>Geprüfte Originale: {evidence.counts.originals.toLocaleString("de-DE")} ({(evidence.counts.originalBytes / 1_000_000_000).toLocaleString("de-DE", { maximumFractionDigits: 3 })} GB) ·
        Sidecars: {evidence.counts.sidecars.toLocaleString("de-DE")} ({(evidence.counts.sidecarBytes / 1_000_000_000).toLocaleString("de-DE", { maximumFractionDigits: 3 })} GB) ·
        Limit: {(evidence.maxBytes / 1_000_000_000).toLocaleString("de-DE")} GB.</p>
      {#if evidence.skipGroups.length}
        <fieldset disabled={evidenceLoading || operationLoading || !!operation || !!operationError}>
          <legend>Blockierte Quellen nur für diese Evidenzprüfung überspringen</legend>
          <p>Explizite Auswahl, keine automatische Ausnahme. Verknüpfte blockierte Live-Photo-Assets werden gemeinsam ausgewählt.
            Übersprungene Originale und Sidecars werden nicht gelesen und sind nicht als geprüft nachgewiesen.</p>
          <ul class="eligibility-list">
          {#each evidence.skipGroups as group (group[0])}
            <li><label><input type="checkbox" checked={group.every((id) => evidenceSkips.includes(id))}
              onchange={(event) => toggleEvidenceSkip(group, event.currentTarget.checked)} />
              {group.length > 1 ? "Quellgruppe gemeinsam überspringen" : "Quelle überspringen"}
              {#each group as id}
                <span class="source-skip-details"><code>{id}</code>: {evidence.eligibility.find((asset) => asset.assetId === id)?.reasons.map(eligibilityReason).join(", ")}</span>
              {/each}
            </label></li>
          {/each}
          </ul>
          <button type="button" onclick={() => checkFileEvidence(true)}>Quell-Auswahl lesend erneut prüfen</button>
          <button type="button" onclick={() => checkFileEvidence()}>Quell-Auswahl verwerfen und ohne Überspringen prüfen</button>
        </fieldset>
      {/if}
      {#if evidencePending}<p role="status">Quell-Auswahl geändert, noch nicht erneut geprüft. Die Zahlen oben gehören zum vorherigen Prüfstand.</p>{/if}
      <p>{evidence.partial ? "Teilprüfung: übersprungene Quellen sind nicht geprüft." : evidence.ready ? "Keine blockierenden Assets in dieser Prüfung gefunden." : "Mindestens ein Asset ist blockiert."}
        {#if evidence.counts.eligible === 0} Keine geeigneten aktiven Quellen; keine Move-Freigabe.{/if}
        Diese Auswahl bleibt zunächst flüchtig. Nur die gesonderte Schaltfläche in der Dateivorschau übernimmt
        eine vollständig geprüfte Ausschlussauswahl ausdrücklich in eine gespeicherte Teilvorschau.
        Die separate Zielvorprüfung bleibt bei Teil-Evidenz gesperrt. Kein vollständiger Zielkonflikt- oder Move-Nachweis.
        Es werden keine Dateien oder Datenbankeinträge verändert.</p>
    {/if}
  </section>
  <OrganizationAlbumOverlaps {albumId} {albumName} />
  </details>
  <section class="folders" aria-labelledby="folder-title">
    <h3 id="folder-title">1. Zielordner auswählen</h3>
    <p>Wähle einen bereits freigegebenen Ordner. Dafür ist kein zusätzlicher NAS-Mount nötig; der Ordner muss im Mapper-Container zugänglich sein. Die Auswahl bleibt vorläufig, bis die Dateivorschau gespeichert wird.</p>
    {#if folderError}<p class="error" role="alert">{folderError}</p>{/if}
    {#if folderLoading}<p role="status">Ordner werden geladen ...</p>{/if}
    {#if roots && roots.length === 0}<p>Es sind keine Ordner freigegeben.</p>{/if}
    {#if roots && roots.length > 0}
      <p>Freigegebene Bereiche:</p>
      <ul class="folder-list">
        {#each roots as root (root.id)}
          <li><button type="button" disabled={folderLoading || capacityLoading} onclick={() => browse(root.id, [])}>{root.label}</button></li>
        {/each}
      </ul>
    {/if}
    {#if listing}
      <p class="folder-path">Aktueller Ordner: <strong>{roots?.find((root) => root.id === listing?.rootId)?.label ?? listing.rootId}{#each listing.segments as segment} / {segment}{/each}</strong></p>
      <button type="button" disabled={folderLoading || capacityLoading || listing.segments.length === 0} onclick={() => listing && browse(listing.rootId, listing.segments.slice(0, -1))}>Übergeordneter Ordner</button>
      {#if listing.entries.length === 0}
        <p>Keine Unterordner verfügbar.</p>
      {:else}
        {#if listing.segments.length >= 64}<p>Die maximale Navigationstiefe ist erreicht.</p>{/if}
        <ul class="folder-list">
          {#each listing.entries as entry (entry.name)}
            <li>
              <button type="button" disabled={folderLoading || capacityLoading || !entry.available || listing.segments.length >= 64} onclick={() => listing && browse(listing.rootId, [...listing.segments, entry.name])}>{entry.name}</button>
              {#if entry.reason === "unreadable"}<span> Nicht lesbar</span>{/if}
              {#if entry.reason === "mount"}<span> Mount-Grenze</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}
      <button type="button" disabled={folderLoading || capacityLoading} onclick={chooseFolder}>Diesen Zielordner auswählen</button>
    {/if}
    {#if selected}
      <p role="status">Ordner vorläufig ausgewählt. Vor einer späteren Verwendung sind erneute Prüfungen erforderlich.</p>
      <p>Read-only Zielvorprüfung für dieses Album: Originale und referenzierte Sidecars behalten ihre Dateinamen und werden direkt im ausgewählten Ordner geprüft. Maximal 1.000 Zieldateien; keine Ordneranlage. Ziele in einer anderen Bibliothek desselben Eigentümers sind prüfbar, aber noch nicht ausführbar. Verwaltete Uploads bleiben ausgeschlossen.</p>
      <button type="button" disabled={targetLoading || folderLoading || capacityLoading || operationLoading || !!operation || !!operationError} onclick={checkTargetPreflight}>Zielordner für dieses Album prüfen</button>
      {#if targetLoading}<p role="status">Quellen, Zielnamen und Bibliotheksregeln werden lesend geprüft (maximal 120 Sekunden) ...</p>{/if}
      {#if targetError}<p class="error" role="alert">{targetError}</p>{/if}
      {#if targetPreflight}
        <p role="status">Zieldateien: {targetPreflight.fileCount} · Namenskonflikte im Plan: {targetPreflight.plannedCollisionCount} · Belegte Ziele: {targetPreflight.occupiedTargetCount} · Dateien mit Bibliothekskonflikten: {targetPreflight.libraryBlockers.length}.</p>
        {#if targetPreflight.libraryBlockers.some((file) => file.reasons.includes("target_library_change"))}
          <p class="error" role="alert">Für {new Set(targetPreflight.libraryBlockers.filter((file) => file.reasons.includes("target_library_change")).map((file) => file.assetId)).size.toLocaleString("de-DE")} Assets wäre ein Wechsel der Immich-Bibliothek nötig. Dieser Wechsel ist noch nicht umgesetzt; es werden keine Dateien verschoben.</p>
        {/if}
        {#if targetPreflight.libraryBlockers.length > 0}
          <ul class="eligibility-list">{#each targetPreflight.libraryBlockers as file (file.stepId)}
            <li>{file.stepId}: {file.reasons.map(eligibilityReason).join(", ")}</li>
          {/each}</ul>
        {/if}
        <p>{targetPreflight.checksPassed ? "Keine Konflikte in dieser begrenzten Zielprüfung gefunden." : "Die Zielprüfung enthält blockierende Konflikte."}
          Momentaufnahme ohne Reservierung. Speicherbedarf, Schreibrechte, Wartung, Backup und Wiederherstellung sind damit nicht freigegeben.
          Dies ist keine vollständige Move-Vorschau; es werden keine Dateien oder Immich-Datenbankeinträge verändert.</p>
      {/if}
      <button type="button" disabled={folderLoading || capacityLoading} onclick={checkCapacity}>Verfügbaren Speicherplatz ansehen</button>
      {#if capacityLoading}<p role="status">Speicherplatz wird geprüft ...</p>{/if}
      {#if capacityError}<p class="error" role="alert">{capacityError}</p>{/if}
      {#if capacityBytes !== null}
        <p role="status">Laut Dateisystem verfügbar: {BigInt(capacityBytes).toLocaleString("de-DE")} Byte.
          Momentaufnahme ohne Reservierung; Quotas, Schreibrechte und tatsächlicher Speicherbedarf sind nicht geprüft.
          Diese Angabe ist keine Freigabe zum Verschieben.</p>
      {/if}
    {/if}
    <p><button type="button" disabled={folderLoading || capacityLoading} onclick={loadRoots}>Freigaben erneut laden</button></p>
  </section>
  <OrganizationMovePreview {albumId} {albumName} selection={selected} reasonLabel={eligibilityReason}
    sourceEvidence={!evidencePending && !evidenceLoading && evidence?.albumId === albumId ? evidence : null}
    disabled={folderLoading || capacityLoading || operationLoading || !!operation || !!operationError} />
  <ul>
    <li><strong>Alben verschieben:</strong> Noch nicht verfügbar.</li>
    <li><strong>Ordner zu Alben:</strong> Eigener Adminbereich vom Hauptbildschirm mit persönlichen Profilen und rein lesender CREATE-Vorschau. Ausführung bleibt gesperrt.</li>
    <li><strong>Immich-Backup und Wiederherstellung:</strong> Noch nicht verfügbar. Die vorhandene Mapper-Sicherung enthält keine Immich-Datenbank oder Originalfotos.</li>
  </ul>
</section>

<style>
  .organization { margin: 1.5rem 0; padding: 1.2rem; border: 1px solid #d5dfd1; border-radius: 12px; background: #fff; }
  h2 { margin-top: 0; }
  p, li { line-height: 1.5; }
  ul { padding-left: 1.4rem; }
  li + li { margin-top: .5rem; }
  .error { color: #a02727; }
  .operation-warning { padding: .8rem 1rem; border: 1px solid #b66b22; border-radius: .5rem; background: #fff7e8; overflow-wrap: anywhere; }
  .operation-warning p { margin: .5rem 0 0; }
  .diagnostics { margin-top: 1.5rem; }
  .diagnostics summary { cursor: pointer; font-weight: 600; }
  .folders { margin-top: 1.5rem; border-top: 1px solid #d5dfd1; }
  .folder-path, .folder-list, .folders p { overflow-wrap: anywhere; }
  .folder-list li { margin: .4rem 0; }
  .eligibility-list { max-height: 16rem; overflow: auto; overflow-wrap: anywhere; }
  .source-skip-details { display: block; }
</style>
