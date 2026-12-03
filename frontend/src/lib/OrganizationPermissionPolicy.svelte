<script lang="ts">
  import type { OrganizationPermissionPolicy } from "./api";
  let { legacy = false, policy = "target-directory-inherited-v1" }: {
    legacy?: boolean; policy?: OrganizationPermissionPolicy
  } = $props();
</script>

<div role="note" aria-label="Zielrechte und Wiederherstellung">
  {#if legacy}
    <strong>Alter gespeicherter Stand ohne einheitliche Zielrechte</strong>
    <p>Dieser Stand wurde nicht mit der aktuellen Zielrechtepolitik erstellt. Er bleibt unverändert lesbar;
      für die neue Regel Vorschauen neu berechnen und Entscheidungen erneut prüfen.
      Ein begonnenes Journal nicht umschreiben oder erneut ausführen.</p>
  {:else if policy === "target-shared-users-immich-v1"}
    <strong>Historischer Stand: Zielzugriff für alle users und Immich</strong>
    <p>Die NAS-Gruppe users sowie Immich sollen im Ziel lesen, schreiben und löschen dürfen.
      Dieser ältere Vertrag berücksichtigt die inzwischen bestätigten übergeordneten Ausschlüsse
      nicht als zulässige Einschränkung. Er bleibt unverändert lesbar; für die neue Regel Vorschauen
      neu berechnen und Entscheidungen erneut prüfen. Begonnene Journale nicht umschreiben.</p>
  {:else if policy === "target-parent-scoped-users-immich-v1"}
    <strong>Historischer Stand: gemeinsame Zielrechte unter Beachtung bestehender Sperren</strong>
    <p>Die NAS-Gruppe users erhält Zielzugriff nur im Rahmen der übergeordneten Berechtigungen.
      Dieser Vertrag bleibt unverändert lesbar. Für die aktuelle Regel Vorschauen neu berechnen
      und Entscheidungen erneut prüfen; begonnene Journale nicht umschreiben.</p>
  {:else}
    <strong>Geplant: Rechte des Zielverzeichnisses übernehmen</strong>
    <p>Neue Dateien sollen die Rechte und Vererbung des Zielverzeichnisses übernehmen.
      Individuelle Datei-ACLs werden weder am Ziel noch beim Rückverschieben garantiert.
      Es wird kein zusätzlicher Zugriff für die Gruppe users eingerichtet.
      Immich muss auf das Ziel zugreifen können.</p>
  {/if}
  <p>Der erforderliche Dateisystemtreiber und seine Abnahme fehlen noch. Dateiausführung bleibt gesperrt;
    keine automatische Rechteänderung oder Einrichtung eines privilegierten Zugangs.</p>
</div>
