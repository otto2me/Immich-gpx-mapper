<script lang="ts">
  import { untrack } from "svelte";
  import { api, type OrganizationMovePreview, type OrganizationAlbumFileEvidence } from "./api.js";
  import OrganizationPreviewComparison from "./OrganizationPreviewComparison.svelte";
  import OrganizationPermissionPolicy from "./OrganizationPermissionPolicy.svelte";

  let { albumId, albumName, selection, disabled, reasonLabel, sourceEvidence = null }: {
    albumId: string; albumName: string; selection: { rootId: string; segments: string[] } | null; disabled: boolean;
    reasonLabel: (reason: string) => string;
    sourceEvidence?: OrganizationAlbumFileEvidence | null;
  } = $props();
  let preview = $state<OrganizationMovePreview | null>(null);
  let knownRevision = $state<string | null>(null);
  let skippedAssetIds = $state<string[]>([]);
  let loading = $state(false);
  let error = $state("");
  let freshlyChecked = $state(false);
  let requestId = 0;
  const matchingSelection = $derived(preview !== null && selection !== null &&
    preview.selection.rootId === selection.rootId &&
    JSON.stringify(preview.selection.segments) === JSON.stringify(selection.segments));
  const pendingChoices = $derived(preview !== null &&
    JSON.stringify([...skippedAssetIds].sort()) !== JSON.stringify(preview.skippedAssetIds));

  function display(result: OrganizationMovePreview | null, fresh: boolean) {
    preview = result;
    knownRevision = result?.revision ?? null;
    skippedAssetIds = [...(result?.skippedAssetIds ?? [])];
    freshlyChecked = fresh;
  }

  async function load() {
    const request = ++requestId;
    const id = albumId;
    display(null, false);
    loading = true;
    error = "";
    try {
      const result = await api.organizationMovePreview(id);
      if (request === requestId) display(result, false);
    } catch (reason) {
      if (request === requestId) error = reason instanceof Error ? reason.message : "Gespeicherte Vorschau konnte nicht geladen werden";
    } finally { if (request === requestId) loading = false; }
  }

  $effect(() => {
    void albumId;
    void selection?.rootId;
    JSON.stringify(selection?.segments);
    untrack(() => { void load(); });
  });
  $effect(() => () => { requestId++; });

  async function calculate(action: "create" | "createPartial" | "update" | "delete") {
    if ((action === "create" || action === "createPartial") && !selection ||
        action !== "create" && action !== "createPartial" && !knownRevision) return;
    const request = ++requestId;
    const id = albumId;
    const revision = knownRevision;
    const selected = selection ? { rootId: selection.rootId, segments: [...selection.segments] } : null;
    const skipped = [...skippedAssetIds].sort();
    const sources = action === "createPartial" && sourceEvidence ? $state.snapshot(sourceEvidence) : undefined;
    preview = null;
    freshlyChecked = false;
    loading = true;
    error = "";
    try {
      let result: OrganizationMovePreview | null;
      if (action === "create" && selected) result = await api.createOrganizationMovePreview(id, selected, revision);
      else if (action === "createPartial" && selected && sources) result = await api.createOrganizationMovePreview(id, selected, revision, sources);
      else if (action === "update" && revision) result = await api.updateOrganizationMovePreview(id, revision, skipped);
      else if (action === "delete" && revision) result = await api.deleteOrganizationMovePreview(id, revision);
      else throw new Error("Vorschau-Auswahl fehlt");
      if (action !== "delete" && result === null) throw new Error("Berechnete Vorschau fehlt in der Antwort");
      if (action === "delete" && result !== null) throw new Error("Vorschau wurde nicht verworfen");
      if (request === requestId) display(result, action !== "delete");
    } catch (reason) {
      if (request === requestId) error = reason instanceof Error ? reason.message : "Vorschau konnte nicht verarbeitet werden";
    } finally { if (request === requestId) loading = false; }
  }

  function chooseSkip(assetId: string, skip: boolean) {
    if (!preview) return;
    const group = new Set([assetId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const asset of preview.assets) {
        if (asset.livePhotoVideoId && (group.has(asset.assetId) || group.has(asset.livePhotoVideoId))) {
          for (const id of [asset.assetId, asset.livePhotoVideoId]) {
            if (!group.has(id)) { group.add(id); changed = true; }
          }
        }
      }
    }
    const next = new Set(skippedAssetIds);
    for (const id of group) { if (skip) next.add(id); else next.delete(id); }
    skippedAssetIds = [...next].sort();
  }

</script>

<section aria-labelledby="move-preview-title" class="preview">
  <h3 id="move-preview-title">2. Dateivorschau und Konfliktauflösung</h3>
  <p>Vorschau für dieses Album innerhalb oder zwischen externen Bibliotheken desselben Eigentümers, mit unveränderten Dateinamen im vorhandenen Zielordner.
    Originale und referenzierte Sidecars werden vollständig gelesen. Maximal 1.000 Zieldateien, globales Leselimit und 120 Sekunden.</p>
  <p>Aktive Quellen müssen die vollständige Datei-/Datenbankevidenzprüfung bestehen. Für blockierte Quellen kann eine oben ausdrücklich
    geprüfte Quell-Ausschlussauswahl separat übernommen werden. Diese Quellen bleiben ungeprüft und ohne Dateiplan.
    Die Überspringen-Auswahl unten gilt dagegen nur für bereits geprüfte Assets.</p>
  <p>Es werden keine Medien oder Immich-Daten verändert. Die Vorschau und Entscheidungen werden verschlüsselt im Mapper gespeichert
    (ein aktueller Stand je Konto und Album), nicht in Immich. Neu berechnen setzt Überspringen-Entscheidungen zurück.</p>
  <button type="button" disabled={disabled || loading || !selection || !!error} onclick={() => calculate("create")}>Vorschau berechnen und im Mapper speichern</button>
  {#if sourceEvidence?.ready && sourceEvidence.partial && sourceEvidence.counts.eligible > 0}
    <button type="button" disabled={disabled || loading || !selection || !!error}
      onclick={() => calculate("createPartial")}>Geprüfte Quell-Ausschlüsse ausdrücklich übernehmen und Teilvorschau speichern</button>
    <p>Nur diese Schaltfläche übernimmt die geprüften Ausschlüsse. Normales Neuberechnen prüft wieder ohne Ausschlüsse.
      Im Mehralbum-Entwurf ist eine zusätzliche globale Bestätigung nötig.</p>
  {/if}
  <button type="button" disabled={loading} onclick={load}>Gespeicherte Vorschau erneut laden</button>
  {#if !selection}<p>Für eine neue Vorschau zuerst einen Zielordner vorläufig auswählen.</p>{/if}
  {#if loading}<p role="status">Vorschau wird geladen oder lesend neu geprüft ...</p>{/if}
  {#if error}<p class="error" role="alert">{error} Erneut laden zeigt nur den gespeicherten alten Stand; für aktuelle Evidenz neu berechnen.</p>{/if}
  {#if preview}
    <OrganizationPermissionPolicy legacy={!preview.permissionPolicy} policy={preview.permissionPolicy} />
    {#if preview.sourceExclusions}
      <p class="warning">Teilvorschau: {preview.sourceExclusions.assets.length} Quellen ausdrücklich ausgeschlossen und nicht dateigeprüft.
        Keine Aussage zu Größe, Hash, Sidecars oder Dateisystemaliasen dieser Quellen; nicht im Kopierbedarf enthalten.</p>
      <ul>{#each preview.sourceExclusions.assets as source (source.assetId)}
        <li><code>{source.assetId}</code>: {source.reasons.map(reasonLabel).join("; ")}</li>
      {/each}</ul>
      <p>Die Auswahl ist gespeichert, nicht automatisch global bestätigt. Für Wiedereinschluss oben ohne Überspringen prüfen
        und die Vorschau normal neu berechnen. Geänderte Gründe verweigern alte Ausschlüsse.</p>
    {/if}
    <p>Gespeicherte Zielauswahl: <strong>{preview.selection.rootId}{#each preview.selection.segments as segment} / {segment}{/each}</strong></p>
    <p>Speicherpool-Zuordnung: {preview.filesystem?.capacityPoolId ? "serverseitig konfiguriert; Betreiberangabe" : "nicht konfiguriert; getrennte NFS-Kennungen können denselben Pool verbergen"}.
      Änderungen erfordern neue Einzelvorschauen für alle betroffenen Alben.</p>
    {#if !matchingSelection}<p class="warning">Die gespeicherte Vorschau gehört nicht zur aktuellen Ordnerauswahl. Entscheidungen sind gesperrt.</p>{/if}
    <p>Prüfzeit: {new Date(preview.observedAt).toLocaleString("de-DE")} · Version: <code>{preview.revision}</code></p>
    {#if !freshlyChecked}<p class="warning">Nur gespeicherter Stand, nicht erneut gegen Immich oder Dateien geprüft.</p>{/if}
    <p role="status">Geplante Dateien: {preview.activeFileCount} · Übersprungene Assets: {preview.skippedAssetIds.length} ·
      Konservativer Kopierbedarf: {BigInt(preview.requiredBytes).toLocaleString("de-DE")} Byte ·
      Laut Dateisystem verfügbar: {BigInt(preview.availableBytes).toLocaleString("de-DE")} Byte.</p>
    <p>Der Bedarf enthält alle geplanten Originale und Sidecars ohne Anrechnung möglicher Umbenennungen im selben Dateisystem.
      Quotas, Backup-Platz und tatsächliche Schreibrechte sind nicht geprüft; keine Reservierung.</p>
    {#if pendingChoices}
      <p class="warning" role="status">Überspringen-Auswahl geändert, aber noch nicht geprüft oder gespeichert.</p>
    {:else}
      <p role="status">{preview.checksPassed ? "Keine blockierenden Bedingungen in diesem Vorschau-Stand." :
        preview.activeFileCount === 0 ? "Alle Assets übersprungen; kein Move-Plan." : "Der Vorschau-Stand ist blockiert."}
        {#if !preview.capacitySufficient} Der verfügbare Speicher reicht für den konservativen Kopierbedarf nicht aus.{/if}</p>
    {/if}
    <div class="assets">
      {#each preview.assets as asset (asset.assetId)}
        <article class:skipped={asset.skipped}>
          <h4>Asset <code>{asset.assetId}</code></h4>
          <p>Quellbibliothek: <code>{asset.libraryId}</code>.
            {#if asset.targetLibraryId === null}Keine eindeutige Zielbibliothek gefunden.
            {:else if asset.targetLibraryId}Zielbibliothek: <code>{asset.targetLibraryId}</code>.
              {#if asset.targetLibraryId !== asset.libraryId}Ein Bibliothekswechsel ist erforderlich; die Ausführung ist noch nicht verfügbar.{/if}
            {:else}Zielbibliothek in dieser älteren Vorschau nicht gespeichert.{/if}
          </p>
          {#if asset.targetLibraryId && asset.targetLibraryId !== asset.libraryId}
            <p>Vorgesehene DB-Änderung: <code>asset.libraryId</code> von <code>{asset.libraryId}</code> auf <code>{asset.targetLibraryId}</code>. Dies ist nur eine Vorschau.</p>
          {/if}
          <label>
            <input type="checkbox" checked={skippedAssetIds.includes(asset.assetId)} disabled={disabled || loading || !matchingSelection}
              onchange={(event) => chooseSkip(asset.assetId, event.currentTarget.checked)} />
            Asset einschließlich aller Sidecars überspringen
            {#if asset.livePhotoVideoId || preview.assets.some((pair) => pair.livePhotoVideoId === asset.assetId)} (Live-Photo-Paar gemeinsam){/if}
          </label>
          {#each asset.files as file (file.stepId)}
            <div class="file">
              <strong>{file.kind === "original" ? "Original" : file.isEdited ? "Bearbeiteter Sidecar" : "Sidecar"}</strong>
              <p>Immich-Quellpfad: <code>{file.sourcePath}</code><br />Immich-Zielpfad: <code>{file.targetPath}</code></p>
              <p>{file.size.toLocaleString("de-DE")} Byte · SHA-256: <code>{file.sha256}</code></p>
              <p>Vorgesehene DB-Pfadänderung: {file.kind === "original" ? "asset.originalPath" : "asset_file.path"}.
                Weitere DB-/Commit-Schritte sind noch nicht freigegeben.</p>
              {#if file.blockers.length}<p class="warning">{asset.skipped ? "Konflikte des übersprungenen Assets:" : "Blocker:"} {file.blockers.map(reasonLabel).join("; ")}</p>{/if}
            </div>
          {/each}
        </article>
      {/each}
    </div>
    <p>Namenskonflikte können nur durch ausdrückliches Überspringen ganzer Assets aufgelöst werden; keine automatische Umbenennung oder Überschreibung.
      Anwenden liest Quellen und Ziele erneut und verweigert Entscheidungen bei geänderter Evidenz oder Vorschau-Version.</p>
    <button type="button" disabled={disabled || loading || !matchingSelection || !pendingChoices} onclick={() => calculate("update")}>Überspringen-Auswahl erneut prüfen und speichern</button>
    <button type="button" disabled={loading} onclick={() => calculate("delete")}>Gespeicherte Vorschau verwerfen</button>
    <OrganizationPreviewComparison {preview} {albumName} {reasonLabel} disabled={disabled || loading || pendingChoices} />
  {/if}
  <p>Keine Ausführungsfreigabe: ausführbare Gesamtplanung, Wartung, tatsächliche Schreibtests, Immich-Backup,
    Journal-Ausführung und Wiederherstellung fehlen weiterhin. Es gibt hier keinen Move-Start.</p>
</section>

<style>
  .preview { margin-top: 1.5rem; border-top: 1px solid #d5dfd1; overflow-wrap: anywhere; }
  p { line-height: 1.5; }
  button { margin: .3rem .4rem .3rem 0; }
  .error { color: #a02727; }
  .warning { color: #82500c; }
  .assets { max-height: 40rem; overflow: auto; margin: 1rem 0; }
  article { border: 1px solid #d5dfd1; border-radius: .5rem; padding: 1rem; margin: .8rem 0; }
  article.skipped { background: #f4f5f3; }
  h4 { margin: 0 0 .5rem; }
  .file { margin-top: 1rem; border-top: 1px solid #e5e9e2; padding-top: .5rem; }
  label { display: flex; align-items: center; gap: .5rem; }
  code { font-size: .85rem; }
</style>
