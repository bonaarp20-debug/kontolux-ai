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

## Läufe
- `npm test`: 1187 Tests (Hauptlauf) und 118 (Zeitraum-Lauf) grün, Testskripte 18 ok.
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
