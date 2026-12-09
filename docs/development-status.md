# Entwicklungsstand

## Projektumfang

Das Architekturkonzept wurde als Anwendung umgesetzt: Fastify-API, SQLite-
Persistenz, Immich-Album-/Thumbnail-Proxy, Tourverwaltung, Passwort-Sitzungen,
Kommentare, GPX- und Bild-Uploads sowie Svelte-Oberfläche mit GPX-Karte und
öffentlichem Komoot-Embed. Schreibzugriffe sind mit einem gemeinsamen
App-Passwort geschützt.

## Aktueller Auftrag

Am 05.11.2026 wurde der nächste Schritt beschlossen: lokale Benutzerkonten
mit persönlichen Immich-API-Keys und Albumrechten. Das verbindliche Zielmodell
steht in [Architektur: Benutzer und Albumrechte](architecture.md#beschlossenes-zielmodell-benutzer-und-albumrechte-05112026).
Diese Erweiterung ist noch nicht umgesetzt; in diesem Schritt wurden nur
die Entscheidungen dokumentiert.

- Kein Immich-Nutzerimport nötig; eigene Mapper-Konten mit Administrator-
  und Benutzerrolle sowie getrennten persönlichen und globalen Einstellungen.
- Album als Berechtigungsgrenze für Fotos, Touren, Kommentare, GPX,
  Kartenbilder und Blogs: privat, für ausgewählte lokale Benutzer lesbar
  oder ausdrücklich öffentlich ohne Login über die Album-Webadresse.
- Neue Alben standardmäßig privat; Änderungen und Freigaben durch den
  Eigentümer. Benutzerfreigaben zunächst nur zum Lesen. Ein Blog kann
  innerhalb eines freigegebenen oder öffentlichen Albums privat bleiben.
- Persönliche Keys bleiben verschlüsselt auf dem Server. Mapper-Freigaben
  liefern nur erlaubte Inhalte über den Key des Album-Eigentümers und
  ändern keine Immich-Rechte. Veröffentlichung privater Immich-Bilder
  erfordert eine ausdrückliche Bestätigung.
- Blog-Freigabelinks bleiben erhalten, widerrufbar und optional befristet;
  sie erlauben nur den Bericht und seine notwendigen Ressourcen, nicht
  pauschal Album oder Touren. Der globale Teile-Schalter sperrt diese Links
  weiterhin, ist aber kein Ersatz für Albumrechte.
- Lesende API-Aufrufe und sämtliche Medien-/Dateizugriffe benötigen ebenfalls
  serverseitige Rechteprüfungen. Die bisherige GET-Ausnahme ist dafür
  nicht ausreichend.
- Bestehende Inhalte und globaler Key werden einem initialen Administrator
  zugeordnet; IDs und Blog-Links sollen erhalten bleiben. Erstzugang,
  Sichtbarkeit alter Alben und Schlüsselverwaltung mit Backup/Restore
  müssen vor der jeweiligen Implementierung festgelegt werden.
- Geplante Prüfungen: Trennung zweier Konten/Keys, direkte Fremd-IDs,
  Freigabe und Entzug, öffentliche Alben, private Blogs, begrenzte Links,
  Migration und Sicherungs-Wiederherstellung.

## Geplante Erweiterung: Alben und Ordner verwalten

Das Mapper-Docker-Image enthält nun die Python-Laufzeit und das unveränderte
Skript von Folder Album Creator 2.0.3 aus dem per Digest gepinnten
Upstream-Image; Skript-Hash, Offline-`--help` und Python-Abhängigkeiten
werden beim Image-Build geprüft. Die Oberfläche startet den Original-Creator
für eine lesende Vorschau und nach ausdrücklicher Bestätigung für CREATE.
Der Live-Aufruf wurde isoliert gegen eine synthetische Immich-API getestet,
nicht gegen einen produktiven Immich-Bestand.

Die Oberfläche bietet zusätzlich standardmäßig „Gewählten Ordner als ein
Album erstellen“: direkt enthaltene Fotos/Videos, optional alle
Unterordner zusammen in demselben Album. Dieser einfache Modus verwendet die
Immich-API, eine Asset-ID-gebundene Vorschau und journalisierte, nachgeprüfte
Zuordnungen. Er erzeugt keine öffentlichen Freigaben. Der Original-Creator
bleibt als erweiterter Modus verfügbar. Die Unterordneroption gilt für die
aktuelle Vorschau und Ausführung und wird bei gemerkten Auswahlen gespeichert.
Der einfache Modus hat jetzt einen geführten Ablauf mit fünf Schritten;
Profile sind als „Auswahl für später merken“ optional. Bestehende eigene
private Alben werden ausdrücklich anhand ihrer ID ausgewählt und ausschließlich
um fehlende Bilder ergänzt. Die Vorschau zeigt vorhandene und neue Zuordnungen;
manuelle oder nicht mehr im Quellordner vorhandene Zuordnungen bleiben erhalten.
Ein unveränderter Bestand benötigt keinen Schreiblauf. Neue Dateien müssen
bereits von Immich eingelesen sein; kein automatischer Scan oder Zeitplan.
Der einfache Modus unterstützt exakt Immich 3.3.5 und 3.4.2 ohne Vorabversionen;
der Originalmodus bleibt auf 3.3.5 beschränkt. Album-Eigentümer werden gemäß
beiden offiziellen API-Verträgen über `albumUsers`/`owner` geprüft, nicht
über das in Albumantworten fehlende `ownerId`. Für den einfachen Modus
wird zudem `asset.share` vor der Ausführung verlangt.

Der Ordnerbrowser ist jetzt als Explorer mit Bibliotheksleiste, anklickbarem
Pfad, auswählbaren Ordnerzeilen und Tastatur-/Doppelklicknavigation aufgebaut.
Zusätzliche benannte Quell-Keys lassen sich im Ordneralbum-Bereich verschlüsselt
speichern, auswählen und entfernen. Sie gelten nur für das jeweilige Mapper-Konto
und den einfachen Modus mit Immich 3.4.2. Das Ziel bleibt das Konto des
bisherigen persönlichen Keys; vor jedem Start wird dessen Zugriff auf sämtliche
Quellbilder geprüft. Ohne passende Freigaben kein Lauf. Es werden weder
automatische Quellfreigaben angelegt noch Bilder kopiert oder Eigentümer gewechselt.
Gemerkte Auswahlen speichern die Verbindungs-ID, niemals den Key.
Schlüsseltrennung, Entzug vor Start, Legacy-Profile und Backup/Restore der
zusätzlichen Verbindungen werden gezielt getestet; GPX-Mapping bleibt unverändert.
Der nur für Immich-Administratoren lesbare Bibliothekskatalog wird mit dem
persönlichen Key gelesen und auf den bestätigten Eigentümer des Quell-Keys
begrenzt; zusätzliche Quellkonten benötigen keine Administratorrechte.

Beim Anlegen eines neuen Einzelordner-Albums lassen sich jetzt Immich-Mitglieder
mit je `viewer` oder `editor` ausdrücklich auswählen. Ohne Auswahl bleibt das
Album privat. Kontenliste, Anlage und alle Mutationen verwenden den persönlichen
Ziel-Key. Vorschau und Bestätigung binden die gewählten IDs und Rollen; Konten
werden vor Start erneut geprüft. Die Mitglieder werden direkt mit dem Album
angelegt, ohne öffentlichen Link; sämtliche bestätigten Mitgliedsrechte werden
vor/nach Bildzuordnungen nachgelesen. Fehler bleiben journalisierte Recovery-Fälle.
Bestehende Alben und Freigaben werden nicht verändert. Geteilte Alben werden
hier nicht als Updateziele unterstützt; ihre Freigabeauswahl wird nicht gemerkt.

Für fehlgeschlagene native Creator-Läufe gibt es jetzt eine lesende
Journaldiagnose und eine ausdrücklich bestätigte Freigabe ausschließlich
bei null begonnenen Schreibaufrufen und ohne andere Ausführungsjournale.
Vorgangs-ID und Zustand werden transaktional erneut geprüft, der
Administrator protokolliert und alle ursprünglichen Journalzeilen erhalten.
Weder Immich noch Dateien werden verändert. Mögliche Teilergebnisse,
bestätigte oder unbestätigte Schreibaufrufe, laufende Creator-Läufe und Moves
werden dadurch nicht freigegeben.

Als separate enge Ausnahme kann eine einzelne unbestätigte Albumanlage
ohne Assets und ohne weitere Schritte/Journale geprüft werden. Der Mapper
liest sein Immich-Konto und die Albumliste mit dem eigenen Key. Ein Abschluss
setzt ein weiterhin fehlendes Zielalbum sowie die ausdrückliche Bestätigung
desselben historischen Immich-Kontos voraus. Unmittelbar davor werden
Abwesenheit, Konto, Session, Adminrolle, Key und Journal erneut geprüft.
Das unbestätigte Originaljournal bleibt erhalten; Konto, Ziel, Schritt,
Administrator und Zeitpunkt werden separat auditierbar protokolliert.
Keine Immich-Mutation, Wiederholung, Löschung oder allgemeine Entsperrung.

Die Node-/Alpine-Basis des Docker-Builds ist auf den zuletzt erfolgreich
verwendeten Digest gepinnt (Alpine 3.24.4). Der gleitende Tag wechselte auf
eine Distribution ohne das benötigte Paket `postgresql16-client`; ein
unbeabsichtigter Distributionswechsel wird damit vermieden.

Für die Integration ist das Originalverhalten des Creators
mit seiner eigenen Vorschau und anschließender Bestätigung gewünscht; eine
exakte Übereinstimmung mit den Asset-IDs der bisherigen Mapper-Vorschau ist
keine Anforderung. Die tatsächliche Auswahl muss trotzdem auf die
ausgewählten Ordner begrenzt werden: Upstream verwendet einen
Substringvergleich. Ein Regex auf dem von Upstream bereits verkürzten Pfad
allein ist dafür nicht ausreichend, wenn Immich einen relativen Pfad liefert.
Die Begrenzung und die Behandlung von Teilfehlern wurden isoliert getestet;
eine automatische Recovery ist nicht implementiert. Für den Creator werden die
bereits in Immich indexierten Pfade verwendet werden; zusätzliche Mounts
oder Mapper-Quellpfadzuordnungen sollen nicht vorausgesetzt werden.

Für die bisherige lesende Mapper-Vorschau können eigene externe
Immich-Bibliothekspfade inzwischen ohne zusätzliche Mapper-Mounts ausgewählt
werden. Der Ordnerbrowser liest ausschließlich eindeutige Ordnerpfade über
Immichs `view/folder/unique-paths` mit dem gewählten Quell-Key (`folder.read`),
keine einzelnen Assetseiten. Bibliotheken mit 460.000 Bildern und nur vier
Ordnern werden durch einen gezielten Regressionstest abgedeckt. Die Zahl der
Bilder begrenzt die Navigation nicht; die Assetgrenze gilt erst für die
Albumprüfung. Immich liefert dort nur Ordner mit Timeline-Assets; leere,
noch nicht indexierte und reine Archivordner werden nicht angezeigt. Der
Original-Creator wird für die neue native Vorschau und den bestätigten Lauf gestartet.

Für eine spätere Ausführung kann die Vorschau nun intern erneut gelesen und
an ihre bestätigte ID gebunden werden. Der private Plan enthält Eigentümer,
Albumkennungen und genaue bisherige und neue Asset-Zuordnungen; fehlende
Schreibrechte, Konflikte, leere oder für das Journal zu große Pläne werden
abgewiesen. Er ist noch weder an eine API noch an den Creator angebunden
und beweist nicht, dass der Upstream dieselbe Auswahl verwendet.

Der aktuelle offene Arbeits- und Abnahmeumfang für das Verschieben steht
gebündelt im [Umsetzungsplan](album-folder-implementation-plan.md#alben-verschieben-aktueller-restaufwand).

Aktueller Folgeschritt: Auch ein Verschieben zwischen verschiedenen externen
Immich-Bibliotheken ist gewünscht. Neue Dateivorschauen zeigen dafür die
Quell- und die eindeutig ermittelte Zielbibliothek je Asset; alte Vorschauen
ohne diese Zielangabe bleiben lesbar. Ziele in einer anderen aktiven externen
Bibliothek desselben Eigentümers sind rein lesend prüfbar; die Ausführung
bleibt blockiert. Die interne Kopier-Recovery kann nun Vorwärts- und
Rückwärtszustände für einen solchen Wechsel beurteilen, verlangt dabei aber
eine exakt passende Änderung von `asset.libraryId` neben allen Pfadänderungen.
Kopierjournal und Runner erlauben weiterhin keine Dateiphasen für diese
Wechsel. Produktiver Dateisystem- und Datenbanktreiber, geprüfte Recovery
und die tatsächliche Freigabe fehlen weiterhin.

Aktuelle Rechteentscheidung: Neue Dateien sollen die Rechte des jeweiligen
Zielverzeichnisses übernehmen (`target-directory-inherited-v1`). Individuelle
Datei-ACLs sind weder am Ziel noch beim Rückverschieben garantiert; ein
zusätzlicher Zugriff für `users` wird nicht eingerichtet. Immich muss
zugreifen können. Alte Vorschauen und Journale behalten ihre bisherige
versionierte Bedeutung und werden nicht automatisch umgedeutet. Die
Ausführung bleibt gesperrt, bis Dateisystemtreiber, Immich-Zugriff und
Recovery geprüft sind.

Historische Rechteentscheidung vom 02.12.2026 (durch die obige Entscheidung
ersetzt): Der Betreiber erlaubte bewusst
einheitliche Zielrechte statt unveränderter bisheriger Datei-ACLs.
Die nach dem NAS-Test ausdrücklich eingegrenzte Regel lautet:
`users` erhält Lesen, Schreiben und Löschen nur im Rahmen der
übergeordneten Berechtigungen; bestehende Sperren bleiben erhalten.
Immich-Zugang ist zwingend. Ein gemeinsamer Mount ist ausgeschlossen.
`1026:100` allein beweist diese
Rechte wegen NFS-Abbildung und Synology-ACLs nicht. Die neue Politik ist
jetzt in Vorschauversionen, verschlüsselten Gesamtentwürfen und optionalen
Kopierabsichten gebunden; alte Stände werden nicht umgedeutet, gemischte
Vorschaupolitiken abgewiesen. Neue Vorschauen verwenden
`target-parent-scoped-users-immich-v1`; die frühere uneingeschränkte
`target-shared-users-immich-v1`-Regel bleibt als historischer Vertrag lesbar.
UI-Hinweise unterscheiden beide Regeln sowie Stände ohne Politik.
Der produktive NAS-Treiber und die Rechte-/Recoveryabnahme fehlen:
Runner und Journal blockieren neue Zielrechte-Dateiphasen explizit mit
`TARGET_PERMISSION_ADAPTER_REQUIRED`. 62 gezielte Vorschau-/Plan-/Journaltests,
zehn isolierte NAS-/Home-Tests und zwei Container-Zugriffstests erfolgreich,
ebenso Gesamtbuild, strikter Frontend-API-Typecheck und IDE-Diagnostik.
Ältere `strict-preserve`-Abschnitte unten beschreiben den
bisherigen Stand. Sichere Wiederherstellung der Quellrechte, Inhaltserhalt
und DB-Konsistenz waren erforderlich. Details:
[aktuelle Zielrechte-Entscheidung](architecture.md#aktuelle-zielrechte-entscheidung-vom-02122026).

Aktueller NAS-Prüfstand: Die eingeschränkte Schlüsselanmeldung ist noch
nicht nutzbar. Die Vorbereitung einer Home-Rechteänderung wurde vor
`apply` abgebrochen: Native ACL-Kopien unter einem anderen Elternordner
enthielten nicht dieselben geerbten Allow-/Deny-Einträge. Gleiche
Archive-Flags genügen nicht als Wiederherstellungsnachweis. Keine weitere
Home- oder SSH-Konfigurationsänderung; fehlgeschlagene Metadatensicherung
nicht überschreiben oder löschen.
Stattdessen ist ausschließlich ein neuer synthetischer Testunterordner
freigegeben. Das neue [NAS-Testskript](../scripts/organization-e2e/nas-permission-test.sh)
benötigt kein `getent`, prüft lokale effektive Gruppenmitgliedschaften
und echte Zugriffe nach Identitätswechsel, einschließlich gegenseitigem
Lesen, Schreiben und Löschen. Nach der ausdrücklichen Entscheidung,
bestehende Sperren zu erhalten, weist es ausgeschlossene lokale
Identitäten numerisch aus. Fehlender Immich-Elternzugang blockiert.
Es legt einen frischen Unterordner `parent-policy-v1` innerhalb des
nachweislich vorhandenen synthetischen Testbereichs an. Der alte
Zwischenstand bleibt unberührt; existierende neue Testziele werden
abgewiesen, unbekannte Testbereiche nicht übernommen.
Es verändert weder übergeordnete ACLs noch produktive Dateien und behält
den Testordner zur Prüfung. Fehler lassen synthetischen Zwischenstand
stehen; kein automatischer privilegierter Aufräumlauf.
Die isolierten Linux-Tests verwenden nur einen ausdrücklich simulierten
ACL-Treiber. Der echte eingegrenzte DSM-Lauf ist inzwischen erfolgreich:
14 lokale Identitäten bestanden gegenseitiges Lesen, Schreiben und
Löschen; drei übergeordnete Ausschlüsse blieben nachweislich erhalten.
Dies ist ein lokaler Mitgliedschafts-Snapshot, kein Vollständigkeitsbeweis
für Verzeichnisdienste oder Nachweis der Quell-ACL-Recovery.
Der produktive Adapter bleibt gesperrt.
Der erste echte Lauf brach bereits vor der Verzeichnisanlage ab:
`su` verweigerte ein abgelaufenes Konto. Es wurde kein Konto aktiviert.
Ein separat geprüfter numerischer `sudo`-Prozess konnte dessen UID lesen.
Das Skript verwendet deshalb jetzt ausschließlich nichtinteraktives
`sudo -n -u '#UID'` für feste Prüfprozesse, ohne Login oder Kontoänderung.
Der angepasste DSM-Test erreichte echte Dateizugriffe und brach bei einem
lokalen Gruppenmitglied ab. Eine separate unprivilegierte Prüfung
bestätigte: Dieses Mitglied darf bereits den übergeordneten Bilderordner
nicht durchqueren. Der Testordner mit synthetischem Zwischenstand bleibt
erhalten. Keine produktiven Dateien oder Parent-Rechte wurden geändert.
Die Anforderung „alle users können zugreifen“ ist damit unter unveränderten
übergeordneten Sperren nicht erfüllt. Der Betreiber hat ausdrücklich
`preserve-exclusions` gewählt. Deshalb neue Politik statt stiller
Abschwächung vorhandener Revisionen oder Journale.
Beide temporären Downloadserver sind beendet, öffentliche Stagingdateien
entfernt. Die frühere uneingeschränkte NAS-Abnahme bleibt ausdrücklich
fehlgeschlagen; die ausdrücklich eingegrenzte Regel wurde anschließend
erfolgreich geprüft. Alle drei temporären Downloadserver sind beendet.

Zusätzlicher echter NFS-Zielzugriff über
[nfs-target-access.mjs](../scripts/organization-e2e/nfs-target-access.mjs):
Ein separater, netzloser Container mit unveränderlichem lokal vorhandenem
Immich-Image, UID/GID `1026:100`, ohne Zusatzgruppen oder Capabilities
bestand exklusives Anlegen, Lesen, Schreiben, Datei-/Verzeichnissync und
geprüftes Löschen ausschließlich im synthetischen Ziel.
Verzeichnisowner bleibt `1026:100`, die neue Datei wurde durch NFS jedoch
`1024:100` zugeordnet. Container-UID und NAS-Dateiowner sind also weiterhin
nicht identisch. Die Testdatei und der kurzlebige Container sind entfernt.
Ein zunächst zu strenger Test auf `nlink=0` bei noch offenem gelöschtem
NFS-Handle wurde korrigiert: erst schließen, Verzeichnis synchronisieren
und fehlenden ursprünglichen Namen prüfen; keine `.nfs`-Dateien manuell
löschen. Der zweite reale Lauf war erfolgreich, ohne Zwischenreste.
Dieser Zugriffstest ist ausdrücklich **kein** Kopier-/Move-/DB-Test.
Native Quellrechte- und Eigentümerwiederherstellung, vollständige
NFS-Übertragung samt Fehlerabnahme sowie ein freigegebener
NAS-Schreib-/Recoveryadapter fehlen weiterhin.

Die Spezifikation „immich album to folder spec“ wird als Erweiterung des
bestehenden Mappers umgesetzt, nicht als neues Produkt. Die verbindlichen
Architektur- und Abnahmeanforderungen stehen in
[Architektur: Alben und Ordner verwalten](architecture.md#erweiterung-alben-und-ordner-verwalten).
Der phasenweise Umsetzungsplan und der Einstieg für die nächste Arbeitssitzung
stehen in [Umsetzungsplan: Alben und Ordner verwalten](album-folder-implementation-plan.md).
Die Funktionen zum Verschieben, Erstellen und Wiederherstellen von Immich-
Alben sind noch nicht implementiert.

UI-Planungsentscheidung vom 01.12.2026: „Ordner zu Alben“ wird als
eigenständiges Thema direkt vom Hauptbildschirm (Albumübersicht) für
angemeldete Administratoren erreichbar. Quellordner, Filter,
Albumbenennung, Profile und der Vorschau-/Laufablauf werden dort ohne
geöffnetes Album konfiguriert. Die Albumansicht „Ordnerorganisation“
bleibt für „Alben verschieben“; ihr bisheriger Creator-Platzhalter ist
kein Ersatz für den separaten Einstieg. Admin-Prüfungen gelten auch für
direkte Navigation und API-Zugriffe. Der separate Hauptbildschirm-Einstieg
und die persönliche Profilkonfiguration sind jetzt lokal implementiert:
Quellordner aus dem vorhandenen sicheren Browser, Albumebenen, Trennzeichen,
Berücksichtigung bereits zugeordneter Assets, Speichern/Löschen und validierter
JSON-Import/-Export. Profile liegen kontogebunden und verschlüsselt in SQLite,
mit Revisionsprüfung gegen paralleles Überschreiben und Einbindung in
Mapper-ZIP-Backup/Restore einschließlich Legacy-Archiven ohne Profiltabelle.
Unbekannte Felder (insbesondere Secrets und CLI-Modi), überlappende Auswahl
innerhalb einer Root und nicht mehr konfigurierte Roots werden abgewiesen.
Navigation berücksichtigt ungespeicherte Änderungen; direkte Nichtadmin-
Navigation lädt keine Profile. Hinzu kommt jetzt eine separat berechnete,
rein lesende CREATE-Vorschau für gespeicherte, unveränderte Profile:
persönlicher Key, Immich 3.3.5, vier Leserechte, eindeutige eigene externe
Library-Zuordnung, Dateisystemidentität der ausgewählten Verzeichnisse,
neue/bestehende Albumziele und tatsächliche Zusatzzuordnungen. Mehrdeutige
Namen, fremde Zielalben, mehrere Quellordner pro Name und Unicode-Kollisionen
werden sichtbar blockiert. Bei Bestandsänderungen, ungültigen Antworten oder
Grenzüberschreitungen kein Teilergebnis. Die gesamte sichtbare Timeline-/
Archivauswahl ist zunächst auf 1000 Assets begrenzt, auch wenn nur ein
Unterordner gewählt ist; Partnerassets werden nicht zugeordnet. Archivassets
dienen nur zur Unterdrückung von Live-Photo-Videokomponenten. Dateien direkt
in der ausgewählten Root bilden kein Album.

Wichtige Korrektur gegenüber der ersten Profiloberfläche: Ein positiver
`ALBUM_LEVELS`-Wert ist eine Anzahl von Ebenen, zwei positive Werte sind ein
zusammenhängender Bereich, keine beliebige Ebenenliste. Die UI erklärt dies
ausdrücklich. Gespeicherte Altprofile mit mehr als zwei Werten oder fallender
Reihenfolge bleiben lesbar, werden aber vor jeder Vorschau mit erklärtem
Fehler abgewiesen; keine stille Interpretation als CLI-Parameter.

Gesamtbuild, strikter API-Typecheck und gezielte Linux-Tests sind erfolgreich.
Die echte rein lesende Vorschau wurde gegen die wieder gestartete isolierte
Immich-3.3.5-Restoreinstanz mit einem synthetischen Asset geprüft:
20 API-GETs und acht Metadatensuchen, keine mutierende Immich-Route,
Albumliste/Assetmetadaten und Originalbytes unverändert. Danach ausschließlich
den Teststack wieder gestoppt; Produktions-IDs, Startzeiten und Images
unverändert. Erweiterte Filter, Regex, `.albumprops`, vollständige physische
Überschneidungsprüfung zwischen Roots und Creator-Lauf fehlen weiterhin.

Zusätzlich lokal implementiert: interner CREATE-Runner mit dauerhaftem
Intent-/Ergebnisjournal in der separaten Operationsdatenbank, exakten
Album-/Eigentümer-/Mitgliedschaftsnachweisen und atomarem Gesamtabschluss.
Fehler oder ein unterbrochener Serverlauf führen zur Recovery-Sperre,
nicht zur automatischen Wiederholung oder Löschung. Generischer Abschluss,
neue Operation und Mapper-Restore können das Journal nicht umgehen.
Sanitisierter Status ist in Creator-Bereich, Albumorganisation und
Einstellungen sichtbar. Die öffentliche Oberfläche bleibt ausdrücklich
Konfiguration plus Lesevorschau: kein Live-Endpunkt, kein produktiver
Schreibtreiber, keine Recoveryausführung und kein neues Deployment.
Anbindung eines privaten, aus der Vorschau neu geprüften Ausführungsplans,
vollständige Schreibkoordination und evidenzbasierte Recovery sind weiter
offen. Der NAS-ACL-Blocker für produktive Moves bleibt unverändert.

Nächster read-only Zielprüfungsbaustein: Aus freigegebener Root,
Unterordnersegmenten und Dateiname wird über die bestehenden
Quellpfadzuordnungen der passende Immich-Zielpfad abgeleitet und durch
Rückauflösung gegen die Auswahl geprüft. Unbekannte oder überlappende
Zuordnungen, Traversal und Überschreitungen der Pfad-/Auswahlgrenzen
werden vor Dateisystemzugriffen abgewiesen. Der neue interne Verbund
verbindet bis zu 1000 Original-/Sidecar-Zieldateien mit der bestehenden
Kollisions-, Symlink-, Mount- und Verzeichnisidentitätsprüfung und hält
seine Eingaben während asynchroner Prüfungen als Kopie fest.
Darauf baut jetzt eine lokal implementierte read-only Zielvorprüfung auf:
`POST /api/admin/album-organization/albums/:albumId/target-preflight`
verbindet die vollständige Quellevidenz mit Zielpfaden, Dateikollisionen
und Library-Regeln. Der Admin wählt im geöffneten Album einen vorhandenen
Ordner vorläufig aus und startet die Prüfung ausdrücklich. Originale und
referenzierte Sidecars behalten ihre Basenames und werden direkt in diesem
Ordner geprüft; keine Ordneranlage oder Umbenennung. Höchstens 1000
Zieldateien, globales Leselimit und gemeinsame 120-Sekunden-Frist.

Der neue PostgreSQL-Leser berücksichtigt alle Libraries ohne Eigentümerfilter
und verweigert mehr als 1000 Einträge statt ein Teilergebnis zu liefern.
Nur ein eindeutiger Importpfad innerhalb derselben aktiven externen Library
mit passendem Eigentümer kann die Ziel-Libraryprüfung bestehen. Überlappungen,
fehlende Libraries, Ausschlussmuster und unveränderte Originalziele blockieren.
Betreiberentscheidung: Die erste Version unterstützt Verschieben nur
innerhalb derselben externen Library. Die bestehende Sperre für
Library-Wechsel bleibt verbindlich; Eigentümerwechsel und interne
Upload-Konvertierung sind ebenfalls nicht Teil dieses Umfangs.
Die Ausschlusssemantik entspricht dem
[Immich-3.3.5-Librarydienst](https://github.com/immich-app/immich/blob/v3.3.5/server/src/services/library.service.ts):
`picomatch` mit `nocase: true`; gepinnte direkte Abhängigkeit 4.0.7.
Zusätzlich verweigert `strictBrackets: true` ungültige Klammermuster
bewusst strenger als Immich. Pro Library höchstens 1000 Import-/Ausschlussregeln,
pro Ausschlussmuster höchstens 4096 Zeichen.

Librarydaten werden vor und nach der Zielprüfung verglichen; anschließend
werden Asset-/Library-Snapshot, Sidecar-Referenzen, API-Assetmetadaten und
Albummarkierungen erneut geprüft. Änderungen führen zum Fehler, nicht
zu einem Teilerfolg. Die Antwort enthält Auswahl, Zähler und Blocker,
keine Hostpfade oder Zugangsdaten. Die UI verwirft alte Ergebnisse und
Fehler bei Auswahlwechsel sowie verspätete Antworten.
Frontend-/Backend-Build und 32 gezielte Linux-Tests als Nicht-Root bestanden.
Synthetische Desktop-Browsertests (1440 × 1000) bestätigten Erfolg,
Ausschluss-/Kollisionsanzeige, Fehler mit Verwerfen alter Ergebnisse und
Auswahlwechsel einschließlich einer verspäteten Erfolgsantwort, die nach
Ordnerwechsel keine alte Anzeige wiederherstellen darf.
Keine produktiven API-Daten im lokalen UI-Test.
Mit gesonderter Betreiberfreigabe wurde anschließend das lokale Image
`immich-gpx-mapper:target-preflight-20261201-235354` gebaut, ohne
Registry-Veröffentlichung übertragen und ausschließlich der bestehende
Mapper-Stack über Portainer aktualisiert. Der Immich-Stack blieb unverändert.
Lokale und entfernte Image-Layer stimmen überein; Rückfallimage:
`immich-gpx-mapper:rollback-before-target-20261201-235354`.
Health HTTP 200, Container läuft mit UID:GID 1026:100, Restart-Zähler 0,
synthetischer Mount weiter read-only, PostgreSQL-Clients 16.16.
Der SHA-256-Wert des synthetischen Originals blieb unverändert.
Übertragungsarchive und temporäre UI-Testdatei/-Server wurden entfernt.
Nach erneuter manueller Anmeldung des Betreibers wurde die authentifizierte
read-only Live-Zielvorprüfung am synthetischen Album über Desktop-UI und
Endpunkt geprüft. Der Testordner enthält keine Unterordner; daher wurde
bewusst der bestehende Originalordner gewählt. HTTP 200 mit `no-store`,
1 Zieldatei, 0 geplante Namenskonflikte, 1 belegtes Ziel und ausschließlich
`target_unchanged`, `checksPassed=false`: Das bereits am Ziel liegende
Original wird korrekt blockiert. Der Originalhash blieb auch danach
unverändert, Health weiter HTTP 200.
Mit zusätzlicher ausdrücklicher Freigabe wurde am 02.12.2026 ausschließlich
der leere Unterordner `target-preflight-test` unter der synthetischen
Testfreigabe angelegt und als Testziel belassen. Der NAS-Export verweigerte
`chown` und behielt auch beim Anlegen durch UID 1026 die Dateisystem-UID 1024.
Es wurden keine übergeordneten Rechte oder Exportregeln geändert.
Tatsächlicher Stand: UID:GID 1024:100, Modus 0770; der Mapper-Prozess
1026:100 konnte den leeren Ordner über den read-only Mount lesen.
Diese Beobachtung bestätigt keine spätere Schreibberechtigung.

Die konfliktfreie read-only Live-Zielprüfung über Desktop-UI und Endpunkt
bestand ebenfalls: HTTP 200, `checksPassed=true`, 1 Zieldatei,
0 geplante Namenskonflikte, 0 belegte Ziele, 0 Library-Blocker,
Auswahl exakt `dockertest` / `target-preflight-test`.
Danach weiterhin 0 Dateien im Ziel, Originalhash unverändert,
Mapper läuft mit Restart-Zähler 0. Keine Moves, Restores, Immich-Scans
oder schreibenden Immich-/Originaldateioperationen.
Das Ergebnis bleibt eine begrenzte Momentaufnahme ohne Reservierung;
Schreibrechte, Speicherbedarf, Wartung und Wiederherstellung sind nicht
freigegeben. Eine vollständige persistierte Move-Vorschau fehlt weiterhin.

### Aktueller lokaler Folgeschritt: Kopierphasenjournal, interner Ablauf und Status

Im bestehenden Operationsregister sind nun additive `copy_groups` und
`copy_events` implementiert. Unveränderliche Absichten binden Planrevision,
Original plus höchstens zwei Sidecars, passende DB-Änderungen und Datei-/
Elternidentitäten. Zielanlage, Zielbesitz, geprüfte/persistierte Kopie,
DB-Absicht/-Ausgang und Quellentfernung erhalten eigene dauerhafte Phasen.
Alle Kopien müssen vor DB-Absicht geprüft sein; Quellentfernung verlangt
bestätigten DB-Nachherstand und erneut passende Dateien. Kein vorzeitiges
`confirmed` und keine Vermischung mit alten Datei-/DB-Journalschritten.

SQLite-Transaktionen, revisionsgebundene Ereignisse und striktes Replay
verhindern Teilbestätigungen und blinde Wiederholungen. Fehlerereignis und
Recovery-Sperre werden gemeinsam gespeichert. Gruppen werden konsistent
aufgelistet; Folgengruppen dürfen nur nach abgeschlossenen Dateiphasen
beginnen und keine Plan-/Asset-/Pfad-/Identitätskonflikte einführen.
Auch `files_complete` gibt weder den Gesamtabschluss noch Mapper-Restore frei.

Ein interner injizierbarer Kopierablauf prüft Voraussetzungen vor jeder
Mutation, kopiert und synchronisiert vor dem simulierten DB-Commit und
entfernt Quellen erst danach. Treiberfehler, Cancellation, weggefallene
Wartung, geänderter Operationszustand und Journalausfälle stoppen explizit;
ursprüngliche Fehler bleiben erhalten. Es gibt keinen produktiven Treiber,
keine Ausführungsroute und kein automatisches Wiederaufnehmen.

Der vorhandene Admin-Operationsstatus enthält nur bei vorhandenen Gruppen
eine optionale, transaktional konsistente `copyProgress`-Zusammenfassung.
Die strikte Frontendvalidierung und gemeinsame Anzeige in Ordnerorganisation
und Sicherungsverwaltung zeigen Zähler, offene Phase und Fehlercode.
Journalpfade/Hashes/Dateiidentitäten werden nicht ausgeliefert. Die UI erklärt,
dass gespeicherte Phasen keine aktuelle Prüfung oder Recovery-Freigabe sind.

Validierung: Gesamtbuild, strikter Frontend-API-Typecheck und 93 gezielte
Linux-Tests als Nicht-Root bestanden, ohne Fehler oder Skips. Die Tests prüfen sämtliche Einzeldatei-
Prozessabbruchgrenzen, Original mit beiden Sidecars, zwölf externe
Vorher-/Nachher-Fehlergrenzen, CAS, beschädigtes Journal, No-Overwrite,
Identitätsaustausch, volle Journalablage und unverändert wirksame
Abschluss-/Backup-/Schreibsperren. Echte private Dateien mit Datei- und
Verzeichnis-Sync; PostgreSQL-Commit ausschließlich simuliert.
Synthetische Browserprobe der Sicherungsverwaltung bestanden: Zähler und
Fehlercode, 390-Pixel-Ansicht ohne horizontalen Überlauf, ungültige Antwort
entfernt alte Statusangaben und hält den Import gesperrt. Auch vollständige
Zähler zeigen ausstehenden Gesamtabschluss und entsperren den Import nicht.
Keine echten Zugangsdaten oder produktiven Requests; Hilfsserver beendet.

Zusätzlicher, ausdrücklich freigegebener Serverversuch: eigener interner
Compose-Stack `mapper-e2e-6ad52af7` mit digest-gepinntem Immich 3.3.5,
PostgreSQL 16.10 und Redis, ohne Hostports oder produktive Mounts.
Ein selbst erzeugtes PNG (461 Byte) samt XMP wurde als externe Library
eingelesen. Realer Kopierablauf auf der NAS mit zwei Bind-Mounts bestanden:
gleiche Gerätekennung, verschiedene Mount-IDs, Rename tatsächlich `EXDEV`.
Datei-/Verzeichnissync und grundlegender Metadatenerhalt geprüft.

Ein echter DB-Commit unter einer nicht privilegierten Rolle mit ausschließlich
Pfadspalten-Updates änderte Original und Sidecar atomar; ein injizierter
Fehler nach dem ersten Update wurde zurückgerollt und ein Library-Update
wegen fehlender Rechte verweigert. SCRAM-Zugang über einen separaten
Unixsocket, Dump/Restore 16.16 unter getrennten Backup-/Restoreidentitäten
bestanden. Das Archiv (19.075.488 Byte) wurde in eine eigene DB restauriert,
Dateien ausdrücklich zurückkopiert und nur die Testinstanz auf diese DB
umgestellt. Original-API lieferte wieder exakt die synthetischen PNG-Bytes.

Dies ist kein vollständiger Produkt-E2E-Test: keine Albumauswahl-/Live-Photo-
Gesamtprüfung, kein produktiver Treiber, keine automatische Kompensation
oder Entsperrung. Testjournal bleibt `recovery_required`. Der gesamte
Teststack ist gestoppt und persistent erhalten; die ursprüngliche Test-DB
bleibt als Nachher-Evidenz, die konfigurierte Restore-DB passt zu den
wiederhergestellten Quellen. Restore ließ Owner/ACLs/Kommentare aus und
benötigte administrativ vorinstallierte Erweiterungen. Produktionscontainer
und echte Bilder blieben unverändert.

Weiterer echter NAS-Befund: Prozess 1026:100 legt in dieser Testfreigabe
Dateien mit UID 1024 an. Ein tatsächlich anderer Eigentümer (1025) konnte
nicht gesetzt werden (`EPERM`). Grundlegender Metadatenerhalt wurde nur
für die synthetischen Dateien mit mtime-Toleranz unter 1 ms geprüft,
nicht für ACLs/xattrs oder fremde Eigentümer. Vor dem produktiven Executor
ist der vollständige Erhalt nachzuweisen. Der Betreiber hat anschließend
ausdrücklich `strict-preserve` gewählt: Eigentümer, Rechte einschließlich
ACLs/erweiterter Attribute und erhaltenswerte Zeitstempel erhalten;
unprüfbare oder nicht sicher erhaltbare Fälle vor dem Lauf blockieren.
Keine Normalisierung, kein automatischer Root-Helfer. Regel und fehlender
Nachweis sind in Ordnerorganisation und Kopierstatus ausdrücklich sichtbar.
Der NFSv4-Client hat derzeit keine `getfacl`-/`getfattr`-/`nfs4_getfacl`-
Werkzeuge; der bisherige begrenzte Test ersetzt keinen vollständigen
ACL-/xattr-/Zeitstempelnachweis.

Eine anschließende Leseprobe ergänzt fehlende Werkzeuge ausschließlich
im eigenen Testimage `mapper-e2e-6ad52af7-metadata:v1`, nicht auf dem Host
oder im Produktivmapper. Als 1026:100 mit read-only synthetischem Mount
liefert POSIX-getfacl nur Basisrechte. Vollständige NFSv4-ACL-Abfrage und
`system.nfs4_acl` werden mit `Operation not supported` abgewiesen.
`nfs4_getfacl` liefert dabei sogar Exit 0: Dieser scheinbare Erfolg darf
niemals als vollständiger Metadatennachweis verwendet werden.
Gemäß `strict-preserve` bleiben nicht vollständig prüfbare NAS-Fälle
gesperrt. NAS-/NFS-seitige ACL-/Attributsichtbarkeit ist vor produktiver
Freigabe zu klären; keine automatischen Änderungen an NAS-Konfiguration,
Rechten oder Privilegien. Testhelper beendet, Stack weiterhin gestoppt.

Weiter offen: sichere produktive Linux-/NFS- und PostgreSQL-Treiber,
authentisierte DB-Sicherungs-/Restoreprüfung, Wartungsbindung und
ausdrückliche Recovery samt Kompensation/Gesamtabschluss. Quell-/Ziel-
Metadatenerhalt und Live-Photo-Gesamtgruppen müssen dabei nachgewiesen
werden. Auch Rückrichtung im Phasenmodell ist noch keine Gesamt-Recovery.
Keine produktiven Originale, PostgreSQL-Daten oder Deployments verändert.

### Vorheriger lokaler Folgeschritt: gekoppelte Kopier-Recovery-Diagnose

Vorhandenes Datei-/DB-Journal bleibt unverändert dauerhaft und gesperrt.
`assessCopyRecovery` ergänzt intern die gemeinsame read-only Auswertung
von einem Original, bis zu zwei Sidecars und passendem DB-Schritt.
Strikte Bindung von Operation, Richtung, Asset, Alben, unveränderter
Library und kanonischen Datei-/DB-Pfadänderungen; keine zusätzlichen
DB-Änderungen oder überlappenden Dateipfade.

Diagnosen: Kopie nicht begonnen/unvollständig, DB-Commit ausstehend,
DB-Ausgang unbestätigt, Quellentfernung ausstehend, Dateiausgänge unbestätigt,
Dateien am Ziel oder ausdrücklich nicht angewendet. Fehlende Quelle vor
Commit, fehlendes Ziel nach Commit, veränderte/unlesbare/nicht reguläre
Dateien sowie gemischte oder widersprüchliche DB-/Journalstände verlangen
manuelle Klärung mit schrittbezogenen Gründen. Kein implizites Wiederverwenden
von `not_applied`. Vorwärts- und Rückrichtung geprüft.
Alle Ausgaben tragen `automaticRecoveryAllowed: false`; keine Mutation,
Journalbestätigung oder Freigabe. Kein neuer UI-/API-Endpunkt.

Validierung: Backendbuild und 53 gezielte Linux-Tests als Nicht-Root
bestanden, 0 Fehler/Skips. Neue Tests decken Vorwärts-/Rückrichtung,
Original plus zwei unterschiedliche Sidecars, 180 Kombinationen aus
Datei-/DB-Beobachtungen, Journalwidersprüche, gemischte DB-Stände,
exakte Transaktions-/Pfadbindung und ungültige Eingaben ab. Echte
synthetische Kopie ohne Überschreiben mit Ziel-Dateisync und erneut
geöffnetem SQLite-Journal geprüft: passende Kopie erkannt, beschädigtes
Ziel blockiert, Quelle erhalten, kein Journalzustand durch Diagnose geändert.
Bestehende Datei-/DB-Journal-, Timeline-, Neustart- und Schreibsperrentests
bleiben grün. Keine Aussage zu produktivem NFS, dauerhafter
Verzeichnis-Persistierung oder ausgeführter PostgreSQL-Transaktion.

Das bestehende Legacyjournal blockiert zu Recht DB-Absichten während
offener Dateischritte. Die Auswertung hebt das nicht auf; inzwischen
ergänzt das oben beschriebene getrennte Phasenmodell die Zwischenzustände,
ohne Legacy-`confirmed` vorzuziehen. Sidecar-Asset-Zugehörigkeit, Live-Photo-Gesamtgruppe,
Alias-/No-Overwrite-Sicherheit und frische, stabile Beobachtungen bleiben
Collector-/Executorpflicht. Auch „Dateien am Ziel“ ist kein Gesamtabschluss.
Kein Deployment oder produktiver Datei-/DB-/Scan-/Restorezugriff.

### Vorheriger lokaler Folgeschritt: gemeinsame Speicherpools in der Vorschau

Optionale serverseitige `capacityPoolId` je `ORGANIZATION_ROOTS`-Freigabe
implementiert: 1–64 ASCII-Buchstaben/Ziffern, `_` und `-`; ungültige Werte
verhindern den Start. Nur ein SHA-256-Wert gelangt in die Dateivorschau,
kein Rohwert in die Ordnerfreigaben-API. Rootkonfiguration und Poolhash sind
snapshot-/revisionsgebunden; Änderungen erfordern neue Einzelvorschauen.
Keine Migration, Legacy-Vorschauen/Entwürfe bleiben lesbar.

Gleiche beobachtete Geräte oder konfigurierte Pools verbinden Ziele transitiv.
Pro Gruppe aktiven deduplizierten BigInt-Kopierbedarf summieren und kleinste
freie Zielbeobachtung verwenden; nie freie Kapazitäten addieren.
Unterschiedliche Poolkennungen teilen gleiche Geräte nicht auf.
Widersprüchliche Root-/Zielzuordnungen einschließlich vorhanden/fehlend
verweigern den Vergleich mit HTTP 409. Backend, Frontendparser, verschlüsselte
Entwürfe und Mapper-Backup/Restore behalten und validieren die Evidenz.
UI nennt Kapazitätsgruppen, Betreiberangabe statt physischem Nachweis und
warnt vor fehlenden Zuordnungen. Keine zusätzliche Medienbackupanforderung.

Validierung: Frontend-/Backendbuild und strikter Frontend-API-Typecheck
bestanden. Insgesamt 101 unterschiedliche gezielte Linux-Tests in
gekoppelten Teilmengen ohne Fehler/Skips: Konfigurationsgrenzen, echte
read-only Ordnerbeobachtung, 51/52/53 Byte für 52 Byte gemeinsamen Bedarf,
transitive und reihenfolgeunabhängige Gruppierung, exakte große BigInts,
Dedup-/Skipregeln, Konfigurationsbindung, widersprüchliche Zuordnungen,
Frontendparser, verschlüsselte Vorschau-/Planpersistenz, Mapper-Backup/
Restore und gekoppelte Quell-/Ziel-/Ausschluss-APIs. Abschließender
41-Test-Lauf prüfte zusätzlich die Rohwertauslassung der Admin-API.

Isolierte Browserprobe mit echter Vergleichskomponente und APIparsern,
ausschließlich synthetischen HTTP-Antworten: zwei unterschiedliche
Gerätekennungen mit gemeinsamem Pool zeigen eine Gruppe; 52/51 Byte
unzureichend, exakt 52/52 Byte gedeckt. Ohne Poolzuordnung zwei
Gerätegruppen und ausdrückliche Warnung. Keine Medienbackupanforderung;
409 entfernt die alte Kapazitätsanzeige. Tastaturauswahl und 390-Pixel-
Ansicht ohne horizontalen Überlauf bestanden. Temporäre Route entfernt,
Testserver beendet und Probetab auf leerer Seite; keine Live-Anmeldung.

Die vom Betreiber gemeldeten NAS-Medienverzeichnisse gehören auf dessen
Angabe hin in einen gemeinsamen Pool. Es wurde keine produktive
Konfiguration, kein Mount und kein Deployment geändert. Physischer
Alias-/Poolnachweis, Quotas, Schreib-/Renamefähigkeit sowie DB-Sicherungs-,
Journal- und Recovery-End-to-End-Gates bleiben offen.

### Vorherige Klarstellung: keine zusätzliche Bildersicherung durch den Mapper

Betreiber hat den Vertrag ausdrücklich bestätigt: unabhängige Bildersicherung
in eigener Verantwortung; der Mapper verlangt/erstellt keine zusätzliche
Original-/Sidecarkopie als Backup und kein Medienbackupziel. Für spätere
Moves bleiben geprüfte Immich-DB-Sicherung, dauerhaftes Dateijournal und
geprüftes Rückverschieben Pflicht. DB-Restore allein setzt Dateien nicht
zurück. Mapper-ZIP-Sicherungen bleiben unverändert und davon getrennt.
Dies ersetzt ältere Aussagen zum zusätzlichen Datei-Backup-Grundbedarf.

Die UI zeigt diesen Bedarf nicht mehr und unterscheidet temporären
Move-Kopierplatz von Backup. `fileBackupBytes` bleibt ausschließlich für
Snapshot-/Revisions-/Backupkompatibilität erhalten, unverändert validiert
und ohne zusätzliches Kapazitätsgate. Gleiche HDD beweist über getrennte
Mounts keinen Rename; konservativer Kopierplatz bleibt erforderlich.
Beim späteren Kopierweg Quelle erst nach dauerhaft gespeicherter und
geprüfter Zielkopie, DB-Commit und Journalnachweis entfernen. Unbekannte
Zustände, belegte Rückziele oder Dateiänderungen stoppen die Recovery.

Die gemeldeten NAS-Medienverzeichnisse teilen laut Betreiber dieselbe HDD;
logische Poolzuordnung war zu diesem Zwischenstand noch offen. Kein Deployment, keine Mountänderung,
keine Moves, Scans oder produktiven DB-Schreib-/Restorezugriffe.
Ausführbare Datei-Recovery und vollständige Wartungs-/Sicherungsgates
bleiben Implementierungsarbeit, nicht bereits nachgewiesene Funktionen.

Validierung dieser Anpassung: Frontend-/Backendbuild und strikter
Frontend-API-Typecheck bestanden. 45 gezielte Linux-Tests ohne Fehler/Skips
für Gesamtkapazität, verschlüsselte Entwürfe, Ausschlüsse und Mapper-
Backup/Restore bestanden. Zusätzliche Grenze geprüft: 26 Byte freier
Zielplatz für 26 Byte Original/Sidecar genügen ohne weitere Medienbackup-
Reserve; 25 Byte werden als unzureichend erkannt. Dies prüft die Vorschau,
nicht die noch ausstehende Move-/Recovery-Ausführung.

### Lokaler Folgeschritt vom 02.12.2026: persistierte Quell-Ausschlüsse und globale Klärung

Auf ausdrückliche Betreiberentscheidung keine automatische globale Skip-/
Moveentscheidung bei widersprüchlicher Quell-Auswahl. Separate UI-Aktion
übernimmt die geprüfte diagnostische Auswahl in eine gespeicherte
Teilvorschau. Ausgeschlossene IDs, Gründe, Live-Photo-Verweise und
Evidenzrevision bleiben getrennt von echten Dateien. Kein Dateilesen,
Fingerprint, Aliasnachweis oder Kopierbedarf für Ausschlüsse.
Aktive Quellen behalten sämtliche bisherigen Prüfungen. Teilvorschau immer
`checksPassed=false`; vollständig ausgeschlossene Alben weiterhin HTTP 409.
POST erstellt, GET lädt; PUT behält bestehende Ausschlüsse unverändert.
Veraltete Evidenzrevision/Gründe verweigern die Übernahme.

Mehralbum-Vergleich zeigt die Union ausgeschlossener Quellen samt ausgewählten
Live-Photo-Partnern, betroffenen und ausschließenden Alben. Explizite globale
Bestätigung oder Neubearbeitung aller betroffenen Einzelvorschauen ohne
Ausschlüsse erforderlich. Unbestätigte Ausschlüsse sind offen, keine
normalen globalen Ziel-Skips. Bei widersprüchlichen alten Einzelständen wird
keine erfolgreiche Dateineuprüfung behauptet; zunächst Konfliktanzeige,
Zielauflösung/Planspeicherung gesperrt. Eine ausdrücklich schreibende
Globalausschluss-Aktion prüft zuerst nur Metadaten/DB-Eignung ohne Medienzugriff
(auch bei inzwischen geheilten ausgeschlossenen Quellen), berechnet alle ausgewählten Einzelvorschauen neu,
prüft sie abschließend zweimal und ersetzt erst danach sämtliche Stände
atomar mit Compare-and-Swap. Gemeinsames Bytebudget und 120-Sekunden-Frist
gelten auch für vorbereitende Vorschaulesungen. Geänderte/geheilte
Gründe, neue Blocker, konkurrierende Änderungen oder Prüfungsausfälle
verhindern jede Teilübernahme.

Gesamtentwürfe speichern bestätigte/offene Quellen explizit. Vorschau-/Plan-
Validierung und verschlüsseltes Backup/Restore bleiben abwärtskompatibel;
keine Schemamigration. Höchstens 1.000 Dateizuordnungen einschließlich
Mehrfachzählungen plus ungeprüfter Ausschlusseinträge pro Vergleich.
Gespeicherte Bestätigungen werden nach erneutem Vergleich erst ausdrücklich
übernommen und erneut geprüft. Keine Ausführungsfreigabe.

Validierung: 83 gekoppelte Linux-Tests als Nicht-Root bestanden, 0 Fehler/Skips:
echte Teilprüfung mit Original/Sidecar und nicht lesbarer Offlinequelle,
Reason-/Revisionbindung, POST/GET/PUT, Admin-/Operationsgates, gemischte
Quell-Konflikte, gültige Live-Photo-Ausschlüsse, 1.000er-Grenze,
exaktes gemeinsames Bytebudget (156 bestanden / 155 verweigert),
geheilte/geänderte Gründe, Batch-CAS-Rollback, Planspeicherung/-Reload/
Versionskonflikte und verschlüsseltes Backup/Restore samt Ablehnung
gefälschter Ausschlüsse vor Änderung des aktuellen Zustands.

Isolierte Browserprobe mit echten Svelte-Komponenten/API-Parsern und
ausschließlich synthetischen HTTP-Antworten bestanden: ausdrückliche
Teilvorschau, ungeprüfte Quellen ohne Dateiplatzhalter, Konfliktanzeige/
gesperrte Direktauflösung, anfangs unbestätigte Checkbox, Tastaturbestätigung,
globale Neuberechnung mit exakten IDs und aktualisierten Einzelrevisionen,
Planspeicherung, Reload ohne automatische Übernahme, ausdrückliche
Wiederübernahme mit Recheck, offene Bestätigungen, Auswahländerung ohne alte
Zusammenfassung, 409-Fehler, Albumwechsel und Legacy-Vorschau ohne Ausschlüsse.
390-Pixel-Ansicht ohne horizontalen Überlauf. Temporäre Fixture entfernt
und lokaler Server beendet. Keine Live-Anmeldung/Medienzugriffe.

Weiter lokal offen: Export-/Mount-/Speicherpool-Zuordnung, vollständige
Kapazität für DB-Sicherung und Journal, Wartungs-/Journal-/Recovery-End-to-End-Gates
und echte Creator-Vorschau/-Ausführung. Der Admin-Haupteinstieg und persönliche
Konfigurationsprofile sind inzwischen vorhanden. Kein eigener Commit/Push und kein
Deployment. Live bleibt `immich-gpx-mapper:overall-drafts-20261202-111615`;
Update erst nach neuer Freigabe und verschlüsselter Sicherung.
Keine Moves, Scans, PostgreSQL-Schreibzugriffe oder produktiven Restores.

### Vorheriger lokaler Folgeschritt vom 02.12.2026: explizite Quell-Skips in der Evidenzprüfung

Nach lokalem Kapazitätsbaustein selbstständig weitergearbeitet. Neue
Quell-Auswahl in der Datei-/Datenbankevidenzprüfung: blockierte Quellen
explizit überspringen, gültig verknüpfte blockierte Live-Photo-Assets als
gemeinsame Gruppe. Auswahl und Zurücksetzen lösen vollständige neue
read-only Prüfungen der verbleibenden geeigneten Originale/Sidecars aus.
Übersprungene Dateien werden nicht gelesen und sind ausdrücklich ungeprüft;
Metadaten-/Album-/DB-Rechecks umfassen weiterhin das ganze Inventar.

API akzeptiert höchstens 1.000 eindeutige Entscheidungen/512 KiB mit
bekannten erwarteten Gründen und vorheriger Evidenzrevision. Die Revision
bindet Immich-Version, Album-/Asset-/Librarydaten und Quellpfadkonfiguration,
nicht Dateiinhalte oder Entscheidungen. Veraltete Stände und Gründe werden
vor Dateizugriff mit HTTP 409 verweigert. Fehlerhafte Eingaben/halbe
Live-Photo-Paare ergeben HTTP 400. Ohne Body weiterhin Vollprüfung.
API gibt nur den Hash, Gruppenkennungen, Gründe und bestehende Zähler aus;
keine Hostpfade oder Zugangsdaten.

Wichtige Grenze: **nur flüchtige diagnostische Teilprüfung**, keine
Überspring-Freigabe für Moveplanung. Zielprüfung, gespeicherte Dateivorschau
und Gesamtentwurf übernehmen die Auswahl nicht und verweigern blockierte/
teilweise geprüfte Quellen weiterhin. Auch vollständig übersprungene
Auswahl ist kein Move-Nachweis. UI markiert noch ungeprüfte Auswahländerung,
Teilprüfung und fehlende aktive Quellen. Albumwechsel/Reload/Fehler
verwerfen den Stand; verspätete alte Albumantworten werden ignoriert.
Keine Migration, Persistenz oder Änderung bestehender Entwürfe/Backups.

Isolierte Browserprobe mit echter Svelte-Komponente/API-Parsern und
ausschließlich injizierten synthetischen HTTP-Antworten: gemeinsame
Live-Photo-Auswahl, gebundene Revision und zwei Entscheidungen, sichtbare
Teilprüfung, Verwerfen/Vollprüfung, verspätete erfolgreiche Antwort des
alten Albums, HTTP-409 ohne alte Zusammenfassung, Reload und Tastaturauswahl
bestanden; 390-Pixel-Ansicht ohne horizontalen Überlauf.
Temporäre UI-Fixture entfernt, Server beendet; keine Live-Anmeldung,
produktiven Dateien, Freigaben oder Mounts verwendet.

Abschlussvalidierung: vollständiger Frontend-/Backend-Build und strikter
Frontend-API-Typecheck bestanden. Das bisherige `value.counts`-Narrowingproblem
wurde im direkt bearbeiteten Evidenzparser durch eine lokale, geprüfte
Record-Referenz behoben. 48 gezielte Linux-Tests als Nicht-Root bestanden,
0 Fehler/Skips: API-Admin-/Bodygrenzen, ungültige/doppelte Entscheidungen,
veraltete Revision/Gründe, Live-Photo-Gruppen, Parser-/Requestbindung,
gemischtes Album mit echtem geeignetem Original/Sidecar und nicht lesbarer
Offlinequelle, unveränderte Bytegrenzen, Reset und weiterhin verweigerte
Zielplanung bei Teil-Evidenz sowie Vorschau-/Gesamtentwurfregressionen.
`git diff --check` sauber. Kein eigener Commit/Push.

Damals nächster Vertrag, inzwischen im obigen Folgeschritt umgesetzt: persistierte
Quell-Ausschlüsse mit Inventar-/Grundbindung vor der Dateivorschau und
eindeutiger Mehralbum-Semantik. Ausgeschlossene Quellen dürfen dabei
niemals als fingerprintgeprüft oder global konfliktfrei erscheinen.
Export-/Mount-/Speicherpool-Zuordnung, vollständige Backupzielkapazität,
Wartungs-/Journal-/Recovery-Gates bleiben ebenfalls offen.
Noch kein Deployment: laufendes Image unverändert
`immich-gpx-mapper:overall-drafts-20261202-111615`; für ein gemeinsames
Mapper-Update neue Freigabe und verschlüsselte Sicherung erforderlich.
Keine Moves, Scans, PostgreSQL-Schreibzugriffe oder produktiven Restores.

### Lokaler Folgeschritt vom 02.12.2026: Gesamtkapazität und Datei-Backup-Grundbedarf

Auf Wunsch lokal weitergearbeitet; keine neue Deploymentfreigabe erteilt.
Neue vollständige Dateivorschauen enthalten zusätzlich die opaque
Ziel-Gerätekennung `filesystem.targetDeviceId`. Sie stammt aus der bereits
beobachteten Zielverzeichnisidentität und ist snapshotgebunden; keine
zusätzlichen Datei-Reads oder Kapazitätsabfragen. Verschiedene Gerätekennungen
desselben Zielverzeichnisses führen im Vergleich zu HTTP 409.

Die globale Resolution weist bei vollständiger Geräteevidenz `capacity`
aus. Bereits deduplizierte aktive Originale und Sidecars werden pro
beobachtetem Dateisystem summiert; als verfügbar gilt der kleinste Wert
aller zugehörigen Zielbeobachtungen aus dem letzten Vergleichspass.
Einzeln ausreichende Albumziele können dadurch gemeinsam als zu klein
erkannt werden. Freier Platz eines anderen Geräts gleicht keinen Fehlbetrag
aus. Gleichheit von Bedarf und verfügbarer Kapazität ist bytegenau gedeckt;
gerechnet wird mit BigInt auch oberhalb der sicheren Number-Gesamtsumme.
Dateiblocker reduzieren den konservativen Kopierbedarf nicht.
Globale Skips und ungelöste Assets fehlen im aktiven Teilbedarf;
lokale Einzelalbum-Skips sind weiterhin keine globalen Entscheidungen.

Separater `fileBackupBytes`-Grundbedarf: je eine vollständige zusätzliche
Kopie der aktiven Originale und Sidecars. Kein Gesamtbackup-Nachweis:
DB-Dump, Mapper-Sicherung, Journal, Verschlüsselung/Archiv, Aufbewahrung
und Overhead kommen hinzu; Backupziel und dessen Kapazität sind nicht geprüft.
Bei gemeinsamem Speicherpool addiert sich der Bedarf zum Zielkopierbedarf.
Getrennte NFS-Gerätekennungen können denselben Pool verbergen; Quotas,
Schreibrechte, Reserven und tatsächlicher zusätzlicher Plattenverbrauch
sind ebenfalls nicht nachgewiesen. Es wird kein Platz reserviert und
kein Move freigegeben, auch nicht bei null Dateien oder gedecktem Teilbedarf.

Alte Vorschauen und versionierte Entwürfe ohne Gerätekennung bleiben
lesbar/restorefähig, ohne optionalen `capacity`-Nachweis. UI fordert neue
Einzelvorschauen an. Gespeicherte Kapazitätswerte erscheinen ausdrücklich
als alte Momentaufnahme; Übernahme nur nach frischem Vergleich. Die
Frontend-Parser und Plan-/Backupvalidierung rechnen die Ausgabe nach,
statt einen übergebenen Erfolgsstatus zu übernehmen. Freier Platz bleibt
außerhalb der Vorschau-/Vergleichsrevision; die neue Entwurfrevision bindet
die vollständige gespeicherte Ausgabe.

Isolierte Browserprobe mit echter Svelte-Komponente, echten API-Parsern und
ausschließlich injizierten synthetischen HTTP-Antworten bestanden:
52 Byte Gesamtbedarf bei 26 Byte freiem Platz trotz einzeln ausreichender
Ziele, separater 52-Byte-Datei-Backup-Grundbedarf, Speichern/Laden als alte
Momentaufnahme, explizite Übernahme und Recheck, Legacywarnungen sowie
sichtbarer Alias-409 ohne stehenbleibende Kapazitätszusammenfassung.
390-Pixel-Ansicht ohne horizontalen Überlauf. Keine produktive Anmeldung
oder Medienfreigabe benutzt. Fixture und Server anschließend entfernt/beendet;
verschlüsselte Persistenz und Restore werden unabhängig davon in den
Backendtests geprüft, nicht durch diese injizierte Browserprobe behauptet.

Abschlussvalidierung: vollständiger Frontend-/Backend-Build bestanden.
57 gezielte Linux-Tests als Nicht-Root: 56 bestanden, 0 fehlgeschlagen,
1 erwarteter Plattform-Skip (Guard außerhalb Linux). Windows zusätzlich:
beide opaque Identitätsdigests und der Plattformguard, 3 bestanden.
Tests umfassen bytegenaue Grenzen, kombinierte Engpässe, getrennte Geräte,
große Summen, Originale/Sidecars, globale Entscheidungen, lokale Skips,
Blocker, letzte Recheck-Beobachtungen ohne Vorschauänderung, gefälschte
Kapazitätsausgaben, Legacy- und verschlüsselte Entwurf-Roundtrips sowie
Backup/Restore mit Geräteevidenz. Strikter Frontend-API-Check weiterhin
nur mit der bekannten `value.counts`-Diagnose, keine neue Typdiagnose.
`git diff --check` sauber. Kein eigener Commit/Push.

Noch nicht deployed; auch der vorherige Identitätsbaustein bleibt lokal.
Laufendes Image weiterhin `immich-gpx-mapper:overall-drafts-20261202-111615`.
Keine Moves, Scans, PostgreSQL-Schreibzugriffe oder produktiven Restores.
Vor einem gemeinsamen Update neue Freigabe und verschlüsselte Mapper-Sicherung
einholen; nur den Mapper aktualisieren, anschließend beide vorhandenen
synthetischen Vorschauen neu berechnen und Vergleich/Entwurf normal prüfen.
Keine Live-Aliasdateien oder Mountänderungen. Als nächste offene Planung:
Export-/Mount-/Speicherpool-Zuordnung und Backupzielnachweis; danach
Quellen-Skip-Workflow und weiterhin die Wartungs-/Journal-/Recovery-Gates.

### Lokaler Folgeschritt vom 02.12.2026: Dateisystemidentitäten zwischen Alben

Neue Einzelalbumvorschauen übernehmen die bereits beobachteten Datei- und
Elternverzeichnisidentitäten für Originale und Sidecars sowie die Identität
des Zielverzeichnisses. SHA-256-Kennungen aus Device/Inode vermeiden
Rohwerte/Mapper-Hostpfade in API und Entwurf. Vorhandene gepinnte
Deskriptorprüfungen, Mount-Grenzen, gemeinsame Bytebudgets und zwei
Vergleichs-Lesedurchläufe bleiben erhalten; keine zusätzlichen Datei-Reads.
Die vollständige optionale `filesystem`-Evidenz ist an den Snapshot gebunden.
Teilweise vorhandene Quellidentitäten werden nicht stillschweigend
als vollständige Vorschau gespeichert.

Vergleich und Gesamtentwurf-Speicherung prüfen alle Referenzen, auch lokal
übersprungene Assets. Unterschiedliche Original-/Sidecar-Referenzen derselben
Dateisystemquelle, verschiedene Immich-Zielpfade desselben Zielverzeichnisses,
widersprüchliche Identitäten gemeinsamer Quell-/Zielpfade sowie Quell/Ziel-
Überlappungen unter unterschiedlichen Pfaden ergeben HTTP 409.
Es erfolgt keine automatische Alias-Zusammenführung. Globale Ziel-/Skip-
Entscheidungen umgehen diese Vorprüfung nicht; zuerst Quell-/Zielzuordnungen
manuell klären und die Einzelvorschauen neu berechnen.

Die Vergleichsantwort hat nur bei vollständig vorhandener Evidenz
`filesystemChecked=true`. Legacy-Vorschauen und vorhandene Gesamtentwürfe
ohne das optionale Feld bleiben lesbar und restorefähig, aber ohne diesen
Nachweis. UI weist bei alten Ständen auf fehlende Identitäten hin; echte
Neuberechnung erzeugt neue Snapshot-Revisionen. Frontend-Parser übernimmt
die vollständigen Kennungen, kontrolliert Pfad-/Identitätsbeziehungen und
weist unbegründete Prüfstatus zurück. Persistierte Entwürfe und Backups
behalten die Evidenz und werden beim Lesen/Restore nachgerechnet.

Getrennte NFS-Exporte können unterschiedliche Geräte-/Inode-Kennungen
für dasselbe Objekt liefern. Diese Prüfung erkennt beobachtete Aliase,
beweist aber keinen vollständigen Alias-Ausschluss. Export-/Mount-Zuordnung
und weitere Ausführungsgates bleiben ausdrücklich offen.

Frontend-/Backend-Build bestanden. 94 gezielte Linux-Tests als Nicht-Root:
93 bestanden, 0 fehlgeschlagen; der nur außerhalb Linux anwendbare Guard-Test
ist dort erwartungsgemäß übersprungen. Dieser Guard und der Identitätsdigest
wurden zusätzlich nativ unter Windows geprüft: 2 bestanden, 0 übersprungen.
Neue Tests decken echte Hardlinks und zwei Freigaben desselben Verzeichnisses
bei getrennten Album-Leseprüfungen, Original-/Sidecar-Aliase, Zielaliase,
Quell/Ziel-Überlappung, widersprüchliche Beobachtungen, lokale Skips,
Snapshotbindung, Teil-Evidenz, Frontend-Roundtrip, unveränderte gespeicherte
Entwürfe/Vorschauen bei API-Fehlern und Backup/Restore mit Identitäten ab.
Strikter Frontend-API-Check zeigt nur die bekannte `value.counts`-Diagnose.
Die UI-Hinweise sind gebaut, die Parserzustände gezielt getestet; keine
Live-UI-/NAS-Aliasprobe für diesen lokalen Folgeschritt ausgeführt.

Noch nicht deployed. Laufendes Image bleibt
`immich-gpx-mapper:overall-drafts-20261202-111615`.
Die neue Evidenz ändert Einzelvorschau-Snapshots; nach einem freigegebenen
Update beide synthetischen Vorschauen neu berechnen, statt alte Versionen
ungeprüft zu übernehmen. Keine Aliasdateien auf der Zielinstallation
anlegen und keine produktiven Mounts verändern.
Für Deployment und normale read-only Live-Probe ist eine neue Freigabe
erforderlich: verschlüsselte Mapper-Sicherung, ausschließlich Mapper-Update
und Neuberechnung/Vergleich/Gesamtentwurf-Probe der beiden bestehenden
synthetischen Alben; keine Moves, Scans, PostgreSQL-Schreibzugriffe oder Restores.
Als nächster lokaler Baustein: Gesamtkapazität pro beobachtetem Dateisystem
und gesonderter Backupbedarf, ohne Quota-/Schreibrechte-Scheinnachweis.

### Folgeschritt vom 02.12.2026: dauerhaft versionierte Gesamtentwürfe

Der vorhandene Mehralbum-Vergleich kann vollständige Gesamtentwürfe jetzt
ausdrücklich im Mapper speichern. Die read-only Vergleichs-API bleibt ohne
Speicherung; neue Admin-Routen `GET/POST .../album-organization/plans` und
`DELETE .../plans/:planId` verwenden dieselbe persönliche Authentifizierung.
Speichern verlangt die geprüfte Vergleichskennung, vollständige globale
Entscheidungen und die erwartete gespeicherte Plan-Version. Alle Quellen und
Ziele werden erneut zweimal gelesen; abschließende Admin-, Key-, Operations-
und Einzelvorschauversions-Gates sowie ein transaktionaler Plan-Versionscheck
verhindern Übernahme bei zwischenzeitlichen Änderungen.

`organization_plans` speichert je Konto und genau dieser Albumauswahl den
neuesten verschlüsselten Gesamtentwurf, maximal 100 je Konto und 16 MiB
Klartext je Entwurf. Der Inhalt bindet Konto, Plan-ID, neue zufällige Version,
SHA-256-Revision und Speicherzeit. Vollständige Einzelvorschauen, geprüfte
Entscheidungen, aktive Zuordnungen, Skips, Konflikte, Dateizähler und Blocker
werden gespeichert und beim Lesen aus validierten Vorschauen nachgerechnet.
Keine Versionshistorie, kein Journal und keine Ausführung: Zustand stets
`draft`, `executionAllowed=false`. Auch ungelöste, blockierte oder leere
Entwürfe dürfen gespeichert werden, nicht aber ausgeführt.

Die UI lädt den gespeicherten Entwurf mit den ausgewählten Vorschauen und
zeigt ihn ausdrücklich als alte Momentaufnahme. Keine automatische
Entscheidungsübernahme nach Reload: erst frischen Vergleich mit identischen
Vorschauversionen berechnen, dann gespeicherte Entscheidungen ausdrücklich
übernehmen und erneut lesend prüfen. Andere Vorschauversionen sperren die
Übernahme; fehlgeschlagene oder verspätete Antworten verwerfen alte geprüfte
Zusammenfassungen. Ersetzen und Verwerfen sind an die geladene Plan-Version
gebunden. Einzelalbumvorschauen bleiben unverändert.

Bestehender Mapper-Backup-Lock koordiniert Speichern/Verwerfen und markiert
erfolgreiche Änderungen dirty. Die neue Tabelle gehört zum verschlüsselten
Backup; Restore validiert sämtliche Entwürfe mit dem gesicherten Schlüssel,
bevor Mapper-Daten geändert werden. Backups älterer Versionen ohne
Plan-Tabelle bleiben importierbar und leeren aktuelle Entwürfe. Frühere
Mapper-Versionen akzeptieren Backups mit dieser neuen Tabelle nicht.

Frontend-/Backend-Build und 80 gezielte Linux-Tests als Nicht-Root bestanden
(0 fehlgeschlagen, 0 übersprungen). Neue Tests decken Kontobindung,
Neuspeichern gleicher Evidenz mit neuer Revision, stale Update/Delete,
parallel geänderte Gesamtpläne, beschädigte/falsch zugeordnete Inhalte,
genau 100 Entwürfe, Überschreiten von 16 MiB, strikten Frontend-Roundtrip,
Backup/Restore und ältere Backups ab. Der strikte Frontend-API-Check zeigt
weiterhin nur die bekannte `value.counts`-Diagnose, keine neue Diagnose.

Isolierte Browserprobe mit echter Fastify-Adminauth/SQLite und ausschließlich
synthetisch injizierter Immich-/Dateievidenz bestanden: Speicherung eines
Originals samt Sidecar (zwei Dateien, 26 Byte), Reload, ausdrückliche
Entscheidungsübernahme mit erneuter Prüfung, globaler Skip/Null-Dateien,
ungelöster Entwurf, zwischenzeitlich geänderte Plan-Version, andere
Vorschauversionen, präzises Verwerfen, verspätete Antwort nach Albumwechsel,
Tastatur-Speichern und schmale Darstellung ohne horizontalen Überlauf.
Dabei gefundene Property-Reihenfolgeabhängigkeit im Frontend-
Entscheidungsparser behoben und durch einen nichtleeren Speicher-/Lese-
Roundtrip-Test abgesichert.
Temporäre Fixture-Dateien, Server und Testdatenbank sind entfernt.

Update und Live-Probe wurden anschließend ausdrücklich freigegeben:
verschlüsselte Mapper-Sicherung, nur Mapper-Update und Speichern/Laden/
Verwerfen von Gesamtentwürfen für die beiden vorhandenen synthetischen Alben.
Vor-Update-Sicherung:
`mapper-backup-20261202T101614161Z-3b4f0de1-16ed-4d04-bc5a-733d06422288.zip`,
1412198 Byte, NAS-Dateigröße und Verschlüsselungsheader `IMGMAPB1` geprüft.
Rückfallimage:
`immich-gpx-mapper:rollback-before-overall-drafts-20261202-111615`.
`immich-gpx-mapper:overall-drafts-20261202-111615` gebaut, Runtime-Store-
Exports geprüft und ohne Registry-Veröffentlichung übertragen. Image-Layer
und vollständiger Transferarchiv-Hash stimmen überein. Nur Mapper-Stack
über Portainer aktualisiert: HTTP 200, `Prune=false`, `PullImage=false`;
Immich-Stack unverändert, Transferarchive entfernt.
Health HTTP 200, Running=true, Restart-Zähler 0, UID:GID 1026:100.
Neue Plan-Tabelle leer und vorhanden, beide verschlüsselten Einzelvorschauen
erhalten, Originalhash unverändert, Ziel leer, Test-Mount weiterhin read-only.
Keine neuen Alben oder Medien, Moves, Scans, direkten PostgreSQL-
Schreibzugriffe oder Restores.

Nach erneuter manueller Admin-Anmeldung bestand die authentifizierte
Gesamtentwurf-Live-Probe ausschließlich an beiden bestehenden Testalben:

- Beide Einzelvorschauen nach der Bereitstellung frisch berechnet.
  Die Snapshot-Revisionen sind in dieser Bereitstellung nicht identisch mit
  den vorherigen Ständen; keine alten Kennungen ungeprüft übernommen.
  Originalpfad, Dateigröße und SHA-256 bleiben unverändert.
- Zweites Album vorübergehend mit Originalordner als Ziel: ein Asset,
  zwei Ziele und ein Konflikt. Globales leeres Ziel ergibt einen gespeicherten
  Entwurf mit einer Datei, 147104 Byte, beiden Albumzuordnungen und null
  Dateiblockern; Einzelalbumvorschauen durch Speichern unverändert.
- Ein verschlüsselter Plan-Datensatz wurde im laufenden Container mit
  dem Runtime-Store und bestehendem Schlüssel erfolgreich validiert;
  Zustand `draft`, `executionAllowed=false`.
- Reload erhält den gespeicherten Entwurf als alte Momentaufnahme.
  Keine automatische Übernahme; ausdrücklich übernehmen erst nach erneutem
  identischem Vergleich, anschließend Entscheidungen nochmals prüfen.
- Neuspeichern unveränderter Evidenz erzeugt neue Revision und `versionId`.
  Erneuter Speicherrequest mit der alten Revision ergibt HTTP 409.
- Originalziel-Entwurf enthält weiterhin `target_occupied` und
  `target_unchanged`; Skip-Entwurf enthält null Dateien/null Byte;
  ungelöster Entwurf enthält einen Konflikt/null aktive Dateien.
  Alle gespeicherten Zustände bleiben ausdrücklich nicht ausführbar.
- Konfliktfreier Vergleich bei gemeinsamem leerem Ziel lässt sich ebenfalls
  mit leerer Entscheidungsliste speichern: eine deduplizierte Datei.
  Präzises versioniertes Verwerfen bestand; alle Testentwürfe entfernt.

Abschließend beide Einzelvorschauen ohne Skips für das leere Testziel
gespeichert. Aktuelle Revisionen:
`ad2828a92f85651cf5d27ce962c816be328863247cb83a2b75cd9be35088807e`
(erstes Album) und
`a93da39e060fd872d6d0c33c23fade94b11d13c8b5a62883b178f315e6c7e316`
(zweites Album).
Abschlussprüfung: zwei verschlüsselte Einzelvorschauen, null Gesamtentwürfe,
Originalhash unverändert, Ziel leer, Health HTTP 200, Running=true,
Restart-Zähler 0, UID:GID 1026:100, Test-Mount weiterhin read-only.
Als nächste lokale Sicherheitsbausteine bleiben Dateisystem-Alias-/
Quellidentitätsprüfung zwischen Alben und Gesamtkapazität/Backupbedarf.
Wartung, tatsächliche Schreibtests, ausführbares Journal und Recovery
bleiben gesonderte Gates; kein Live-Start aus einem Gesamtentwurf.

### Folgeschritt vom 02.12.2026: globale Zielentscheidungen

Der vorhandene Mehralbum-Vergleich erlaubt jetzt ausdrückliche Ziel- oder
Überspringen-Entscheidungen für seine Konfliktassets. Standard bleibt
ungelöst, ohne automatische Zielwahl. Die vorhandene Konfliktberechnung
wird unverändert wiederverwendet; Entscheidungen enthalten die vollständigen
erwarteten Ziel-/Albumoptionen.

Die Antwort enthält zusätzlich eine deterministische SHA-256-Vergleichskennung
über die sortierten gespeicherten Albumrevisionen. Der bestehende read-only
Endpunkt akzeptiert optional `expectedComparisonId` und `decisions`
(höchstens 1000 Entscheidungen, Request-Limit 1 MiB).
Anwenden liest alle Quellen und Ziele erneut unter derselben gemeinsamen
Frist und demselben Bytebudget. Veraltete Kennung oder gespeicherte Revisionen
führen zu 409, doppelte, fremde oder nicht angebotene Entscheidungen zu 400.
Die bisherigen Admin-, Key-, Schema-, Versions- und Operationsprüfungen
gelten weiterhin; Rollen, Key und gespeicherte Revisionen werden am Ende
nochmals kontrolliert.

Live-Photo-Paare benötigen dasselbe Ziel oder gemeinsames Überspringen.
Die UI setzt Entscheidungen an den Konfliktpartnern gemeinsam, der Server
verweigert geteilte Ziele und halbe Skips. Aufgelöste Assets bleiben an
alle beteiligten Alben gebunden. Originale und Sidecars werden dedupliziert,
Dateinamenskollisionen für die aktiven globalen Zuordnungen neu berechnet.
Belegte Ziele und Library-Blocker bleiben erhalten. Die Antwort zeigt aktive
Assets, global übersprungene Assets, verbleibende Konflikte, Dateizahl,
konservativen Kopierbedarf und konkrete Dateiblocker. Noch ungelöste Assets
sind nicht in den Dateizählern enthalten und verhindern eine vollständige
Planung; null aktive Assets sind kein Move-Plan.

Diese globalen Entscheidungen sind bewusst noch flüchtig. Es gibt keine
neue Tabelle, keine dauerhafte Gesamtplanung und keinen Move-Start.
Neuladen, Auswahlwechsel und neue Vergleichsprüfung verwerfen Entscheidungen;
die gespeicherten Einzelalbumvorschauen und der Backup-dirty-Zustand bleiben
unverändert. Aliasprüfung zwischen Dateisystempfaden verschiedener Alben,
Gesamtkapazität, dauerhaft versionierter Gesamtplan, Wartung, Backup-/
Recovery-Gates und Ausführung bleiben offen.

Frontend-/Backend-Build und 75 gezielte Linux-Tests als Nicht-Root bestanden
(0 fehlgeschlagen, 0 übersprungen). Der strikte Frontend-API-Vergleich gegen
HEAD zeigt keine neuen Diagnosen; die bestehende `value.counts`-Diagnose
bleibt unverändert.
Isolierte Browserproben mit echter Mapper-Admin-API/SQLite und ausschließlich
synthetisch injizierter Immich-/Dateievidenz bestätigten ausdrückliche
Zielwahl, beibehaltene Zielblocker, globalen Skip ohne leeren Scheinerfolg,
Rückkehr zu ungelöst, gemeinsam behandelte Live-Photo-Ziele und Skips,
schmale Darstellung, Tastaturbedienung, Fehler mit Verwerfen alter
Entscheidungen, Reload und verspätete Antwort nach Albumwechsel.
Temporäre Server, Testdatenbank und Fixture-Dateien sind entfernt.

Update und Live-Probe wurden anschließend ausdrücklich freigegeben:
verschlüsselte Mapper-Sicherung, ausschließlich Mapper-Update und erneute
Vorschau-/Konfliktprüfungen mit den beiden vorhandenen synthetischen Testalben.
Vor-Update-Sicherung:
`mapper-backup-20261202T090741997Z-45ec7454-cdc1-408e-9956-9b8c3227a3b7.zip`,
1412196 Byte, NAS-Datei und Verschlüsselungsheader `IMGMAPB1` geprüft.
Das Image `immich-gpx-mapper:global-decisions-20261202-100741` wurde gebaut,
seine Resolver-Runtime geprüft und ohne Registry-Veröffentlichung übertragen.
Image-Layer und vollständiger Transferarchiv-Hash stimmen lokal/entfernt überein.
Rückfallimage: `immich-gpx-mapper:rollback-before-global-decisions-20261202-100741`.
Ausschließlich Mapper-Stack via Portainer aktualisiert (HTTP 200,
`PullImage=false`, `Prune=false`); Immich-Stack unverändert.
Transferarchive sind entfernt. Health HTTP 200, Running=true, Restart-Zähler 0,
UID:GID 1026:100, synthetischer Mount weiterhin read-only.
Beide verschlüsselten Einzelalbumvorschauen sind erhalten, Originalhash
unverändert, Testziel leer. Keine neuen Alben oder Medien, Moves, Scans,
direkten PostgreSQL-Schreibzugriffe oder produktiven Restores.
Nach erneuter manueller Admin-Anmeldung bestand die authentifizierte
Live-Probe ausschließlich an den beiden vorhandenen synthetischen Alben:

- Zweites Album vorübergehend mit Originalordner als Ziel gespeichert:
  ein Asset, zwei Zielzuordnungen, ein ursprünglicher Konflikt;
  Standardauswahl ausdrücklich ungelöst.
- Globales leeres Testziel: ein aktives Asset, beide Albumzuordnungen
  erhalten, eine Datei, 147104 Byte, null ungelöste Konflikte und
  null Dateiblocker.
- Globaler Originalordner: Zielkonflikt aufgelöst, aber `target_occupied`
  und `target_unchanged` bleiben als Dateiblocker erhalten.
- Globaler Skip: ein übersprungenes Asset, null aktive Assets,
  null Dateien und null Byte; keine Move-Freigabe.
- Zurück zu ungelöst: ein verbleibender Konflikt, null aktive Dateien.
  Auswahländerungen verbergen sofort die alte geprüfte Zusammenfassung.
- Gespeicherte Einzelalbumvorschauen vor/nach den globalen Prüfungen
  vollständig identisch; Reload verwirft die flüchtige globale Auswahl.

Abschließend zweites Album wieder für das leere Testziel ohne Skips
gespeichert. Beide ursprünglichen Vorschauversionen wieder bestätigt:
`3462129a9c2ab8a8beebb557682e43760421e9936f06a962fa75198b89255b47`
und `de56edc37ba2cba8a072c949743e250481dd450dcb98be6da7ee8dc50e8e07e1`.
Abschlussprüfung: genau zwei verschlüsselte Vorschauen, Originalhash
unverändert, Ziel leer, Health HTTP 200, Running=true, Restart-Zähler 0,
Test-Mount read-only. Live-Photo-Verhalten wurde nur mit den lokalen
synthetischen Fixtures geprüft; keine weiteren Medien angelegt.

### Folgeschritt vom 02.12.2026: Mehralbum-Zielvergleich

Neue read-only Admin-API `POST /api/admin/album-organization/preview-comparison`
und Vergleichsabschnitt innerhalb der bestehenden gespeicherten
Album-Dateivorschau. Zwei bis zehn Alben werden anhand eigener gespeicherter
Vorschauen und erwarteter Revisionen verglichen. Die UI lädt die sichtbare
Albumliste über den bestehenden persönlichen Key und zeigt vor der Prüfung
die gespeicherten Ziele und Versionen. Fehlende Vorschauen werden explizit
gemeldet; es gibt keine stillschweigende Zielannahme.

Alle Quellen einschließlich Sidecars und übersprungener Assets werden
zweimal mit gemeinsamer 120-Sekunden-Frist und gemeinsamem Leselimit
geprüft. Höchstens 1000 Dateizuordnungen einschließlich Mehrfachzählungen.
Das verbleibende Bytebudget wird separat weitergereicht; der Snapshot bleibt
an das ursprüngliche konfigurierte Limit gebunden. Gleiche Asset-Ziele
werden durch den bestehenden Konfliktbaustein dedupliziert, abweichende
Ziele mit ihren Albumzuordnungen angezeigt. Widersprüchliche Quellevidenz,
veraltete Snapshots und konkurrierende Revisionen blockieren den Vergleich.
Adminrolle, persönlicher Key, Operationsstatus und gespeicherte Revisionen
werden nach der Prüfung nochmals kontrolliert.

Einzelalbum-Skips sind ausdrücklich keine globalen Zielentscheidungen;
alle Assets bleiben im Vergleich. Kein Gesamtplan wird gespeichert,
kein Move-Start freigegeben. Globale Zielentscheidungen, Live-Photo-Gruppen,
Dateinamenskollisionen zwischen Alben, Gesamtkapazität, Journal-Ausführung
und Recovery-Gates bleiben offen.

Frontend-/Backend-Build und 62 gezielte Linux-Tests als Nicht-Root
bestanden (0 fehlgeschlagen, 0 übersprungen); der echte
Vorschau-Collector ist einschließlich stabiler Snapshot-Bindung bei
abnehmendem Lesebudget geprüft. Isolierte Desktop- und schmale Browserproben
mit echter Mapper-Admin-API/SQLite und ausschließlich synthetisch injizierter
Immich-/Dateievidenz bestätigten Konfliktanzeige, fehlende Vorschau,
Verwerfen alter Ergebnisse bei Auswahlwechsel, Tastaturbedienung und
Ignorieren einer verspäteten Antwort nach Albumwechsel.
Der zusätzliche strikte Frontend-API-Abgleich zeigte keine neuen
TypeScript-Diagnosen gegenüber HEAD. Die globale Backup-Hook-Einstufung
behandelt den Vergleich als read-only; erfolgreicher Vergleich verändert
den Backup-dirty-Zustand nicht. Temporäre UI-Server, Datenbank und
Fixture-Dateien wurden entfernt.
Die Bereitstellung und ein Mehralbum-Live-Test wurden danach ausdrücklich
freigegeben: verschlüsselte Mapper-Sicherung, Mapper-Update und Anlage
eines zweiten rein synthetischen Albums mit dem vorhandenen Testasset.
Vor-Update-Sicherung:
`mapper-backup-20261202T081300685Z-f11df503-6084-475d-9b40-0f2cf4bf9d4b.zip`,
1410724 Byte, NAS-Datei und Verschlüsselungsheader `IMGMAPB1` geprüft.
Das lokale Image `immich-gpx-mapper:preview-comparison-20261202-091258`
wurde gebaut, seine Runtime geprüft, ohne Registry-Veröffentlichung
übertragen und ausschließlich der Mapper-Stack via Portainer aktualisiert
(HTTP 200, `PullImage=false`, `Prune=false`). Übertragungsarchiv-Hash
und lokale/entfernte Image-Layer stimmen überein. Rückfallimage:
`immich-gpx-mapper:rollback-before-comparison-20261202-091258`.
Transferarchive sind entfernt. Health HTTP 200, Running=true,
Restart-Zähler 0, UID:GID 1026:100, synthetischer Mount weiterhin read-only.
Der bestehende verschlüsselte Vorschau-Eintrag blieb erhalten;
Originalhash unverändert und Testziel weiterhin leer.

Das freigegebene zweite Testalbum wurde über die authentifizierte
Immich-API angelegt (HTTP 201):
`GPX Mapper - Synthetischer Mehralbum-Test`,
Album-ID `5e87034c-1f2e-4570-a9ef-fc8af0a5ca91`, ausschließlich das bereits
vorhandene Testasset `51cfd20a-84cf-49ca-9cde-5ca56a18f711`.
Keine neuen Medien, Moves, Scans, direkten PostgreSQL-Schreibzugriffe oder
produktiven Restores. Die Albumanlage ist ein ausdrücklich freigegebener
Immich-API-Schreibzugriff. Nach erneuter manueller Mapper-Anmeldung
bestand der authentifizierte Mehralbum-Live-Test über Desktop-UI und API:

- Beide Alben mit Ziel `target-preflight-test`: ein eindeutiges Asset,
  eine deduplizierte Asset-Zielzuordnung, null Konflikte; HTTP 200 mit
  `no-store`, keine globale Ausführungsfreigabe in der Antwort.
- Zweites Album mit dem bestehenden Originalordner als abweichendem Ziel:
  Einzelvorschau korrekt durch `target_unchanged` und `target_occupied`
  blockiert; Vergleich zeigt zwei Zuordnungen und genau einen Zielkonflikt
  mit den richtigen Album-/Zielpaaren.
- Individuelles Überspringen im zweiten Album: leeres Einzelprogramm
  korrekt gesperrt; globaler Zielkonflikt bleibt ausdrücklich ungelöst.
- Zweites Album abschließend wieder auf das leere Testziel gesetzt,
  Skips zurückgesetzt, ursprüngliche Revision wieder erreicht.
  Reload zeigt den gespeicherten Stand als alte Momentaufnahme.
  Abschließender Vergleich erneut dedupliziert; die gespeicherten
  Vorschau-Antworten vor und nach dem Vergleich sind bytegleich.

Zwei verschlüsselte synthetische Vorschau-Einträge bleiben gespeichert,
beide für `target-preflight-test`, jeweils eine aktive Originaldatei
mit 147104 Byte und ohne Skips. Der Vergleich selbst bleibt ungespeichert.
Abschließende read-only Prüfung: Originalhash unverändert, Ziel leer,
Health HTTP 200, Running=true, Restart-Zähler 0, Test-Mount read-only.
Keine Medien-Moves, Scans, direkten PostgreSQL-Schreibzugriffe oder
produktiven Restores. Globale Konfliktentscheidungen und ausführbare
Gesamtplanung bleiben der nächste Implementierungsblock.

### Teilstand vom 02.12.2026: gespeicherte Dateivorschau

Die bestehende Album-Zielvorprüfung ist intern in einen wiederverwendbaren
Detail-Inspector und die unveränderte bisherige Zählerantwort aufgeteilt.
Darauf baut eine neue einzelne Albumvorschau auf: Originale und referenzierte
Sidecars mit Immich-Quell-/Zielpfaden, Größen, SHA-256, unveränderter Library
und konkreten Datei-Blockern. Hostpfade und Secrets bleiben serverseitig.
Die bestehende vollständige Quellevidenz ist Voraussetzung; blockierte
Quellen können in dieser Teilvorschau noch nicht aufgelöst werden.

Der Zielordner wird vor und nach der Vorschau mit sicheren Linux-Handles
auf Verzeichnisidentität und Mount-ID geprüft. Der verfügbare Speicher
wird lesend ermittelt und exakt mit der Summe aller nicht übersprungenen
Original-/Sidecar-Bytes verglichen. Dies ist bewusst ein konservativer
Kopierbedarf ohne Same-Filesystem-Abzug, ohne Backup-Reserve und ohne
Quoten-/Schreibberechtigungsnachweis.

Administratoren können ganze geprüfte Assets samt Sidecars ausdrücklich
überspringen; Live-Photo-Paare müssen gemeinsam behandelt werden.
Geplante Namenskollisionen werden für die verbleibenden Dateien erneut
berechnet. Alle Assets übersprungen bedeutet kein Move-Plan, nicht Erfolg.
Entscheidungen werden an einen SHA-256-Snapshot und die Vorschau-Version
gebunden. Anwenden liest sämtliche Quellen und Ziele erneut, auch
übersprungene Assets; geänderte Evidenz oder gleichzeitige Änderungen
am gespeicherten Stand werden mit 409 abgewiesen. Freie Blöcke sind
nicht Teil des Snapshot-Hashes, werden aber bei jeder Prüfung frisch
bewertet. Nach Fehlern bleibt der alte gespeicherte Stand unverändert,
wird aber nicht als aktueller Erfolg angezeigt.

Neue Admin-API mit `GET/POST/PUT/DELETE` für
`/api/admin/album-organization/albums/:albumId/preview`, jeweils `no-store`.
POST berechnet einen neuen Stand und setzt Entscheidungen zurück; PUT
wendet nur verifizierte Überspringen-Entscheidungen an; DELETE entfernt nur
den eigenen Mapper-Stand mit passender Version. Das bestehende persönliche
Key-, Versions-, Schema-, Operations- und Admin-Modell bleibt erhalten.
Adminrolle, Key und Operationsstatus werden vor dem Speichern nochmals
geprüft. Die vorhandenen Mapper-Schreib-/Backup-Sperren gelten auch für
das Speichern und Verwerfen der Vorschau.

Neue Tabelle `organization_previews` mit Benutzer-FK und einem aktuellen
Stand je Konto/Album. AES-GCM verwendet den bestehenden Mapper-Key;
der verschlüsselte Inhalt ist zusätzlich an Konto und Album gebunden.
Grenzen: 100 Vorschau-Alben je Konto, 16 MiB Klartext je Stand.
Optimistische Versionsprüfung und Speichern erfolgen atomar in SQLite.
Wiederöffnen der Datenbank, Kontentrennung, Löschkaskade, beschädigte
Verschlüsselung und exakt die Speichergrenzen sind getestet.
Mapper-Backup/-Restore berücksichtigt die Tabelle und prüft importierte
Vorschauen mit dem gesicherten Key. Ältere Sicherungen ohne diese Tabelle
bleiben importierbar und entfernen aktuelle Vorschauen. Die gespeicherten
Vorschauen gelten nach einem Restore weiterhin nur als alte Momentaufnahmen.

Die Album-UI zeigt den eigenen gespeicherten Stand auch nach Neuladen,
kennzeichnet ihn dann als nicht erneut geprüft und sperrt Entscheidungen
bei abweichender Ordnerauswahl. Ungespeicherte Checkbox-Änderungen,
Fehler und verspätete Antworten werden getrennt behandelt.
56 gezielte Linux-Tests als Nicht-Root bestanden (0 übersprungen), darunter
echte synthetische Original-/Sidecar-Fingerprints, Kapazitätsgrenzen,
Konfliktauflösung, API-Kontentrennung, konkurrierende Speicherungen,
Adminentzug während der Prüfung, Backup-/Restore-Kompatibilität und
Ablehnung beschädigter verschlüsselter Vorschauen vor einem Restore.
Frontend-/Backend-Build erfolgreich. Ein zusätzlicher strikter
TypeScript-Abgleich der Frontend-API gegen HEAD zeigte keine neuen
Diagnosen; die bereits bestehende Diagnose zu `value.counts` bleibt
unverändert und wurde nicht fachfremd korrigiert.

Isolierte Browserproben mit echter Admin-API/SQLite-Speicherung und
synthetisch injizierter Quellevidenz bestätigten Desktop (1440 x 1000),
schmale Darstellung ohne horizontalen Überlauf, Tastaturbedienung,
Konflikt -> Überspringen -> konfliktfreier Stand, Reload,
Ablehnung geänderter Quellen, alte Antworten bei Ordnerwechsel,
komplett übersprungene Auswahl und Verwerfen des gespeicherten Standes.
Temporärer Container und Testdatei wurden nach den Proben entfernt.
Während der lokalen Proben blieb die produktive Zielvorprüfung unverändert;
keine Moves, Scans oder Immich-Schreibzugriffe.
Mehralbum-Zielkonflikte, Quellen-Skip-Workflow und die ausführbare
Gesamtplanung mit Wartung, Backup und Journal bleiben offen.

Die Bereitstellung und ein synthetischer Live-Test der Mapper-Vorschau-
Speicherung wurden danach ausdrücklich freigegeben. Vor dem Update wurde
die vorhandene verschlüsselte Mapper-Sicherung
`mapper-backup-20261202T073823385Z-2c19186f-ff1a-4a53-afea-e9016d55fd9d.zip`
erstellt; NAS-Datei, Verschlüsselungsheader und Größe 1407841 Bytes
sind bestätigt. Das neue lokale Image
`immich-gpx-mapper:move-preview-20261202-083809` wurde gebaut, seine
Preview-Runtime geprüft und ohne Registry-Veröffentlichung übertragen.
Lokale und entfernte Layer stimmen überein; Rückfallimage:
`immich-gpx-mapper:rollback-before-preview-20261202-083809`.
Die Transferarchive sind entfernt. Nach abgelaufener Portainer-Session
meldete sich der Betreiber erneut manuell an. Der Mapper-Stack wurde
anschließend erfolgreich über Portainer mit unveränderten Umgebungs-
variablen und `PullImage=false` aktualisiert (HTTP 200).
Der Immich-Stack blieb unverändert.
Aktueller Mapper-Tag: `immich-gpx-mapper:move-preview-20261202-083809`,
Health HTTP 200, Restart-Zähler 0, Benutzer 1026:100, Test-Mount weiterhin
read-only. Nach erneuter manueller Mapper-Anmeldung bestand der
authentifizierte Live-Test am synthetischen Album: HTTP 200 mit `no-store`,
eine aktive Originaldatei, 147104 Byte Kopierbedarf, erwartete Quell-/
Zielpfade und SHA-256, keine Blocker, unveränderte Library.
Neuladen zeigte den gespeicherten Stand ausdrücklich als alte Momentaufnahme.
Überspringen des einzigen Assets ergab korrekt null aktive Dateien,
null Byte und keine Move-Freigabe. Erneutes Berechnen setzte die Entscheidung
zurück und ergab dieselbe ursprüngliche Revision.
Ein verschlüsselter Vorschau-Eintrag bleibt als synthetischer Teststand
gespeichert; der Payload enthält keine Klartext-Quellpfade.
Die abschließende read-only Dateiprüfung bestätigte erneut den unveränderten
Originalhash und das leere Testziel. Keine Moves, Immich-Schreibzugriffe,
Scans oder produktiven Restores wurden ausgeführt.

Die interne Konfliktberechnung verlangt für eine Entscheidung inzwischen
den vollständigen angezeigten Stand der Ziel- und Albumzuordnungen. Werden
bei einer erneuten Berechnung andere Zuordnungen geliefert, wird die
Entscheidung abgelehnt. Ein weiterer isolierter Abgleich meldet belegte
geplante Dateiziele und verweigert unvollständige Beobachtungen. Beide
Bausteine sind noch nicht an eine Vorschau oder Ausführung angeschlossen
und garantieren weder aktuelle Daten noch unveränderte Zielpfade.
Ein interner Abgleich leitet die Konflikte außerdem aus je einer übergebenen
Bestandsaufnahme pro ausgewähltem Album ab; fehlende oder doppelte Aufnahmen
werden abgewiesen. Ein gemeinsames künstliches Asset zweier Alben wurde mit
einer isolierten Immich-Testinstanz geprüft. Die Herkunft und Aktualität
der Aufnahmen sowie Albumzuordnungen außerhalb der Auswahl muss der spätere
Aufrufer gesondert absichern.
Ein weiterer Lesebaustein sammelt für Immich 3.3.5 Album-Asset-IDs
über den persönlichen Key und prüft Seitenfolge, Dubletten, Anzahl und
erneute Albummetadaten. Die Albumansicht bietet Administratoren eine
explizit gestartete, rein lesende Bestandsprüfung; die Admin-API gibt nur
Albumkennung und Anzahl zurück. Die Prüfung ist auf 100.000 Assets pro
Album begrenzt und erzeugt keine atomare Aufnahme oder Move-Vorschau.
Neben simulierten mehrseitigen Antworten wurden ein leeres und ein mit einem
künstlichen Bild befülltes Album sowie fehlendes Albumleserecht in einer
isolierten Immich-Testinstanz geprüft. Ein weiterer Lauf prüfte 1.001
synthetische Asset-Zeilen über mehrere echte API-Seiten; für 1.000 davon
gab es keine Bilddateien.

Ein interner kombinierter Leser kann für bis zu 1.000 Album-Assets
Immich-Assetdetails zweimal lesen und erkennbare zwischenzeitliche
Änderungen an Album und Details abweisen. Er wurde mit künstlichen Daten
auf einer isolierten Immich-3.3.5-Instanz geprüft. Die Albumansicht erlaubt
eine ausdrückliche Detailprüfung und zeigt nur aggregierte Statusanzahlen,
keine Asset-IDs oder Dateipfade. Sidecar- und vollständige Datenbankreferenzen,
Dateizugriff und Library-Zuordnung bleiben ungeprüft; die Aufnahme ist keine
atomare Momentaufnahme oder Freigabe.

Für zwei bis zehn ausgewählte sichtbare Alben kann ein Administrator auch
gemeinsame Assets rein lesend prüfen. Das Ergebnis gruppiert Anzahlen nach
Albumkombinationen; Asset-IDs und Pfade werden nicht an den Browser
übertragen. Insgesamt sind höchstens 100.000 Asset-Zuordnungen zulässig.
Dies sind mögliche Konfliktkandidaten, keine Prüfung tatsächlicher Ziele,
keine atomare Momentaufnahme und keine Move-Vorschau oder Freigabe. Die
manuelle Auflösung tatsächlicher Zielkonflikte ist noch nicht verfügbar.

Ein interner Datei-Fingerabdruckbaustein prüft bereits geöffnete reguläre
Dateien stückweise und erkennt während der Prüfung feststellbare Änderungen.
Er kann Beobachtungen für die bestehende Recovery-Klassifikation liefern,
öffnet aber keine Pfade und beweist weder deren unveränderte Zuordnung noch
eine externe Schreibsperre. Der Metadatenvergleich erkennt insbesondere bei
grober Zeitstempelauflösung nicht zwangsläufig jede parallele Änderung. Er
ist nicht an produktive Aktionen angebunden.
Ein interner Aufrufer kann die Fingerabdruckberechnung inzwischen nach
sicherer Wurzelnavigation auf eine einzelne reguläre Quelldatei anwenden.
Er erkennt nur beobachtbare Änderungen und belegt weder eine dauerhafte
Pfadbindung noch die Zuordnung eines Immich-Pfads zum Mapper-Dateisystem.
Eine interne, nicht konfigurierte Präfixzuordnung für synthetische Pfade
verbindet Immich-Pfadzeichenketten mit freigegebenen Wurzelkennungen, weist
aber die reale Mount- oder Library-Zuordnung nicht nach.
Ein interner, lesender Evidenzsammler verbindet Album- und Assetaufnahmen
mit Dateifingerabdrücken und einem expliziten Gesamt-Lesebudget. Anschließende
erneute Metadatenprüfungen erkennen nur beobachtbare Änderungen; Sidecars,
echte Mount-Zuordnung und eine atomare Momentaufnahme fehlen weiterhin.
Interne Sidecar-Bausteine berücksichtigen die gespeicherte Originalreferenz
vor den beiden XMP-Namensvarianten und trennen bearbeitete Referenzen.
Ein interner lesender PostgreSQL-Baustein wurde nur mit einer synthetischen
Testrolle und Testdaten geprüft. Die Anbindung an API/UI und ein
vollständiger Sidecar-Preflight fehlen.

Im Ordnerbrowser kann ein Administrator für die vorläufige Auswahl nun den
verfügbaren Dateisystem-Speicherplatz rein lesend abfragen. Die API validiert
die freigegebene Wurzel und öffnet den Ordner erneut ohne Symlink- oder
Mount-Ausbruch. Die Anzeige ist keine Reservierung oder Schreibfreigabe;
Quotas, Schreibrechte und der erforderliche Platz werden nicht geprüft.
Tests mit künstlichen Daten decken insbesondere Administratorzugriff,
ungültige Pfade, Symlinks, Mount-Grenzen und die Anzeige ab.
Ein weiterer interner Linux-Baustein prüft einzelne Dateizielnamen relativ zu
einem bereits geöffneten Verzeichnis. Existierende Einträge einschließlich
defekter Symlinks werden als belegt erkannt; Lesefehler führen nicht zu einer
„frei“-Meldung. Die Prüfung ist noch nicht mit der Vorschau verbunden und
ersetzt weder eine externe Schreibsperre noch eine spätere erneute Prüfung.
Ein interner Aufrufer kombiniert diese Beobachtung inzwischen mit der
Kollisionsprüfung geplanter Dateiziele und erneuter sicherer
Wurzelnavigation. Er ist noch nicht mit einer Vorschau oder Ausführung
verbunden; abweichende Pfade können weiterhin dasselbe Verzeichnis meinen.
Offensichtlich übereinstimmende Geräte-/Inodebeobachtungen werden abgelehnt,
abweichende Werte schließen insbesondere NFS-Aliase jedoch nicht aus.

Die erste Repository-/Upstream-Bestandsaufnahme vom 30.11.2026 ist im
Umsetzungsplan festgehalten. Wiederverwendbar sind bestehende Admin-
Berechtigungsprüfungen, persönliche Immich-Keys und Fastify-Testmuster.
Die Zielversion Immich 3.3.5 wurde inzwischen live bestätigt. Creator 2.0.3
mit `immichpy==9.2.4` passt zur veröffentlichten
Kompatibilitätsmatrix für diese Version, bleibt aber bis zu Integrationstests
ein Kandidat. Der dokumentierte
`DELETE_CONFIRM`-Dry-Run gilt nicht für CREATE. Der CREATE-Vorschauplan muss
unabhängig berechnet werden. Es wurden keine Änderungen an der produktiven
Immich-Installation vorgenommen.

Ein ergänzender Quellabgleich mit Immich 3.3.5 zeigt eine wichtige Abweichung
von der Word-Spezifikation: `sidecarPath` ist kein Feld der `asset`-Tabelle;
Sidecar-Pfade werden in `asset_file` referenziert. Die Details und Quellen
stehen im Umsetzungsplan. Der lokale Docker-Dienst und die üblichen lokalen
Immich-/Mapper-Ports waren nicht erreichbar. Lesende SSH-Prüfungen bestätigten
Immich 3.3.5, PostgreSQL 16.10 und die wesentlichen Schema-Spalten
einschließlich `asset_file`. Eine ausdrücklich freigegebene, ausschließlich
lesende Abfrage von Schema-/Rechtemetadaten lieferte Spalten, Constraints,
Indizes, Trigger und RLS-Status für `asset_file`, `asset` und `library`;
Asset- und Albumzeilen wurden nicht abgefragt. Alle drei Tabellen haben keine
RLS-Policies und RLS ist deaktiviert. Die Verbindung wurde als `immichuser`
ausgeführt; diese Rolle ist Superuser, umgeht RLS und hat DML-/TRUNCATE-
Rechte auf allen drei Tabellen. Sie darf keinesfalls im Mapper verwendet
werden. Ein `default_transaction_read_only` schützt nicht vor einem
privilegierten Zugang außerhalb dieser Abfrage. Die 101 Namen der laufenden
Immich-Migrationen stimmen
mit dem offiziellen Tag 3.3.5 überein; ein vollständiger Schema- und
Migrationsinhaltsvergleich steht noch aus. Ein neuer interner read-only
Preflight vergleicht inzwischen die `asset_file`-Spalten, Schlüssel,
CASCADE-Fremdschlüssel, Update-Trigger und RLS-Einstellung fail-closed mit
der Referenz für Immich 3.3.5. Er wurde ausschließlich an der isolierten
synthetischen Immich-Datenbank geprüft. Für `asset` und `library` kontrolliert
er zusätzlich die erforderlichen Spalten, reguläre Tabellen ohne RLS und
SELECT-Rechte auf allen vom Snapshot gelesenen Spalten. Vollständige
Typ-/NULL-, Constraint-, Index- und Trigger-Fingerprints für diese Tabellen
sowie Migrationsinhalte fehlen weiterhin; der Preflight ist deshalb noch
kein vollständiges Schema-Gate. Er ist mit dem Admin-Evidenzendpunkt
verbunden, aber nicht mit einem Move. `pg_dump` und `pg_restore` 16.10 sind
auf dem NAS vorhanden, aber ein produktives Backup/Restore wurde nicht
ausgeführt.
Eine dedizierte Nicht-Superuser-Laufzeitrolle ohne DDL- oder Schreibrechte
und mit ausschließlich benötigten SELECT-Spalten muss erstellt und isoliert
geprüft werden. Die Anwendung weist solche überprivilegierten Rollen nun im
Schema-Preflight ab. Keine produktive Datenbank- oder Dateischreibvorgänge
sind freigegeben.

Ein zusätzlicher interner PostgreSQL-Leser kann begrenzte Asset-/Library-
Snapshots in einer read-only Repeatable-Read-Transaktion aufnehmen
(einschließlich externem/offline/gelöschtem Status, Prüfsumme,
Live-Photo-Verknüpfung und Library-Import-/Ausschlussregeln). Er wurde nur
mit der eingeschränkten Testrolle in einer isolierten synthetischen
Immich-Datenbank geprüft. Der interne Evidenzverbund vergleicht nun die
gemeinsamen API-/DB-Felder mit einer simulierten Immich-API, weist
Abweichungen ab und wiederholt den Datenbank-Snapshot nach der Dateiprüfung,
um erkennbare Änderungen an Assets oder Libraries abzulehnen. Ein interner
Eligibility-Analyzer blockiert unsichere Assets standardmäßig, akzeptiert
nur ursachengebundene Skip-Entscheidungen und verlangt bei Live-Photos
gemeinsames Überspringen oder Verschieben zum selben Ziel. Diese Logik ist
im Evidenzfluss vor das Fingerprinting geschaltet, sodass blockierte/offline
Originale nicht geöffnet werden. Blockierende Gründe werden in der
Albumansicht gezeigt; das UI bietet noch keine Skip-Auflösung. Prüfsumme,
externer Status, Assettyp und Library-Regeln sind noch keine vollständigen
Vorschauentscheidungen; vollständige `asset`-/`library`-Fingerprints und
Migrationsinhaltsvergleich fehlen.

Eine optionale PostgreSQL-Verbindung kann nun über die Variablen
`IMMICH_POSTGRES_HOST`, `IMMICH_POSTGRES_PORT`, `IMMICH_POSTGRES_DATABASE`,
`IMMICH_POSTGRES_USER` und `IMMICH_POSTGRES_PGPASS_FILE` konfiguriert werden;
eine Passwortdatei wird statt eines Passworts in der Prozessumgebung erwartet.
Die zusätzlichen `ORGANIZATION_SOURCE_MAPPINGS` werden beim Start validiert
und auf konfigurierte `ORGANIZATION_ROOTS` beschränkt. Für synthetische Tests
kann der bereits auf dem Docker-Host vorhandene Testordner im GPX-Mapper-
container read-only unter demselben Pfad eingebunden werden. Der Betreiber
hat diesen Mount inzwischen in Portainer ergänzt und den Stack neugestartet.
Auf dem Docker-Host wurde bestätigt, dass der laufende Mapper den Mount unter
demselben Pfad mit `RW=false` sieht und sein Container-Benutzer `1026:100`
das Verzeichnis traversieren und lesen kann. Der vollständige isolierte
PostgreSQL-/Sidecar-Test lief danach erfolgreich; RLS, Views und fehlende
Lesespalten wurden fail-closed abgewiesen, und Testcontainer sowie -netz
wurden entfernt. Die produktive Datenbank wurde nur bezüglich Schema- und
Rechtemetadaten gelesen; Asset-/Albumzeilen und Mediendateien wurden nicht
gelesen, und es erfolgten keine Änderungen. Die PostgreSQL-Verbindungs-
variablen sind im laufenden Stack jetzt gesetzt. Die PGPASS-Datei ist
read-only gemountet, Modus `0600`, Eigentümer `1026:100` und im Mapper
lesbar. `immich_gpx_reader` wurde über eine separate read-only Verbindung
erfolgreich authentifiziert: benötigte Spalten-SELECTs auf `asset_file`,
`asset` und `library` sind vorhanden; Superuser-, Schreib-, BYPASSRLS-,
DDL-Rechte und Rollenmitgliedschaften fehlen. Die Verbindung las nur
Rollen-/Rechtemetadaten.
`ORGANIZATION_ROOTS` ist gesetzt; `ORGANIZATION_SOURCE_MAPPINGS` fehlt noch.
Am 01.12.2026 wurde das lokale Image `immich-gpx-mapper:local-check`
erfolgreich gebaut; `psql`, `pg_dump` und `pg_restore` wurden darin mit
Version 16.16 ausgeführt. Dieses Image wurde weder veröffentlicht noch im
laufenden Mapper bereitgestellt; dessen PostgreSQL-Client fehlt weiterhin.
Nach ausdrücklicher Betreiberfreigabe wurde im bestehenden Portainer-Stack
ausschließlich der Immich-Server-Mount
`/mnt/nas/Daten/temp/dockertest:/external/dockertest:ro` ergänzt und der
Stack ohne Image-Pull aktualisiert. Mount `RW=false`, Lesbarkeit als
`1026:100` und Immich-Ping wurden danach geprüft.
Das selbst erzeugte, unpersönliche Testbild
`album-folder-synthetic-001.png` (256 x 256 Pixel, 147104 Bytes) liegt im
Testordner; sein SHA-256 blieb nach dem Import unverändert:
`e4dba30bcf0125b18cc55780e7a8be679797dc1da57403e4b843aa02aae30fa4`.
Die separate Bibliothek `GPX Mapper – Synthetischer Test`
(`8386e730-5412-40f2-b96f-2c87b394068e`) enthält ausschließlich den
Importpfad `/external/dockertest`; nur diese Bibliothek wurde gescannt.
Das Testalbum `GPX Mapper - Synthetischer Album-Ordner-Test`
(`e4cf173e-1b05-4460-8ca6-b0ec9eeb6249`) enthält verifiziert genau das
Asset `51cfd20a-84cf-49ca-9cde-5ca56a18f711` mit
`originalPath=/external/dockertest/album-folder-synthetic-001.png`.
Damit ist die Zuordnung bestätigt:
`[{"immichPrefix":"/external/dockertest","rootId":"dockertest","segments":[]}]`.
Scan und Albumanlage erzeugten ausdrücklich freigegebene synthetische
Immich-Datenbankeinträge. Keine produktiven Medien wurden verschoben oder
bearbeitet. Nach weiterer ausdrücklicher Deployment-Freigabe wurde das
lokal gebaute Image per SSH auf den Docker-Host übertragen und im bestehenden
Portainer-Mapper-Stack als
`immich-gpx-mapper:evidence-20261201-ae8552e` eingetragen; zugleich wurde die
bestätigte Quellpfadzuordnung gesetzt. Kein Git-Push und keine
Registry-Veröffentlichung. Das bisherige Image bleibt unter
`immich-gpx-mapper:rollback-before-evidence-20261201` erhalten.
Der Mapper wurde ohne Image-Pull aktualisiert: Healthcheck HTTP 200,
Restart-Zähler 0, Client 16.16 und Test-Mount weiterhin `RW=false`.
Die übertragenen Dateisystem-Layer stimmen mit dem lokalen Image überein;
die temporären Image-Archive wurden lokal und auf dem Host entfernt.
Die technische Evidenzprüfung wurde mit dem persönlichen API-Key über
Endpunkt und Desktop-UI am synthetischen Testalbum ausgeführt: HTTP 200,
Immich 3.3.5, Schema-/Rechteprüfung für `asset_file`, `asset`, `library`
erfolgreich. Ergebnis: 1 Asset, 0 geeignet, 1 blockiert, Ursache
`external_asset` (UI: „Externe Datei“), `ready=false`, `partial=false`.
Die bestehende Schutzregel blockiert externe Bibliotheks-Assets vor dem
Fingerprinting; deshalb wurden 0 Originale und 0 Sidecars gehasht.
Dies bestätigt den Sperrpfad, aber keinen erfolgreichen Dateiinhaltsabgleich.
Die externe Testbibliothek war unter der bisherigen pauschalen Sperre für
einen positiven Dateievidenztest ungeeignet. Der Betreiber hat daraufhin
ausdrücklich bestätigt, dass seine externen NAS-Bibliotheken zum
Funktionsumfang gehören. Die read-only Eignungsprüfung wurde deshalb
gezielt erweitert: externe Assets benötigen eine vorhandene, nicht
gelöschte Library mit passendem Eigentümer und kanonischem Originalpfad
innerhalb ihrer gültigen Importpfade. Fehlende Library,
Eigentümerkonflikte und Pfade außerhalb der Importpfade werden weiterhin
begründet blockiert. Freigegebene Quellpfadzuordnung, sichere Dateizugriffe,
Status-/Live-Photo-Prüfungen und Snapshot-Nachprüfungen bleiben erhalten.
UI-Erklärungen, Ursachenlabels und Betreiberanleitung sind angepasst.
Build von Frontend und Backend sowie 18 gezielte Linux-Tests bestanden,
einschließlich interner/externer Originale und Sidecars, fehlender Library,
Pfadgrenzen, ungültiger Importpfade, Eigentümerkonflikten, Leselimit,
Dateialiasen und Änderungen während der Prüfung.
Das aktualisierte lokale Image
`immich-gpx-mapper:external-evidence-20261201` wurde ohne Image-Pull im
bestehenden Mapper-Stack bereitgestellt; vorherige Image-Tags bleiben als
Rückfallversionen erhalten. Healthcheck HTTP 200, Restart-Zähler 0 und
read-only Test-Mount wurden erneut geprüft. Temporäre Transferarchive
wurden auf beiden Rechnern entfernt.
Nach erneuter Benutzeranmeldung lief die Prüfung über Endpunkt und
Desktop-UI erfolgreich: HTTP 200, Immich 3.3.5,
`schemaChecked=asset_file, asset, library`, `ready=true`, `partial=false`,
1 geeignetes Asset, 0 blockiert, 1 gehashtes Original mit 147104 Bytes,
0 referenzierte Sidecars. Ein Sidecar-Live-Test ist damit nicht abgedeckt.
Die technische Quellevidenz ist keine Zielkonflikt- oder Move-Vorschau.
Ziel-Library, Importpfade und Ausschlussmuster am Ziel sowie spätere
Scan-Koordination bleiben vor jeglicher Ausführung zu implementieren.
Keine Moves, Restores oder direkten Immich-DB-Schreibvorgänge ausgeführt.
Das globale Admin-Setting für die spätere Vorschau-Lesegrenze ist ergänzt:
50 GB Standard, 1–200 GB wählbar; alte gespeicherte Einstellungen erhalten
beim Lesen den Standard. Der Grenzwert wird von der technischen
Datei-/Datenbankprüfung verwendet.
Ein geschützter Admin-Endpunkt und Album-UI prüfen jetzt Immich-
Metadaten, `asset_file`-Schema, erforderliche `asset`-/`library`-Spalten und
Lese-Rechte, Asset-/Library-Snapshot, Eligibility und konfigurierte
Original-/Sidecar-Dateien. Das ist noch keine vollständige
Zielkonflikt- oder Move-Vorschau: insbesondere sind vollständiges
`asset`-/`library`-Schema, Zielkollisionen und die UI-Auflösung von Skip-
Entscheidungen offen. Ein produktiver Zugriff mit der Anwendung wurde nicht
ausgeführt; die genehmigte Metadatenabfrage erfolgte separat ohne
Asset-/Albumzeilen. Der read-only POST-Endpunkt wird nicht als
Mapper-Schreibzugriff gezählt; ein Regressionstest schützt den
Backup-Dirty-Status davor.
Im GPX-Mapper-Stack müssen außerdem PGPASS-Datei, freigegebene
Quelldateien und passende Quellpfadzuordnungen bereitgestellt werden.

Lokale Baseline mit Node.js 26.13.1: Projekt-Build erfolgreich, alle sieben
Admin-/Mapper-Backup-Tests bestanden. Diese Tests bestätigen nicht die
Wiederherstellbarkeit der Immich-PostgreSQL-Datenbank oder der NAS-Fotos.

Erster Implementierungsschritt: Administratoren sehen im geöffneten Album
neben Reisebericht und Touren die Ansicht „Ordnerorganisation“ mit einer
serverseitig geschützten Abfrage der
Immich-Version über ihren persönlichen Key. Die Oberfläche kennzeichnet
Verschieben, Creator sowie Immich-Backup/Restore ausdrücklich als noch nicht
verfügbar; die vorhandene Mapper-Sicherung bleibt davon getrennt. Build und
neun gezielte Tests für den neuen Status, Albumrechte sowie bestehende Admin-
und Backup-Funktionen bestanden.

Der Status prüft für Immich 3.3.5 zusätzlich den hinterlegten persönlichen
Key über `api-keys/me` und meldet fehlende grundlegende Leserechte. Die
öffentliche Versions-API allein bestätigt keinen gültigen Key. Andere
Versionen erhalten keinen als erfolgreich dargestellten Key-Check. Im
isolierten Browser-Fixture wurde die Admin-Ansicht mit fehlendem Leserecht
geprüft; bei 390 Pixeln gab es keinen horizontalen Überlauf. Keine produktive
Immich-Instanz wurde für diese Browserprüfung verwendet.

Der Einstieg wurde aus den Einstellungen in das geöffnete Album verlegt.
Mit künstlichen Daten wurden Albumansicht, Direktlink, Browser-Zurück,
Abmeldung und Nicht-Admin-Ansicht sowie das Layout bei 390 Pixeln geprüft.

Die Albumansicht bietet einen rein lesenden Ordnerbrowser für explizit über
`ORGANIZATION_ROOTS` konfigurierte Wurzeln. Standardmäßig gibt es keine
Freigaben. Die Admin-API zeigt keine konfigurierten Serverpfade; Navigation
unter Linux verwendet Verzeichnisdeskriptoren und überschreitet keine
untergeordneten Mount-Grenzen. Die Auswahl ist flüchtig und weder eine
Vorschau noch eine Freigabe zur Ausführung. Schreibbarkeit, Kapazität und
Library-Zuordnung werden noch nicht geprüft. Die Konfigurations- und
Betriebsgrenzen sind in der README beschrieben.

Mit künstlichen Daten wurden die mobile Ansicht, Tastaturnavigation, Auswahl,
Rücknavigation und eine gesperrte Mount-Grenze im Browser geprüft. In einem
netzwerkisolierten Linux-Container wurden unter anderem Symlink-Wechsel,
Mount-Grenzen und fehlende Leserechte ohne produktive Mounts getestet.
Nach einem Lesefehler bleibt der zuletzt angezeigte Ordner navigierbar; die
maximale Navigationstiefe von 64 Segmenten wird in der Oberfläche angezeigt.
Beide Fälle wurden mit künstlichen API-Antworten im Browser geprüft.
Der lokale Build und Typecheck bestanden; von 101 Tests liefen 96 erfolgreich,
fünf Linux-spezifische Tests wurden unter Windows übersprungen und im
isolierten Linux-Container zusätzlich erfolgreich ausgeführt.

Ein interner, rein berechnender Baustein erkennt identische geplante
Dateiziele einschließlich Sidecars. Er ist nicht an die Oberfläche oder
Ausführung angeschlossen und ersetzt keine Prüfung bestehender Dateien,
kanonischer Pfade oder Dateisystemeigenschaften.

Ein Move-Registereintrag kann vor seinen Journal-Schritten eine dauerhafte
Backup-Absicht und danach eine eindeutige Referenz mit Archiv-ID, Größe und
SHA-256 aufnehmen. Solange die Absicht offen oder fehlgeschlagen ist, sind
weitere Schritte gesperrt; Fehler und Recovery-Zustand werden atomar
gespeichert. Vorgänge mit Backup-Versuch können mangels Abschluss- und
Bereinigungsprüfung noch nicht abgeschlossen werden. Identische Wiederholungen
sind idempotent; spätere oder widersprüchliche Zuordnungen werden abgewiesen.
Die Werte sind bislang ungeprüfte Angaben eines internen Aufrufers. Es werden
weder Backups erstellt noch wiederhergestellt; die Referenz ist keine
Freigabe und wird für Vorgänge ohne Backup-Versuch noch nicht erzwungen.
Die Admin-Status-API liest Operations- und Backupstatus in einem konsistenten
Register-Snapshot. Die Albumansicht und der Importbereich in den Einstellungen
zeigen offene, fehlgeschlagene oder lediglich registrierte Backup-Versuche
an, ohne eine Wiederherstellbarkeit zu behaupten. Diese drei Meldungen und
die gesperrten Sicherungs-/Importaktionen wurden mit künstlichen Antworten
im Browser geprüft.

Der Betreiber hat für künftige Immich-Datenbankbackups einen eigenen
Unterordner des vorhandenen Mapper-Sicherungsordners und die bestehende
Backup-Passphrase gewählt. Die Sicherungen und ihre Aufbewahrungsregeln
bleiben von Mapper-ZIPs getrennt. Produktives Backup oder Deployment wurde
dadurch nicht freigegeben.

Ein isolierter Linux-Ablauf streamt synthetische Daten verschlüsselt in ein
bereits geöffnetes Verzeichnis, synchronisiert und veröffentlicht das
Ergebnis ohne Überschreiben und registriert nach Authentisierung eine
Journalreferenz. Quellabschluss, Sync- und Journalfehler sowie Prozessenden
werden mit künstlichen Daten im netzwerkisolierten Container getestet.
Der Ablauf ist nicht mit `pg_dump`, einem konfigurierten Backup-Verzeichnis,
UI oder Restore verbunden. Insbesondere sind Quellprozess-Erfolg,
NAS-Dateisystemsemantik und Wiederherstellbarkeit noch nachzuweisen. Ein
separater Verzeichnisbaustein prüft Eigentümer, restriktive Rechte,
Symlink- und Mount-Grenzen des vorgesehenen Unterordners; die
Backup-Wurzel und ihre Vorfahren bleiben vertrauenswürdige Konfiguration.
Ein separater `pg_dump`-Prozessbaustein verwendet keine Shell, keine
Passwörter in Argumenten und nur explizite libpq-Umgebungswerte. Tests mit
synthetischen Prozessen prüfen unter anderem einen fehlerhaften Exit nach
erfolgreicher Datenlieferung und die erzwungene Beendigung. Ein isolierter
PostgreSQL-16-Test (`backend/test/isolated-postgres-encrypted.sh`) hat einen
echten Dump über einen internen Orchestrierungsbaustein verschlüsselt
abgelegt, authentifiziert und in eine
zweite synthetische Datenbank zurückgesichert. Dieselbe Probe lief auch mit
einem frisch migrierten synthetischen Immich-3.3.5-Schema und prüfte nach
Restore Migrationsanzahl sowie Asset-, Library- und Sidecarreferenzen.
Ein künstliches Original und Sidecar wurden dabei verschoben und nach dem
Restore in eine zweite Testdatenbank manuell zurückgeführt und geprüft.
Das ist keine implementierte journalgesteuerte Recovery.
Ein ergänzender Test im migrierten synthetischen Immich-Schema beendete
den PostgreSQL-Testclient nach mehreren Updates vor dem Commit mit
`SIGKILL`. Nach dem Ende der Serversitzung waren die ursprünglichen Asset-,
Library- und Sidecarwerte unverändert. Dieser Test prüfte weder einen Abbruch
während oder nach dem Commit noch die Koordination mit dem Mapper-Journal.
Separat wurde der Testprozess nach dem journalisierten Umbenennen einer
künstlichen tmpfs-Datei und der Datenbankabsicht, nach einem erfolgreich
beantworteten synthetischen Commit und nach Journalbestätigung mit `SIGKILL`
beendet. Das erneut geöffnete tmpfs-Journal, die Dateievidenz und drei
PostgreSQL-Werte wurden verglichen; der Operationsabschluss blieb gesperrt.
Die Sidecar-Datei wurde dabei nur als Datenbankwert simuliert. Ein verlorenes
Commit-Ergebnis, ein NFS-Ausfall oder eine automatische Recovery wird damit
nicht nachgewiesen.
Ein interner Diagnosebaustein kann gelieferte Datei- und
Datenbankbeobachtungen den Schritten eines Journals zuordnen und in dessen
Reihenfolge klassifizieren. Fehlende oder widersprüchlich zugeordnete
Beobachtungen werden abgelehnt. Er führt keine Recovery aus und beurteilt
keinen Gesamtzustand; spätere Schritte können Einzelbefunde beeinflussen.
Der Dump lief dort mit einer separaten künstlichen Backup-Leserolle ohne
Superuser- und Tabellenschreibrechte; der Restore nutzte eine getrennte
privilegierte Testidentität. Ein künstliches PostgreSQL-Large-Object wurde
ohne Leserecht ausdrücklich abgewiesen: Der Backupablauf registrierte keinen
fertigen Dump und markierte Recovery. Mit einem synthetischen Leserecht
wurde das Objekt anschließend gesichert und separat wiederhergestellt.
Dies ist kein Nachweis vollständiger
Datenbankgleichheit, minimaler Rechte für andere Datenbestände oder
Versionen, einer produktiven Recovery oder der Dateiwiederherstellung. Der reale
Dump-Aufruf ist noch nicht mit dem produktiven Ablauf, der Konfiguration
oder der Benutzeroberfläche verdrahtet. Eine fehlgeschlagene
Prozessbereinigung markiert den Vorgang für Recovery, auch wenn bereits
eine Backupreferenz registriert wurde.
Die externe Immich-Wartung soll laut Betreiberentscheidung manuell erfolgen,
nicht über eine automatische Docker-Steuerung des Mappers. Für den
Heimbetrieb wurde ein deutlicher Hinweis mit ausdrücklicher Bestätigung
gewählt; nach Unterbrechung oder Neustart ist vor Recovery-Aktionen eine
erneute Bestätigung vorgesehen. Dies ist kein technischer Nachweis einer
externen Schreib-/Scan-Sperre; gleichzeitige Änderungen können Dateien und
Datenbank inkonsistent machen. Die Bestätigung und die übrigen Sicherheits-
und Recovery-Voraussetzungen sind noch nicht vollständig implementiert.
Produktive Schreib- und Restore-Aktionen bleiben deshalb gesperrt.
Die integrierte Immich-Machine-Learning-Komponente für Gesichtserkennung
und ihre Jobs müssen im manuellen Wartungsablauf mit berücksichtigt werden;
weitere direkte Datenbankzugriffe sind dadurch nicht ausgeschlossen.
Die vom Betreiber gezeigten weiteren Dienste Deduper, Places und Power Tools
und ihre Abhängigkeiten sind ebenfalls zu berücksichtigen. Ihre tatsächlichen
Zugriffswege und mögliche weitere Clients sind noch nicht geklärt; Namen
allein belegen keinen direkten Datenbankzugriff. Eine freigegebene
Metadatenaufnahme zeigte alle neun gezeigten Container im selben Docker-Netz
und jeweils mindestens einen schreibbaren Mount; dies belegt weder tatsächliche
DB-Zugriffe noch Schreibzugriffe auf Immich-Dateien. Die Prüfung enthielt
keine persönlichen Dateipfade oder Zugangsdaten. Eine freigegebene lesende
Momentaufnahme der PostgreSQL-Verbindungen zeigte zwölf inaktive Client-
Verbindungen vom Immich-Server und keine weiteren Client-Verbindungen. Sie
belegt weder das künftige Verhalten der weiteren Dienste noch eine
dauerhafte Wartungssperre.
Als weitere mögliche Zugriffsquellen wurden auch NAS-Dateifreigaben und
Backup-/Synchronisierungsprogramme genannt; deren tatsächlicher Zugriff
auf die Fotoordner ist noch zu klären. Die Auswahl enthielt zugleich „keine
weiteren Zugriffe“ und kann daher nicht als vollständige Bestandsaufnahme
gewertet werden.
Der Betreiber gab für das Synology-NAS an, dass bekannte Geräte und
Programme nur manuell angehalten werden können. Eine unabhängig überprüfbare
dauerhafte externe Schreibsperre wird dadurch nicht nachgewiesen; der
Betreiber hat das manuelle Modell mit entsprechendem Risikohinweis gewählt.
Produktive Moves, dafür vorgesehene integrierte Backups und Restores bleiben
bis zur Erfüllung der übrigen Voraussetzungen gesperrt.
Das bisher verwendete SSH-Ziel meldete bei einer anschließend freigegebenen
Metadatenprüfung allerdings Debian und `systemd`; die erwarteten
Synology-Werkzeuge waren dort nicht sichtbar. Die Beziehung zwischen diesem
Docker-Host und dem genannten Synology-NAS wurde vom Betreiber geklärt:
Immich läuft in Docker auf einem Proxmox-Server, die Bilder liegen auf dem
Synology-NAS. Der Betreiber nennt NFS als Dateisystemeinbindung; Version,
Mount-Optionen sowie Betriebs- und Recovery-Semantik sind noch nicht geprüft.
Ein ausdrücklich freigegebener, separater NFS-Testbereich meldete NFS 4.1.
Ein vom künstlichen Testcontainer unter Mapper-Identität mit `0700`
erstellter Unterordner erschien mit `0777` und anderem Eigentümer; der Test
brach vor Erstellung von Dateien ab. Der Betreiber stellte klar, dass der
bereits eingebundene Testordner verwendet werden soll; seine gezeigte NFS-
Regel nennt eine Zuordnung aller Benutzer zu einem Admin-Konto sowie
asynchronen Betrieb. Eine weitere Probe mit ausschließlich künstlichen,
nicht vertraulichen Dateien bestand auf diesem Mount: exklusive Anlage,
Kollisionsabwehr, Hardlink und Sync im Normalbetrieb. Die beiden eigens
erzeugten Testunterordner wurden entfernt. Die Prüfung belegt weder private
Zugriffskontrolle noch Stromausfallsicherheit oder Recovery.
Auf demselben NFS-Testmount wurden mit künstlichen Dateien zusätzlich
Zielnamen- und Datei-Evidenz sowie das Wiederöffnen eines lokalen
tmpfs-Journals nach gezielten abrupten Kindprozessenden geprüft. Das
Journal blieb bei nicht eindeutig bestätigten Schritten offen. Die Tests
belegen keine automatische Recovery und simulieren keinen Host- oder
NAS-Ausfall und keine unterbrochene NFS-Verbindung.
Die nachträglich gezeigte Synology-Testfreigabe ist eine andere Freigabe als
der bisher verwendete Testordner und auf dem Docker-Host noch nicht als
NFS-Mount sichtbar. Ihre NFS-Regel zeigt „Keine Zuordnung“ und aktivierten
asynchronen Betrieb; sie ist für den Test nicht erforderlich. Ein
Normalbetriebs-`fsync` allein belegt keine Beständigkeit nach Stromausfall.
Die Prüfung war keine vollständige Dienst- oder Aufgabeninventur und erlaubt
keine Rückschlüsse auf Synology-Dienste.
Eine ausdrücklich freigegebene Metadatenprüfung ergab: Mapper und PostgreSQL
teilen sich ein Docker-Netz und die konfigurierte UID/GID; ein gemeinsamer
PostgreSQL-Socket-Mount ist derzeit nicht eingerichtet. Ein separater
synthetischer Test demonstrierte einen Dump über einen lesend
eingebundenen Socket ohne Netzwerk, auch mit den unprivilegierten UID/GID
der Zielkonfiguration. Der Betreiber hat einen dedizierten Unix-Socket als
zukünftigen Verbindungsweg gewählt. Mounts, Backup-Leserolle und
Passwortdatei sind produktiv noch nicht eingerichtet; Produktionsrechte und
Passwortauthentisierung bleiben ungeprüft.
Die aktuelle vollständige Windows-Testsuite umfasst 135 Tests: 109 bestanden,
26 plattformspezifische Fälle wurden übersprungen. Die zusätzlichen
Linux-Tests für den überwachten Prozess und seine Bereinigung bestanden im
isolierten Container; der Projekt-Build, Frontend-Typecheck und
`git diff --check` waren erfolgreich.

Für bereits geöffnete Dateien gibt es zusätzlich einen isolierten,
stückweisen Größen- und SHA-256-Vergleich, der erkannte Änderungen während
des Lesens und Abbrüche ablehnt. Tests verwenden synthetische Dateien.
Pfadschutz, Archivformat und Wiederherstellbarkeit prüft er nicht; ein
Lesezugriff kann die Zugriffszeit ändern. Auch diese Prüfung ist noch nicht
an Backup-Erstellung oder Restore angeschlossen. Die Integritätstests
bestanden zusätzlich im netzwerkisolierten Linux-Container. Synthetische
Prozessabbrüche nach Absicht, Teil- und vollständigem Schreiben sowie
Referenzregistrierung zeigen die jeweiligen offenen Register- und
Dateizustände; sie beweisen keine Stromausfallsicherheit oder Wiederherstellung.

Ein isolierter Baustein für ein dauerhaftes Operationsregister verwendet eine
separate SQLite-Datei in `DATA_DIR` und lässt höchstens einen ungelösten Move-
oder Creator-Eintrag zu. Tests prüfen getrennte Verbindungen, abruptes
Prozessende und dass ein Mapper-ZIP-Restore das Register nicht zurücksetzt.
Der Server öffnet das Register; eine separate Admin-API und die Albumansicht
zeigen ungelöste Einträge auch bei nicht erreichbarem Immich. Ein als laufend
registrierter Vorgang wird nicht automatisch als aktiv oder abgebrochen
interpretiert. Die Warnung und die gleichzeitige Immich-Fehlermeldung wurden
mit künstlichen Daten bei 390 Pixeln im Browser geprüft. Der Baustein enthält
noch kein vollständiges Move-Journal. Ein ungelöster Eintrag blockiert reguläre Mapper-
Schreibanfragen, neue Mapper-Sicherungen sowie Album- und Thumbnail-GET-/HEAD-
Anfragen mit internen Metadatenänderungen; die Einstellungen bleiben für die
Statusanzeige erreichbar. Laufende Album-Metadatenabfragen verhindern
währenddessen eine Mapper-Sicherung. Die Sicherungssperre und ihre Aufhebung
nach einer erneuten Statusprüfung wurden mit künstlichen Daten bei 390 Pixeln
im Browser geprüft.
Ein Mapper-ZIP-Restore wird bei ungelöstem Vorgang serverseitig abgelehnt;
während des Imports sind neue Operationsreservierungen gesperrt. Getestet
wurden beide Richtungen, Registerfehler und die Freigabe nach Prozessende.
Der Importbereich zeigt den Operationsstatus, sperrt den Import bei offenem
Vorgang oder fehlgeschlagener Statusprüfung und prüft vor dem Absenden erneut.
Die API lehnt bekannte Konflikte bereits vor dem Einlesen des Uploads ab;
die maßgebliche Prüfung unter Sperre bleibt beim Restore bestehen. Im
isolierten Browser-Fixture wurden freie, gesperrte, fehlerhafte und ungültige
Statusantworten sowie eine Änderung unmittelbar vor dem Absenden überprüft.
Ein interner Startbaustein koordiniert eine Reservierung mit laufenden Mapper-
Anfragen und Sicherungen innerhalb eines Serverprozesses; es gibt noch keinen
angeschlossenen Jobstart und direkte Registeraufrufe umgehen diese Prüfung.
Dies ist noch keine vollständige Wartungssperre: Mehrprozessbetrieb und
Immich-Schreibprozesse sind nicht koordiniert. Datenbank- und Datei-
Wiederherstellung, Wartung und Sicherung des Registers bleiben offen; es gibt
weiterhin keine freigegebenen Immich-Schreibaktionen.

Ein isolierter Dateischritt-Journalbaustein speichert pro Move-Operation
Asset- und Album-IDs, Dateityp, Pfade, Library-IDs, Größe und SHA-256 sowie
Absicht und ausdrücklich gemeldetes Ergebnis. Ein ungeklärter Schritt
überlebt Prozessende; sobald Dateischritte existieren, bleibt der
Operationsabschluss auch bei bestätigten Schritten gesperrt, bis eine
vollständige Abschlussprüfung implementiert ist. Identische
Wiederholungen sind idempotent, widersprüchliche werden abgewiesen. Das
Journal kann einen strukturierten Fehlercode atomar mit dem Wechsel in den
Recovery-Zustand speichern; ein injizierter
Fehler beim Zustandswechsel prüft den Rollback beider Änderungen. Tests
beenden einen Prozess vor und nach der Journalabsicht, nach einem Rename
einer künstlichen Datei und nach Bestätigung. Sie prüfen den Zustand nach
Neustart, implementieren aber keine automatische Wiederherstellung.
Das Register prüft die tatsächlichen Dateien
nicht und ist nicht an eine Move-
oder Recovery-Engine angeschlossen. Backup-Verknüpfung,
detaillierte Fehlerdiagnose und Nachweis eines vollständigen Rollbacks bleiben offen.

Ein isolierter Berechnungsbaustein ordnet gelieferte Datei-Beobachtungen
anhand der im Journal gespeicherten Größe und SHA-256 ein. Mehrdeutige,
abweichende oder fehlende Beobachtungen führen zu keiner automatischen
Entscheidung. Tests decken alle Kombinationen der Beobachtungstypen und ein
Rename mit künstlichen Dateien ab. Der Baustein liest selbst keine Dateien,
prüft weder Pfadfreigaben noch spätere Schritte und verändert keinen
Journalzustand; er ist nicht an API, UI oder Recovery angeschlossen.

Ein weiterer isolierter Baustein ordnet gelieferte Datenbankfeldwerte als
Vorher-, Nachher-, gemischten, abweichenden oder nicht verfügbaren Zustand
ein und lehnt unvollständige oder widersprüchliche Eingaben ab. Er liest
keine Datenbank und belegt weder einen Commit noch einen Restore.
Ein neuer interner DB-Journalbaustein speichert geplante Feldänderungen
atomar und verhindert parallele ungeklärte Datei- und Datenbankschritte.
Eine synthetische, separate SQLite-Datenbank testet Prozessabbrüche vor und
nach Commit; ein Commit ohne Journalbestätigung bleibt ungeklärt. Der
Abschluss bleibt bei vorhandenen Datei- oder DB-Schritten immer gesperrt.
Die Auflösung beruht ausschließlich auf Angaben des internen Aufrufers und
ist kein Commitnachweis. Neue Datei- und DB-Absichten werden mit einer
gemeinsamen Reihenfolge atomar gespeichert. Alte Schritte ohne diese
Reihenfolge bleiben einzeln lesbar, sperren aber weitere Absichten; eine
Reihenfolge wird nicht geraten. Die Reihenfolge enthält keine Historie
der Bestätigungen oder tatsächlichen externen Änderungen. Echte PostgreSQL-
Prüfungen, Backup-Verknüpfung und Recovery-Engine fehlen weiterhin.

Für die spätere Vorschau existiert ein isolierter, deterministischer
Berechnungsbaustein für Asset-Zielkonflikte mit expliziter Ziel- oder
Überspringen-Entscheidung. Er ist noch nicht mit Immich, Pfadvalidierung,
API oder UI verbunden und gibt keine Ausführung frei.

Der Betreiber hat entschieden, Immich-Backup und ausdrücklich bestätigten
Restore in den Mapper zu integrieren. Die Admin-Ansicht prüft ausschließlich
die lokalen PostgreSQL-Clientversionen; das bestehende Container-Image
installiert die Programme noch nicht. Datenbankzugang, minimale Rollen,
vollständige Backup-/Restore-Tests und die Dateiwiederherstellung bleiben
offen. Die Werkzeuganzeige wurde mit künstlichen Daten bei 390 Pixeln im
Browser geprüft. Kein produktives Immich-Backup oder Restore wurde ausgeführt.

Eine synthetische PostgreSQL-16.10-Dump-/Restore-Probe wurde in einem
kurzlebigen, netzwerkisolierten Container ohne produktive Volumes bestanden.
Sie prüfte zwei künstliche Tabellen und ihre Daten, nicht die produktive
Immich-Datenbank, zugehörige Dateien oder den vollständigen Restore-Ablauf.
Eine weitere NAS-Probe nutzte ein eigenes internes Docker-Netz und kurzlebige
Immich-3.3.5-, PostgreSQL-16- und Redis-Testcontainer ohne produktive Mounts
oder veröffentlichte Ports. Nach 101 Migrationen wurde ein Dump der
Testdatenbank in eine zweite Testdatenbank zurückgespielt; Migrationen und
zwei künstliche Pfadwerte wurden geprüft. Die Testressourcen wurden entfernt.
Ein byteweiser Schema-Dump-Vergleich schlug wegen abweichender Klammerung
zweier Triggerbedingungen fehl; ein semantischer Schema- und Referenzvergleich
bleibt erforderlich. Produktive Daten, Dateiwiederherstellung, vollständige
Datenintegrität und minimale Rechte wurden damit nicht geprüft.
Eine anschließende Probe mit künstlichen Zeilen in den echten Testtabellen
`asset` und `asset_file` bestand eingeschränkte Pfad-Updates und einen
Library-Wechsel, mehrere Rechte-Negativtests, den transaktionalen Rollback
bei Fremdschlüssel- und Checksum-Konflikten sowie die Wiederherstellung
eines vor dem Move erstellten Dumps mit Pfadwerten und Library-ID. Zwei
künstliche Dateien wurden in einem tmpfs bewegt, manuell zurückbewegt und
mit ihren Kopien verglichen. Dies ist keine Prüfung einer Move-Engine,
eines Journals, automatischer Wiederaufnahme oder des vollständigen
gemeinsamen DB-/Datei-Restore-Verfahrens. Die Probe prüft weder alle
benötigten Rechte noch alle Library-Fälle;
Besitzer und Rechte werden mit dem verwendeten Dump nicht wiederhergestellt.
Das wiederholbare Testskript
[`backend/test/isolated-immich-postgres.sh`](../backend/test/isolated-immich-postgres.sh)
verwendet feste lokale Image-IDs und bereinigt seine eigens gekennzeichneten
Testressourcen. Auch kontrollierte Fehler nach Containerstart und nach dem
künstlichen Dateimove wurden auf Bereinigung geprüft; bei gewaltsamem
Abbruch kann eine Kontrolle nötig sein.

- Die UI nutzt die bestehende SvelteKit-Oberfläche, Fastify-API, lokale
  Anmeldung, Administratorrolle und persönliche Immich-Keys. Mover,
  Folder Album Creator und Sicherungsverwaltung erhalten einen gemeinsamen,
  verständlichen Ablauf mit Vorprüfung, Vorschau, Konfliktauflösung,
  Bestätigung, Fortschritt und Wiederanlauf.
- Mehrfach ausgewählte Alben mit demselben Asset und unterschiedlichen
  Zielen müssen vor dem Lauf ausdrücklich aufgelöst oder übersprungen werden.
- Der Mover benötigt ein persistentes, idempotentes Journal und abgestimmte
  Wiederherstellung von PostgreSQL und verschobenen Dateien/Sidecars.
  Immich-Schreibvorgänge und externe Scans/Synchronisierungen sind während
  der Wartungsphase anzuhalten.
- Der Creator benötigt eine gepinnte Upstream-Version und einen verifizierten
  echten Dry-Run. Fehlt dieser, muss der Mapper eine separate, nicht
  schreibende Vorschau berechnen, ohne das Skript auszuführen.
- Immich-Versionen und DB-Schemata werden nur unterstützt, wenn sie in einer
  getesteten Kompatibilitätsmatrix stehen. Unbekannte Abweichungen blockieren
  Schreib- und Restore-Läufe.
- Vor Freigabe sind Fehler-Injektion an jedem Datei-/DB-/Journal-Schritt,
  Wiederaufnahme, gemeinsamer Asset-Besitz, Backup/Restore von DB und Dateien,
  Dry-Run ohne Seiteneffekte sowie Rollen- und Parallelzugriffstests nötig.

## Bisheriger Implementierungsstand

Die folgenden Abschnitte beschreiben die bereits umgesetzte Version und
historische Prüfungen. Aussagen zum bewusst offenen Lesen gelten für diesen
bisherigen Stand, nicht als Vorgabe für die geplante Mehrbenutzerversion.

Mehrere Touren je Album mit Datumsnavigation, optionalen Zeitfenstern und
gemeinsamer Foto-/Kartenfilterung sind umgesetzt und lokal geprüft.
Der Reisebericht mit Kapitel-Editor und Lesevorschau ist ebenfalls umgesetzt
und lokal geprüft. Verwaltbare Freigabelinks mit optionaler Ablaufzeit und
Widerruf sind ebenfalls umgesetzt. Der normale Albumbericht bleibt bewusst
ohne Anmeldung lesbar.

## Navigation und Versionsanzeige

- Löschaktion als dezentes 32-Pixel-Papierkorb-Symbol neben dem Albumtitel,
  nur angemeldet und mit unveränderter ausdrücklicher Bestätigung.
- Redundante „Alle Alben“-Buttons entfernt; die Marke oben links führt
  weiterhin mit den bestehenden Schutzabfragen zur Albumliste.
- Genau eine Tour wird unabhängig von ihrem Datum direkt ausgewählt,
  auch bei alten `view=overview`-Links. Der Übersichts-Tab entfällt dann.
  Mehrere Touren behalten Übersicht und direkte Tour-Links; der Reisebericht
  bleibt die Standardansicht des Albums.
- GitHub Actions übergibt für Release-Builds den Tag und sonst die ersten
  sieben Zeichen von `GITHUB_SHA` als `APP_VERSION`. Ursache der bisherigen
  Anzeige „main“ war `github.ref_name`. Container-Update erforderlich.
- Frontend-Build und neuer Navigationstest erfolgreich. Das tatsächliche
  Bash-Skript aus dem Workflow wurde mit Branch- und Tag-Umgebung ausgeführt
  und liefert die erwarteten Werte. Kein Image veröffentlicht.
- Browserprüfung mit künstlicher Ein-Tour-Antwort: Tour direkt sichtbar,
  genau ein Datumstab, kein zweiter Zurück-Button. Desktop bei 1280 und Mobil
  bei 390 Pixeln ohne horizontalen Überlauf; Löschsymbol passt neben den Titel.

## Lokale Album-Einträge löschen

- Angemeldete Nutzer können im Albumkopf alle Mapper-Zusatzdaten löschen.
  Die ausdrückliche Bestätigung nennt Touren, Kommentare, Bericht, Links und
  lokale Uploads. Immich-Alben und Originalfotos bleiben unverändert.
- Datenbanklöschung ist transaktional; Kommentare und Freigabelinks werden
  über Fremdschlüssel entfernt. Uploads werden zunächst verschoben und im
  Fehlerfall zurückgelegt. Gemeinsam von anderen Alben referenzierte Dateien,
  globale Einstellungen und ZIP-Sicherungen bleiben erhalten.
- Test prüft Anmeldung, fehlende Bestätigung, vollständige Löschung,
  andere Alben, gemeinsam referenzierte Dateien und Backups. Browserprüfung
  mit künstlichen Daten bestätigt Abbrechen, Bestätigen, leere Tourliste,
  zurückgesetzten Bericht und erhaltenes ZIP; Mobilansicht ohne Überlauf.

## Einstellungen und ZIP-Backups

- Angemeldete Nutzer erreichen über das Zahnrad eine Einstellungsseite.
  Teilefunktion und lokale/Remote-Komoot-Standardansicht sind persistent.
  Vorhandene Links werden bei deaktiviertem Teilen serverseitig gesperrt;
  der normale offene Berichtszugriff bleibt bestehen.
- Streaming-ZIP mit SQLite-Snapshot, Uploads, optionaler Dateikonfiguration
  und SHA-256-Manifest. NAS-Ziel über `BACKUP_DIR`; Compose-Beispiel mountet
  einen separaten `/backups`-Ordner. Keine Immich-Originale oder `.env`-Dateien.
- Automatik: aus, Intervall von 1–365 Tagen, Änderungen oder Kombination.
  Änderungsbackups bündeln 30 Sekunden; Zeitprüfung minütlich. Konfigurierbare
  Aufbewahrung von 1–365 Mapper-ZIPs, einschließlich Import-Sicherheitskopien.
- Import mit expliziter Bestätigung, sicheren Pfaden, Größenbegrenzung,
  Prüfsummen-/Schema-/Referenzprüfung und zwingendem Sicherheitsbackup vorab.
  Wiederherstellung mit Transaktion, Dateijournal und Wiederanlaufprüfung.
  Nach erfolgreichem Import werden Sitzungen ungültig; Neustart erforderlich.
- Frontend-Build und Backend-Build erfolgreich. Insgesamt 13 Tests bestehen:
  Einstellungen, Zugriffsrechte, vollständiger ZIP-Roundtrip, Aufbewahrung,
  Scheduler, ungültige Archive, ZIP-Traversal, Wiederanlauf sowie bisherige
  Tour-/Berichts-/Freigabe-Regressionen.
- Isolierte Browserprüfung: anonyme Einstellungen-/Backup-GETs HTTP 401;
  Optionen gespeichert; ZIP erstellt und heruntergeladen; echte UI-Import-
  Bestätigung, Wiederherstellung der Werte und Abmeldung erfolgreich.
  Gesonderte künstliche Tourdaten bestätigen lokale und Remote-Voreinstellung
  sowie ausgeblendeten Teilebereich. Keine produktiven Daten überschrieben.
- Desktop bei 1280 und Mobil bei 390 Pixeln geprüft, keine überlaufenden
  Eingaben. Produktiver NAS-Mount und Berechtigungen müssen beim Deployment
  geprüft werden; der lokale Ordner ist kein Test des tatsächlichen NAS.
- Neue ZIP-Abhängigkeiten melden keine Produktions-Advisories. npm meldet
  weiterhin drei moderate Hinweise über `@fastify/static`/`glob`/`minimatch`;
  kein sachfremdes Downgrade oder erzwungenes Audit-Fix durchgeführt.

## Kompaktere Berichtsansicht

- Kapitelbilder stehen am Desktop in zwei Spalten, auf schmalen Bildschirmen
  bis 600 Pixeln in einer Spalte. Die Bildflächen sind auf 240 beziehungsweise
  220 Pixel Höhe begrenzt, statt Bilder einzeln bis 750 Pixel hoch zu zeigen.
- Bilder bleiben durch `object-fit: contain` vollständig sichtbar;
  Bildunterschriften stehen direkt darunter. Ein Klick öffnet die große
  Immich-Vorschau in einem neuen Tab. Eingebettete Tourkarten sind ebenfalls
  auf eine kompaktere Höhe begrenzt.
- Die Darstellung gilt gemeinsam für normale Berichts- und Linkansichten;
  gespeicherte Inhalte und die Bildauswahl werden nicht verändert.

## Freigabelinks: Umsetzung und Prüfung

- Linkverwaltung über **Teilen** bei einem gespeicherten Bericht:
  Bezeichnung, optionale Ablaufzeit, Erstellen, einmaliges Kopieren und Widerruf.
- Zufällige Linkschlüssel aus 32 Bytes werden nur als SHA-256-Hash gespeichert.
  Die Metadatenliste enthält weder Schlüssel noch Hash. Link-URLs verwenden
  den Fragmentteil; der Reader sendet den Schlüssel per Authorization-Header.
- Die Linkansicht zeigt die neueste gespeicherte Berichtsversion, ohne Login-
  und Bearbeitungswerkzeuge. Ungültige, abgelaufene und widerrufene Links
  erhalten dieselbe HTTP-404-Meldung; Antworten sind `no-store`.
- Ausdrücklich bestätigt: Offenes Lesen beibehalten. Widerruf deaktiviert
  nur diesen Link. Die normale Albumansicht und allgemeine Medienrouten
  bleiben unabhängig davon erreichbar; keine falsche private Freigabegarantie.
- Gesamtbuild und fünf Regressionstests erfolgreich. Die neue Suite prüft
  Hash-Speicherung, fehlende/ungültige Schlüssel, aktuelle Berichtsversion,
  Ablauf, Widerruf, wiederholten Widerruf, Albumzugehörigkeit und Schreibschutz.
- Browserprüfung: Link erstellt und erfolgreich kopiert, Lesen mit
  ausgelassener Sitzung HTTP 200; Linkansicht mit zwei Kapiteln und zwei Fotos
  ohne Editor. Linkverwaltung bei 390 Pixeln ohne horizontalen Überlauf.
  Nach UI-Widerruf zeigt derselbe Testlink nur die Ungültigkeitsmeldung,
  während die normale anonyme Album-Berichtsroute weiterhin HTTP 200 liefert.
- Keine Veröffentlichung oder Änderung an produktiven Immich-Daten durch
  diese lokale Prüfung. Externe Links müssen über eine erreichbare Mapper-
  Adresse erzeugt werden; localhost-Links sind nur lokal nutzbar.

## Reisebericht: Umsetzung und Prüfung

- Ein Bericht pro Album mit Titel, Einleitung und sortierten Kapiteln aus
  Datum, Text, Tourverweis und ausgewählten Fotos mit Bildunterschriften.
- Editor mit paginierter Fotoauswahl aus dem Album oder einer Tour,
  Kapitel-/Fotosortierung und Entfernen einzelner Einträge. Separate
  Lesevorschau mit großen Immich-Vorschaubildern und Links zur Touransicht.
- Persistenz in der neuen SQLite-Tabelle `reports`; bestehende Tourdaten
  werden nicht verändert. Bilder bleiben Referenzen auf Immich-Assets.
- Bericht ist ohne Anmeldung lesbar; Schreiben erfordert die gemeinsame
  Mapper-Sitzung. „Reisebericht“ steht vor
  „Touren“ und ist die Standardansicht; explizite Tour-Links bleiben erhalten.
- Bearbeitungswerkzeuge erscheinen nur nach Anmeldung. Beim An-/Abmelden
  wird die Berichtsansicht neu geladen, damit ausgeloggte Besucher nur die
  gespeicherte Version sehen, nicht einen verworfenen lokalen Entwurf.
- Serverseitige Prüfung von Kapitelstruktur, Grenzen sowie Albumzugehörigkeit
  der Touren und Fotos. Revisionsprüfung verhindert stilles Überschreiben
  durch einen zweiten Editor-Tab; bei Konflikt HTTP 409, lokaler Text bleibt.
- Nachfragen vor dem Verwerfen eigener Änderungen und Schutz über
  `beforeunload`; Navigation ist während des Speicherns gesperrt.
- Vier automatisierte Tests aus Tour- und Berichts-Suite bestehen. Zusätzlich
  geprüft: Kapitelreihenfolge und Bildunterschriften, Neustart-Persistenz,
  fremde Tour-/Foto-IDs, ungültige Daten und Grenzen, gleichzeitige Writes,
  Lesen ohne Anmeldung und nach Logout sowie abgewiesene Schreibzugriffe
  ohne gültige Sitzung.
- Browserprüfung mit realem Immich-Album und separater Testdatenbank:
  Bericht mit zwei Kapiteln und zwei Fotos gespeichert und neu geladen,
  große Bildvorschau (2558 Pixel Quellbreite), Tourwechsel und Abbrechen des
  Verwerfens erfolgreich. Eingegebene Script-Tags wurden als Text angezeigt,
  nicht ausgeführt. Die Test-Tags wurden anschließend wieder entfernt.
- Desktopvorschau bei 1280 Pixeln und Mobil-Editor bei 390 Pixeln geprüft;
  kein horizontaler Überlauf, Beschriftungen und Werkzeuge passen.
- Icon-Werkzeuge nutzen das gepflegte Paket `@lucide/svelte`. npm meldet
  weiterhin sechs niedrige Dependency-Advisories; kein erzwungenes Audit-Fix
  oder sachfremdes Dependency-Upgrade vorgenommen.
- Der offene Lesemodus bleibt auch nach Einführung der Freigabelinks erhalten.
  Ein ausschließlich linkgebundener Modus ist nicht Teil dieser Umsetzung.

## Mehrtag-Alben: Umsetzung und Prüfung

- Mehrere Touren pro Album mit Titel, Datum, IANA-Zeitzone und optionalen
  Beginn-/Endzeiten; höchstens eine Tour pro Album und Kalendertag.
- Übersicht für das gesamte Album und tastaturbedienbare Datums-Tabs.
  Ohne Uhrzeiten gilt der ganze lokale Tag. Beginn ist inklusive, Ende
  exklusiv; Zeitfenster über Mitternacht werden abgewiesen.
- Transaktionale SQLite-Migration erhält Tour-IDs, Kommentare und
  Upload-Verweise. Bestehende Touren erscheinen zunächst „Ohne Datum“ und
  können später datiert werden. Vor produktiven Updates das Datenvolume sichern.
- Alle Tour-Ressourcen prüfen die ausgewählte Tour gegen das Album.
  GPX-Dateien, Bilder und Kommentare sind zwischen den Touren getrennt.
- Fotos werden anhand ihres Aufnahmezeitpunkts in der gewählten Zeitzone
  gefiltert, bevor die Fotopaginierung erfolgt. Die Kartenmarker verwenden
  denselben Filter. Fotos ohne auswertbare Zeit bleiben in der Übersicht.
- Die Metadatenseiten eines Albums werden für datierte Touren vollständig
  gelesen. Bei sehr großen Alben entstehen dadurch zusätzliche API-Abrufe;
  ein Metadaten-Cache ist noch nicht implementiert.
- Frontend-/Backend-Gesamtbuild erfolgreich. Drei automatisierte Tests in
  `backend/test/tours.test.mjs` prüfen Migration mit älterem Schema,
  Zeitzonen/Sommerzeit/Intervallgrenzen sowie Tour-API, Schreibschutz,
  doppelte Tage, Datei-/Kommentartrennung und Fotopaginierung über 1.200 Assets.
- Browserprüfung mit realem Immich-Album und eigener Testdatenbank:
  22 Albumfotos, zweiter Tourtag ohne Fotos, eingegrenztes Zeitfenster mit
  vier Fotos und genau vier zugehörigen GPS-Markern. GPX-Upload erfolgreich.
- Tourauswahl bleibt nach Neuladen erhalten. Pfeiltasten wechseln die Tabs,
  ohne den Fokus zu verlieren. Desktop bei 1280 Pixeln und Mobilansicht bei
  390 Pixeln visuell geprüft; kein horizontaler Überlauf.
- Nicht in diesem Mehrtag-Schritt enthalten: öffentliche Berichtsfreigabe,
  automatische GPX-Zeitübernahme und manuelle Fotoausnahmen.

Tests nach einem Build ausführen:

```sh
npm run build
node --test backend/test/tours.test.mjs backend/test/reports.test.mjs backend/test/report-shares.test.mjs backend/test/settings.test.mjs backend/test/backups.test.mjs backend/test/admin.test.mjs
```

## Aktualisierung vom 02.11.2026

- Chromium öffnet den offiziellen Komoot-Embed direkt. Ein künstliches
  `about:blank`-Elternfenster führte zu einem verweigerten `localStorage`-Zugriff.
- Das Alpine-Runtime-Image installiert zusätzlich `chromium-swiftshader`.
  Explizite SwiftShader-Startoptionen ermöglichen WebGL ohne Container-GPU.
- Komoot zeigt zunächst ein vorläufiges Relief-Canvas und ersetzt es später
  durch die fertige Karte. Die Aufnahme wartet auf
  `canvas.maplibregl-canvas:not(.maplibregl-map canvas)` und das Höhenprofil.
  Das Zeitlimit je Warteoperation beträgt 60 Sekunden. Globale
  `networkidle`-Wartebedingungen und ein Vorladen der normalen Tourseite sind
  nicht erforderlich und führten zu unnötigen Zeitüberschreitungen.
- Ein zusätzlicher Komoot-API-Aufruf kann ohne Anmeldung HTTP 403 liefern,
  obwohl der Freigabelink die vollständige Karte zeigt. Diese Antwort allein
  belegt kein Freigabeproblem.
- Der vollständige Docker-Build war erfolgreich. Im frisch gebauten,
  isolierten Container lieferte der Screenshot-Endpunkt HTTP 201 nach rund
  elf Sekunden und speicherte Karte und Höhenprofil. Die Kartenaufnahme wurde
  auf sichtbare Strecke und Beschriftungen geprüft. Es wurden keine
  produktiven Immich-Daten verändert.
- Der Frontend-Request-Helper setzt `application/json` nur bei einem
  vorhandenen, nicht leeren Body und nicht bei `FormData`. Der bisherige
  bodylose Logout mit JSON-Inhaltstyp wurde von Fastify mit
  `FST_ERR_CTP_EMPTY_JSON_BODY` abgewiesen.
- Regressionstest mit dem tatsächlichen API-Client und Fastify: Logout HTTP
  200, Sitzung einschließlich altem Session-Cookie ungültig, JSON-Login und
  Multipart-Upload weiterhin korrekt. Frontend-Build und Editor-Diagnosen
  waren erfolgreich.
- Die Prüfungen bestätigen den lokalen Quellstand. Veröffentlichung und
  Aktualisierung eines Portainer-Containers müssen separat erfolgen.

## Umsetzung

- Vite ermittelt lokal `git describe --tags --always --dirty`.
- Der Wert wird beim Frontend-Build als `__APP_VERSION__` eingebettet und im
  Footer hinter „Immich GPX Mapper“ angezeigt.
- Für Docker-Builds wird `APP_VERSION` als Build-Argument an Vite weitergegeben.
- Der dokumentierte Compose-Aufruf leitet den aktuellen Git-Stand automatisch
  über `APP_VERSION` an den Build weiter.
- Die Static-Auslieferung nutzt Wildcard-Routen, damit gebaute JS-/CSS-Dateien
  direkt statt der SPA-Fallback-HTML ausgeliefert werden.
- `@fastify/static` ist auf Version `10.1.8` aktualisiert. Der aktuelle
  Produktions-Audit meldet drei moderate Advisories in dessen Abhängigkeiten
  `glob`/`minimatch`; die aktuelle `@fastify/static`-Version erlaubt keine
  gepatchte `glob`-Version innerhalb ihrer deklarierten Abhängigkeit.
- Die geteilte Komoot-Seite ist öffentlich erreichbar und beschreibt
  „Nach Blick auf Völs am Schlern“ als Mountain-Bike-Tour. Zentrale Aktionen
  verlangen eine Anmeldung; einen direkten GPX-Download zeigt die öffentliche
  Seite nicht. Der Mapper akzeptiert deshalb weiterhin heruntergeladene GPX-
  Dateien als Upload, ohne private Komoot-Endpunkte zu umgehen.
- Komoot-Links auf `komoot.de` und `komoot.com` werden unterstützt. Beim
  End-to-end-Test deckte der bereitgestellte `.de`-Link eine zuvor fehlende
  Domain-Variante auf.
- Die Komoot-Seite beschreibt „Nach Blick auf Völs am Schlern“ als
  Mountain-Bike-Tour. Die öffentliche Seite zeigt keinen GPX-Download; für
  zentrale Aktionen verlangt Komoot eine Anmeldung. Es wird kein inoffizieller
  Login-/Download-Endpunkt angesprochen.
- Tourart `hike`/`bike` wird in SQLite gespeichert; vorhandene Datenbanken
  erhalten eine Migration mit Standardwert `hike`.
- Die UI bekommt die Tourart-Auswahl; Mobilheader und Kartenhöhe werden für
  schmale Ansichten angepasst.
- Der Tourart-End-to-end-Test bestätigte Migration bestehender Daten als
  Wanderung, Speichern als Fahrradtour, Akzeptanz des bereitgestellten
  `komoot.de`-Links und Zurückweisung ungültiger Tourarten.
- Responsive Browserprüfungen bei 390, 768 und 1280 Pixeln fanden keinen
  horizontalen Überlauf. Die Tourart lässt sich in der UI ändern.
- Immich verwendet aktuell genau den im Server konfigurierten API-Key. Das
  gemeinsame Mapper-Passwort bildet keine Immich-Benutzeridentität ab; alle
  Mapper-Benutzer sehen dieselben für diesen Key verfügbaren Alben. Optionen
  für gemeinsamen Zugriff und echte Benutzertrennung sind in
  `docs/architecture.md` beschrieben.
- Das Backend sucht für lokale Entwicklung `.env` sowohl im Backend-Ordner als
  auch im Projektstamm, damit der dokumentierte Root-`.env`-Ablauf im npm-
  Workspace funktioniert.
- Gewähltes Betriebsmodell: ein gemeinsames Familienkonto in Immich, dem nur
  gemeinsam gewünschte Alben freigegeben werden. Individuelle Mapper-
  Benutzerkonten sind dafür derzeit nicht erforderlich.
- Neue Komoot-Vorschau-Route und UI-Button: validierte öffentliche Tour-URL,
  authentifizierter POST, begrenzte HTML-Antwort und zeitlimitierter Abruf,
  keine Cookies oder Zugangsdaten. Erkannte Werte werden zunächst als
  Vorschau angezeigt und erst nach Klick ins Formular übernommen.
- Live-Test des bereitgestellten Links: Titel „Nach Blick auf Völs am
  Schlern“, Tourart `bike`, Distanz 31,1 km und öffentliche Komoot-Karte
  verfügbar. Die öffentlichen Seitendaten enthielten keine auslesbaren
  Höhenmeter; das UI zeigt das explizit an.
- Die Oberfläche wurde mit Vorschau, Übernahme, Linkwechsel sowie 390-, 768-
  und 1280-Pixel-Ansichten getestet; kein horizontaler Überlauf. Die
  Komoot-Vorschau bleibt extern, bis der Nutzer die lokalen Screenshots
  ausdrücklich erstellt.
- Nutzerentscheidung: Karte und Höhenprofil über den offiziellen Komoot-Embed
  anzeigen statt ein separates Höhenprofilbild aus einer nicht öffentlichen
  Schnittstelle zu extrahieren.
- Die Komoot-Vorschau und gespeicherte Touransicht verwenden den öffentlichen
  Embed (`profile=1`); Tour-ID und optionaler Share-Token werden nur nach
  strikter Host-/Pfadvalidierung in eine feste `www.komoot.com`-URL übernommen.
- Der Embed lädt Karte und Höhenprofil direkt von Komoot; er wird weder als
  lokales Bild gespeichert noch in Immich hochgeladen.
- Manuelle lokale Bild-Uploads bleiben als optionaler Fallback verfügbar.
- Angemeldete Nutzer können die Tourdaten speichern und Karte/Höhenprofil aus
  dem offiziellen Embed als zwei getrennte PNG-Dateien serverseitig aufnehmen.
  Beide Dateien liegen unter `DATA_DIR/uploads` im Docker-Volume; die Touransicht
  bietet danach eine Umschaltung zwischen Embed und lokalen Screenshots.
- Der Screenshot-Endpunkt rendert ausschließlich eine streng validierte
  Komoot-Tour mit Chromium. Nicht benötigte Browser-Anfragen werden blockiert;
  die Dateien werden erst nach erfolgreicher Aufnahme in der Datenbank gesetzt.
- Das Runtime-Docker-Image installiert Chromium für diesen optionalen Schritt.
- Isolierter API-End-to-end-Test mit dem geteilten Komoot-Link: Anmeldung,
  Screenshot-Erstellung, Ablage von genau zwei PNG-Dateien unter einem
  Test-`DATA_DIR/uploads` und Auslieferung beider Dateien als `image/png`
  waren erfolgreich. Testdaten wurden anschließend entfernt.
- Beim Ändern des Komoot-Links werden gespeicherte Screenshots entfernt, damit
  die lokale Ansicht nicht mehr zu einer anderen Tour gehört.
- Build von Frontend und Backend erfolgreich mit Node.js 26.
- Browserprüfung mit dem geteilten Link bestätigte, dass der Embed-Titel,
  Tourdaten und Höhenprofil-Karte geladen werden. Die offizielle Embed-Seite
  antwortete mit HTTP 200 und enthält die Profilkarte.

## Geänderte Dateien

- `frontend/vite.config.ts`
- `frontend/src/app.d.ts`
- `frontend/src/routes/+page.svelte`
- `frontend/src/lib/api.ts`
- `backend/src/komoot.ts`
- `backend/src/komoot-screenshots.ts`
- `backend/src/tours.ts`
- `backend/src/database.ts`
- `backend/src/tour-selection.ts`
- `backend/src/immich.ts`
- `backend/src/server.ts`
- `backend/test/tours.test.mjs`
- `backend/src/reports.ts`
- `backend/src/auth.ts`
- `backend/test/reports.test.mjs`
- `frontend/src/lib/ReportEditor.svelte`
- `frontend/src/lib/ReportSharing.svelte`
- `frontend/src/lib/SharedReport.svelte`
- `backend/test/report-shares.test.mjs`
- `backend/src/settings.ts`
- `backend/src/backups.ts`
- `backend/src/admin.ts`
- `backend/test/settings.test.mjs`
- `backend/test/backups.test.mjs`
- `backend/test/admin.test.mjs`
- `frontend/src/lib/SettingsPage.svelte`
- `backend/package.json`
- `package-lock.json`
- `docs/architecture.md`
- `docs/development-status.md`
- `README.md`
- `Dockerfile`
- `docker-compose.example.yml`

## Validierung

- Frontend- und Backend-Build waren mit Node.js 26 erfolgreich.
- Die Vite-Konfiguration wurde zusätzlich mit einem expliziten
  `APP_VERSION`-Buildwert ausgeführt.
- Der Standardbuild hat den Git-Stand `20111b7` in das Frontend eingebettet.
- Die Static-Auslieferung liefert JavaScript mit `application/javascript`
  statt der SPA-Fallback-HTML aus.
- Der Browser-Smoke-Test zeigt im Footer sichtbar „Immich GPX Mapper Version
  20111b7“.
- Ein zusätzlicher Build mit explizitem `APP_VERSION` war ebenfalls erfolgreich.
- API-Smoke-Tests waren für Health-Check, nicht angemeldete Schreibsperre,
  Anmeldung, Tourdaten, Kommentare und GPX-Upload/-Download erfolgreich.
- Komoot-Import-Test: angemeldeter Abruf erfolgreich; nicht angemeldeter
  Abruf liefert 401, nicht erlaubte URLs werden mit 400 zurückgewiesen.
- Der Produktionsbuild ist nach der Komoot-Import-Erweiterung erfolgreich.
- Der offizielle Komoot-Embed mit `profile=1` wurde für den bereitgestellten
  Tourlink im Browser geöffnet und im Album angezeigt.
- Der Screenshot-Endpunkt wurde mit einem isolierten Backend und temporärem
  Datenverzeichnis erfolgreich durchgetestet.
- Der zunächst mangels Container-Runtime ausstehende Container-Test wurde
  inzwischen mit Docker Desktop erfolgreich nachgeholt; siehe Aktualisierung
  vom 02.11.2026.

## Ergebnis

Die commit-basierte Footer-Version, lokale Komoot-Screenshots und die
Logout-Korrektur sowie mehrere Touren pro Album mit zeitbasierter
Fotozuordnung und Reiseberichts-Entwürfe sind implementiert und geprüft.
Verwaltbare Freigabelinks sind umgesetzt; ihr Widerruf lässt den ausdrücklich
gewünschten normalen offenen Lesezugriff unverändert.

## Noch offene Integrationsprüfungen

- Den jeweils veröffentlichten Stand nach dem Image-Update in Portainer
  prüfen; lokale Tests ersetzen keine Prüfung des tatsächlich laufenden Images.
- Für `@fastify/static` eine kompatible Aktualisierung oder einen sicheren
  Dependency-Override für die `glob`/`minimatch`-Advisories verifizieren.
