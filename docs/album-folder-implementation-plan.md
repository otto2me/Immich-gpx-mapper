# Umsetzungsplan: Alben und Ordner verwalten

## Ziel und Leitplanken

Die Funktionen erweitern den bestehenden Immich GPX Mapper. Sie verwenden
dessen Fastify-/SvelteKit-Anwendung, lokale Benutzerkonten, Administratorrolle
und persönliche Immich-Keys. Es entsteht weder ein zweiter Dienst noch ein
zweites Login. Bestehende Touren, Berichte, Freigaben und Albumrechte bleiben
unverändert.

Die Umsetzung erfolgt in kleinen, einzeln überprüfbaren Schritten. Kein
Schreibzugriff auf eine produktive Immich-Datenbank oder produktive Dateien,
bevor Kompatibilität, Wiederherstellung und Fehlerbehandlung nachweislich
funktionieren. Der Docker-Socket wird nicht eingebunden. Secrets gelangen
weder in den Browser noch in Profile, Logs oder exportierte Befehle.

Verbindliche Anforderungen und UI-/Architekturentscheidungen stehen in
[architecture.md](./architecture.md#erweiterung-alben-und-ordner-verwalten).
Die ursprüngliche Funktionsliste ist in
[immich album to folder spec.docx](./immich%20album%20to%20folder%20spec.docx).

## Reihenfolge und Abhängigkeiten

```text
0. Bestandsaufnahme und Kompatibilitätsentscheidungen
                 |
1. Admin-geschützte Integrationsgrundlage
                 |
2. Journal, Wartungssperre und Recovery-Grundlage
                 |
3. Mover-Vorprüfung und konfliktfreie Vorschau
                 |
4. Mover-Ausführung, Wiederaufnahme und Restore
                 |
5. Creator-Version, Dry-Run-Nachweis und sichere Ausführung
                 |
6. Gemeinsame UI-Politur, Abnahme und kontrollierte Freigabe
```

Jede Phase hat ein Stop-Gate. Ein nicht erfülltes Gate blockiert die davon
abhängigen Schreibfunktionen, nicht aber die Fertigstellung ungefährlicher
UI- oder Leseansichten.

## Phase 0 – Bestand aufnehmen und Entscheidungen verifizieren

**Ziel:** Unbekannte Versionen, Zugänge und Upstream-Verhalten klären, ohne
Immich oder Dateien zu verändern.

1. Vorhandene Authentifizierung, Admin-Prüfungen, Immich-API-Client,
   SQLite-Migrationen, Backup-Lock und Testmuster im Repository erfassen.
2. Die Zielinstallation nur lesend untersuchen: Immich-Serverversion,
   erforderliche API-Berechtigungen, External-Library-Pfade und tatsächlich
   vorhandene DB-Tabellen, Spalten und Typen.
3. Einen konkreten Upstream-Commit und Dependency-Satz des
   `immich-folder-album-creator` auswählen. CLI-Parameter, Seiteneffekte,
   Vorschau-/Dry-Run-Verhalten und Immich-Kompatibilität anhand dieses
   Stands nachweisen. Bis zum Nachweis wird kein Upstream-Lauf gestartet.
4. Klären, wie PostgreSQL-Pre-Flight-Backups und notwendige DB-Updates
   serverseitig authentifiziert werden. Persönliche Immich-Keys sind keine
   PostgreSQL-Zugangsdaten. DB-Credentials dürfen nur über serverseitige
   Deployment-Secrets konfiguriert werden, nicht über UI oder Profile.
5. Eine minimale Kompatibilitätsmatrix mit unterstützter Immich-Version,
   Schema-Fingerprint, PostgreSQL-Version und Creator-Revision festlegen.
   Unbekannte Kombinationen bleiben gesperrt.

**Ergebnis:** Dokumentierte Matrix, verifizierter Creator-Vertrag und
Entscheidung über DB-Secrets sowie Backup-/Restore-Verfahren.

**Stop-Gate:** Kein DB-Schreiben und keine Creator-Ausführung, wenn Schema,
DB-Rechte oder Upstream-Dry-Run nicht verifiziert sind. Falls Upstream keinen
echten Dry-Run hat, wird die Vorschau separat geplant; das Skript wird dabei
nicht aufgerufen.

## Phase 1 – Integration und Berechtigungsgrundlage

**Ziel:** Einen sicheren, sichtbar integrierten Funktionsbereich bereitstellen,
noch ohne Datei- oder Immich-Schreiboperationen.

1. In der vorhandenen App einen Bereich „Alben organisieren“ vorsehen mit
   den Ansichten „Alben verschieben“, „Ordner zu Alben“ und „Backups und
   Wiederherstellung“. Navigation und responsive Layout folgen den bestehenden
   Svelte-Komponenten.
2. Den Bereich in der UI nur Administratoren anbieten. Jede neue Fastify-Route
   prüft die Admin-Rolle serverseitig; ausgeblendete UI-Elemente gelten nicht
   als Zugriffsschutz.
3. Einen gemeinsamen API-Preflight für Admin-Sitzung, Immich-Key,
   Immich-Berechtigungen, unterstützte Version und Betriebsstatus definieren.
   Antworten enthalten nur nicht-sensitive Statusinformationen.
4. Persistente Operationen mit ID, Initiator, Status und Zeitpunkten
   modellieren. Nur ein globaler Mover-/Creator-Schreibvorgang gleichzeitig.
5. Einen zentralen serverseitigen Schreib-Lock ergänzen, der konkurrierende
   Mapper-Schreibvorgänge blockiert und nach Neustart einen unvollständigen
   Vorgang meldet, statt ihn zu vergessen.

**Abnahme:** Admin und Nicht-Admin gegen UI und direkte API getestet;
gleichzeitige Jobs und Neustart während aktivem Job zeigen einen eindeutigen,
nicht erfolgreichen Status. Noch keine produktive Mutation.

## Phase 2 – Journal, Wartung und Wiederherstellungsgrundlage

**Ziel:** Fehlerzustände und Rollback-Verhalten vor der Move-Engine implementieren
und testen.

1. Ein persistentes Journal mit Operations- und Asset-Einträgen definieren:
   Asset-ID, Album-IDs, Quelle/Ziel, Sidecars, Library-IDs, Prüfsummen,
   Status, letzter bestätigter Schritt und Fehlerdetails.
2. Eine explizite Zustandsmaschine implementieren. Journalabsicht wird vor
   jeder Mutation dauerhaft gespeichert; jeder Übergang ist idempotent.
3. Sicherstellen, dass derselbe Volume-Move und ein Move über Dateisystem-
   grenzen hinweg als getrennte, wiederanlaufbare Abläufe behandelt werden.
   Niemals bestehende Dateien überschreiben.
4. PostgreSQL-Pre-Flight-Dump in einen geschützten Backup-Pfad schreiben,
   Integrität und erfolgreiche Beendigung prüfen und den Dump mit der
   Journal-Operations-ID verknüpfen. Backupfehler blockieren den Schreibjob.
5. Wiederherstellung koordinieren: passender DB-Stand plus Rückbewegung der
   Dateien/Sidecars aus dem Journal. Vor einem DB-Restore auf mögliche
   Auswirkungen auf zwischenzeitliche Immich-Änderungen hinweisen. Kein
   Restore, solange Immich-Schreibvorgänge oder Scans laufen.
6. Explizite externe Wartungsvoraussetzung in der UI anzeigen und bestätigen
   lassen: Immich-Schreibzugriffe und External-Library-Scans/Synchronisierung
   müssen angehalten sein. Mapper-interne Schreib-Locks ersetzen diese
   externe Koordination nicht.

**Abnahme:** Fehler-Injektion an jedem Journal-, Backup-, Kopier-,
Umbenennungs- und Rücksetzschritt; Recovery nach Prozessneustart; Backup-
Integritätsfehler und unbekannte Zustände fail-closed. Noch keine allgemeine
Mover-Freigabe.

## Phase 3 – Mover-Planung und Vorschau

**Ziel:** Eine vollständig validierte, reproduzierbare Move-Planung erzeugen,
ohne etwas zu verändern.

1. Alben und Assets über den persönlichen Immich-Key des angemeldeten
   Administrators abrufen. Asset-IDs vor der Planung gegen die ausgewählten
   Alben verifizieren.
2. Dateisystemzugriff auf explizit freigegebene Basisverzeichnisse begrenzen.
   Pfadnormalisierung, Symlinks, nicht erreichbare Ordner, Rechte, freie
   Kapazität und Library-Zuordnung serverseitig prüfen.
3. Ziele pro Album vorschlagen und Overrides erlauben. Vorschläge stabil
   berechnen und vor Ausführung unveränderlich an die bestätigte Planung
   binden.
4. Doppelte Asset-Zuordnungen deduplizieren. Gleiche Ziele ergeben einen
   Move. Unterschiedliche Ziele blockieren die Planung bis zur expliziten
   Auswahl eines Ziels oder zum Überspringen je Konflikt.
5. Namenskollisionen, externe/interne Assets, Sidecars, Ziel-Library und
   sämtliche erwarteten DB-Pfadänderungen in der Vorschau ausweisen.
6. Plan und bestätigte Entscheidungen serverseitig versionieren, damit die
   Ausführung nicht mit nachträglich veränderten UI-Daten arbeitet.

**Abnahme:** Dry-Run verändert weder Dateien noch Datenbank; Konflikte,
Kollisionen und nicht unterstützte Pfade verhindern einen Live-Start.
Wiederholte Vorschau mit unverändertem Zustand ergibt dieselbe Planung.

## Phase 4 – Mover-Ausführung und Recovery

**Ziel:** Die bestätigte Planung fehlertolerant ausführen.

1. Unmittelbar vor Start Preflight und Wartungsvoraussetzungen erneut prüfen,
   Operations-Lock setzen und DB-Backup erfolgreich abschließen.
2. Assets gemäß Journal-Zustandsmaschine einzeln bewegen und die passenden
   Asset-Felder in einer DB-Transaktion aktualisieren. Nur die in Phase 0
   bestätigten Felder und Rechte verwenden.
3. Nach jedem Schritt den tatsächlichen Datei- und DB-Zustand gegen Journal
   und Prüfsummen verifizieren.
4. Fehler eindeutig in „sicher wiederaufnehmbar“, „sicher rücksetzbar“ oder
   „manuelle Auflösung erforderlich“ klassifizieren. Niemals bei unklarem
   Zustand automatisch Erfolg oder Rollback behaupten.
5. UI-Fortschritt und Fehler je Album/Asset darstellen. Abbruch erfolgt an
   einer sicheren Asset-Grenze; nach Abbruch bleibt der Job auffindbar.
6. Erst nach vollständiger Prüfung als abgeschlossen markieren. Retention von
   Journal und Backups getrennt und nachvollziehbar anwenden.

**Abnahme:** Die in Phase 2 definierte Fehler-Injektionsmatrix besteht für
Ausführung, Neustart, Resume und Rollback; Datenbankpfade, Library-IDs,
Dateien, Sidecars und Prüfsummen stimmen überein.

## Phase 5 – Folder Album Creator

**Ziel:** Den festgelegten Upstream kontrolliert in die bestehende Anwendung
integrieren.

1. Erst nach Phase 0 und bestandener Abnahme des Admin-/Job-Frameworks
   ausführen; Upstream-Revision und Python-Abhängigkeiten fest pinnen und
   reproduzierbar in den vorhandenen Container integrieren.
2. Formularparameter typisieren und validieren; Kommando/Argumente ohne
   Shell-Interpolation aufrufen. Secrets ausschließlich zur Laufzeit über
   serverseitige Umgebung/Dateideskriptoren zuführen und Logs redigieren.
3. Den echten Upstream-Dry-Run nur verwenden, wenn seine Nicht-Schreibwirkung
   für den gepinnten Stand getestet ist. Andernfalls Mapper-eigene Vorschau
   aus Ordnern/Filtern berechnen, ohne das Skript aufzurufen.
4. Profile nur für validierte, nicht geheime Parameter speichern/exportieren.
   Importierte Profile erneut vollständig validieren.
5. CLEANUP, DELETE_ALL und SYNC_MODE=2 separat absichern: Impact-Vorschau,
   gültiges Pre-Flight-Backup, explizite Gefahrenbestätigung und getrennte
   Berechtigungsprüfung. Zuerst nur nicht-destruktive CREATE-Fälle freigeben.

**Abnahme:** Gepinnte Kombination in Integrationstests; Vorschau ohne
Seiteneffekte; destruktive Modi ohne Backup/Bestätigung nicht ausführbar;
Live-Logs enthalten keine Zugangsdaten.

## Phase 6 – Gemeinsame Abnahme und Freigabe

1. End-to-End-UI mit Tastaturbedienung und schmalem Viewport prüfen:
   Navigation, Vorprüfung, Vorschau, Konfliktauflösung, Bestätigung,
   Fortschritt, Fehler und Wiederaufnahme.
2. Automatisierte Tests für Admin-Grenze, fehlende Immich-Berechtigungen,
   unbekanntes Schema, parallele Schreibzugriffe, Job-Neustart, Mover,
   Creator-Dry-Run, Profile sowie vollständigen DB-/Datei-Restore ausführen.
3. Gegen eine eigens angelegte Testinstallation mit separatem Test-Volume
   und rücksetzbarer Datenbank testen. Keine ersten Schreibtests gegen
   persönliche oder produktive Fotos.
4. Version-/Schema-Matrix, benötigte Docker-Mounts, erlaubte Basisverzeichnisse,
   serverseitige DB-Secrets, Wartungsablauf und Restore-Anleitung
   aktualisieren.
5. Freigabe zunächst auf nicht-destruktive, kleine Testläufe begrenzen.
   Destruktive Creator-Modi erst nach separat bestandenen Abnahmen aktivieren.

**Freigabe-Gate:** Alle sicherheits- und datenintegritätskritischen Tests
bestanden; dokumentierter Restore erfolgreich; kein offener unklarer
Recovery-Zustand; unterstützte Versionen explizit festgehalten.

## Einstieg für die nächste Arbeitssitzung

Als erster Schritt Phase 0.1 und 0.3 als reine Bestandsaufnahme erledigen:

1. Bestehende Auth-/Admin-Helfer, Immich-API-Routen, Datenbankstart,
   Backup-Lock und Test-Support kurz inventarisieren; keine Änderungen an
   bestehenden Auth- oder Backup-Flows vornehmen.
2. Den Upstream `immich-folder-album-creator` und seine Abhängigkeiten auf
   einen konkreten Release/Commit eingrenzen und nachweisbar prüfen, ob
   dessen Vorschau wirklich ohne Schreibzugriff läuft. Noch nicht ausführen.
3. Eine erste Kompatibilitätsmatrix mit offenen Punkten vorbereiten. Für
   unbekannte Immich-Version und DB-Schema keine Unterstützung annehmen.
4. Am Ende einen kleinen Folge-PR für Phase 1 abgrenzen. Noch keine
   Datei-Moves, PostgreSQL-Schreibzugriffe, Credentials oder destruktiven
   Läufe implementieren.

**Erfolg dieses ersten Schritts:** Es gibt eine belastbare Aussage, was in
diesem Repository wiederverwendet werden kann, welche Upstream-Version
vorgesehen ist und welche Fragen vor dem ersten Schreibzugriff noch offen
bleiben. Danach kann Phase 1 eigenständig begonnen werden.
