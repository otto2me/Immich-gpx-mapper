<script lang="ts">
  import { untrack } from "svelte";
  import { api, type Album, type OrganizationMovePreview, type OrganizationPreviewComparison } from "./api.js";

  let { preview, albumName, disabled }: { preview: OrganizationMovePreview; albumName: string; disabled: boolean } = $props();
  let albums = $state<Array<Pick<Album, "id" | "albumName">> | null>(null);
  let selected = $state<string[]>([]);
  let loaded = $state<OrganizationMovePreview[] | null>(null);
  let result = $state<OrganizationPreviewComparison | null>(null);
  let busy = $state(false);
  let error = $state("");
  let requestId = 0;

  function reset() {
    requestId++;
    selected = [preview.albumId];
    albums = null;
    loaded = null;
    result = null;
    error = "";
    busy = false;
  }
  $effect(() => { void preview.albumId; void preview.revision; untrack(reset); });
  $effect(() => () => { requestId++; });

  async function run(action: "albums" | "previews" | "compare") {
    const request = ++requestId;
    const ids = [...selected];
    const references = loaded?.map((item) => ({ albumId: item.albumId, expectedRevision: item.revision }));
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
        const comparison = await api.organizationPreviewComparison(references);
        if (request === requestId) result = comparison;
      }
    } catch (reason) {
      if (request === requestId) {
        error = reason instanceof Error ? reason.message : "Albumvorschau-Vergleich fehlgeschlagen";
        loaded = null;
      }
    } finally { if (request === requestId) busy = false; }
  }

  function toggle(id: string, checked: boolean) {
    requestId++;
    selected = checked ? [...selected, id] : selected.filter((item) => item !== id);
    loaded = null;
    result = null;
    error = "";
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
    globalen Zielkonflikte. Er speichert keine Gesamtplanung und führt keine Moves aus.</p>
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
      · {result.conflicts.length} ungelöste Zielkonflikte.</p>
    {#each result.conflicts as conflict (conflict.assetId)}
      <article>
        <h5>Asset <code>{conflict.assetId}</code>: unterschiedliche Ziele</h5>
        <ul>{#each conflict.targets as target}<li><code>{target.targetId}</code> · {target.albumIds.map(name).join(" / ")}</li>{/each}</ul>
      </article>
    {/each}
    <p>Nur ein erneut geprüfter Vergleich der ausgewählten Zielzuordnungen, keine atomare Momentaufnahme oder Reservierung.
      Globale Zielentscheidungen, Live-Photo-Gruppen, Dateinamenskollisionen zwischen Alben, Gesamtkapazität und Ausführungsgates
      sind noch nicht angebunden. Auch null Zielkonflikte sind keine Move-Freigabe.</p>
  {/if}
</section>

<style>
  .comparison { margin-top: 1.5rem; border-top: 1px solid #d5dfd1; overflow-wrap: anywhere; }
  .album-list { max-height: 16rem; overflow-y: auto; padding-left: 0; list-style: none; }
  li { margin: .4rem 0; }
  .error { color: #a02727; }
  code { font-size: .85rem; }
</style>
