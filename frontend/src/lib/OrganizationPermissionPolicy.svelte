<script lang="ts">
  import type { OrganizationPermissionPolicy } from "./api";
  let { legacy = false, policy = "target-parent-scoped-users-immich-v1" }: {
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
  {:else}
    <strong>Geplant: gemeinsame Zielrechte unter Beachtung bestehender Sperren</strong>
    <p>Die NAS-Gruppe users erhält Zielzugriff nur im Rahmen der übergeordneten Berechtigungen.
      Bestehende Zugriffssperren bleiben erhalten; damit erhalten nicht automatisch alle Gruppenmitglieder
      Zugriff. Für zugelassene Identitäten werden Lesen, Schreiben und Löschen geprüft.
      Immich muss auf das Ziel zugreifen können; andernfalls bleibt die Ausführung gesperrt.</p>
    <p>Bisherige Datei-ACLs müssen im Ziel nicht erhalten bleiben. Das erweitert bewusst Dateisystemzugriffe
      innerhalb dieser Grenzen, nicht Immich-Albumfreigaben. Kein gemeinsamer Mount,
      keine Änderung übergeordneter Rechte und kein pauschales chmod 777.</p>
  {/if}
  <p>1026:100 ist die Containeridentität, kein Nachweis des NAS-Eigentümers oder wirksamer Rechte.
    NFS-Zuordnung, Synology-Deny-Regeln und Verzeichnisvererbung müssen berücksichtigt werden.
    Wirksame Ausschlüsse müssen vor der Ausführung ermittelt und angezeigt werden; dieser Nachweis fehlt noch.
    Vor Quellentfernung müssen Zielzugriff und Wiederherstellbarkeit der Quellrechte nachgewiesen sein.
    Sonstige Metadaten und Bildinhalt dürfen nicht stillschweigend verloren gehen.</p>
  <p>Der erforderliche NAS-Treiber und seine Abnahme fehlen noch. Dateiausführung bleibt gesperrt;
    keine automatische Rechteänderung oder Einrichtung eines privilegierten Zugangs.</p>
</div>
