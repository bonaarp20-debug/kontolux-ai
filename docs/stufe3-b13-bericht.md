# Stufe 3, B13: Erinnerungsmail zum Bericht-Import (Schritt S17)

Stand 2026-11-28, Zweig `integrationen` im Worker-Worktree. Nichts deployt, gepusht oder getaggt. `wrangler.toml`, `steuerkern/`, `firestore.rules` und `config/features` sind unverändert.

## Entscheidung Jona (Grundlage)

Die monatliche Erinnerungsmail ist für **alle** Konten standardmäßig **aus**. Es gibt einen Schalter in Einstellungen → Benachrichtigungen (jederzeit änderbar) und einen einmaligen Hinweis (Pop-up) an alle Konten mit An und Aus. Nur ein ausdrückliches Ja gilt als Einwilligung; ohne Handlung bleibt es aus.

## Änderung

| Datei | Inhalt |
|---|---|
| `regel/plattformbericht-erinnerung.js` (neu) | Lauf, Mailtext, Abmelde-Token, Abmelden |
| `worker.js` | Import, Aufruf im Cron `0 3 * * *` (nach der Fristen-Erinnerung), Route `/bericht-erinnerung-abmelden` (GET und POST), `berichtErinnerungCron` |
| `regel/audit.js` | zwei neue Audit-Aktionen `bericht_erinnerung`, `bericht_erinnerung_abmeldung` |
| `test/integr-s3-erinnerung-{helfer,lauf,abmeldung}` | 48 Tests, alles erfunden, Mail nur gemockt |

**Cron-Slot:** der tägliche Slot `0 3 * * *` (neben `fristErinnerungenSenden`), nicht `0 8 1 * *`. Grund: Der Versand soll nach Datenvertrag, Design T 3.15 und Einwilligungstext (AM Teil 8, 11.2: "zwischen dem 8. und 14. des Folgemonats") im Fenster 8. bis 14. liegen; der Monatserste liegt außerhalb. Ein verpasster Lauf wird am nächsten Tag nachgeholt. `wrangler.toml` bleibt unverändert.

### Ablauf des Laufs

1. **Fenster:** nur 8. bis 14. nach Berliner Datum, Bezug Vormonat. Außerhalb: keine einzige Anfrage.
2. **Schalter:** `bericht_erinnerung` UND `bericht_import` in `config/features` (fehlt, aus, kaputt, nicht lesbar = aus). Ist einer aus, gibt es genau eine Lesung (`config/features`), keine Schreibzugriffe, Dokumente byte-gleich (getestet).
3. **Kandidaten:** Sammlungsgruppen-Abfrage `plattformbericht_status` mit `erinnerung_mail == true`; je Konto frisch die Statusdokumente gelesen.
4. **Einwilligung vollständig** (je Plattform): `erinnerung_mail === true` (nur Boolean), `erinnerung_mail_zustimmung_am` gesetzt (Text oder Zeitstempel, nicht leer) und `erinnerung_hinweis_version` gesetzt (`^[A-Za-z0-9._-]{1,40}$`). Sonst gilt es als keine Einwilligung.
5. **Weitere Bedingungen:** Plattform verbunden (`webhook_secrets/{plattform}.enabled === true`, nach T 3.15), Vormonat dort nicht `vollstaendig`, kein Merker `erinnerung_<JJJJ-MM>_am` an irgendeiner Plattform des Kontos, Konto nicht gesperrt (`mailAdresseFuerErinnerung` liefert bei deaktiviertem Konto keine Adresse).
6. **Eine Mail je Konto und Monat** für alle berechtigten Plattformen.
7. **Merker vor dem Versand**, Vorbedingung `updateTime` auf jedes Statusdokument, im selben commit wie der Audit-Eintrag. Zwei gleichzeitige Läufe senden höchstens einmal (Test mit `Promise.all`). Ohne geschriebenen Merker wird nie gesendet.
8. **Fehler beim Versand:** Merker wird zurückgenommen (mit `exists=true`), morgen wird nachgeholt. Misslingt die Rücknahme oder bricht der Worker ab, bleibt der Merker stehen (bewusst at-most-once, wie bei der Fristen-Erinnerung, SCHLUSS-FIX2 N4).
9. **Grenzen je Lauf:** 100 Mails, 800 Unteranfragen (je Konto etwa 8), 5 Fehlversuche (danach Abbruch `fehlerlimit`, kein Durchprobieren aller Konten), 300 geprüfte Konten. Reihenfolge nach UID mit tagesabhängiger Rotation, damit dauerhaft fehlschlagende Konten nicht jeden Tag dieselben Nachfolger verdrängen. Der Rest folgt am nächsten Tag des Fensters.
10. **Audit** (`audit_v2`-Kette, details nur `monat`, `plattformen` (Zahl), `stufe` = reserviert oder zurueckgenommen). Logs nur Zähler und Fehlerklassen.

### Mail

Betreff "Dein Auszahlungsbericht für Oktober 2026 fehlt noch". Inhalt nach AM 11.2 (sachlich): Monat, Plattformname(n), Link in die App, Satz "Du erhältst diese E-Mail, weil du der Erinnerung zugestimmt hast", Abmeldelink, Absenderzeile mit `jona@kontolux-ai.de` und Hinweis auf Widerruf an `info@kontolux-ai.de`. Keine Beträge, keine Kundendaten, keine Tarif- oder Funktionshinweise (Test prüft die Wörter). Header `List-Unsubscribe` (Link) und `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.

### Abmeldelink

`https://kontolux-main.jonadrews012.workers.dev/bericht-erinnerung-abmelden?t=<uid>.<ablauf>.<hmac>`.

- Signatur HMAC-SHA256 über `uid|ablauf`, Schlüssel aus `TOKEN_ENCRYPTION_KEY` mit eigenem Präfix (kollidiert nicht mit dem Abo-Link), Gültigkeit 400 Tage, Vergleich in konstanter Zeit.
- GET zeigt nur eine Bestätigungsseite und schreibt nichts (Mail-Scanner rufen Links vorab auf). POST meldet ab, auch für den One-Click der Mailprogramme.
- Wirkung für das ganze Konto: `erinnerung_mail = false`, `erinnerung_mail_zustimmung_am` gelöscht (Vertrag 6.1 "wird beim Abbestellen gelöscht"); Fassung, Merker und alle übrigen Felder bleiben. Idempotent (zweiter Aufruf ändert nichts und schreibt kein Audit). Audit `bericht_erinnerung_abmeldung` (Weg `link`, Zahl).
- Gilt immer, auch bei ausgeschaltetem Schalter (Widerruf darf nie vom Schalter abhängen). Ungültig, verändert, fremdes Konto, abgelaufen oder ohne Schlüssel: 400 ohne Änderung. Firestore-Fehler: 503, der Link bleibt gültig.

## Tests (zuerst rot)

Commit 1 (`d76666d`) enthält nur die Tests; beide Dateien liefen rot (Modul fehlte). Danach Modul (`ce5fe01`) und Verdrahtung (`e213572`), alle 48 Tests grün.

- **Lauf (32):** Fenster (7./8./14./15., Jahreswechsel, außerhalb keine Anfrage), Einwilligung (11 Fälle von fehlend bis falscher Typ, Zeitstempel), nie nach Widerruf, Schalter aus (7 Konfigurationen, byte-gleich, höchstens 1 Anfrage), Config nicht lesbar, Idempotenz im Monat und im Folgemonat, parallele Läufe, mehrere Plattformen in einer Mail, Vormonat vollständig, Plattform nicht verbunden oder `enabled false`, gesperrtes Konto, ungültige Kennungen, Sendebudget (3 und 100), Unteranfragen-Budget (nie Mail ohne Merker), Fehlschlag, Wurf, Massenfehler, Adressfehler, Merker nicht schreibbar, Rücknahme misslingt, Mailtext und Header, kein Personendatenleck (Mail, Log, Audit), Audit-Kette.
- **Abmeldung (16):** Token gültig, ungültig (16 Formen), abgelaufen, Konto-Bindung; Abmelden (alle Plattformen, fremdes Konto unberührt, idempotent, ohne Dokumente, Audit); Worker-Cron mit Resend-Attrappe (an, aus, außerhalb, gesperrt, andere Cron-Slots); Route GET/POST/ungültig/Methoden.
- **Mutationsprobe:** Zustimmungszeitpunkt ignorieren, Standard an, kein Merkercheck, Verbindung ignorieren, kein Fehlerlimit, "vollständig" ignorieren: jeweils von mindestens einem Test erkannt (zwei Lücken, `enabled` und `erinnerung_mail` je Plattform, wurden durch einen Zusatztest geschlossen).
- Es wird NIE eine echte Mail gesendet: `sende` ist eine Attrappe, im Worker-Test fängt ein Fetch-Mock Resend ab.

## Läufe am Ende

- `node --test test/*.test.mjs`: 1671 Tests, 1671 bestanden, 0 Fehler.
- Zeitraum-Lauf (`DATEV_LESEMODUS=zeitraum`, sieben Dateien): 149 von 149 bestanden.
- Testskripte (`scripts/test-skripte.mjs`): 18 ok, 0 fehlgeschlagen.
- `node test-integrationen-lokal.mjs`: 86 bestanden, 0 fehlgeschlagen; ebenso mit `TZ=UTC`.
- `npm run deploy:check` (`scripts/deploy-check.mjs`): OK.

## Offene Fragen und Hinweise

1. **Index (App):** Die Sammlungsgruppen-Abfrage auf `plattformbericht_status.erinnerung_mail` braucht das Feld-Override auf Sammlungsgruppenebene (T 3.16, Muster `A:firestore.indexes.json:38-48`). Ohne den Index schlägt die Abfrage fehl; der Lauf zählt das als Fehler, sendet nichts (fail-closed). Der Index gehört nicht zu diesem Auftrag und ist vor dem Einschalten anzulegen (Sperrfenster Regel- und Index-Deploys 20.12.2026 bis 12.01.2027 beachten). BERICHTIGT (AY B-N8, siehe Abschnitt "Korrektur nach Gegenlesung AY"): Das Feld-Override existiert schon im App-Zweig (Commit `cbb1ded`, `firestore.indexes.json`); offen ist nur der Deploy.
2. **Schalter-Namen:** `bericht_erinnerung` und `bericht_import` stehen noch nicht in den Worker-Listen (Schritt S13: `FEATURES_KASSE`-Erweiterung, `features_konten`, Paritätstest). Das Modul braucht das nicht (fehlender Name = aus); für Pilotkonten über `features_konten` ist S13 nötig. `configFuerKonto` ist bereits eingebunden, die Pilotliste wirkt also, sobald S13 die Namen aufnimmt.
3. **Fassungskennung (Anwalt, AN M-2):** Das Modul akzeptiert jede Fassung nach dem Muster, hat also keine Positivliste. M-2 empfiehlt je Weg eine eigene Kennung (`bericht-erinnerung-popup-v1`, `bericht-erinnerung-schalter-v1`) oder denselben Wortlaut in beiden Wegen. Das entscheidet B12/B14 und der Anwalt; eine Liste erlaubter Fassungen lässt sich in `einwilligungVollstaendig` ergänzen.
4. **Impressum-Fußzeile (AN M-2, § 7 Abs. 2 Nr. 3 UWG):** Die Mail nennt Absender und Adressen, trägt aber keinen Impressum-Link, weil im Worker keine Impressum-URL belegt ist. Vor dem Einschalten Link oder Pflichtangaben vom Anwalt festlegen lassen. Texte sind Entwürfe nach AM 11.2 ("ENTWURF, Anwalt prüfen"); der Satz zur Werbung (M-2) gehört in die Datenschutzerklärung, nicht in die Mail.
5. **Fremde Änderungen im Worktree:** Während der Arbeit erschienen Änderungen anderer Aufträge (`regel/erstattung-*.js`, `test/integr-2b2-av-korrektur.test.mjs`, später `test/integr-s3-plan-korrektur.test.mjs`). Sie sind nicht von B13 und wurden nicht angefasst oder committet; die Läufe oben schließen den dann aktuellen Stand ein und waren grün.
6. **Kein Pop-up-Zustand im Worker:** Das Hinweisfenster speichert nach AM 11.1 zusätzlich `erinnerung_hinweis_gesehen_am` und den Zustand "Später entscheiden". Das Feld steht nicht im Datenvertrag v3 6.1; der Lauf liest es nicht. Für B12/B14 bitte klären, ob der Vertrag es aufnimmt (sonst entfällt "gesehen" oder wird App-seitig gemerkt).
7. **Verbundene Plattform:** "Verbunden" heißt `webhook_secrets/{plattform}.enabled === true` (T 3.15). Wer Berichte ohne Webhook-Anbindung importiert, bekommt keine Erinnerung. Falls die Erinnerung auch dann gelten soll, ist diese Bedingung eine Zeile.
8. **Grenze bei sehr vielen Konten:** Die Prüfgrenze von 300 Konten je Lauf und die Rotation reichen für die Pilotphase; bei tausenden Einwilligungen müsste die Abfrage seitenweise mit Fortschritt arbeiten. Mails selbst sind bis 100 je Lauf begrenzt, der Rest folgt an den Folgetagen des Fensters.
9. **Datenschutz im Link:** Das Token enthält die Konto-ID (kein Klartext der Adresse). Die Route loggt weder Token noch Konto-ID (getestet).

## Hinweise für die App (B12 und B14: Einstellungen → Benachrichtigungen, Pop-up)

- **Schreibweg:** Der Client kann `plattformbericht_status` nicht schreiben. Ja und Nein laufen über `POST /plattformbericht` Aktion `einstellungen` mit `erinnerung_mail: true|false` und `erinnerung_hinweis_version` (höchstens 40 Zeichen); der Worker setzt `erinnerung_mail_zustimmung_am` (nur beim ersten Ja, bleibt beim erneuten Speichern stehen).
- **Je Plattform:** Einstellung und Einwilligung liegen je Plattform (`plattformbericht_status/{plattform}`). Der eine Schalter in der App muss deshalb für alle verbundenen Plattformen setzen (eine Anfrage je Plattform) oder die App zeigt je Plattform einen Schalter. Der Abmeldelink wirkt für alle Plattformen des Kontos.
- **Widerruf:** Nein im Pop-up, Schließen und "Später entscheiden" setzen nichts (Standard aus bleibt, kein Eintrag nötig). Schalter aus: `erinnerung_mail: false` senden. Der Abmeldelink löscht die Zustimmung selbst; die Aktion `einstellungen` muss bei `erinnerung_mail: false` ebenfalls `erinnerung_mail_zustimmung_am` löschen (Vertrag 6.1), das gehört zu B9/B10 und ist dort zu prüfen. Der Lauf verlangt ohnehin `erinnerung_mail === true`, ein Widerruf wirkt also auch ohne Löschung.
- **Anzeige:** Der Schalter zeigt den Zustand aus `status.erinnerung_mail` (nach Abmeldung über den Link steht dort `false`; die App muss beim Öffnen neu lesen, nicht aus einem Zwischenspeicher).
- **Text:** Einwilligungstext 11.2 und Fassung stimmen überein: gespeichert wird die Fassung des Textes, den der Nutzer am jeweiligen Weg sah (AN M-2); Link zur Datenschutzerklärung beim Pop-up.
- **Schalter an der Funktion:** Solange `bericht_erinnerung` oder `bericht_import` in `config/features` fehlt oder aus ist, kommt keine Mail, auch bei gesetzter Einwilligung. Die Einwilligung bleibt gespeichert.

## Korrektur nach Gegenlesung AY (28.11.2026)

Grundlage: `docs/integrationen-analyse/AY-gegenlesung-b13-und-av.md`. Stand vorher `d9f3dd6`. Nicht in diesem Auftrag: die kontoweite Einwilligung (B-M2) und die Aktion `einstellungen` (B-M1, B9, nach Vertrag v4).

| Befund | Behebung | Test |
|---|---|---|
| B-M3 Impressum | Konstante `ANBIETER` (`name`, `anschrift`, `impressum`) in `regel/plattformbericht-erinnerung.js`; die Mail trägt "Anbieter: Name, Anschrift. Impressum: https://kontolux-ai.de/impressum". Name und Anschrift sind ausdrücklich als `PLATZHALTER ... (vom Anwalt festzulegen)` markiert und vor dem Einschalten zu ersetzen. Kein technischer Sperrschalter (die Worker-Tests laufen mit der Konstante): Pflichtpunkt der Einschalt-Checkliste. | `integr-s3-erinnerung-ay` |
| B-M4 bestätigte Adresse | `adresseFuerErinnerung(user, { nurBestaetigt })`: `emailVerified === true` oder Google-Anbieter mit gleicher Adresse (Regel wie `verifyFirebaseToken`); sonst `{ grund: 'unbestaetigt' }`: keine Mail, kein Merker, Zähler `unbestaetigt` im Ergebnis und im Log (ohne Adresse). Nur die Erinnerungsmail nutzt `nurBestaetigt: true`; die Fristen-Erinnerung bleibt unverändert. | Einheit, Lauf und echter Worker-Cron |
| B-N1 | Text: "ist der Bericht für X in Kontolux noch nicht vollständig". | ja |
| B-N3 | Wirft der Versand (mehrdeutig), bleibt der Merker stehen (Zähler `unklar`, zählt als Fehler). Nur ein sicherer Fehlschlag (`false`) oder 429 nimmt den Merker zurück. | ja |
| B-N4 | `sendEmailStatus` liefert den Status; 429 wird als `'rate'` gemeldet: Merker zurück, Lauf endet mit `abbruch: 'rate'`, kein Fehlerzähler. `sendEmail` unverändert (ruft `sendEmailStatus`). | Lauf und Worker-Cron |
| B-N5 | Antwort auf ungültigen oder abgelaufenen Link nennt Einstellungen → Benachrichtigungen und info@kontolux-ai.de. | ja |
| B-N8 | Dieser Bericht: Index existiert im App-Zweig (`cbb1ded`), Deploy steht aus (Sperrfenster beachten). | - |
| B-N9 | Mutanten getötet: `=== true` statt `!!` (Lauf und Abmeldung), `TOKEN_GUELTIG_TAGE` (genau 400 Tage). Eigene Gegenprobe: alle vier Mutanten (`!!` in Einwilligung, `!!` in Abmeldung, 4000 Tage, Adresse ohne Prüfung) lassen Tests scheitern. | ja |

Geändert in bestehenden Tests: Der Worker-Cron-Test liefert `emailVerified: true`; "Versand wirft" erwartet jetzt, dass der Merker bleibt; der Test-Helfer übergibt einen erfundenen Anbieter.

Bewusst nicht: B-N2 (Plattform nach Monatsende verbunden), B-N6 (Runbook), B-N7 (Seiten der Abfrage), B-N10 (Archiv/Löschen, B9), B-N11 (Logzeile in `sendEmail`, vorbestehend), B-N12 (DKIM-Testmail) und alle Punkte von B-M1 und B-M2.
