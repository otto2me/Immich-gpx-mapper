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

### Bestandsaufnahme vom 30.11.2026

**Im Repository bestätigt:**

- `backend/src/access.ts` enthält `requireAdmin`, das Sitzung und aktuelle
  Datenbankrolle serverseitig prüft. `backend/src/admin.ts` und
  `backend/test/admin.test.mjs` zeigen ein wiederverwendbares Muster für
  geschützte Admin-Routen und Fastify-Integrationstests.
- `backend/src/immich.ts` liest den persönlichen Key über die bestehende
  Authentifizierung. Der API-Client (`immichFetch`) ist derzeit lokal in
  `registerImmichRoutes` gekapselt; neue Manager-Routen brauchen daher eine
  gemeinsame, testbare Server-seitige Immich-Schnittstelle statt eines zweiten
  Keys oder eines Browser-Clients.
- `backend/src/backups.ts` sichert Mapper-SQLite, Mapper-Uploads,
  Verschlüsselungsschlüssel und optionale Konfiguration als verschlüsseltes
  ZIP. Das ist kein Immich-PostgreSQL-Backup. `BackupManager` hält
  `operation` und `activeWrites` im Prozessspeicher; daraus folgt noch kein
  dauerhaftes Move-Journal oder ein Neustart-sicheres Operations-Lock.
- `backend/src/database.ts` verwendet `node:sqlite` für die Mapper-Datenbank.
  Immich-PostgreSQL-Verbindung, `pg_dump`/`pg_restore` und DB-Secrets sind in
  den vorhandenen Projektkonfigurationen nicht vorgesehen.
- `Dockerfile` baut einen Node-26-Alpine-Container und installiert zur Laufzeit
  Chromium, aber weder Python noch PostgreSQL-Clientwerkzeuge. Eine integrierte
  Creator-Ausführung bzw. ein PostgreSQL-Backup erfordert deshalb bewusste,
  gepinnte Image-Abhängigkeiten und Build-/Runtime-Tests.
- Tests verwenden `node:test`, Fastify `inject` und temporäre Datenbanken/
  Dateisysteme aus `backend/test/support.mjs`. Das ist ein geeigneter Ansatz
  für Rollen-, API- und Fehler-Injektionstests.

**Upstream-Prüfung, nur lesend:**

- Als möglicher Ausgangspunkt wurde Release **2.0.3** vom 29.10.2026
  identifiziert. Der Tag zeigt auf Commit
  `1b606bbec55316f256ade04d2d759efcd1ec81b7`:
  [Release 2.0.3](https://github.com/Salvoxia/immich-folder-album-creator/releases/tag/2.0.3),
  [Tag-Commit](https://github.com/Salvoxia/immich-folder-album-creator/commit/1b606bbec55316f256ade04d2d759efcd1ec81b7).
- Die Requirements dieses Tags pinnen `immichpy==9.2.4`; weitere
  Abhängigkeiten sind dort teilweise nur über Versionsbereiche beschränkt.
  Die veröffentlichte [immichpy-Kompatibilitätsmatrix](https://github.com/timonrieger/immichpy/blob/main/COMPATIBILITY.csv)
  führt 9.2.4 als für Immich 3.3.5 generiert, Mindestversion 3.3.0,
  Status „supported“. Die Creator-README nennt allgemeiner Immich 3.0.0+.
  Diese Angaben ersetzen keine Prüfung gegen die konkrete Zielinstanz und
  rechtfertigen keine ungeprüfte Obergrenze für neuere Versionen.
- Die [Creator-README für 2.0.3](https://github.com/Salvoxia/immich-folder-album-creator/blob/2.0.3/README.md)
  dokumentiert `DELETE_CONFIRM` nur als Schutz-Dry-Run für CLEANUP und
  DELETE_ALL. Es hat ausdrücklich keinen Effekt im Modus CREATE. Das Weglassen
  von `--unattended` ist daher kein nachgewiesener nicht-schreibender
  CREATE-Dry-Run; die vorgeschlagene UI-Vorschau muss separat berechnet
  werden, sofern ein Test am gepinnten Upstream nichts anderes beweist.
- Die Creator-Dokumentation listet für Immich 3.0.0 mehrere granulare
  Berechtigungen, unter anderem Asset-, Album-, Album-Asset-, Album-User-
  und User-Lese-Berechtigungen. Diese Liste ist als Maximalumfang zu
  verstehen; der Mapper muss Berechtigungen abhängig von gewählten
  Operationen prüfen und darf nicht voraussetzen, dass ein Mapper-Admin
  automatisch einen Immich-Admin-Key besitzt.

**Noch nicht verifiziert bzw. offen:** das tatsächliche PostgreSQL-Schema der
Zielinstanz, minimale Rollen/Rechte, DB-Backup-Zugang, NAS-Mounts, PUID/PGID
sowie Verhalten von External-Library-Scans während der Wartung. Diese Punkte
benötigen eine explizit freigegebene, zunächst nur lesende Prüfung der
Zielinstallation. Keine lokalen Zugangsdaten wurden dafür ausgelesen. Der
Betreiber hat als Zielversion **Immich 3.3.5** angegeben;
dies ist eine Benutzerauskunft und wurde nicht live abgefragt. Für diese
Version führt die immichpy-Matrix 9.2.4 als generierte und unterstützte
Kombination. Damit ist Creator 2.0.3 mit `immichpy==9.2.4` ein passender
Integrationskandidat für die gemeldete Version, aber noch keine Freigabe für
die konkrete Installation oder für andere Immich-Versionen.

**Validierung:** In der aktuellen Arbeitssitzung waren `node` und `npm` nicht
im PATH verfügbar; daher wurden keine Builds oder Tests ausgeführt. Die
genannten Testmuster wurden nur im Quellcode eingesehen.

### Ergänzender Schema- und Laufzeit-Preflight

Am 30.11.2026 wurde das offizielle Immich-Quellschema für `v3.3.5`
quellenbasiert geprüft, nicht die produktive Datenbank. Die Ausgangsannahme
`asset.sidecarPath` aus der Word-Spezifikation ist für diesen Quellstand
falsch und darf nicht für eine SQL-Implementierung verwendet werden:

| Prüfgegenstand | Stand im offiziellen Quellcode | Status für die Zielinstallation |
| --- | --- | --- |
| `asset` | Enthält unter anderem `id`, `ownerId`, `originalPath`, `libraryId`, `isExternal`, `deletedAt` und `status`; kein `sidecarPath`. [Quelle](https://github.com/immich-app/immich/blob/v3.3.5/server/src/schema/tables/asset.table.ts) | Immich 3.3.5 und relevante Spalten im Live-System lesend bestätigt; vollständiger Schema-/Migrationsvergleich fehlt. |
| `asset_file` | Separate Tabelle mit `assetId`, `type`, `path` und `isEdited`; der Dateityp enthält `sidecar`. [Tabelle](https://github.com/immich-app/immich/blob/v3.3.5/server/src/schema/tables/asset-file.table.ts), [Enum](https://github.com/immich-app/immich/blob/v3.3.5/server/src/enum.ts) | Relevante Spalten und Unique-Constraint im Live-System bestätigt; tatsächliche Einträge nicht geprüft. |
| `library` | Enthält `ownerId`, `importPaths`, `exclusionPatterns` und `deletedAt`. [Quelle](https://github.com/immich-app/immich/blob/v3.3.5/server/src/schema/tables/library.table.ts) | Relevante Spalten im Live-System bestätigt; Zielpfadzuordnung, Eigentümer, Ausschlüsse und gelöschte Libraries vor einer Änderung prüfen. |
| Sidecar-Namen | Immich erkennt `<datei>.<ext>.xmp` bevorzugt und `<datei>.xmp` als Fallback. [Dokumentation](https://github.com/immich-app/immich/blob/v3.3.5/docs/docs/features/xmp-sidecars.md) | Beide Varianten, bestehende Referenzen und Konflikte im isolierten Integrationstest untersuchen. |
| Creator | Release 2.0.3 mit `immichpy==9.2.4` ist für die genannte Serverversion ein Kandidat. | Keine Integrationstests, kein freigegebener Live-Lauf. |
| PostgreSQL | Keine sichere Angabe aus der Immich-Serverversion allein. | PostgreSQL 16.10 live bestätigt; Migrationsstand, getrennte minimale Rechte und Dump-/Restore-Kompatibilität offen; Schreibzugriff gesperrt. |

Ein erfolgreicher Schema-Preflight muss die relevanten Spalten, Typen,
Constraints, Trigger und Immich-Migrationen der tatsächlichen Datenbank mit
einer getesteten Referenz vergleichen. Ein Abgleich der Tabellennamen allein
ist keine Schreibfreigabe. Die DB-Aktualisierung von `asset_file.path` und
`asset.originalPath` muss bei einem Move in derselben PostgreSQL-Transaktion
geprüft werden; auch Nebenwirkungen durch Constraints, Trigger, zugehörige
Live-Photo-Assets und Library-Eigentum müssen vor der Freigabe untersucht
werden. Ein direkter DB-Eingriff ist kein durch diese Prüfung bestätigter
offiziell unterstützter Immich-Vorgang.

Lokaler Verbindungsversuch: Der Docker-Client ist vorhanden, aber die Docker-
Engine war nicht erreichbar. Die lokalen TCP-Ports 3000 und 2283 waren nicht
erreichbar; damit konnte kein Zugriff auf den entfernten NAS-Stack oder dessen
PostgreSQL-Schema nachgewiesen werden. `node` und `npm` waren weiterhin nicht
im PATH und wurden auch an den geprüften Standardpfaden nicht gefunden.
Es wurden keine lokalen Zugangsdaten ausgelesen und keine Änderungen an der
Zielinstanz vorgenommen. Anschließend wurde auf ausdrückliche Freigabe über
SSH ein lesender Live-Preflight durchgeführt:

- Die Immich-Version wurde über die lokale Server-API im Immich-Container
  mit **3.3.5** bestätigt. Der PostgreSQL-Server meldet **16.10**.
- In einer PostgreSQL-Sitzung mit `default_transaction_read_only=on` und
  Statement-Timeout wurden ausschließlich Schema-Metadaten abgefragt.
  Alle 14 für eine erste Prüfung ausgewählten Kernspalten von `asset`,
  `asset_file` und `library` sind vorhanden. Diese Stichprobe ist kein
  vollständiger Schema-Fingerprint.
- Die Datenbank bestätigt unter anderem den Fremdschlüssel von
  `asset_file.assetId`, die Eindeutigkeit von
  `(assetId, type, isEdited)`, die Asset-/Library-Fremdschlüssel und den
  eindeutigen Index auf `(ownerId, libraryId, checksum)` bei vorhandener
  Library. Letzterer kann einen Wechsel der Library bei doppelter
  Prüfsumme verhindern und muss vorab geprüft und getestet werden.
- Update-Trigger auf `asset`, `asset_file` und `library` setzen `updatedAt`;
  ein weiterer Asset-Update-Trigger hängt von Änderungen an Eigentümer,
  Sichtbarkeit oder Löschstatus ab. Trigger, Indizes und Migrationen müssen
  vor Freigabe vollständig mit einer getesteten Referenz verglichen werden.
- Die für die Diagnose verwendete bestehende PostgreSQL-Rolle ist
  **Superuser**. Sie darf nicht als Mapper-Laufzeitrolle übernommen werden.
  Eine eigene Rolle mit minimalen Rechten und getrennte Backup-/Restore-
  Berechtigungen müssen entworfen und getestet werden; es wurden keine
  Rollen oder Rechte geändert.
- Es wurden weder Asset-/Albumdaten, NAS-Dateipfade noch Zugangsdaten
  abgefragt oder ausgegeben. Ein erster Diagnoseversuch mit festem
  PostgreSQL-Benutzernamen und eine Metadatenabfrage mit einem SQL-Typfehler
  schlugen fehl; die korrigierte Abschlussprüfung war erfolgreich.

**Weiter offen:** vollständiger Migrations-/Schema-Fingerprint, Rechte der
vorgesehenen neuen Rollen, Backup-/Restore-Probe, Scan-/Wartungsablauf,
konkrete External-Library-Zuordnung und isolierte Creator-Tests. Der
Live-Preflight ist keine Freigabe für Änderungen an Immich-Datenbank oder
Dateien.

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

Als nächstes Phase 0.2 und 0.4 ausschließlich lesend bzw. als
Konfigurationsentscheidung erledigen:

1. Die bereits bestätigten Versionen und Schema-Stichprobe um einen
   vollständigen Vergleich von Migrationen, Constraints, Indizes und
   Triggern sowie um eine Prüfung benötigter API-Key-Berechtigungen ergänzen.
   Keine Fotos, Pfade oder DB-Zugangsdaten exportieren.
2. Mit dem Betreiber klären, wie PostgreSQL-Backup und ein möglicher Restore
   durch vorhandene serverseitige Deployment-Secrets erfolgen können, ohne
   dass Mapper-Browser oder Nutzerprofile Zugangsdaten sehen.
3. External-Library-Pfade und Scan-/Synchronisationsabläufe dokumentieren;
   klären, wie der notwendige Wartungsstillstand manuell bestätigt wird.
4. Creator 2.0.3 samt `immichpy==9.2.4` gegen die gemeldete Zielversion 3.3.5
   in einem isolierten Test-Immich validieren; Requirements vollständig
   sperren und den CREATE-Vorschauplan unabhängig vom Live-Skript testen.
5. Bei fehlendem `node`/`npm` die projektübliche Node-26-Umgebung aktivieren
   oder bereitstellen und danach mindestens Build sowie Admin-/Backup-Tests
   als Baseline ausführen.
6. Anschließend Phase 1 als separaten, kleinen Implementierungsschritt
   abgrenzen. Bis dahin keine Datei-Moves, PostgreSQL-Schreibzugriffe,
   produktiven Credentials oder destruktiven Creator-Läufe implementieren.

**Erfolg des nächsten Schritts:** Zielversion und Schema sind einer
Kompatibilitätsmatrix zugeordnet oder explizit als nicht unterstützt markiert;
Backup-/Restore-Zugang und Wartungsablauf haben ein umsetzbares Design.
Danach kann Phase 1 ohne ungeklärte produktive Schreibvoraussetzungen
begonnen werden.
