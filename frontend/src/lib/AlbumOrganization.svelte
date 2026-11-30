<script lang="ts">
  import { onMount } from "svelte";
  import { api, type AlbumOrganizationStatus, type PostgresToolStatus, type UnresolvedOrganizationOperation } from "./api.js";

  let loading = $state(true);
  let error = $state("");
  let status = $state<AlbumOrganizationStatus | null>(null);
  let operationLoading = $state(true);
  let operationError = $state("");
  let operation = $state<UnresolvedOrganizationOperation | null>(null);
  let toolsLoading = $state(true);
  let toolsError = $state("");
  let tools = $state<{ dump: PostgresToolStatus; restore: PostgresToolStatus } | null>(null);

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
    try {
      operation = (await api.albumOrganizationOperation()).operation;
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

  onMount(() => { void load(); });
</script>

<section class="organization" aria-labelledby="organization-title">
  <h2 id="organization-title">Alben organisieren</h2>
  <p>Die Ordnerverwaltung wird vorbereitet. Der angezeigte Status gilt für die Immich-Verbindung, nicht nur für dieses Album. Es können hier noch keine Änderungen an Immich oder Dateien vorgenommen werden.</p>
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
  <ul>
    <li><strong>Alben verschieben:</strong> Noch nicht verfügbar.</li>
    <li><strong>Ordner zu Alben:</strong> Noch nicht verfügbar.</li>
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
</style>
