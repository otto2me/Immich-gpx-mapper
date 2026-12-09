<script lang="ts">
  import { api, type FolderListing, type FolderRoot } from "./api.js";
  let { roots, sourceConnectionId, disabled = false, onselect }:
    { roots: FolderRoot[]; sourceConnectionId?: string; disabled?: boolean;
      onselect: (rootId: string, segments: string[]) => void } = $props();
  let listing = $state<FolderListing | null>(null);
  let selectedName = $state("");
  let loading = $state(false);
  let error = $state("");
  let revision = 0;
  const rootLabel = $derived(roots.find((root) => root.id === listing?.rootId)?.label ?? "");
  $effect(() => {
    roots; sourceConnectionId;
    ++revision; listing = null; selectedName = ""; loading = false; error = "";
  });
  async function browse(rootId: string, segments: string[]) {
    const current = ++revision;
    loading = true; error = ""; selectedName = "";
    try {
      const result = await api.organizationCreatorFolders(rootId, segments, sourceConnectionId);
      if (current === revision) listing = result;
    } catch (reason) {
      if (current === revision) error = reason instanceof Error ? reason.message : "Ordner konnten nicht geladen werden";
    } finally { if (current === revision) loading = false; }
  }
  function open(name: string) {
    if (listing && !disabled && !loading) void browse(listing.rootId, [...listing.segments, name]);
  }
  function up() {
    if (listing?.segments.length && !disabled && !loading) void browse(listing.rootId, listing.segments.slice(0, -1));
  }
  function keys(event: KeyboardEvent, index: number) {
    if (!listing || disabled || loading) return;
    if (event.key === "Enter" || event.key === "ArrowRight") {
      event.preventDefault();
      if (listing.entries[index].available) open(listing.entries[index].name);
    } else if (event.key === "ArrowLeft" || event.key === "Backspace") {
      event.preventDefault(); up();
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const available = listing.entries.flatMap((entry, i) => entry.available ? [i] : []);
      const position = available.indexOf(index);
      const next = available[event.key === "Home" ? 0 : event.key === "End" ? available.length - 1 :
        Math.max(0, Math.min(available.length - 1, position + (event.key === "ArrowDown" ? 1 : -1)))];
      selectedName = listing.entries[next].name;
      const row = event.currentTarget as HTMLButtonElement;
      row.parentElement?.querySelector<HTMLButtonElement>(`[data-folder-index="${next}"]`)?.focus();
    }
  }
</script>

{#snippet folderIcon()}
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
    <path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10H3z" />
  </svg>
{/snippet}

<div class="explorer" aria-label="Ordner-Explorer" aria-busy={loading}>
  <aside aria-label="Immich-Bibliotheken">
    <h3>Bibliotheken</h3>
    <nav>
      {#each roots as root (root.id)}
        <button type="button" class="root" class:active={listing?.rootId === root.id}
          aria-current={listing?.rootId === root.id ? "location" : undefined}
          disabled={disabled || loading} onclick={() => browse(root.id, [])}>
          {@render folderIcon()}<span>{root.label}</span>
        </button>
      {/each}
    </nav>
    {#if !roots.length}<p>Keine Bibliothekspfade verfügbar.</p>{/if}
  </aside>
  <div class="contents">
    <div class="toolbar">
      <button type="button" aria-label="Eine Ebene höher" disabled={disabled || loading || !listing?.segments.length} onclick={up}>&uarr;</button>
      <nav class="breadcrumbs" aria-label="Ordnerpfad">
        {#if listing}
          <button type="button" disabled={disabled || loading} onclick={() => { if (listing) void browse(listing.rootId, []); }}>{rootLabel}</button>
          {#each listing.segments as part, index}
            <span aria-hidden="true">/</span>
            <button type="button" disabled={disabled || loading}
              onclick={() => { if (listing) void browse(listing.rootId, listing.segments.slice(0, index + 1)); }}>{part}</button>
          {/each}
        {:else}<span>Bibliothek auswählen</span>{/if}
      </nav>
    </div>
    {#if loading}<p class="status" role="status">Ordner werden gelesen ...</p>{/if}
    {#if error}<p class="error status" role="alert">{error}</p>{/if}
    {#if listing}
      <div class="columns" aria-hidden="true"><span>Name</span><span>Typ</span></div>
      <div class="files" role="listbox" aria-label="Unterordner">
        {#each listing.entries as entry, index (entry.name)}
          <button type="button" role="option" aria-selected={selectedName === entry.name}
            class="folder" class:selected={selectedName === entry.name} data-folder-index={index}
            disabled={disabled || loading || !entry.available} tabindex={selectedName ? selectedName === entry.name ? 0 : -1 : index === listing.entries.findIndex((item) => item.available) ? 0 : -1}
            onclick={() => { selectedName = entry.name; }} ondblclick={() => open(entry.name)}
            onkeydown={(event) => keys(event, index)}>
            <span class="filename">{@render folderIcon()}<span>{entry.name}</span></span>
            <span class="type">{entry.available ? "Ordner" : entry.reason === "mount" ? "Mount-Grenze" : "Nicht lesbar"}</span>
          </button>
        {/each}
      </div>
      {#if !listing.entries.length && !loading}<p class="status">Keine indexierten Unterordner.</p>{/if}
    {:else if !loading && !error}
      <p class="status">Links eine Bibliothek auswählen. Angezeigt werden die in Immich indexierten Ordner.</p>
    {/if}
    <div class="selection">
      <p>Auswahl: <strong>{listing ? [rootLabel, ...listing.segments, ...(selectedName ? [selectedName] : [])].join(" / ") : "Noch kein Ordner"}</strong></p>
      <div class="actions">
        {#if selectedName}
          <button type="button" disabled={disabled || loading} onclick={() => open(selectedName)}>Öffnen</button>
          <button type="button" disabled={disabled || loading} onclick={() => { selectedName = ""; }}>Aktuellen Ordner wählen</button>
        {/if}
        <button type="button" disabled={disabled || loading || !!error || !listing}
          onclick={() => { if (listing) onselect(listing.rootId, [...listing.segments, ...(selectedName ? [selectedName] : [])]); }}>Ordner übernehmen</button>
      </div>
      <small>Einfachklick wählt aus. Doppelklick, Enter oder „Öffnen“ öffnet einen Ordner.</small>
    </div>
  </div>
</div>

<style>
  .explorer { display: grid; grid-template-columns: minmax(150px, 30%) minmax(0, 1fr); border: 1px solid #becbc4; border-radius: 8px; overflow: hidden; }
  aside { background: #f1f5f2; border-right: 1px solid #ced8d3; padding: .6rem; min-width: 0; }
  h3 { font-size: .85rem; margin: .4rem; }
  nav { min-width: 0; }
  button { font: inherit; color: inherit; cursor: pointer; }
  button:disabled { opacity: .55; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid #32734e; outline-offset: -2px; }
  svg { width: 21px; height: 21px; flex: 0 0 21px; color: #a77c20; }
  .root { display: flex; align-items: flex-start; gap: .4rem; width: 100%; padding: .6rem .4rem; background: transparent; border: 0; text-align: left; overflow-wrap: anywhere; border-radius: 4px; }
  .active, .root:hover:not(:disabled) { background: #dce9e0; }
  .contents { min-width: 0; }
  .toolbar { display: flex; align-items: center; gap: .5rem; border-bottom: 1px solid #ced8d3; padding: .5rem; }
  .toolbar > button { border: 1px solid #ced8d3; border-radius: 4px; background: white; padding: .4rem .7rem; }
  .breadcrumbs { display: flex; flex-wrap: wrap; align-items: center; gap: .2rem; overflow-wrap: anywhere; }
  .breadcrumbs button { border: 0; background: transparent; padding: .2rem; max-width: 100%; overflow-wrap: anywhere; text-align: left; }
  .breadcrumbs button:hover:not(:disabled) { text-decoration: underline; }
  .columns, .folder { display: grid; grid-template-columns: minmax(0, 1fr) 100px; gap: .6rem; padding: .55rem .75rem; }
  .columns { font-size: .8rem; color: #52635a; background: #f8faf9; border-bottom: 1px solid #e0e7e2; }
  .files { max-height: 340px; min-height: 100px; overflow-y: auto; }
  .folder { width: 100%; border: 0; background: transparent; text-align: left; align-items: center; }
  .folder:hover:not(:disabled) { background: #eff5f1; }
  .folder.selected { background: #dcecdf; }
  .filename { display: flex; align-items: center; gap: .5rem; min-width: 0; overflow-wrap: anywhere; }
  .type { font-size: .8rem; color: #52635a; }
  .status { padding: .8rem; }
  .error { color: #a02020; }
  .selection { padding: .75rem; border-top: 1px solid #ced8d3; overflow-wrap: anywhere; }
  .selection p { margin: 0 0 .6rem; }
  .actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: .6rem; }
  .actions button { padding: .5rem .7rem; max-width: 100%; overflow-wrap: anywhere; }
  small { color: #52635a; }
  @media (max-width: 600px) {
    .explorer { grid-template-columns: minmax(0, 1fr); }
    aside { border-right: 0; border-bottom: 1px solid #ced8d3; }
    aside nav { max-height: 140px; overflow-y: auto; }
    .columns, .folder { grid-template-columns: minmax(0, 1fr); }
    .type, .columns span:last-child { display: none; }
  }
</style>
