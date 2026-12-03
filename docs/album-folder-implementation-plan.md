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

## Alben verschieben: aktueller Restaufwand

Stand: 03.12.2026. Dieser Abschnitt beschreibt den offenen Weg zur
ausführbaren Funktion und hat Vorrang vor abweichenden historischen
Zwischenständen weiter unten.

**Ziel:** Ein Administrator wählt ein Album und einen vorhandenen Zielordner.
Originale und zugehörige, von Immich referenzierte Sidecars werden dorthin
verschoben; die Immich-Datenbankreferenzen werden angepasst. Ein Asset in
mehreren Alben wird dabei für alle diese Alben verschoben. Der Wechsel zwischen
aktiven externen Bibliotheken desselben Eigentümers gehört zum Zielumfang.
Verwaltete Uploads und Ziele mit unklarer oder fremder Bibliothekszuordnung
bleiben ausgeschlossen.

Die NAS-Freigaben sind bereits auf dem Docker-Host eingebunden. Der Mapper
benötigt Zugriff auf die betreffenden vorhandenen Host-Verzeichnisse und
eine korrekte Zuordnung zu den Immich-Pfaden; ein zusätzlicher NAS-Mount
oder gemeinsamer Mount ist nicht vorgesehen.

**Bereits vorhanden:** Zielordnerauswahl, lesende Vorprüfungen und
Dateivorschau einschließlich Cross-Library-Zielprüfung; außerdem Bausteine
für DB-Sicherung, dauerhaftes Journal, internen Kopierablauf und
Recovery-Auswertung. Diese Bausteine ergeben noch keinen produktiven Move.
Es gibt keinen öffentlichen Ausführungs- oder Recovery-Endpunkt; auch
Cross-Library-Dateiphasen sind gesperrt. Eine erfolgreiche Vorschau ist
keine Ausführungsfreigabe.

### Noch zu implementieren

1. **Ausführungsplan und erneute Prüfung:** Aktuelle Vorschau bzw. aufgelösten
   Gesamtentwurf in vollständige, dauerhafte Kopier- und DB-Absichten
   überführen. Vor dem Start Albumzugehörigkeiten, gemeinsame Assets,
   Live-Photo-Paare, Sidecars, Dateiinhalte und -identitäten, Zielordner,
   Kapazität sowie Bibliotheken und deren Ausschlüsse erneut prüfen.
   Änderungen, Aliase, Konflikte, unvollständige Evidenz oder uneindeutige
   Ziele müssen vor Änderungen stoppen.
2. **Wartung und DB-Sicherung anbinden:** Die vorhandenen Sicherungsbausteine
   vor jedem Lauf zu einer nachweislich verwendbaren Immich-DB-Sicherung
   verbinden und deren Referenz dauerhaft am Vorgang speichern. Der
   Administrator muss die externe Wartung ausdrücklich bestätigen:
   Immich-Jobs, Bibliotheksscans und andere mögliche Schreiber müssen während
   Move und Recovery pausiert sein. Der Mapper kann deren Stillstand nicht
   selbst garantieren. Journal- und Sicherungsplatz ebenfalls prüfen.
3. **Produktiven Dateisystemtreiber entwickeln:** Bestehende Ordner sicher
   ansprechen, gegen Pfad-/Identitätswechsel und Alias-Risiken absichern,
   Ziele exklusiv und ohne Überschreiben anlegen. Über Mountgrenzen hinweg
   Kopieren, Dateisystem-Sync und Größen-/Hashprüfung vorsehen; `EXDEV`
   darf keinen unsicheren Rename-Fallback auslösen. Quellen erst nach
   bestätigtem DB-Commit und persistiertem Journal entfernen.
4. **Rechte und Metadaten berücksichtigen:** Neue Dateien sollen die Rechte
   und Vererbung des jeweiligen Zielverzeichnisses übernehmen
   (`target-directory-inherited-v1`); zusätzlicher `users`-Zugriff wird
   nicht eingerichtet. Individuelle Datei-ACLs sind weder am Ziel noch beim
   Rückverschieben garantiert. Immich-Zugriff muss vor Quellentfernung
   geprüft werden; Container-UID/GID allein beweist ihn nicht. Keine
   pauschalen Rechteänderungen oder automatisch eingerichteten privilegierten
   Helfer. Sonstige erforderliche Metadaten dürfen nicht stillschweigend
   verloren gehen; deren Umgang ist vor Freigabe nachzuweisen. Historische
   Vorschauen und Journale behalten ihre ursprüngliche Rechtepolitik.
5. **Produktiven PostgreSQL-Schreibtreiber entwickeln:** Für die getestete
   Immich-Version und das geprüfte Schema eine getrennte, minimal berechtigte
   Schreibidentität vorsehen. `asset.originalPath`, referenzierte
   `asset_file.path`-Einträge und bei Bibliothekswechsel `asset.libraryId`
   pro zusammengehöriger Gruppe atomar und nur bei unveränderten erwarteten
   Ausgangswerten aktualisieren. Eigentümer, Library-Regeln, Constraints und
   Auswirkungen auf Live Photos prüfen. Bei unklarem Commit-Ausgang nicht
   blind erneut schreiben, sondern Recovery verlangen. Direkte DB-Eingriffe
   sind nicht als offiziell unterstützter Immich-Vorgang nachgewiesen.
6. **Recovery und Gesamtabschluss fertigstellen:** Für Abbruch oder Neustart
   in jeder Phase tatsächliche Dateien, Hashes, DB-Werte und Journal abgleichen;
   sichere Fortsetzung bzw. geprüftes Rückverschieben mit No-Overwrite
   ermöglichen. Bei widersprüchlichem oder unklarem Zustand anhalten und
   eine manuelle Klärung anzeigen. DB-Restore und Dateirückführung
   koordinieren. Den Gesamtvorgang erst nach Prüfung sämtlicher Gruppen und
   des finalen Zustands abschließen und die Sperre freigeben. Ein erfolgreiches
   Einzelgruppenjournal reicht dafür nicht.
7. **Admin-API und Oberfläche verbinden:** Autorisierten Start mit frischer
   Bestätigung, verständlichem Fortschritt, Fehlern und Recovery-Bedienung
   bereitstellen. Auf globale Auswirkungen gemeinsam verwendeter Assets,
   Wartung, Sicherung und die Rechteentscheidung hinweisen. Keine Secrets,
   internen Dateisystemidentitäten oder unnötigen Pfade offenlegen.

### Abnahme vor Freigabe

- [ ] Automatisierte Tests für vollständige Moves innerhalb und zwischen
  Bibliotheken, Originale und Sidecars, gemeinsame Assets und Live Photos.
- [ ] Konflikt-, Alias-, Rechte-, Kapazitäts- und Schreibkonkurrenztests;
  vorhandene Ziele dürfen niemals überschrieben werden.
- [ ] Fehler- und Neustarttests an jeder Journal-/Datei-/DB-Grenze,
  einschließlich unbekanntem DB-Commit und vollständiger Recovery.
- [ ] Isolierter Linux-/PostgreSQL-/Immich-Test mit synthetischen Daten,
  überprüfter Sicherung und Restore; NFS-/Mountgrenzen und effektiven
  Immich-Zugriff unter der neuen Rechtepolitik separat realistisch prüfen.
  Keine produktiven Fotos oder Datenbanken als Testdaten verwenden.
- [ ] Getestete Versionen und Deployment-Anleitung dokumentieren; danach
  kontrollierte Betreiberabnahme. Andere oder nicht geprüfte Kombinationen
  bleiben gesperrt.

Zuletzt bestanden Backend- und Frontend-Build sowie 55 gezielte Tests; neun
Linux-spezifische Tests wurden unter Windows übersprungen. Der lokale
Docker-Daemon war nicht erreichbar. Die frühere isolierte Immich-/NAS-Probe
belegt einzelne Kopier- und DB-Schritte, aber weder die vollständige
Cross-Library-Ausführung noch eine produktionsreife Recovery.

### Verbindliche Klarstellung: Medienbackup und Move-Recovery

Nach ausdrücklicher Betreiberbestätigung gilt: Die unabhängige Sicherung
der Bilder bleibt Betreiberaufgabe. Der Mapper erstellt und verlangt keine
zusätzliche Kopie der Originale/Sidecars als Backup und keine Konfiguration
eines Medienbackupziels. Diese Klarstellung ersetzt frühere Planungsannahmen
zum zusätzlichen Datei-Backup-Grundbedarf und dessen Zielkapazität.

Für spätere Moves bleiben eine geprüfte Immich-DB-Sicherung vor dem Lauf,
dauerhaftes Dateijournal und geprüftes Rückverschieben erforderlich.
Ein DB-Restore allein stellt Dateien nicht zurück. Die bestehende
Mapper-ZIP-Sicherung bleibt davon getrennt und unverändert.
Beim Kopierweg Quelle erst nach dauerhaft gespeicherter, per Größe/Hash
geprüfter Zielkopie, passendem DB-Commit und persistiertem Journal entfernen.
No-Overwrite gilt vorwärts und rückwärts. Bei Verlust, veränderten Dateien
oder uneindeutigem Zustand anhalten; die unabhängige Bildersicherung bleibt
die Absicherung gegen Datei-/Datenträgerverlust.

Die angegebenen NAS-Medienverzeichnisse liegen laut Betreiber auf derselben
HDD. Unterschiedliche Mounts dürfen daher keinen zusätzlichen freien Pool
vortäuschen, beweisen aber auch keinen atomaren Rename-Weg. `EXDEV` und
NFS-Exportgrenzen bleiben zu prüfen. Konservativer temporärer Kopierplatz
ist kein Medienbackupbedarf. Die logische Poolzuordnung ist lokal implementiert
(optionale `capacityPoolId` je Root, siehe aktuellen Stand unten);
aus dieser Angabe folgt weder eine Mountänderung noch eine Live-Freigabe.

Die UI zeigt keinen separaten Medienbackupbedarf mehr. `fileBackupBytes`
bleibt als historischer, validierter Vertragswert für alte Entwürfe,
Revisionen und Mapper-Backup/Restore erhalten, ohne zusätzliche
Kapazitätsanforderung. Kapazität für DB-Dump, Journal und deren Aufbewahrung
ist separat nachzuweisen. Die folgenden datierten Abschnitte dokumentieren
teils frühere Zwischenstände; dieser Sicherungsvertrag ist maßgeblich.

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

**Ursprüngliche Validierung:** `node` und `npm` waren nicht im PATH verfügbar;
die Testmuster wurden zunächst nur im Quellcode eingesehen. Die später
ausgeführte Build- und Testbaseline ist unten dokumentiert.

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
| Sidecar-Namen | Immich prüft zuerst die bestehende nicht bearbeitete Sidecar-Referenz, dann `<datei>.<ext>.xmp` und `<datei>.xmp`. [Implementierung](https://github.com/immich-app/immich/blob/v3.3.5/server/src/services/metadata.service.ts), [Dokumentation](https://github.com/immich-app/immich/blob/v3.3.5/docs/docs/features/xmp-sidecars.md) | Beide Varianten, bestehende Referenzen und Konflikte im isolierten Integrationstest untersuchen. |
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
- Die Namen aller **101** Einträge in `kysely_migrations` wurden in einer
  lesenden Sitzung mit den 101 Migrationsdateien im offiziellen
  [Immich-Tag v3.3.5](https://github.com/immich-app/immich/tree/v3.3.5/server/src/schema/migrations)
  verglichen: keine fehlenden oder zusätzlichen Namen. Der Vergleich prüft
  weder Dateiinhalt noch erfolgreiche Ausführung jedes einzelnen Schritts
  oder die tatsächliche Identität des vollständigen Schemas.
- Der PostgreSQL-Container enthält `pg_dump` und `pg_restore`, jeweils
  Version **16.10**. Eine Sicherung oder Wiederherstellung wurde nicht
  ausgeführt; Verfügbarkeit und gleiche Hauptversion allein belegen weder
  Backup-Vollständigkeit noch Wiederherstellbarkeit.

**Lokale Testbaseline:** Node.js **26.13.1** wurde vorübergehend im
Sitzungsspeicher bereitgestellt und anhand der vom Anbieter veröffentlichten
SHA-256-Prüfsumme geprüft. `npm run build` für Frontend und Backend sowie
`node --test backend/test/admin.test.mjs backend/test/backups.test.mjs`
waren erfolgreich: **7 Tests bestanden**. Die Backup-Tests betreffen den
bestehenden Mapper-ZIP-Mechanismus, nicht Immich-PostgreSQL oder NAS-Dateien.
Keine Abhängigkeiten wurden installiert oder Manifeste geändert.

**Weiter offen:** vollständiger Schema-Fingerprint und Prüfung der
Migrationsinhalte, Rechte der vorgesehenen neuen Rollen, Backup-/Restore-Probe, Scan-/Wartungsablauf,
konkrete External-Library-Zuordnung und isolierte Creator-Tests. Der
Live-Preflight ist keine Freigabe für Änderungen an Immich-Datenbank oder
Dateien.

## Phase 1 – Integration und Berechtigungsgrundlage

**Ziel:** Einen sicheren, sichtbar integrierten Funktionsbereich bereitstellen,
noch ohne Datei- oder Immich-Schreiboperationen.

1. Zwei fachlich getrennte Einstiege innerhalb des bestehenden Mappers
   vorsehen: „Alben verschieben“ im geöffneten Album neben Reisebericht und
   Touren unter „Ordnerorganisation“; „Ordner zu Alben“ als eigenständigen,
   nur für Administratoren sichtbaren Einstieg direkt auf dem Hauptbildschirm
   (Albumübersicht). Der Creator wird dort ohne vorausgewählte Album-ID
   geöffnet und konfiguriert, nicht als Unteransicht eines Albums.
   Gemeinsame Backup-/Recovery- und Betriebsstatusfunktionen wiederverwenden.
   Navigation und responsive Layout folgen den bestehenden Svelte-Komponenten.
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
„Ordner zu Alben“ ist vom Hauptbildschirm ohne geöffnetes Album erreichbar,
hat einen eigenen navigierbaren Zustand und eine Rückkehr zur Albumübersicht;
Nicht-Administratoren sehen den Einstieg nicht und können die zugehörigen
Ansichten und APIs auch über direkte Adressen nicht nutzen.
Gleichzeitige Jobs und Neustart während aktivem Job zeigen einen eindeutigen,
nicht erfolgreichen Status. Noch keine produktive Mutation.

**Teilstand:** Die Admin-Ansicht im geöffneten Album zeigt die
lesend über den persönlichen Immich-Key abgefragte Serverversion und markiert
alle organisatorischen Aktionen als noch nicht verfügbar. Die neue Status-API
prüft die aktuelle Administratorrolle serverseitig und verhindert Caching.
Für Immich 3.3.5 wird zusätzlich `api-keys/me` mit dem persönlichen Key
aufgerufen und das Vorhandensein der grundlegenden Rechte `album.read`,
`asset.read` und `library.read` geprüft. Der allgemeine Versionsendpunkt ist
öffentlich und wäre allein kein gültiger Schlüsseltest. Bei anderen
Immich-Versionen wird der Key nicht als geprüft ausgegeben. Diese Leserechte
belegen keine ausreichenden Rechte für spätere Live-Aktionen.
API-Tests decken unangemeldete und normale Benutzer, Admin-Zugriff, fehlenden
Key, fehlende Rechte, ungültige Antworten und Upstream-Fehler ab. Der
gemeinsame Immich-Client bleibt auch für die bisherigen Albumrouten in
Verwendung. Die Admin-UI wurde mit künstlichen Daten bei 390 Pixeln geprüft.
Das Operationsregister speichert ID, Art, Initiator, Status und Zeitpunkte in einer separaten SQLite-
Datei unter `DATA_DIR`. Ein eindeutiger Datenbankindex verhindert mehrere
gleichzeitig ungelöste Einträge, auch über getrennte Datenbankverbindungen.
Ein ungelöster Eintrag bleibt nach Prozessende bestehen; er wird beim Öffnen
nicht automatisch als abgebrochen oder abgeschlossen interpretiert.
Ein Mapper-ZIP-Restore ersetzt dieses separate Register nicht und kann es
daher auch nicht auf den Sicherungsstand zurücksetzen.

Beim Serverstart wird das Register geöffnet. Eine geschützte Admin-API zeigt
den ungelösten Eintrag unabhängig von der Erreichbarkeit von Immich; die
Albumansicht warnt auch nach Neustart davor. Der Status `running` beweist
nicht, dass ein Prozess noch läuft, und wird nicht automatisch umgedeutet.

Ein ungelöster Eintrag blockiert einen Mapper-ZIP-Restore serverseitig.
Während eines Imports verhindert eine SQLite-Schreibtransaktion im Register
neue Operationsreservierungen, auch über eine zweite Verbindung. Fehler beim
Lesen des Registers blockieren den Import ebenfalls. Diese Sperre wird nach
Import oder Fehler freigegeben; nach Prozessende gibt SQLite sie frei und der
bestehende Mapper-Restore-Wiederanlauf erfolgt vor dem Öffnen des Registers.
Der Import ersetzt das Register nicht. Die Mapper-ZIP-Sicherung enthält das
Register weiterhin nicht.

Die Importoberfläche zeigt den Status und deaktiviert den Import bei offenem
Vorgang oder fehlgeschlagener Statusprüfung. Vor dem Hochladen wird der
Status erneut abgefragt; der Server weist bereits bekannte Konflikte vor dem
Einlesen des Uploads zurück. Die erneute Prüfung mit Sperre beim eigentlichen
Restore bleibt erforderlich, weil sich der Status während des Uploads ändern
kann.

Bei ungelöstem Eintrag blockiert die API reguläre Mapper-Schreibanfragen,
neue Mapper-Sicherungen und Album- sowie Thumbnail-GET-/HEAD-Routen, die
intern Albummetadaten schreiben können. Anmeldung, Status und vorhandene
Sicherungen bleiben erreichbar. Diese Albumrouten zählen während ihrer
Bearbeitung außerdem als aktive Schreibvorgänge für den Backup-Lock.
Die Einstellungen zeigen den offenen Vorgang auch dann, wenn die Albumansicht
wegen dieser Sperre nicht geöffnet werden kann.

Für einen späteren Jobstart gibt es eine interne Reservierung über den
Backup-Manager: Sie lehnt laufende Mapper-Schreibanfragen und Sicherungen ab
und trägt den Vorgang synchron ein, bevor neue Anfragen zugelassen werden.
Diese Koordination gilt nur innerhalb eines Serverprozesses und ist noch mit
keinem Jobstart verbunden; ein direkter Aufruf des Registers umgeht sie.
Vor produktiver Nutzung müssen alle Startpfade zwingend darüber laufen,
Abbruchfälle und der Mehrprozessbetrieb geklärt werden.

Das Register ist **noch kein vollständiges Move-Journal und keine umfassende
Wartungssperre**. Ein isolierter Dateischritt-Baustein ist nachfolgend
beschrieben. Externe
Immich-Prozesse werden nicht angehalten.
Die Zustandswechsel sind interne
Bausteine und weder als Benutzeraktion noch für produktive Jobs freigegeben.
Vor deren Nutzung müssen unter anderem Wiederanlauf, belegbare Abschluss- und
Rücksetzkriterien, koordinierte Schreibsperren, Immich-Wartung und die
Sicherung und Verlust des separaten Registers gelöst werden. Ein leeres oder
neu angelegtes Register belegt nicht, dass die Umgebung sicher ist. Ein Zugriff mehrerer
Prozesse setzt ein Dateisystem mit funktionierenden SQLite-Sperren voraus;
dies wurde für den NAS-Betrieb noch nicht nachgewiesen. Paralleler Betrieb
mehrerer Mapper-Server und deren Neustartkoordination sind nicht freigegeben.
DB-Preflight und
vollständige operationsabhängige Berechtigungsprüfung fehlen ebenfalls.
Phase 1 ist daher nicht abgeschlossen.

## Phase 2 – Journal, Wartung und Wiederherstellungsgrundlage

**Ziel:** Fehlerzustände und Rollback-Verhalten vor der Move-Engine implementieren
und testen.

**Isolierte Vorprobe:** In einem kurzlebigen PostgreSQL-16.10-Container mit
synthetischen Tabellen, ohne Netzwerk und ohne produktive Mounts, wurde ein
Custom-Dump erstellt und in eine zweite temporäre Datenbank zurückgespielt.
Geprüft wurden künstliche Asset- und Sidecar-Pfade vor und nach Restore. Das
belegt weder die Wiederherstellung eines echten Immich-Dumps noch die
Wiederherstellung von Dateien oder Berechtigungen.

**Erweiterte isolierte Probe:** Mit den lokal vorhandenen Images von
Immich 3.3.5, PostgreSQL 16 und Redis wurde auf dem NAS ein eigenes internes
Docker-Netz mit kurzlebigen Testcontainern und ausschließlich künstlichen
Daten gestartet. Nach 101 automatisch ausgeführten Immich-Migrationen wurde
der Testserver angehalten, die Testdatenbank als Custom-Dump gesichert und
in eine zweite Testdatenbank zurückgespielt. `pg_restore --exit-on-error`,
die Anzahl der Migrationen und zwei künstliche Pfadwerte wurden geprüft.
Container und Netzwerk wurden anschließend entfernt; es gab keine produktiven
Mounts, veröffentlichten Ports oder Zugriffe auf die produktive Datenbank.

Ein zusätzlicher byteweiser Vergleich der Schema-Dumps **schlug fehl**: Zwei
Triggerbedingungen hatten nach Restore eine andere Klammerung von OR-Ausdrücken.
Ein solcher Textvergleich ist daher kein geeigneter Schema-Fingerprint; eine
semantische Prüfung und ein Vergleich mit dem unterstützten Referenzschema
stehen weiterhin aus. Die Probe belegt weder einen Restore produktiver Daten
noch Dateiwiederherstellung, vollständige Datenintegrität, minimale Rechte
oder den koordinierten Backup-/Restore-Ablauf.

**Rollen- und Datenprobe:** Eine weitere isolierte Ausführung legte im
migrierten Testschema künstliche Benutzer-, Asset- und Sidecar-Zeilen an.
Eine separat angemeldete Testrolle mit spaltenbegrenzten Rechten änderte die
Asset- und Sidecar-Pfade sowie die Library-ID in einer Transaktion. Eine
Fremdschlüsselverletzung und eine Checksum-Kollision beim Library-Wechsel
setzten jeweils eine vorherige Sidecar-Änderung derselben Transaktion zurück.
In einem weiteren Test wurde derselbe separat angemeldete synthetische
PostgreSQL-Client während einer offenen Transaktion nach den Updates und
vor dem Commit mit `SIGKILL` beendet. Nach Schließen der Serversitzung
waren die drei ursprünglichen Werte weiterhin vorhanden. Dieser Test prüft
keinen Verlust der Commit-Antwort und keine Verbindung zum Mapper-Journal.
INSERT,
DELETE, DDL, Rollenerstellung, unzulässige Spaltenzugriffe und der Wechsel zur
privilegierten Testrolle wurden verweigert. Ein vor dem Verschieben
erstellter Dump wurde anschließend in eine zweite Datenbank zurückgespielt;
geprüft wurden die künstlichen Asset- und Sidecar-Pfadwerte und die Library-ID.
Zwei künstliche Dateien auf einem eigenen tmpfs wurden vor den Datenbank-Updates
verschoben und später manuell zurückbewegt; ihre Inhalte stimmten wieder mit
den zuvor erstellten Kopien überein und passten zu den zurückgespielten Pfaden.
Dies ist eine vereinfachte Simulation ohne Move-Engine, dauerhaftes Journal,
automatischen Wiederanlauf oder volumenübergreifenden Move und kein Nachweis
des produktiven gemeinsamen Wiederherstellungsverfahrens.
Das zeigt nur die getesteten Einzeloperationen; benötigte Vorprüfungen,
weitere Library- und Triggerfälle und Backup-/Restore-Rechte sind nicht
vollständig geprüft. Der Dump verwendet `--no-owner --no-acl` und testet
deshalb insbesondere keine Wiederherstellung von Besitzern oder Rechten.

Die optionale Probe `MAPPER_IMMICH_JOURNAL_PROBE=1` verbindet das SQLite-
Operationsjournal und eine künstliche Datei in einem temporären tmpfs mit
der synthetischen PostgreSQL-Testdatenbank. Der Testprozess protokolliert
und benennt die Datei um, bestätigt den Dateischritt und trägt eine
Datenbankabsicht ein. Nach Journalabsicht, nach einem erfolgreich
beantworteten Commit und nach Journalbestätigung wird er jeweils mit
`SIGKILL` beendet. Ein neuer Prozess öffnet das Journal und vergleicht
Datei-Fingerabdruck, Schrittfolge und drei Datenbankwerte mit den erfassten
Absichten; ein Operationsabschluss bleibt gesperrt. Die Datei wird nur für
den nächsten Testlauf manuell zurückbenannt; der Sidecar wird lediglich als
Datenbankwert simuliert. Vorher ist der Backend-Build nötig. Die Probe
simuliert keinen Verlust einer Commit-Antwort, keinen PostgreSQL- oder
Host-Absturz und keine NFS-Dateibewegung oder Recovery.

Die reproduzierbare Probe liegt unter
[`backend/test/isolated-immich-postgres.sh`](../backend/test/isolated-immich-postgres.sh).
Sie wird auf einem Linux-Docker-Host mit `sh backend/test/isolated-immich-postgres.sh`
gestartet und benötigt die drei im Skript festgelegten lokalen Image-IDs,
Docker sowie ausreichend RAM für die begrenzten Testcontainer. Sie lädt keine
Images und bindet keine Hostdaten ein. Normales Ende und ein künstlicher
Fehler nach dem Start der Container und nach dem künstlichen Dateimove wurden
auf Bereinigung geprüft. Letzterer testet nur die Entsorgung der Testumgebung,
nicht die Wiederaufnahme des Moves. Bei
gewaltsamem Abbruch oder Ausfall des Docker-Daemons kann die Bereinigung
ausbleiben; die ausgegebene Testkennung identifiziert dann ausschließlich
die zu überprüfenden Testressourcen.

**Rechtekonzept zur Prüfung, noch nicht eingerichtet:**

- Die Mover-Laufzeitrolle erhält keine Superuser-, Eigentümer-, DDL-, DELETE-
  oder Rollenerstellungsrechte und kann keine privilegierte Rolle übernehmen.
  Sie bekommt nur das benötigte `CONNECT`/Schema-`USAGE`, Lesezugriffe auf die
  für Vorprüfung und Move tatsächlich benötigten Daten und spaltenbegrenzte
  Updates auf `asset.originalPath`, `asset.libraryId` und `asset_file.path`.
  Abfragen zu Kollisionen, Eigentümern, Status, Live-Photos, Sidecars und
  Libraries bestimmen die genauen Lesespalten; Trigger- und Constraint-Verhalten
  muss mit dieser Rolle im isolierten Immich-Schema getestet werden.
- Eine separate Backup-Identität benötigt die für einen vollständigen Dump
  tatsächlich erforderlichen Leserechte über das gesamte Immich-Schema,
  nicht nur die drei Mover-Tabellen. Restore benötigt gesonderte Rechte auf
  dem Wiederherstellungsziel. Diese Rechte dürfen nicht automatisch der
  Mover-Rolle übertragen werden; ein Restore erfolgt als gesonderter,
  bestätigter Wartungsvorgang.
- Secrets werden über das bestehende serverseitige Deployment-Secret-Muster
  bereitgestellt; ein persönlicher Immich-API-Key ersetzt keine PostgreSQL-
  Authentifizierung. Der Betreiber hat integriertes Backup und einen
  ausdrücklich bestätigten Restore im Mapper gewählt. Die getrennten
  Identitäten und der gemeinsame Wiederherstellungsablauf für Datenbank und
  Dateien bleiben Pflicht und müssen im isolierten Testbetrieb nachgewiesen
  werden. Der Mapper erhält dadurch keinen Docker-Socket und verwendet keine
  produktive Superuser-Rolle.
- Vor Freigabe müssen Positivtests für alle benötigten Lese-/Update-Schritte
  sowie Negativtests für INSERT, DELETE, DDL, unzulässige Spalten und
  Rollenwechsel bestehen. Die Rechte müssen auch nach einem Immich-Upgrade
  anhand des versionierten Schemas neu geprüft werden.

**Werkzeugprüfung:** Die Admin-Ansicht kann die Versionen von `pg_dump` und
`pg_restore` im Mapper-Prozess abfragen. Die Prüfung verwendet nur
`--version`, keine Shell und keine Datenbankverbindung; fehlende Programme
werden angezeigt und andere Ausführungs- oder Formatfehler als Fehler
behandelt. Das bestehende Runtime-Image installiert diese Programme noch
nicht. Versionskompatibilität mit der Ziel-Datenbank, Zugang, Rechte, Backup,
Restore und Dateiwiederherstellung sind nicht geprüft und bleiben gesperrt.
Die Auswahl und Bereitstellung passender Client-Werkzeuge muss vor einer
Live-Implementierung mit dem unterstützten PostgreSQL-Server getestet werden.

**Dateischritt-Journal, isolierter Baustein:** Das Operationsregister speichert
pro Schritt eine stabile ID, Asset und Album-IDs, Dateityp, Bewegungsrichtung,
Quell-/Zielpfad, Library-IDs, Dateigröße und SHA-256 sowie die Zustände
`intent`, `confirmed` oder `not_applied`. Pro Operation kann nur ein
ungeklärter Dateischritt bestehen. Eine identische Wiederholung mit derselben
ID liefert den bestehenden Eintrag; abweichende Inhalte werden abgewiesen.
Die Absicht wird in einer SQLite-Transaktion persistiert. Sobald Dateischritte
existieren, verweigert das Register jeden Operationsabschluss, auch wenn
alle Schritte bestätigt sind: Die erforderliche vollständige Abschlussprüfung
ist noch nicht implementiert. `not_applied`
ist nur im Recovery-Zustand zulässig; widersprüchliche Ergebnisse werden
abgelehnt. Reihenfolge und ungeklärter Zustand überstehen einen Prozessabbruch.
Ein vorhandenes Operationsregister wird um die Dateischritttabelle erweitert.
Eine wiederholte Anforderung desselben Recovery- beziehungsweise
Abschlusszustands ist ebenfalls idempotent; ein widersprüchlicher
Abschlusszustand bleibt verboten. Die Abschlusswiederholung ist nur bei
Vorgängen ohne Dateischritte möglich.
Ein Fehlercode kann zusammen mit dem Wechsel der Operation nach
`recovery_required` in derselben Transaktion gespeichert werden. Er bleibt
auch nach der Klärung des Dateischritts erhalten; unstrukturierte
Fehlermeldungen oder Secrets werden dabei nicht gespeichert. Ein injizierter
Fehler beim Zustandswechsel prüft, dass auch der Fehlercode zurückgerollt
wird. Tests mit künstlichen Dateien beenden einen Prozess vor und nach dem
Journalieren, nach einem isolierten Rename und nach der Bestätigung und
prüfen anschließend den jeweiligen Journal- und Dateizustand. Ein abrupter
Abbruch setzt den Operationsstatus dabei nicht automatisch auf Recovery;
`running` bleibt ungeklärt.

**Einordnung von Dateibeobachtungen:** Ein weiterer isolierter
Berechnungsbaustein vergleicht übergebene Beobachtungen zu Quelle und Ziel
mit der Größe und SHA-256 des Journaleintrags. Er unterscheidet passend,
abweichend, nicht vorhanden, nicht regulär und nicht lesbar sowie die
Konstellationen nur Quelle, nur Ziel, beide, keine oder unklar. Eine
Betrachtung des einzelnen Schritts kann dem Journalzustand widersprechen;
bei `intent` und mehrdeutigen Beobachtungen bleibt der Vergleich unbestimmt.
Insbesondere sind zwei passende Dateien, fehlende Dateien, abweichende
Inhalte und Lesefehler keine automatische Recovery-Entscheidung.

Der Baustein liest selbst **keine Dateien**, vertraut den gelieferten
Beobachtungen und prüft keine späteren Schritte. Ein Widerspruch kann durch
einen späteren gültigen Rückschritt erklärbar sein; eine scheinbar passende
Einzelbeobachtung belegt weder das Gesamtergebnis noch die Identität eines
Schritts oder einen sicheren Move. Für eine reale Verwendung sind unter
anderem autorisierte Pfade, Symlink-/Mount-Schutz, sichere und konsistente
Dateibeobachtung, Abgleich aller Journal- und DB-Schritte sowie Schutz gegen
gleichzeitige Änderungen nötig. Es gibt keine API, keine UI und keine
automatische Änderung des Journals oder der Dateien durch diesen Baustein.

**Einordnung von Datenbankbeobachtungen:** Ein separater Rechenbaustein
vergleicht vollständig übergebene Vorher-/Nachher-Werte der unterstützten
Felder `asset.originalPath`, `asset.libraryId` und `asset_file.path` mit
beobachteten Werten. Er unterscheidet Vorher, Nachher, unverändert,
gemischt, abweichend und nicht verfügbar; fehlende oder unlesbare Zeilen
werden nicht als Erfolg interpretiert. Unvollständige, doppelte, unbekannte
oder ungültige Eingaben werden abgelehnt.

Ein ergänzender Vergleich ordnet diese Beobachtung dem Zustand eines
einzelnen Journalschritts zu: Für bestätigte beziehungsweise als nicht
angewandt markierte Schritte werden reine Nachher- beziehungsweise
Vorher-Werte als passend, der jeweils umgekehrte Befund als widersprüchlich
gekennzeichnet. Bei einer offenen Absicht und bei unveränderten,
gemischten, abweichenden oder nicht verfügbaren Werten bleibt das Ergebnis
unbestimmt. Das ist nur eine lokale Konsistenzklassifikation, keine
Entscheidung über Wiederaufnahme oder Abschluss und kein Abgleich mit
anderen Datei- oder Datenbankschritten.

Ein weiterer reiner Baustein ordnet vollständig übergebene Datei- und
Datenbankbeobachtungen genau einem Schritt derselben Operations-Journalfolge
zu und gibt die einzelnen Klassifikationen in Journalreihenfolge aus.
Fehlende, doppelte, unbekannte oder vermischte Schritte werden abgelehnt;
gleiche Schrittkennungen unterschiedlicher Arten bleiben unterscheidbar.
Er liest weder Dateien noch Datenbank und ändert keinen Zustand. Spätere
Schritte können dieselben Pfade oder Felder erneut ändern; eine einzelne
Klassifikation ist deshalb kein Urteil über den Gesamtzustand. Die
synthetische PostgreSQL-Journalprobe prüft auch diesen Abgleich nach drei
Prozessabbrüchen.

Der Baustein liest selbst **keine Datenbank**, garantiert keine konsistente
Transaktion und kennt weder Triggeränderungen noch den DB-Commitverlauf.
Auch ein übereinstimmendes Ergebnis beweist daher keinen Commit oder Restore.
Es fehlt insbesondere ein geschützter, transaktionskonsistenter Aufrufer;
der Baustein darf keinen
Operationsabschluss freigeben. Die zugehörigen Tests verwenden künstliche
Werte; die optionale synthetische PostgreSQL-Journalprobe verwendet
zusätzlich echte Werte aus einer isolierten Immich-Testdatenbank.

**Datenbankschritt-Journal, isolierter Baustein:** Ein Datensatz speichert
vor einer späteren externen Datenbanktransaktion deren stabile ID, Richtung
und die erlaubten Feldänderungen mit Vorher-/Nachher-Werten. Ein SQLite-
Commit speichert die vollständige Absicht atomar; doppelte Felder, unbekannte
Spalten und ungültige Werte werden abgewiesen. Identische Wiederholungen
sind auch bei anderer Reihenfolge der Felder idempotent. Dateischritt und
Datenbankschritt können nicht gleichzeitig ungeklärt sein, auch nicht bei
unterschiedlichen Registerverbindungen. Ein Fehlercode und der Übergang zu
`recovery_required` werden gemeinsam gespeichert. Eine Auflösung als
`confirmed` oder `not_applied` ist eine Behauptung des internen Aufrufers,
kein Nachweis eines PostgreSQL-Commits; `not_applied` ist nur im Recovery-
Zustand zulässig. Solange überhaupt Dateischritte **oder** Datenbankschritte
existieren, ist der Operationsabschluss grundsätzlich gesperrt.

Ein synthetischer Test mit einer separaten SQLite-Datenbank simuliert
Prozessende nach Absicht, vor Commit, nach Commit und nach Journalbestätigung.
Nach erfolgreichem Commit und vor Bestätigung bleibt die Journalabsicht
ungeklärt; der tatsächliche Zustand muss später anhand konsistenter
DB-Abfragen geprüft werden. Dies testet keine PostgreSQL-Transaktion oder
die vollständige Wiederherstellung.

**Gemeinsame Reihenfolge der Absichten:** Neue Datei- und Datenbankschritte
erhalten zusätzlich einen gemeinsamen Reihenfolgeneintrag, der in derselben
SQLite-Transaktion wie die jeweilige Absicht gespeichert wird. Die Abfrage
liefert die Absichten in dieser Reihenfolge zusammen mit ihrem aktuellen
Schrittzustand in einem konsistenten Register-Lesesnapshot. Identische
Wiederholungen erzeugen keinen zusätzlichen Eintrag. Fehlende, verwaiste
oder einer anderen Operation zugeordnete Einträge blockieren die Abfrage
und weitere Schrittabsichten. Alte Registereinträge ohne gemeinsame
Reihenfolge bleiben einzeln lesbar, werden aber nicht anhand von Zeitstempeln
nachsortiert; auch sie blockieren weitere Absichten und den Abschluss.
Tests prüfen unter anderem gemischte Schritte, getrennte Verbindungen,
Prozessende und Fehler beim Speichern des Reihenfolgeneintrags.

Die Reihenfolge beschreibt nur die **Journalabsichten**, nicht den genauen
zeitlichen Ablauf von Bestätigung, Fehlern oder tatsächlichen Datei- und
DB-Änderungen. Sie beweist weder einen Commit noch ein vollständiges
Rollback. Prüfungen aller Trigger und der
zusammenhängenden Historie sowie eine echte Wiederherstellungslogik fehlen
weiterhin.

**Datei-Fingerabdruck, isolierter Baustein:** Ein bereits sicher geöffneter
Dateideskriptor kann stückweise und ohne Änderung seiner Dateiposition auf
Größe und SHA-256 geprüft werden, auch bei leeren Dateien. Vor und nach dem
Lesen werden Dateiidentität, Größe sowie Änderungszeitpunkte verglichen;
erkannte Änderungen, zu große Dateien, Lese- und Abbruchfehler führen zu
einem Fehler statt einer scheinbar gültigen Beobachtung. Die Ergebnisse sind
mit der bestehenden Dateievidenz-Klassifikation verwendbar. Der Baustein
öffnet keine Pfade, prüft keine Verzeichniszuordnung und gibt keine
Recovery- oder Move-Freigabe. Insbesondere belegt ein stabiler Deskriptor
nicht, dass ein Pfad weiterhin auf dieselbe Datei zeigt, oder dass nach der
Prüfung keine Änderung erfolgt. Der spätere Aufrufer muss Pfade sicher
öffnen, ihre Identität erneut prüfen und externe Schreibzugriffe zuverlässig
sperren. Der Metadatenvergleich erkennt nicht notwendigerweise jede Änderung:
Zeitstempel können auf manchen Dateisystemen zu grob sein oder manipuliert
werden. Ein Fingerabdruck ohne wirksame Sperre ist daher kein Nachweis eines
konsistenten Dateistands. Lesen kann die Zugriffszeit der Datei verändern.
In einem isolierten Linux-Test wurde eine synthetische Überschreibung zunächst
nicht anhand der vorher/nachher gelesenen Metadaten erkannt. Der Test setzt
für die reproduzierbare Prüfung der Fehlerbehandlung anschließend einen
abweichenden Änderungszeitpunkt; das ist kein Beleg dafür, dass gewöhnliche
parallele Änderungen zuverlässig erkannt werden.

**Backup-Absicht und -Zuordnung, isolierter Baustein:** Ein Move-Vorgang
kann vor seinem ersten Datei- oder Datenbankschritt eine dauerhafte Absicht
mit eindeutiger zufälliger Archiv-ID registrieren. Die offene Absicht
blockiert Datei- und Datenbankschritte. Eine interne Referenz mit Größe,
SHA-256 und Registrierungszeit wird zusammen mit der Bestätigung der Absicht
atomar gespeichert. Ein Fehlercode und der Übergang zu `recovery_required`
werden ebenfalls gemeinsam gespeichert; ein fehlgeschlagener Versuch
blockiert weitere Schritte. Der Abschluss eines Vorgangs mit Backup-Versuch
bleibt bis zur Implementierung vollständiger Abschluss-/Bereinigungsregeln
gesperrt. Identische Wiederholungen sind idempotent; widersprüchliche oder
nachträgliche Absichten und Zuordnungen werden abgewiesen. Ein Archiv kann
nicht mehreren Vorgängen zugeordnet werden. Ältere Register bleiben ohne
erfundene Absicht oder Referenz lesbar. Tests decken Fehler bei Absicht,
Referenz und Zustandswechsel sowie Neustart und mehrere Verbindungen ab.
Mit künstlichen Dateien werden Prozessabbrüche nach Absicht, Teilschreiben,
vollständigem Schreiben und Referenzregistrierung simuliert; ohne Referenz
bleibt die Absicht jeweils offen. Diese Tests belegen keine
Stromausfallsicherheit oder vollständige Wiederherstellung.

**Betreiberentscheidung:** Künftige Immich-Datenbankbackups erhalten einen
eigenen Unterordner im bestehenden Mapper-Sicherungsordner und werden mit
der bestehenden Mapper-Backup-Passphrase verschlüsselt. Sie bleiben von
Mapper-ZIPs und deren Aufbewahrung getrennt. Es wurde keine produktive
Sicherung, kein Mount und kein Deployment freigegeben; PostgreSQL-Zugang und
Wiederherstellungsrechte sind gesondert zu konfigurieren und zu prüfen.

Die Referenz ist ausschließlich eine **Behauptung des internen Aufrufers**:
Sie belegt für sich weder Dateiintegrität noch DB-Zugehörigkeit oder
Wiederherstellbarkeit und erlaubt keinen Move oder Restore. Es gibt noch
keinen PostgreSQL-Dump-Aufruf, keine Bereinigung oder Lösch-/
Aufbewahrungsregeln und keine Anbindung an UI oder Ausführung.
Die bestehende Journal-API erzwingt die
Absicht bisher nicht für Vorgänge ohne Backup-Versuch; ein späterer Jobstart
muss ein überprüftes Backup vor jeglichem externen Schreibschritt
verpflichtend nachweisen. Ein nach Neustart offener oder fehlgeschlagener
Versuch darf nicht automatisch als gelöscht oder erfolgreich gelten.
Die geschützte Status-API gibt für einen ungelösten Move den Backup-Zustand
aus einem gemeinsamen Register-Lesesnapshot aus; Albumansicht und Mapper-
Importbereich zeigen ihn ohne Archivpfad oder Geheimnisse an. Die Anzeige
ermöglicht keine Backup- oder Recovery-Aktion.

Ein separater Integritätsbaustein kann für einen vom Aufrufer bereits sicher
geöffneten Dateideskriptor Größe und SHA-256 stückweise nachprüfen. Er
verlangt eine reguläre Datei, verwirft Leseabbrüche und erkannte Änderungen
während des Lesens und lässt Deskriptor und dessen Dateiposition unverändert.
Tests verwenden ausschließlich künstliche Dateien und injizieren Änderungen,
Verkürzung und Abbruch während der Prüfung.

Der Baustein öffnet selbst keine Pfade und sichert nicht die Identität des
Pfadnamens, Symlink-/Mount-Grenzen oder exklusiven Zugriff. Lesezugriffe
können die Zugriffszeit ändern. Ein passender Hash beweist weder ein gültiges
PostgreSQL-Archiv noch dessen Datenbankzugehörigkeit, Vollständigkeit oder
Wiederherstellbarkeit; für die spätere Verwendung sind geschütztes Öffnen,
Kontrolle gleichzeitiger Änderungen und ein gesonderter Restore-Nachweis
erforderlich. Die Prüfung ist bisher nicht an die Backup-Zuordnung oder
einen Ausführungs- beziehungsweise Restorepfad angeschlossen.

**Verschlüsselte Ablage, isolierter Baustein:** Ein Linux-interner Ablauf
kann künstliche Eingabedaten in ein bereits vom Aufrufer sicher geöffnetes,
vertrauenswürdiges Verzeichnis streamen. Er registriert zuerst die
Backup-Absicht, legt eine exklusiv erzeugte Datei mit Rechten höchstens
`0600` an und verschlüsselt ohne unverschlüsselte Zwischendatei mit der
bestehenden Passphrase. Das Format hat eine eigene Kennung und verwendet
die vorhandenen kryptografischen Grundfunktionen, ist aber keine Mapper-ZIP.
Nach Ende des Streams muss der Aufrufer den erfolgreichen Quellprozess
bestätigen; danach folgen Dateisynchronisierung, nicht überschreibende
Veröffentlichung per Hardlink, Verzeichnissynchronisierung, Prüfung von
Dateiidentität, SHA-256 und GCM-Authentisierung sowie die atomare
Referenzregistrierung. Fehler setzen den Vorgang auf Recovery und erhalten
zuordenbare Dateien; automatische Bereinigung fehlt.

Der Ablagebaustein ist nicht an Server, Oberfläche oder den produktiven
Ablauf angeschlossen. Ein separater Verzeichnisbaustein kann den
gewählten Unterordner `immich-postgres` unter einer vertrauenswürdigen
Mapper-Backup-Wurzel öffnen oder privat anlegen; er prüft Eigentümer, Rechte,
Symlink- und Mount-Grenzen. Die Wurzel einschließlich ihrer Vorfahren
bleibt vertrauenswürdige Betreiberkonfiguration.

Ein separater Prozessbaustein startet `pg_dump` ohne Shell, mit Custom-Format,
ohne Eigentümer-/ACL-Übernahme und ohne Passwortabfrage. Er übernimmt nicht
die bestehende Prozessumgebung, sondern setzt benötigte libpq-Parameter
explizit; ein Passwortdateipfad ersetzt ein Passwort in Argumenten oder
Umgebung. Unterstützt werden ein vertrauenswürdig bereitgestellter lokaler
Unix-Socket oder TLS mit Zertifikatsprüfung. Ausgabestream und tatsächlicher
Exit-Status werden getrennt überwacht; Stop räumt den Kindprozess auf.
Tests mit synthetischen Kindprozessen prüfen insbesondere nichtleere
Ausgabe mit anschließendem Fehler, fehlendes Programm und Abbruch.
Der Baustein ist nicht mit der produktiven Konfiguration verbunden; Inhalt
der Fehlerausgabe wird nicht gespeichert, der Exit-/Signalstatus jedoch
ausdrücklich gemeldet.

Der Aufrufer muss den
Quellprozess tatsächlich auf Erfolg und vollständiges Ende prüfen und
bei Fehler oder Abbruch beenden. Ein interner, noch nicht an den Server
angeschlossener Orchestrierungsbaustein verbindet hierfür Dump und Ablage;
bei fehlgeschlagener Prozessbereinigung markiert er den Vorgang für
Recovery, auch wenn bereits eine Referenz registriert wurde. Fehler der
Ablage und der Bereinigung bleiben gemeinsam sichtbar. Der spätere
Aufrufer muss Dateideskriptoren und Backup-Verzeichnis sicher bereitstellen,
Zugriffe koordinieren und das finale Archiv später erneut authentifizieren. Die
Prüfung erzeugt keine Zusage über Datenbankinhalt, Dump-Vollständigkeit,
Schema oder Restore. Verzeichnis-/Hardlink-/Sync-Semantik des späteren
NAS-Dateisystems und Schutz gegen gleichzeitige Änderungen müssen separat
nachgewiesen werden. Isolierte Linux-Tests mit künstlichen Daten decken
unter anderem Namenskollisionen, Fehler beim Quellabschluss, Sync,
Referenzregistrierung und Prozessenden zwischen den Ablageschritten ab.
Ein isolierter Test verbindet die Ablage mit einem synthetischen
Kindprozess; dabei wird ein nicht erfolgreicher Exit nach Datenlieferung
nicht als Backup registriert. Ein weiterer reproduzierbarer Test
(`backend/test/isolated-postgres-encrypted.sh`, nach Backend-Build auf
einem Docker-Linux-Host mit den angegebenen lokal vorhandenen Images)
verwendet echtes PostgreSQL 16: ein synthetischer Custom-Dump wird über den
Prozessbaustein verschlüsselt abgelegt, anhand der Journalreferenz
authentifiziert, im Speicher entschlüsselt und mit `pg_restore` in eine
zweite synthetische Datenbank zurückgespielt. Ein Tabellenwert wird danach
verglichen. Die generische PostgreSQL-Probe authentifiziert lokale
Verbindungen mittels SCRAM und einer künstlichen Passwortdatei. Der Container
hat kein Netzwerk, keine produktiven Mounts oder
Ports; PostgreSQL-Daten und Backup liegen im temporären Dateisystem. Der
Test verwendet eine künstliche privilegierte Rolle und belegt weder
minimale Rechte noch eine produktive Recovery. Mit
`MAPPER_IMMICH_ENCRYPTED_PROBE=1 sh backend/test/isolated-immich-postgres.sh`
wurde derselbe Ablauf zusätzlich gegen ein frisch migriertes, synthetisches
Immich-3.3.5-Schema geprüft: Die Rücksicherung enthält 101 Migrationen und
die geprüften künstlichen Asset-, Library- und Sidecarreferenzen. Dies ist
keine vollständige Datenbankgleichheitsprüfung und kein Nachweis für die
konkrete Zielinstallation. Die Probe verschiebt zusätzlich ein künstliches
Original und sein Sidecar samt DB-Pfaden und führt die Dateien nach dem
Restore in eine zweite Testdatenbank wieder zurück; Inhalte und
DB-Referenzen werden verglichen. Dies ist ein manuell gesteuerter Test,
keine implementierte journalgesteuerte oder produktive Recovery. Ein
synthetischer Linux-Kindprozess prüft auch die erzwungene Beendigung nach
ignoriertem SIGTERM.

Für den Immich-Test wurde der Dump mit einer eigenen künstlichen
Nicht-Superuser-Rolle erstellt: explizites `CONNECT`, Schema-`USAGE` und
`SELECT` auf vorhandene Tabellen und Sequenzen, ohne Datenbank-`CREATE` oder
`TEMPORARY`, ohne `pg_read_all_data` und ohne festgestellte
Tabellenschreibrechte; ein tatsächliches Asset-Update wurde abgewiesen.
Der Restore verwendete eine andere, privilegierte Testidentität. Der Test
deckt nur das synthetische Schema und dessen vorhandene Daten ab, nicht
alle denkbaren Immich-Erweiterungen, künftige Schemaänderungen oder die
Authentisierung der Zielinstallation. Ergänzend enthält die synthetische
Datenbank ein künstliches PostgreSQL-Large-Object: Ohne dessen individuelles
Leserecht schlägt `pg_dump` fehl; der interne Backupablauf registriert dann
keine Backupreferenz oder fertige Archivdatei und markiert Recovery. Nach
synthetischem `SELECT`-Grant auf dieses Objekt wurde der verschlüsselte Dump
erstellt und dessen Inhalt in der separaten Testdatenbank wiederhergestellt.
Dies beweist weder, dass die Zielinstallation Large Objects enthält, noch
die erforderlichen Rechte für sämtliche Objekte oder zukünftige Daten. Die
Rechte und Vollständigkeit müssen dort vor einer Freigabe gesondert
nachgewiesen werden.

**Lesende Bereitstellungsprüfung:** Nach Freigabe des Betreibers wurden nur
Container-, Netzwerk- und Mount-Metadaten betrachtet, keine Zugangsdaten,
persönlichen Dateien oder Datenbankinhalte. Mapper und PostgreSQL laufen
auf demselben Docker-Host im selben Docker-Netz und mit derselben konfigurierten
UID/GID. Das Netz ist kein Docker-`internal`-Netz; für den DB-Container
ist kein Host-Port veröffentlicht. Ein gemeinsamer PostgreSQL-Socket-Mount
ist nicht eingerichtet. Der Mapper nutzt bereits einen lesend eingebundenen
Backup-Passphrase-Secret-Pfad. Ob PostgreSQL TLS anbietet, wurde nicht
geprüft.

Ein zusätzlicher netzwerkisolierter Test
(`backend/test/isolated-postgres-socket.sh`) erstellte ausschließlich zwei
temporäre, eigens markierte Docker-Volumes für den synthetischen
PostgreSQL-Socket und eine künstliche Passwortdatei. Ein nicht privilegierter
Client konnte darüber mit lesend eingebundenem Volume und einer gesondert
lesend eingebundenen synthetischen Passwortdatei einen echten Test-Dump starten. Ohne Passwort,
mit falschem Passwort und mit zu weit freigegebener Passwortdatei scheiterte
der Dump. Der Test verwendet SCRAM für lokale Verbindungen; Container und
beide Testvolumes wurden danach entfernt. Dies belegt weder die
Konfiguration, Socket-Rechte oder Passwortauthentisierung der
Zielinstallation noch deren Eignung. Ein eventuell später verwendeter
Socket-Mount darf nicht das PostgreSQL-Datenverzeichnis freigeben.

**Verbindungsentscheidung:** Der Betreiber hat einen dedizierten lokalen
Unix-Socket als geplanten PostgreSQL-Zugangsweg gewählt. Dafür sind später
ein eigenes Socket-Volume oder -Verzeichnis, ein lesender Mapper-Mount,
passende Socket-Rechte und eine separate Backup-Leserolle mit geschützter
Passwortdatei vorzusehen. Ein weiterer synthetischer Test des Socket-Dumps
mit zur Zielkonfiguration passenden, unprivilegierten UID/GID war ebenfalls
erfolgreich. Weder der Test noch diese Entscheidung richten Mounts,
Rollen oder Secrets produktiv ein; konkrete Authentisierung, Upgrade- und
Recovery-Verfahren sowie Freigaben bleiben offen.

Für die spätere Integration ist vorgesehen:

1. Einen ausschließlich für den Socket bestimmten gemeinsamen Mount
   bereitstellen: PostgreSQL beschreibbar, Mapper möglichst nur lesend.
   Socket-Verzeichnis, Eigentümer, Socket-Modus und Zugriffsgrenzen müssen
   auf dem Zielsystem verifiziert werden. Ein lesender Mount macht
   PostgreSQL-Zugriffe **nicht** schreibgeschützt.
2. Eine separate Backup-Leserolle und eine eigene, restriktiv geschützte
   `PGPASSFILE`-Datei im bereits verwendeten Secret-Bereitstellungsmodell
   vorsehen; kein Immich-Superuser und keine Passwörter in Argumenten oder
   Anwendungslogs. Die tatsächlichen `pg_hba.conf`-Regeln und der Nachweis
   der Passwortauthentisierung müssen ausdrücklich geprüft werden.
3. Passende PostgreSQL-Clientwerkzeuge im Mapper-Image bereitstellen und
   deren Version und Verhalten im tatsächlichen Image testen. Die bislang
   installierten Werkzeuge im PostgreSQL-Container reichen nicht aus, da
   der Mapper dort keine Befehle ausführen soll.
4. Die Backup-Rolle und die getrennte, privilegierte Restore-Identität für
   die konkrete Datenbank und ihren Inhalt gesondert nachweisen. Auch
   Schemaänderungen und neu hinzugekommene Objekte dürfen keinen
   unvollständigen Dump als erfolgreich freigeben.
5. Backupablauf, ausdrücklich bestätigte manuelle Wartung und Recovery erst
   verbinden, wenn die übrigen Sicherheits- und Abnahmekriterien erfüllt
   sind. Die Bestätigung ist kein technischer Sperrnachweis; bis zur
   Implementierung und Prüfung des gesamten Ablaufs bleibt jeder produktive
   Start gesperrt.

Dies ist **keine Move- oder Recovery-Implementierung**: Pfade, Dateiinhalte und
Albumzugehörigkeit werden nicht geprüft, es werden keine Dateien bewegt.
`confirmed` und `not_applied` sind ausschließlich Behauptungen des internen
Aufrufers, keine unabhängigen Nachweise. Vor deren Nutzung muss dieser den
tatsächlichen Zustand einschließlich Hash, Kollisions- und Pfadprüfung
zuverlässig feststellen. Das Register prüft auch nicht, ob bestätigte
Vorwärtsschritte für einen Rollback vollständig rückgängig gemacht wurden;
deshalb bleibt der Abschluss solcher Vorgänge derzeit grundsätzlich gesperrt.
DB-Restore-Schritte, detaillierte Fehlerdiagnose, eine an den produktiven
Ablauf angeschlossene und für die Zielinstallation geprüfte Backup-Erstellung
sowie die Koordination zwischen Dateisystem und Datenbank fehlen weiterhin.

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

**Betriebsentscheidung:** Für den Heimbetrieb hat der Betreiber manuelle
Wartung mit deutlichem Hinweis und ausdrücklicher Bestätigung gewählt, nicht
eine automatische Docker-Steuerung oder einen verpflichtenden technischen
Nachweis einer externen Sperre. Vor Backup, Move oder Restore muss der
Betreiber Immich-Schreibzugriffe und Jobs, Scans, Drittprogramme, Geräte,
Dateifreigaben sowie geplante Backups, Synchronisationen und automatische
Neustarts berücksichtigen und externe Änderungen unterbinden. Das gilt bis
zum Abschluss und während einer Recovery. Nach Unterbrechung oder Neustart
muss vor weiteren Recovery-Aktionen erneut ausdrücklich bestätigt werden;
eine alte Bestätigung gilt nicht als Nachweis, dass die Wartung noch besteht.
Die UI muss das Restrisiko benennen: Weder Bestätigung noch Mapper-Lock
verhindern oder erkennen zuverlässig fremde Änderungen, die zu inkonsistenten
Dateien und Datenbank führen können. Journal, Backup, Konfliktprüfungen,
Schema-/Rechteprüfung, koordinierte Recovery und Fehler-Injektion bleiben
verpflichtend. Die Bestätigung selbst ist noch nicht implementiert.
Produktive Aktionen bleiben bis zur Implementierung und Prüfung dieser
Voraussetzungen und einer separaten Freigabe gesperrt. Die Entscheidung
erlaubt weder Änderungen an der Installation noch das Anlegen von Rollen
oder produktive Backups.

Der Betreiber hat ergänzend die integrierte Immich-Machine-Learning-
Komponente für die Gesichtserkennung genannt. Der manuelle Wartungsablauf
muss diese Komponente und ihre zugehörigen Immich-Jobs berücksichtigen,
einschließlich laufender oder nach Wiederanlauf erneut gestarteter Jobs.
Die Nennung allein belegt weder einen direkten Datenbankzugriff dieser
Komponente noch, dass alle weiteren Schreibquellen bekannt sind.

Der Betreiber hat außerdem eine Übersicht seiner Immich-bezogenen Container
geteilt: Neben Immich-Server, Datenbank, Redis und Machine Learning sind
Deduper mit Qdrant, Places mit Backend und Power Tools vorhanden. Für das
Wartungskonzept müssen deren tatsächliche Zugriffswege, laufende und
automatisch wiederanlaufende Aufgaben sowie mögliche weitere externe Clients
geklärt werden. Aus Containernamen allein folgt weder ein direkter
PostgreSQL-Zugriff noch, dass diese Übersicht alle Schreibquellen erfasst.
Insbesondere werden Redis und Qdrant nicht allein aufgrund ihrer Namen als
PostgreSQL-Schreiber eingestuft. Die betroffenen Dienste und ihre
Abhängigkeiten müssen während Backup, Move und Recovery zuverlässig in einem
nachweisbar sicheren Zustand bleiben; Wiederanlauf und ausstehende Jobs sind
ebenfalls zu berücksichtigen. Die Übersicht ist keine Freigabe, Dienste
anzuhalten oder ihre Konfiguration zu ändern.

Eine ausdrücklich freigegebene, lesende Metadatenaufnahme zeigte die neun
genannten Container im selben Docker-Netz wie die Immich-Datenbank. Alle
haben mindestens einen schreibbar eingebundenen Mount; welche Daten dieser
jeweils enthält, wurde nicht geprüft. Das gemeinsame Netz und schreibbare
Mounts beweisen weder tatsächliche Datenbankverbindungen noch Schreibzugriffe
auf Immich-Dateien. Die Prüfung erfasste keine persönlichen Dateipfade oder
Zugangsdaten. Nach Nennung einer bestehenden Datenbankrolle durch den
Betreiber zeigte eine lesende Momentaufnahme zwölf inaktive Client-
Verbindungen vom Immich-Server und keine weiteren Client-Verbindungen.
Anwendungsnamen, Clientadressen, Backendtypen und Zustände wurden ohne
SQL-Inhalte abgefragt. Diese Momentaufnahme schließt weder zeitweise oder
später gestartete Clients noch Datei- oder API-Schreibzugriffe anderer
Dienste aus und belegt keine dauerhafte Wartungssperre.

Der Betreiber hat außerdem NAS-Dateifreigaben sowie Backup- oder
Synchronisierungsprogramme als mögliche weitere Zugriffsquellen ausgewählt.
Die Auswahl enthielt zugleich „keine weiteren Zugriffe“; ob und welche dieser
Quellen tatsächlich auf die betroffenen Fotoordner schreiben können, muss
deshalb noch geklärt werden. Für die Wartung müssen auch solche externen
Zugriffe und geplante Neustarts beziehungsweise Aufgaben berücksichtigt
werden; eine rein auf Docker-Container beschränkte Prüfung genügt nicht.

Für das Synology-NAS hat der Betreiber angegeben, dass die bekannten Geräte
und Programme während der Wartung nur manuell angehalten werden können. Eine
solche manuelle Maßnahme kann nicht unabhängig nachweisen, dass alle
Dateischreibzugriffe und automatischen Wiederanläufe dauerhaft gesperrt sind.
Auch die PostgreSQL-Momentaufnahme oder eine Bestätigung in der UI ersetzt
diesen Nachweis nicht. Der Betreiber hat das oben beschriebene verbleibende
Risiko einer manuell koordinierten Wartung für den Heimbetrieb gewählt;
eine technische Sperre wird dabei nicht behauptet. Produktive Moves,
integrierte Backups für den Move-Ablauf und Restores bleiben wegen der
übrigen offenen Voraussetzungen gesperrt. Die Angabe erlaubt keine
Änderungen an Freigaben, Diensten, Rechten oder der NAS-Konfiguration.

Bei der danach freigegebenen Metadatenaufnahme meldete das für die Docker-
Prüfung verwendete SSH-Ziel Debian als OS-Kennung und `systemd` als PID 1;
das Verzeichnis `/usr/syno` fehlte. Die erwarteten Synology-Werkzeuge und
eine System-`crontab` waren dort nicht verfügbar. Eine Suche anhand ausgewählter
Prozessnamen ergab keine Treffer; dies ist keine vollständige Dienst- oder
Aufgabeninventur. Der Betreiber hat anschließend klargestellt: Die Bilder
liegen auf einem Synology-NAS, Immich läuft in Docker auf einem Proxmox-
Server. Die genaue Einbindung des NAS-Dateisystems und die Umgebung des
Docker-Hosts bleiben zu prüfen. Der Betreiber hat NFS als Einbindung der
Bildordner genannt. Aus der SSH-Prüfung dürfen keine Aussagen über Dienste
oder Aufgaben auf dem Synology-NAS abgeleitet werden. Es wurden
keine Aufgabeninhalte, Zugangsdaten oder persönlichen Pfade ausgegeben und
keine Dienste oder Konfigurationen verändert.

Für Planung und Abnahme sind Docker-Host, NAS und die Verbindung dazwischen
getrennt zu berücksichtigen. Insbesondere müssen Dateisystem- und
Mount-Semantik, Rechte, Verbindungsausfälle sowie Wiederanlauf und
Wiederherstellung auf dem tatsächlichen NFS-Bereitstellungsweg geprüft
werden. Dabei insbesondere NFS-Version und Mount-Optionen, Schreib- und
Identitätsrechte, Namensgleichheit, Verhalten von exklusiver Dateierstellung,
Umbenennen ohne Überschreiben, Sync und Beständigkeit nach Server-/Client-
Neustart sowie getrennte Dateisystemgrenzen zwischen Quelle und Ziel testen.
Ein Timeout oder Verbindungsabbruch kann ein bereits serverseitig ausgeführtes
Ergebnis unklar lassen; der Ablauf muss journalisiert stoppen und vor
Wiederaufnahme oder Rollback den tatsächlichen Datei- und DB-Zustand erneut
prüfen. Ein reines Wiederholen darf keine Datei überschreiben. Cache- und
Zeitstempelverhalten dürfen nicht als Beweis einer externen Schreibsperre
behandelt werden. Tests der Zielumgebung erfolgen nur nach gesonderter
Freigabe auf eigens dafür bestimmten künstlichen Dateien; die isolierten
tmpfs-Tests belegen diese Eigenschaften nicht.

**Erste NFS-Probe:** Der Betreiber stellte einen separaten leeren
Testbereich bereit. Eine lesende Prüfung am Docker-Host zeigte NFS 4.1.
Ein künstlicher Testcontainer mit der konfigurierten numerischen Mapper-
Identität legte darin einen eindeutig benannten Testunterordner mit Modus
`0700` an. Die anschließende Prüfung meldete stattdessen Modus `0777` und
einen anderen numerischen Eigentümer. Der Test brach deshalb vor Anlage von
Testdateien ab; der leere Unterordner wurde zunächst zur Prüfung beibehalten
und nach der Folgeprobe gezielt entfernt. Der Betreiber zeigte anschließend
die NFS-Regel für den tatsächlich verwendeten übergeordneten Export: Die
Anzeige nennt Lese-/Schreibzugriff, asynchronen Betrieb und eine Zuordnung
aller Benutzer zu einem Admin-Konto. Die konkrete Zuordnung und ACL-Wirkung
wurden nicht unabhängig nachgewiesen; sie sind eine plausible Erklärung
für die beobachtete Eigentümerabweichung.

Die Folgeprobe verwendete denselben freigegebenen Testordner und die
konfigurierte Mapper-UID/GID, ohne die NFS-Konfiguration zu verändern. Für
diese Probe wurden ausschließlich künstliche, nicht vertrauliche Daten
verwendet; ein ausdrücklich aktivierter Testmodus erlaubt dafür ein nicht
privates Testverzeichnis. Exklusive Dateianlage, Kollisionsabwehr bei
exklusivem Öffnen und Hardlinks, erfolgreiches `fsync` auf Datei und
Verzeichnis sowie die gezielte Bereinigung wurden im Normalbetrieb geprüft.
Der neue Testunterordner wurde vollständig entfernt. Der Test
`backend/test/nfs-filesystem-probe.mjs` darf nur mit ausdrücklicher Freigabe
und einem eigens bereitgestellten Testmount verwendet werden. Sein
Ausnahmemodus ändert weder die produktiven Backup-Ablageprüfungen noch
weist er privaten Dateizugriff nach.

Zwei weitere synthetische Proben auf demselben NFS-Testmount kombinieren die
vorhandenen Datei-Fingerabdruck-, Zielnamen- und Evidenzbausteine mit einem
temporären lokalen SQLite-Operationsjournal. Sie erkennen belegte Namen
einschließlich defekter Symlinks und unterscheiden Quelle allein, beide
Pfade, Ziel allein und einen abweichenden Inhalt. Eine noch offene
Journalabsicht bleibt dabei ungelöst und kann nicht abgeschlossen werden.
In einer separaten Probe beendet sich ein künstlicher Kindprozess mittels
`SIGKILL` unmittelbar vor und nach der Journalabsicht, nach dem Link, nach
dem Entfernen der Quelle und nach der Journalbestätigung; der Elternprozess
öffnet das Journal erneut und prüft die jeweilige Evidenz. Die künstlichen
Testordner wurden entfernt.
Die Bestätigung ist dabei eine vom Testprozess gesetzte Behauptung, kein
unabhängiger Nachweis oder eine vollständige Abschlussprüfung. Diese Proben
testen keine tatsächliche Mover-Implementierung, PostgreSQL-Transaktion oder
automatische Recovery. Das Journal liegt nur in einem tmpfs; Host- oder
NAS-Neustarts, Stromausfälle, unterbrochene NFS-Verbindungen und unabhängige
NFS-Clients wurden nicht simuliert.

Der Betreiber zeigte anschließend eine separate Synology-Testfreigabe mit
NFS-Lese-/Schreibberechtigung, Squash „Keine Zuordnung“ und aktiviertem
asynchronem Betrieb. Der Vergleich der NFS-Mount-Metadaten ergab, dass der
zuvor untersuchte Testordner **nicht** zu dieser Freigabe gehört; aus dem
ersten Test lässt sich daher nichts über deren Eigentümer, Rechte oder
Schreibverhalten ableiten. Die neue Freigabe war auf dem untersuchten
Docker-Host noch nicht als NFS-Mount sichtbar. Asynchroner Serverbetrieb
kann die Beständigkeit nach einem Ausfall beeinträchtigen; ein erfolgreicher
`fsync`-Test im Normalbetrieb allein belegt keine Stromausfallsicherheit.
Der Betreiber stellte klar, dass diese separate Freigabe nicht für den Test
benötigt wird. Der vorhandene Mount bleibt der gewählte Testbereich.
Eine erfolgreiche Normalbetriebsprobe belegt weder die tatsächlichen
Produktivpfade noch Ausfall-, Neustart-, Mehrclient- oder Recovery-Semantik.
Es wurde kein Mount eingerichtet oder verändert.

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
3. Im geöffneten Album einen Ordnerbrowser zur Auswahl des Zielverzeichnisses
   anbieten. Er zeigt ausschließlich serverseitig freigegebene
   Basisverzeichnisse und deren zulässige Unterordner; Auswahl und Navigation
   erfolgen über die geschützte Admin-API. Nicht erreichbare oder nicht
   lesbare Ordner und fehlende Freigaben werden verständlich angezeigt. Ein
   eingegebener oder veralteter Pfad darf die Beschränkung nicht umgehen:
   Auswahl und tatsächlicher Zielpfad werden serverseitig erneut validiert,
   einschließlich Symlinks, Mounts und Library-Zuordnung. Die Bedienung muss
   auch per Tastatur und auf schmalen Bildschirmen möglich sein.
4. Ziele pro Album vorschlagen und eine ausdrückliche Auswahl oder Bestätigung
   im Ordnerbrowser verlangen. Manuelle Änderungen bleiben innerhalb der
   freigegebenen Bereiche. Vorschläge stabil berechnen und das bestätigte Ziel
   unveränderlich an die Planung binden.
5. Die rein lesende Vorschau prüft die verfügbaren Informationen zu Rechten,
   Erreichbarkeit und freier Kapazität unter der Identität des späteren
   Schreibprozesses. Sie weist darauf hin, dass dies tatsächliches Schreiben
   nicht garantiert. Falls Zielunterordner noch nicht existieren, sind deren
   Erstellung und die Rechte am vorhandenen Elternverzeichnis zu prüfen und
   in der Vorschau auszuweisen.
6. Vor dem Live-Lauf nach ausdrücklicher Bestätigung einen tatsächlichen
   Schreibtest im jeweiligen Zielverzeichnis beziehungsweise im vorhandenen
   Elternverzeichnis durchführen: eine eindeutig benannte temporäre Datei
   exklusiv anlegen, schreiben und wieder entfernen, ohne vorhandene Dateien
   zu verändern. Auch diesen Test klar als Schreibzugriff kennzeichnen; die
   Vorschau selbst führt ihn nicht aus. Fehlgeschlagener Test oder fehlende
   Bereinigung blockiert den Move und meldet den Zustand. Ein Abbruch während
   des Tests muss die sichere Identifikation und Bereinigung der Testdatei
   ermöglichen. Unmittelbar vor Ausführung Ziele, Berechtigungen und
   Kapazität erneut prüfen; spätere Änderungen oder Schreibfehler trotzdem
   als Fehler behandeln und gemäß Journal wiederherstellen.
7. Doppelte Asset-Zuordnungen deduplizieren. Gleiche Ziele ergeben einen
   Move. Unterschiedliche Ziele blockieren die Planung bis zur expliziten
   Auswahl eines Ziels oder zum Überspringen je Konflikt.
8. Namenskollisionen, externe/interne Assets, Sidecars, Ziel-Library und
   sämtliche erwarteten DB-Pfadänderungen in der Vorschau ausweisen.
9. Plan und bestätigte Entscheidungen serverseitig versionieren, damit die
   Ausführung nicht mit nachträglich veränderten UI-Daten arbeitet.

**Abnahme:** Dry-Run verändert weder Dateien noch Datenbank; Konflikte,
Kollisionen und nicht unterstützte Pfade verhindern einen Live-Start.
Wiederholte Vorschau mit unverändertem Zustand ergibt dieselbe Planung.
Ordnerbrowser und API verweigern Pfade außerhalb freigegebener Wurzeln und
Symlink-Ausbrüche; fehlende oder unlesbare Verzeichnisse werden angezeigt.
Tests decken Schreibtest und Bereinigung, fehlende Rechte und Kapazität,
nicht existierende Zielunterordner, Abbruch während des Schreibtests sowie
geänderte Rechte oder Pfade zwischen Vorschau und Ausführung ab. Ein
fehlgeschlagener Test oder eine nicht bereinigte Testdatei verhindert den
Move. Die Auswahl ist per Tastatur und mobil bedienbar.

**Teilstand Ordnerbrowser:** Die Albumansicht und eine Admin-API erlauben
rein lesende Navigation in explizit konfigurierten Wurzeln. Linux-Datei-
deskriptoren und Mount-IDs begrenzen die Navigation; der konfigurierte
Wurzelpfad einschließlich seiner Vorfahren ist vertrauenswürdige
Betreiberkonfiguration. Einträge über untergeordneten Mount-Grenzen werden
gesperrt. Die flüchtige Auswahl wird nicht gespeichert, nicht an einen Plan
gebunden und nicht als spätere Autorisierung verwendet. Für einen vorläufig
ausgewählten Ordner kann ein Administrator den laut Dateisystem verfügbaren
Speicherplatz über eine separate, nicht zwischengespeicherte Leseabfrage
anzeigen. Die Abfrage öffnet den Ordner erneut mit denselben Wurzel-,
Symlink- und Mount-Grenzen; Ergebnisse werden als exakte Bytezahl übertragen
und nach Navigation verworfen. Die Anzeige ist eine Momentaufnahme der für
unprivilegierte Benutzer verfügbaren Dateisystemblöcke, keine Reservierung.
Benutzer- oder Projektquoten, tatsächliche Schreibrechte, benötigter
Speicherplatz und spätere Änderungen sind nicht geprüft. Ein interner
Vergleichsbaustein kann konkrete Bytebedarfe exakt vergleichen, ist aber noch
nicht mit einer Move-Planung verbunden. Library-Zuordnung, vollständige
Kapazitätsplanung, Schreibprüfung und erneute Validierung vor Ausführung
fehlen weiterhin. Admin-Grenze, Browserdarstellung, Linux-Navigation und
Kapazitätsabfrage wurden mit künstlichen Daten geprüft; eine produktive
Ausführung ist dadurch nicht freigegeben.

**Teilstand:** Ein isolierter Berechnungsbaustein gruppiert Asset-Zuordnungen
deterministisch, dedupliziert identische Zuordnungen und meldet verschiedene
Ziele desselben Assets als Konflikt. Entscheidungen können nur ein beim
betreffenden Konflikt angebotenes Ziel wählen oder das Asset überspringen;
sie müssen zudem alle angezeigten Ziel- und Albumzuordnungen dieses
Konflikts enthalten. Geänderte Zuordnungen sowie fehlende, doppelte und
unpassende Entscheidungen werden abgelehnt. Der Vergleich ist unabhängig
von der Reihenfolge. Das bindet nur an die beim erneuten Berechnen übergebenen
Daten; es ersetzt keine serverseitige Prüfung auf zwischenzeitliche Änderungen
oder Versionierung des Gesamtplans. Alle
betroffenen Album-IDs bleiben bei der Zielauswahl erhalten. Es gibt noch
keine API oder UI für diese Berechnung, keine Persistierung und keine
Live-Aktion. Der spätere Aufrufer muss zuvor alle Albumzugehörigkeiten und
Ziele serverseitig verifizieren und gleichwertige Ziele kanonisch abbilden;
die Berechnung selbst validiert weder Pfade noch Library-Zuordnung,
Dateikollisionen oder Berechtigungen und stellt keine Freigabe dar.

Ein weiterer interner Rechenbaustein leitet die Zuordnungen für ausgewählte
Alben aus vollständig übergebenen Album-Bestandsaufnahmen und deren
Zielkennungen ab. Er verlangt genau eine Aufnahme je ausgewähltem Album
und verweigert fehlende, doppelte, unbekannte oder fehlerhafte Eingaben;
leere Alben sind zulässig. Die bestehende Konfliktberechnung und ihre an
den angezeigten Konfliktstand gebundenen Entscheidungen werden
wiederverwendet. Eine isolierte Immich-Probe mit einem gemeinsamen
künstlichen Asset in zwei Alben prüfte Konflikterkennung und Überspringen.
Dieser Abgleich prüft weder Herkunft oder Aktualität der gelieferten
Aufnahmen noch kanonische Zielidentität oder Alben außerhalb der Auswahl.
Er ist noch nicht für die Prüfung tatsächlicher Zielzuordnungen an UI, API
oder Move-Plan angeschlossen.

Ein weiterer interner Aufrufer verbindet diese Berechnung mit dem
Album-Lesebaustein: Er prüft die Auswahl vor den Anfragen und liest die
Alben nacheinander mit dem übergebenen persönlichen Schlüssel und prüft
nach deren Einlesen die Albummarkierungen erneut. Scheitert eine Anfrage
oder hat sich eine Markierung geändert, wird kein Teilergebnis
zurückgegeben. Der Aufrufer prüft
die übergebene Versionsangabe, fragt die tatsächliche Serverversion aber
nicht selbst ab; dies muss ein späterer API-Aufrufer übernehmen. Die
Aufnahmen verschiedener Alben sind nicht atomar und können zwischen den
Anfragen veralten. Die Zielkennungen belegen weder tatsächliche
Verzeichnisidentität noch Schreibbarkeit. Auch diese Verbindung ist nicht
an einen Move-Plan angeschlossen. Sie wurde mit gemeinsamen künstlichen
Assets auf einer isolierten Immich-3.3.5-Instanz getestet.

Die Albumansicht bietet zusätzlich eine ausdrücklich gestartete, rein
lesende Überschneidungsprüfung für das geöffnete und bis zu neun weitere
über den persönlichen Immich-Key sichtbare Alben. Die Albumliste wird direkt
und ohne Mapper-Albumregistrierung aus Immich gelesen. Die Admin-API prüft die
aktuelle Immich-Version und liest alle ausgewählten Alben mit dem persönlichen Key.
Die Auswahl ist auf insgesamt 100.000 Asset-Zuordnungen begrenzt; ein Asset
in mehreren Alben zählt mehrfach. Die Bestands- und die
Überschneidungsprüfung werden jeweils nach 120 Sekunden abgebrochen;
je Immich-Anfrage gilt zusätzlich ein Zeitlimit von zehn Sekunden.
Für diese Prüfung erhält jedes Album
intern eine eigene künstliche Zielkennung, um gemeinsame Assets über den
Konfliktbaustein zu gruppieren. Der Browser erhält nur die ausgewählten
Albumkennungen und gruppierte Anzahlen, keine Asset-IDs oder Dateipfade.
Änderungen an der Auswahl oder Fehler verwerfen das vorherige Ergebnis.
Das Ergebnis zeigt mögliche Konfliktkandidaten, keine geprüften Zielkonflikte:
Tatsächliche Zielordner und deren Identität werden hierbei nicht zugeordnet.
Die Aufnahmen sind nicht atomar, weitere Alben bleiben unberücksichtigt und
Rechte oder Filter können Ergebnisse einschränken. Zielentscheidung,
manuelle Konfliktauflösung und Move-Vorschau bleiben offen; das Ergebnis ist
keine Ausführungsfreigabe.

Ein Lesebaustein ruft für Immich 3.3.5 mit dem übergebenen persönlichen Key die Albummetadaten
und die paginierte Asset-Suche ab. Er prüft Kennungen, Seitenfolge,
Duplikate, Anzahl und erneut gelesene Albummetadaten; fehlerhafte,
unvollständige oder zwischenzeitlich erkennbar geänderte Antworten werden
abgelehnt. Pro Album sind höchstens 100.000 Assets zugelassen, darüber
wird die Prüfung ausdrücklich abgebrochen. Er liefert nur Album- und
Asset-IDs samt Albumzeitstempel, keine Dateipfade oder Move-Freigabe.
Die Admin-API prüft die Immich-Version selbst und liefert dem Browser nur
die Albumkennung und Anzahl; sie ist nicht gecacht. In der Albumansicht
kann der Administrator die Prüfung ausdrücklich starten; ein Fehler
verwirft eine vorherige Anzeige. Die Oberfläche weist darauf hin, dass
dies keine Move-Vorschau oder Freigabe ist. Der Vergleich ist keine atomare
Bestandsaufnahme: Gleichzeitige Änderungen können auch bei unveränderter
Anzahl und gleichem Zeitstempel unentdeckt bleiben. Versteckte oder
anderweitig von der Suche ausgeschlossene Assets können zum Abbruch führen;
Albumrechte, Dateizugriff und Library-Zuordnung sind damit nicht geprüft.

Mit synthetischen Browserdaten wurden Tastaturbedienung, schmale Darstellung,
Fehler mit Verwerfen des alten Ergebnisses und der Wechsel zu einem anderen
Album geprüft. Serverseitige Tests decken unter anderem Administratorgrenze,
fehlenden Key, abweichende Immich-Version und unvollständige Antworten ab.

Die Immich-3.3.5-Suche liefert `total` und `count` laut
[Upstream-Implementierung](https://github.com/immich-app/immich/blob/v3.3.5/server/src/services/search.service.ts)
jeweils für die aktuelle Seite, nicht als albumweite Gesamtzahl. Der
Baustein berücksichtigt dies. Ein Test mit künstlichen Antworten prüft
unter anderem mehrere Seiten und fehlerhafte Antworten; eine isolierte
Immich-3.3.5-Instanz bestätigte zusätzlich ein leeres und ein mit einem
künstlichen Bild befülltes Album sowie die Ablehnung von Keys ohne Album-
beziehungsweise Assetleserecht. Zusätzlich wurde die echte Paginierung mit 1.001
künstlichen Asset-Zeilen geprüft: ein hochgeladenes Testbild und 1.000
zusätzliche Datenbankzeilen ohne zugehörige Bilddateien. Für diese Probe gilt
`MAPPER_IMMICH_ALBUM_PROBE=1` beim Skript
[`isolated-immich-postgres.sh`](../backend/test/isolated-immich-postgres.sh);
ein Backend-Build ist Voraussetzung. Die Probe ändert ausschließlich die
kurzlebige Testinstanz und bestätigt keine Vollständigkeit unter parallelen
Änderungen.

Ein weiterer interner Linux-Aufrufer kann einen einzelnen Quelldateinamen
unter einer freigegebenen Wurzel öffnen und einen Fingerabdruck berechnen.
Er verwendet die bestehende Wurzel-/Mount-Navigation, folgt beim Öffnen
keinem abschließenden Symlink und fixiert zunächst den Dateiknoten mit
Linux-`O_PATH`, ohne ein ersetztes Gerät oder eine FIFO lesend zu öffnen.
Er verlangt eine reguläre Datei und prüft beim erneuten Öffnen die Identität.
Datei- und
Verzeichniswerte sowie Mountkennungen werden vor und nach dem Lesen
verglichen; erkennbare Veränderungen führen zum Fehler. Eine Linux-Probe
prüfte auch einen wiederholt gegen einen Symlink ausgetauschten
Verzeichnisnamen; auf dem vorhandenen NFS-Testordner stimmte der
Fingerabdruck einer künstlichen Datei mit dem direkt am geöffneten
Dateideskriptor berechneten Wert überein. Dieser Aufrufer ist nicht an API,
UI oder Move-Plan angeschlossen. Er beweist weder eine dauerhafte Pfadbindung
noch unveränderte Daten bei parallelen Änderungen oder NFS-Caching. Er
ist keine externe Schreibsperre oder Ausführungsfreigabe.

Ein reiner interner Zuordnungsbaustein kann bis zu 1.000 kanonische
Immich-Pfade anhand von höchstens 32 ausdrücklich übergebenen Präfixen auf
freigegebene Wurzelkennungen, Unterordner und Dateinamen abbilden. Er lehnt
fehlende oder überlappende Präfixe, offensichtlich überlappende Ziele
innerhalb derselben Wurzel und ungültige Pfade ab. Unterschiedliche
Wurzelkennungen oder Präfixe beweisen keine unterschiedlichen Dateisysteme.
Eine ergänzende interne Prüfung meldet, wenn mehrere Assetkennungen genau
denselben zugeordneten Wurzel-/Segment-/Dateinamen verwenden. Andere
Schreibweisen, Hardlinks und NFS-Aliase können trotzdem dieselbe Datei meinen.
Ein interner Verbund ordnet Originalpfade aus Asset-Metadaten deterministisch
zu und meldet solche Pfadkollisionen; fehlende oder doppelte Assets führen
zum Abbruch. Ein weiterer interner Leseschritt kombiniert dies mit der
mehrfach überprüften Album- und Assetaufnahme einschließlich der
Konfliktentscheidungen. Die Zuordnungen werden vor Beginn der Abfragen
kopiert; leere Alben sind zulässig. Die Verbindung wurde mit künstlichen
Antworten und einem hochgeladenen Testbild auf einer isolierten
Immich-3.3.5-Instanz geprüft. Sie ist weder eine vollständige Vorschau noch
an API oder UI angebunden und prüft nicht, ob die zugeordneten Dateien
existieren. Eine synthetische NFS-Probe verbindet die separate
Zeichenkettenzuordnung mit dem Dateifingerabdruck; die reale Übereinstimmung
von Immich-Pfaden und Mapper-Mounts, Library-Importpfaden und Ausschlüssen
ist damit nicht nachgewiesen. Es gibt noch keine Konfiguration, API oder UI
für diese Zuordnung und keinen produktiven Move-Plan.

Ein interner Evidenzsammler kann zugeordnete Originaldateien nach
Wurzelnavigation sequentiell hashen. Der Aufrufer muss eine Gesamtgrenze für
die gelesenen Dateibytes angeben; vor dem Lesen jeder Datei wird ihre Größe
gegen das verbleibende Budget geprüft. Doppelte zugeordnete Quellpfade
brechen vor der Dateiprüfung ab. Auch übereinstimmende beobachtete Geräte-/
Inodekennungen verschiedener Quelldateien führen zum Abbruch; ein
synthetischer Hardlink wurde lokal und auf NFS erkannt. Abweichende
Kennungen schließen Aliase nicht aus, und wiederverwendete Inodes können
Fehlalarme verursachen. Nach dem Hashen werden Album-Markierungen
und Asset-Metadaten erneut gelesen; Fehler liefern kein Teilergebnis. Leere
Dateien sind bei einem Budget von null zulässig. Tests decken Grenzwerte,
Symlink-/FIFO-Austausch, geänderte Metadaten und eine künstliche NFS-Datei
ab; auf der isolierten Immich-Instanz wurde ein hochgeladenes Testbild
einschließlich seines SHA-256-Wertes geprüft. Diese Sammlung prüft noch
keine Sidecars, Library-Zugehörigkeit oder reale Mount-Gleichheit. Sie ist
nicht atomar, keine Dateisperre und weder über API noch UI erreichbar.
Ein Abbruchsignal kann laufende blockierte Dateisystemoperationen nicht
zuverlässig sofort unterbrechen.

Ein weiterer interner Lesebaustein bildet für Immich 3.3.5 die Reihenfolge
der Sidecar-Kandidaten nach: zuerst die ausdrücklich übergebene vorhandene
Referenz, danach die bevorzugte und die Fallback-XMP-Schreibweise. Identische
Namen werden zusammengeführt. Eine separate Probe kann die Kandidaten nach
Pfadzuordnung auf belegte Namen untersuchen, ohne Symlinks zu folgen oder
selbst einen Sidecar auszuwählen. Eine belegte Position kann auch ein
defekter Symlink sein; ein fehlender Name ist nur eine Momentaufnahme.
Die Referenz muss ausdrücklich übergeben werden; die Probe ist nicht an
API, UI oder Move-Plan angeschlossen und
beweist weder Sidecar-Eigentum noch Vollständigkeit.

Ein interner Validierer kann übergebene `asset_file`-Sidecar-Zeilen nach
Asset und Bearbeitungsstatus gruppieren und weist unbekannte, doppelte oder
mehrdeutige Einträge ab. Ein ebenfalls interner PostgreSQL-Leser verwendet
eine getrennt übergebene Rollen-/Passwortdateikonfiguration, `psql` ohne
Shell und eine explizit lesende Read-Committed-Transaktion mit Zeit- und
Ausgabegrenzen. Eine Null-Zeilen-Abfrage hält eine Tabellensperre, bevor
ein frischer Snapshot den Objekttyp und deaktivierte Row-Level-Security
prüft; aktivierte Row-Level-Security wird unabhängig von Rolle oder Policy
abgelehnt. Die eigentliche Abfrage hat einen eigenen konsistenten
Statement-Snapshot. Assetkennungen und SQL werden über die Standardeingabe
übergeben, nicht als Prozessargumente. Er wurde ausschließlich gegen die
isolierte Immich-3.3.5-Datenbank geprüft: Eine synthetische Testrolle las Original-
und bearbeitete Referenzen; nach Entzug der Lesespalte `isEdited` oder bei
aktivierter Row-Level-Security brach die Abfrage ab. Die Prüfung umfasst
eine gleichzeitig abgeschlossene Schemaänderung während des Sperrwartens
und eine Rolle mit `BYPASSRLS` und erlaubender Policy; eine View statt
einer regulären Tabelle wird ebenfalls abgewiesen. Der gemeinsame
Verbindungsbaustein wurde zusätzlich mit synthetischem verschlüsseltem
Backup und Restore getestet.
Der Leser ist nicht an API, UI oder Move-Plan angeschlossen. Er prüft
weder die vollständigen DB-Rechte und das Schema noch die Sidecars anderer
nicht übergebener Assets; bei leerer Assetliste wird keine DB-Abfrage
ausgeführt. `psql`, Zugang und Schema sind in der Anwendung noch nicht
bereitgestellt oder freigegeben.

Ein weiterer interner, read-only Preflight vergleicht für die unterstützte
Immich-Version 3.3.5 die vollständige Spaltenliste der Tabelle `asset_file`
sowie deren Typen und NULL-Regeln mit der geprüften Referenz. Er verlangt
den bekannten Primärschlüssel, den Fremdschlüssel mit `CASCADE`, den
Unique-Constraint `(assetId, type, isEdited)`, den erwarteten
`asset_file_updatedAt`-Trigger und deaktivierte RLS; unbekannte oder
abweichende Strukturen werden fail-closed abgelehnt. Die Prüfung wurde
gegen die migrierte isolierte Immich-3.3.5-Datenbank sowie gegen synthetische
Abweichungen, Views, aktive RLS und eine konkurrierende Schemaänderung
getestet. Sie ist bislang nicht an API/UI oder Move-Abläufe angeschlossen.
Sie prüft weder die vollständigen `asset`-/`library`-Strukturen noch den
Migrationsinhalt oder den gesamten Datenbank-Fingerprint und ist daher
ausdrücklich noch kein vollständiges Schema-Gate.

Ein weiterer interner Datenbankleser lädt bis zu 1.000 ausgewählte
Assetdatensätze und die zugehörigen Libraries in einer read-only
Repeatable-Read-Transaktion. Er validiert unter anderem Eigentümer,
Originalpfad, Prüfsumme, externe/gelöschte/offline Status, Assettyp,
Live-Photo-Verknüpfung sowie Library-Importpfade und Ausschlussmuster.
Die Abfrage bricht bei unvollständigen Antworten, unbekannten Versionen,
RLS oder nicht regulären Tabellen ab. Isolierte Immich-Tests bestätigten
die Ergebnisse mit einer eingeschränkten Testrolle; nicht benötigte
Assetspalten bleiben unlesbar. Der interne Evidenzverbund vergleicht jetzt
Eigentümer, Originalpfad, Library-ID, Live-Photo-Verknüpfung, Offline-/Trash-
Status und `updatedAt` mit den Immich-API-Daten; erkennbare Abweichungen
brechen fail-closed ab. Die kombinierte Prüfung lief mit simulierter API und
isolierter Immich-Datenbank. Asset- und Library-Snapshot werden nach der
Datei-/Sidecar-Prüfung erneut gelesen; jede erkennbare Änderung bricht ab.
Sie ist weiterhin nicht über API/UI erreichbar; Prüfsumme, externer Status,
Assettyp und Library-Regeln haben noch keine vollständige
Vorschauentscheidung.

### UX-Regel für nicht verschiebbare Assets

Am 01.12.2026 wurde festgelegt: Ein Album mit nicht eindeutig sicher
verschiebbaren Assets ist standardmäßig blockiert; die UI soll die Ursachen
je Asset benennen. Nach ausdrücklicher Auswahl darf der Nutzer solche Assets
überspringen und den verbleibenden Teil als klar gekennzeichnete
Teilverschiebung planen. Das Überspringen ist keine Freigabe, ein unsicheres
Asset trotzdem zu verschieben. Die Regel ist noch nicht in Vorschau oder UI
implementiert.

Für Live-Photos wurde ebenfalls festgelegt: Bild und verknüpftes Video müssen
gemeinsam und zum selben Ziel verschoben werden. Ist das Gegenstück nicht im
Plan, wird das Bild standardmäßig blockiert. Ein Paar kann nur vollständig
übersprungen werden; das automatische Hinzufügen des Gegenstücks und ein
Move nur des Bildes sind ausgeschlossen. Die reine Prüf-/Entscheidungslogik
ist intern implementiert und getestet: fehlende/inkonsistente Daten,
offline, gelöschte oder unbekannte Status/Typen werden begründet blockiert;
Skip-Entscheidungen sind an die aktuelle Ursachenliste gebunden. Ein Paar
muss gemeinsam übersprungen oder zum selben Ziel verschoben werden. Die
Eignungsprüfung läuft im internen Evidenzfluss vor dem Fingerprinting;
blockierte oder übersprungene Assets und deren Sidecars werden dabei nicht
geöffnet. Die Regeln sind noch nicht mit Vorschau, UI oder Move verbunden.

Betreiberentscheidung vom 01.12.2026: Externe NAS-Bibliotheken gehören zum
Funktionsumfang; ihre Assets dürfen nicht allein wegen `isExternal`
ausgeschlossen werden. Für die read-only Quellevidenz werden sie jetzt nur
bei vorhandener, nicht gelöschter Library mit identischem Eigentümer und
kanonischem Originalpfad innerhalb ihrer gültigen Importpfade zugelassen.
Die freigegebene Quellpfadzuordnung, sichere Dateizugriffe, Status- und
Live-Photo-Prüfungen sowie erneute API-/DB-Snapshotkontrollen bleiben Pflicht.
Fehlende Library, Eigentümerkonflikt und Pfade außerhalb der Importpfade
werden gesondert begründet blockiert. Das ersetzt keine Zielprüfung:
Spätere externe Moves müssen Quell- und Ziel-Library, Eigentümer,
Importpfade und Ausschlussmuster berücksichtigen und verhindern, dass ein
Scan Assets löscht, erneut importiert oder dupliziert. Noch keine
Move-Ausführung oder pauschale externe Schreibfreigabe implementieren.

Eine weitere interne Kombination liest die PostgreSQL-Referenzen vor und
nach der Kandidatenbeobachtung erneut und bricht bei erkennbaren Änderungen
ab. Sie wurde mit einer synthetischen Datei und Testdaten in der isolierten
Immich-Datenbank sowie mit simuliert geänderten Referenzen geprüft. Die
beiden DB-Transaktionen und Dateisystembeobachtungen sind keine gemeinsame
atomare Momentaufnahme; die beschriebene Row-Level-Security-Prüfung für
`asset_file`-Preflight ersetzt kein vollständiges Schema- oder
Rechte-Gate. Sie ist keine Ausführungsfreigabe.

Ein interner Verbund führt Album-/Assetaufnahme, Originaldatei-Fingerabdruck
und Sidecar-Referenz-/Namensbeobachtung zusammen und prüft anschließend
Album-Markierungen und Asset-Metadaten erneut. Der Verbund wurde mit
künstlichen API-Antworten, Dateien und einer isolierten Immich-PostgreSQL-
Datenbank geprüft; die API war dabei simuliert. Die ausdrücklich in der
Datenbank referenzierten Original- und bearbeiteten Sidecars werden
ebenfalls gehasht; für Originaldateien und Sidecars gilt dabei ein
gemeinsames Lese-Budget. Nach dem Hashen werden die Sidecar-Referenzen
nochmals gelesen. Maximal 1.000 Sidecar-Dateireferenzen werden unterstützt.
Nicht referenzierte belegte Sidecar-Kandidaten werden nicht gehasht.
Exakt gleiche zugeordnete Original-/Sidecar-Pfade und gleiche beobachtete
Geräte-/Inodekennungen werden auch zwischen Original und Sidecar abgelehnt.
Andere Aliasformen, insbesondere auf NFS, bleiben möglich; eine
Inode-Wiederverwendung kann zudem einen Fehlalarm auslösen. DB-Assetdaten,
Libraries, Zielkonflikte und Schema bleiben ungeprüft. Insbesondere sind die
einzelnen API-, Datei- und DB-Lesevorgänge nicht atomar. Der Verbund ist
keine Move-Vorschau oder Schreibfreigabe und nicht über API oder UI
erreichbar. Die Erkennung eines Original-/Sidecar-Hardlinks wurde mit
künstlichen Dateien sowohl unter Linux als auch auf dem freigegebenen
NFS-Testpfad geprüft; dies belegt weder vollständige Alias-Erkennung noch
die Dauerhaftigkeit des asynchronen Exports bei Stromausfall.

Für übergebene Asset- und Referenzdaten kann eine interne Sammelprüfung
außerdem Kandidaten für bis zu 1.000 Assets beobachten und exakt gleiche,
von mehreren Assets beanspruchte Kandidatenpfade melden – sowohl belegte
als auch fehlende. Unterschiedliche Beobachtungen desselben Kandidaten
brechen ab. Ein synthetischer Linux-Test deckt einen gemeinsamen
Fallback-Namen ab; auf NFS wurde zusätzlich eine gemeinsame, defekte
Symlink-Referenz beobachtet. Andere Schreibweisen, Aliase und Änderungen
zwischen den einzelnen Leseoperationen bleiben möglich; eine belegte
Dateiposition ist keine verifizierte Sidecar-Datei.

Ein weiterer interner Lesebaustein ruft Assetdetails über
[`GET /assets/:id`](https://github.com/immich-app/immich/blob/v3.3.5/server/src/controllers/asset.controller.ts)
mit dem persönlichen Schlüssel ab und validiert Kennung, Eigentümer,
Originalpfad und -namen, Library-ID, Live-Photo-Video-ID, Änderungszeit und
Papierkorb-/Offline-Status. Fehlende, fehlerhafte oder nicht zugängliche
Einträge führen zum Abbruch ohne Teilergebnis; zulässig sind höchstens
1.000 eindeutige Asset-IDs. Ein kombinierter interner Albumleser sammelt
zunächst den Albumbestand, liest dessen Assetdetails zweimal und kontrolliert
die Albummarkierung dazwischen sowie am Ende erneut. Ändern sich beobachtete
Werte, wird die Aufnahme verworfen; bei mehr als 1.000 Assets bricht er vor
der ersten Assetdetail-Anfrage ab. Der tatsächliche Versionscheck bleibt
Aufgabe eines späteren Aufrufers.

Die kombinierte Aufnahme wurde mit einem hochgeladenen künstlichen Bild,
fehlendem Assetleserecht und einem Album mit 1.001 synthetischen
Asset-Zeilen auf einer isolierten Immich-3.3.5-Instanz geprüft. Sie ist
über eine Admin-API und eine ausdrücklich gestartete Detailprüfung in der
Albumansicht erreichbar. Diese liefern dem Browser ausschließlich Album-ID
und Anzahlen für erfasste Assets, Papierkorb, Offline-Status, Live-Photo-
Video-Verweise und fehlende Library-ID; keine Asset-IDs oder Dateipfade.
Fehler verwerfen die vorherige Anzeige. Die gesamte Detailprüfung wird nach
120 Sekunden abgebrochen; pro Immich-Anfrage gilt zusätzlich ein Zeitlimit
von zehn Sekunden. Die API prüft die tatsächliche
Immich-Version; die Datenerfassung ist noch nicht an einen Move-Plan
angeschlossen. Die API-Felder sind weder
ein vollständiger Datenbankbestand noch eine atomare Momentaufnahme:
Insbesondere Sidecar-Referenzen, `isExternal`, Live-Photo-Gegenstücke,
Library-Importpfade und Ausschlüsse sowie Zugriff und Identität der Dateien
bleiben ungeprüft. `originalPath` wird nur als Immich-Angabe gespeichert,
nicht als sicherer oder direkt verwendbarer Mapper-Dateipfad interpretiert.
Nachträgliche oder zwischen Prüfungen unbemerkte Änderungen bleiben möglich.
Die Aufnahme ist keine Vorschau und keine Freigabe.

Intern kann dieselbe Aufnahme für bis zu zehn Alben mit insgesamt höchstens
1.000 verschiedenen Assets erstellt werden. Ein gemeinsames Asset wird in
jeder der beiden Detailabfragen nur einmal gelesen; alle Albumzuordnungen
bleiben erhalten und werden erneut geprüft. Ein weiterer interner Aufrufer
verbindet diese Aufnahme mit der bestehenden Konfliktberechnung und
überprüft Entscheidungen gegen den erneut eingelesenen Konfliktstand.
Die Zielkennungen sind dabei weiterhin vom Aufrufer gelieferte Kennungen,
keine validierten Verzeichnisse. Mehrere Alben mit gemeinsamem künstlichem
Asset und die daraus abgeleiteten Konflikte wurden auf einer isolierten
Immich-3.3.5-Instanz getestet. Diese Verbindung ist nicht an API, UI oder
Move-Plan angeschlossen und löst weder Sidecar- noch Alias- oder
Wiederherstellungsfragen.

Ein weiterer reiner Baustein meldet identische Zielverzeichniskennungen und
Dateinamen verschiedener geplanter Dateischritte deterministisch als
Kollision, auch bei Sidecars desselben Assets. Er liest weder Dateien noch
kennt er bestehende Ziele, Symlinks, Alias-Pfade, Mounts oder abweichende
Schreibweisen auf Dateisystemen ohne strikte Byte-/Großschreibungsgleichheit.
Die Kennungen müssen zuvor sicher und kanonisch zugeordnet werden; zusätzliche
Dateisystem- und Kollisionsprüfungen bleiben verpflichtend. Ein leeres
Ergebnis ist keine Ausführungsfreigabe. Der Baustein ist noch nicht an UI,
Planung oder Move angeschlossen.

Ein weiterer reiner Abgleich verbindet geplante Dateinamen mit gelieferten
Beobachtungen je Zielverzeichnis und meldet belegte Namen für alle betroffenen
Dateischritte. Fehlende, doppelte, unbekannte oder ungültige Beobachtungen
werden abgelehnt, statt als freie Ziele zu gelten. Der Abgleich öffnet keine
Pfade und prüft nicht, ob die gelieferten Beobachtungen aktuell sind oder
die Verzeichniskennungen Alias-Pfade ausschließen. Auch ein leerer Befund
stellt keine Ausführungsfreigabe oder Reservierung dar.
Ein synthetischer Test auf dem vorhandenen NFS-Testmount verband diesen
Abgleich mit `lstat`-Beobachtungen und erkannte dabei auch einen defekten
Symlink als belegten Namen; der Testordner wurde entfernt. Der Test belegt
keine Stabilität bei konkurrierenden Zugriffen oder nach Ausfällen.

Ein interner Aufrufer verbindet jetzt beide Dateizielprüfungen mit der
erneuten sicheren Navigation durch freigegebene Wurzeln. Er verlangt eine
vollständige Zielverzeichnisauswahl, lehnt dieselbe Wurzel-/Segmentauswahl
unter mehreren Zielkennungen ab und beobachtet jeden benötigten Namen.
Unterschiedliche Auswahlen mit übereinstimmenden Geräte- und Inodewerten
werden ebenfalls konservativ abgelehnt; diese Beobachtung kann bei
Inode-Wiederverwendung auch einen Fehlalarm auslösen.
Fehler oder unvollständige Eingaben liefern kein Teilergebnis. Die Prüfung
ist auf 32 Zielverzeichnisse, 10.000 Dateischritte und 1.000 verschiedene
Namen pro Verzeichnis begrenzt. Sie wurde mit künstlichen Daten unter Linux
und auf dem vorhandenen NFS-Testordner einschließlich eines defekten
Symlinks getestet. Sie ist nicht an API, UI oder Move-Plan angeschlossen.
Abweichende Geräte- und Inodewerte beweisen nicht, dass die Verzeichnisse
verschieden sind: Insbesondere NFS-Aliase, Groß-/Kleinschreibung und andere
Dateisystemäquivalenzen sind nicht ausgeschlossen. Die Prüfungen mehrerer
Verzeichnisse sind nicht atomar, reservieren keine Namen und belegen keine
Pfadbindung, Schreibberechtigung oder Ausführungsfreigabe.

Ein interner Linux-Baustein beobachtet Geräte-, Inode- und Mountkennung
bereits geöffneter Verzeichnisse und verweigert während der Prüfung gelöste
Verzeichnisse. Stimmen Geräte- und Inodewert überein, meldet der Vergleich
lediglich übereinstimmende beobachtete Kennungen, auch bei verschiedenen
Mount-IDs; abweichende Werte schließen insbesondere NFS-Aliase nicht aus.
Diese Momentaufnahme beweist weder eine dauerhafte Pfadbindung noch
Eindeutigkeit über verschiedene NFS-Mounts oder nach Wiederverwendung von
Inodes. Sie ist nicht an die Planung angeschlossen und löst keine Kollision
automatisch auf. Lokale Linux-Tests und eine synthetische Probe durch
zweimaliges Öffnen desselben NFS-Testverzeichnisses wurden durchgeführt;
verschiedene NFS-Mounts desselben Exports wurden nicht getestet.

Ein weiterer isolierter Linux-Baustein prüft vorgegebene einzelne Dateinamen
relativ zu einem bereits geöffneten Zielverzeichnis mit `lstat`. Vorhandene
Dateien, Verzeichnisse und auch defekte Symlinks gelten als belegt; nur
`ENOENT` wird als zum Prüfzeitpunkt nicht vorhanden klassifiziert, andere
Fehler brechen die gesamte Prüfung ab. Verzeichnisidentität, Mount-ID und
erkennbare Änderungen während der Prüfung werden kontrolliert; entfernte
Verzeichnisse werden abgewiesen. Ein interner Aufrufer kann die Prüfung
auch nach Navigation durch eine explizit freigegebene Wurzel ausführen;
dabei gelten dieselben Symlink- und Mount-Grenzen wie beim Ordnerbrowser.
Linux-Tests und eine künstliche NFS-Probe prüfen diesen Weg. Die Prüfung
erstellt oder verändert keine Dateien. Sie ist nicht an API, Planung oder UI
angeschlossen. Sie prüft keine
Äquivalenz zwischen mehreren geplanten Schreibweisen, beweist keine
Pfadbindung, erkennt nicht jede parallele Änderung und reserviert keinen
Namen. Ein fehlender Eintrag ist keine Berechtigung zum Überschreiben oder
Ausführen; die gewählte manuelle Wartung und erneute Prüfung bleiben
erforderlich, ohne fremde Änderungen technisch auszuschließen.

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
   Journal und DB-Sicherungen getrennt und nachvollziehbar anwenden.
   Keine zusätzliche Medienbackupfunktion implementieren.

**Abnahme:** Die in Phase 2 definierte Fehler-Injektionsmatrix besteht für
Ausführung, Neustart, Resume und Rollback; Datenbankpfade, Library-IDs,
Dateien, Sidecars und Prüfsummen stimmen überein.
Insbesondere den Kopierweg vor/nach Zielprüfung, DB-Commit,
Journalpersistierung und Quellentfernung unterbrechen; die Quelle darf nie
ohne geprüfte Zielkopie entfernt werden. Rename und Rückverschieben ohne
Überschreiben sowie belegte Rückziele und verlorene/veränderte Dateien
testen. Fehlende/ungültige DB-Sicherung blockiert den Move; ein nicht
konfiguriertes Medienbackupziel darf kein zusätzliches Gate sein.

## Phase 5 – Folder Album Creator

**Ziel:** Den festgelegten Upstream kontrolliert in die bestehende Anwendung
integrieren.

1. Erst nach Phase 0 und bestandener Abnahme des Admin-/Job-Frameworks
   ausführen; Upstream-Revision und Python-Abhängigkeiten fest pinnen und
   reproduzierbar in den vorhandenen Container integrieren.
2. Einen eigenständigen Bereich „Ordner zu Alben“ vom Hauptbildschirm aus
   anbieten, nur für Administratoren und ohne Albumkontext. Quellordner,
   Filter, Albumbenennung und Profile werden dort konfiguriert;
   Vorprüfung, Vorschau, Bestätigung, Fortschritt und Ergebnis gehören zu
   diesem Bereich. Ein Platzhalter in der Album-Ordnerorganisation ist kein
   Ersatz für diesen Einstieg. Formularparameter typisieren und validieren;
   Kommando/Argumente ohne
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

Die Status- und Ordnerbrowser-Oberfläche, Journal- und Backupgrundlagen sowie
die oben beschriebenen synthetischen Datei-, PostgreSQL- und NFS-Proben sind
bereits vorhanden. Sie sind keine vollständige Vorschau oder Move-Engine.
Vorhandene Änderungen im Arbeitsverzeichnis erhalten; die konkreten
Nachweise und Grenzen in den jeweiligen Phasen beachten.

1. Schema-Kompatibilität fail-closed vervollständigen: der verbundene
   Preflight prüft `asset_file` detailliert und kontrolliert für `asset` und
   `library` die erforderlichen Spalten, Tabellenart, RLS sowie SELECT-Rechte
   auf den gelesenen Spalten. Noch offen sind vollständige Typ-/NULL-,
   Constraint-, Index- und Trigger-Fingerprints für `asset`/`library` sowie
   Migrationsinhalte. Übereinstimmende Migrationsnamen allein reichen nicht.
   Produktive Prüfungen nur mit gesonderter Freigabe und ohne Export von
   Fotos, Pfaden oder Zugangsdaten.
2. Den internen Verbund aus Albumaufnahme, Quell- und referenzierten
   Sidecar-Fingerabdrücken mit dem neuen DB-Asset-/Library-Snapshot
   abgleichen und nicht referenzierte Sidecar-Kandidaten ergänzen. Schema,
   Rechte, Row-Level Security, Dateizugriff und tatsächliche Mount-Zuordnung
   müssen für alle betroffenen Tabellen fail-closed geprüft werden. Die
   vorhandenen PostgreSQL-Leser und der jetzige Teil-Schema-Preflight allein
   sind noch kein vollständiger Preflight.
3. Die optionale PostgreSQL-Laufzeitkonfiguration ist jetzt vorbereitet:
   TCP-Verbindungen im internen Docker-Netzwerk, Passwortdatei statt
   Passwort-Environment und optionales TLS-CA-Zertifikat. Eine freigegebene
   read-only Live-Metadatenabfrage zeigte: `immichuser` ist Superuser, kann
   RLS umgehen und hat Schreibrechte auf `asset_file`, `asset` und `library`.
   Dieser Account darf nicht für den Mapper verwendet werden;
   `default_transaction_read_only` ersetzt keine Least-Privilege-Rechte. Der
   Schema-Preflight weist Superuser, BYPASSRLS, Tabellen-/Spaltenschreibrechte
   und DDL-Rechte nun fail-closed ab. Die dedizierte SELECT-only-Rolle
   `immich_gpx_reader` wurde eingerichtet und getrennt read-only geprüft.
   Der Admin-Endpunkt und die Albumansicht verwenden
   die Verbindung nun für eine begrenzte technische Datei-/Datenbankprüfung;
   eine produktive App-Verbindung wurde nicht ausgeführt; nur die
   ausdrücklich freigegebene Schema-/Rechtemetadatenabfrage lief getrennt.
   `ORGANIZATION_SOURCE_MAPPINGS` wird beim Start validiert und auf erlaubte
   `ORGANIZATION_ROOTS` begrenzt. Der Betreiber hat den synthetischen
   Host-Testordner read-only in Portainer eingebunden; der laufende Container
   sieht ihn mit `RW=false`, und sein Benutzer `1026:100` kann das Verzeichnis
   lesen. Der isolierte PostgreSQL-/Sidecar-Test lief danach erfolgreich und
   wurde bereinigt. Produktive Datenbank- oder Dateizugriffe fanden nicht
   statt. PostgreSQL-Verbindungsvariablen und Passwortdatei sind inzwischen
   eingerichtet und geprüft. Am 01.12.2026 wurde außerdem das lokale Image
   `immich-gpx-mapper:local-check` mit PostgreSQL-16.16-Clientwerkzeugen
   erfolgreich gebaut, aber nicht veröffentlicht oder im Mapper deployed.
   Mit gesonderter Betreiberfreigabe wurde der Testordner im Immich-Server
   read-only als `/external/dockertest` eingebunden, eine ausschließlich
   synthetische externe Bibliothek gescannt und ein Testalbum angelegt.
   Der bestätigte Originalpfad lautet
   `/external/dockertest/album-folder-synthetic-001.png`.
   Scan und Albumanlage erzeugten synthetische Immich-Datenbankeinträge;
   produktive Medien blieben unverändert. IDs und Prüfbefunde stehen im
   Entwicklungsstatus.    Die Quellpfadzuordnung
   `[{"immichPrefix":"/external/dockertest","rootId":"dockertest","segments":[]}]`
   und das aktualisierte lokale Image wurden danach mit ausdrücklicher
   Freigabe im bestehenden Mapper-Stack bereitgestellt (ohne Registry-
   Veröffentlichung). Healthcheck, Clientwerkzeuge und read-only Mount
   sind geprüft. Die read-only Evidenzprüfung am synthetischen Testalbum
   erreicht API und PostgreSQL erfolgreich, blockiert aber erwartungsgemäß
   dessen externes Asset (`external_asset`, `ready=false`). Kein Original
   und kein Sidecar wurde gehasht. Der Test bestätigt damit ausschließlich
   den Sperrpfad; die externe Testbibliothek eignet sich nicht für einen
   positiven Fingerprinting-Test unter den damaligen Regeln. Der Betreiber
   hat anschließend externe NAS-Bibliotheken ausdrücklich als gewünschten
   Funktionsumfang bestätigt. Die oben beschriebenen Library-/Quellpfad-
   Prüfungen ersetzen nun die pauschale Extern-Sperre im read-only
   Evidenzfluss. Nach 18 erfolgreichen gezielten Linux-Tests und
   erfolgreichem Frontend-/Backend-Build wurde das lokale Image
   `immich-gpx-mapper:external-evidence-20261201` bereitgestellt.
   Der erneute synthetische Live-Test über Endpunkt und Desktop-UI
   ergab `ready=true`: 1 geeignetes Asset, 1 gehashtes Original
   (147104 Bytes), 0 blockiert, 0 referenzierte Sidecars.
   Keine Moves oder Restores; eine erfolgreiche Quellprüfung ersetzt
   weiterhin keine Prüfung von Ziel-Library, Import-/Ausschlussregeln,
   Konflikten oder Scan-Koordination.
   In den globalen Admin-Einstellungen ist außerdem das spätere
   Preview-Leselimit (50 GB Standard, 1–200 GB) ergänzt; alte gespeicherte
   Einstellungen bleiben kompatibel und der technische Prüf-Endpunkt wendet
   das Limit an. Die vollständige Zielkonflikt-/Move-Vorschau ist offen.
4. Die vorhandenen reinen Konflikt- und Zielprüfungen in eine serverseitig
   verifizierte, reproduzierbare Vorschau mit Albumzugehörigkeiten,
   Sidecars, Library-Zuordnung und UI-Auflösung überführen. Entscheidungen
   und Gesamtplan an einen überprüften Stand binden; keine Live-Ausführung
   aus einer unvollständigen Vorschau ableiten.
   Als weitere Grundlage ist die Rückrichtung der konfigurierten
   Quellpfadzuordnung implementiert: Zielauswahl aus Root/Segmenten/Dateiname
   in einen eindeutigen Immich-Zielpfad übersetzen und durch Rückauflösung
   verifizieren. Ein interner Verbund kombiniert die Pfade mit den
   vorhandenen geplanten/belegten Zielkollisionen und sicheren
   Dateisystembeobachtungen (höchstens 1000 Zieldateien einschließlich
   Sidecars). Die darauf aufbauende read-only Album-Zielvorprüfung ist
   inzwischen lokal über Admin-API und Album-UI erreichbar:
   vorhandenen Ordner vorläufig auswählen und ausdrücklich prüfen.
   Sie liest zunächst die vollständige Quellevidenz und prüft dann alle
   Libraries auf eindeutige Importpfade, Eigentümer und Ausschlussmuster.
   Originale/Sidecars behalten ihre Dateinamen direkt im gewählten Ordner;
   keine Ordneranlage. Library-Wechsel und interne Upload-Konvertierungen
   sind blockiert.
   Glob-Semantik wie Immich 3.3.5 mit `picomatch`, `nocase: true`;
   ungültige Klammermuster werden zusätzlich strikt abgewiesen.
   Erneute Library-, Asset-, Sidecar- und Albumprüfungen erkennen
   zwischenzeitliche Änderungen. Das ist keine atomare Momentaufnahme
   oder Reservierung. Globales Leselimit und 120-Sekunden-Frist bleiben
   aktiv; maximal 1000 Zieldateien und 1000 Libraries.
   Frontend-/Backend-Build, 32 gezielte Linux-Tests als Nicht-Root und
   synthetische Desktop-UI-Proben bestanden. Mit gesonderter Freigabe wurde
   das lokale Image `immich-gpx-mapper:target-preflight-20261201-235354`
   im bestehenden Mapper-Stack bereitgestellt; Health, Image-Layer,
   Clientwerkzeuge und read-only Test-Mount sind geprüft.
   Nach erneuter manueller Anmeldung bestätigte die authentifizierte
   read-only Live-Zielprüfung über Desktop-UI und Endpunkt den erwarteten
   Sperrpfad: vorhandener Originalordner, 1 belegtes Ziel,
   `target_unchanged`, `checksPassed=false`. Originalhash unverändert.
   Nach zusätzlicher ausdrücklicher Freigabe wurde ausschließlich der
   leere synthetische Unterordner `target-preflight-test` angelegt und
   als Testziel belassen. Der konfliktfreie Live-Test über Desktop-UI
   und Endpunkt ergab `checksPassed=true`: 1 Zieldatei,
   0 geplante/belegte Namenskonflikte und 0 Library-Blocker.
   Ziel danach weiterhin leer, Originalhash unverändert, keine Moves
   oder Immich-Scans. NAS-UID-Zuordnung und tatsächlicher read-only
   Zugriff sind im Entwicklungsstatus dokumentiert; Schreibrechte
   sind damit ausdrücklich nicht bestätigt.
   Betreiberentscheidung für die erste Version: Verschieben ausschließlich
   innerhalb derselben externen Library; auch ein Wechsel zwischen Libraries
   desselben Eigentümers bleibt gesperrt. Eigentümerwechsel und interne
   Upload-Konvertierung gehören ebenfalls nicht zum freigegebenen Umfang.
   Die nächste lokale Teilstufe ist inzwischen implementiert:
   versionierte, verschlüsselt gespeicherte Dateivorschau für ein Album,
   mit Original-/Sidecar-Pfaden, Größen, SHA-256, konservativem
   Kapazitätsvergleich und explizitem Überspringen ganzer geprüfter Assets.
   Live-Photo-Paare werden gemeinsam behandelt; Namenskollisionen werden
   nach Entscheidungen neu berechnet. Entscheidungen werden nur nach
   erneutem Lesen aller Quellen/Ziele und passendem Snapshot/Versionsstand
   gespeichert. Ein leeres Restprogramm ist keine Move-Freigabe.
   Eigene Vorschauen sind nach Neuladen als alte Momentaufnahmen sichtbar,
   können aber gezielt verworfen werden. Die bestehende Mapper-
   Sicherungs-/Restore-Logik ist einschließlich älterer Sicherungen
   ohne Vorschautabelle angebunden.
   Frontend-/Backend-Build, 56 gezielte Linux-Tests als Nicht-Root und
   isolierte Desktop-/Tastatur-/Fehler-/Reload-Proben bestanden.
   Nach ausdrücklicher Freigabe wurden eine verschlüsselte Mapper-
   Sicherung erstellt und das lokale Image
   `immich-gpx-mapper:move-preview-20261202-083809` im bestehenden
   Mapper-Stack bereitgestellt. Rückfallimage, Image-Layer, Health,
   Tabellenmigration und unveränderte synthetische Dateien sind geprüft.
   Nach erneuter manueller Anmeldung bestand auch der authentifizierte
   synthetische Live-Test: eine aktive Datei, 147104 Byte, keine Blocker,
   gespeicherter Stand nach Reload, leeres Restprogramm nach Überspringen
   korrekt gesperrt. Erneutes Berechnen ergab die ursprüngliche Revision.
   Ein verschlüsselter synthetischer Teststand bleibt gespeichert;
   Originalhash unverändert und Testziel weiterhin leer.
   Der lokale Mehralbum-Zielvergleich ist anschließend als read-only
   Admin-API und Abschnitt in der bestehenden Dateivorschau ergänzt:
   zwei bis zehn eigene gespeicherte Revisionen, erneutes Lesen aller
   Quellen/Ziele in zwei Durchläufen unter gemeinsamer Frist und
   gemeinsamem Bytebudget, maximal 1000 Dateizuordnungen.
   Gleiche Immich-Ziele werden dedupliziert, verschiedene Ziele eines
   Assets als ungelöste Konflikte mit ihren Alben angezeigt.
   Individuelle Skips lösen keine globalen Konflikte; alle Assets zählen.
   Kein Gesamtplan wird gespeichert. Build, 62 Linux-Tests und isolierte
   UI-Proben bestanden. Nach neuer ausdrücklicher Freigabe wurde eine
   verschlüsselte Mapper-Sicherung erstellt und
   `immich-gpx-mapper:preview-comparison-20261202-091258` im bestehenden
   Mapper-Stack bereitgestellt. Health, Image-Layer, Rückfallimage,
   unverändertes Original und read-only Test-Mount sind bestätigt.
   Ein zweites synthetisches Album mit demselben bestehenden Testasset
   wurde freigegeben über die Immich-API angelegt
   (`5e87034c-1f2e-4570-a9ef-fc8af0a5ca91`).
   Nach erneuter manueller Anmeldung bestand der Mehralbum-Live-Test:
   gleiches Testziel ergibt eine deduplizierte Zuordnung, abweichendes
   Originalverzeichnis genau einen ungelösten Konflikt. Ein lokaler Skip
   löst den globalen Konflikt nicht. Abschließend beide Vorschauen mit
   gleichem leerem Testziel, ohne Skips, gespeichert belassen.
   Vergleich verändert gespeicherte Vorschauen nicht; Originalhash
   unverändert, Ziel leer, keine Moves oder Scans.
   Der folgende Teilstand ergänzt ausdrückliche globale Ziel-/
   Überspringen-Entscheidungen. Anwenden bindet an eine deterministische
   Vergleichskennung und vollständige Konfliktoptionen und prüft alle
   Vorschauen erneut. Live-Photo-Paare erhalten dasselbe Ziel oder werden
   gemeinsam übersprungen. Die aktive deduplizierte Dateizahl,
   konservativer Bytebedarf und neu berechnete Dateinamenskollisionen
   werden angezeigt; belegte Ziele und Library-Blocker bleiben erhalten.
   Noch ungelöste Assets sind nicht in diesen Dateizählern enthalten.
   Diese globalen Entscheidungen bleiben bewusst flüchtig; keine neue
   Speicherung, keine Move-Freigabe. Nach neuer ausdrücklicher Freigabe
   wurde eine verschlüsselte Mapper-Sicherung erstellt und
   `immich-gpx-mapper:global-decisions-20261202-100741` ausschließlich
   im Mapper-Stack bereitgestellt. Rückfallimage, Image-Layer,
   Transferarchiv-Hash, Health und unveränderte synthetische Dateien geprüft.
   Nach erneuter manueller Mapper-Anmeldung bestand die authentifizierte
   Live-Probe an beiden vorhandenen synthetischen Alben: leeres Ziel mit
   einer deduplizierten Datei und 147104 Byte, Originalziel mit
   beibehaltenen Dateiblockern, globaler Skip und Rückkehr zu ungelöst.
   Resolver verändert keine gespeicherten Einzelalbumvorschauen;
   Reload verwirft globale Entscheidungen. Abschließend beide
   ursprünglichen Vorschauversionen ohne Skips für das leere Testziel
   wiederhergestellt. Originalhash unverändert, Ziel leer,
   Health HTTP 200, Restart-Zähler 0, Test-Mount weiterhin read-only.
   Der folgende lokale Teilstand speichert nun vollständige verschlüsselte,
   versionierte Gesamtentwürfe je Konto/Albumauswahl: komplette Vorschauen,
   Entscheidungen, Zuordnungen, Skips, Konflikte und Dateiblocker.
   Neue Version bei jedem Speichern, transaktionale erwartete Revision,
   maximal 100 Entwürfe je Konto und 16 MiB je Entwurf; keine Historie.
   Zustand immer `draft`, `executionAllowed=false`, auch bei null Blockern.
   Speichern liest Quellen und Ziele erneut; Restore validiert die
   Entwürfe vor Änderungen. Ältere Backups ohne Tabelle bleiben importierbar,
   alte Mapper-Versionen akzeptieren die neue Backup-Tabelle nicht.
   UI: gespeicherter Stand nur als alte Momentaufnahme, ausdrücklich
   übernehmen erst nach identischem frischem Vergleich und anschließend
   erneut prüfen. 80 Linux-Tests und Build bestanden; isolierte Browserprobe
   für Speichern/Reload/Übernahme/Skip/ungelöst, stale Versionen, Verwerfen,
   Albumwechsel, Tastatur und schmale Darstellung bestanden.
   Nach ausdrücklicher Freigabe verschlüsselte Mapper-Sicherung erstellt,
   `immich-gpx-mapper:overall-drafts-20261202-111615` gebaut und ausschließlich
   im Mapper-Stack bereitgestellt. Rückfallimage bewahrt, Transferarchiv-Hash/
   Image-Layer und Runtime geprüft, Transferarchive entfernt.
   Health HTTP 200, Restart-Zähler 0, neue leere Plan-Tabelle vorhanden,
   beide Einzelvorschauen erhalten, Original unverändert, Ziel leer,
   Test-Mount read-only. Nach manueller Anmeldung bestand die freigegebene
   Live-Probe: verschlüsselten Entwurf speichern/Runtime-validieren,
   Reload und ausdrückliche Übernahme mit erneuter Prüfung, neue Version
   bei Neuspeichern, stale Speicherrequest HTTP 409, beibehaltene
   Originalziel-Blocker, Skip/null Dateien, ungelöster und konfliktfreier
   Entwurf sowie präzises Verwerfen.
   Alle Testentwürfe entfernt; beide Einzelvorschauen frisch ohne Skips
   am leeren Testziel belassen. Die aktuellen Revisionen nach Bereitstellung
   sind neu; alte Kennungen wurden nicht ungeprüft übernommen.
   Originalhash unverändert, Ziel leer, Health HTTP 200, Restart-Zähler 0,
   Test-Mount read-only. Kein Move, Scan, PostgreSQL-Schreiben oder Restore.
   Der folgende lokale Sicherheitsbaustein ergänzt beobachtete
   Datei-/Verzeichnisidentitäten für Originale, Sidecars und Zielordner.
   Wiederverwendung vorhandener gepinnter Deskriptoren, keine zusätzlichen
   Datei-Lesedurchläufe. Vergleich und Speichern verweigern beobachtete
   Quell-/Zielaliase und widersprüchliche gemeinsame Pfadidentitäten mit 409,
   auch bei lokalen Skips. Keine automatische Alias-Zusammenführung:
   Zuordnungen manuell klären, Einzelvorschauen neu berechnen.
   Alte Vorschauen/Entwürfe bleiben lesbar und restorefähig, werden ohne
   Identitäten aber als ungeprüft angezeigt; echte Neuberechnung ändert
   den Snapshot. NFS-Exporte mit verschiedenen Gerätekennungen bleiben
   eine nicht durch diese Beobachtung ausgeschlossene Aliasquelle.
   Dieser Sicherheitsbaustein ist noch nicht deployed; laufendes Image bleibt
   `immich-gpx-mapper:overall-drafts-20261202-111615`. Keine produktiven
   Mounts ändern und keine Aliasdateien auf der Zielinstallation anlegen.
   Lokal ebenfalls ergänzt: snapshotgebundene opaque Ziel-Gerätekennung
   und optionale globale `capacity`-Ausgabe für aktive, aufgelöste
   Originale/Sidecars. Pro beobachtetem Gerät deduplizierten Bedarf
   summieren, kleinste verfügbare Zielbeobachtung verwenden; andere Geräte
   kompensieren keinen Fehlbetrag. Dateiblocker sparen keinen Bedarf,
   lokale Skips sind keine globalen Skips, ungelöste Assets fehlen im
   aktiven Teilbedarf. Separater Datei-Backup-Grundbedarf für je eine
   vollständige zusätzliche Kopie; DB-Dump, Mapper-Sicherung, Journal,
   Overhead und Aufbewahrung nicht enthalten. Backupziel nicht geprüft.
   Gleicher Speicherpool bedeutet addierten Ziel-/Backupbedarf.
   Fehlende Gerätekennungen alter Vorschauen/Entwürfe bleiben lesbar,
   aber ohne Kapazitätsnachweis. UI zeigt gespeicherte Werte nur als alte
   Momentaufnahme. Noch kein Deployment; Nutzer hat lokales Weiterarbeiten
   gewählt. Isolierte Browserprobe: kombinierter Fehlbetrag trotz einzeln
   ausreichender Ziele, Backuphinweis, Speichern/Reload/explizite Übernahme,
   Legacywarnung und Alias-409 ohne veraltete Zusammenfassung bestanden;
   390-Pixel-Ansicht ohne Überlauf. Nur synthetische injizierte HTTP-Daten,
   keine Live-Dateien oder Mounts; temporäre Fixture/Server entfernt.
   Abschlussvalidierung: Frontend-/Backend-Build bestanden; 57 gezielte
   Linux-Tests (56 bestanden, 1 erwarteter Plattform-Skip), dazu
   3 Windows-Digest-/Guard-Tests bestanden. Strikter Frontend-API-Check
   nur mit bekannter `value.counts`-Diagnose. Grenzen, große Summen,
   Recheck-Frische, Parser, Legacy, verschlüsselte Entwürfe und
   Backup/Restore einschließlich Gerätekennung geprüft.
   Weiterer lokaler Baustein: Quell-Skip-Auswahl in der diagnostischen
   Evidenzprüfung, gebunden an Inventar-/DB-/Konfigurationsrevision und
   aktuelle Gründe. Gültige blockierte Live-Photo-Paare gemeinsam,
   übersprungene Dateien ungeprüft; verbleibende Originale/Sidecars
   behalten sämtliche Fingerprint-/Alias-/Budgetprüfungen.
   HTTP 400 für fehlerhafte Eingaben, HTTP 409 bei veraltetem Stand.
   Nur flüchtige Teilprüfung, keine Übernahme in Ziel-/Dateivorschau oder
   Gesamtentwurf; deren Teil-Evidenzsperre bleibt bestehen.
   Isolierte Browserprobe mit synthetischen Antworten: Gruppenauswahl,
   Teilstatus, Reset, verspätete Albumantwort, 409, Reload, Tastatur und
   390-Pixel-Ansicht bestanden; Fixture/Server entfernt.
   Frontend-/Backend-Build, strikter Frontend-API-Typecheck und 48 gezielte
   Linux-Tests ohne Fehler/Skips bestanden. Das im Evidenzparser direkt
   betroffene `value.counts`-Narrowingproblem ist damit ebenfalls behoben.
   Danach lokal umgesetzt: persistierter Ausschlussvertrag mit Inventar-/
   Grundbindung. Separate ausdrückliche Übernahme in Teilvorschauen,
   ungeprüfte Quellen getrennt ohne Dateiplatzhalter, immer
   `checksPassed=false`; mindestens eine geeignete Quelle erforderlich.
   PUT behält Ausschlüsse, normale Zielvorprüfung bleibt vollprüfend.
   Betreiberentscheidung bei Mehralbum-Widerspruch: ausdrücklich global
   bestätigen oder alle betroffenen Vorschauen ohne Ausschlüsse neu berechnen.
   Union einschließlich ausgewählter Live-Photo-Partner; offene und bestätigte
   Quellen separat von normalen globalen Ziel-Skips. Alte widersprüchliche
   Momentaufnahmen ausdrücklich ungeprüft anzeigen; direkte Planspeicherung
   sperren. Separate bestätigte Globalausschluss-Aktion berechnet alle
   ausgewählten Einzelvorschauen neu, prüft abschließend zweimal und ersetzt
   erst danach gemeinsam/atomar mit Versionsprüfung. Geheilte/geänderte
   Gründe, neue Blocker oder Konflikte brechen ohne Teilübernahme ab.
   Sämtliche Lesungen teilen ein Bytebudget und 120 Sekunden; Vergleich
   höchstens 1.000 Dateien/Ausschlusseinträge einschließlich Mehrfachzählungen.
   Legacy-/Backupkompatibilität ohne Migration, Bestätigungen nach Reload
   nur ausdrücklich und nach Recheck wiederverwenden.
   83 gekoppelte Linux-Tests ohne Fehler/Skips und isolierter synthetischer
   Browserweg einschließlich globaler Neuberechnung, Versionsübernahme,
   Planspeicherung/-Reload, offener Bestätigung, 409, Albumwechsel,
   Tastatur und 390-Pixel-Ansicht bestanden. Kein Deployment.
   Danach lokal umgesetzt: optionale `capacityPoolId` je `ORGANIZATION_ROOTS`-
   Eintrag, streng validiert und in Vorschauen nur als snapshotgebundener Hash.
   Gleiche Geräte oder konfigurierte Pools verbinden Kapazitätsgruppen
   transitiv; BigInt-Bedarf gemeinsam summieren, kleinste freie Beobachtung
   verwenden, nie Kapazitäten addieren. Unterschiedliche Poolkennungen
   teilen gleiche Geräte nicht auf. Widersprüchliche Root-/Zielzuordnungen
   einschließlich vorhanden/fehlend verweigern; Konfigurationsänderungen
   verlangen neue Einzelvorschauen. Alte Stände ohne Pool bleiben exakt
   lesbar, UI warnt bei fehlender Zuordnung. Keine Migration und keine
   Änderung an produktiven Roots/Mounts. Build, strikter API-Typecheck,
   101 unterschiedliche gezielte Linux-Tests in gekoppelten Teilmengen
   sowie synthetische Browserprobe mit exakter Kapazitätsgrenze,
   Legacy-Warnung, 409, Tastatur und 390-Pixel-Ansicht bestanden.
   Physischer Nachweis der
   Export-/Mount-/Speicherpool-Zuordnung und vollständigen Kapazitätsnachweis
   für Move-Kopierplatz, DB-Sicherung und Journal ebenfalls in die
   reproduzierbare Gesamtvorschau überführen. Kein Live-Start
   aus einem gespeicherten Gesamtentwurf.
5. Journal, DB-Sicherung, tatsächliche Datei- und Datenbankänderungen sowie
   Wiederaufnahme und abgestimmte Wiederherstellung zuerst ausschließlich
   an synthetischen Daten end-to-end implementieren und an allen
   Unterbrechungsstellen prüfen. NFS-Caching, asynchroner Export und
   Alias-/No-Overwrite-Semantik bleiben gesonderte Risikopunkte.
   Lokal ergänzt: gekoppelte rein lesende Kopier-Recovery-Klassifikation
   eines Originals mit höchstens zwei Sidecars und exakt zugeordneten
   DB-Pfadänderungen. Unterscheidet Kopierfortschritt, ungeklärten DB-Ausgang,
   notwendige Quellentfernung und unbestätigte Dateiausgänge. Veränderte/
   fehlende Dateien und widersprüchliche Stände blockieren; jede Ausgabe
   ausdrücklich ohne automatische Recovery-Freigabe.
   Backendbuild und 53 gezielte Linux-Tests bestanden, einschließlich
   180 Datei-/DB-Evidenzkombinationen, echter synthetischer Kopie ohne
   Überschreiben, Journal-Reopen und unverändert wirksamen Schreibsperren.
   Inzwischen lokal ergänzt: eigenes dauerhaftes Kopiergruppenmodell im
   bestehenden Operations-SQLite mit Zielanlageabsicht/-besitz,
   Zielprüfung samt Datei-/Verzeichnissync, DB-Absicht/-Nachherstand und
   Quellentfernungsabsicht/-bestätigung. Atomare Fehler-/Recoverysperre,
   CAS, striktes Replay und gruppenübergreifende Plan-/Asset-/Pfad-/
   Identitätsbindung. Keine Vermischung mit Legacyjournal, kein vorzeitiges
   `confirmed`, keine Freigabe des Gesamtabschlusses. Interner injizierbarer
   Ablauf mit Voraussetzungsprüfung vor jeder Mutation, Cancellation und
   expliziter Fehlerweitergabe; keine automatische Wiederaufnahme.
   Optionaler Adminstatus zeigt nur transaktional konsistente Zähler/
   Phasen/Fehlercodes in Ordnerorganisation und Sicherungsverwaltung.
   Getestet an privaten Linux-Dateien mit simuliertem DB-Commit,
   Prozessabbruchgrenzen und Fehler-Injektion; noch kein produktiver Treiber
   oder Mutationsendpunkt.
   Gesamtbuild, strikter API-Typecheck und 93 gekoppelte Linux-Tests
   ohne Fehler/Skips bestanden. Synthetische Browserprobe bestätigt
   Status-/Fehleranzeige, fehlertolerantes Entfernen alter Anzeigen,
   weiterhin gesperrten Import trotz vollständiger Zähler sowie
   390-Pixel-Layout ohne horizontalen Überlauf.
   Nächster Ausführungsbaustein: gepinnte sichere Dateioperationen mit
   Metadatenerhalt und echte DB-CAS-Transaktion entwickeln, an isolierten
   Testdaten samt Backup/Wartung und expliziter Gesamt-Recovery prüfen.
   Crash zwischen Zielanlage und journalisiertem Zielbesitz bleibt
   manuell; Rückrichtung im Phasenmodell ersetzt keine Kompensation.
   NFS-/Alias-/Persistenzgarantien und Live-Photo-Gesamtgruppen gesondert
   nachweisen, bevor eine Ausführung angebunden wird.
6. Die beschlossene manuelle Wartungsbestätigung für Lauf und erneute
   Recovery umsetzen; sie ist keine technische Sperre externer Zugriffe.
   Backup-Secrets, Socket-Mount, Rollen und getrennte Aufbewahrung gemäß
   den bereits dokumentierten Entscheidungen anbinden und vor dem
   produktiven Einsatz getrennt prüfen.
7. Creator 2.0.3 mit `immichpy==9.2.4` in einer isolierten Immich-Instanz
   validieren, Abhängigkeiten vollständig sperren und die CREATE-Vorschau
   unabhängig vom schreibenden Skript berechnen.
8. Je Schritt gezielte Tests, Build und gegebenenfalls Linux-/
   NFS-Proben wiederholen. Die bereitgestellte Node-26-Laufzeit liegt im
   Sitzungsspeicher und ist keine dauerhafte Systeminstallation.

Produktive Moves, PostgreSQL-Schreibzugriffe, Restores und Deployment
bleiben bis zum Bestehen aller Sicherheits- und Recovery-Gates sowie einer
separaten Freigabe gesperrt.

## Isolierte Immich/NAS-Integration nach Betreiberfreigabe

Der Betreiber hat im Anschluss ausdrücklich `isolated-server` gewählt:
Eine separate Testinstanz mit eigener DB und ausschließlich synthetischen
RW-Dateien ist erlaubt. Diese Freigabe umfasst keine produktiven Moves,
keinen Eingriff in den produktiven Immich-Stack und kein Mapper-Deployment.

- Compose-Projekt: `mapper-e2e-6ad52af7`, Konfiguration aus
  [compose.organization-e2e.yml](../deploy/compose.organization-e2e.yml).
  Immich 3.3.5, PostgreSQL 16.10 und Redis per Image-Digest gepinnt.
  Internes eigenes Netzwerk, keine Hostports und keine produktiven Mounts.
- Eigener Zustand auf dem Server:
  `/mnt/ssd/docker/mapper-e2e-6ad52af7`.
  Nur dessen `client`-Verzeichnis wird an Testhelfer übergeben.
  Private Testpasswörter/API-Key/PGPASSFILE liegen dort mit 0600;
  übergeordnete Secretverzeichnisse 0700. Keine Secrets im Repository,
  in Konsolenausgaben oder hier dokumentiert.
- Ausschließlich neu erzeugte Medien unter
  `/mnt/nas/Daten/temp/dockertest/mapper-e2e-6ad52af7/source` und `target`.
  PNG mit 461 Byte plus XMP, kein Zugriff auf echte Bilder. Die zuvor
  vorhandene synthetische Testdatei außerhalb dieses Unterordners blieb
  unverändert. Keine zusätzliche Bildersicherung angelegt.
- Eigene benannte Volumes für PostgreSQL, Uploads und Unixsocket.
  `scripts/organization-e2e/bootstrap.mjs` richtet nur diesen markierten
  Testkontext ein; `roles.sql` verweigert andere Datenbanken/Benutzerstände.
  Testrollen: `mapper_e2e_mover`, `mapper_e2e_backup`, `mapper_e2e_restore`.
  Passwörter werden separat privat provisioniert, nicht in der SQL-Datei.

### Tatsächlich bestanden

1. Neues PNG samt XMP durch echte Immich-Library eingelesen.
2. NAS-Mountprobe: gleiche beobachtete Gerätekennung, unterschiedliche
   Mount-IDs, Rename zwischen beiden Bind-Mounts scheitert mit `EXDEV`.
   Gleiche HDD oder `st_dev` rechtfertigt dort keinen Rename.
3. Echte Datei-/Verzeichnissynchronisierung, SHA-256-/Größenprüfung und
   Kopierjournal über den internen Runner. Erst bestätigter DB-Commit,
   dann Quellentfernung. UID/GID/Unixmodus und mtime unter 1 ms Abweichung
   für genau diese synthetischen Dateien geprüft.
4. Echter CAS-Commit beider Pfade unter einer Rolle mit
   `UPDATE(asset.originalPath)` und `UPDATE(asset_file.path)`.
   Kein Superuser, Bypass-RLS, Insert, Delete oder Library-Update.
   Unerlaubter Library-Update tatsächlich verweigert; Fehler zwischen
   Original- und Sidecar-Update rollt die Transaktion zurück.
5. Custom-Dump über separaten SCRAM-authentisierten Unixsocket unter
   lesender Backupidentität; `pg_dump`/`pg_restore` jeweils 16.16.
   Archiv 19.075.488 Byte, Größe/Hash und Inhaltsverzeichnis geprüft.
   Restore unter eigener Identität in `immich_e2e_restore` bestanden:
   Asset und Sidecar passen zu den ursprünglichen Pfaden.
6. Explizite Test-Dateikompensation ohne Überschreiben, Hashprüfung und
   Sync; ausschließlich die Testinstanz auf die wiederhergestellte DB
   umgestellt. Deren Asset- und Original-API liefern wieder die passende
   Quelle und identische PNG-Bytes.
7. Produktionscontainer-IDs, Startzeiten und Image-IDs vorher/nachher
   unverändert. Teststack anschließend vollständig gestoppt, nicht gelöscht.

Skripte:
[Backup](../scripts/organization-e2e/backup.mjs),
[Kopierexperiment](../scripts/organization-e2e/copy.mjs),
[API-Restoreprüfung](../scripts/organization-e2e/verify-restore.mjs).
Sie sind bewusst feste, begrenzte Experimente außerhalb der normalen
Unit-Testsuche. Nicht gegen andere Roots/DBs ausführen oder als produktive
Treiber aufrufen. Sie ersetzen weder eine vollständige Album-/Live-Photo-
Prüfung noch eine allgemeine Recovery- oder Restore-Implementierung.
Der Wartungsmarker ist eine Testbehauptung nach extern geprüftem Stop,
keine technische Docker-/Writer-Sperre im Mapper.

### Erhaltener Zustand und nächster Einstieg

**Wichtig:** Das Journal unter `client/copy-operation` bleibt absichtlich
`recovery_required`; nicht löschen oder entsperren. Die ursprüngliche
Test-DB `immich_e2e` enthält den Nachherstand. Die Quellen sind wiederhergestellt
und passen zu `immich_e2e_restore`; `runtime.env` bindet die Testinstanz über
`E2E_DATABASE_NAME=immich_e2e_restore` an genau diese DB. Nicht versehentlich
mit dem Compose-Standard auf die ursprüngliche Test-DB zurückwechseln.
Testberichte unter `client/files-restored.json` und
`client/api-restore-verified.json` sind erhalten. Zugangsdaten nicht ausgeben.

Zum bewussten Start des bereits vorhandenen Teststacks auf dem Server:

```sh
docker compose --project-name mapper-e2e-6ad52af7 \
  --env-file /mnt/ssd/docker/mapper-e2e-6ad52af7/runtime.env \
  --file /mnt/ssd/docker/mapper-e2e-6ad52af7/compose.yml \
  up -d --pull never --wait --wait-timeout 180
```

Wartungsmarker danach nicht als aktuelle Stopbestätigung verwenden.
Die vorhandenen mutierenden Experimente nicht blind erneut ausführen:
exklusive Dateien, Restoreziele und Journal sperren absichtlich Wiederholung.
Weitere Fälle benötigen einen getrennten frischen Testkontext oder eine
explizit geplante Wiederherstellung. Zum Stop denselben Compose-Aufruf mit
`stop` statt `up ...` verwenden. Kein `down --volumes` und kein rekursives
Löschen von Medien-/Zustandsverzeichnissen.

Historische Metadatenentscheidung des Betreibers: ausdrücklich `strict-preserve`
(für Zielrechte durch die Entscheidung am Ende dieses Dokuments ersetzt).
Eigentümer, Dateirechte einschließlich ACLs/erweiterter Attribute und
erhaltenswerte Zeitstempel strikt erhalten. Nicht sicher erhaltbare oder
unvollständig prüfbare Fälle müssen vor dem Lauf blockieren; keine stille
Normalisierung und kein automatischer privilegierter Helfer. Die Regel
gilt auch für Wiederherstellung und wird in beiden Adminstatusanzeigen
erklärt. Vorhandene Größen-/Hashprüfungen ersetzen den Nachweis nicht.

Beobachteter Hintergrund: Prozess-UID 1026, neu angelegte Datei
in dieser NAS-Testfreigabe UID 1024; Wechsel auf tatsächlich andere UID
1025 scheitert mit `EPERM`. Nicht als allgemeine Mappingregel anderer
Freigaben interpretieren. ACLs, xattrs und exakte Nanosekunden wurden
nicht nachgewiesen. Client-Mount ist NFSv4; `getfacl`, `getfattr` und
`nfs4_getfacl` sind auf dem Dockerhost derzeit nicht vorhanden.
Der begrenzte synthetische Kopiertest ist deshalb keine vollständige
Abnahme der inzwischen verbindlichen strikten Metadatenpolitik.

Anschließende Leseprobe mit
[Dockerfile.organization-e2e-metadata](../deploy/Dockerfile.organization-e2e-metadata)
und eigenem Image `mapper-e2e-6ad52af7-metadata:v1` durchgeführt.
Nur im Testimage `acl` 2.3.1-3, `attr` 2.5.1-4 und `nfs4-acl-tools`
0.3.7-1 ergänzt; keine Hostpakete, kein produktives Mapperimage verändert.
Container läuft als 1026:100, ohne Netzwerk, nur synthetischer Mount read-only.
Ergebnis für das PNG:

- POSIX-ACL: nur `user::rw-`, `group::r--`, `other::---`.
- Allgemeine xattr-Liste leer, aber ausdrücklich angeforderte
  `system.nfs4_acl` meldet `Operation not supported` und Exit 1.
- `nfs4_getfacl` meldet ebenfalls `Operation to request attribute not supported`,
  jedoch mit leerem stdout und **Exit-Code 0**. Das darf kein Erfolgskriterium sein.

Damit sind volle ACL-Sichtbarkeit und Erhalt nicht bewiesen. Gemäß
Betreiberentscheidung solche NAS-Fälle vor Ausführung blockieren, bis
NAS-/NFS-seitige Metadaten-/ACL-Sichtbarkeit und tatsächlicher Erhalt
nachgewiesen sind. Keine stille Reduktion auf POSIX-Modusbits; keine
automatische Änderung der NAS-Freigaben oder Privilegien.
Der Testhelper hat keinerlei ACLs/xattrs verändert und keinen Dienst
dauerhaft gestartet. Der übrige Teststack bleibt gestoppt.

### Betreiber-Nächster-Schritt: ausschließlich lesende NAS-Prüfung

Der Betreiber hat anschließend `nas-guidance` gewählt. Keine NAS-
Konfiguration, Exportregel, Benutzerzuordnung oder Rechte verändern.
`Operation not supported` beweist nicht, dass die NAS keine ACLs besitzt,
sondern nur den fehlenden vollständigen Nachweis über diesen NFS-Zugriff.
Mehr Clientrechte oder Root sind deshalb keine belegte Lösung.

Falls die NAS Synology DSM verwendet:

1. In der Systemsteuerung im Info-Center Modell und DSM-Version ansehen.
2. Unter Dateidienste > NFS die aktivierten/maximalen NFS-Versionen
   und gegebenenfalls angezeigte NFSv4-Domäne nur ansehen.
   Der Client verwendet im bisherigen Versuch bereits NFSv4; allein die
   Versionsaktivierung beweist keine verfügbare ACL-Übertragung.
3. Gemeinsamer Ordner > Daten > Bearbeiten > NFS-Berechtigungen:
   die bestehende Regel des Dockerhosts nur öffnen. Aktuelle Werte für
   Privileg, Squash/Benutzerzuordnung, Sicherheitsvariante und Asynchron
   notieren. Dialog anschließend mit Abbrechen verlassen, nicht speichern.
   Insbesondere keine Empfehlung pauschal übernehmen, alle Benutzer zu
   Admin zuzuordnen oder Everyone/Jedem Vollzugriff zu geben.
4. In File Station ausschließlich den neu erzeugten Testbereich
   `Daten/temp/dockertest/mapper-e2e-6ad52af7` betrachten.
   Für `source`, `target` und das synthetische PNG die Eigenschaften >
   Berechtigungen ansehen; falls vorhanden unter Erweiterte Optionen den
   Berechtigungsinspektor verwenden. Nur feststellen, ob erweiterte/
   geerbte ACL-Einträge vorhanden sind und ob die beiden Ordner abweichen.
   Keine Vererbung umstellen oder Rechte auf Unterordner anwenden.
5. Für die weitere Klärung genügen NAS-Modell/DSM-Version, technische
   NFS-Regelwerte und die Aussage, ob erweiterte/vererbte ACLs sichtbar sind.
   Keine Kennwörter, API-Keys, privaten Dateinamen oder personenbezogenen
   Benutzer-/Gruppennamen übertragen; diese in Screenshots schwärzen.

Andere NAS-Systeme benötigen die entsprechenden Export-/ACL-Ansichten
ihres Herstellers; DSM-Menüs nicht ungeprüft übertragen.

Offizielle Erläuterungen:
[Synology NFS-Berechtigungen](https://kb.synology.com/de-de/DSM/help/DSM/AdminCenter/file_share_privilege_nfs?version=7),
[Synology ACL-Verwaltung und Berechtigungsinspektor](https://kb.synology.com/en-us/knowledgebase/tutorials/630).
Diese Quellen beschreiben Einstellungen/Ansichten, sind aber kein Nachweis,
dass die konkrete NAS-Freigabe vollständige NFSv4-ACLs bereitstellt.

Restoregrenzen: Erweiterungen wurden im leeren Ziel administrativ
vorinstalliert; Owner, ACLs und Kommentare wurden nicht restauriert.
Die neue DB läuft hier nur unter dem dedizierten isolierten App-Setup.
Produktive Rollen-/Eigentümerzuordnung, authentisierte Archivprüfung,
automatische Dateikompensation, Abschlussprüfung und Recovery-UI fehlen.
Der separate Adminbereich „Ordner zu Alben“ ist inzwischen mit Konfiguration
und separat berechneter read-only CREATE-Vorschau vorhanden; ausführende
Creator-Integration und produktive Freigabe bleiben offen.

### Fortsetzung: eigenständiger Creator-Konfigurationsbereich

Lokal umgesetzt, nicht produktiv bereitgestellt:

- Admin-Einstieg auf der Albumübersicht ohne Albumauswahl, eigene
  Querynavigation `/?view=folder-albums` und Sperre direkter Nichtadmin-Aufrufe.
- Persönliche Profile mit Quellordnerbrowser, Albumebenen, Trennzeichen und
  Berücksichtigung bereits zugeordneter Assets. Kein neues Login, kein
  zusätzlicher Dienst, keine neuen Zugangsdaten.
- Verschlüsselte kontogebundene Kollektion, atomare Revisionsprüfung,
  Speichern/Löschen, Import als ungespeicherte Kopie und JSON-Export.
  Begrenzung auf 20 Profile, zehn Roots je Profil und insgesamt 128 KiB.
- Strikte Feldvalidierung ohne Secrets, CLI-Parameter oder destruktive Modi;
  unbekannte Roots blockieren Speichern. Gleiche/überlappende Auswahl
  innerhalb derselben Root wird verweigert; physische Aliase verschiedener
  Roots sind ausdrücklich noch nicht geprüft.
- Vorhandene Backup-/Restoresperren und Änderungsverfolgung greifen auch für
  Profilspeicherung. ZIP-Backup/Restore enthält die verschlüsselten Daten;
  korrupte Profile blockieren Restore vor Zustandsänderungen. Legacy-Archive
  ohne Profiltabelle bleiben unterstützt.
- Ungespeicherte Formularänderungen werden beim Verlassen bestätigt;
  Speicherfehler und Revisionskonflikte erhalten die Eingaben.

Diese Oberfläche führt weder Creator noch einen angeblichen CREATE-Dry-Run
aus. Die separat berechnete read-only Vorschau ist inzwischen ergänzt,
mit geprüfter Teilmenge der Upstream-Namensregeln, aktuellen API-Rechten,
Quellpfad-/Libraryzuordnung und expliziten Namenskonflikten.
Erweiterte Filter, Regex, Darstellung und `.albumprops` sind nicht als
bereits unterstützt auszuweisen. Unabhängig davon bleiben produktive Moves
wegen fehlender vollständiger NAS-ACL-Evidenz gesperrt; keine stille
Normalisierung oder automatische privilegierte Metadatenhilfe.

Validierung dieses Konfigurationsbausteins:

- Gesamtbuild Frontend/Backend und eigenständiger strikter TypeScript-Check
  der Frontend-API erfolgreich.
- 31 gezielte Linux-Tests für Creator-Profile, Admin-API, Backup/Restore und
  Schreibsperren, ohne Fehler oder Skips. Enthalten sind Kontoisolation,
  Verschlüsselung, Wiederöffnen der Datenbank, stale Revisionen, ungültige/
  übergroße Eingaben, korrupte Umschläge, atomarer Schreibfehler, ungelöste
  Operationen, Restore-Sperre und Backup-Änderungsverfolgung.
- Synthetische Browserprobe ohne produktive Keys: eigener Admin-Einstieg,
  Formular/Ordnerauswahl, Speichern, Import/Export, genau eine Bestätigung
  beim Import über geänderte Eingaben, Erhalt der Eingaben bei 409,
  Reload, abgebrochenes/bestätigtes Verlassen und 390-Pixel-Ansicht ohne
  horizontalen Überlauf. Direkte Benutzer-/anonyme Navigation bleibt
  gesperrt und lädt keine Profile.
- Eine verspätete Profilantwort einer bereits verlassenen Ansicht kann die
  Dirty-Markierung der neu geöffneten Ansicht nicht mehr löschen; dies wurde
  mit absichtlich verzögerter Antwort und abgebrochenem Verlassen geprüft.

Temporäre lokale UI-Server beendet, Browser-Testdaten entfernt und Testseite
auf `about:blank` gestellt. Keine produktiven Alben-/Dateiänderungen, kein
Deployment und keine Änderungen an NAS-Rechten.

### Fortsetzung: rein lesende CREATE-Vorschau

- Implementiert in `backend/src/organization-creator-preview.ts`, angebunden
  über `POST /api/admin/album-organization/creator-preview`. Nur eine aktuelle
  persönliche Profil-ID und Kollektionsrevision werden angenommen; keine
  frei übergebenen Befehle/Secrets, kein Creator-Prozess. Alle Antworten
  bleiben `executionAllowed: false`.
- Der persönliche API-Key muss vier Leserechte besitzen: `asset.read`,
  `album.read`, `library.read`, `user.read`. Nur Immich 3.3.5. Spätere
  fehlende CREATE-/Album-Asset-Rechte werden zusätzlich angezeigt, nicht als
  Laufprüfung oder Freigabe ausgegeben.
- Vorhandene Root-/Immich-Pfadzuordnung wird in beide Richtungen geprüft,
  segmentgenauer Präfix statt des Upstream-Substringvergleichs.
  Symlink-/Mountgrenzen und geänderte/identische Quellverzeichnisidentitäten
  blockieren. Vollständige NAS-Alias-/ACL-Abdeckung ist damit nicht bewiesen.
- Eigene indexierte Timeline-Assets, eindeutig eigene externe Library;
  Partnerassets werden nie zugeordnet. Vollständiger sichtbarer
  Timeline-/Archivbestand wird zur Live-Photo-Videoerkennung mitgelesen.
  Archivassets sind keine Albumkandidaten. Ohne `includeAssignedAssets` nur
  Assets ohne bestehendes Album; Kandidaten müssen exakt zum gelesenen
  Timeline-Bestand passen.
- Bewusste erste Grenze: höchstens 1000 sichtbare Timeline-/Archivassets
  insgesamt, unabhängig vom ausgewählten Unterordner, und 1000
  Zuordnungen in bestehenden Zielalben. Größere Kontobestände werden explizit
  abgewiesen, nicht abgeschnitten. Eine spätere skalierbare, auf Quellen
  begrenzte Abfrage muss die vollständige Live-Photo-Gegenprüfung behalten.
  Keine stillen Fallbacks bei Pagination, Versionswechsel oder API-Fehlern.
- Neue/bestehende Albumziele und tatsächlich zusätzliche Mitgliedschaften,
  nicht nur Kandidatenzählung. Mehrere Quellordner pro Name, NFC-Kollisionen,
  mehrdeutige vorhandene Namen und fremde Eigentümer werden als blockierende
  Konflikte angezeigt; Profile ändern statt willkürliches Ziel auswählen.
- Wichtig: `ALBUM_LEVELS` der ersten Profiloberfläche war irrtümlich als
  Ebenenliste beschrieben. Verifiziert am Commit
  `1b606bbec55316f256ade04d2d759efcd1ec81b7`: positiver Einzelwert = Anzahl
  erster Ebenen; zwei positive Werte = zusammenhängender inklusiver Bereich;
  `-1` = unterster Ordner. UI erklärt dies ausdrücklich. Alte mehrgliedrige/
  fallende Listen bleiben im Speicher lesbar, sind aber nicht vorschaufähig.
  Keine bestehende Vorschau oder Ausführung konnte auf der alten Beschreibung
  beruhen, da zuvor nur Konfiguration implementiert war.
- Wiederholte Inventar-, Metadata-, Membership-, Library- und
  Verzeichnisprüfungen, dazu Profil-/Key-/Rollen-/Operations-Recheck vor
  Rückgabe. Maximal eine Creator-Vorschau pro Server gleichzeitig und
  vorhandene 120-Sekunden-Read-Deadline. Das ist keine atomare Immich-
  Momentaufnahme und kein Wartungslock.
- Frontend prüft Bindung, Ausgabeform und Zählerinvarianten. Jede Änderung
  oder fehlgeschlagene Neuberechnung entfernt die alte Vorschau. Speichern
  ist weiter ein eigener Schritt, kein impliziter Vorschau-/Live-Lauf.
  Der globale Backup-Hook behandelt diesen POST rein lesend; keine
  Dirty-Markierung, kein Anlegen von Mapper-Albumdaten.

Echte isolierte Integration zusätzlich zu automatisierten Tests:

- Neue ausschließlich lesende Probe
  `scripts/organization-e2e/creator-preview.mjs`, bewusst außerhalb der
  normalen Testdiscovery. Vorhandene Projektmarker, restaurierte
  Testdatenbank und synthetischer Asset werden geprüft. Alle HTTP-Methoden
  außer GET und POST auf `search/metadata` sind im Probeprozess gesperrt.
- Vorhandenen isolierten Stack nur mit seinem vorhandenen `runtime.env`
  und `--pull never` gestartet, keine neuen Credentials/Volumes, kein Scan,
  keine produktiven Mounts oder Ports. Der neue Collector lief mit
  schreibgeschütztem Root-Dateisystem, RO-State-/Fixture-/Codemounts,
  UID 1026/GID 100, ohne Capabilities und ohne Privilegiengewinn.
- Immich 3.3.5 lieferte eine Vorschau für ein neues Album `source` mit
  einem synthetischen Asset; eine direkte Auswahl dieses Quellordners
  bestätigte die Regel „direkt enthaltene Dateien bilden kein Album“.
  20 GETs und acht Metadatensuchen, unveränderte Albumliste, Assetmetadaten
  und Originalbytes. `executionAllowed: false` in jedem Ergebnis.
- Danach Teststack vollständig gestoppt; Produktionscontainer-IDs,
  Startzeitpunkte und Images vorher/nachher identisch. Wiederherstellungs-
  journal bleibt ungelöst; diese Leseprobe hebt keinen Recovery-Gate auf.
  Code liegt isoliert unter `client/creator-preview-code-20261202-1606`.

Abschlussvalidierung dieses Vorschau-Bausteins:

- Gesamtbuild Frontend/Backend, eigenständiger strikter Frontend-API-
  Typecheck, Syntaxcheck der isolierten Probe und IDE-Diagnostik erfolgreich.
- 43 gekoppelte Linux-Tests, null Fehler/Skips. Enthalten sind die
  Namensregel-Vektoren, exakte 1000-Asset-Grenze (erlaubt) und 1001 (gesperrt),
  Live-Photo-/Archivfälle, Partner-/interne Assets, doppelte IDs,
  Versions-/Rechte-/Libraryfehler, geänderte Kandidaten/Metadaten/
  Zielmitgliedschaften, ersetzte Verzeichnisse, Abort, Symlinks,
  Nichtadmin-/Revisions-/Operations-/Parallelitätsgates, Frontend-
  Ausgabeinvarianten und bestehende Profile-/Backup-/Restoreregressionen.
- Synthetische Browserprobe: gespeichertes Profil ausdrücklich auswählen,
  keine automatische Vorschau, Create-Zähler und fehlende Rechte,
  verständlicher Namenskonflikt, ungültiges `executionAllowed: true`
  verworfen, alte Ergebnisse nach ungültiger/409-Antwort entfernt, geänderte
  Formulare sperren die Vorschau und behalten Eingaben, 390 Pixel ohne
  horizontalen Überlauf. Nichtadmin-Direktnavigation löst null Vorschauen aus.
- Temporärer UI-Server beendet, Browser auf `about:blank`, nur eigene
  synthetische LocalStorage-Schlüssel und benannte Transferarchive entfernt.
  Keine Produktivbereitstellung und keine NAS-Konfigurationsänderung.

Weiterhin nicht fertig und nicht produktiv freigegeben:
Creator-Schreibjournal/Restart-/Kompensationspfad, reproduzierbar vollständig
gesperrte Upstream-Runtime, Filter/Regex/`.albumprops`, neue CREATE-/Recovery-
Ausführungsrouten und Gesamtfreigabe. Die NAS-Mover-Grenze bleibt separat
bestehen; sie ist kein Grund, Creator-Live ohne Journal zu erlauben.

### Aktueller externer Blocker: direkter NAS-Lesenachweis

Der Betreiber hat inzwischen eine ausschließlich lesende direkte NAS-SSH-
Diagnose über bereits vorhandenen Zugang freigegeben. Keine Installation,
SSH-Aktivierung oder Rechteänderung. Der NFS-Server wurde lesend über den
vorhandenen Dockerhost-Mount ermittelt. Auf Entwicklungsrechner und
Dockerhost ist jedoch kein vertrauenswürdig hinterlegter ED25519-Hostkey für
dieses NAS vorhanden. Beide Versuche mit `BatchMode=yes` und
`StrictHostKeyChecking=yes` wurden deshalb vor der Anmeldung abgewiesen.
Es wurden weder Hostkeys ungeprüft akzeptiert noch SSH-Konfiguration,
Schlüsseldateien oder NAS-Rechte geändert.

Der Betreiber hat den ED25519-SHA256-Fingerabdruck anschließend direkt auf
dem NAS ermittelt und bereitgestellt. Beide Clients haben den angebotenen
Hostkey erfolgreich gegen diesen unabhängigen Nachweis geprüft. Jeweils
separate temporäre Known-Hosts-Datei mit strikter Prüfung verwendet und danach
entfernt; keine bestehende SSH-Konfiguration geändert. Die Anmeldung über
vorhandene Schlüssel wurde jedoch auf beiden Clients mit
`Permission denied (publickey,password)` verweigert. Deshalb wurde kein
NAS-Diagnosebefehl ausgeführt.

Für die Fortsetzung können die rein lesenden Diagnosebefehle in der bereits
geöffneten NAS-Sitzung des Betreibers ausgeführt werden. Keine Passwörter oder
privaten Schlüssel im Chat anfordern; weder neue Schlüssel installieren noch
Authentifizierungs-/NAS-Rechte ohne gesonderte Freigabe ändern.

Manueller NAS-Lesenachweis: `synoacltool -get` meldet für die synthetischen
Verzeichnisse `source`, `target` und das wiederhergestellte synthetische
Original jeweils `It's Linux mode`. Das spricht für Linux-Berechtigungsmodus
dieser drei konkreten Objekte, nicht für einen vollständig bestandenen
Synology-/NFS-ACL-Nachweis aller Produktivquellen. Die Befehlsausgabe enthält
keine Exitcodes. `command -v getfacl` blieb ohne sichtbaren Pfad;
`getfattr` ist wegen abgeschnittener Eingabe/Ausgabe nicht abschließend
geprüft. Keine Softwareinstallation oder ACL-Konvertierung daraus ableiten.
Für weitere Evidenz sind gezielte Lesebefehle mit Exitcodes und numerischen
Metadaten sowie ein gesonderter Blick auf die konkrete produktive Root nötig.
Die bestehende strict-preserve-Sperre bleibt unverändert.

Der nachfolgende manuelle NAS-Lesenachweis für die tatsächliche Bilder-Root
bestätigt dagegen `ACL version: 1` und
`Archive: is_inherit,is_support_ACL`. Die Ausgabe enthält geerbte
Allow- und Deny-Einträge für Dateien und Verzeichnisse (`fd--`, `level:1`).
Kontonamen und die vollständige personenbezogene ACL-Liste werden hier
bewusst nicht übernommen. Die produktive Root verwendet somit nachweislich
Synology-ACLs und unterscheidet sich von den drei synthetischen Linux-Modus-
Testobjekten. Dies belegt die ACL der Root, nicht identische ACLs aller
darunterliegenden Dateien oder eine verlustfreie Übertragung über NFS.

Folgerung: Die bestandenen synthetischen Kopier-/Restoretests bleiben gültig
für ihren Testkontext, sind aber kein Nachweis des vollständigen
Rechteerhalts produktiver Bilder. POSIX-Modusbits oder eine leere
NFS-xattr-Ausgabe dürfen die tatsächlich vorhandenen Synology-ACLs nicht
ersetzen. Keine ACL-Konvertierung, Rechte-Normalisierung oder produktive
Move-Freigabe. Weitere gleichartige Root-Ausgaben allein lösen den Blocker
nicht: Benötigt wird ein belastbarer Metadaten-Lese-/Erhaltungsnachweis des
späteren Treibers einschließlich Vererbungs- und Deny-Semantik.

### Fortsetzung: dauerhaftes internes CREATE-Schreibjournal

Der nächste Implementierungsbaustein liegt lokal vor:
`organization-creator-journal.ts` und `organization-creator-runner.ts`.
Keine öffentliche Laufroute, kein produktiver Schreibtreiber, keine
Dateiänderungen und keine Produktivbereitstellung daraus ableiten.

- Unveränderlicher privater Plan mit Operation, Vorschauhash, Profilrevision,
  Eigentümer, Albumzielen, Vorhermitgliedschaften und Zusatz-Assetkennungen.
  Validierung vor Journaleintrag: UUIDs, eindeutige NFC-Namen und Ziel-IDs,
  keine doppelten/widersprüchlichen Zusätze, keine unbekannten Felder.
  Höchstens 100 Albumziele, insgesamt 1000 Vorher- und 1000 Zusatzzuordnungen,
  höchstens 1000 Mitglieder je Ziel, 256 KiB pro Eintrag, 502 Ereignisse.
- Neue Tabellen `creator_runs`/`creator_events` in der bestehenden separaten
  Operationsdatenbank, `synchronous=FULL`, gemeinsame SQLite-Transaktionen,
  validiertes Ereignis-Replay und CAS-Revisionen. Kein neuer Zustand im
  Mapper-Restorearchiv. Ohne laufende Creator-Operation keine neue Absicht.
- Pro neuem Album: `create_intent` vor dem API-Aufruf, `create_recorded`
  mit zurückgegebener UUID danach, anschließend exakte Nachprüfung.
  Eine bekannte ID allein beweist weder richtigen Eigentümer noch Inhalt.
- Bestehendes oder neu angelegtes Ziel: exakter Ausgangsbestand,
  `add_intent` vor der Zuordnung, exakter Nachherbestand als `add_verified`.
  Abweichende Eigentümer, Namen, IDs oder zusätzliche/fehlende Mitglieder
  verhindern weitere Schritte; kein Entfernen fremder Änderungen.
- Nach allen Einzelalben erneute Gesamtprüfung. `final_verified` und
  `completed` werden in einer Transaktion gespeichert. Auch vollständig
  bestätigte Einzelzähler ohne diese Gesamtprüfung entsperren nichts.
- Fehler führen zu `recovery_required`; Journalfehler bleiben sichtbar,
  bei fehlgeschlagener Fehleraufzeichnung separate Recovery-Markierung
  mit explizitem Mehrfachfehler. Bereits begonnene Läufe werden nicht erneut
  ausgeführt. Beim Serverstart werden laufende Creator-Operationen als
  unterbrochen markiert, nicht durch API-Aufrufe fortgesetzt.
- Bei unklarer Albumanlage kein Name-als-Identität-Heuristik, kein zweiter
  CREATE und kein automatisches Löschen. Auch Zuordnungen werden nicht
  blind wiederholt oder entfernt. Manuelle Recovery ist ausdrücklich noch
  nicht implementiert; derzeit existiert deshalb kein öffentlicher Start.
- Bestehende Admin-Leseroute um sanitisierte Creator-Zähler erweitert.
  Strikter Frontendparser verwirft widersprüchliche Zähler, fremde
  Operationsarten, unbekannte Phasen und automatische Recoveryfreigaben.
  Gemeinsamer Status in Creator-Bereich, Albumorganisation und Einstellungen.
  Creator-Statusfehler oder offene Operation sperren die Lesevorschau;
  erneute Statusprüfung verwirft alte Vorschauergebnisse.

Validierung dieses Bausteins:

- Gesamtbuild Frontend/Backend und strikter Frontend-API-Typecheck.
- Abschließender gemeinsamer Linux-Regressionslauf: 75 Tests, null
  Fehler/Skips (Creator-Runner/-Vorschau/-Profile, Albumorganisation,
  Schreibsperren, Mapper-Backups, Kopierjournal/-Runner und Operationsjournal).
  IDE-Diagnostik der geänderten TypeScript-/Svelte-Dateien ohne Fehler.
- Fehler vor und nach jedem asynchronen Treiberschritt sowie vor jedem
  Journalereignis, einschließlich unklarer CREATE-/ADD-Ausgänge. Kein
  doppelter Schreibaufruf nach Fehler oder Neustart.
- Abrupter separater Prozessabbruch nach jeder dauerhaft gespeicherten
  Phase; Wiederöffnen erhält Ereignisfolge und Sperre. Nur bereits atomar
  abgeschlossener Gesamtbefund bleibt abgeschlossen.
- Echte SQLite-Triggerfehler prüfen Rollback von Ereignis und
  Operationsstatus, insbesondere beim Gesamtabschluss.
- Konkurrierende Aufrufe, CAS, beschädigte gespeicherte Ereignisse,
  Eigentümer-/Namens-/Mitgliedschaftsabweichungen, Abort, Grenzen
  exakt 100/1000 und Überschreitung, Admin-Lesestatus und Redaction.
- Synthetische Browserprobe: Recoveryhinweis und gesperrte Vorschau,
  erneute Prüfung mit freiem Register, ungültige Recoveryfreigabe und
  Statusfehler jeweils fail-closed, 390-Pixel-Ansicht ohne Überlauf.
  Dabei keine Creator-Vorschau oder schreibende Immich-Route aufgerufen.

Nächster sinnvoller Implementierungsschritt:
Den Collector um einen privaten, vollständig gebundenen Ausführungsplan
ergänzen, ohne IDs/Pfade in die öffentliche Vorschau zu geben. Danach
einen tatsächlichen API-Treiber mit persönlichen Laufrechten, erneuter
Auswahlevidenz, vollständiger Prüfung einzelner API-Zuordnungsergebnisse
und expliziter Wartungs-/Fremdschreibkoordination anschließen. Erst nach
isolierter realer CREATE-/Fehler-/Recoveryabnahme Start-/Recoveryrouten
und dazugehörige Bestätigungs-UI freigeben. Upstream-Runtime, Filter/
Regex/`.albumprops` bleiben separat offen. Keine weiteren gleichartigen
NAS-Rootausgaben anfordern; sie ersetzen den fehlenden ACL-Erhaltungstreiber
nicht. Die Erweiterung insgesamt ist noch nicht fertig oder freigegeben.

### Geänderte Anforderung: einheitliche Zielrechte statt ACL-Erhalt im Ziel

Am 02.12.2026 hat der Betreiber ausdrücklich entschieden:

- Kein gemeinsamer Mount; getrennte Mounts bleiben Voraussetzung.
- Bisherige Datei-ACLs müssen im Ziel nicht erhalten bleiben.
- Alle NAS-Benutzer der Gruppe `users` sowie Immich sollen im Ziel lesen,
  schreiben und löschen können, nicht nur der Eigentümer/Administratoren.
- Eine Prozessidentität `1026:100` ist dafür allein kein Nachweis; die
  beobachtete NFS-Abbildung auf einen anderen NAS-Eigentümer bleibt relevant.
- Keine automatische Einrichtung eines privilegierten Zugangs und keine
  pauschale Rechteänderung produktiver Verzeichnisbäume.

Diese Entscheidung ersetzt den früheren Anspruch unveränderter Ziel-ACLs,
nicht Inhalts-/DB-Konsistenz oder sichere Wiederherstellung.
Vor der Quellentfernung sind die tatsächlich wirksamen Zielrechte und
Dateiinhalte nachzuweisen. Quellrechte müssen für den Rückweg erfasst und
wiederherstellbar sein; fehlende Recoveryfähigkeit bleibt ein Blocker.
Andere Metadaten dürfen nicht stillschweigend verloren gehen.

Nächste Umsetzung: explizite Zielrechtepolitik in Plan, Journal und
Bestätigungs-UI aufnehmen; tatsächliche NFS-Identität und bestehende
Zielvererbung lesend ermitteln, danach im freigegebenen synthetischen
Testbereich Lesen/Schreiben/Löschen und Rückweg mit den relevanten
Identitäten testen. `chmod 777`, Container-Root oder ein behaupteter
Adminzugriff sind kein Ersatz für diese Abnahme.
Aktuell umgesetzt:

- Neue Move-Vorschauen binden die versionierte Politik
  `target-shared-users-immich-v1` in die Revision ein. Speicherung,
  Frontendparser und Gesamtentwürfe erhalten sie. Alte Stände ohne Feld
  bleiben unverändert lesbar; Entfernen der Politik ohne neue Revision
  besteht die serverseitige Validierung nicht. Unbekannte Werte werden
  abgewiesen. Alte/neue Politiken dürfen nicht gemeinsam verglichen werden.
- Kopierabsichten persistieren die Politik optional und unveränderlich.
  Neue und alte Politiken dürfen nicht in einer Operation vermischt werden.
  Runner lehnt die noch nicht unterstützte neue Ausführung vor jedem
  Treiberaufruf und vor neuer Kopierabsicht ab. Journal lehnt auch direkt
  angeforderte Dateiphasen mit `TARGET_PERMISSION_ADAPTER_REQUIRED` ab;
  Fehleraufzeichnung und Recovery-Sperre bleiben möglich.
- Gemeinsame Hinweise in Albumorganisation, Dateivorschau,
  Mehralbumvergleich und Kopierstatus erklären neue Zielrechte,
  fehlende NAS-Abnahme und historische Stände. Keine Behauptung,
  `checksPassed` oder UID/GID würden effektive Rechte beweisen.
- Gesamtbuild Frontend/Backend, strikter API-Typecheck, IDE-Diagnostik und
  62 gezielte Linux-Tests erfolgreich, null Fehler/Skips. Enthalten:
  Zielpolitik-/Legacy-/Revisionsfälle, unbekannte Werte, direkte
  Journalumgehungsversuche, Persistenz/Reopen, keine Treiberaufrufe und
  keine Dateiänderungen bei fehlendem Adapter sowie bestehende
  Vorschau-/Gesamtplan-/Kopierregressionen.

Noch offen ist der tatsächliche NAS-seitige Zielrechte-/Recoverytreiber.
Kein produktiver Zugriff oder Rechtewechsel aus dieser Codeänderung,
kein neuer SSH-Zugang, kein Deployment und keine abgeschaltete Sperre.
Für die reale Abnahme wird ein freigegebener NAS-Zugangsweg benötigt:
vorhandene Schlüsselanmeldung wurde auf beiden bisherigen Clients
verweigert. Bereits vorhandene NAS-Sitzung des Betreibers für einzeln
erklärte Befehle ist möglich; automatisierter neuer Zugriff und
Schreibtests brauchen ausdrückliche Freigabe mit festem Testverzeichnis.

### Fortschreibung: begrenzter NAS-Rechtetest statt Home-Änderung

Die eingeschränkte neue SSH-Anmeldung wurde noch nicht akzeptiert.
Eine separat vorbereitete Home-Absicherung scheiterte bereits an der
nativen ACL-Sicherungsprüfung: Kopien in einen anderen Elternkontext
verloren bzw. ersetzten geerbte Allow-/Deny-Einträge. `apply` wurde nicht
ausgeführt. Die ungeklärte unterschiedliche Modusdarstellung ist kein
Nachweis einer sicheren Wiederherstellung. Unvollständige
Metadatensicherung erhalten; keine weiteren Home-/SSH-Konfigurationsänderungen.

Der Betreiber hat stattdessen einen einmaligen, bei Bedarf mit `sudo`
gestarteten Test ausschließlich unter dem **neu anzulegenden**
`/volume1/Daten/Bilder/.mapper-permission-test-6ad52af7` erlaubt.
Keine echten Bilder, Parent-ACLs, Freigaben oder produktiven Moves ändern.

- [nas-permission-test.sh](../scripts/organization-e2e/nas-permission-test.sh)
  erwartet keine Argumente. Existierende Pfade, Symlinks, nicht eindeutig
  auflösbare Identitäten und nicht ausführbare Identitätswechsel sperren
  den Test. Kein `getent` erforderlich: lokale Konten aus `/etc/passwd`,
  GID-Prüfung aus `/etc/group`, effektive Mitgliedschaften über `id`.
  Der erste DSM-Versuch mit `su` wurde vor jeder Verzeichnisanlage wegen
  eines abgelaufenen Kontos abgebrochen. Keine Konten aktivieren:
  Ein numerischer `sudo`-Identitätsprozess wurde separat lesend geprüft.
  Aktuell verwendet das Skript für seine festen Prüfprozesse ausschließlich
  `sudo -n -u '#UID'`, ohne Login, interaktive Passwortabfrage oder
  Änderung der Kontokonfiguration.
- Nach lesender Vorprüfung werden ausschließlich der feste Testordner und
  synthetische Dateien erstellt. Zielowner/-gruppe ist `1026:100`,
  die native zusätzliche Allow-Regel gilt für `users`. Kein `chmod 777`,
  kein Entfernen übergeordneter Deny-Regeln, keine rekursive Rechteänderung.
- Jeder für den Zielbereich zugelassene lokale `users`-Angehörige muss nach einem echten
  unprivilegierten Identitätswechsel Dateien anlegen, lesen, ändern und
  löschen können. Zusätzlich lesen/ändern alle die Dateien der anderen;
  die Löschung rotiert zwischen den Identitäten. Parent-Durchquerung
  wird dadurch tatsächlich benötigt. Bei nur einer Identität wird der
  fehlende Mehrbenutzernachweis ausdrücklich ausgewiesen.
- Native ACL-/Archive-/Owner-/Modus-/Inode-Prüfung des Bilder-Elternordners
  vor und nach dem Test; keine Änderung dieser Metadaten durch das Skript.
  Keine privilegierten Dateisystemänderungen nach Freigabe des Testordners
  an die gemeinsamen Identitäten. Während des manuellen Tests darf kein
  anderer Prozess den Testpfad manipulieren; dies ist kein gegen
  konkurrierende bösartige Umbenennungen abgesicherter Produktionsadapter.
- Testordner bleibt bestehen; Wiederholung verweigert Übernahme.
  Fehlgeschlagene Testdateien bleiben zur Prüfung erhalten, kein blindes
  Root-Aufräumen. Ausgabe enthält Zahlen und Ergebnisstatus statt
  Kontonamen oder roher ACL-Daten.
- Linux-Tests in isoliertem tmpfs prüfen echte UID-Wechsel und
  POSIX-Dateizugriffe; der native ACL-Treiber ist ausdrücklich simuliert.
  Das beweist keine Synology-Semantik. Auslieferung des echten Skripts
  nur mit unabhängig geprüftem SHA-256 vor der manuellen Ausführung.

**Ergebnis des echten DSM-Laufs:** Die numerische Variante erreichte die
Dateizugriffe, brach jedoch bei einem lokalen `users`-Mitglied ab.
Separat unter dieser unprivilegierten Identität geprüft: Durchquerung des
Bilder-Elternordners verweigert. Ein Allow nur am neuen Ziel kann diese
Zugriffssperre im Vorfahren nicht aufheben. Synthetischen Zwischenstand
erhalten, nicht blind erneut starten. Keine Parent-ACL- oder
Produktionsänderung vorgenommen. SHA-geprüfte Downloads abgeschlossen,
beide temporären Server beendet und öffentliche Stagingdateien entfernt.
Acht isolierte Tests der numerischen Variante erfolgreich, aber keine
bestandene reale NAS-Abnahme.

**Ausdrückliche Folgeentscheidung:** `preserve-exclusions`.
Bestehende übergeordnete Sperren respektieren, gemeinsame Zielrechte nur
innerhalb dieser Grenzen. Fehlender Immich-Zugang blockiert immer.
Neue Vorschauen binden deshalb `target-parent-scoped-users-immich-v1`.
Die frühere `target-shared-users-immich-v1`-Regel bleibt unverändert
lesbar und ausführungsseitig gesperrt; keine Umdeutung ihrer Revisionen
oder Journale. Frontendparser, gemeinsame Hinweise und Statusanzeigen
unterscheiden beide Politiken; gemischte Vergleiche bleiben verboten.
Alte Planungen müssen bewusst neu berechnet werden.

Der aktuelle lokale NAS-Test verwendet den neuen festen Unterordner
`parent-policy-v1` **innerhalb** des bereits freigegebenen synthetischen
Bereichs. Er übernimmt nur dessen geprüften alten Root-Marker, verändert
keine vorhandenen Testdateien und verweigert ein existierendes neues Ziel.
Vor jeder Anlage werden effektive Eltern-Lese-/Durchquerungsrechte jeder
lokalen `users`-Identität geprüft. Verweigerte Identitäten werden als
ausgeschlossen ausgewiesen; für die zugelassenen bleiben echte
gegenseitige R/W/Delete-Tests erforderlich. Fehlender Immich-Elternzugang
und unbekannte Prüfausgänge bleiben Fehler. Ausgeschlossene Zugänge
werden am Ende erneut geprüft; Elternmetadaten bleiben unverändert.
Der eingegrenzte echte DSM-Test war erfolgreich: **14 lokale Identitäten**
bestanden gegenseitiges R/W/Delete; **drei bestehende Ausschlüsse**
wurden erkannt und blieben erhalten. Der neue Zielordner und der alte
synthetische Zwischenstand bleiben bestehen. Alle drei temporären
Downloadserver sind beendet und öffentliche Stagingdateien entfernt.

#### Zusätzlicher tatsächlicher Container-/NFS-Zielzugriff

[nfs-target-access.mjs](../scripts/organization-e2e/nfs-target-access.mjs)
prüft ausschließlich den bestehenden synthetischen Zielordner unter dem
festen Container-Mount `/synthetic-target`. Voraussetzungen:
`MAPPER_NFS_TARGET_ACCESS=approved-synthetic-v1`, UID/GID `1026:100`,
keine anderen Gruppen, Zielowner `1026:100`, vorhandener regulärer
Root-Testmarker ohne Hardlinks, keine beliebigen Pfadargumente.
Einziger Dateiname: `.mapper-nfs-access-6ad52af7-v1`, exklusiv und ohne
Symlink-Follow geöffnet. Inhalte werden über denselben Handle geschrieben,
gelesen, synchronisiert und vor dem Löschen gegen die aktuelle
Verzeichnisidentität geprüft. Keine Überschreibung und kein Aufräumen
unbekannter Dateien bei Fehlern.

Zwei isolierte tmpfs-Tests prüfen tatsächliche UID-Wechsel, Dateioperationen,
Scope-/Owner-/Marker-Gates und Kollisionsschutz. Danach auf dem echten
Dockerhost ausgeführt: unveränderliches bereits vorhandenes Immich-Image,
separater `--rm`-Container, `--network none`, read-only Container-Root,
UID/GID wie Immich ohne zusätzliche Gruppen, alle Capabilities entfernt,
`no-new-privileges`; einziger beschreibbarer Bindmount der genehmigte
synthetische Zielordner. Der laufende Immich-Server wurde nicht verändert.

**Reales Ergebnis:** Create/Read/Write/Delete sowie Datei- und
Verzeichnissync erfolgreich. Zielordner weiterhin `1026:100`, neue Datei
dagegen durch NFS als `1024:100` angelegt. Eine vorherige Testannahme
`nlink=0` unmittelbar nach Unlink bei offenem Handle traf auf NFS nicht zu
(mögliche `.nfs`-Sicherungsumbenennung). Der korrekte Test schließt zuerst
den Handle, synchronisiert anschließend das Verzeichnis und prüft
`ENOENT` am Originalnamen. Reale Wiederholung erfolgreich; keine
Testdatei, `.nfs`-Zwischenreste oder Helpercontainer zurückgeblieben.

Dies ist **nur Zielzugriff**, keine Übertragungs-, Journal-, DB- oder
Quellrechte-Recoveryabnahme. Insgesamt 62 gezielte Vorschau-/Plan-/
Kopierjournaltests und zwölf isolierte NAS-/Home-/NFS-Zugriffstests
erfolgreich, Gesamtbuild, strikter API-Typecheck und IDE-Diagnostik sauber.

**Weiter offen:** Der Mapper hat weiterhin keinen nutzbaren freigegebenen
automatisierten nativen NAS-Schreib-/Recoveryzugang. Aufgrund der
NFS-Ownerabbildung kann dieser nicht durch die Container-UID ersetzt
werden. Ein solcher Helfer benötigt getrennte Freigabe und muss zunächst
auf den synthetischen Bereich begrenzt bleiben. Keine Home-/SSH-
Konfigurationsänderung, neue Dienstidentität oder privilegierte
Dauerinstallation als stiller Nebeneffekt dieses Tests.

Auch ein späteres positives lokales Ergebnis
ist nur ein lokaler Mitgliedschafts-Snapshot, kein Beleg für weitere
Verzeichnisdienstkonten, identische Container-Zusatzgruppen, die reale
NFS-Übertragung oder Quellrechte-Recovery. Diese verbleibenden Prüfungen
und der produktive Treiber sind weiterhin offen; keine Produktionssperre
aufgrund dieses Einzeltests entfernen.
