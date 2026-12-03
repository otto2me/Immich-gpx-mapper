<script lang="ts">
  import { untrack } from "svelte";
  import { api, type Album, type OrganizationMovePreview, type OrganizationPreviewComparison, type OrganizationGlobalDecision, type OrganizationPlan } from "./api.js";
  import OrganizationPermissionPolicy from "./OrganizationPermissionPolicy.svelte";

  let { preview, albumName, disabled, reasonLabel }: {
    preview: OrganizationMovePreview; albumName: string; disabled: boolean; reasonLabel: (reason: string) => string;
  } = $props();
  let albums = $state<Array<Pick<Album, "id" | "albumName">> | null>(null);
  let selected = $state<string[]>([]);
  let loaded = $state<OrganizationMovePreview[] | null>(null);
  let result = $state<OrganizationPreviewComparison | null>(null);
  let busy = $state(false);
  let error = $state("");
  let requestId = 0;
  let choices = $state<Record<string, string>>({});
  let savedPlan = $state<OrganizationPlan | null>(null);
  let planLoaded = $state(false);
  let confirmedSources = $state(false);
  const decisions = $derived.by((): OrganizationGlobalDecision[] => result?.conflicts.flatMap((conflict) => {
    const choice = choices[conflict.assetId];
    if (!choice) return [];
    const base = { assetId: conflict.assetId, expectedTargets: conflict.targets };
    return [choice === "skip" ? { ...base, action: "skip" as const } :
      { ...base, action: "move" as const, targetId: choice.slice("target:".length) }];
  }) ?? []);
  const sourceConfirmations = $derived(confirmedSources ? result?.sourceExclusions?.map((source) => source.assetId) ?? [] : []);
  const pendingChoices = $derived(JSON.stringify(decisions) !== JSON.stringify(result?.resolution?.decisions ?? []) ||
    JSON.stringify(sourceConfirmations) !== JSON.stringify(result?.resolution?.confirmedSourceExclusions ?? []));

  function reset() {
    requestId++;
    selected = [preview.albumId];
    albums = null;
    loaded = null;
    result = null;
    error = "";
    busy = false;
    choices = {};
    confirmedSources = false;
    savedPlan = null;
    planLoaded = false;
  }
  $effect(() => { void preview.albumId; void preview.revision; untrack(reset); });
  $effect(() => () => { requestId++; });

  async function run(action: "albums" | "previews" | "compare" | "resolve" | "save" | "delete" | "refresh-sources") {
    const request = ++requestId;
    const ids = [...selected];
    const references = loaded?.map((item) => ({ albumId: item.albumId, expectedRevision: item.revision }));
    const checkedChoices = (action === "resolve" || action === "save" || action === "refresh-sources") && result ? {
      expectedComparisonId: result.comparisonId, decisions: action === "refresh-sources" ? [] : $state.snapshot(decisions),
      ...(result.sourceExclusions?.length ? { confirmedSourceExclusions: [...sourceConfirmations] } : {})
    } : undefined;
    const stored = savedPlan;
    busy = true;
    error = "";
    result = null;
    try {
      if (action === "albums") {
        const available = await api.organizationAvailableAlbums();
        if (request === requestId) {
          albums = available.filter((album) => album.id !== preview.albumId)
            .sort((a, b) => a.albumName.localeCompare(b.albumName, "de"));
          selected = [preview.albumId];
          loaded = null;
          savedPlan = null;
          planLoaded = false;
        }
      } else if (action === "previews") {
        loaded = null;
        savedPlan = null;
        planLoaded = false;
        const values: OrganizationMovePreview[] = [];
        for (const id of ids) {
          const value = await api.organizationMovePreview(id);
          if (request !== requestId) return;
          if (!value) throw new Error(`Für ${name(id)} fehlt eine eigene gespeicherte Dateivorschau. Im jeweiligen Album zuerst Ziel auswählen und Vorschau speichern.`);
          values.push(value);
        }
        const plan = await api.organizationPlan(ids);
        if (request === requestId) {
          loaded = values;
          savedPlan = plan;
          planLoaded = true;
        }
      } else if (action === "delete") {
        if (!stored) throw new Error("Keine gespeicherte Gesamtplanung geladen");
        await api.deleteOrganizationPlan(stored.planId, stored.revision);
        if (request === requestId) savedPlan = null;
      } else {
        if (!references) throw new Error("Zuerst die ausgewählten Vorschauen laden");
        if ((action === "resolve" || action === "save") && !checkedChoices) throw new Error("Zuerst Zielzuordnungen erneut prüfen");
        if (action === "save") {
          if (!planLoaded || !checkedChoices) throw new Error("Gespeicherten Gesamtplan-Stand zuerst laden");
          const plan = await api.saveOrganizationPlan(references, checkedChoices, stored?.revision ?? null);
          if (request === requestId) {
            savedPlan = plan;
            result = { ...plan.comparison, resolution: plan.resolution };
          }
          return;
        }
        const comparison = action === "refresh-sources" && checkedChoices ?
          await api.refreshOrganizationSourceExclusions(references, checkedChoices) :
          await api.organizationPreviewComparison(references, checkedChoices);
        if (request === requestId) {
          result = comparison;
          if (action === "compare") { choices = {}; confirmedSources = false; }
          if (action === "refresh-sources") { loaded = comparison.previews; choices = {}; confirmedSources = true; }
        }
      }
    } catch (reason) {
      if (request === requestId) {
        error = reason instanceof Error ? reason.message : "Albumvorschau-Vergleich fehlgeschlagen";
        loaded = null;
        choices = {};
        confirmedSources = false;
        savedPlan = null;
        planLoaded = false;
      }
    } finally { if (request === requestId) busy = false; }
  }

  function toggle(id: string, checked: boolean) {
    requestId++;
    selected = checked ? [...selected, id] : selected.filter((item) => item !== id);
    loaded = null;
    result = null;
    error = "";
    choices = {};
    confirmedSources = false;
    savedPlan = null;
    planLoaded = false;
  }
  function reuseSavedDecisions() {
    if (!savedPlan || !result || savedPlan.comparison.comparisonId !== result.comparisonId) return;
    choices = Object.fromEntries(savedPlan.resolution.decisions.map((decision) =>
      [decision.assetId, decision.action === "skip" ? "skip" : "target:" + decision.targetId]));
    confirmedSources = !!savedPlan.comparison.sourceExclusions?.length &&
      savedPlan.comparison.sourceExclusions.every((source) => savedPlan.resolution.confirmedSourceExclusions?.includes(source.assetId));
    result = { ...result, resolution: undefined };
  }
  function choose(assetId: string, value: string) {
    if (!result) return;
    const group = new Set([assetId]);
    const assets = result.previews.flatMap((item) => item.assets);
    let changed = true;
    while (changed) {
      changed = false;
      for (const asset of assets) {
        if (asset.livePhotoVideoId && (group.has(asset.assetId) || group.has(asset.livePhotoVideoId))) {
          for (const id of [asset.assetId, asset.livePhotoVideoId]) {
            if (!group.has(id)) { group.add(id); changed = true; }
          }
        }
      }
    }
    const next = { ...choices };
    for (const conflict of result.conflicts.filter((item) => group.has(item.assetId))) {
      next[conflict.assetId] = value === "skip" || !value || conflict.targets.some((target) => "target:" + target.targetId === value) ? value : "";
    }
    choices = next;
  }
  function name(id: string) {
    return id === preview.albumId ? albumName : albums?.find((album) => album.id === id)?.albumName ?? id;
  }
</script>

<section class="comparison" aria-labelledby="preview-comparison-title">
  <h4 id="preview-comparison-title">Zielzuordnungen mehrerer Albumvorschauen vergleichen</h4>
  <p>Wähle bis zu neun weitere Alben mit eigenen gespeicherten Dateivorschauen. Gleiche Assets am gleichen Immich-Ziel werden
    dedupliziert; verschiedene Ziele desselben Assets werden als ungelöster Konflikt angezeigt.</p>
  <p>Dieser Vergleich berücksichtigt alle Assets, auch einzeln übersprungene. Einzelalbum-Entscheidungen lösen keine
    globalen Zielkonflikte. Ungeprüfte globale Entscheidungen bleiben flüchtig.
    Einen erneut geprüften Gesamtentwurf kannst du unten ausdrücklich im Mapper speichern.
    Es werden keine Moves ausgeführt.</p>
  <button type="button" disabled={busy || disabled} onclick={() => run("albums")}>Alben für Vorschauvergleich laden</button>
  {#if albums}
    <fieldset disabled={busy || disabled}>
      <legend>Albumvorschauen ({selected.length} von 10)</legend>
      <p>Aktuelles Album: <strong>{albumName}</strong> (immer ausgewählt)</p>
      {#if !albums.length}<p>Keine weiteren sichtbaren Alben verfügbar.</p>{/if}
      <ul class="album-list">
        {#each albums as album (album.id)}
          <li><label><input type="checkbox" checked={selected.includes(album.id)}
            disabled={!selected.includes(album.id) && selected.length >= 10}
            onchange={(event) => toggle(album.id, event.currentTarget.checked)} /> {album.albumName}</label></li>
        {/each}
      </ul>
    </fieldset>
    <button type="button" disabled={busy || disabled || selected.length < 2} onclick={() => run("previews")}>Ausgewählte Vorschauen laden</button>
  {/if}
  {#if loaded}
    <OrganizationPermissionPolicy legacy={loaded.some((item) => !item.permissionPolicy)} policy={loaded[0]?.permissionPolicy} />
    <ul>
      {#each loaded as item (item.albumId)}
        <li>{name(item.albumId)}: {item.selection.rootId}{#each item.selection.segments as segment} / {segment}{/each}
          · gespeicherte Version <code>{item.revision}</code></li>
      {/each}
    </ul>
    <p>Geladene Stände sind noch nicht erneut geprüft. Der Vergleich liest alle Originale und Sidecars zweimal unter
      einem gemeinsamen Leselimit und einer 120-Sekunden-Frist; höchstens 1.000 Dateizuordnungen einschließlich Mehrfachzählungen.</p>
    <button type="button" disabled={busy || disabled} onclick={() => run("compare")}>Zielzuordnungen lesend erneut prüfen</button>
  {/if}
  {#if busy}<p role="status">Albumvorschau-Vergleich wird vorbereitet oder lesend geprüft ...</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if planLoaded}
    {#if savedPlan}
      <article aria-label="Gespeicherter Gesamtentwurf">
        <h5>Gespeicherter Gesamtentwurf</h5>
        <p>Gespeichert: {new Date(savedPlan.savedAt).toLocaleString("de-DE")} · Version <code>{savedPlan.revision}</code></p>
        <p>Alte Momentaufnahme, nicht erneut geprüft: {savedPlan.resolution.moves.length} aktive Assets ·
          {savedPlan.resolution.skipped.length} global übersprungen · {savedPlan.resolution.conflicts.length} ungelöste Zielkonflikte ·
          {savedPlan.resolution.fileCount} Dateien · {BigInt(savedPlan.resolution.requiredBytes).toLocaleString("de-DE")} Byte.
          Auch dieser gespeicherte Entwurf ist kein ausführbarer Move-Plan.</p>
        {#if !savedPlan.comparison.filesystemChecked}
          <p class="warning">Alter Entwurf ohne vollständige Dateisystemidentitäten. Einzelvorschauen neu berechnen; keine Aliasprüfung nachgewiesen.</p>
        {/if}
        {#if !savedPlan.resolution.capacity}
          <p class="warning">Alter Entwurf ohne Gesamtkapazitätsprüfung pro beobachtetem Dateisystem. Einzelvorschauen neu berechnen.</p>
        {:else}
          <p>Gespeicherte Kapazitäts-Momentaufnahme: {savedPlan.resolution.capacity.sufficient ? "Kopierbedarf gedeckt" : "Kopierbedarf nicht gedeckt"}.
            Keine aktuelle Speicherplatzprüfung oder Reservierung.</p>
        {/if}
        <button type="button" disabled={busy || disabled || !result || result.comparisonId !== savedPlan.comparison.comparisonId}
          onclick={reuseSavedDecisions}>Gespeicherte Entscheidungen ausdrücklich übernehmen</button>
        {#if result && result.comparisonId !== savedPlan.comparison.comparisonId}
          <p class="warning">Andere Vorschauversionen: gespeicherte Entscheidungen können nicht übernommen werden.</p>
        {/if}
        <button type="button" disabled={busy || disabled} onclick={() => run("delete")}>Gespeicherten Gesamtentwurf verwerfen</button>
      </article>
    {:else}<p>Für diese Albumauswahl ist noch kein Gesamtentwurf gespeichert.</p>{/if}
  {/if}
  {#if result}
    {#if result.sourceExclusions?.length}
      <article>
        <h5>Quell-Ausschlüsse global klären</h5>
        <p>Diese Quellen oder ihre Live-Photo-Partner sind in mindestens einer Vorschau ausgeschlossen.
          Sie werden bis zur Klärung nicht eingeplant; dies ist keine automatische globale Skip-Entscheidung.
          Auch eine andere Albumvorschau darf sie nicht stillschweigend wieder einplanen.</p>
        <ul>{#each result.sourceExclusions as source (source.assetId)}
          <li><code>{source.assetId}</code> · betroffen: {source.albumIds.map(name).join(" / ")}
            · lokal ausgeschlossen: {source.excludedAlbumIds.map(name).join(" / ") || "Live-Photo-Partner"}
            {#if source.excludedAlbumIds.length !== source.albumIds.length}
              <strong> – widersprüchliche Quell-Auswahl</strong>
            {/if}
          </li>
        {/each}</ul>
        <label><input type="checkbox" checked={confirmedSources} disabled={busy || disabled}
          onchange={(event) => { confirmedSources = event.currentTarget.checked; }} />
          Alle aufgeführten Quellen samt Live-Photo-Partnern ausdrücklich für alle ausgewählten Alben ausschließen</label>
        <p>Alternativ betroffene Einzelvorschauen ohne Quell-Ausschlüsse neu berechnen. Ein Einschluss kann hier keine fehlende
          Datei-Evidenz ersetzen. Ausschlüsse bleiben ungeprüft, ohne Dateiplan oder Kapazitätsnachweis.
          Nach einer Auswahländerung erneut lesend prüfen.</p>
        {#if result.sourceExclusionsRequireRefresh}
          <p class="warning" role="status">Widersprüchliche gespeicherte Momentaufnahmen, noch nicht erneut dateigeprüft.
            Bestätigung allein genügt nicht: Alle ausgewählten Einzelvorschauen werden neu berechnet und nur gemeinsam
            gespeichert. Veränderte oder geheilte Quellgründe brechen dies ohne Speicherung ab.</p>
          <button type="button" disabled={busy || disabled || !confirmedSources} onclick={() => run("refresh-sources")}>
            Quell-Ausschlüsse global übernehmen und alle ausgewählten Vorschauen neu berechnen und speichern
          </button>
        {/if}
      </article>
    {/if}
    {#if result.sourceExclusionsRequireRefresh}
      <p class="warning">Die folgenden Zuordnungen stammen aus gespeicherten Ständen, nicht aus einer aktuellen Dateiprüfung.</p>
    {:else if result.filesystemChecked}
      <p>Die dateigeprüften Originale, Sidecars und Zielverzeichnisse wurden anhand der beobachteten Dateisystemidentitäten zwischen Alben verglichen.
        Ungeprüfte Quell-Ausschlüsse sind von dieser Aussage ausgenommen.
        Unterschiedliche Pfade mit gleicher Identität werden nicht automatisch zusammengeführt.
        Getrennte NFS-Exporte oder Gerätekennungen können Aliase verbergen; dies ist kein vollständiger Alias-Ausschluss und keine Move-Freigabe.</p>
    {:else}
      <p class="warning">Dateisystemidentitäten fehlen in mindestens einer Vorschau. Alle Einzelvorschauen neu berechnen; Aliasprüfung nicht nachgewiesen.</p>
    {/if}
    <p role="status">{result.assetCount} eindeutige Assets · {result.assignmentCount} unterschiedliche Asset-Zielzuordnungen
      · {result.conflicts.length} ursprüngliche Zielkonflikte.</p>
    {#each result.conflicts as conflict (conflict.assetId)}
      <article>
        <h5>Asset <code>{conflict.assetId}</code>: unterschiedliche Ziele</h5>
        <ul>{#each conflict.targets as target}<li><code>{target.targetId}</code> · {target.albumIds.map(name).join(" / ")}</li>{/each}</ul>
        <label>
          Globale Entscheidung für Asset {conflict.assetId}
          <select value={choices[conflict.assetId] ?? ""} disabled={busy || disabled}
            onchange={(event) => choose(conflict.assetId, event.currentTarget.value)}>
            <option value="">Ungelöst lassen</option>
            {#each conflict.targets as target}<option value={"target:" + target.targetId}>Ziel: {target.targetId} · {target.albumIds.map(name).join(" / ")}</option>{/each}
            <option value="skip">Asset samt Sidecars global überspringen</option>
          </select>
        </label>
      </article>
    {/each}
    {#if result.conflicts.length}
      <p>Keine automatische Zielwahl. Live-Photo-Paare benötigen dasselbe Ziel oder gemeinsames Überspringen.
        Die Auswahl wird bei Konfliktpartnern soweit möglich gemeinsam gesetzt und serverseitig erneut geprüft.</p>
      <button type="button" disabled={busy || disabled || !!result.sourceExclusionsRequireRefresh || (!pendingChoices && !!result.resolution)} onclick={() => run("resolve")}>Globale Entscheidungen lesend erneut prüfen</button>
      {#if pendingChoices}<p class="warning" role="status">Globale Entscheidungen geändert, noch nicht erneut geprüft.</p>{/if}
    {/if}
    {#if !result.conflicts.length && (!result.resolution || pendingChoices)}
      <button type="button" disabled={busy || disabled || !!result.sourceExclusionsRequireRefresh} onclick={() => run("resolve")}>Globale Entscheidungen lesend erneut prüfen</button>
    {/if}
    {#if result.resolution && !pendingChoices}
      {#if result.resolution.pendingSourceExclusions?.length}
        <p class="warning" role="status">{result.resolution.pendingSourceExclusions.length} Quell-Ausschlüsse global noch unbestätigt.
          Der Gesamtentwurf bleibt unvollständig; die ausgeschlossenen Quellen sind nicht konfliktfrei geprüft.</p>
      {/if}
      {#if result.resolution.confirmedSourceExclusions?.length}
        <p class="warning">{result.resolution.confirmedSourceExclusions.length} Quellen ausdrücklich global ausgeschlossen,
          weiterhin nicht dateigeprüft.</p>
      {/if}
      <p role="status">Erneut geprüfte Zuordnung: {result.resolution.moves.length} aktive Assets ·
        {result.resolution.skipped.length} global übersprungen · {result.resolution.conflicts.length} ungelöste Zielkonflikte ·
        {result.resolution.fileCount} Dateien · {BigInt(result.resolution.requiredBytes).toLocaleString("de-DE")} Byte Kopierbedarf.</p>
      {#if !result.resolution.moves.length}<p class="warning">Keine aktiven Assets; kein Move-Plan.</p>{/if}
      {#each result.resolution.moves as move (move.assetId)}
        <p>Asset <code>{move.assetId}</code> → <code>{move.targetId}</code> · {move.albumIds.map(name).join(" / ")}</p>
      {/each}
      {#each result.resolution.blockers as blocker (blocker.stepId)}
        <p class="warning">Dateiblocker <code>{blocker.targetPath}</code>: {blocker.reasons.map(reasonLabel).join("; ")}</p>
      {/each}
      <p>Die Dateinamenskollisionen wurden für die aufgelösten aktiven Zuordnungen neu berechnet.
        Noch ungelöste Assets sind nicht im Dateiplan enthalten; deren Konflikte blockieren eine vollständige Planung.</p>
      {#if result.resolution.capacity}
        <h5>Kapazität der aktiven, aufgelösten Zuordnungen</h5>
        {#each result.resolution.capacity.filesystems as filesystem, index (filesystem.filesystemId)}
          <p class:warning={!filesystem.sufficient}>Kapazitätsgruppe {index + 1}:
            {BigInt(filesystem.requiredBytes).toLocaleString("de-DE")} Byte Kopierbedarf /
            {BigInt(filesystem.availableBytes).toLocaleString("de-DE")} Byte verfügbar –
            {filesystem.sufficient ? "gedeckt" : "nicht ausreichend"}.</p>
        {/each}
        {#if !result.resolution.capacity.filesystems.length}<p>Keine aktiven Zieldateien; keine Kapazitätsfreigabe.</p>{/if}
        <p>Gleiche beobachtete Gerätekennung oder gleiche konfigurierte Poolkennung: Bedarf gemeinsam summiert,
          auch über verkettete Zuordnungen; kleinste verfügbare Kapazität der Zielbeobachtungen verwendet.
          Poolzuordnungen sind Betreiberangaben, kein physischer Nachweis.
          Nicht zugeordnete verschiedene Kennungen können denselben NFS-Speicherpool verbergen. Quotas, Schreibrechte, Dateisystem-Overhead
          und Reserven sind nicht nachgewiesen; keine Speicherplatzreservierung.</p>
        {#if result.previews.some(preview => !preview.filesystem?.capacityPoolId)}
          <p class="warning">Nicht alle Ziele haben eine konfigurierte Poolzuordnung.
            Gemeinsam genutzte Kapazität über verschiedene Gerätekennungen ist insoweit nicht nachgewiesen.</p>
        {/if}
        <p>Keine zusätzliche Bildersicherung durch den Mapper: Die unabhängige Bildersicherung bleibt Betreiberaufgabe.
          Der Kopierbedarf ist möglicher temporärer Platz für das Verschieben, kein Backupbedarf.
          Auch auf derselben HDD können getrennte Mounts Kopieren statt direktem Umbenennen erfordern.</p>
      {:else}
        <p class="warning">Gesamtkapazität nicht nachgewiesen: Gerätekennungen fehlen. Alle Einzelvorschauen neu berechnen;
          einzelne ausreichende Zielprüfungen reichen für den Gesamtbedarf nicht aus.</p>
      {/if}
      <button type="button" disabled={busy || disabled || !planLoaded} onclick={() => run("save")}>Gesamtentwurf erneut prüfen und im Mapper speichern</button>
      <p>Speichern prüft alle Quellen und Ziele erneut und ersetzt nur die erwartete Version für genau diese Albumauswahl.
        Pro Konto bleiben höchstens 100 verschlüsselte Gesamtentwürfe; je Auswahl nur der neueste Stand, keine Versionshistorie.
        Ungelöste Konflikte, Dateiblocker und leere Auswahl dürfen als Entwurf gespeichert werden, bleiben aber gesperrt.</p>
    {/if}
    <p>Ein Vergleich ist keine atomare Dateisystem-Momentaufnahme oder Reservierung.
      Der Gesamtentwurf ist dauerhaft versioniert, aber vollständiger Alias-Ausschluss und physischer Nachweis der Speicherpool-Zuordnung über getrennte NFS-Exporte,
      Kapazität für DB-Sicherung und Journal, Wartungs-/Recovery-Gates und ausführbares Journal fehlen weiterhin.
      Vor späteren Moves sind eine geprüfte Immich-DB-Sicherung und journalgestütztes Rückverschieben erforderlich;
      ein DB-Restore allein setzt Dateien nicht zurück.
      Auch null Zielkonflikte und null Dateiblocker sind keine Move-Freigabe.</p>
  {/if}
</section>

<style>
  .comparison { margin-top: 1.5rem; border-top: 1px solid #d5dfd1; overflow-wrap: anywhere; }
  .album-list { max-height: 16rem; overflow-y: auto; padding-left: 0; list-style: none; }
  li { margin: .4rem 0; }
  .error { color: #a02727; }
  code { font-size: .85rem; }
  label { display: flex; flex-direction: column; gap: .4rem; }
  select { max-width: 100%; min-width: 0; }
  .warning { color: #82500c; }
</style>
