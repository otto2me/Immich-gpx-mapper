# Immich GPX Mapper

Eigenständige Weboberfläche zur Ergänzung von Immich-Alben um Tourdaten wie
Komoot-Link, GPX-Track, Tourart, Beschreibung, Kommentare, Wanderrichtung und
optionale Karten-/Höhenprofilbilder.

Die Anwendung zeigt Immich-Alben an und ergänzt sie um Tourbeschreibungen,
Komoot-Links, Wander- oder Fahrradtouren, Richtung, Distanz, Höhenmeter,
GPX-Tracks, optionale Bilder und Kommentare. Tourdaten werden in SQLite
gespeichert; Immich bleibt die Quelle für Alben und Fotos.

## Architektur

Ein einzelner Container enthält das TypeScript/Fastify-Backend und das statisch
gebaute SvelteKit-Frontend. Fastify liefert beides unter derselben Origin aus.
Der Immich-API-Key bleibt auf dem Server. Immich selbst läuft unverändert in
seinem bestehenden Compose-Projekt.

HTTPS wird vom Synology Reverse Proxy terminiert. Der Mapper läuft intern über
HTTP und bindet seinen Port standardmäßig nur an `127.0.0.1`.

## Voraussetzungen

- Node.js 26 LTS für lokale Entwicklung
- Docker Compose für den Containerbetrieb
- Ein lokales Mapper-Administratorkonto mit starkem Passwort
- Eine separate Backup-Passphrase (mindestens 16 Zeichen)
- Zugriff des Mapper-Containers auf das Docker-Netzwerk des Immich-Servers

## Lokal entwickeln

```sh
cp .env.example .env
npm install
npm run dev
```

Vor dem Start `.env` mit einem initialen Benutzernamen/-Passwort und einem
`BACKUP_PASSPHRASE_FILE` versehen. Die angegebene Datei muss eine mindestens
16 Zeichen lange Passphrase enthalten; in der lokalen Entwicklung wird sie
direkt vom Backend gelesen.

Das Frontend ist unter `http://localhost:5173` erreichbar; `/api` wird an das
Backend auf Port 3000 weitergeleitet. `DATA_DIR` kann für lokale Entwicklung
auf ein beschreibbares Verzeichnis gesetzt werden.

## In den bestehenden Immich-Compose-Stack einbinden

1. Dateien dieses Projekts in einen Ordner auf dem Docker-Host legen.
2. `docker-compose.example.yml` als Service-Ausschnitt in die bestehende
   Immich-Compose-Datei übernehmen (oder separat mit `-f` verwenden).
3. `.env.example` nach `.env` kopieren und `INITIAL_ADMIN_USERNAME` sowie ein
   eigenes, zufälliges `INITIAL_ADMIN_PASSWORD` setzen. Beim Upgrade den
   bisherigen `IMMICH_API_KEY` zusätzlich in `.env` setzen; er wird einmalig
   in das initiale Administratorkonto importiert. Neue Installationen lassen
   diesen Wert weg und hinterlegen den Key im Konto. Für Foto-Links aus dem
   Browser außerdem
   `IMMICH_WEB_URL` auf die für Browser erreichbare Immich-Adresse setzen
   (z. B. `https://immich.example.org` oder `http://NAS-IP:8212`). `.env`
   niemals committen.
4. Die Backup-Passphrase in `secrets/backup-passphrase.txt` (von Git ignoriert)
   oder in einer Datei außerhalb des Repositorys ablegen und
   `BACKUP_PASSPHRASE_FILE` in `.env` auf diese Datei setzen. Compose reicht
   sie dem Container als Docker Secret weiter. Den Ordner `secrets/` ignoriert
   Git bereits.
5. Falls nötig `IMMICH_API_URL` und `IMMICH_DOCKER_NETWORK` auf die Namen des
   eigenen Immich-Stacks anpassen. Das externe Netzwerk muss bereits existieren.
6. Den Datenordner `immich-gpx-mapper-data` anlegen und bei Bedarf
   `config.example.json` dort als `config.json` ablegen.
7. sicherstellen, dass der Ordner für UID 1000 beschreibbar ist (z. B. per
   SSH auf dem Docker-Host mit `sudo chown -R 1000:1000 immich-gpx-mapper-data`).
8. Compose-Datei in denselben Stack aufnehmen und den Container starten. Das Image wird durch GitHub Actions nach GHCR veröffentlicht, sobald der Workflow auf `main` ausgeführt wurde:

   ```sh
   docker compose pull immich-gpx-mapper
   docker compose up -d immich-gpx-mapper
   ```

Für private GHCR-Pakete muss Docker vor dem Pull bei `ghcr.io` angemeldet sein. Für einen Stack auf einem NAS ohne Registry-Anmeldung das Paket in den GitHub-Paketeinstellungen auf öffentlich stellen.

Der Compose-Ausschnitt veröffentlicht `127.0.0.1:3000`. Im Synology DSM unter
**Systemsteuerung → Anmeldeportal → Erweitert → Reverse Proxy** eine Regel
einrichten:

- Quelle: HTTPS, deine Mapper-Domain und der gewünschte Port (meist 443)
- Ziel: HTTP, `127.0.0.1`, Port `3000`

In der Immich-Compose-Datei muss das externe Netzwerk den Namen haben, der in
`IMMICH_DOCKER_NETWORK` angegeben ist. Falls Compose dein Netzwerk z. B.
`immich_default` nennt, passt der Beispielwert. Beim Einfügen in eine andere
Compose-Datei muss außerdem `build.context` auf den geklonten Projektordner
zeigen.

Prüfen, ob der Container läuft:

```sh
curl http://127.0.0.1:3000/api/health
```

## Sicherheit und Daten

- `IMMICH_API_KEY` wird nur an den Backend-Prozess übergeben. Er gehört weder
  ins Frontend noch in Git und wird beim ersten Start in das initiale Konto
  migriert. Danach hinterlegt jedes Konto seinen eigenen Key in den persönlichen
  Einstellungen.
- Schreibzugriffe erfordern eine persönliche Anmeldung. Nach erfolgreicher
  Anmeldung wird ein HttpOnly-/SameSite-Cookie mit einer 12-stündigen Sitzung gesetzt. Sitzungen
  werden im Arbeitsspeicher gehalten und enden bei einem Container-Neustart.
- Der initiale Benutzer wird über `INITIAL_ADMIN_USERNAME` und
  `INITIAL_ADMIN_PASSWORD` konfiguriert; das Passwort muss mindestens 12 Zeichen
  lang sein. Weitere Konten verwaltet der Administrator in der Anwendung.
- Neue und migrierte Alben sind privat. Der Eigentümer kann sie gezielt für
  Mapper-Konten freigeben oder nach ausdrücklicher Bestätigung veröffentlichen.
- Der Schlüssel für persönliche Immich-Keys liegt in
  `immich-gpx-mapper-data/key-encryption.key`. Das Datenvolume muss geschützt
  und zusammen mit dem Backup-Passphrase-Secret gesichert werden.
- Port 3000 ist standardmäßig nur am Loopback-Interface veröffentlicht. Die
  Synology Reverse-Proxy-Regel soll auf denselben Host zeigen.
- Das Verzeichnis `immich-gpx-mapper-data` ist persistent und muss für den
  Container-Benutzer (UID 1000 im Image) beschreibbar sein. Es enthält
  `mapper.sqlite` sowie GPX- und Bilddateien.
- Für Backups das zusätzliche Verzeichnis `immich-gpx-mapper-backups` als
   `/backups` mounten und ebenfalls für UID 1000 beschreibbar machen. Der
   Compose-Ausschnitt setzt dafür `BACKUP_DIR=/backups`. Möglichst einen
   separaten NAS-Sicherungsordner verwenden, nicht das Upload-Verzeichnis.
- Betreibe den Dienst nur hinter HTTPS und verwende für jedes Konto ein eigenes,
  starkes Passwort.

### Optionale PostgreSQL-Verbindung für die Album-Ordner-Erweiterung

Der Mapper kann eine PostgreSQL-Verbindung über das interne Docker-Netzwerk
vorbereiten. Für einen Stack mit dem Immich-Datenbankdienst `immich-db` sind
Host `immich-db`, Port `5432` und Datenbank `immich` die passenden
Verbindungsparameter; dafür darf kein PostgreSQL-Port am Host veröffentlicht
werden. Die Konfiguration erfolgt im Mapper-Stack über
`IMMICH_POSTGRES_HOST`, `IMMICH_POSTGRES_PORT`, `IMMICH_POSTGRES_DATABASE`,
`IMMICH_POSTGRES_USER` und `IMMICH_POSTGRES_PGPASS_FILE`. Alle fünf Werte
müssen gemeinsam gesetzt sein. `IMMICH_POSTGRES_PGPASS_FILE` verweist auf eine
nur lesbar eingebundene libpq-Passwortdatei, nicht auf ein Passwort als
Umgebungsvariable. Auf Linux muss diese Datei ausschließlich für den
Container-Benutzer lesbar sein (Modus `0600`); ihr Inhalt folgt dem
libpq-`.pgpass`-Format. Für TLS kann zusätzlich
`IMMICH_POSTGRES_TLS_ROOT_CERT_FILE` auf das CA-Zertifikat zeigen.

Die Verbindung wird von der neuen technischen Datei-/Datenbankprüfung
verwendet, aber noch nicht für eine vollständige Move-Vorschau oder
Ausführung. Ein mit diesem Dockerfile neu gebautes Container-Image enthält
dafür `psql`; `pg_dump` und `pg_restore` aus demselben PostgreSQL-16-
Clientpaket stehen außerdem für spätere Sicherungs-/Restore-Proben bereit.
Die Datenbankabfragen laufen in Read-only-Transaktionen. Diese
Anwendungsregel schränkt die DB-Rechte des konfigurierten Kontos nicht ein:
Der gewählte Immich-DB-Account besitzt weiter seine regulären
Datenbankrechte. Ein separater, minimal berechtigter Read-only-Account ist
die sicherere Wahl.
Eine genehmigte Metadatenprüfung der aktuellen Installation hat ergeben, dass
`immichuser` Superuser ist, RLS umgehen kann und Schreibrechte auf `asset`,
`asset_file` und `library` besitzt. Verwende dieses Konto nicht im Mapper.
Der Schema-Preflight lehnt Superuser, BYPASSRLS, Rollenmitgliedschaften sowie
Tabellen-/Spalten-Schreib- und DDL-Rechte ab. Erforderlich ist ein dediziertes
Konto mit nur den für die Evidenzprüfung benötigten SELECT-Spalten.
Nach dem Einfügen von Zugangsdaten in Stack-Konfigurationen oder Chats diese
rotieren und Initial-Admin-Passwörter nach der Ersteinrichtung aus der
Stack-Umgebung entfernen.

Für ausschließlich synthetische Tests kann der bereits auf dem Docker-Host
eingebundene Testordner `/mnt/nas/Daten/temp/dockertest` im Mapper-Stack
read-only unter demselben Containerpfad eingebunden werden. Dafür ist kein
zusätzlicher NAS-Mount nötig. `ORGANIZATION_ROOTS` kann anschließend auf
diesen Containerpfad zeigen. `ORGANIZATION_SOURCE_MAPPINGS` nimmt ein JSON-Array entgegen, das
Immich-Quelldateipräfixe auf eine freigegebene Root und optionale Unterordner
abbildet. Die Albumansicht bietet eine technische Datei-/Datenbankprüfung
darauf an. Sie ist noch keine vollständige Zielkonflikt- oder Move-Vorschau;
produktive Fotobibliotheken sollen nicht für synthetische Tests eingebunden
werden.

Beispiel für die Mapper-Stack-Konfiguration der synthetischen Testfreigabe
(kein neuer NAS-Mount):

```yaml
environment:
  ORGANIZATION_ROOTS: '[{"id":"dockertest","label":"Synthetischer Test","path":"/mnt/nas/Daten/temp/dockertest"}]'
  IMMICH_POSTGRES_HOST: immich-db
  IMMICH_POSTGRES_PORT: "5432"
  IMMICH_POSTGRES_DATABASE: immich
  IMMICH_POSTGRES_USER: ${IMMICH_POSTGRES_USER:?Set the database username}
  IMMICH_POSTGRES_PGPASS_FILE: /run/secrets/immich_pgpass
volumes:
  - /mnt/nas/Daten/temp/dockertest:/mnt/nas/Daten/temp/dockertest:ro
  - ${IMMICH_PGPASS_HOST_FILE:?Set the host path to the pgpass file}:/run/secrets/immich_pgpass:ro
```

Die `PGPASS`-Datei auf dem Host muss für UID 1026 lesbar, Modus `0600` und
im libpq-Format mit den passenden Host-/Port-/Datenbank-/Benutzerfeldern
angelegt sein. `ORGANIZATION_SOURCE_MAPPINGS` muss zusätzlich auf den
tatsächlichen synthetischen `originalPath`-Präfix der Immich-Testassets zeigen;
der passende Präfix ist hier nicht geraten oder vorbefüllt.

Die technische read-only Evidenzprüfung unterstützt auch externe
NAS-Bibliotheken. Dafür muss die zugehörige Bibliothek vorhanden und nicht
gelöscht sein, denselben Eigentümer wie das Asset haben und den kanonischen
Originalpfad innerhalb eines ihrer gültigen Importpfade enthalten.
Zusätzlich bleibt eine eindeutige, freigegebene Quellpfadzuordnung erforderlich;
unbekannte Pfade werden nicht automatisch eingebunden. Offline-, Papierkorb-
und andere unsichere Zustände bleiben blockiert. Die Prüfung kontrolliert
Bibliotheksdaten vor und nach dem Lesen auf Änderungen. Sie ist keine
Move-Freigabe: Ziel-Library, Importpfade und Ausschlussmuster am Ziel sowie
die Koordination späterer Scans müssen vor einer Ausführung separat geprüft
werden. Ein erfolgreiches Quell-Fingerprinting erlaubt keinen Scan oder Move.

Nach der vorläufigen Ordnerauswahl kann ein Administrator mit
**Zielordner für dieses Album prüfen** eine zusätzliche read-only
Zielvorprüfung starten. Sie liest die Quellevidenz erneut und prüft bis zu
1.000 Original-/Sidecar-Zieldateien mit unveränderten Dateinamen direkt
im vorhandenen Zielordner. Es werden weder Unterordner angelegt noch
Dateien umbenannt oder verschoben. Die Prüfung umfasst eindeutige
Pfadzuordnungen, geplante Namenskonflikte, belegte Ziele und die Import-/
Ausschlussregeln aller Bibliotheken, auch anderer Eigentümer.
Nur ein eindeutiges Ziel innerhalb einer aktiven externen Bibliothek mit
passendem Eigentümer kann diese Teilprüfung bestehen. Ein Ziel in einer
anderen externen Bibliothek desselben Eigentümers kann ebenfalls geprüft
werden. Eigentümerwechsel und die Umwandlung interner Uploads bleiben gesperrt.
Die gespeicherte Dateivorschau zeigt nun Quell- und, soweit eindeutig,
Zielbibliothek je Asset. Auch bei bestandener Prüfung ist kein Verschieben
freigegeben; ältere gespeicherte Vorschauen ohne Zielbibliothek bleiben lesbar.
Die Ausschlussmuster folgen Immich 3.3.5 (`picomatch`, ohne Beachtung der
Groß-/Kleinschreibung); fehlerhafte Klammermuster werden zusätzlich strikt
abgewiesen. Änderungen an erneut gelesenen Album-, Asset-, Sidecar- oder
Bibliotheksdaten führen zum Abbruch. Die Prüfung teilt sich das globale
Leselimit und eine Frist von 120 Sekunden mit der Quellevidenz.
Ein Auswahlwechsel verwirft die Anzeige und verspätete Antworten.
Das Ergebnis ist eine Momentaufnahme ohne Reservierung, keine vollständige
Move-Vorschau oder Freigabe für Schreiben, Scans, Backup oder Wiederherstellung.

In der **Datei- und Datenbankevidenzprüfung** lassen sich blockierte Quellen
jetzt ausdrücklich für eine erneute lesende Teilprüfung überspringen.
Gültig verknüpfte blockierte Live-Photo-Assets werden gemeinsam ausgewählt.
Die Auswahl ist an die zuvor geprüften Album-/Asset-/Librarydaten,
Quellpfadkonfiguration und Blockiergründe gebunden. Geänderte Daten führen
zu HTTP 409: ohne Überspringen neu prüfen und die Auswahl erneut treffen.
Originale und Sidecars übersprungener Assets werden nicht gelesen; die
übrigen Dateien durchlaufen weiterhin die vollständigen Prüfungen und dasselbe
Leselimit. Eine leere aktive Auswahl ist kein Move-Nachweis.
Die diagnostische Auswahl bleibt zunächst flüchtig und wird bei Albumwechsel/
Reload verworfen. Nur die separate Aktion **Geprüfte Quell-Ausschlüsse
ausdrücklich übernehmen und Teilvorschau speichern** übernimmt sie nach
erneuter Prüfung in eine verschlüsselte Dateivorschau. Ausgeschlossene Quellen
werden mit Kennung, aktuellen Gründen und Evidenzrevision getrennt gespeichert,
ohne erfundene Dateien, Größen, Fingerprints oder Aliasnachweise. Mindestens
eine geeignete Quelle muss verbleiben. Eine Teilvorschau bleibt immer blockiert
(`checksPassed=false`); die normale Zielvorprüfung verweigert Teil-Evidenz weiterhin.

Im Mehralbum-Vergleich benötigen diese Quellen einschließlich ausgewählter
Live-Photo-Partner eine zusätzliche ausdrückliche **globale** Bestätigung.
Unbestätigte Ausschlüsse bleiben sichtbar offen, nicht automatisch global
übersprungen oder konfliktfrei. Widersprüchliche gespeicherte Quell-Auswahlen
werden zunächst ausdrücklich als alte, noch nicht erneut dateigeprüfte Stände
angezeigt. Nach Bestätigung berechnet eine separate Aktion alle ausgewählten
Einzelvorschauen neu und speichert sie nur gemeinsam, versionsgebunden und
atomar im Mapper. Geänderte/geheilte Gründe, neue Blocker oder konkurrierende
Änderungen brechen ohne Teilübernahme ab. Diese Neuprüfung hat ein gemeinsames
Leselimit und eine 120-Sekunden-Frist einschließlich abschließender zweier
Dateiprüfdurchläufe. Alternativ alle betroffenen Vorschauen ohne Ausschlüsse
neu berechnen. Gespeicherte Gesamtentscheidungen werden nach erneutem Laden
nicht automatisch übernommen. Ausschlüsse bleiben auch nach Bestätigung
ungeprüft und ohne Kopierbedarf. Keine Move-Freigabe.

Unter **Dateivorschau und Konfliktauflösung** kann anschließend eine
Vorschau für das geöffnete Album berechnet und **im Mapper** gespeichert
werden. Sie zeigt pro Original und referenziertem Sidecar die Immich-Quell-/
Zielpfade, Bytezahl, SHA-256 und erkannte Zielkonflikte. Hostpfade und
Zugangsdaten werden nicht ausgegeben. Die Bibliothek und der Eigentümer
bleiben unverändert. Alle Quellen müssen die bestehende Evidenzprüfung
bestehen; blockierte Quellen verhindern diese Vorschau.

Namenskonflikte lassen sich durch ausdrückliches Überspringen ganzer
Assets einschließlich aller Sidecars auflösen. Live-Photo-Paare werden
gemeinsam behandelt. Die Entscheidung wird erst mit **Überspringen-Auswahl
erneut prüfen und speichern** übernommen. Dabei werden Quellen und Ziele
erneut gelesen; geänderte Evidenz oder eine zwischenzeitlich geänderte
Vorschau-Version führt zum Fehler. Eine komplett übersprungene Auswahl
ergibt keinen Move-Plan. **Neu berechnen** setzt Entscheidungen zurück.

Der konservative Kopierbedarf enthält alle nicht übersprungenen Originale
und Sidecars, auch bei möglichen Umbenennungen im selben Dateisystem.
Er wird mit dem laut Dateisystem verfügbaren Platz verglichen; Quotas,
Backup-Platz, Schreibrechte und spätere Änderungen bleiben unbestätigt.
Gespeicherte Vorschauen sind ausdrücklich alte Momentaufnahmen, keine
Reservierung oder Ausführungsfreigabe.

Je Konto und Album bleibt ein aktueller Vorschau-Stand verschlüsselt in
der Mapper-Datenbank erhalten (höchstens 100 Alben je Konto, 16 MiB
unverschlüsselter Inhalt je Stand). **Gespeicherte Vorschau verwerfen**
entfernt nur diesen Mapper-Stand, keine Medien oder Immich-Daten.
Die vorhandene Mapper-Sicherung enthält Vorschauen und Verschlüsselungskey;
beim Restore älterer Sicherungen ohne Vorschautabelle bleiben keine
Vorschauen aus dem vorherigen Mapper-Zustand übrig. Ein Restore macht eine
Vorschau nicht wieder aktuell. Sicherungen mit Vorschautabelle benötigen
zum Restore eine Programmversion mit Vorschau-Unterstützung; ältere
Versionen akzeptieren diese Tabelle nicht.
Unter **Zielzuordnungen mehrerer Albumvorschauen vergleichen** können
Administratoren zusätzlich bis zu neun weitere sichtbare Alben wählen.
Für jedes Album zuerst eine eigene Dateivorschau mit Ziel speichern.
**Ausgewählte Vorschauen laden** zeigt deren Ziele und Versionen;
**Zielzuordnungen lesend erneut prüfen** liest Quellen und Ziele erneut.
Der Vergleich akzeptiert nur unveränderte gespeicherte Snapshots und
Versionen. Alle Originale und Sidecars werden zweimal unter dem gemeinsamen
Leselimit und einer 120-Sekunden-Frist gelesen; zusammen höchstens
1000 Dateizuordnungen einschließlich Mehrfachzählungen.
Gleiche Assets am selben Immich-Ziel werden dedupliziert; verschiedene
Ziele desselben Assets werden mit den betroffenen Alben als Konflikt
angezeigt. Alle Assets zählen mit, auch einzeln übersprungene: lokale
Überspringen-Entscheidungen sind keine globale Konfliktauflösung.
Für jeden Zielkonflikt kann ein angebotenes Ziel ausdrücklich gewählt
oder das ganze Asset samt Sidecars global übersprungen werden.
Standard ist **Ungelöst lassen**, keine automatische Zielwahl.
Live-Photo-Paare werden gemeinsam behandelt. **Globale Entscheidungen
lesend erneut prüfen** liest alle Quellen und Ziele erneut; geänderte
Vorschau-Versionen oder eine abweichende Vergleichskennung werden abgewiesen.
Die Antwort zeigt aufgelöste Zuordnungen, verbleibende Konflikte,
deduplizierte Dateizahl, konservativen Kopierbedarf und Dateiblocker.
Dateinamenskollisionen werden für die aufgelösten aktiven Zuordnungen
neu berechnet; belegte Ziele und Library-Blocker bleiben erhalten.
Ungelöste Assets sind nicht in diesen Dateizählern enthalten und verhindern
eine vollständige Planung. Alle Assets global übersprungen ergibt keinen
Move-Plan.

Ungeprüfte globale Entscheidungen bleiben **flüchtig**: Neuladen,
Auswahlwechsel oder eine neue Vergleichsprüfung verwirft sie.
**Gesamtentwurf erneut prüfen und im Mapper speichern** liest dagegen
sämtliche Quellen und Ziele erneut und speichert die vollständigen
Vorschauen, Entscheidungen, aktiven Zuordnungen, Skips, Konflikte und
Dateiblocker verschlüsselt im Mapper. Gespeicherte Einzelalbumvorschauen
bleiben unverändert. Auch ungelöste, blockierte oder leere Entwürfe dürfen
gespeichert werden; sie sind ausdrücklich nicht ausführbar.
Je Konto und genau dieser Albumauswahl bleibt der neueste Stand mit eigener
Version gespeichert: maximal 100 Entwürfe je Konto, 16 MiB je Entwurf,
keine Versionshistorie. Ersetzen und Verwerfen verlangen die geladene Version.
Nach Reload **Ausgewählte Vorschauen laden** verwenden: der gespeicherte
Entwurf wird als alte Momentaufnahme angezeigt, nie automatisch übernommen.
Erst nach einem erneuten Vergleich derselben Vorschauversionen ist
**Gespeicherte Entscheidungen ausdrücklich übernehmen** möglich;
anschließend sind die Entscheidungen erneut lesend zu prüfen.
Entwürfe gehören zum bestehenden verschlüsselten Mapper-Backup und werden
vor Restore validiert. Ältere Backups ohne Entwurfstabelle bleiben importierbar,
haben danach aber keine Gesamtentwürfe. Frühere Mapper-Versionen akzeptieren
die neue Backup-Tabelle nicht.
Neu berechnete Vorschauen enthalten zusätzlich beobachtete Datei- und
Verzeichnisidentitäten für Originale, Sidecars und Zielordner. Vergleich und
Gesamtentwurf-Speicherung verweigern unterschiedliche Original-/Sidecar-
Referenzen derselben physischen Quelle, unterschiedlich benannte Ziele mit
gleicher Verzeichnisidentität und Quell/Ziel-Überlappungen über Alias-Pfade.
Auch lokal übersprungene Assets werden geprüft; es erfolgt keine automatische
Zusammenführung. Bei einem solchen Fehler Quell-/Zielzuordnungen manuell
klären und die Einzelvorschauen neu berechnen.
Alte Vorschauen und Entwürfe ohne Identitäten bleiben lesbar und werden
ausdrücklich als ungeprüft markiert; für einen neuen Vergleich müssen sie
neu berechnet werden. Getrennte NFS-Exporte können trotz verschiedener
Gerätekennungen dieselben Dateien bezeichnen: die Prüfung erkennt
beobachtete Aliase, beweist aber keinen vollständigen Alias-Ausschluss.
Nach erneuter Prüfung globaler Entscheidungen wird der konservative
Kopierbedarf der aktiven, aufgelösten Originale und Sidecars pro
Kapazitätsgruppe summiert. Gleiche beobachtete Ziel-Gerätekennung oder
gleiche serverseitige `capacityPoolId` verbinden Ziele, auch transitiv über
mehrere Freigaben. Gemeinsame Assets zählen einmal; lokale Skips
sind keine globalen Skips. Pro Gruppe gilt die kleinste verfügbare
Kapazität der Zielbeobachtungen. Einzeln ausreichende Albumziele können
zusammen zu wenig Platz haben. Alte Vorschauen ohne Gerätekennung bleiben
lesbar, haben aber keinen Gesamtkapazitätsnachweis und müssen neu berechnet werden.
Der Mapper erstellt und verlangt keine zusätzliche Sicherung der Originale
oder Sidecars. Die unabhängige Bildersicherung bleibt Betreiberaufgabe.
Vor späteren Moves sind eine geprüfte Immich-DB-Sicherung und ein dauerhaftes
Dateijournal mit geprüftem Rückverschieben erforderlich. Ein DB-Restore allein
stellt verschobene Dateien nicht zurück. Diese Ausführungs-/Recovery-Gates
sind noch nicht vollständig implementiert; Moves bleiben gesperrt.
Der konservative Kopierbedarf ist temporärer Platz für einen sicheren Move,
keine zusätzliche Backupkopie. Dieselbe HDD garantiert über Mount-/
Exportgrenzen hinweg kein direktes Umbenennen. DB-Sicherung, Journal und
Mapper-Sicherung benötigen getrennt zu prüfenden Platz; sie sind nicht im
Medien-Kopierbedarf enthalten. Bestehende Mapper-ZIP-Sicherungen bleiben
unverändert und enthalten weder Immich-Originale noch die Immich-Datenbank.
Getrennte NFS-Gerätekennungen können denselben Speicherpool verbergen.
Quotas, Schreibrechte, Overhead und Reserven sind nicht nachgewiesen;
die Beobachtung reserviert keinen Platz. Ungelöste und global übersprungene
Assets sind nicht im aktiven Bedarf enthalten. Physischer Nachweis der Speicherpool-Zuordnung,
DB-Sicherungsplanung und eine ausführbare Gesamtplanung samt Wartungs-/Recovery-Gates
fehlen weiterhin.
Auch null Konflikte und null Dateiblocker sind keine Move-Freigabe.

Die interne Recovery-Auswertung kann Original und referenzierte Sidecars
einer Kopiergruppe gemeinsam mit dem DB-Pfadstand unterscheiden:
Kopie noch nicht begonnen/unvollständig, DB-Commit ausstehend oder ungeklärt,
Quellentfernung ausstehend und Dateiausgang noch unbestätigt.
Fehlende Quellen vor dem Commit, beschädigte Kopien und widersprüchliche
Journal-/DB-Zustände verlangen manuelle Klärung. Das ist nur eine lokale
Diagnosegrundlage, keine Freigabe zur Ausführung. Auch vollständig passende
Beobachtungen autorisieren weder Löschen noch Wiederanlauf.

Lokal sind inzwischen dauerhafte Kopiergruppen im bestehenden Operationsregister
und ein interner Ablauf mit injizierbaren Treibern umgesetzt: Zielanlageabsicht,
erfasster Zielbesitz, Größen-/Hashprüfung und Syncbestätigungen, DB-Absicht und
bestätigter Ausgang sowie Quellentfernungsabsicht und -bestätigung. Original
und bis zu zwei Sidecars müssen zusammenpassen. Fehler sperren den Vorgang
atomar für Recovery; ein erneuter Aufruf setzt begonnene Gruppen nicht blind fort.
Die Adminansicht „Ordnerorganisation“ und die Sicherungsverwaltung zeigen dafür
ausschließlich gespeicherte Phasen/Zähler und Fehlercodes, keine Journalpfade
oder Dateiidentitäten. Auch vollständig bestätigte Dateiphasen entsperren den
Vorgang nicht. Es gibt keinen neuen Ausführungs- oder Recovery-Endpunkt.
Sichere produktive Dateisystem-/PostgreSQL-Treiber, deren Backup-/Wartungsanbindung
und die abgestimmte Gesamtwiederherstellung fehlen noch. Die Linux-Tests
verwenden private temporäre Dateien und einen simulierten DB-Commit;
sie sind kein Nachweis für produktive NFS-Moves.

Nach gesonderter Betreiberfreigabe wurde zusätzlich eine vollständig getrennte
Immich-Testinstanz mit synthetischem PNG und Sidecar auf der NAS geprüft.
Gleiche beobachtete Gerätekennung, aber unterschiedliche Bind-Mounts:
Rename scheitert dort tatsächlich mit `EXDEV`. Der interne Ablauf hat beide
Dateien kopiert, synchronisiert und erst nach echtem PostgreSQL-Commit mit
spaltenbegrenzter Rolle die Quellen entfernt. Ein injizierter DB-Fehler
wurde transaktional zurückgerollt. Ein echter Dump wurde in eine separate
DB wiederhergestellt; nach expliziter Datei-Kompensation und Umstellung
ausschließlich der Testinstanz lieferte deren API wieder das unveränderte
Original. Das ist noch keine automatische Produkt-Recovery oder Live-Freigabe.
Die Testinstanz ist gestoppt, ihre Daten und das gesperrte Journal bleiben
erhalten. Details, Einschränkungen und Wiederanlauf stehen im
[Umsetzungsplan](docs/album-folder-implementation-plan.md#isolierte-immichnas-integration-nach-betreiberfreigabe).

Die Admin-Einstellungen enthalten bereits das Vorschau-Limit: Standardmäßig
50 GB, einstellbar von 1 bis 200 GB. Das Limit umfasst Originale und Sidecars
zusammen; die spätere Vorschau muss bei Überschreitung vollständig abbrechen.

## Einstellungen und ZIP-Sicherungen

Administratoren erreichen **Folder Album Creator öffnen** direkt auf der
Albumübersicht, ohne ein Album zu öffnen. Der separate Bereich führt durch
Profilauswahl, Quellordner, Albumbenennung und lesende Vorschau und verwaltet
persönliche, verschlüsselt gespeicherte Profile: freigegebene Quellordner,
Albumebenen, Trennzeichen und Berücksichtigung bereits zugeordneter Assets.
Profile lassen sich als validiertes JSON ohne Zugangsdaten übertragen; ein
Import ist zunächst eine ungespeicherte Kopie. Gleichzeitige Änderungen werden
über Profilrevisionen erkannt. Die Profile sind Bestandteil der bestehenden
Mapper-ZIP-Sicherung. **Speichern ist keine Vorschau oder Ausführung:**
Immich-Alben und Dateien bleiben unverändert.

Für die Ordnerauswahl können die Importpfade der eigenen externen
Immich-Bibliotheken verwendet werden. Unterordner werden über Immichs
Ordnerpfad-API (`view/folder/unique-paths`, Recht `folder.read`) ermittelt; dafür braucht der Mapper
keinen zusätzlichen Foto-Mount und keine Quellpfadzuordnung. Leere und noch
nicht indexierte sowie reine Archivordner sind dort nicht sichtbar.
Die API liefert Pfade von Ordnern mit Timeline-Assets des gewählten Quellkontos.
Der Browser lädt und zählt keine einzelnen Bilder, auch nicht bei Bibliotheken
mit mehr als 100.000 Bildern. Er zeigt höchstens 1.000 Unterordner pro Verzeichnis;
bei Überschreitung wird kein Teilergebnis angezeigt. Bereits konfigurierte
Mapper-Roots bleiben für bestehende Profile verfügbar.

Standardmäßig ist **Gewählten Ordner als ein Album erstellen** aktiv:
Der geführte Ablauf zeigt **Ordner wählen → Album und Umfang → Änderungen prüfen
→ Ausführen → Ergebnis**. Im Explorer links eine Bibliothek auswählen.
Einfachklick markiert eine Ordnerzeile, Doppelklick, Enter oder **Öffnen** navigiert
hinein. Der anklickbare Pfad und **Eine Ebene höher** führen zurück.
**Ordner übernehmen** übernimmt den markierten oder aktuell geöffneten Ordner.
Umfang festlegen und die Vorschau bestätigen. Ein gespeichertes Profil ist dafür
nicht erforderlich. **Auswahl für später merken** speichert nach erfolgreichem
Lauf Ordner, Unterordneroption und die feste Immich-Album-ID.
Neue Alben bleiben standardmäßig privat. Nur beim Neuanlegen kann im Schritt
**Album und Umfang** **Neues Album mit Immich-Mitgliedern teilen** aktiviert
werden. Mitglieder ausdrücklich auswählen; je Konto stehen **Ansehen** (`viewer`)
und **Bearbeiten** (`editor`) zur Verfügung. Die Kontenliste wird mit dem
persönlichen Ziel-Key (`user.read`) gelesen, niemals mit einem zusätzlichen
Quell-Key. Vorschau und Bestätigung zeigen die ausgewählten Mitglieder und Rechte.
Immich legt diese direkt mit dem Album an (`album.create`); es entsteht kein
öffentlicher Link. Mitglieder können das Album schon während des Befüllens sehen.
Der Mapper prüft die bestätigten Rechte beim Anlegen und anschließend erneut;
bei Teilfehlern bleibt der Vorgang gesperrt und wird nicht automatisch wiederholt.
Die Freigabeauswahl wird nicht in Profilen gespeichert. Für geteilte Alben ist
**Auswahl für später merken** deaktiviert; spätere Ergänzungen und Freigabeänderungen
erfolgen direkt in Immich. Bestehende Alben oder ihre Mitgliedsrechte werden durch
diese Funktion nicht geändert.
Der Albumname entspricht dem Ordnernamen. Ohne weitere Auswahl werden nur
direkt darin liegende Fotos/Videos verwendet; **Unterordner einbeziehen**
fasst optional auch alle Unterordner in demselben Album zusammen. Diese Option
gilt für die Vorschau und den Lauf und wird bei gemerkten Auswahlen mitgespeichert.
Bereits anderen Alben zugeordnete Assets bleiben enthalten; Live-Photo-
Begleitvideos werden nicht separat zugeordnet. Gleichnamige vorhandene Alben
werden beim Neuanlegen nicht automatisch ergänzt. Zum Aktualisieren im Schritt
**Album und Umfang** ein eigenes privates **Zielalbum** ausdrücklich auswählen.
Die Vorschau zeigt vorhandene Zuordnungen und die neu hinzukommenden Bilder.
**Album ergänzen** fügt ausschließlich fehlende Bilder hinzu: manuell ergänzte,
umbenannte oder nicht mehr im Quellordner gefundene Albumzuordnungen werden
nicht entfernt. Das Ziel wird anhand seiner ID gebunden, nicht anhand des Namens.
Bei **Bereits aktuell** ist kein Schreiblauf nötig. Neue Dateien müssen zuvor
von einem Immich-Bibliotheksscan erfasst worden sein; es gibt keinen automatischen
Scan oder Zeitplan. Alte Profile ohne Albumzuordnung können weiter geladen werden;
das Zielalbum einmal ausdrücklich auswählen und **Auswahl für später speichern**.
Dieser einfache Modus verwendet direkt
die Immich-API, erzeugt keinen öffentlichen Freigabelink und verschiebt keine Dateien.
Die Vorschau bindet die genauen Asset-IDs; vor dem Start wird die Auswahl erneut
geprüft, Zuordnungen erfolgen journalisiert und werden abschließend nachgelesen.
Dieser einfache Modus unterstützt exakt Immich 3.3.5 und 3.4.2 (keine
Vorabversionen). Der persönliche Key benötigt zusätzlich zu den angezeigten
Leserechten `albumAsset.create` und `asset.share`, beim Neuanlegen zusätzlich `album.create`.
Der Original-Creator bleibt auf Immich 3.3.5 begrenzt.

Für zusätzliche Ordnerzugänge auf **demselben Immich-Server** unter
**Weitere Immich-Quellzugänge verwalten** bis zu acht benannte API-Keys
hinterlegen und im Explorer den gewünschten **Quellzugang** auswählen.
Diese Erweiterung unterstützt ausschließlich Immich **3.4.2**, da sich die
kontoübergreifenden Freigaberechte von 3.3.5 unterscheiden.
Die zusätzlichen Keys benötigen `user.read`, `asset.read` und `folder.read`, werden pro
Mapper-Konto verschlüsselt gespeichert und niemals zurückgeliefert oder im
Profil-JSON exportiert. Sie sind einschließlich Kontozuordnung Bestandteil
der verschlüsselten Mapper-Sicherung. Der Quellzugang wird optional mit der
Auswahl gemerkt. Ein noch verwendeter Zugang kann nicht entfernt werden:
zuerst die betroffenen Auswahlen unter **Gemerkte Auswahl verwenden**
laden und **Gemerkte Auswahl löschen**. Dabei bleiben Immich-Alben erhalten.
**Ziel bleibt das Konto des bisherigen persönlichen API-Keys.**
Zusätzliche Keys lesen nur Ordner und Bilder; sie schreiben keine Alben.
Das Zielkonto muss selbst auf jedes gewählte Bild zugreifen dürfen, etwa
über eine Partner- oder Albumfreigabe. Ein zusätzlicher Key allein erteilt
dem Zielkonto keine Rechte. Vor Albumanlage und vor einem späteren Start
wird dieser Zugriff geprüft; fehlende Rechte blockieren ohne Albumanlage.
Immich beschränkt den Bibliothekskatalog auf Administratoren: Der bisherige
persönliche Key benötigt deshalb ein Immich-Administratorkonto mit
`library.read`. Nur der Katalog wird damit gelesen und strikt auf den durch
den Quell-Key bestätigten Eigentümer begrenzt. Das zusätzliche Quellkonto
selbst benötigt keine Administratorrolle und keine Schreibrechte.
Es gibt keine automatische Freigabe, Datei-/Eigentumsübertragung oder
Zusammenführung von Konten. GPX-Mapping und Original-Creator verwenden
weiterhin ausschließlich den bisherigen persönlichen Key.

Über **Erweitert: Original-Creator für Unterordner** bleibt der bisherige
Original-Creator-Modus verfügbar:
Für ein gespeichertes, unverändertes Profil zeigt die **Original-Creator-Vorschau**
die erkannten Albennamen, ohne Alben zu ändern. Nach ausdrücklicher Bestätigung
kann der Original-Creator Alben anlegen oder bestehende eigene Alben ergänzen.
Die Vorschau bindet die Albennamen, nicht einzelne Asset-IDs; Änderungen im
Immich-Bestand zwischen Vorschau und Ausführung sind möglich.
Persönlicher Key, Immich 3.3.5 und benötigte Rechte werden geprüft.
`ALBUM_LEVELS`: `-1` ist der unterste Ordner, eine positive Zahl ist die Anzahl
der ersten Ebenen, `Start,Ende` ein zusammenhängender positiver Bereich,
keine frei wählbare Ebenenliste. Direkt im gewählten Quellordner liegende
Dateien ergeben kein Album. Nicht indexierte Dateien werden nicht erfasst.
Die Vorschau ist zehn Minuten gültig. Erweiterte Filter, Regex und
`.albumprops` sind in der Oberfläche nicht verfügbar.

Das Mapper-Docker-Image enthält bereits den originalen Creator 2.0.3 und
seine Python-Laufzeit aus einem unveränderlich gepinnten Upstream-Image.
Die Vorschau startet das Originalskript im nicht schreibenden Bestätigungsmodus;
erst der bestätigte Lauf aktiviert CREATE. Ausgewählte Ordner werden anhand
der Immich-Pfade und Bibliothekszugehörigkeit abgesichert. Es werden keine
Dateien verschoben und keine zusätzlichen Foto-Mounts benötigt.

Der Creator-Bereich zeigt zusätzlich die globale Organisationssperre und,
falls vorhanden, den dauerhaften CREATE-Journalstatus. Ungelöste Vorgänge
oder Fehler beim Lesen des Status sperren neue Vorschauen. **Operationsstatus
erneut prüfen** aktualisiert den Befund und verwirft alte Vorschauergebnisse.
Bestätigte Zähler sind keine aktuelle Immich-Prüfung. Bei unklarem
Schreibausgang keine automatische Wiederholung, Rücknahme oder Albumlöschung.
Bei einem Fehler bleibt die Operationssperre bestehen und der Immich-Bestand
muss überprüft werden. Der Creator-Bereich zeigt dafür die Anzahl begonnener
Schreibaufrufe und den letzten journalisierten Aufruf. Nur wenn **kein**
Schreibaufruf begonnen wurde und keine anderen Ausführungsjournale vorliegen,
kann ein Administrator **Fehlversuch ohne Änderungen beenden** bestätigen.
Dabei werden weder Immich noch Dateien geändert; Journal und Administrator-
Bestätigung bleiben erhalten.

Für exakt **eine unbestätigte Albumanlage ohne mitgesendete Assets oder andere
Schritte/Journale** gibt es zusätzlich **Ungeklärte Albumanlage prüfen**.
Der Mapper liest mit seinem persönlichen Key das Immich-Konto und die Alben.
Nur wenn das geplante Album nicht existiert, kann ein Administrator bestätigen,
dass weiterhin dasselbe Immich-Konto wie beim Fehlversuch verwendet wird.
Vor dem Abschluss werden Konto, Albumabwesenheit, Session, Key und Journal
erneut geprüft. Das ursprüngliche unbestätigte Journal bleibt erhalten;
Konto, Albumziel, Schreibschritt, Administrator und Prüfzeit werden protokolliert.
Es erfolgt kein Immich-Schreibaufruf, kein Retry und keine Albumlöschung.
Ein vorhandenes Album, weitere Schritte oder ein unklarer Kontowechsel bleiben
gesperrt. Eine allgemeine automatische Recovery oder Freigabe möglicher
Teilergebnisse gibt es nicht.

Für spätere Dateiverschiebungen ist vorgesehen, die Rechte des jeweiligen
Zielverzeichnisses zu übernehmen. Individuelle Datei-ACLs werden weder am Ziel
noch beim Rückverschieben garantiert; ein zusätzlicher Zugriff für `users`
wird nicht eingerichtet. Immich muss auf das Ziel zugreifen können. Neue
Move-Vorschauen speichern diese Regel versioniert; ältere Vorschauen und
Journale behalten ihre ursprüngliche Bedeutung. Dateisystemtreiber,
wirksamer Immich-Zugriff und Recovery sind noch nicht abgenommen; die
Ausführung bleibt gesperrt. Kein pauschales `chmod 777` und keine Änderung
von Immich-Albumfreigaben.

Die **Einstellungen** sind in Tabs für **Mein Konto**, **Konten**,
**Album-Eigentum**, **Allgemein**, **Sicherungen**, **Import** und **Projekte**
gegliedert. Persönlicher Zugang, lokale Benutzerverwaltung und Übertragungen
des Album-Eigentums sind dadurch getrennt. Ungespeicherte Eingaben bleiben
beim Tabwechsel erhalten. Konten, Album-Eigentum, allgemeine Optionen,
Sicherungen und Import sind weiterhin nur für Administratoren sichtbar.
Unter **Projekte** stehen
die GitHub-Repositories von Immich und dem Immich Folder Album Creator von
Salvoxia.

Nach der Anmeldung öffnet das Zahnrad oben die **Einstellungen**. Ohne
Anmeldung sind Seite und Verwaltungs-API gesperrt.

Administratoren finden im geöffneten Album neben Reisebericht und Touren die
vorbereitete Ansicht **Ordnerorganisation**. Die Ansicht führt zuerst zur
Auswahl eines vorhandenen Zielordners und zur Dateivorschau; zusätzliche
Album- und Datei-/Datenbankprüfungen sind aufklappbar. Verschieben zwischen
verschiedenen externen Immich-Bibliotheken ist vorgesehen, bleibt aber bis
zur sicheren Umsetzung gesperrt. Der Verbindungsstatus gilt
instanzweit, nicht nur für das geöffnete Album. Für Immich 3.3.5 prüft der
Mapper den persönlichen API-Key
und zeigt fehlende grundlegende Leserechte (`album.read`, `asset.read`,
`library.read`) an. Andere Versionen werden nicht als geprüft ausgewiesen.
Die Prüfung bestätigt weder alle später benötigten Berechtigungen noch das
Datenbankschema. Zusätzlich zeigt die Ansicht, ob `pg_dump` und `pg_restore`
im Mapper verfügbar sind; eine vorhandene Programmversion belegt weder
Datenbankzugang noch Backup- oder Restore-Fähigkeit. Ein ungelöster Eintrag im separaten Operationsregister wird
dort unabhängig vom Immich-Verbindungsstatus angezeigt. Solange ein Vorgang
ungelöst ist, werden Mapper-Schreibzugriffe, neue Sicherungen und der
Mapper-ZIP-Import gesperrt; einige Albumansichten sind dann nicht erreichbar.
Die Einstellungen bleiben zur Statusanzeige zugänglich. Der Importbereich zeigt den
Status an und erlaubt bei einem Fehler der Statusprüfung keinen Import; der
Server prüft unabhängig davon erneut. Das ist keine vollständige
Wartungssperre oder Freigabe. Album-Moves, die Erstellung von Alben aus Ordnern und
Immich-Backups sind noch nicht verfügbar. Die bestehende Mapper-ZIP-Sicherung
enthält weder die Immich-Datenbank noch Immich-Originalfotos.

Über **Albumbestand lesen** kann ein Administrator für das geöffnete Album
mit seinem persönlichen Immich-Key eine rein lesende Bestandsprüfung
starten. Die Anzeige nennt nur die Anzahl der erfassten Assets; sie ist
auf 100.000 Assets pro Album begrenzt. Sie ist keine atomare
Momentaufnahme, keine Move-Vorschau und keine Freigabe: Dateipfade,
Sidecars, Library-Zuordnung und Schreibrechte bleiben ungeprüft.
Bestands- und Überschneidungsprüfung werden jeweils nach 120 Sekunden
abgebrochen.
Mit **Assetdetails prüfen** können für dieses Album bis zu 1.000 Assets
zusätzlich zweimal gelesene Statusinformationen angezeigt werden: Anzahl
der als Papierkorb oder offline markierten Assets, der Live-Photo-Video-
Verweise und der Assets ohne Library-ID. Die Prüfung wird nach 120 Sekunden
abgebrochen. Eine
fehlende Library-ID allein ist kein Fehler; die Anzeige prüft weder die
verknüpften Videos noch Sidecars oder Dateizugriff und ist ebenfalls keine
Move-Vorschau oder Freigabe.

Über **Gemeinsame Assets zwischen Alben prüfen** lassen sich zwei bis zehn
sichtbare Alben auf Überschneidungen untersuchen. Die Anzeige gruppiert
Anzahlen nach Albumkombinationen; insgesamt sind bis zu 100.000
Asset-Zuordnungen prüfbar, wobei ein Asset in mehreren Alben mehrfach zählt.
Dies sind mögliche Konfliktkandidaten, keine geprüften Zielkonflikte oder
Move-Vorschau. Die Prüfung ist nicht atomar, berücksichtigt nur die Auswahl
und kann durch Berechtigungen oder Filter eingeschränkt sein.

Die Ordnerorganisation enthält einen **rein lesenden Ordnerbrowser**. Ohne
explizite Freigaben zeigt er keine Bereiche. Für eine Testkonfiguration kann
der Betreiber `ORGANIZATION_ROOTS` als JSON-Array serverseitig setzen, zum
Beispiel `[{"id":"fotos","label":"Fotos","path":"/freigaben/fotos"}]`.
Freigaben auf demselben physischen Speicherpool erhalten optional dieselbe
`capacityPoolId` (1–64 Zeichen aus Buchstaben, Ziffern, `_` und `-`):

```json
[
  {"id":"bilder","label":"Bilder","path":"/freigaben/bilder","capacityPoolId":"nas-hdd"},
  {"id":"weitere","label":"Weitere Bilder","path":"/freigaben/weitere","capacityPoolId":"nas-hdd"}
]
```

Diese Beispielpfade sind Mapper-Containerpfade, keine Änderung bestehender
Mounts. Die Zuordnung ist eine vertrauenswürdige Betreiberangabe, kein
automatischer Nachweis physischer Platten. Gleiche beobachtete Geräte bleiben
auch bei unterschiedlichen Poolkennungen gemeinsam bilanziert. Freier Platz
verschiedener Ziele wird nie addiert. Ohne Poolzuordnung bleibt die bisherige
Gerätegruppierung erhalten; die UI warnt vor verstecktem gemeinsamem
NFS-Speicher. Konfigurierte Kennungen erscheinen in Vorschauen nur als
SHA-256-Wert. Änderungen erfordern Neustart und Neuberechnung aller
betroffenen Einzelvorschauen; alte Entwürfe bleiben lesbar, sind aber keine
aktuelle Kapazitätsprüfung. Poolzuordnung ersetzt weder Aliasprüfung noch
Quota-/Schreibnachweis und erlaubt keine zusätzlichen Moves zwischen Libraries.

Die Pfade beziehen sich auf das Dateisystem **im Mapper-Container**; die
Ordner müssen dort gesondert zugänglich sein. Nur vertrauenswürdig
konfigurierte Wurzeln und deren Vorfahren verwenden: Vorfahren der
konfigurierten Wurzel können symbolische Links enthalten und werden vom
Betriebssystem aufgelöst. Änderungen an der Konfiguration erfordern einen
Neustart des Containers.

Der Browser benötigt Linux sowie `/proc/self/fd` und `/proc/self/fdinfo`.
Innerhalb einer Wurzel folgt er keinen symbolischen Links und überschreitet
keine untergeordneten Mount-Grenzen. Verzeichnisse mit
mehr als 1000 Einträgen werden ausdrücklich abgelehnt. Die Auswahl ist nur
vorläufig und wird weder gespeichert noch für einen Move verwendet. Sie prüft
weder Library-Zuordnung, freie Kapazität noch tatsächliche Schreibbarkeit;
Vorschau, Schreibtest und Übertragung bleiben deaktiviert. Ohne zusätzliche
Freigabe kein produktives Volume einbinden oder Deployment durchführen.

- **Teilen verfügbar:** blendet die Linkverwaltung ein/aus. Ausgeschaltet
   funktionieren auch vorhandene Freigabelinks nicht; nach erneutem Aktivieren
   funktionieren weiterhin gültige, nicht widerrufene Links wieder. Der normale
   Album-Sichtbarkeit und persönliche Mapper-Rechte bleiben davon unabhängig.
- **Komoot-Karte und Höhenprofil:** wählt lokale Bilder oder Remote-Embed als
   Standard. Fehlen lokale Bilder, bleibt das vorhandene Remote-Embed verfügbar.
- **Automatische Sicherungen:** aus, alle 1–365 Tage, bei Änderungen oder beides.
   Standardmäßig ist die Automatik aus. Nach Änderungen über die Mapper-API
   wird nach 30 Sekunden ohne weitere Schreibvorgänge gesichert. Der laufende
   Container prüft den Zeitplan minütlich; nach einem Neustart werden überfällige
   Intervallsicherungen nachgeholt. Extern veränderte Dateien lösen keinen
   Dateisystem-Watcher aus.
- **Sicherungen behalten:** 1–365 ZIPs, einschließlich Sicherheitskopien vor
   Importen. Ältere Mapper-ZIPs werden erst nach erfolgreicher neuer Sicherung
   entfernt. Andere Dateien im Sicherungsordner werden nicht gelöscht.
- **Jetzt sichern** erzeugt unabhängig vom Zeitplan ein ZIP. Die Liste bietet
   Downloads und zeigt Zeitpunkt, Größe und Fehlerstatus.

Der Backup-Pfad wird über `BACKUP_DIR` festgelegt und auf der Seite angezeigt;
ohne diesen Wert gilt `DATA_DIR/backups`. Im Container ist das ein Container-
Pfad, keine direkt eingetragene NAS-Freigabe. Beispiel für Portainer:

```yaml
environment:
   BACKUP_DIR: /backups
volumes:
   - /volume1/docker/immich-gpx-mapper/data:/data
   - /volume1/backup/immich-gpx-mapper:/backups
```

Beide Hostpfade vorher anlegen und für Container-UID 1000 beschreibbar machen.
Backups enthalten einen konsistenten SQLite-Snapshot mit Konten, Albumrechten,
Touren, Kommentaren, Berichten, Freigabelinks und Einstellungen, alle Dateien
unter `uploads`, den Schlüssel `key-encryption.key` sowie die vorhandene Datei
aus `CONFIG_FILE`. Das gesamte Backup wird mit `BACKUP_PASSPHRASE` verschlüsselt.
Umgebungsvariablen, `.env`, Secret-Datei, Container-Image und Immich-Originalfotos
werden nicht gesichert. Deshalb Stack/Umgebungsvariablen und Secret separat
sichern und den NAS-Ordner schützen.

### Wiederherstellen nach Neuinstallation

1. Einen kompatiblen Mapper-Stand installieren und Daten-/Backup-Ordner mounten.
2. `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_PASSWORD` und die benötigten
   Immich-Umgebungsvariablen erneut setzen; das Backup-Secret wieder bereitstellen.
3. Als Administrator anmelden, **Einstellungen → Sicherung importieren** öffnen,
   das ZIP wählen und die Backup-Passphrase eingeben.
4. `WIEDERHERSTELLEN` eingeben und den Austausch ausdrücklich bestätigen.
5. Nach erfolgreichem Import den Container neu starten und erneut anmelden.
    Eine wiederhergestellte Dateikonfiguration wird erst beim Neustart geladen;
    gesetzte Umgebungsvariablen haben weiterhin Vorrang.

Das ZIP wird vor dem Austausch auf Format, Dateipfade, Größen, Prüfsummen,
Datenbankschema und verknüpfte Uploads geprüft. Es muss zur aktuellen
Programmversion passen. Maximale ZIP-Größe: 1 GiB; entpackt: 4 GiB und
20.000 Einträge. Vor einem gültigen Import wird der aktuelle Stand zusätzlich
als `mapper-safety-...zip` gesichert. Ohne diese Sicherheitskopie wird nicht
importiert. Während des Austauschs sind API-Zugriffe kurz gesperrt; danach
werden alle Mapper-Sitzungen ungültig. Ein Journal unterstützt die Bereinigung
oder Rücknahme unterbrochener Dateitausche beim nächsten Start.

Backups ersetzen keine zusätzliche Kopie auf einem anderen Datenträger.

## Nutzung

1. Öffne die Mapper-Adresse. Die Alben werden direkt aus Immich geladen.
2. Wähle ein Album oder öffne einen Deep-Link mit `/?album=<Album-ID>`.
3. Melde dich mit deinem lokalen Mapper-Konto an, um Tourdaten zu bearbeiten, Dateien
   hochzuladen und Kommentare zu schreiben.
4. GPX-Dateien werden auf der OpenStreetMap-Karte dargestellt. Für die
   Kartendarstellung benötigt der Browser Zugriff auf die OpenStreetMap-Kacheln.

### Konten und Albumfreigaben

Der Administrator legt unter **Einstellungen → Konten** weitere lokale Konten
an. Jedes Konto hinterlegt unter **Mein Konto** seinen eigenen Immich-API-Key; dieser Key bleibt
verschlüsselt auf dem Mapper-Server. Bestehende Mapper-Alben werden dem initialen
Administrator zugeordnet und starten privat.

Der Eigentümer kann über **Albumfreigabe** ein Album privat lassen, ausgewählten
Mapper-Konten lesend freigeben oder es nach einer ausdrücklichen Bestätigung
öffentlich schalten. Freigaben ändern keine Immich-Berechtigungen; Albumfotos
werden serverseitig mit dem Key des Eigentümers abgerufen.

Der Administrator kann unter **Einstellungen → Album-Eigentum**
einzelne Alben gezielt einem anderen Konto mit gespeichertem
Immich-Key übertragen. Danach bearbeitet dieses Konto das Album; Sichtbarkeit
und bestehende Lesefreigaben bleiben erhalten.

Georeferenzierte Fotos aus dem Immich-Album erscheinen als anklickbare Marker
auf der GPX-Karte. Die Albumfotos lassen sich über **Albumfotos** ein- und
ausklappen. Ein Klick öffnet das Foto im Immich-Album-Viewer; dafür muss
`IMMICH_WEB_URL` auf eine vom Browser erreichbare Immich-Adresse zeigen.

### Mapper-Einträge eines Albums löschen

Nach der Anmeldung steht neben dem Albumtitel ein kleines Papierkorb-Symbol
für **Mapper-Einträge löschen** zur Verfügung. Nach ausdrücklicher Bestätigung
werden sämtliche lokalen Touren,
Kommentare, der Reisebericht, Freigabelinks und zugehörige Uploads entfernt.
Das Immich-Album und seine Fotos werden nicht gelöscht und bleiben daher
auch in der Albumliste sichtbar. Andere Alben, globale Einstellungen und
vorhandene ZIP-Sicherungen bleiben erhalten. Ein späterer Import einer
älteren Sicherung kann die gelöschten Mapper-Einträge wiederherstellen.

Wird ein Album in Immich gelöscht oder der Zugriff entzogen, bleibt sein
lokaler Mapper-Eintrag zunächst erhalten. **Alben aktualisieren** prüft die
Verfügbarkeit anhand der aktuellen Immich-Albumliste des angemeldeten
Eigentümers. Fehlende Alben erscheinen als **In Immich nicht mehr verfügbar**
statt als öffnende Albumkarte. Netzwerk- oder Berechtigungsfehler gelten
nicht als Nachweis eines fehlenden Albums; Alben anderer Mapper-Eigentümer
werden nicht anhand des eigenen Immich-Zugangs beurteilt.

Über **Mapper-Einträge entfernen** direkt auf einer solchen Karte kann der
Eigentümer nach ausdrücklicher Bestätigung auch die lokale Albumregistrierung
einschließlich Touren, Kommentaren, Reisebericht, Mapper-Freigaben,
Berichtslinks und zugehörigen Uploads entfernen. Ohne Bestätigung werden
keine Daten automatisch gelöscht. Immich-Alben, Fotos, andere Alben und
vorhandene ZIP-Sicherungen bleiben unverändert.

### Mehrere Touren in einem Urlaubsalbum

Über **Tour anlegen** eine Tour mit Datum und Zeitzone hinzufügen. Je Album
ist eine Tour pro Tag möglich. Die **Übersicht** zeigt weiterhin alle Fotos;
die Datums-Tabs zeigen die jeweilige Tour mit eigenen GPX-Dateien, Bildern
und Kommentaren.

Bei genau einer Tour wird diese unter **Touren** direkt angezeigt; der
zusätzliche Übersichts-Tab entfällt. Bei mehreren Touren bleiben Übersicht
und Datums-Tabs erhalten. Zur Albumliste führt der Markenlink **Immich GPX
Mapper** oben links; ein zweiter Zurück-Button ist nicht nötig.

Die Footer-Version stammt lokal aus Git. Veröffentlichte Container zeigen
einen Release-Tag oder den kurzen Commit-Hash, nicht den Branchnamen `main`.
Die Korrektur wird in einem bestehenden Container erst nach dem nächsten
Image-Build und Update sichtbar.

Standardmäßig gehören alle Fotos des lokalen Tourtages zur Auswahl.
**Beginn** und **Ende** grenzen diese nach dem Aufnahmezeitpunkt ein; Beginn
ist inklusive, Ende exklusiv. **Tourdaten speichern** aktualisiert Galerie
und Kartenmarker gemeinsam. Die Zeitzone sollte zum Aufnahmeort passen,
nicht zwingend zum aktuellen Standort des Browsers. Zeitfenster über
Mitternacht werden noch nicht unterstützt. Immich-Alben werden dabei weder
aufgeteilt noch verändert.

Vorhandene Touren bleiben nach der automatischen Datenbankmigration als
**Ohne Datum** erhalten. Ein Datum kann nachträglich zugeordnet werden.
Fotos ohne gültigen Aufnahmezeitpunkt bleiben in der Übersicht sichtbar.
Vor einem produktiven Update das komplette Mapper-Datenverzeichnis sichern.

### Reisebericht schreiben

**Reisebericht** steht vor **Touren** und ist die Standardansicht eines Albums.
Gespeicherte Berichte folgen den Albumrechten; der Eigentümer kann einen Bericht
zusätzlich privat halten. Zum Bearbeiten anmelden
und **Bearbeiten** wählen. Der Bericht gilt für das gesamte Album,
unabhängig vom ausgewählten Tourtag. Direkte Tour-Links öffnen weiterhin
die angegebene Tour.

1. Berichtstitel und Einleitung eingeben.
2. Über **Kapitel hinzufügen** Abschnitte mit Titel, Datum und Text anlegen.
3. Optional eine Tour aus demselben Album verknüpfen.
4. Über **Fotos auswählen** einzelne Albumfotos hinzufügen. Die Auswahl ist
   paginiert und kann auf eine Tour eingegrenzt werden.
5. Bildunterschriften ergänzen und Kapitel oder Fotos mit den Pfeilen sortieren.
6. **Vorschau** zeigt den Bericht mit einer kompakten Fotoübersicht und
   Tourverweisen. Am Desktop stehen Fotos nebeneinander, mobil untereinander.
   Ein Klick öffnet das Foto in großer Ansicht in einem neuen Tab.
7. Optional **Bericht privat halten** aktivieren und mit **Speichern** den Bericht
   dauerhaft ablegen; andernfalls folgt der Bericht den Albumrechten.

Fotos werden nur über ihre Immich-ID referenziert, nicht kopiert oder in
andere Alben verschoben. Textabsätze bleiben erhalten; HTML und Markdown
werden nicht als Formatierung ausgeführt. Entfernte Immich-Fotos stehen
auch dem Bericht nicht mehr zur Verfügung.

Bei veralteten Bearbeitungen aus einem zweiten Tab wird das Speichern mit
einem Konflikt abgewiesen, ohne den lokalen Text zu verwerfen. Vor dem
Neuladen einer gespeicherten Version gegebenenfalls den eigenen Text sichern.
Nur der Album-Eigentümer kann den Bericht bearbeiten und speichern.

### Reisebericht teilen

Nach der Anmeldung beim gespeicherten Bericht **Teilen** öffnen. Eine
Bezeichnung und optional eine Ablaufzeit in der lokalen Browserzeitzone
angeben, anschließend **Link erstellen** wählen. Der neue Link wird nur
einmal vollständig angezeigt und kann mit **Link kopieren** übernommen
werden. Ohne Zwischenablage-Unterstützung wird das Feld zum Kopieren markiert.
Später sind in der Liste nur Bezeichnung, Status und Zeitangaben verfügbar;
bei verlorenem Link einen neuen erstellen und den alten widerrufen.

Der Link zeigt die jeweils zuletzt gespeicherte Berichtsversion ohne
Bearbeitungswerkzeuge. Anmeldung ist zum Lesen nicht nötig. Er gewährt nur den
Zugriff auf den Bericht und die darin eingebetteten Ressourcen, nicht auf die
Albumgalerie. **Widerrufen**
deaktiviert genau diesen Link; eine gesetzte Ablaufzeit macht ihn ebenfalls
ungültig. Bereits geladene oder heruntergeladene Inhalte bleiben beim Empfänger.

Albumfreigaben und öffentliche Sichtbarkeit können unabhängig vom Freigabelink
weiterhin Lesezugriff gewähren. Der globale Schalter für Teilen sperrt nur
Blog-Freigabelinks.

Zum externen Teilen die von den Empfängern erreichbare Mapper-Adresse im
Browser öffnen und dort den Link erzeugen. Ein Link mit `localhost` ist nur
auf dem eigenen Rechner nutzbar. Das Fragment `#share=...` muss vollständig
mitkopiert werden; der Linkschlüssel wird von der Anwendung per Header an
die Lese-API gesendet und in der Datenbank nur als Hash gespeichert.

Die Tourart (Wanderung oder Fahrradtour) lässt sich beim Bearbeiten eines Albums
festlegen. Sie wird gemeinsam mit den übrigen Tourdaten gespeichert.

Ein geteilter Komoot-Link zeigt die Tourseite, ist aber nicht selbst ein GPX-
Download. Falls Komoot für die Tour einen GPX-Export anbietet, lade die Datei
über Komoot herunter und anschließend im Mapper hoch.

Bei angemeldeten Mapper-Nutzern kann **Daten aus Komoot lesen** öffentliche
Angaben wie Tourart und Distanz auslesen. Der offizielle Komoot-Embed zeigt die
Karte und das Höhenprofil in der Vorschau und nach dem Speichern bei der Tour.
Diese Inhalte werden direkt von Komoot geladen, nicht lokal gespeichert. Die
erkannten Tourwerte werden erst nach Bestätigung übernommen und müssen
anschließend gespeichert werden. Komoot-Anmeldung und GPX-Downloads werden
nicht automatisiert abgerufen.

Mit **Karte und Höhenprofil lokal speichern** rendert der Mapper den öffentlichen
Komoot-Embed serverseitig und speichert zwei PNG-Screenshots im persistenten
`DATA_DIR/uploads`-Verzeichnis des Docker-Volumes. Anschließend lässt sich in
der Touransicht zwischen dem aktuellen Komoot-Embed und den lokalen Screenshots
umschalten. Für diesen Schritt benötigt der Container Chromium sowie
Internetzugriff auf Komoot. Die Tourdaten werden vor der Aufnahme gespeichert.
Für lokale Entwicklung muss Chromium installiert und sein Pfad optional über
`KOMOOT_CHROMIUM_PATH` gesetzt werden.

GPX-Dateien sind auf 20 MiB begrenzt. Für Vorschaubilder sind JPEG, PNG und WebP
bis 20 MiB erlaubt. Ein hochgeladenes Bild ersetzt das bisherige Bild derselben
Art.

Weitere Architekturdetails stehen in [docs/architecture.md](docs/architecture.md).

Die Footer-Version wird automatisch aus dem aktuellen Git-Stand (`git describe`)
ermittelt. Lokale Builds erledigen das direkt; beim Docker-Build übergibt der
oben gezeigte Compose-Aufruf denselben Wert an das Image. Getaggte Commits zeigen
den Tag und den Commit-Abstand, nicht getaggte Commits den Commit-Hash.
