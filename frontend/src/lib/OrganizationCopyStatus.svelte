<script lang="ts">
  import type { OrganizationCopyProgress } from "./api.js";
  let { progress }: { progress: OrganizationCopyProgress } = $props();
  const phase = $derived(progress.pendingPhase === "copying" ? "Zielkopien noch nicht vollständig bestätigt" :
    progress.pendingPhase === "database_intent" ? "DB-Ausgang noch nicht bestätigt" :
    progress.pendingPhase === "database_confirmed" ? "Quellentfernung noch nicht vollständig bestätigt" :
    "Dateiphasen bestätigt; Gesamtabschluss steht aus");
</script>

<div aria-label="Dauerhafter Kopierstatus">
  <p>Kopierjournal: {progress.completeGroupCount} von {progress.groupCount} Dateigruppen bestätigt ·
    {progress.verifiedTargetCount} von {progress.fileCount} Zielkopien geprüft ·
    {progress.removedSourceCount} von {progress.fileCount} Quellentfernungen bestätigt.</p>
  <p>{phase}.</p>
  {#if progress.failureCode}<p>Registrierter Kopierfehler: <code>{progress.failureCode}</code></p>{/if}
  <p>Gespeicherte Journalangaben, keine aktuelle Datei-/DB-Prüfung. Auch vollständige Zähler sind keine Freigabe
    für Wiederaufnahme, Rücksetzen oder Entsperren. Dateien und Journal nicht manuell löschen.</p>
  <p>Strikter Metadatenerhalt bleibt zusätzlich erforderlich: Eigentümer, Rechte/ACLs, erweiterte Attribute und
    erhaltenswerte Zeitstempel. Größen-/Hashprüfungen allein genügen dafür nicht; ungeprüfte Fälle bleiben gesperrt.</p>
</div>
