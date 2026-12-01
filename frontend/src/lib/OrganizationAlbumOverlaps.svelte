<script lang="ts">
  import { api, type Album, type OrganizationAlbumOverlaps } from "./api.js";

  let { albumId, albumName }: { albumId: string; albumName: string } = $props();
  let albums = $state<Album[] | null>(null);
  let selected = $state<string[]>([]);
  let loading = $state(false);
  let checking = $state(false);
  let error = $state("");
  let result = $state<OrganizationAlbumOverlaps | null>(null);

  async function loadAlbums() {
    loading = true;
    error = "";
    result = null;
    albums = null;
    selected = [albumId];
    try {
      const available = await api.organizationAvailableAlbums();
      albums = available.filter((album) => album.id !== albumId)
        .sort((a, b) => a.albumName.localeCompare(b.albumName, "de") || a.id.localeCompare(b.id));
    } catch (reason) {
      error = reason instanceof Error ? reason.message : "Alben konnten nicht geladen werden";
    } finally { loading = false; }
  }

  function toggleAlbum(id: string, checked: boolean) {
    selected = checked ? [...selected, id] : selected.filter((item) => item !== id);
    result = null;
    error = "";
  }

  async function checkOverlaps() {
    checking = true;
    error = "";
    result = null;
    try { result = await api.organizationAlbumOverlaps([...selected]); }
    catch (reason) { error = reason instanceof Error ? reason.message : "Albumüberschneidungen konnten nicht geprüft werden"; }
    finally { checking = false; }
  }

  function name(id: string) {
    return id === albumId ? albumName : albums?.find((album) => album.id === id)?.albumName ?? id;
  }
</script>

<section class="overlaps" aria-labelledby="overlaps-title">
  <h3 id="overlaps-title">Gemeinsame Assets zwischen Alben prüfen</h3>
  <p>Wähle zusätzlich zu diesem Album bis zu neun weitere über deinen persönlichen Immich-API-Key sichtbare Alben. Der Key muss alle ausgewählten Alben und deren Assets lesen dürfen. Zusammen sind höchstens 100.000 Asset-Zuordnungen prüfbar; ein Asset in mehreren Alben zählt mehrfach. Die Prüfung wird nach 120 Sekunden abgebrochen.</p>
  <button type="button" disabled={loading || checking} onclick={loadAlbums}>{albums ? "Albumliste erneut laden" : "Alben zur Auswahl laden"}</button>
  {#if loading}<p role="status">Albumliste wird geladen ...</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if albums}
    <fieldset disabled={checking || loading}>
      <legend>Alben für die Prüfung ({selected.length} von 10)</legend>
      <p>Aktuelles Album: <strong>{albumName}</strong> (immer ausgewählt)</p>
      {#if albums.length === 0}<p>Keine weiteren sichtbaren Alben verfügbar.</p>{/if}
      <ul class="album-list">
        {#each albums as album (album.id)}
          <li><label><input type="checkbox" checked={selected.includes(album.id)}
            disabled={!selected.includes(album.id) && selected.length >= 10}
            onchange={(event) => toggleAlbum(album.id, event.currentTarget.checked)} /> {album.albumName}</label></li>
        {/each}
      </ul>
    </fieldset>
    <button type="button" disabled={checking || loading || selected.length < 2} onclick={checkOverlaps}>Gemeinsame Assets prüfen</button>
  {/if}
  {#if checking}<p role="status">Ausgewählte Alben werden geprüft ...</p>{/if}
  {#if result}
    {#if result.groups.length === 0}
      <p role="status">Bei dieser Prüfung wurden keine gemeinsamen Assets gefunden.</p>
    {:else}
      <p role="status">Gemeinsame Assets nach Albumkombination:</p>
      <ul>
        {#each result.groups as group}
          <li>{group.assetCount.toLocaleString("de-DE")} · {group.albumIds.map(name).join(" / ")}</li>
        {/each}
      </ul>
    {/if}
    <p>Dies sind mögliche Konfliktkandidaten, keine geprüften Zielkonflikte. Bei gleichen Zielen wäre keine Zielentscheidung nötig. Die Prüfung umfasst nur die ausgewählten Alben, ist nicht atomar und kann Änderungen oder durch Rechte und Filter eingeschränkte Ergebnisse übersehen. Dateipfade, Ziele und Schreibrechte sind nicht geprüft; dies ist keine Move-Vorschau oder Freigabe.</p>
  {/if}
</section>

<style>
  .overlaps { margin-top: 1.5rem; border-top: 1px solid #d5dfd1; overflow-wrap: anywhere; }
  .album-list { max-height: 16rem; overflow-y: auto; padding-left: 0; list-style: none; }
  .album-list li { margin: .4rem 0; }
  .error { color: #a02727; }
</style>
