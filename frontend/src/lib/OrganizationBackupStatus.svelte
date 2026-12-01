<script lang="ts">
  import type { OrganizationBackupAttemptStatus } from "./api.js";
  let { attempt }: { attempt: OrganizationBackupAttemptStatus } = $props();
</script>

{#if attempt.state === "intent"}
  <p>Backup-Absicht offen. Ob ein Backup erstellt wurde, ist ungeklärt; nichts manuell löschen.</p>
{:else if attempt.state === "failed"}
  <p>Backup-Versuch fehlgeschlagen ({attempt.failureCode}). Wiederherstellung und Bereinigung sind noch nicht verfügbar; nichts manuell löschen.</p>
{:else}
  <p>Eine Backup-Referenz ist registriert. Vollständigkeit und Wiederherstellbarkeit sind dadurch nicht nachgewiesen.</p>
{/if}
