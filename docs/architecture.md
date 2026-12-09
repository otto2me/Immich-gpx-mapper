# Architektur-Konzept: Immich GPX Mapper

## Ziel

Der Mapper ergänzt Immich-Alben um Tour-Informationen: Komoot-Link, GPX-Datei,
Beschreibung, Kommentare, Wanderrichtung und optionale Komoot-Karten-/Höhenprofilbilder.
Immich bleibt die Quelle für Alben und Fotos; die Zusatzdaten werden separat
gespeichert.

## Architektur

```text
Browser ── HTTPS ──▶ Synology Reverse Proxy ── HTTP ──▶ Mapper-Container
                                                          ├─ Fastify REST-API
                                                          ├─ SvelteKit SPA
                                                          ├─ Immich API (serverseitig)
                                                          └─ /data (gemountet)
                                                               ├─ config.json
                                                               ├─ SQLite-Datenbank
                                                               └─ GPX- und Bilddateien
```

Es gibt einen zusätzlichen Docker-Dienst im bestehenden Immich-Compose-Projekt.
Das SvelteKit-Frontend wird beim Image-Build statisch erzeugt und vom selben
Fastify-Prozess wie die API ausgeliefert. Im Browser läuft das Frontend
clientseitig. Der Immich-API-Key bleibt ausschließlich im Container.

Der Synology Reverse Proxy terminiert HTTPS und leitet per HTTP an den Mapper
weiter. Ein eigener Nginx- oder TLS-Container ist nicht nötig. Der veröffentlichte
Mapper-Port sollte auf `127.0.0.1` beschränkt sein.

## Beschlossenes Zielmodell: Benutzer und Albumrechte (05.11.2026)

Status: beschlossen und umgesetzt. Dieser Abschnitt ist das maßgebliche
Berechtigungsmodell; ältere Abschnitte weiter unten sind entsprechend zu lesen.

### Konten und Immich-Verbindung

- Eigene lokale Mapper-Konten statt eines gemeinsamen Benutzerzugangs.
  Ein Import von Immich-Nutzern ist nicht erforderlich und nicht Teil
  dieses Umsetzungsschritts. Gemeinsame Anmeldung über OIDC ist ebenfalls
  nicht Teil dieses Schritts.
- Konten besitzen eine eigene Identität; Passwörter werden sicher gehasht.
  Sitzungen identifizieren den angemeldeten Benutzer.
- Rollen sind Administrator und Benutzer. Kontoverwaltung, globale
  Konfiguration und Sicherung/Wiederherstellung sind Administratoraufgaben;
  persönliche Einstellungen sind davon getrennt.
- Der initiale Administrator wird beim ersten Start aus
  `INITIAL_ADMIN_USERNAME` und `INITIAL_ADMIN_PASSWORD` angelegt.
- Jeder Benutzer hinterlegt seinen eigenen Immich-API-Key in seinen
  Einstellungen. Der Key bleibt serverseitig, wird verschlüsselt gespeichert
  und nach dem Speichern nicht vollständig angezeigt oder protokolliert.
  Die Immich-Serveradresse bleibt zunächst gemeinsame Instanzkonfiguration.
- Eigene Immich-Alben und Fotos werden mit dem persönlichen Key und dessen
  tatsächlichen Immich-Berechtigungen gelesen. Mapper-Konten erhalten dadurch
  keine zusätzlichen Berechtigungen innerhalb von Immich.

### Album als Berechtigungsgrenze

Ein verwaltetes Mapper-Album besitzt einen lokalen Eigentümer. Touren,
Kommentare, GPX-Dateien, Kartenbilder, Albumfotos und Reiseberichte/Blogs
gehören zu diesem Album und erben zunächst dessen Leserechte.

| Album-Sichtbarkeit | Leserecht |
| --- | --- |
| Privat (Standard für neue Alben) | Nur der Eigentümer |
| Für Benutzer freigegeben | Eigentümer und ausdrücklich ausgewählte lokale Konten |
| Öffentlich | Ohne Anmeldung über die normale Album-Webadresse |

Nur der Eigentümer darf Albuminhalte bearbeiten, löschen, Benutzerfreigaben
verwalten oder das Album veröffentlichen. Benutzerfreigaben sind zunächst
reine Lesefreigaben; gemeinsames Bearbeiten ist nicht Teil dieses Schritts.
Administratoren können das Eigentum gezielt auf ein anderes Konto übertragen;
das Zielkonto muss einen persönlichen Immich-Key hinterlegt haben. Sichtbarkeit
und bestehende Lesefreigaben bleiben bei der Übertragung erhalten.
Touren erhalten zunächst keine separaten Sichtbarkeitsschalter.
Ein Bericht darf ausdrücklich privat bleiben, obwohl das Album für Benutzer
freigegeben oder öffentlich ist. Ohne diese Einschränkung erbt er die
Album-Leserechte. Öffentlich bedeutet ohne Login und ohne Freigabetoken;
eine schwer erratbare Webadresse ersetzt keinen Zugriffsschutz.

### Blog-Freigabelinks und Bildzugriff

- Bestehende Blog-Freigabelinks bleiben als zusätzliche, gezielte Lesefreigabe
  erhalten, auch bei einem privaten Album oder einem privat gehaltenen Blog.
  Sie sind weiterhin widerrufbar und optional zeitlich begrenzt.
- Ein gültiger Link erlaubt nur den aktuellen gespeicherten Bericht und die
  für seine Darstellung erforderlichen, zugehörigen Ressourcen. Er öffnet
  weder die Albumgalerie noch andere Touren, Blogs oder beliebige Asset-IDs.
  Ein Tourverweis im Blog gewährt keinen allgemeinen Zugriff auf die Tour;
  eingebettete Ressourcen müssen auf die Berichtsdarstellung begrenzt sein.
- Widerruf beendet den Zugriff über diesen Link. Unabhängig davon können
  Albumrechte oder eine öffentliche Sichtbarkeit weiterhin Lesen erlauben.
  Der globale Schalter für Teilen sperrt Blog-Freigabelinks weiterhin; er
  ersetzt nicht die ausdrückliche Album-Sichtbarkeit.
- Mapper-Freigaben und Immich-Freigaben bleiben getrennt. Bei einer
  Mapper-Freigabe beschafft das Backend erlaubte Bilder mit dem Key des
  Album-Eigentümers, ohne diesen an Besucher weiterzugeben. Empfänger brauchen
  dafür keine eigene Immich-Freigabe und keinen eigenen Key für dieses Album.
- Öffentliches Veröffentlichen kann in Immich private Fotos im Mapper
  öffentlich zugänglich machen. Dies erfordert eine ausdrückliche Bestätigung
  durch den Eigentümer; Immich-Rechte werden dabei nicht verändert.

### Durchsetzung, Migration und Abnahme

Alle Rechte werden serverseitig geprüft, einschließlich lesender GET-/HEAD-
Anfragen, Albumlisten, direkter Album-/Tour-/Berichts-URLs, Kartenmarker,
Kommentare, Bild-Proxys, Downloads und lokaler Upload-Dateien. Ausgeblendete
Bedienelemente oder bekannte IDs sind kein Schutz. Die allgemeinen Medien-
routen dürfen private Inhalte nicht an den Berechtigungsprüfungen vorbei
ausliefern. Rechteänderungen müssen auch bei erneuten Ressourcenabrufen greifen.

Bestehende Mapper-Inhalte und der bisherige globale Immich-Key werden einem
initialen Administratorkonto zugeordnet. Bestehende Alben starten privat und
gehören diesem Konto; sie werden nicht automatisch veröffentlicht. IDs,
Touren, Kommentare, Upload-Referenzen und bestehende Blog-Freigabelinks bleiben
erhalten. Eine vollständige Sicherung des Datenvolumes vor dem Update ist
erforderlich.

Der Datenverschlüsselungsschlüssel liegt in `DATA_DIR/key-encryption.key` und
wird in Backups mitgesichert, damit persönliche Immich-Keys nach einem Restore
weiter entschlüsselt werden können. Das vollständige Backup wird zusätzlich mit
`BACKUP_PASSPHRASE` verschlüsselt. Im Compose-Beispiel wird diese Passphrase als
Docker Secret unter `/run/secrets/backup_passphrase` bereitgestellt; Restore
fragt sie erneut ab.

Die Abnahme muss mindestens zwei lokale Konten mit getrennten Keys, private
Album- und Dateizugriffe, reine Benutzer-Lesefreigaben samt Entzug,
öffentliche Alben ohne Login, private Berichte in öffentlichen Alben,
begrenzte Blog-Links samt Ablauf/Widerruf sowie Migration und Sicherungs-
Wiederherstellung abdecken. Direkte Fremd-IDs dürfen keinen Zugriff eröffnen.

## Komponenten

### Fastify-Backend

- Node.js 26 LTS und TypeScript.
- Liefert die SPA und die `/api/`-Routen auf demselben Origin aus.
- Liest Immich-Alben und Assets über die Immich-API; der API-Key wird niemals
  an den Browser ausgegeben.
- Verwaltet Tour-Zusatzdaten, Kommentare und Uploads.
- Speichert Konfiguration, Datenbank und Uploads unter `/data`.

### SvelteKit-Frontend

- Eigenständige Oberfläche mit Deep-Link aus Immich; kein Patch/Fork des
  Immich-Webclients.
- Zeigt Immich-Alben sowie Formulare und Tourdetails.
- Leaflet mit `leaflet-gpx` stellt einen vorhandenen GPX-Track dar.
- Komoot-Link und GPX-Datei sind alternative oder kombinierbare Eingaben.
  Ohne GPX wird der Komoot-Link angezeigt; optionale Bilder dienen als Vorschau.

### Konfiguration und Persistenz

Die gemeinsame Immich-Serveradresse kann über `/data/config.json` und
Umgebungsvariablen konfiguriert werden. Umgebungsvariablen haben Vorrang. Beim
ersten Start wird `IMMICH_API_KEY` in das initiale Administratorkonto importiert
und aus `config.json` entfernt. Für eine neue Instanz sind
`INITIAL_ADMIN_USERNAME` und ein mindestens 12 Zeichen langes
`INITIAL_ADMIN_PASSWORD` erforderlich. Die mindestens 16 Zeichen lange
`BACKUP_PASSPHRASE` wird bevorzugt als Compose Secret eingelesen.

Vorgesehene Konfigurationswerte:

- `IMMICH_API_URL`
- `IMMICH_API_KEY` (nur für die Übernahme eines vorhandenen globalen Keys)
- `INITIAL_ADMIN_USERNAME`
- `INITIAL_ADMIN_PASSWORD`
- `BACKUP_PASSPHRASE_FILE`
- `DATA_DIR`
- `BACKUP_DIR`
- `CONFIG_FILE`
- `PORT`

### Einstellungen und Sicherungsdienst

`app_settings` speichert validierte Einstellungen als JSON: Teilen aktiv,
Komoot-Standardansicht, Backup-Modus, Intervalltage und Aufbewahrungsanzahl.
Die öffentliche Konfiguration gibt ausschließlich die zwei Anzeigeoptionen
aus, niemals Sicherungspfade oder Zugangsdaten. Die Verwaltungsseite ist
nur nach Anmeldung verfügbar. Teilen wird zusätzlich serverseitig geprüft;
ein deaktivierter Schalter macht bestehende Linkschlüssel vorübergehend
unbrauchbar, widerruft sie aber nicht dauerhaft.

`BackupManager` verwendet die SQLite-Backup-API und Streaming-ZIPs mit
`yazl`/`yauzl`. Das ZIP enthält `mapper.sqlite`, `key-encryption.key`,
`uploads/...`, optional `config.json` und ein versioniertes Manifest mit
Dateigrößen und SHA-256-Prüfsummen. Das gesamte ZIP wird im Streaming-Verfahren
mit AES-256-GCM und einer aus `BACKUP_PASSPHRASE` abgeleiteten Schlüsseldatei
verschlüsselt. Sicherungen entstehen zunächst als `.partial` und werden nach
vollständigem Schreiben umbenannt. Nur danach greift die Aufbewahrung auf
eindeutig benannte Mapper-Archive im konfigurierten Sicherungsordner.

Der Scheduler prüft minütlich das letzte erfolgreiche Backup und das
Intervall; erfolgreiche schreibende Mapper-API-Anfragen markieren Änderungen.
Änderungsbackups werden um 30 Sekunden gebündelt. Die Einstellungen und der
letzte Sicherungsstatus bleiben in SQLite erhalten. Externe Dateiänderungen
und Umgebungsvariablen werden nicht überwacht. Sicherung und Import blockieren
neue Schreibvorgänge; ein laufender Schreibvorgang verhindert ihren Start.

Beim Import wird in ein temporäres Verzeichnis unter `DATA_DIR` gestreamt.
ZIP-Traversal, Links, verschlüsselte Archive, unbekannte Pfade, doppelte
Einträge und Größenüberschreitungen werden abgewiesen. Manifest, SQLite-
Integrität, Tabellenstruktur, Fremdschlüssel, Einstellungen und Upload-
Referenzen werden vor dem Austausch geprüft. Ein automatisches Sicherheits-
ZIP muss erfolgreich entstehen, bevor Daten geändert werden.

Die Datensätze werden in einer Transaktion in die laufende Datenbank
übernommen; Upload-Verzeichnis und Dateikonfiguration werden umbenannt und
ersetzt. Ein vorab geschriebenes Dateijournal und ein atomarer SQLite-
Abschlussmarker unterscheiden beim nächsten Start zwischen abgebrochenem
Austausch und bereits abgeschlossener Wiederherstellung. Im Fehlerfall vor
Commit werden Transaktion und Dateitausch zurückgenommen. Nach Commit wird
nur noch bereinigt, nicht gegen einen schon erneuerten Datenbankstand
zurückgetauscht. Nach Import werden alle Sitzungen entfernt; für die
Dateikonfiguration ist ein Container-Neustart nötig.

Grenzen: 1 GiB verschlüsselter Upload, 4 GiB entpackte Daten, 20.000
ZIP-Einträge; kompatibles aktuelles Datenbankschema erforderlich. Immich-
Originale und Container-Umgebungsvariablen sind kein Bestandteil dieser
Sicherung. `BACKUP_DIR` sollte ein separat gemounteter,
geschützter NAS-Ordner sein; weder `DATA_DIR` selbst noch `uploads` sind als
Ziel zulässig.

## Datenmodell

Tour-Zusatzdaten haben eine eigene ID und werden über die Immich-Album-ID
zugeordnet. Je Album ist höchstens eine Tour pro Datum erlaubt:

```sql
CREATE TABLE tours (
  id TEXT PRIMARY KEY,
  immich_album_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  tour_date TEXT,
  time_zone TEXT NOT NULL DEFAULT 'UTC',
  start_time TEXT,
  end_time TEXT,
  activity_type TEXT NOT NULL DEFAULT 'hike'
    CHECK(activity_type IN ('hike', 'bike')),
  komoot_link TEXT,
  gpx_file_path TEXT,
  description TEXT,
  direction TEXT,
  komoot_map_image_path TEXT,
  elevation_profile_image_path TEXT,
  distance_km REAL,
  elevation_gain_m REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX tours_album_date ON tours(immich_album_id, tour_date);
CREATE UNIQUE INDEX tours_album_undated ON tours(immich_album_id) WHERE tour_date IS NULL;

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  tour_id TEXT NOT NULL REFERENCES tours(id) ON DELETE CASCADE,
  author TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

Immich-Album- und Asset-Metadaten werden live über die Immich-API gelesen und
nicht in der Mapper-Datenbank dupliziert.

### Mehrtag-Alben und Reiseberichte

Umgesetzt sind mehrere Touren je Album, aber
höchstens eine Tour je Kalendertag innerhalb dieses Albums. Mehrere Touren am
selben Tag werden nicht benötigt. Urlaubstage ohne Tour bleiben im Album
darstellbar. Jede Tour behält eine eigene Identität; Datum und Tabs dienen
der Zuordnung und Navigation.

Die bisher eindeutige Album-Zuordnung in `tours` wird beim Start innerhalb
einer SQLite-Transaktion migriert. Bestehende IDs, Kommentare und
Dateiverweise bleiben erhalten. Vorhandene Touren erhalten zunächst kein
Datum und erscheinen als „Ohne Datum“. Das Datum kann später bewusst
zugeordnet werden. Vor dem produktiven Update das vollständige Datenvolume
sichern. Eine Tour enthält Titel, Datum, Zeitzone, optional Beginn und Ende,
GPX-Datei sowie Komoot-Link.

Bestätigt ist eine zeitbasierte Fotozuordnung. Der bearbeitbare
Tour-Zeitraum bestimmt anhand des Aufnahmezeitpunkts, welche Fotos aus dem
zugehörigen Immich-Album in der Tour erscheinen. Beispielsweise würden bei
09:00 bis 15:30 Uhr die übrigen Tagesfotos nicht zur Tour gehören, aber im
Album erhalten bleiben. Standardmäßig ist der ganze ausgewählte Kalendertag
in der gewählten Zeitzone eingeschlossen; Beginn und Ende können bei Bedarf
über Uhrzeiten eingegrenzt werden. Eine Übernahme vorhandener GPX-Zeitangaben
als Vorschlag bleibt eine noch nicht beschlossene Zusatzoption und darf
manuell gewählte Zeiten nicht ungefragt überschreiben.

Der Immich-Aufnahmezeitpunkt `fileCreatedAt` wird für den Vergleich in die
gewählte IANA-Zeitzone umgerechnet. Beginn ist inklusive, Ende exklusiv;
ohne Uhrzeiten gilt der gesamte lokale Kalendertag einschließlich seiner
Sommerzeitregeln. Zeitfenster über Mitternacht werden in dieser Version
abgewiesen. Fotos ohne verwertbaren Aufnahmezeitpunkt bleiben in der
Albumübersicht, werden jedoch keiner datierten Tour automatisch zugeordnet.
Manuelle Ausnahmen je Foto sind noch nicht umgesetzt.

Die Übersicht zeigt alle Albumfotos. Datums-Tabs wählen eine Tour; Galerie
und Kartenmarker verwenden denselben Zeitfilter. Bei genau einer Tour wird
diese automatisch ausgewählt und der zusätzliche Übersichts-Tab ausgeblendet;
auch ein alter Übersichts-Link öffnet dann direkt diese Tour. Bei mehreren
Touren bleibt die Übersicht verfügbar. Das Backend liest dafür
bei Bedarf alle Metadatenseiten des Albums und filtert vor der Ausgabe der
Fotoseiten mit je 48 Einträgen. Der ungefilterte Albumzugriff bleibt paginiert.
Immich-Assets werden nicht verändert. GPX, Kartenbilder und Kommentare
gehören jeweils zur ausgewählten Tour. Tour-Deep-Links verwenden
`/?album=<Album-ID>&tour=<Tour-ID>`, eine explizite Übersicht
`/?album=<Album-ID>&view=overview`.

Ein Reisebericht verbindet auf Albumebene Titel, Einleitung und sortierte
Kapitel aus Datum, Text, ausgewählten Immich-Fotos mit Bildunterschriften
und optionalem Tourverweis. Kapitel und Fotos lassen sich unabhängig
sortieren und entfernen. Fotos werden nur referenziert, nicht kopiert oder
in andere Immich-Alben verschoben. Die Editoransicht ist von der
Lesevorschau getrennt. Texte werden als Klartext mit erhaltenen Absätzen
gerendert, niemals als ungeprüftes HTML.

```sql
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  immich_album_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  introduction TEXT NOT NULL DEFAULT '',
  chapters_json TEXT NOT NULL DEFAULT '[]',
  is_private INTEGER NOT NULL DEFAULT 0 CHECK(is_private IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
```

Die Reihenfolge der validierten Kapitel und Fotos wird im JSON-Dokument
gespeichert. Jede Kapitel-ID ist innerhalb des Berichts eindeutig. Beim
Speichern werden Tour- und Fotozugehörigkeit zum Album serverseitig geprüft;
dafür werden erforderlichenfalls alle Immich-Metadatenseiten gelesen.
Berichte erben die Albumleserechte, sofern der Eigentümer sie nicht ausdrücklich
privat setzt. Bestehende Berichte werden bei der Migration nicht privat
geschaltet. Schreiben erfordert die Eigentümersitzung. Antworten verwenden
`Cache-Control: no-store`. „Reisebericht“ steht in der Albumauswahl vor
„Touren“ und ist die Standardansicht; direkte Tour- und Übersichtslinks
bleiben erhalten. Die Leseansicht ist auch für angemeldete Besucher zunächst
aktiv, Bearbeitungswerkzeuge erscheinen nur nach Anmeldung.

Neue Berichte senden Revision 0, vorhandene ihre zuletzt geladene Revision.
Eine erfolgreiche Speicherung erhöht die Version atomar. Eine veraltete
Bearbeitung erhält HTTP 409; der Editor behält den lokalen Entwurf und bietet
ein bewusstes Neuladen an. Eigene Navigationsaktionen fragen bei ungespeicherten
Änderungen nach, und ein `beforeunload`-Handler schützt beim Verlassen der Seite.
Während des Speicherns sind diese Navigationsaktionen gesperrt.

Grenzen der ersten Version: höchstens 100 Kapitel, 100 Fotos je Kapitel und
500 Fotoeinträge insgesamt; der Anfragebody ist auf 1.000.000 Bytes begrenzt.
Es gibt keinen HTML-/Markdown-Editor.
Der Berichts-Deep-Link lautet
`/?album=<Album-ID>&view=report`.

### Blog-Freigabelinks

```sql
CREATE TABLE report_shares (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT
);
CREATE INDEX report_shares_report ON report_shares(report_id);
```

Erstellen, Auflisten und Widerrufen erfordern die Mapper-Sitzung. Eine
Freigabe referenziert einen bereits gespeicherten Bericht. Der zufällige
Schlüssel hat 32 Bytes Entropie und wird in SQLite ausschließlich als
SHA-256-Hash gespeichert. Der Klartext wird nur beim Erstellen zurückgegeben,
nicht in der Linkliste. Ein verlorener Link muss neu erstellt werden.

Der Browser erzeugt aus seinem Origin `/#share=<Schlüssel>`. Der Fragmentteil
wird nicht im HTTP-Anfragepfad an den Server geschickt. Der Reader sendet den
Schlüssel als `Authorization: Bearer ...` an `GET /api/shared-report`. Schlüssel
sollen weder in Logs noch in Dokumentation stehen. Die eigene Linkansicht
setzt Referrer-/Robots-Metadaten und zeigt keine Bearbeitungswerkzeuge.

Die Lese-API prüft den Hash, `revoked_at` und die optionale Ablaufzeit bei
jedem Abruf. Ungültige, abgelaufene und widerrufene Links erhalten identisch
HTTP 404. Antworten verwenden `Cache-Control: no-store`; die Link-Lese-API
setzt zusätzlich `X-Robots-Tag: noindex, nofollow`. Ein kurzlebiger HttpOnly-
Cookie erlaubt die erneute Berechtigungsprüfung für ausschließlich im Bericht
eingebettete Bilder und Tourressourcen. Geliefert wird die aktuell gespeicherte
Berichtsversion, kein eingefrorener Stand. Eine Freigabe erzeugt keinerlei
Schreibberechtigung. Widerrufen ist idempotent und prüft die Albumzugehörigkeit.

Beim Öffnen oder Neuladen eines widerrufenen Links wird der Bericht nicht
mehr angezeigt. Bereits beim Empfänger geladene oder gespeicherte Inhalte
lassen sich nicht zurückholen. Ein gültiger Link öffnet weder die Albumgalerie
noch andere Touren oder beliebige Asset-IDs. Unabhängig davon können Album-
Sichtbarkeit oder eine separate Mapper-Freigabe Lesen weiterhin erlauben.

## Benutzer und Immich-Berechtigungen

Jede Anfrage an Immich verwendet den verschlüsselten persönlichen API-Key des
Album-Eigentümers. Mapper-Sichtbarkeit verleiht keine Berechtigung in Immich;
Immich bleibt die Quelle für die serverseitig erreichbaren Alben und Fotos.
Alben, die noch keiner lokalen Identität zugeordnet sind, werden beim ersten
Zugriff vom angemeldeten Benutzer übernommen.

## Komoot-Integration

Komoot-Links können als Tourreferenz gespeichert werden. Die Anwendung
implementiert keinen Komoot-Login und speichert keine Komoot-Zugangsdaten.
Öffentlich geteilte Tourseiten sind nicht gleichbedeutend mit einem GPX-Export.
GPX-Dateien werden derzeit manuell aus Komoot exportiert und anschließend in
den Mapper hochgeladen. Eine künftige automatisierte Anmeldung sollte nur auf
Basis einer von Komoot unterstützten offiziellen Integration ergänzt werden.

Der Button „Daten aus Komoot lesen“ lädt ausschließlich die öffentliche
Tourseite von `www.komoot.de` oder `www.komoot.com` serverseitig und zeigt
erkannte Tourart, Distanz und Beschreibung zunächst als Vorschlag an. Nutzer
übernehmen die Werte bewusst; der Import speichert nicht automatisch. Karte und
Höhenprofil werden über den offiziellen öffentlichen Komoot-Embed direkt von
Komoot angezeigt und nicht als Bilddateien kopiert. Für die Anzeige wird eine
validierte Tour-ID und, wenn vorhanden, der Freigabe-Token des öffentlichen
Links verwendet. Weiterleitungen werden begrenzt und auf die erlaubten
Komoot-Hosts geprüft; Zugangsdaten/Cookies werden nicht gesendet. Auf Wunsch
rendert das Backend den öffentlichen Embed mit Chromium und speichert Karte und
Höhenprofil als getrennte PNG-Dateien unter `DATA_DIR/uploads`. Das Docker-Image
enthält Chromium dafür. Die UI kann zwischen dem Embed und den lokalen Bildern
wechseln; das lokale Bild ist eine Momentaufnahme, keine live aktualisierte
Komoot-Ansicht.

Chromium navigiert direkt zum Embed, damit Komoot auf normalen Web-Speicher
zugreifen kann. Im GPU-losen Alpine-Container ermöglichen das Paket
`chromium-swiftshader` und explizite Software-WebGL-Startoptionen die Karte.
Die Aufnahme wartet bis zu 60 Sekunden je Warteoperation auf das endgültige
Komoot-Karten-Canvas statt auf das zuerst sichtbare Relief-Canvas. Sie hängt
nicht von globaler Netzwerkinaktivität ab; die Ressourcen-Allowlist bleibt
aktiv. Karte und Höhenprofil wurden im frisch gebauten Docker-Image über den
regulären Screenshot-Endpunkt erfolgreich aufgenommen und gespeichert.

## API-Skizze

| Methode | Pfad | Zweck |
|---|---|---|
| `GET` | `/api/albums` | Immich-Alben mit lokalem Katalog verbinden; `available` nur für eigene Einträge bei erfolgreich validiertem persönlichem Live-Katalog setzen |
| `GET` | `/api/albums/:albumId` | Album inklusive Assets abrufen |
| `GET` | `/api/albums/:albumId/tours` | Touren des Albums auflisten |
| `DELETE` | `/api/albums/:albumId/mapper-data` | Lokale Album-Zusatzdaten als Eigentümer mit `confirm: true` löschen; optional mit `forgetAlbum: true` auch lokale Albumregistrierung und Mapper-Freigaben transaktional entfernen, ohne Immich-Aufruf |
| `POST` | `/api/albums/:albumId/tours` | Tour mit Datum und Zeitzone anlegen |
| `GET` | `/api/albums/:albumId/report` | Gespeicherten Bericht mit Album-/Berichtsrechten lesen |
| `PUT` | `/api/albums/:albumId/report` | Validierten Bericht mit Versionsprüfung speichern |
| `GET` | `/api/albums/:albumId/report/shares` | Linkmetadaten lesen; Anmeldung erforderlich |
| `POST` | `/api/albums/:albumId/report/shares` | Freigabelink erstellen; Schlüssel einmalig ausgeben |
| `POST` | `/api/albums/:albumId/report/shares/:shareId/revoke` | Link innerhalb seines Albums widerrufen |
| `GET` | `/api/shared-report` | Aktuellen Bericht für einen gültigen Bearer-Linkschlüssel lesen |
| `GET`/`PUT` | `/api/settings` | Einstellungen lesen/speichern; Anmeldung erforderlich |
| `GET`/`POST` | `/api/backups` | Backups auflisten/manuell erstellen; Anmeldung erforderlich |
| `GET` | `/api/backups/:name` | ZIP herunterladen; Anmeldung erforderlich |
| `POST` | `/api/backups/restore` | ZIP geprüft importieren; Anmeldung erforderlich |
| `GET` | `/api/albums/:albumId/assets` | Fotoseite; optional nach `tourId` filtern |
| `GET` | `/api/albums/:albumId/map-markers` | Foto-Standorte; optional nach `tourId` filtern |
| `GET` | `/api/assets/:assetId/thumbnail` | Immich-Vorschaubild serverseitig abrufen |
| `GET` | `/api/tours/:albumId` | Tour-Zusatzdaten lesen |
| `PUT` | `/api/tours/:albumId` | Tourart und Tour-Zusatzdaten anlegen/ändern |
| `POST` | `/api/komoot/preview` | Öffentlich sichtbare Komoot-Metadaten als Vorschau lesen |
| `POST` | `/api/tours/:albumId/komoot-screenshots` | Öffentliche Komoot-Karte und Höhenprofil lokal als PNG aufnehmen |
| `POST` | `/api/tours/:albumId/gpx` | GPX-Datei hochladen |
| `GET` | `/api/tours/:albumId/gpx` | GPX-Datei für die Karte ausliefern |
| `POST` | `/api/tours/:albumId/images/:kind` | Komoot-Karte oder Höhenprofil hochladen |
| `GET` | `/api/tours/:albumId/images/:kind` | Hochgeladenes Bild ausliefern |
| `GET`/`POST` | `/api/tours/:albumId/comments` | Kommentare lesen/hinzufügen |
| `GET` | `/api/auth/session` | Anmeldestatus abrufen |
| `POST` | `/api/auth/login` | Mit lokalem Benutzerkonto anmelden |
| `POST` | `/api/auth/logout` | Abmelden |
| `GET` | `/api/users/selectable` | Konten für Albumfreigaben auswählen |
| `GET`/`PUT` | `/api/albums/:albumId/access` | Albumfreigaben verwalten; nur Eigentümer |
| `GET` | `/api/admin/albums` | Mapper-Alben und Eigentümer für Administratoren auflisten |
| `PUT` | `/api/admin/albums/:albumId/owner` | Album-Eigentum auf ein Konto mit Immich-Key übertragen |

Tour-Ressourcen unterstützen `?tourId=<Tour-ID>`. Die ID wird stets zusammen
mit der Album-ID geprüft; eine fremde oder unbekannte Tour liefert 404.
Ohne ID bleiben alte Album-URLs kompatibel: eine undatierte Tour hat Vorrang,
ansonsten wird die früheste datierte Tour verwendet.

Der API-Key wird nur serverseitig an Immich gesendet. Schreibende API-Routen
erfordern eine Sitzung; Albuminhalte zusätzlich die Eigentümerberechtigung.
Eine erfolgreiche Anmeldung setzt ein HttpOnly-/SameSite-Session-Cookie;
Sitzungen laufen nach 12 Stunden ab oder werden beim Neustart des Containers
verworfen.

Bodylose Anfragen wie `POST /api/auth/logout` senden keinen JSON-Inhaltstyp.
Der Frontend-Client setzt `application/json` nur bei einem vorhandenen,
nicht leeren JSON-Body; bei `FormData` bestimmt der Browser den
Multipart-Inhaltstyp einschließlich Boundary.

Die Tourart ist `hike` (Wanderung) oder `bike` (Fahrradtour). Vorhandene
SQLite-Datenbanken werden beim Start migriert; bestehende Touren erhalten den
Standardwert `hike`.

## Compose-Einbindung

Ein einzelner Service wird zur vorhandenen Immich-Compose-Datei hinzugefügt.
Er nutzt das Immich-Docker-Netzwerk für den Zugriff auf die Immich-API und
ein Host-Verzeichnis für persistente Daten. Siehe `docker-compose.example.yml`
und `README.md`.

## Erweiterung: Alben und Ordner verwalten

Der Album Mover und die Folder Album Creator UI sind eine Erweiterung dieses
Mappers, kein separates Produkt und kein zusätzlicher Webdienst. Sie verwenden
die vorhandene Fastify-API, SvelteKit-Oberfläche, lokale Anmeldung, Rollen,
persönlichen Immich-API-Keys und den bestehenden Docker-Service. Bestehende
Touren, Berichte, Freigaben und Albumrechte bleiben davon unberührt. Ein
Zugriff auf den Docker-Socket ist nicht vorgesehen.

### Oberfläche und Berechtigungen

Die Funktionen werden als klar abgegrenzter Bereich „Alben organisieren“ in
die bestehende Oberfläche eingebettet. „Alben verschieben“ bleibt im
geöffneten Album neben Reisebericht und Touren unter „Ordnerorganisation“
erreichbar. „Ordner zu Alben“ wird gemäß Betreiberentscheidung vom
01.12.2026 als eigenständiger Admin-Bereich direkt vom Hauptbildschirm
(Albumübersicht) aus geöffnet und dort konfiguriert. Dafür muss kein Album
geöffnet oder ausgewählt sein; die Konfiguration hängt nicht am aktuell
angezeigten Album. Ein Hinweis oder Querverweis in der Albumansicht darf
den eigenständigen Einstieg nicht ersetzen.
Der Creator-Bereich erhält eigene Eingaben für Quellordner, Filter,
Albumbenennung und validierte Profile sowie seine eigene Vorprüfung,
Vorschau und Laufanzeige. „Backups und Wiederherstellung“ bleiben als
gemeinsame Admin-Funktion erreichbar. Der Verbindungsstatus ist instanzweit
und nicht auf ein geöffnetes Album beschränkt.
Vorhandene Navigation, Formulare, Statusmeldungen und Bestätigungsdialoge
werden weiterverwendet; ein neues Login oder ein zweites Rollenmodell wird
nicht eingeführt.

Lokal umgesetzt ist der eigene Admin-Einstieg `/?view=folder-albums` mit
persönlicher Profilkonfiguration. GET und PUT auf
`/api/admin/album-organization/creator-profiles` verwenden bestehende Session-
und Adminprüfungen, `no-store` und eine serverseitig bestimmte Kontobindung.
Eine verschlüsselte Profilkollektion je Konto liegt in
`organization_creator_profiles`; Umschlag und Datenbankzeile binden Konto und
Revision. Ein SQLite-`BEGIN IMMEDIATE` mit `expectedRevision` verhindert
verlorene parallele Änderungen. Defekte gespeicherte Profile blockieren
Lesen und Überschreiben, statt still auf eine leere Konfiguration zu fallen.
PUT beteiligt sich an Backup-Schreibsperre, Änderungsverfolgung und
Operationssperre. ZIP-Restore validiert Profile mit dem restaurierten Key vor
Änderungen am aktuellen Zustand; ältere Sicherungen ohne die Tabelle bleiben
importierbar.

Bis zu 20 Profile je Konto, zehn Quellordner je Profil und 128 KiB für die
gesamte Profilkollektion. Profile enthalten nur ID, Name, Root-/Segmentauswahl,
Albumebenen, Trennzeichen und `includeAssignedAssets`. Zusätzliche Felder,
Secrets oder ausführbare Modi werden nicht akzeptiert. Import erzeugt eine
ungespeicherte Kopie, keine Aktualisierung anhand fremder IDs. Rootauswahl
prüft konfigurierte IDs und logische Überschneidungen innerhalb einer Root,
noch keine physische Identität über mehrere Roots. Speichern greift weder
auf Immich noch auf Quelldateien zu und ist ausdrücklich kein Nachweis der
späteren Ausführbarkeit. Filter/Regex/`.albumprops` sind nicht als
Profilparameter integriert.

Die UI verwendet die separate native Vorschau und den bestätigten CREATE-Lauf.
Der Originalprozess kommuniziert ausschließlich über einen lokalen Proxy mit
kurzlebigem Schlüssel; der persönliche Immich-Key bleibt beim Mapper. Der Proxy
prüft Eigentümer, Library und segmentgenaue Pfadgrenzen, vergleicht vor
Schreibaufrufen die ursprüngliche Albumliste und journalisiert Schreibabsichten
und Ergebnisse in `creator_native_runs` und `creator_native_steps`. Vor jedem
Schreibaufruf werden Session, Adminrolle, Profilrevision, Key und Operationsstatus
erneut geprüft. Die Vorschau ist zehn Minuten gültig und bindet keine exakten
Asset-IDs. Bei Fehler oder Neustart bleibt die Sperre zur manuellen Prüfung
bestehen; automatische Recovery oder Freigabe möglicher Teilergebnisse sind
nicht implementiert.

`GET /api/admin/album-organization/creator-native-recovery` bietet
Administratoren eine ausschließlich lokale Journaldiagnose des gesperrten
Creator-Laufs: geplante Albumnamen, Anzahl begonnener/unbestätigter
Schreibaufrufe und letzter Aufruf. Der ausdrücklich bestätigte
`POST .../creator-native-recovery/close-empty` beendet nur einen
`recovery_required`-Creator mit exakt passender Vorgangs-ID, ohne jeglichen
nativen Schreibschritt oder andere Ausführungs-/Sicherungsjournale.
Prüfung, Administratorprotokoll in `creator_native_empty_closures` und
Zustandswechsel erfolgen in einer `BEGIN IMMEDIATE`-Transaktion.
`rolled_back` bedeutet hier unveränderten Ausgangsbestand, nicht ausgeführte
Kompensation; sämtliche ursprünglichen Journalzeilen bleiben erhalten.
Der eng begrenzte Endpunkt passiert das allgemeine Organisationsschloss,
nicht aber Authentifizierung, Adminprüfung, Schreib-/Backupkoordination
oder Restore-Sperre. Er ruft keine Immich-API auf. Bereits ein einziger
begonnener Schreibschritt verhindert diese Freigabe unabhängig von dessen
Bestätigungsstatus; Move- und laufende Creator-Vorgänge sind ausgeschlossen.

Die separate, ebenfalls admin-only Prüfung
`POST .../creator-native-recovery/check-missing-album` lässt genau einen
unbestätigten `POST /api/albums` mit ausschließlich `{albumName}` und ohne
andere Schritte/Ausführungs-/Sicherungsjournale zu. Sie liest mit dem aktuellen
Mapper-Key `users/me` und das sichtbare Albuminventar; NFC-gleiche Namen blockieren.
`POST .../creator-native-recovery/close-missing-album` verlangt zusätzlich die
geprüfte `expectedOwnerId` und `confirmSameAccount=true`: Das historische
Creator-Journal enthält noch keine Immich-Kontokennung, daher ist die
ausdrückliche Bestätigung der Kontinuität unverzichtbar. Vor dem Abschluss
werden die lesenden Immich-Prüfungen wiederholt und Session, Adminrolle,
Key und exakter Schreibschritt erneut geprüft. Bei Abwesenheit des Zielalbums
werden Schritt-ID, Albumname, Immich-Konto, Administrator und Prüfzeit
in `creator_native_missing_album_closures` protokolliert und der Vorgang
transaktional als `rolled_back` beendet. Der ursprüngliche Schritt bleibt
unbestätigt; es wird kein erfolgreicher Write erfunden. Auch dieser
Abschluss unterliegt Backup-/Schreibkoordination und Restore-Sperre.
Weder Prüfung noch Abschluss schreiben in Immich.

Daneben bietet die UI standardmäßig einen einfachen Einzelordner-Modus über
dieselben Vorschau-/Run-Routen: Das zusätzliche boolesche `includeSubfolders`
in der Vorschauanfrage wählt diesen Modus aus. Die UI setzt es standardmäßig
auf `false`; `true` fasst Unterordner in einem einzigen Album zusammen.
Die Auswahl muss genau einen Quellordner enthalten. Die
Immich-Suche begrenzt Bibliothek, Pfadpräfix und bei direkter Auswahl auch die
Verzeichnistiefe serverseitig. Bei Neuanlage ist der Albumname der Ordnername;
vorhandene namensgleiche Alben blockieren statt automatisch ergänzt zu werden.
Dieser Pfad verwendet die Immich-API ohne Python-Aufruf. Die kurzlebige
Vorschau bindet Umfang und Asset-IDs. Vor Reservierung wird die Auswahl erneut
verglichen, vor jeder Zuordnung werden Assetpfade, Eigentümer, Library und
bestätigter Albumstatus erneut geprüft. Schreibabsichten und bestätigte Antworten
verwenden das bestehende `creator_native_*`-Journal; abschließend werden sämtliche
Mitgliedschaftsseiten und der bestätigte Albumstatus erneut gelesen.
Ein öffentlicher Freigabelink wird nicht angelegt. Der erweiterte Originalmodus
bleibt bei Anfragen ohne `includeSubfolders` unverändert.
Der geführte Einzelordner-Ablauf kann die Auswahl als validiertes `profile`
direkt an die Vorschau senden; eine gespeicherte Konfiguration ist nicht nötig.
Die laufzeitgebundene Vorschau speichert diesen unveränderlichen Entwurf samt
Profilhash, User, Keyhash und zehnminütiger Gültigkeit. Ein solcher Lauf nimmt
ausdrücklich nur `{previewId}` an; gespeicherte Originalprofile behalten ihre
revisionsgebundene Anfrage. Session, Adminrolle und Key werden weiterhin vor
Schreibaufrufen geprüft. Die Vorschau bindet alle Asset-IDs.

Nur für neue Einzelordner-Alben akzeptiert die Vorschau zusätzlich `albumUsers`
als eindeutige `{userId, role}`-Paare mit `viewer` oder `editor`, niemals `owner`.
`GET .../folder-album-users` liest mit dem persönlichen Key `users/me` und `users`,
liefert nur ID/Name ohne das eigene Konto und prüft anschließend die Mapper-Identität.
Die ausgewählten Konten werden gegen diese Liste geprüft; die gecachte Vorschau
bindet IDs, Rechte und Anzeigenamen. Vor Reservierung werden Konten und Plan erneut
gelesen; verschwundene Empfänger blockieren vor der Albumanlage.
Der journalisierte `POST /albums` enthält die ausdrücklich bestätigten
`albumUsers`; gemäß den Verträgen von Immich 3.3.5 und 3.4.2 genügt dafür
`album.create`, es gibt keinen nachträglichen Freigabeaufruf. Eigentümer,
vollständige Mitglieder-/Rollenmenge und fehlender öffentlicher Link werden
bei der Anlage, vor Bild-Batches und nach Abschluss geprüft. Abweichungen
bleiben Recovery-Fälle, niemals Erfolg oder automatische Rücknahme.
Mitglieder können bereits während des Befüllens auf das Album zugreifen.
Freigaben sind nicht Teil gespeicherter Profile; geteilte Alben werden weiterhin
nicht als Aktualisierungsziele angeboten. Bestehende Alben und Original-Creator
akzeptieren diese neue Mitgliederauswahl nicht.

Das optionale Profilfeld `folderAlbum` enthält `includeSubfolders` und bei
bestehendem Ziel dessen `albumId`, bei zusätzlicher Quelle deren
`sourceConnectionId`. Alte verschlüsselte Schema-1-Profile ohne
dieses Feld bleiben unverändert lesbar. `GET .../folder-album-targets` bietet
nur eigene private Zielalben an; eine Namensgleichheit bindet kein Ziel.
Bei gewählter ID werden Eigentümer und Privatheit sowie sämtliche sichtbaren
Mitgliedschaftsseiten gelesen. Die Vorschau zeigt die Differenz zur Ordnerauswahl.
Vor Reservierung werden Quell- und Zielbestand erneut verglichen. Der Lauf
schreibt ausschließlich fehlende Zuordnungen per PUT, niemals DELETE, PATCH
oder eine neue Albumanlage. Bereits vorhandene, auch manuelle Zuordnungen
bleiben erhalten; das abschließende Lesen verlangt sämtliche bisherigen und
hinzugefügten IDs, toleriert aber zusätzliche parallele Zuordnungen.
Ohne neue Bilder wird kein Vorgang reserviert. Quell- und Zielprüfung bleiben
auf 100000 Assets begrenzt. Nach erfolgreicher Anlage liefert der Server die
konkrete Album-ID zurück; optionales Merken erfolgt anschließend separat.
Ein Fehler beim Merken wird ausdrücklich als Konfigurationsfehler nach
erfolgreicher Albumänderung angezeigt und löst keine Wiederholung aus.
Der einfache Modus erlaubt exakt Immich 3.3.5 und 3.4.2 ohne Prerelease;
Original-Creator und Move-Prüfungen behalten ihre bisherige Versionsgrenze.
Zusätzliche Quellverbindungen sind nur für den Einzelordner-Modus mit
Immich 3.4.2 freigegeben. Dessen `AssetRead`- und `AssetShare`-Prüfung
erlaubt eigene, per Album oder per Partnerschaft freigegebene Bilder;
3.3.5 erlaubt bei `AssetShare` keine reine Albumfreigabe. Die engere
Versionsfreigabe verhindert einen scheinbar erfolgreichen Lesecheck vor
einem unzulässigen Write.
`organization_creator_connections` enthält pro Mapper-User höchstens acht
benannte Verbindungen mit AES-verschlüsseltem, an User und Verbindungs-ID
gebundenem Schema-1-Payload. Die Admin-Routen `GET/POST .../creator-connections`
und `DELETE .../creator-connections/:id` liefern keine Keys zurück.
Quell-Key-Rechte sind `user.read`, `asset.read` und `folder.read`.
Ordnerbrowser und Profilspeicherung prüfen die Identität mit dem ausdrücklich
gewählten Quell-Key. Immich 3.4.2 beschränkt `GET /libraries` auf Administratoren;
der Katalog wird deshalb immer mit dem persönlichen Key samt `library.read`
gelesen und auf den bestätigten Quelleigentümer begrenzt. Der Quell-Key
benötigt keine Administratorrolle. Es gibt keinen automatischen Key-Fallback,
keine Verbindungssuche oder Zusammenführung. Bei Leseanfragen werden beide
Credentials nach den Netzwerkaufrufen erneut geprüft.
Die Vorschau bindet beide Keyhashes und die aufgelösten Quellroots.
Zielkonto und Zielalbum werden ausschließlich mit dem persönlichen Key geprüft;
die Quell- und Zieleigentümer sind getrennt. Bei zusätzlicher Quelle prüft der
Ziel-Key vor der Vorschau und erneut vor Reservierung sämtliche ausgewählten
Assets per ID. Die geprüfte Sichtbarkeit schließt gesperrte Assets aus.
Jeder Mutationsschritt prüft weiterhin beide gespeicherten Credentials.
Entfernte oder geänderte Keys machen die Vorschau ungültig.
Gespeicherte Auswahlen mit Verbindungs-ID verhindern deren Löschung,
bis diese Auswahlen ausdrücklich entfernt wurden; keine verwaisten Profile.
Quell-Keys werden niemals für Album-Mutationen benutzt; weder Rechte noch
Besitz oder Dateien werden übertragen. Die neue Tabelle nimmt an
Backup/Restore, Payload-Prüfung, User-Cascade und Schreibsperren teil;
ältere Sicherungen ohne die Tabelle bleiben wiederherstellbar.
Normales GPX-Mapping und Original-Creator bleiben beim persönlichen Key.
Der Explorer zeigt Bibliotheken in einer Seitenleiste und Unterordner als
selektierbare Zeilen; Navigation über Doppelklick, Enter, Öffnen und Breadcrumbs
bleibt von der ausdrücklichen Ordnerübernahme getrennt. Quellwechsel verwerfen
laufende Browserantworten und frühere Vorschauen; mobile Darstellung stapelt
Seitenleiste und Ordnerliste.
Der einfache Modus benötigt `albumAsset.create` und das von Immich für Assetzuordnungen
verlangte `asset.share`, beim Anlegen zusätzlich `album.create`. Die Eigentümerprüfung beider
Creator-Pfade verwendet die eindeutige `albumUsers`-Rolle `owner`
mit `user.id`: Die offiziellen Albumantworten beider Versionen enthalten
kein `ownerId`. Fehlende, mehrdeutige oder widersprüchliche Eigentümer blockieren.

Für den späteren CREATE-Schreibpfad besteht zusätzlich ein interner,
injizierbarer Runner mit eigenem Journal in derselben separaten
`organization-operations.sqlite` (`creator_runs`, `creator_events`).
Er ist nicht an eine öffentliche Ausführungsroute oder einen produktiven
Immich-Treiber angeschlossen. Die Vorschau bleibt strikt lesend.
Der interne Plan bindet Operation, Vorschauhash, Profil-ID/-Revision,
Immich-Eigentümer, eindeutige Albumziele und vollständige Vorher-/Zusatz-
Assetlisten; öffentliche Vorschauzähler sind kein ausführbarer Plan.
Zunächst höchstens 100 Albumziele, insgesamt 1000 bestehende und 1000
zusätzliche Mitgliedschaften, 256 KiB pro Eintrag und 502 Ereignisse.

Vor jeder Albumanlage wird `create_intent` dauerhaft geschrieben, danach
die zurückgegebene UUID als `create_recorded`. Erst eine erneute exakte
Eigentümer-/Namens-/Mitgliedschaftsprüfung bestätigt das Album.
Zuordnungen haben eigene `add_intent`-/`add_verified`-Phasen mit exaktem
Vorher-/Nachherbestand. Abschließend werden alle Zielalben erneut gelesen;
`final_verified` und Operationsabschluss werden atomar gespeichert.
CAS-Revisionen verhindern konkurrierende Journalfortschreibung.
Der generische Abschluss-/Rollbackpfad darf Creator-Journale nicht umgehen.

Unklare Schreibausgänge bleiben ungelöst: weder erneute Anlage aufgrund
eines Timeouts noch Suche nach dem ersten gleichnamigen Album, automatische
Assetentfernung oder Albumlöschung. Fehler setzen die globale
Operationssperre auf Recovery; schlägt die Fehlerjournalisierung fehl,
wird die Recovery-Markierung separat versucht und der Mehrfachfehler
explizit weitergegeben. Der Server markiert unterbrochene laufende
Creator-Operationen beim Start als `recovery_required`, ohne API-Schreibaufruf.
Mapper-Restore überschreibt das separate Journal nicht und bleibt bei
offener Operation gesperrt.

Die bestehende Admin-Statusroute liefert ausschließlich begrenzte Creator-
Zähler, die offene Phase, feste Fehlercodes und
`automaticRecoveryAllowed: false`, keine Album-/Assetkennungen oder
Profilinhalte. Gemeinsame Anzeige in „Ordner zu Alben“, Albumorganisation
und Einstellungen; eine fehlgeschlagene oder ungültige Statusprüfung
sperrt die neue Vorschau im Creator-Bereich. Ein vollständiger Zähler ist
keine aktuelle Immich-Prüfung oder Recoveryfreigabe.
Eine explizite, evidenzbasierte Recovery-/Kompensationsfreigabe fehlt weiterhin.
Der interne Runner und der native Creator-Lauf sind verschiedene Pfade;
ihre Tests beweisen keine atomaren Immich-API-Änderungen unter konkurrierenden
Fremdschreibzugriffen.

`POST /api/admin/album-organization/creator-preview` berechnet ausdrücklich
nur lesend eine CREATE-Momentaufnahme. Die Anfrage enthält ausschließlich
Profil-ID und erwartete Kollektionsrevision; Profil und persönlicher Key
werden serverseitig aus dem angemeldeten Konto gelesen. Kein freies
Profilpayload, kein Shellaufruf und keine Python-Ausführung. Die Antwort
enthält `executionAllowed: false` auch bei konfliktfreiem Ergebnis. Der
globale Backup-Hook behandelt diesen POST als Lesezugriff, nicht als
Mapper-Änderung; Restore sperrt weiterhin alle API-Zugriffe. Eine gleichzeitig
laufende Creator-Vorschau wird abgewiesen. Profilrevision, persönliche
Zugangsdaten, Adminrolle und Operationsstatus werden nach den asynchronen
Prüfungen erneut kontrolliert.

Der Collector akzeptiert ausschließlich Immich 3.3.5 und prüft `asset.read`,
`album.read`, `library.read` und `user.read` mit dem persönlichen Key.
fehlende spätere Rechte werden ausgewiesen; diese Mapper-Vorschau selbst
schaltet keinen Lauf frei. Quellpräfixe können aus den
eigenen externen Immich-Bibliotheken stammen, ohne lokale Foto-Mounts oder
Quellpfadzuordnungen. Der Creator-Ordnerbrowser liest mit dem gewählten Quell-Key
`GET /view/folder/unique-paths` (Recht `folder.read`). Immich begrenzt diese
distinct Ordnerpfade auf eigene, nicht gelöschte Timeline-Assets. Leere, nicht
indexierte und reine Archivordner sind nicht sichtbar. Der Mapper begrenzt die
Pfade segmentgenau auf den gewählten Importpfad und zeigt höchstens 1.000
direkte Unterordner ohne Teilergebnis an. Der Browser liest keine Assetseiten
und hat keine bildanzahlabhängige Grenze. Erst die Albumprüfung liest die
Assets per strukturierter Suche mit Bibliothek, segmentgenauem Ordnerpräfix,
Sichtbarkeit und Cursor; deren 100.000-Asset-Grenze bleibt bestehen.
Für bereits konfigurierte
Mapper-Roots bleibt die bijektive Root-/Immich-Pfadzuordnung verfügbar;
diese Verzeichnisse werden ohne Symlink-/Mountüberschreitung geöffnet und
vor/nach der Prüfung anhand Gerät/Inode/Mount-ID verglichen. Beide Varianten
verwenden segmentgenaue Präfixe, keine Upstream-Substringsuche. Dies beweist
weder beliebige übergreifende NAS-Aliase noch Dateiinhalte/ACLs.

Asset-Suche liest Timeline und Archiv für die Live-Photo-Verknüpfungen;
Albumzuordnungen entstehen ausschließlich für eigene Timeline-Assets in
einer eindeutigen eigenen externen Library. Partnerassets und nicht
indexierte Dateien werden nicht zugeordnet. Ohne `includeAssignedAssets`
werden nur Assets ohne bestehendes Album berücksichtigt; referenzierte
Live-Photo-Videos, Dateien direkt im Quellordner und leere Namen werden
gezählt ausgelassen. Ganze sichtbare Timeline-/Archivbestände über 1000
Assets, Zielalben über zusammen 1000 Zuordnungen und Zeitüberschreitungen
liefern keine Teilvorschau. Auswahl-, Asset-, Album-, Membership- und
Library-Antworten werden erneut gelesen und verglichen. Das ist dennoch
kein atomarer Immich-Snapshot oder Wartungslock.

Die Namensberechnung folgt der geprüften Teilmenge des
[Creator-2.0.3-Quellstands](https://github.com/Salvoxia/immich-folder-album-creator/blob/1b606bbec55316f256ade04d2d759efcd1ec81b7/immich_auto_album.py):
`-1` letzter Ordner; positive Einzelzahl erste N Ebenen; zwei aufsteigende
positive Werte zusammenhängender inklusiver Bereich. Mehrgliedrige
Altprofil-Ebenenlisten werden vor Vorschau abgewiesen, nicht still in
Upstream-Parameter umgewandelt. Gleichnamige eigene Einzelalben werden mit
ihren aktuellen Mitgliedschaften verglichen. Mehrere Quellordner pro Name,
verschiedene Unicode-Schreibweisen mit gleichem NFC-Namen, mehrere bestehende
Namensziele und fremde Eigentümer werden als Konflikte angezeigt, nie
automatisch zusammengeführt. Korrektur erfolgt durch ausdrückliche
Profil-/Benennungsänderung. Antwort und UI enthalten keine absoluten
Quellpfade, Asset-IDs oder Zugangsdaten; der Hash bindet die geprüften internen
Bestände, ist aber keine Ausführungsberechtigung. Formularänderungen,
Profilwechsel, erneute Prüfung und Fehler verwerfen alte Ergebnisse.

Nur angemeldete Mapper-Administratoren dürfen diese instanzweit wirksamen
Funktionen ausführen. Die Berechtigung wird für jede API-Anfrage erneut
serverseitig geprüft. Immich-API-Aufrufe verwenden den persönlichen Key des
angemeldeten Administrators; erforderliche Immich-Berechtigungen werden vor
dem Lauf geprüft. Immich-Keys werden weder an den Browser ausgegeben noch in
Protokollen oder Profilen gespeichert. Zugangsdaten für PostgreSQL und
Backup-Prozesse bleiben serverseitige Secrets und sind von UI-Profilen
getrennt. Normale Mapper-Benutzer sehen den Administrationsbereich nicht und
können dessen API-Routen auch nicht direkt aufrufen.

Die lesende Quell-Evidenzprüfung bietet einen getrennten, flüchtigen
Überspringworkflow. `POST .../albums/:albumId/file-evidence` akzeptiert
weiterhin keinen Body für die vollständige Prüfung. Optionaler Body:
`{expectedRevision, decisions:[{assetId, action:"skip", expectedReasons}]}`.
Höchstens 1.000 eindeutige Entscheidungen und 512 KiB, nur bekannte Gründe,
keine unbekannten Eingabefelder. Jede nicht leere Auswahl benötigt die
vorherige 64-stellige Hex-Revision. Ungültige Eingaben ergeben HTTP 400,
geänderte Evidenz oder Gründe HTTP 409. Bestehende Admin-/Key-/Schema-/
Operationsprüfungen und 120-Sekunden-/Bytegrenzen bleiben erhalten.

Der Collector bildet die Revision vor dem Fingerprinting aus Immich-Version,
Album-Markern/Metadaten, nach ID sortierten PostgreSQL-Asset-/Librarydaten
und der serverseitigen Root-/Quellpfadkonfiguration. Der Hash enthält keine
Entscheidungen und ist kein Dateiinhalts- oder atomarer Snapshotnachweis.
Ein erwarteter abweichender Stand wird vor dem Dateizugriff verweigert;
API-/DB-/Album-Rechecks prüfen weiterhin auch übersprungene Assets.
Nur geeignete Quellen und deren referenzierte Sidecars werden gelesen;
ihre bestehenden Fingerprint-, Alias- und gemeinsamen Budgetprüfungen
werden nicht abgeschwächt. Die Antwort ergänzt `revision` und `skipGroups`:
eine Partition aller blockierten/übersprungenen Assets; gültige ausgewählte
Live-Photo-Verknüpfungen bilden gemeinsame Gruppen. Eignungsanalyse erzwingt
die paarweise Entscheidung serverseitig. Gruppen und Gründe sind keine
vom Client selbst zu definierenden Ausnahmen.

Frontend-Parser prüfen Gruppenmitgliedschaften, eindeutige Gründe,
Zähler/Teilstatus und die genaue angeforderte Auswahl/Revision.
UI unterscheidet geänderte Auswahl vom letzten Prüfstand und kennzeichnet
`partial=true` ausdrücklich als ungeprüfte ausgeschlossene Quellen.
Auch `ready=true` bei vollständig übersprungener Auswahl bedeutet keine
aktive Quelle oder Move-Freigabe. Auswahlwechsel zwischen Alben, Reload
und Fehler verwerfen den Stand; verspätete Evidenzantworten werden über
Requestkennung und Albumbindung ignoriert. Keine automatische Persistenz
oder Übernahme in die Dateivorschau und keine neue Backuptabelle.
Die normale Zielvorprüfung verweigert Teil-Evidenz weiterhin.
Die separate ausdrückliche Vorschauübernahme verwendet den unten beschriebenen
versionierten Ausschlussvertrag mit Inventar-/Grundbindung und Mehralbum-Semantik;
ausgeschlossene Quellen dürfen niemals als fingerprintgeprüfte Dateien
oder als global konfliktfrei dargestellt werden.

Jeder Lauf folgt derselben UI-Abfolge: Eingaben, Vorprüfung, Vorschau,
Konfliktauflösung, ausdrückliche Bestätigung, Fortschritt und Ergebnis. Die
Vorprüfung zeigt verständlich erkannte Immich-Version, Datenbankschema,
fehlende Berechtigungen, nicht erreichbare Pfade und Backup-Status. Live-Logs
und Ergebnisse werden pro Album beziehungsweise Asset angezeigt; Secrets
werden redigiert. Bei Fehlern zeigt die Oberfläche den Journalstatus und die
verfügbare Wiederaufnahme- oder Rücksetzungsaktion statt einen Erfolg
vorzutäuschen.

### Album Mover: Planung, Konflikte und Wiederanlauf

Für die erste Version ist der Umfang gemäß Betreiberentscheidung auf
Verschieben innerhalb derselben aktiven externen Immich-Bibliothek mit
unverändertem Eigentümer beschränkt. Auch Library-Wechsel zwischen
Bibliotheken desselben Eigentümers bleiben gesperrt. Eigentümerwechsel
und die Umwandlung interner Uploads sind nicht Teil dieses Umfangs.
Die Vorprüfung muss solche Ziele ausdrücklich blockieren, nicht
stillschweigend konvertieren oder einem anderen Eigentümer zuordnen.

Die aktuelle einzelne Album-Dateivorschau wird getrennt vom Operationsjournal
als verschlüsselter, versionierter Mapper-Stand je Benutzer und Album
gespeichert. Sie enthält Immich-Pfade, Datei-Fingerprints und explizite
Überspringen-Entscheidungen, aber keine Ausführungsfreigabe.
Entscheidungen erfordern erneute Quelle-/Zielprüfungen und einen passenden
Snapshot- sowie gespeicherten Versionsstand; konkurrierende Änderungen
werden abgewiesen. Gespeicherte Vorschauen nach Neuladen oder Mapper-Restore
sind alte Momentaufnahmen. Backup und Restore übernehmen Vorschauen und
den bestehenden Verschlüsselungskey gemeinsam; ältere Sicherungen ohne
Vorschautabelle verwerfen den aktuellen Vorschau-Bestand.
Ein späterer ausführbarer Gesamtplan muss zusätzlich Mehralbum-Konflikte,
Wartung, tatsächliche Schreibprüfung, Backup und Recovery-Gates abdecken.

Explizit erneut geprüfte Quell-Ausschlüsse sind separat und optional als
`sourceExclusions: {revision, assets: [{assetId, livePhotoVideoId, reasons}]}`
snapshotgebunden gespeichert. `assets` enthält weiterhin nur echte,
fingerprintgeprüfte Originale/Sidecars. Ausschlüsse haben keine erfundenen
Dateieinträge, Größen, Hashes, Dateisystemidentitäten oder Librarynachweise.
`checksPassed` bleibt bei Teilvorschauen immer `false`; mindestens eine
geeignete Quelle ist erforderlich. Nur Preview-POST akzeptiert die gebundene
`sourceSelection`; PUT übernimmt die gespeicherten Ausschlüsse unverändert
und prüft Revision/Gründe erneut. Normale Zielvorprüfung bleibt vollprüfend.
Legacy-Vorschauen ohne optionales Feld bleiben unverändert lesbar.

Der Vergleich bildet die Vereinigung ausgeschlossener Quellen samt transitiv
ausgewählten Live-Photo-Partnern, ohne nicht ausgewählte Phantompartner.
Betroffene und lokal ausschließende Alben bleiben separat sichtbar.
Diese Quellen sind weder aktive Dateizuordnungen noch normale globale
Ziel-Skips. `confirmedSourceExclusions` und `pendingSourceExclusions` trennen
ausdrücklich bestätigte von offenen Ausschlüssen; halbe Paare sind unzulässig.
Der Kapazitätsbedarf enthält nur verbleibende echte Dateien.
Die Vergleichsgrenze von 1.000 zählt Dateizuordnungen einschließlich
Mehrfachzählungen und zusätzlich jeden ungeprüften Ausschlusseintrag.

Bei widersprüchlichen gespeicherten Quell-Auswahlen liefert die read-only
Vergleichs-API zunächst eine ausdrücklich alte Momentaufnahme mit
`sourceExclusionsRequireRefresh=true`, keine behauptete erfolgreiche
Dateineuprüfung. Direkte Zielauflösung/Planspeicherung ist dann gesperrt.
Die separate, schreibende Admin-API
`POST /api/admin/album-organization/source-exclusions` verlangt die exakten
Albumrevisionen, Vergleichskennung und Bestätigung aller aufgeführten Quellen.
Sie prüft zuerst ausschließlich Metadaten/DB-Eignung ohne Medienzugriffe,
damit auch inzwischen geheilte ausgeschlossene Quellen vor jedem Dateizugriff
verweigert werden. Danach berechnet sie Vorschauen für alle ausgewählten Alben neu und
führt anschließend zwei vollständige Vergleichsprüfdurchläufe aus.
Sämtliche Dateilesezugriffe teilen ein Bytebudget und die bestehende
120-Sekunden-Frist; das snapshotgebundene konfigurierte Limit bleibt getrennt.
Geheilte/geänderte Ausschlussgründe, neue Blocker, fehlende aktive Quellen
oder veränderte Versionen/Rollen/Keys/Operationsstände führen zum Fehler.
Erst danach ersetzt eine einzige SQLite-Transaktion alle verschlüsselten
Vorschauen mit Compare-and-Swap; ein späterer Versionskonflikt rollt auch
frühere Aktualisierungen zurück. Bestehende Zielentscheidungen werden nicht
automatisch auf neue Snapshots übertragen. Dieser Endpunkt unterliegt dem
vorhandenen Backup-Schreibschutz/Dirty-Tracking; die Medien bleiben unverändert.
Gesamtentwurf und verschlüsseltes Mapper-Backup/Restore behalten die optionalen
Ausschlüsse/Bestätigungen, validieren Zusammenfassungen erneut und bleiben
`draft`/`executionAllowed=false`.

Ein separater read-only Vergleich verbindet jetzt zwei bis zehn eigene
gespeicherte Albumvorschauen über deren erwartete Revisionen. Alle
Quellen und Ziele werden in zwei vollständigen Durchläufen unter einer
gemeinsamen Frist und einem gemeinsamen Bytebudget neu gelesen
(ausgenommen der oben beschriebenen, ausdrücklich alten Konfliktanzeige).
Das verbleibende Lesebudget ist getrennt vom unveränderten konfigurierten
Limit, das die Einzelalbum-Snapshots bindet. Höchstens 1000 Dateizuordnungen,
einschließlich Sidecars, Mehrfachzählungen und Quell-Ausschlusseinträgen. Geänderte Snapshots, Rollen,
Keys, Operationsstatus oder gespeicherte Revisionen führen zum Fehler;
es werden weder Einzelalbum-Entscheidungen noch Gesamtpläne gespeichert.
Gemeinsame Assets benötigen übereinstimmende Quellevidenz. Die vorhandene
Zuordnungsberechnung dedupliziert gleiche Immich-Zielverzeichnisse und
meldet abweichende Ziele samt betroffenen Alben. Individuell übersprungene
Assets bleiben bewusst im Vergleich; individuelle Entscheidungen werden
nicht als globale Konfliktauflösung interpretiert.

Globale Zielentscheidungen verwenden den bestehenden Zuordnungsbaustein.
Sie wählen nur ein angebotenes Ziel oder überspringen ein Konfliktasset
samt Sidecars; alle beteiligten Albumzuordnungen bleiben erhalten.
Der SHA-256-Vergleichsstand bindet die sortierten eigenen Albumrevisionen.
Anwenden verlangt diese Kennung und die vollständigen erwarteten
Konfliktoptionen und liest sämtliche Quellen und Ziele erneut.
Live-Photo-Paare dürfen nicht unterschiedliche Ziele oder nur eine halbe
Überspringen-Entscheidung erhalten.
Für aufgelöste aktive Zuordnungen werden Originale und Sidecars dedupliziert,
Dateinamenskollisionen neu berechnet und belegte Ziele sowie Library-Blocker
beibehalten. Bereits einzeln übersprungene Assets können global wieder
aktiv werden; ihre Namenskollisionen werden deshalb nicht ungeprüft übernommen.
Ungelöste Assets bleiben als Konflikte sichtbar und sind nicht im aktiven
Dateiplan enthalten. Bytebedarf ist eine konservative Summe, kein
Gesamtkapazitätsnachweis.
Ungeprüfte globale Entscheidungen bleiben flüchtig. Die separate
Admin-API `GET/POST /api/admin/album-organization/plans` liest bzw. speichert
vollständige Gesamtentwürfe; `DELETE .../plans/:planId` verwirft genau die
erwartete Version. Die read-only Vergleichs-API bleibt unverändert ohne
Speicherung und ohne Backup-dirty-Markierung.
Speichern verwendet dieselben zwei Evidenz-Lesedurchläufe und abschließenden
Admin-/Key-/Operations-/Vorschauversions-Gates wie der Vergleich. Es verlangt
`expectedComparisonId`, `decisions` (auch leere Liste) und
`expectedPlanRevision` (null nur für einen noch nicht vorhandenen Entwurf).
Der serverseitige Gesamtentwurf enthält alle vollständigen Vorschauen,
geprüften globalen Entscheidungen, Zuordnungen, Skips, ungelösten Konflikte,
Dateizähler und Blocker. Er hat Schema 1, Zustand `draft` und unveränderlich
`executionAllowed=false`; auch blockierte oder leere Entwürfe sind erlaubt.
`planId` bindet die sortierten zwei bis zehn Albumkennungen, getrennt je
Mapper-Konto. Eine neue zufällige `versionId` und der SHA-256-Inhaltsdigest
verhindern die Wiederverwendung alter Revisionen, auch beim erneuten
Speichern unveränderter Evidenz. `organization_plans` speichert nur den
neuesten AES-GCM-verschlüsselten Stand je Konto/Albumauswahl, maximal 100
Entwürfe je Konto und 16 MiB Klartext je Entwurf; keine Versionshistorie.
SQLite-Transaktionen prüfen die erwartete Gesamtplan-Version unmittelbar
vor dem Ersetzen. Der verschlüsselte Inhalt bindet Konto, Plan-ID und Revision;
Lesen berechnet Vergleich und Resolution aus validierten Vorschauen erneut.
Der vorhandene Mapper-Backup-Schreibschutz koordiniert Speichern/Verwerfen
und markiert erfolgreiche Änderungen als dirty. Backups enthalten die neue
Tabelle; Restore prüft verschlüsselte Entwürfe mit dem gesicherten Schlüssel
vor jeder Änderung. Ältere Backups ohne Tabelle bleiben importierbar;
damit werden aktuelle Entwürfe geleert. Ältere Mapper-Versionen akzeptieren
Backups mit der neuen Tabelle nicht.
Die UI zeigt geladene Entwürfe immer als alte Momentaufnahme. Entscheidungen
werden nie automatisch wiederhergestellt: ausdrücklich übernehmen nur nach
erneut geprüftem identischem Vergleich, anschließend nochmals prüfen.
Bei anderen Vorschauversionen bleibt die Übernahme gesperrt.
Neue Einzelvorschauen enthalten optional die vollständig beobachtete
`filesystem`-Evidenz: SHA-256-Identitätskennungen aus Device/Inode für das
Zielverzeichnis und je Original/Sidecar für Datei und Quell-Elternverzeichnis.
Diese Kennungen stammen aus den bereits gepinnten Deskriptoren und werden
an den bestehenden Snapshot gebunden; keine weiteren Datei-Lesedurchläufe
oder höhere Bytebudgets. Rohwerte und Mapper-Hostpfade werden nicht ausgegeben.
Mount-Grenzen bleiben in den bestehenden Einzelprüfungen kontrolliert;
verschiedene Mount-IDs verhindern nicht die Erkennung gleicher Device/Inode.
Vergleich und Gesamtentwurf-Speicherung prüfen alle Referenzen einschließlich
lokaler Skips. Unterschiedliche Referenzen derselben Datei, verschiedene
Immich-Zielverzeichnisse mit gleicher Identität, widersprüchliche Identitäten
eines gemeinsamen Quell-/Zielpfads und Quell/Ziel-Überlappungen unter
verschiedenen Pfaden brechen mit 409 ab. Keine automatische Alias-
Deduplizierung oder Auflösung durch globale Skip-/Zielwahl: zuerst die
Quell-/Zielzuordnung manuell klären und Einzelvorschauen neu berechnen.
Nur wenn alle Vorschauen vollständige Identitäten enthalten, hat die
Vergleichsantwort `filesystemChecked=true`. Legacy-Vorschauen ohne das
optionale Feld und bestehende verschlüsselte Gesamtentwürfe bleiben
validierbar und restorefähig, ohne diesen Nachweis. UI warnt bei solchen
alten Momentaufnahmen; aktuelle echte Collector-Läufe erzeugen die
zusätzliche Evidenz und verweigern alte Snapshot-Revisionen.
Frontend-Parser und gespeicherte Entwürfe behalten die Evidenz und prüfen
den Vergleichsstatus; ein unbegründetes `filesystemChecked` wird abgewiesen.
Getrennte NFS-Exporte können abweichende Device/Inode-Kennungen für dasselbe
Objekt liefern. Die beobachteten Identitäten beweisen daher keinen
vollständigen Alias-Ausschluss. Physischer Nachweis der Export-/Mount-/Speicherpool-Zuordnung,
Kapazität für DB-Sicherung und Journal,
ausführbare Gesamtplanung und Wartungs-/Recovery-Gates stehen weiter aus.
Der Vergleich bleibt nicht atomar und liefert keine Ausführungsfreigabe.

Neue vollständige Vorschauen enthalten zusätzlich
`filesystem.targetDeviceId = SHA256("device:" + device)` aus derselben
Zielverzeichnisbeobachtung. Der Hash ist snapshotgebunden, unabhängig von
Inode/Mount-ID und gibt keinen Rohwert aus. Dasselbe Zielverzeichnis mit
widersprüchlichen Gerätekennungen wird im Vergleich mit HTTP 409 abgewiesen.
Das Feld bleibt optional, damit ältere Vorschauen und Gesamtentwürfe exakt
validierbar und restorefähig bleiben.

Nur wenn sämtliche Vorschauen diese Gerätekennung haben, enthält die
globale Resolution `capacity`: sortierte `filesystems` mit `filesystemId`,
`requiredBytes`, `availableBytes`, `sufficient`, den gemeinsamen Status
`sufficient` und aus Kompatibilitätsgründen weiterhin `fileBackupBytes`.
Der Resolver gruppiert die bereits deduplizierten aktiven Dateizuordnungen
nach Ziel-Gerätekennung und konfiguriertem Speicherpool, summiert mit BigInt und verwendet pro Gruppe die
kleinste freie Kapazität sämtlicher zugehöriger Zielbeobachtungen.
Kapazität einer anderen Gruppe kompensiert keinen Fehlbetrag.
Keine Zusatz-Reads, keine automatische Rename-/Same-Device-Ersparnis;
Originale und Sidecars werden konservativ vollständig kopiert.
Globale Skips und ungelöste Konflikte zählen nicht zum aktiven Teilbedarf,
lokale Skips dagegen weiterhin. Auch Dateiblocker reduzieren den Bedarf nicht.
Leere aktive Auswahl ergibt keine Gruppen/0 Byte und bleibt unausführbar.

`ORGANIZATION_ROOTS` akzeptiert optional je Freigabe `capacityPoolId`:
1–64 ASCII-Buchstaben/Ziffern, `_` oder `-`; ungültige Werte einschließlich
`null` und Leerstring verweigern den Start. Gleiche physische Pools erhalten
dieselbe Kennung. `inspectOrganizationPreviewFolder` gibt ausschließlich
`SHA256("capacity-pool:" + capacityPoolId)` weiter. Der optionale Hash
`filesystem.capacityPoolId` setzt eine Ziel-Gerätekennung voraus und wird
zusammen mit der Rootkonfiguration an Snapshot/Revision gebunden. Keine neue
DB-Tabelle oder Migration, keine Rohkennung in der Ordnerfreigaben-API.

Gleiche Geräte oder gleiche Poolhashes verbinden Kapazitätsgruppen transitiv:
Gerät A/Pool X und Gerät B/Pool X sowie Gerät B/Pool Y und Gerät C/Pool Y
ergeben eine gemeinsame Gruppe. Unterschiedliche konfigurierte Pools können
eine beobachtete Gerätegleichheit nicht aufteilen. Gruppen-ID ist die
lexikografisch kleinste Gerätekennung der verbundenen Vorschauen; ohne
Poolfelder bleiben Ausgabe und historische Revisionen unverändert.
Pro Gruppe zählt nur die kleinste freie Beobachtung, niemals die Summe.
Widersprüchliche optionale Poolzuordnungen derselben Root-ID oder desselben
Zielverzeichnisses werden mit HTTP 409 abgewiesen, auch vorhanden/fehlend
gemischt. Änderung der Konfiguration erfordert neue Einzelvorschauen;
gespeicherte Altstände bleiben sichtbar alte Momentaufnahmen.
Backend, strikter Frontendparser und verschlüsselte Plan-/Backupvalidierung
rechnen dieselbe Gruppierung nach. Die UI zeigt Kapazitätsgruppen und warnt
bei fehlender Zuordnung. Betreiberangaben beweisen weder physische Trennung
noch Aliasfreiheit, Quotas, Schreibrechte oder atomaren Rename.

`fileBackupBytes` bleibt ausschließlich als historischer, exakt validierter
Snapshotwert erhalten, damit gespeicherte Entwürfe samt Revision und
verschlüsselte Mapper-Backups lesbar bleiben. Er wird nicht mehr in der UI
angezeigt und weder zu `requiredBytes` addiert noch als Medienbackup-Gate
verwendet. Eine zweite Sicherung der Originale/Sidecars ist nicht gefordert.
DB-Dump, Mapper-Sicherung und Journal einschließlich Aufbewahrung und Overhead
benötigen separat zu prüfenden Platz. Verschiedene Gerätekennungen sind kein Beweis
getrennter NFS-Speicherpools; gleiche Kennungen mit unterschiedlichen Quotas
bleiben ebenfalls nur konservative Beobachtungen, keine Schreib-/Quota-
Freigabe. Gespeicherte Werte sind alte Momentaufnahmen. Freie Blöcke bleiben
absichtlich außerhalb der Vergleichsrevision und werden bei Recheck erneut
beobachtet; die gespeicherte Entwurfrevision bindet jedoch die vollständige
Kapazitätsausgabe. Frontend und Plan-/Backupvalidierung rechnen die
Ausgabe nach. Fehlt Evidenz, fehlt das komplette optionale `capacity`-Feld;
kein stilles Vermischen mit einer vollständigen Prüfung.

Vor jedem Schreibvorgang wird ein dauerhaftes, wiederaufnehmbares
Operationsjournal angelegt. Es enthält mindestens eine Operations-ID,
Initiator, Zeit, Ziel und pro Asset dessen ID, alten und neuen Pfad, alte und
neue Library-ID, Sidecar-Pfade, Prüfsummen sowie den letzten bestätigten
Schritt. Zustände und zulässige Übergänge werden explizit gespeichert, damit
ein Neustart einen unvollständigen Lauf erkennt und nicht blind erneut
verschiebt.

Jedes Asset wird einzeln und idempotent verarbeitet: Journalabsicht
persistieren, Quelldatei und Sidecars kollisionsfrei verschieben, Immich-
Metadaten in einer PostgreSQL-Transaktion aktualisieren und den bestätigten
Schritt im Journal festhalten. Kopieren und Löschen über Dateisystemgrenzen
hinweg muss gegen Teilabbrüche abgesichert sein. Ein DB-Fehler löst einen
kompensierenden Dateirücklauf aus; ein Prozessabbruch zwischen Dateisystem-
und Datenbankoperation wird anhand des Journals und des tatsächlichen
Datei-/DB-Zustands erkannt. Automatisches Wiederaufnehmen oder Zurücksetzen
ist nur zulässig, wenn dieser Zustand eindeutig ist. Bei Abweichungen,
fehlenden oder veränderten Dateien wird angehalten und eine manuelle,
assetbezogene Auflösung verlangt. Das Journal bleibt bis zum bestätigten
Abschluss und Ablauf der festgelegten Aufbewahrung erhalten.

Die Vorprüfung erkennt Assets, die in mehreren ausgewählten Alben vorkommen.
Mehrfachzuordnungen mit demselben Ziel ergeben genau einen Move. Weisen
ausgewählte Alben demselben Asset unterschiedliche Ziele zu, wird der Lauf
blockiert, bis der Administrator pro Konflikt ein Ziel auswählt oder das
Asset ausdrücklich überspringt. Es gibt keine implizite „erstes Album
gewinnt“-Regel. Die Vorschau zeigt Album, Asset, vorgeschlagenes Ziel,
Konfliktgrund und gewählte Auflösung; der Live-Lauf verwendet ausschließlich
diese bestätigte Planung.

Während eines Vorgangs verhindert ein serverseitiges Wartungsschloss
konkurrierende Mapper-Schreibvorgänge sowie einen zweiten Mover-/Creator-Lauf.
Vor dem Start muss die UI außerdem die erforderliche Wartungsphase für
Immich-Schreibzugriffe und External-Library-Scans beziehungsweise
Synchronisationen anzeigen und bestätigen lassen. Das Schloss kann externe
Immich-Prozesse nicht kontrollieren. Für den Heimbetrieb hat der Betreiber
manuelle Wartung mit ausdrücklicher Bestätigung gewählt: Die UI muss auf
Immich-Jobs, Scans, Drittprogramme, Geräte, Freigaben, geplante Backups,
Synchronisationen und automatische Neustarts hinweisen. Der Betreiber muss
externe Änderungen vor dem Lauf unterbinden und bis zum Abschluss oder einer
abgeschlossenen Recovery verhindern. Bestätigung und Mapper-Schloss sind kein
technischer Nachweis; gleichzeitige Änderungen können Datenbank und Dateien
inkonsistent machen. Nach Unterbrechung oder Neustart ist die Wartung vor
weiteren Recovery-Aktionen erneut ausdrücklich zu bestätigen, niemals blind
fortzusetzen. Ein Abbruch stoppt an einer sicheren Asset-Grenze und lässt
Journal und Wiederanlaufstatus bestehen. Diese Entscheidung allein gibt
keinen produktiven Lauf frei.

**Verbindlicher Sicherungsvertrag nach Betreiberklarstellung:** Der Mapper
erstellt und verlangt keine zusätzliche Bilddatei-/Sidecarsicherung und
keine entsprechende Backupzielkonfiguration. Das unabhängige Medienbackup
liegt beim Betreiber; es wird nicht als durch den Mapper geprüft dargestellt.
Datei-Recovery bedeutet hier journalgestütztes Rückverschieben, nicht
Wiederherstellung aus einer vom Mapper erzeugten Medienkopie. Bei Verlust
oder Beschädigung der benötigten Dateien wird angehalten und auf die
unabhängige Sicherung verwiesen, niemals erfolgreicher Rollback behauptet.

Vor dem Lauf entstehen ein PostgreSQL-Pre-Flight-Backup und ein
Integritätsnachweis für das Move-Journal. Eine Datenbankwiederherstellung
allein stellt verschobene Dateien nicht wieder her: Wiederherstellung muss
die passende DB-Sicherung und die idempotente Rückbewegung der im Journal
aufgeführten Dateien/Sidecars gemeinsam berücksichtigen. Restore ist eine
separate, ausdrücklich bestätigte Administratoraktion mit angehaltenen
Immich-Schreibvorgängen. Die UI weist darauf hin, dass ein vollständiger
Immich-DB-Restore auch Änderungen außerhalb dieses Tools zurücksetzen kann.
Journal und Sicherung werden nicht gelöscht, bevor DB- und Dateizustand
erfolgreich geprüft wurden.

Ein direkter Rename darf nur bei nachgewiesener Unterstützung des konkreten
Quell-/Zielwegs verwendet werden, stets ohne Überschreiben und mit
kompensierendem Rückweg. Gleiche physische HDD oder unterschiedliche
Verzeichnisse beweisen dies über Mount-/NFS-Exportgrenzen nicht (`EXDEV`).
Beim Kopierweg wird die Quelle erst nach vollständig geschriebener,
dauerhaft gespeicherter und per Größe/Hash geprüfter Zielkopie, passendem
DB-Commit und persistiertem Journalnachweis entfernt. Unterbrechungen an
diesen Grenzen müssen eindeutig rekonstruierbar bleiben; unbekannte
Zustände und belegte Rückziele erfordern manuelle Auflösung.
Der konservative Kopierplatzbedarf bleibt bis zum Nachweis eines sicheren
Rename-Wegs bestehen und ist keine zusätzliche Backupanforderung.

#### Interne gekoppelte Kopier-Recovery-Auswertung

`assessCopyRecovery` ergänzt die bestehenden Einzelbeobachtungen um eine
rein synchrone Klassifikation einer externen Assetgruppe: genau ein Original,
höchstens zwei referenzierte Sidecars und ein zusammengehöriger DB-Schritt.
Operation, Richtung, Asset-, Album- und unveränderte Library-Zuordnung
müssen übereinstimmen. Jeder Dateipfad ist kanonisch und gehört zu genau
einer passenden DB-Pfadänderung; Original über Asset-ID/`originalPath`,
Sidecars über die zugehörigen `asset_file.path`-Vorher-/Nachherpfade.
Zusätzliche DB-Änderungen außer der unveränderten Library-ID werden
verweigert, ebenso doppelte oder überlappende Dateipfade.
Die tatsächliche Sidecar-Asset-Zugehörigkeit muss der spätere Collector
weiterhin gegen die Datenbank nachweisen; Pfadbindung allein beweist sie nicht.

| DB-Beobachtung und Journal | Datei-Beobachtung | Diagnose |
|---|---|---|
| Vorher, Ausgang noch offen | Alle Quellen passend, alle Ziele fehlen | Kopie nicht begonnen |
| Vorher, Ausgang noch offen | Alle Quellen passend, nur einige Ziele passend | Kopie unvollständig |
| Vorher, Ausgang noch offen | Alle Quellen und Ziele passend | DB-Commit ausstehend |
| Nachher, DB-Ausgang unbestätigt | Alle Ziele passend, Quellen passend oder entfernt | DB-Ausgang zuerst klären |
| Nachher, DB-Schritt bestätigt | Alle Ziele passend, mindestens eine Quelle noch passend | Quellentfernung ausstehend |
| Nachher, DB-Schritt bestätigt | Alle Quellen entfernt, Ziele passend, Dateiausgänge offen | Dateiausgänge zuerst klären |
| Nachher, alle Schritte bestätigt | Quellen entfernt und Ziele passend | Dateien am Ziel, kein Gesamtabschluss |
| Vorher, alle Schritte ausdrücklich nicht angewendet | Nur passende Quellen vorhanden | Nicht angewendet |

Größe und SHA-256 werden für jede Datei unabhängig geprüft. Fehlende
Quellen vor DB-Commit, fehlende Ziele nach DB-Commit, fremde/defekte Dateien,
unlesbare oder nicht reguläre Pfade, gemischte/abweichende DB-Stände und
widersprüchliche Journalbehauptungen ergeben `manual_resolution` mit
schrittbezogenen Gründen. Ein `not_applied`-Schritt darf nicht implizit als
neuer Kopierauftrag dienen. Vorwärts- und Rückrichtung verwenden dieselben
Prüfregeln.

Jede Ausgabe enthält `automaticRecoveryAllowed: false`. Die Auswertung
schreibt nichts, bestätigt keine Journalschritte und liefert keine
automatischen Mutationsbefehle. Beobachtungen sind keine atomare
Momentaufnahme; weder dauerhafte Zielpersistierung noch Aliasfreiheit,
No-Overwrite, Zielbesitz dieses Laufs oder unveränderte Metadaten zwischen
Beobachtung und Mutation werden dadurch bewiesen. Eine Kopiergruppe ist
auch keine vollständige Operationshistorie oder Live-Photo-Gesamtprüfung.

Das bestehende Journal behält seine Sperre: Ein offener Dateischritt
blockiert weiterhin neue DB-Absichten und den Operationsabschluss.
`confirmed` darf nicht vorgezogen werden, um diese Sperre zu umgehen.
Das folgende separate Kopierphasenmodell bildet deshalb ausdrücklich den
Zwischenzustand mit noch vorhandener Quelle ab. Die Klassifikation selbst
bleibt unverändert lesend, ohne freigeschalteten Recovery-Endpunkt.

#### Dauerhafte Kopiergruppen und interner Ablauf

`organization-copy-journal.ts` ergänzt dasselbe Operations-SQLite um
`copy_groups` und `copy_events`. Alte Datei-/DB-Schritte und die alte Timeline
dürfen innerhalb einer Operation nicht mit Kopiergruppen vermischt werden.
Eine Gruppe bindet die vollständige Planrevision, eine externe Originaldatei
mit bis zu zwei Sidecars, die exakt passenden DB-Pfadänderungen sowie
Quell-/Elternidentitäten. Mehrere Gruppen binden dieselbe Planrevision;
Schritte, Assets, überlappende Pfade und beobachtete Dateiidentitäten dürfen
nicht wiederverwendet werden. Es darf nur eine offene Gruppe geben.
Voraussetzung ist eine registrierte DB-Sicherungsreferenz samt bestätigtem
Sicherungsversuch; das Journal allein prüft weder Archivinhalt noch Restorefähigkeit.

| Phase | Dauerhafte Voraussetzung |
|---|---|
| `target_intent` | Zielanlageabsicht vor exklusiver Anlage |
| `target_created` | Beobachtete Zielidentität, keine Gruppenquelle oder anderes bekanntes Gruppenziel |
| `target_verified` | Quelle und Ziel mit passender Größe/Hash und gebundenen Identitäten, Ziel- und Verzeichnis-Sync bestätigt |
| `database_intent` | Alle Zielkopien geprüft, erneut vollständige Dateievidenz und DB-Vorherstand |
| `database_confirmed` | Vollständiger DB-Nachherstand |
| `source_remove_intent` | Erneuter DB-Nachherstand und passende Quell-/Zieldatei |
| `source_removed` | Quelle fehlt, Ziel unverändert passend, Quellverzeichnis-Sync bestätigt |
| `files_complete` | Alle Quellentfernungen bestätigt; ausdrücklich kein Operationsabschluss |

Registrierung und Ereignisse verwenden `BEGIN IMMEDIATE`; die erwartete
Revision muss mit der aus Absicht und Ereignissen berechneten Revision
übereinstimmen. Jeder Read validiert und spielt die begrenzte Ereignisfolge
erneut ab. Höchstens 1.000 Gruppen je Operation, drei Dateien je Gruppe,
32 Ereignisse je Gruppe und 256 KiB pro JSON-Eintrag. Identische
Registrierungen sind idempotent, Ereignisse mit veralteter Revision nicht.
Ein Fehlerereignis und `recovery_required` werden gemeinsam committed;
danach ist die Gruppe eingefroren. Ereignisse aktualisieren atomar den
Änderungszeitpunkt der Operation. Beschädigtes JSON ergibt einen expliziten
Fehler ohne Wiedergabe des JSON-Inhalts im Status.

`organization-copy-runner.ts` verknüpft intern diese Schritte mit einem
injizierten Treiber. Vor Beginn und jeder Mutation werden Voraussetzungen
erneut geprüft; Operationszustand und Journalrevision müssen unverändert
passen. Dateien werden vollständig kopiert und geprüft, bevor der DB-Commit
angefordert wird. Erst nach bestätigtem DB-Nachherstand darf die Quellentfernung
angefordert werden. Abbruch und Treiberfehler werden journalisiert; scheitert
auch das Journalisieren, werden beide Fehler als `AggregateError` weitergegeben.
Begonnene Gruppen verlangen explizite Recovery statt automatischem Retry.

Der bestehende Admin-Statusendpunkt liefert bei Kopiergruppen optional
`copyProgress`: nur Gruppen-/Dateizähler, offene Gruppenphase und Fehlercode.
Der Read ist einschließlich Operations-/Backupstatus transaktional konsistent,
ohne verschachtelte Transaktionen. Ohne Gruppen bleibt das bisherige
Antwortformat erhalten. Beide Adminansichten verwenden eine gemeinsame
Anzeige mit streng validierter Antwort und dem Hinweis: Journalzustand,
keine aktuelle Datei-/DB-Prüfung. Pfade, Hashes und Asset-/Schritt-IDs werden
nicht hinzugefügt; es gibt keine Mutationsschaltfläche.

Dies ist noch kein produktiver Executor: Der Treiber muss gepinnte
Pfade/Handles, exklusive Zielanlage, unveränderte Identitäten bei der
Mutation, Metadatenerhalt und echte Sync-/PostgreSQL-Garantien nachweisen.
Gelieferte Evidenz und Syncbestätigungen werden validiert, aber nicht vom
Journal erzeugt. Ein Crash zwischen exklusiver Anlage und gespeichertem
Zielbesitz bleibt manuell zu klären. Die Tests kopieren echte private
Linux-Tempdateien mit Datei-/Verzeichnis-Sync, simulieren aber den DB-Commit
und verwenden keine konkurrierenden externen Autoren. Produktive NFS-
Garantien, authentisierte Backupprüfung, Wartungsbindung, kompensierender
Vorwärts-/Rücklauf, Live-Photo-Gesamtprüfung und Gesamtabschluss bleiben offen.
Auch die modellierte Rückrichtung ist keine freigegebene Gesamt-Recovery.

#### Zusätzlicher isolierter PostgreSQL-/NAS-Nachweis

Nach gesonderter Betreiberfreigabe wurde mit
`deploy/compose.organization-e2e.yml` eine getrennte, digest-gepinnte
Immich-3.3.5-/PostgreSQL-16.10-Instanz erstellt. Internes eigenes Netzwerk,
keine veröffentlichten Ports, eigene DB-/Upload-/Socket-Volumes und
ausschließlich neu erzeugte NAS-Testdateien; keine produktiven Mounts oder
Zugangsdaten. Die Skripte unter `scripts/organization-e2e/` sind bewusst
projekt- und pfadgebundene Experimente, keine Produktivtreiber.

Der Test belegt für genau diese Mountkombination `EXDEV` trotz gleicher
beobachteter Gerätekennung. Original und Sidecar wurden über gepinnte
Eltern-/Dateihandles kopiert, per Größe/SHA-256 geprüft und einschließlich
Datei-/Verzeichnissync journalisiert. Ein echter CAS-Commit aktualisierte
beide DB-Pfade; die Rolle besitzt nur `UPDATE(originalPath)` auf `asset`
und `UPDATE(path)` auf `asset_file`, kein Superuser/Bypass-RLS, Insert,
Delete oder Library-Wechsel. Ein Fehler nach dem ersten Update rollte
die Transaktion zurück; der unerlaubte Library-Update wurde tatsächlich
verweigert. Dies ersetzt nicht die vollständige produktive Schema-,
Rechte-, Mitgliedschafts- oder Planfrischeprüfung.

Eine getrennte lesende Backuprolle erzeugte mit `pg_dump` 16.16 einen
Custom-Dump über den dedizierten, SCRAM-authentisierten Unixsocket.
`pg_restore` 16.16 stellte diesen unter einer separaten Restoreidentität
in eine andere Testdatenbank wieder her. Erweiterungen wurden dort vorher
administrativ angelegt; Owner, ACLs und Kommentare wurden nicht restauriert.
Nach expliziter testgebundener Datei-Kompensation wurde ausschließlich die
Testinstanz auf diese wiederhergestellte DB umgestellt und das PNG über
deren Original-API byteidentisch verifiziert.

Das ist kein automatischer Recoverypfad: Das ursprüngliche Testjournal
bleibt `recovery_required`, die ursprüngliche Test-DB hält den Nachherstand,
die wiederhergestellte DB den passenden Vorherstand. Der gesamte Teststack
wurde anschließend gestoppt, nicht gelöscht. Produktionscontainer-IDs,
Startzeiten und Image-IDs blieben unverändert.

Metadatennachweis nur für die synthetischen Dateien: UID, GID, Unixmodus,
mtime-Abweichung unter einer Millisekunde; kein Beleg für ACLs, xattrs oder
vollständige Nanosekunden-Erhaltung. Beobachtet wurde zudem Prozess-UID 1026,
neu angelegte NAS-Datei mit UID 1024; Wechsel auf die tatsächlich andere
UID 1025 scheiterte mit `EPERM`. Das ist keine allgemein gültige NFS-
Mappingregel. Produktiver Umgang mit abweichenden Eigentümern/Rechten
muss vor einem Executor nachgewiesen werden; keine stillschweigende Anpassung
oder automatische Rechteausweitung. Der Betreiber hat anschließend
ausdrücklich `strict-preserve` gewählt (historische Entscheidung, durch
die nachfolgende Zielrechte-Entscheidung vom 02.12.2026 ersetzt):
Dateisystem-Eigentümer, Rechte
einschließlich ACLs/erweiterter Attribute und erhaltenswerte Zeitstempel
sind zu erhalten; nicht sicher erhaltbare oder unvollständig prüfbare Fälle
blockieren vor dem Lauf. Keine Normalisierung auf Zielstandards und kein
automatischer privilegierter Helfer. Diese Regel gilt auch für Wiederherstellung.
Die Adminoberfläche weist ausdrücklich darauf hin; bisherige Größen-/
Hashprüfungen, bestätigte Journalphasen und der begrenzte Metadatentest
gelten nicht als vollständiger Nachweis dieser strikten Regel.

Die anschließende reine Leseprobe mit einem eigenen unprivilegierten
Werkzeugcontainer bestätigt eine aktuelle Grenze: `getfacl` liefert für
das synthetische PNG nur die drei POSIX-Basiseinträge, `getfattr` keine
gelisteten erweiterten Attribute. Die ausdrücklich angeforderte
`system.nfs4_acl` und `nfs4_getfacl` melden jedoch `Operation not supported`.
Letzteres beendet sich dabei sogar mit Exit-Code 0. Leere Ausgabe oder
Exit-Code 0 darf deshalb weder „keine ACL“ noch „vollständiger Erhalt“
bedeuten. Unter `strict-preserve` bleiben solche Fälle blockiert.
Die NAS-seitige vollständige ACL-/Attributsichtbarkeit ist vor einer
produktiven Freigabe zu klären. Keine automatischen NAS-Konfigurations-,
Rechte- oder Root-Änderungen. Pakete wurden ausschließlich im getrennten
Testimage installiert; Host und produktives Mapperimage bleiben unverändert.

#### Aktuelle Zielrechte-Entscheidung vom 02.12.2026

**Historisch:** Diese Entscheidung wurde durch die aktuelle Regel in
[development-status.md](development-status.md) ersetzt: Vererbung der
Verzeichnisrechte statt Garantie individueller Datei-ACLs beim Rückweg.
Gespeicherte Vorschauen und Journale behalten ihre jeweilige alte Regel.

**Verbindliche Präzisierung nach dem NAS-Test:** Bestehende übergeordnete
Zugriffssperren bleiben erhalten. Die Gruppe `users` erhält Zielrechte
nur im Rahmen dieser Elternberechtigungen; nicht alle Gruppenmitglieder
erhalten dadurch Zugriff. Für die Zugriffsprüfung werden bereits fehlende
Lese-/Durchquerungsrechte in den Vorfahren als ausdrücklicher Ausschluss
ausgewiesen, nicht als bestandener Vollzugriff. Ein fehlender Zugang
der tatsächlichen Immich-Dateisystemidentität blockiert immer.
Keine Änderung übergeordneter ACLs und kein Aktivieren gesperrter Konten.
Die uneingeschränkte Regel im folgenden historischen Absatz wurde
ausdrücklich durch diese engere Zielregel ersetzt.

Der Betreiber hat die Erhaltung bisheriger Datei-ACLs im Ziel ausdrücklich
durch einheitliche Zielrechte ersetzt. Die NAS-Gruppe `users` sowie die
tatsächliche Immich-Dateisystemidentität sollen im Ziel lesen, schreiben
und löschen dürfen. Ein gemeinsamer Mount kommt nicht infrage.
Das ist eine bewusste Änderung der Dateisystemberechtigungen, keine
Änderung von Immich-Eigentümern, Albumfreigaben oder Library-Grenzen.
Bestehende Datei-ACLs müssen im Ziel nicht unverändert erhalten bleiben.
Eine weitergehende Freigabe für sonstige Metadatenverluste folgt daraus nicht.

`1026:100` bezeichnet die Container-Prozessidentität, nicht zwingend den
NAS-Eigentümer oder eine wirksame Gruppenberechtigung. NFS-Benutzerzuordnung,
Datei- und Verzeichnisrechte sowie Synology-Deny-/Vererbungsregeln müssen
berücksichtigt werden. Lesbarkeit allein genügt der gewählten Regel nicht:
Schreiben, Anlegen, Durchqueren und Löschen einschließlich der Wirkung
von Verzeichnisrechten müssen mit synthetischen Testobjekten geprüft werden.
Keine pauschale `chmod 777`-Lösung oder rekursive Änderung bestehender
Produktivordner. Privilegierter Zugriff wird nicht automatisch eingerichtet.

Die bisherige ACL-Erhaltungssperre wird dadurch nicht einfach abgeschaltet.
Vor einem produktiven Lauf sind Zielrechtepolitik, tatsächliche
NFS-Identitätsabbildung, Prüfung vor Quellentfernung und sichere Recovery
zu implementieren und abzunehmen. Alte Quellrechte müssen für den Rückweg
erfasst und wiederherstellbar sein; andernfalls bleibt die fehlende
Rücksetzbarkeit ein expliziter Blocker. Inhaltserhalt, Journal, DB-Sicherung,
Immich-Pfadkonsistenz und Schreibkoordination gelten unverändert.
Neu berechnete Move-Vorschauen tragen jetzt
`permissionPolicy: target-parent-scoped-users-immich-v1`. Der Wert ist Teil ihrer
Revisionsbindung, wird verschlüsselt mitgespeichert und bleibt in
Gesamtentwürfen erhalten. Historische Vorschauen ohne Feld bleiben ohne
stille Umdeutung lesbar. Das gilt auch für die frühere uneingeschränkte
`target-shared-users-immich-v1`-Regel; deren vorhandene Revisionen und
Journale behalten exakt ihre alte Bedeutung. Gemischte Politiken müssen vor einer
gemeinsamen Planung neu berechnet werden. Bestehende `checksPassed`-Zähler
betreffen weiterhin Datei-/Ziel-/Kapazitätsevidenz, nicht Rechte oder
Ausführbarkeit.

Kopierabsichten können dieselbe Politik unveränderlich persistieren;
Revisions-CAS, Replay und sanitisierter Status berücksichtigen sie.
Einheiten mit unterschiedlichen Politiken dürfen nicht vermischt werden.
Für die neue Politik verweigern Runner und Journal derzeit jede Dateiphase
mit `TARGET_PERMISSION_ADAPTER_REQUIRED`; Fehler können weiterhin
journalisiert werden. Der Runner prüft dies vor jedem Treiberaufruf und
vor einer neuen Kopierabsicht. Damit sind weder eine erfolgreiche Kopie
noch UID/GID ein Ersatznachweis. Alte Journale bleiben unverändert lesbar;
der bisherige interne Testtreiber ist dadurch kein produktiver Executor.
Gemeinsame UI-Hinweise zeigen neue Rechteanforderung, fehlende
NAS-Abnahme und gesondert alte Vorschau-/Journalstände an.
Ein produktiver Zielrechte-Treiber oder eine Ausführung ist weiterhin
nicht implementiert oder freigegeben.

Der Betreiber hat entschieden, Immich-Backup und den ausdrücklich bestätigten
Restore in den Mapper zu integrieren. Backup- und Restore-Identitäten bleiben
getrennt von der Mover-Identität; die Ausführung benötigt keinen Docker-Socket.
Eine reine Anzeige lokaler `pg_dump`-/`pg_restore`-Versionen ist keine Prüfung
der Serverkompatibilität, Datenbankrechte oder Wiederherstellbarkeit und gibt
keinen Live-Lauf frei.

### Folder Album Creator und Dry-Run

Die Creator-Integration verwendet eine konkret festgelegte und gepinnte
Version beziehungsweise einen Commit des Upstream-Projekts
`immich-folder-album-creator` sowie festgeschriebene Abhängigkeiten. Die
unterstützte Version wird zusammen mit der Immich-Kompatibilität dokumentiert;
ein ungeprüftes „latest“ ist nicht zulässig. CLI-Argumente werden strukturiert
gebildet, nicht über eine Shell zusammengesetzt.

Für Version 2.0.3 läuft die native Vorschau ohne `--unattended` im
Docker-Bestätigungsmodus und der Proxy lässt dabei keine Schreibaufrufe zu.
`--delete-confirm` ist kein CREATE-Dry-Run. Der bestätigte CREATE-Lauf
verwendet `--unattended`; destruktive Modi sind nicht verfügbar.

Destruktive Creator-Modi benötigen dieselbe Vorprüfung und ein erfolgreiches
Pre-Flight-Backup. Die UI zeigt betroffene Alben und Assets, verlangt eine
gesonderte Bestätigung und sperrt den Live-Button bis dahin. Profile enthalten
ausschließlich validierte Parameter, niemals API-Keys, Datenbankpasswörter
oder ausführbare, ungeprüfte Befehlszeilen.

### Immich-Kompatibilität und Datenbankzugriff

Jede freigegebene Mapper-Version veröffentlicht eine Kompatibilitätsmatrix
mit den tatsächlich getesteten Immich-Versionen, Upstream-Creator-Versionen
und dem erwarteten PostgreSQL-Schema. Eine Versionsnummer oder ein Schema
gilt nicht allein aufgrund ähnlicher Feldnamen als unterstützt. Vor jeder
Änderung prüft ein Read-only-Preflight Serverversion sowie erforderliche
Tabellen, Spalten und Datentypen gegen diese Matrix. Bei unbekannter
Server-/Schema-Version oder Abweichung werden Schreib- und Restore-Läufe
fail-closed blockiert; es gibt keinen automatischen Fallback auf vermutete
Spalten oder DB-Verhalten. Die UI nennt die erkannte Abweichung und verlangt
eine aktualisierte, getestete Mapper-Version.

Die Datenbankverbindung ist serverseitig konfiguriert und nicht aus dem
Browser erreichbar. Laufzeit-Zugriff wird auf die erforderlichen Lesezugriffe
auf `asset`, `asset_file` und `library` sowie Updates der für den Move
notwendigen Asset-/Sidecar-Pfad- und Library-Felder begrenzt; Creator-Läufe, die ausschließlich
die Immich-API verwenden, erhalten dadurch keine DB-Schreibrechte. Backup-
und Restore-Rechte werden getrennt von den Move-Laufzeitrechten behandelt.
Es gibt keine Schemaänderungen an Immich. Die exakten PostgreSQL-
Berechtigungen und unterstützten Immich-Versionen müssen in der
Kompatibilitätsmatrix vor Freigabe mit Integrationstests bestätigt werden.

Für Immich 3.3.5 zeigt das offizielle Quellschema kein `asset.sidecarPath`.
Sidecar-Dateien werden stattdessen in `asset_file` über `assetId`, `type`
und `path` referenziert. Diese Feststellung korrigiert die entsprechende
Annahme der ursprünglichen Word-Spezifikation; ein Live-Schema und das
vollständige Verhalten sind damit noch nicht validiert. Beim Entwurf und
Preflight müssen neben vorhandenen DB-Referenzen auch die von Immich
unterstützten Dateinamensvarianten sowie mögliche Konflikte zwischen ihnen
berücksichtigt werden. Unklare Sidecar-Zuordnungen blockieren den Move.
Für Immich 3.3.5 prüft die Sidecar-Suche eine bereits gespeicherte,
nicht bearbeitete `asset_file`-Referenz vor den Namensvarianten; diese
Referenz kann auch außerhalb des Medienordners liegen. Eine bloße Suche
nach XMP-Dateinamen kann sie daher nicht ersetzen.

### Abnahmekriterien

Automatisierte Integrationstests injizieren Fehler vor und nach jedem
Journal-, Datei-, Sidecar-, DB- und Commit-Schritt sowie während
Kopieren/Löschen über Dateisystemgrenzen. Für jeden Abbruchpunkt müssen
Neustart, Wiederaufnahme und Rücksetzung wiederholbar sein; Dateien dürfen
nicht überschrieben oder doppelt verschoben werden. Tests decken ebenso
gemeinsam genutzte Assets, unterschiedliche Zielordner, Überspringen,
Namenskollisionen sowie die ausdrückliche Ablehnung externer Library-Wechsel,
Eigentümerwechsel und interner Upload-Konvertierungen im ersten
Versionsumfang ab.

Restore-Tests stellen sowohl eine PostgreSQL-Sicherung als auch die
zugehörigen Original-Dateipfade aus dem Journal wieder her und prüfen
anschließend DB-Pfade, Library-IDs, Sidecars und Prüfsummen. Weitere Tests
weisen nach, dass inkompatible und unbekannte Schemata fail-closed abgewiesen
werden, fehlende Immich-Berechtigungen verständlich gemeldet werden,
Dry-Run keine Schreibzugriffe ausführt, Wartungsschlösser parallelisierte
Mapper-Schreibvorgänge verhindern und Benutzerrollen sowie direkte API-
Aufrufe die Administratorgrenze nicht umgehen.
