<script lang="ts">
  import type { OrganizationCreatorProgress } from "./api.js";
  let { progress }: { progress: OrganizationCreatorProgress } = $props();
  const phase = $derived(progress.pendingPhase === "planned" ? "Ausführung noch nicht bestätigt" :
    progress.pendingPhase === "create_intent" ? "Albumanlage beabsichtigt; Ausgang nicht bestätigt" :
    progress.pendingPhase === "create_recorded" ? "Albumkennung gespeichert; Nachprüfung offen" :
    progress.pendingPhase === "ready" ? "Ausgangsbestand bestätigt; Zuordnung offen" :
    progress.pendingPhase === "add_intent" ? "Assetzuordnung beabsichtigt; Ausgang nicht bestätigt" :
    "Einzelalben bestätigt; Gesamtprüfung noch offen");
</script>

<div aria-label="Dauerhafter Creator-Status">
  <p>Creator-Journal: {progress.createdAlbumCount} neue Albumkennungen gespeichert ·
    {progress.verifiedAlbumCount} von {progress.albumCount} Zielalben bestätigt ·
    {progress.verifiedAdditionCount} von {progress.plannedAdditionCount} Zuordnungen bestätigt.</p>
  <p>{phase}.</p>
  {#if progress.failureCode}<p>Registrierter Creator-Fehler: <code>{progress.failureCode}</code></p>{/if}
  <p>Gespeicherte Nachweise, keine aktuelle Immich-Prüfung. Keine automatische Wiederholung oder Rücknahme.
    Nach unklarem Schreibausgang nicht erneut starten, gleichnamige Alben nicht automatisch zuordnen oder löschen.
    Journal nicht manuell entfernen; die Operationssperre bleibt bis zur geklärten Recovery bestehen.</p>
</div>
