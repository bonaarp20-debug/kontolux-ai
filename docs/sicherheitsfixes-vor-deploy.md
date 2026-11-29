# Sicherheits-Fixes vor dem ersten Deploy (Worker, Zweig datenschutz-fix)

Grundlage: Sicherheitscheck 2026-11-29, Abschnitt 4. Tests: `test/sicherheitsfixes-vor-deploy.test.mjs` (11 Tests, vor dem Code 10 rot, danach alle grün). Der alte `test/admin-key.test.mjs` entfällt, er prüfte den Header-Weg, der nicht mehr existiert.

## F-M5 Seed-Endpunkt der KI-Wissensbasis
- Befund: `/admin/seed-steuerrecht` war nur durch ein statisches Header-Secret (`X-Admin-Key` gegen `ADMIN_SEED_KEY`) geschützt und schreibt Block 1 des System-Prompts aller Nutzer.
- Änderung: `handleSeedSteuerrecht(authHeader, body, env, cors)` verlangt Firebase-Token und `istAdmin` (wie die anderen `/admin/*`-Handler): ohne Login 401, normaler Nutzer 403. Header-Weg und Aufruf von `istGleichesGeheimnis` dort entfernt. Nach dem Schreiben entsteht ein Protokolleintrag (`admin_protokoll`, Aktion `seed_steuerrecht`, Admin-Adresse, `inhalt_sha256`, Zeichenzahl, Firestore-Status), nie der Inhalt.
- Tests: ohne Login 401; alter Header allein 401; Nutzer 403 (auch mit Header); Admin 200, Hash entspricht SHA-256 von `JSON.stringify(body)`, Inhalt kommt im Protokoll nicht vor. Der Pentest-Test (falsche Header-Schlüssel) bleibt grün.
- Folge: Die Datenpflege geht künftig nur noch mit Admin-Token (Aufruf mit `Authorization: Bearer <ID-Token des Admin-Kontos>`); es gibt dafür keine Oberfläche.

## F-N2 SSRF beim Ablefy-PDF
- Befund: `payload.invoice_link` stammt aus dem unsignierten Körper; die Sperrliste prüfte nur Präfixe (kein IPv6, keine Dezimal-IP) und folgte Weiterleitungen.
- Änderung: `archiveInvoicePdf(..., opts)` mit `erlaubteHosts`; nur der Ablefy-Aufruf übergibt `ABLEFY_PDF_HOSTS` (`ablefy.io`, `ablefy.com`, `myablefy.com`, `elopage.com`, samt Unterdomains). Nur https, ohne Port und Zugangsdaten, keine IP-Literale (IPv4, IPv6, Dezimal, Hex), Weiterleitungen manuell, jede einzeln gegen die Liste geprüft, höchstens 3; Größenlimit 15 MB und `%PDF-`-Prüfung unverändert. Stripe und Mollie (signierte Ereignisse) laufen unverändert ohne Liste, nur mit der F-N3-Änderung.
- Tests: erlaubte Hosts und Unterdomain; 13 verbotene Ziele (Fremdhost, Suffix-Tricks, http, Port, Zugangsdaten, 127.0.0.1, [::1], 2130706433, 169.254.169.254, 8.8.8.8, IPv4-mapped IPv6, Hex-IP) ohne einen einzigen Abruf; Weiterleitung auf verbotenen Host/IP wird nicht gefolgt; Weiterleitung auf erlaubten Host (relativ) ok; Schleife begrenzt; Größen- und Typlimit.
- Unsicherheit: Die tatsächlichen Rechnungs-Hosts von Ablefy sind im Repo nicht belegt (Doku und Webhook-Beispiele enthalten keinen `invoice_link`). Die Liste ist aus dem Zweig integrationen übernommen und nicht gegen echte Ablefy-Rechnungen geprüft. Fällt die erste echte Rechnung auf einen anderen Host, entsteht der Beleg ohne PDF (Log: "Invoice-PDF-Host nicht erlaubt") und die Liste ist zu ergänzen.

## F-N3 Volle PDF-URL in Fehlermeldungen
- Befund: Fehlermeldungen (und damit die Logs) enthielten die komplette `pdfUrl`; Stripe-`invoice_pdf`-Links sind öffentlich abrufbar.
- Änderung: Download-Fehler und "kein PDF" nennen nur `pdfZiel.hostname`. Die Logzeilen der Aufrufer geben `e.message` aus und enthalten damit keine URL mehr.
- Test: Meldungen enthalten Hostname, aber weder Pfad noch Token; Quelltext-Wächter gegen `${pdfUrl}` in Texten.

## F-N13 E-Mail-Änderungsmails
- Befund: `/send-email-change-verification` verlangte kein bestätigtes Konto und hatte kein Limit je Zieladresse (Mail-Bombing gegen Dritte).
- Änderung: Pfad in `emailVerifiedRequiredPaths` (403 `email-not-verified`); Limit 3 Mails pro Stunde je Zieladresse (SHA-256 der kleingeschriebenen Adresse, `globalesLimit`, Schlüssel `aenderung-mail:`), danach 429 ohne Mail. Das Limit zählt unabhängig davon, ob die Adresse vergeben ist, und greift nach Format- und Wegwerfprüfung.
- Tests: unbestätigtes Konto 403 ohne Mail; vier Versuche an dieselbe Adresse (Groß-/Kleinschreibung egal): 3 Mails, dann 429; andere Zieladresse unberührt. Der bestehende Test zur identischen Antwort bleibt grün.

## Fix-Runde 2 (Opus-Lesung BK, Teil B: M-4, M-5, N-7, N-8, N-9)

### M-5 Host im Log, Hostliste
- Änderung: Die Ablehnungsmeldungen des Ablefy-PDF-Abrufs nennen nur Hostnamen: `Invoice-PDF-Host nicht erlaubt: <host>`, `Invoice-PDF-Weiterleitung nicht erlaubt: <ausgangshost> -> <zielhost>`, `Invoice-PDF-URL nicht erlaubt: <host>`. Nie Pfad, Query oder Token (F-N3 bleibt).
- Test: Meldung enthält Aus- und Zielhost, aber nicht Pfad, Query-Signatur oder Token (Weiterleitung auf eine S3-Adresse, fremder Direkthost, http-Stripe-URL).
- **Die Ablefy-Hostliste (`ABLEFY_PDF_HOSTS`) bleibt unbelegt.** Es gibt keinen Beleg im Repo, welchen Host `invoice_link` hat; sie ist plausibel, aber nicht gegen eine echte Rechnung geprüft. Eine Weiterleitung auf vorab signierte S3/CDN-Adressen würde blockiert; der Beleg entsteht dann ohne PDF, und der Nutzer merkt nichts.
- **Die Ablefy-PDF-Archivierung (und damit `ablefy_modell eigener_name`, bei dem das PDF die eigentliche Rechnung ist) gilt erst nach einer echten Rechnung als geprüft.** Vorher `eigener_name` nicht einschalten. Fällt die erste Rechnung auf einen anderen Host, steht dieser jetzt im Worker-Log (Suchtext "Invoice-PDF-Host nicht erlaubt" bzw. "Weiterleitung nicht erlaubt") und kommt in die Liste.

### M-4 Seed-Betriebsweg
- Der Seed geht nur noch mit Firebase-Token des Admin-Kontos plus Admin-Prüfung. Eine Oberfläche dafür gibt es nicht: `admin/index.html` ruft zwar andere `/admin/*`-Routen mit `auth.currentUser.getIdToken()` auf, hat aber keinen Seed-Knopf, und `auth` ist im Modul nicht von der Konsole aus erreichbar.
- Neu: `scripts/seed-steuerrecht-aufruf.mjs` (Optionen `--pruefen` ohne Netz, `--probe` ohne Schreiben, sonst Seed). Es prüft zuerst, dass anonyme Aufrufe 401 ergeben, meldet das Admin-Konto über Googles Anmeldedienst an (E-Mail und Passwort nur als Eingabe im Terminal, Passwort unsichtbar, nichts in Datei, Log oder Chat; Ziele nur Google-Anmeldung und Worker), ruft den Endpunkt und prüft die Antwort. Test: Skript gibt Token und Passwort nie aus, spricht nur die zwei Hosts an, enthält den alten Header-Weg nicht, `--pruefen` läuft ohne Netz.
- Neu: `docs/anleitung-seed-steuerrecht.md` (laienfähig, Schritt für Schritt, mit Fehlertabelle und Notweg über die Browser-Konsole der Admin-Seite, der NICHT getestet ist). Reihenfolge: erst ein erfolgreicher Probe-Seed mit dem neuen Weg samt Protokoll-Nachweis (`admin_protokoll`, Aktion `seed_steuerrecht`), dann `ADMIN_SEED_KEY` in Cloudflare löschen.
- Das Skript wurde gegen den echten Worker NICHT ausgeführt (der neue Worker ist nicht deployt). Der erste echte Lauf ist die Probe.
- Drehbuch und Checkliste liegen im App-Repo, das hier nicht bearbeitet werden darf. Fertige Ersetzung als Patch: `docs/patch-seed-doku-app-repo.diff` (im Kontolux-Repo-Stamm mit `patch -p1 < ...` bzw. `git apply` anwendbar; Trockenlauf auf Kopien war sauber). Er ersetzt in `docs/regelbesteuerung/15-phase2/rollout-drehbuch.md` die Zeilen 8, 70, 90 und den Abschnitt 232-241 und in `docs/regelbesteuerung/19-phase3/abnahme-checkliste-jona.md` Schritt 17.1 durch den neuen Weg. Zeile 54 (Live-Stand-Momentaufnahme vom 14.11. mit der Secret-Namensliste) bleibt als historische Angabe.

### N-7 Plus-Adressen beim Limit je Zieladresse (behoben)
- Der Limit-Schlüssel wird normalisiert (`adresseFuerLimit`): klein geschrieben, ohne `+tag`; bei gmail.com zusätzlich ohne Punkte und googlemail.com = gmail.com. Gilt nur für den Schlüssel, die Mail geht an die eingegebene Adresse. Risiko: gering (ein Treffer teilt höchstens das Limit von 3 pro Stunde). Punkte bei anderen Anbietern bleiben getrennt (verschiedene Postfächer). Test: Plus-, Groß-/Kleinschreibung- und Gmail-Punkt-Varianten zählen zusammen, `a.b@` und `ab@` bei anderen Anbietern nicht.

### N-8 App zeigt bei 429 nur einen allgemeinen Text (nur dokumentiert, App-Seite)
- In `index.html` (um :6590) führen 429 und 403 beim Ändern der E-Mail zu "Ein Fehler ist aufgetreten". Der Worker liefert 429 `Too Many Requests` und 403 `email-not-verified`; ein eigener Text ("Zu viele Versuche, bitte in einer Stunde erneut") ist eine App-Änderung und gehört in den App-Zweig.

### N-9 Seed-Audit bei Netzfehler (behoben)
- Der Audit-Eintrag wird jetzt auch geschrieben, wenn der Firestore-Abruf selbst wirft (`firestore_status` `netzfehler`); die Antwort bleibt 500 "Interner Fehler" ohne Inhalt. Test: Abruf wirft, Eintrag mit `seed_steuerrecht` und `netzfehler`, nie der Inhalt.

## Läufe
- `npm test`: 1191 Tests (Hauptlauf, nach Fix-Runde 2; zuvor 1187) und 118 (Zeitraum-Lauf) grün, Testskripte 18 ok.
- `node test-integrationen-lokal.mjs` auch mit `TZ=UTC`: je 86 bestanden.
- `scripts/deploy-check.mjs`: OK (Nachbarordner ds-wt/Kontolux, Landing-Symlink vorhanden). Vorprüfung nicht gestartet.

## Deploy-Hinweise
- Reiner Worker-Deploy, keine Konfigurationsänderung nötig (`wrangler.toml`, Rules, Features unverändert).
- Erst nach dem Deploy das Secret löschen (Reihenfolge egal für die Sicherheit, der Code liest es nicht mehr).
- Nach dem Deploy je Fix kurz prüfen: `/admin/seed-steuerrecht` ohne Login liefert 401; Passwort-/E-Mail-Änderung im Konto geht mit bestätigter Adresse weiterhin (Änderungsmail kommt an).

## Jonas Aufgaben
1. Nach dem Deploy in Cloudflare das Worker-Secret `ADMIN_SEED_KEY` löschen (Dashboard: Workers, kontolux, Einstellungen, Variablen und Secrets; oder `wrangler secret delete ADMIN_SEED_KEY`).
2. Bei der ersten echten Ablefy-Rechnung prüfen, ob das PDF am Beleg hängt; sonst im Worker-Log den Host ablesen und `ABLEFY_PDF_HOSTS` ergänzen.
3. Der Hinweis in `docs/` von Kontolux (Sicherheitscheck F-M5, F-N2, F-N3, F-N13 auf "behoben" setzen) gehört in den App-Zweig.

## Offene Punkte
- Ablefy-Hostliste ungeprüft (siehe oben).
- Aufruf des Seed-Endpunkts hat keine Oberfläche, nur den Token-Weg.
