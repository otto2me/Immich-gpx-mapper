<script lang="ts">
  import { untrack } from "svelte";
  import { api, type Album, type OrganizationMovePreview, type OrganizationPreviewComparison, type OrganizationGlobalDecision } from "./api.js";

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
  const decisions = $derived.by((): OrganizationGlobalDecision[] => result?.conflicts.flatMap((conflict) => {
    const choice = choices[conflict.assetId];
    if (!choice) return [];
    const base = { assetId: conflict.assetId, expectedTargets: conflict.targets };
    return [choice === "skip" ? { ...base, action: "skip" as const } :
      { ...base, action: "move" as const, targetId: choice.slice("target:".length) }];
  }) ?? []);
  const pendingChoices = $derived(JSON.stringify(decisions) !== JSON.stringify(result?.resolution?.decisions ?? []));

  function reset() {
    requestId++;
    selected = [preview.albumId];
    albums = null;
    loaded = null;
    result = null;
    error = "";
    busy = false;
    choices = {};
  }
  $effect(() => { void preview.albumId; void preview.revision; untrack(reset); });
  $effect(() => () => { requestId++; });

  async function run(action: "albums" | "previews" | "compare" | "resolve") {
    const request = ++requestId;
    const ids = [...selected];
    const references = loaded?.map((item) => ({ albumId: item.albumId, expectedRevision: item.revision }));
    const checkedChoices = action === "resolve" && result ? {
      expectedComparisonId: result.comparisonId, decisions: $state.snapshot(decisions)
    } : undefined;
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
        }
      } else if (action === "previews") {
        loaded = null;
        const values: OrganizationMovePreview[] = [];
        for (const id of ids) {
          const value = await api.organizationMovePreview(id);
          if (request !== requestId) return;
          if (!value) throw new Error(`Für ${name(id)} fehlt eine eigene gespeicherte Dateivorschau. Im jeweiligen Album zuerst Ziel auswählen und Vorschau speichern.`);
          values.push(value);
        }
        if (request === requestId) loaded = values;
      } else {
        if (!references) throw new Error("Zuerst die ausgewählten Vorschauen laden");
        if (action === "resolve" && !checkedChoices) throw new Error("Zuerst Zielzuordnungen erneut prüfen");
        const comparison = await api.organizationPreviewComparison(references, checkedChoices);
        if (request === requestId) {
          result = comparison;
          if (action === "compare") choices = {};
        }
      }
    } catch (reason) {
      if (request === requestId) {
        error = reason instanceof Error ? reason.message : "Albumvorschau-Vergleich fehlgeschlagen";
        loaded = null;
        choices = {};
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
    globalen Zielkonflikte. Globale Entscheidungen unten gelten nur für diesen Vergleich; sie werden nicht dauerhaft gespeichert.
    Neuladen oder Auswahlwechsel verwirft sie. Es werden keine Moves ausgeführt.</p>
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
  {#if result}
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
      <button type="button" disabled={busy || disabled || !pendingChoices} onclick={() => run("resolve")}>Globale Entscheidungen lesend erneut prüfen</button>
      {#if pendingChoices}<p class="warning" role="status">Globale Entscheidungen geändert, noch nicht erneut geprüft.</p>{/if}
    {/if}
    {#if result.resolution && !pendingChoices}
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
    {/if}
    <p>Nur ein erneut geprüfter Vergleich der ausgewählten Zielzuordnungen, keine atomare Momentaufnahme oder Reservierung.
      Dauerhafte Gesamtplanung, Dateisystem-Aliasprüfung zwischen Alben, Gesamtkapazität und Ausführungsgates
      sind noch nicht angebunden. Auch null Zielkonflikte und null Dateiblocker sind keine Move-Freigabe.</p>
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
