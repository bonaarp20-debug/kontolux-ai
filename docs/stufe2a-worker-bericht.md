# Stufe 2a (Worker): Fundament der Integrationen, Bericht vom 28.11.2026

Zweig `integrationen` (Worktree `/Users/jona/Desktop/integr-wt/KontoluxWorker`, Basis 90762e5 aus Stufe 1). Nichts deployt, nichts gepusht, kein Tag, `wrangler.toml`, `firestore.rules`, `config/features` und `regel/gemeinsam.js` unverändert, keine Netztests, keine neuen Abhängigkeiten. Antworten für die App: `docs/integrationen-2a-api.md`.

Rot = Test lief gegen den Stand ohne die Änderung an `worker.js` und schlug fehl; grün = nach der Änderung. Für die reinen Funktionen, die es vorher nicht gab, wurden beim Rot-Lauf Platzhalter eingesetzt (sonst scheitert schon der Import). Der CopeCart-Webhook-Test ist nur mit `TZ=UTC` rot (so läuft ein Cloudflare Worker); auf einem Rechner mit Berliner Zeitzone las `new Date()` die Angabe zufällig richtig. Die neuen Tests laufen in beiden Zeitzonen grün.

Testdateien: `test/integr-s2a-ueberwachung.test.mjs` (13 Tests), `test/integr-s2a-restfehler.test.mjs` (14 Tests). Die Test-Attrappe `test/integr-s1-helfer.mjs` wendet jetzt `:commit`-Schreibvorgänge an (update mit Maske, `currentDocument.exists`, increment) und kann Fehler beim commit einspielen; alle bisherigen Tests bleiben grün. Neues Modul: `regel/integr-fundament.js`.

## 1. Überwachung

- **Änderung:** Je Integration wird beim Abruf der Einstellungen (`action: 'get'`) ein Zustand berechnet und als zusätzliches Feld `ueberwachung` geliefert (Zustände `aus`, `wartet`, `aktiv`, `still`, `signaturfehler`; Details in `docs/integrationen-2a-api.md`). Kein Cron, kein E-Mail-Versand, kein Alarm an Dritte.
  - Still: Standard 7 Tage (Webhook-Plattformen), 1 Tag für SumUp (Basis `sync_letzter_lauf`, ein fehlgeschlagener Abruf zählt nicht als Lebenszeichen). Konfigurierbar über Worker-Variablen `INTEGRATION_STILL_TAGE_WEBHOOK`, `INTEGRATION_STILL_TAGE_ABRUF`, `INTEGRATION_SIGFEHLER_SCHWELLE` und je Integration über das Dokumentfeld `still_schwelle_tage` (1 bis 90). Ohne Aktivität zählt die Zeit ab der Einrichtung.
  - Signaturfehler: Zähler je Integration und Berliner Tag (`sigfehler_JJJJMMTT`, Firestore-increment, atomar) plus `sigfehler_letzter`, im Dokument `webhook_secrets/{plattform}`. Nur Zahl und Zeitpunkt, nie Inhalt, Header oder IP. "Gehäuft" = mindestens 5 Ablehnungen heute oder gestern und seitdem keine gültige Nachricht.
  - Die Handler von Stripe, Digistore24, CopeCart, PayPal und Shopify kennzeichnen eine abgelehnte Signatur mit einem internen Antwort-Header; der Router zählt und entfernt ihn (gleiches Muster wie der Empfangsnachweis). Gezählt wird erst nach bestandener URL-Prüfung.
- **Stellen:** `regel/integr-fundament.js` (neu); `worker.js`: Import Zeile 42, `mitEmpfangsnachweis` (Zählen und Header entfernen), `ipnFehler` (Parameter `sigfehler`), die fünf Ablehnungsstellen (Stripe, PayPal, Digistore24, CopeCart, Shopify), `handleWebhookSettings` get (Felder `ueberwachung`, `belegzaehler`).
- **Test:** `integr-s2a-ueberwachung.test.mjs`: rot 7 von 13 (die 6 reinen Zustands-Tests laufen vorher grün, weil das Modul neu ist), grün 13 von 13. Geprüft: Zustände, Schwellen, Konfiguration, Sommerzeit-Tagesrechnung, Zählen bei allen fünf Plattformen, 12 gleichzeitige Ablehnungen = 12, falsche URL zählt nicht, kein Inhalt gespeichert, interner Header verlässt den Worker nicht, Fehler beim Zählen ändert die Antwort nicht, Warnung endet nach gültiger Nachricht.
- **Annahmen:** Schwelle "gehäuft" 5 und Fenster heute/gestern sind meine Wahl (die Vorgabe nannte keine Zahl). Eine Warnung setzt sich nach `save` mit Zugangsdaten zurück, weil `save` das Dokument komplett ersetzt (gewünscht).
- **Nicht gebaut:** Mollie zählt keine Signaturfehler (Prüfung per API-Abruf, keine Signatur), Ablefy und SumUp haben keine Signatur. Keine Nutzeraktion zum Ändern der Schwelle (nur Betreiber). Die Anzeige in der App (anderer Auftrag).

## 2. Belegzähler atomar

- **Änderung:** `incrementWebhookBelegCount` zählt nicht mehr im KV (lesen, plus 1, schreiben: nicht atomar, gleichzeitige Belege verloren Zählungen), sondern mit einem Firestore-increment in einem `:commit` auf `users/{uid}/webhook_processed/zaehler_belege_JJJJ-MM` (Felder `anzahl`, `monat`, `aktualisiert_am`), Monat nach Berliner Zeit. Aufrufer und Stellen (9) unverändert. Fehler werden verschluckt, es gibt keine Grenze und keine Sperre. Der Zählerstand kommt in der get-Antwort als `belegzaehler: { monat, anzahl }`.
- **Warum nicht `reserviereZaehler`:** Eine Funktion dieses Namens gibt es nicht; das Muster in `regel/zaehler.js` (`reservieren`) vergibt einmalige Rechnungsnummern mit optimistischer Transaktion und Wiederholungen. Für reines Zählen ist der increment-Transform darunter (gleiche Technik wie `buchTagesBewegung`) der passende, einfachere Baustein ohne Lesen vor dem Schreiben. Die Sammlung `zaehler` fällt außerdem unter die zehnjährige Aufbewahrung (`AUFBEWAHRUNG_SAMMLUNGEN`) und wäre für einen Statistikzähler falsch; `webhook_processed` wird bei Kontolöschung und Archivlauf ohnehin geräumt und hat keine Client-Regel.
- **Stellen:** `worker.js` `incrementWebhookBelegCount`; `regel/integr-fundament.js` `zaehleBeleg`, `leseBelegZaehler`.
- **Test:** `integr-s2a-ueberwachung.test.mjs`: 20 gleichzeitige Belege ergeben genau 20 (rot: kein Zähler im Dokument, grün); Zählen schlägt fehl: Beleg wird trotzdem gebucht, Antwort 200; Stand 99999 zählt weiter (keine Sperre); Lesefehler verhindert die Antwort nicht; kein `webhook_belege:*` im KV mehr. Hinweis: Die Test-Attrappe arbeitet je Aufruf nacheinander; die Atomarität selbst garantiert Firestore (increment), die Tests belegen das richtige Zusammenspiel, nicht die Datenbank.
- **Annahmen:** Beginn der Zählung bei null ab Deploy (alte KV-Stände werden nicht übernommen, die Einträge laufen nach 35 Tagen ab; der Aufräumcode in der Kontolöschung für `webhook_belege:*` bleibt als harmlos stehen). Der Zähler gilt je Konto, nicht je Plattform.

## 3. Restfehler aus 00-GESAMTBERICHT 2.2 E

Test: `integr-s2a-restfehler.test.mjs`, rot 12 von 14 (mit `TZ=UTC` 13 von 14; der 14. Test, "alle Feldnamen klein bei Digistore24", ist ein Schutztest und war schon grün), grün 14 von 14.

### (a) CopeCart: Datum ohne Zeitzone
- **Änderung:** `copecartZahlungsdatum` (neu, exportiert): mit Zeitzone (Z, +hh:mm) exakter Zeitpunkt, Ziffern Unix-Sekunden, Angabe ohne Zone gilt als Berliner Ortszeit, also gilt der genannte Kalendertag (Mittag-UTC-Anker, gleiche Technik wie bei Digistore24). Vorher las `new Date()` eine Angabe ohne Zone als UTC: "2026-06-25 23:30:00" landete am 26.06., "2026-12-31 23:30:00" im nächsten Jahr. Test: Sommerzeit, Zeitumstellungstage, Jahresgrenze, Z-Angabe.
- **Stelle:** `worker.js` `copecartEventToBeleg`, `copecartZahlungsdatum`.
- **Annahme (wichtig):** Die IPN-Doku v1.6.7 (Q 1.1, C) nennt weder Format noch Zeitzone von `transaction_date`; sie enthält kein Beispiel-JSON. Ich nehme Berliner Ortszeit (deutscher Anbieter, alle bisherigen Test-Beispiele tragen +02:00). Für Ablefy gilt dagegen UTC (Stufe 1, aus einem Pipedream-Beispiel). Beim ersten echten CopeCart-Kauf im Browser-Gate gegenprüfen; bei UTC wäre nur der Zweig "ohne Zone" zu ändern.

### (b) Stripe: gescheiterte Erstattung
- **Änderung:** Wird eine als `pending` gebuchte Erstattung (`refund.created`) später als gescheitert gemeldet (`refund.failed`, oder `refund.updated` mit Status `failed` oder `canceled`), bucht der Worker eine Gegenbuchung (Einnahme über denselben Betrag, Name "Stripe: Erstattung gescheitert (Gegenbuchung)", Hinweis im Buchungstext mit Erstattungs-ID, Zahlungs-ID und, wenn lesbar, dem Grund). Möglich ohne Stripe-API-Zugriff, weil das Ereignis selbst Betrag, ID und Status trägt.
  - Sicher: Gegenbuchung nur, wenn die Erstattung als `pending` von uns gebucht wurde (Marker `webhook_processed/stripe_refund_pending_{id}`, gesetzt beim Buchen von `refund.created` mit Status `pending`). Ohne Marker: 200 ohne Buchung (`ignored: erstattung_nicht_gebucht`), damit nie eine Einnahme ohne zugehörige Erstattung entsteht.
  - Idempotent: Beleg-Schlüssel `stripe_refund_failed_{id}` (ein Beleg je Erstattung, egal ob `refund.failed` oder `refund.updated` zuerst kommt, auch bei Wiederholung und Gleichzeitigkeit) plus Marker.
  - Steuer: Satz aus der Integrationseinstellung wie bei einer normalen Stripe-Einnahme (kein Steuerfall aus dem Erstattungsobjekt).
- **Stellen:** `worker.js` `stripeErstattungGescheitertId`, `stripeEventToBeleg` (Zweig `refund.failed`/`refund.updated`), `handleStripeWebhook` (Prüfung vor `stripeEventToBeleg`, Marker nach dem Buchen).
- **Test:** pending-Erstattung scheitert: genau eine Gegenbuchung; refund.updated und Wiederholung dedupliziert; nie gebuchte oder `succeeded`-Erstattung: keine Gegenbuchung; Kleinunternehmer; reine Funktion.
- **Annahmen und Grenzen:** (1) Der Nutzer muss `refund.failed` bzw. `refund.updated` bei Stripe abonnieren (Texte der Karte, App-Auftrag). (2) Erstattungen, die VOR diesem Stand als `pending` gebucht wurden, haben keinen Marker und werden nicht gegengebucht (nicht erkennbar, ob sie je gebucht wurden); ob es solche Fälle gibt, ist nicht prüfbar (kein Produktionszugriff). (3) Die Gegenbuchung ist eine Einnahme mit dem gewählten Satz; ob die ursprüngliche Erstattung die USt schon gemindert hat, hängt an Punkt (e) (Korrekturbeleg, Stufe 2b), deshalb steht "Bitte Steuersatz prüfen" im Buchungstext. Falls Kunden betroffen sind, Frage an den Steuerberater.

### (c) Mollie: zurückgenommene Rückbuchung
- **Nicht gebaut, nur dokumentiert.** `mollieErstattungenBuchen` (worker.js, Zeilen um "hatRueckbuchung") überspringt Rückbuchungen mit `reversedAt` (`if (!c.reversedAt)`); eine schon vorher gebuchte Rückbuchung, die später zurückgenommen wird, bleibt dagegen gebucht. Eine Gegenbuchung wäre im alten Formular-Format grundsätzlich möglich (bei erneutem Aufruf `reversedAt` einer gebuchten Rückbuchung erkennen, Marker je Rückbuchungs-ID). Ob Mollie dafür den klassischen Webhook überhaupt erneut auslöst, ist nicht belegt. Da das Mollie-Format in Teil B (Next-gen, Fehler 4) neu gebaut wird, gehört die Gegenbuchung dorthin (Abruf der Erstattungen und Rückbuchungen per Cron, mit Marker je Rückbuchung).

### (d) Stripe: Zahlungstag statt Anlage des PaymentIntent
- **Änderung:** `stripeZahlungszeitpunkt`: expandierte `latest_charge.created`, sonst `charges.data[0].created` (API-Versionen bis 2022-11), sonst `event.created` (Zeitpunkt des Ereignisses "Zahlung erfolgreich"), sonst `obj.created`. Der Webhook liefert `latest_charge` nur als ID, deshalb ist in der Praxis meist `event.created` der Treffer. `bezahlt_am` und der Monat im Belegnamen folgen dem Zahlungstag.
- **Stelle:** `worker.js` `stripeEventToBeleg` (payment_intent.succeeded).
- **Test:** reine Funktion (Reihenfolge); verzögerte Zahlung (angelegt vor 6 Tagen, bezahlt vor 3 Tagen) bucht am Zahlungstag; ohne Ereigniszeit wie bisher. Rot: Buchung am Anlagetag.
- **Annahme:** `event.created` entspricht dem Zahlungszeitpunkt (Zeitpunkt der Erstellung des Ereignisses; bei Wiederholungen der Zustellung bleibt er gleich). Nicht gegen die Stripe-Doku im Netz geprüft (kein Netz).

### (e) Erstattungen mit dem "letzten Satz" der Quelle
- **Nicht geändert, dokumentiert.** Betrifft die USt-Schätzung der App (`index.html`, Satz = zuletzt verwendeter Satz der Quelle) und den DATEV-Export (Erstattung auf das Erlöskonto des letzten Satzes, `regel/datev-lesen.js`). Bei mehreren Sätzen je Plattform oder Satzwechsel wird die Erstattung mit dem falschen Satz gemindert. Lösung ist der Korrekturbeleg mit Satz aus dem Original (Stufe 2b, Kern-Release; den Bezug aufs Original gibt es mit Feature `plattform` schon in `plattform_daten`).

### (f) Shopify: gemischte Sätze
- **Änderung:** `shopifyEinheitlicherSatz` prüft die `tax_lines` der Bestellung, der Positionen und des Versands (Steuerbetrag über 0). `betrag_netto` wird nur bei höchstens einem Satz gesetzt; ohne `tax_lines` im Payload bleibt es wie bisher. Zusätzlich verwirft der Handler ein Plattform-Netto, das nicht zum Satz des Belegs passt (gewählter Satz, Auslandskunde, Fremdwährung; Toleranz 2 Cent). Beim Schreiben setzt `writeBelegAsAdmin` dann das Netto aus Brutto und gewähltem Satz (wie bei allen anderen Plattformen).
- **Stellen:** `worker.js` `shopifyEventToBeleg`, `shopifyEinheitlicherSatz`, `handleShopifyWebhook` (Prüfung vor dem Schreiben).
- **Test:** Mischung 19/7: Netto 144,96 (aus Brutto und Satz 19) statt 150,00; einheitlich 19 %: 100,00 bleibt; einheitlich 7 % bei gewähltem Satz 19: weggelassen (89,92); reine Funktion. Der bestehende `test-shopify-webhook-lokal.mjs` (Netto 100 ohne `tax_lines`) bleibt grün.
- **Hinweis:** Bei gemischten Sätzen steht damit ein rechnerisches Netto zum gewählten Satz, kein exaktes Netto aus der Plattform. Die richtige Aufteilung nach Sätzen ist Sache des Mischsatz-Wegs (`plattform_daten`, Feature `plattform`).

### (g) Shopify-Kommentar "48 Stunden"
- **Änderung:** Kommentar bei `webhookZeitstempelAbgelaufen` korrigiert auf 8 Versuche in 4 Stunden, danach wird das Abo entfernt (B-plattformen-api.md, Quelle shopify.dev "Troubleshooting webhooks"). Die Grenze von 72 Stunden im Code bleibt unverändert (bewusst großzügig, nur Kommentar). Die Angabe "48 Stunden" bei SumUp (PENDING-Frist) ist eine andere Sache und bleibt.
- **Stelle:** `worker.js` Kommentar vor `WEBHOOK_MAX_ALTER_MS`. Kein Test nötig.

### (h) Digistore24: Sortierung der Signatur
- **Änderung:** Die offizielle IPN-Anleitung (C, Teil 2; Q) verlangt Sortierung nach Feldname ohne Beachtung der Groß-/Kleinschreibung. Ein Testvektor liegt in den Berichten nicht vor (die Anleitung ist ein PDF von 2018, `dev.digistore24.com` war gesperrt). Deshalb werden jetzt beide Sortierungen geprüft: zuerst die dokumentierte (ohne Groß-/Kleinschreibung, Gleichstand in Code-Einheiten-Reihenfolge), dann die bisherige. Gültig ist, wenn eine der beiden Basen mit der Passphrase zur Signatur passt; sind alle Feldnamen klein geschrieben, sind beide gleich und es wird nur einmal gerechnet. Kein Sicherheitsverlust: beide Hashes brauchen die Passphrase, es gibt höchstens zwei Kandidaten; alle Kandidaten werden unabhängig vom Treffer berechnet.
- **Stelle:** `worker.js` `digistore24SignaturBasis(…, ohneGrossKlein)`, `verifyDigistore24Signature`.
- **Test:** Feldsatz mit `license_data_KEY1`, `license_data_abc`, `Zusatz` (die Sortierungen unterscheiden sich nachweislich): Signatur nach Doku akzeptiert, nach bisherigem Code akzeptiert, falsche Passphrase mit beiden abgelehnt; alle klein: weiter gültig. Rot: Signatur nach Doku wurde abgelehnt.
- **Annahme:** Welche der beiden Sortierungen echte IPNs mit Großbuchstaben nutzen, ist nicht belegt; mit beiden akzeptiert funktioniert beides. Im Browser-Gate mit einer echten "Verbindung testen"-IPN und einem Kauf prüfen; danach kann die alte Sortierung entfallen.

### (i) Tagesbewegung auf den Zahlungstag
- **Änderung:** `buchTagesBewegung` bekommt den optionalen Parameter `datum`; `writeBelegAsAdmin` übergibt `bezahlt_am`. `tagesBewegungDatum` nimmt einen gültigen Kalendertag bis heute, sonst (Zukunft, unlesbar, unmöglich wie 30.02.) den heutigen Berliner Tag. Alle anderen Aufrufer (Belegarchiv, Beleg manuell) rufen ohne Datum auf, Verhalten unverändert. `gebuchter_tag` am Beleg trägt denselben Tag, damit das spätere Zurücknehmen ("offen" setzen) denselben Tag trifft.
- **Stelle:** `worker.js` `tagesBewegungDatum`, `buchTagesBewegung`, `writeBelegAsAdmin`.
- **Test:** reine Funktion (8 Fälle); Beleg mit Zahlungstag vor 3 Tagen: Tagesdokument am Zahlungstag, keines am Verarbeitungstag, `gebuchter_tag` stimmt. Rot: Buchung landete am Verarbeitungstag.
- **Risiko, begründet vertretbar:** Bestehende Tageswerte werden nicht angefasst (nur neue Buchungen). Monatsabschluss und Dashboard rechnen aus Belegen (`bezahlt_am`), der Tageswert folgt jetzt demselben Tag. Neu ist, dass ein verspätet eintreffender Beleg einen Tag in der Vergangenheit erhöht (auch in einem schon abgeschlossenen oder festgeschriebenen Monat); die Tagesdokumente selbst sind nicht festgeschrieben. Das Kassenbuch bucht seine Tagesdaten ebenfalls auf den Geschäftstag (`test/kasse.test.mjs`), also dasselbe Prinzip. Im Browser-Gate mit einem verspäteten Beleg prüfen, ob "Einnahmen heute" im Dashboard wie erwartet bleibt.

## Testläufe (Endstand, beide Zeitzonen)

- `npm test`: Hauptlauf 1274 von 1274 grün; Zeitraum-Lauf (`DATEV_LESEMODUS=zeitraum`, 5 Dateien) 128 von 128 grün; Testskripte 18 ok, 0 fehlgeschlagen. Genauso mit `TZ=UTC` (Cloudflare-Zeitzone).
- `node test-integrationen-lokal.mjs`: 82 bestanden, 0 fehlgeschlagen.
- Rote Tests am Ende: keine.

## Offene Punkte für das Browser-Gate (nichts davon blockiert den Bau)

1. CopeCart: Zeitzone von `transaction_date` mit einem echten Kauf prüfen (Annahme Berlin).
2. Digistore24: echte IPN mit Großbuchstaben im Feldnamen prüfen, welche Sortierung gilt.
3. Stripe: Karte um `refund.failed` und `refund.updated` ergänzen (App-Auftrag), Altfälle pending nicht gegengebucht.
4. Tagesbewegung: verspäteter Beleg, Dashboard "Einnahmen heute".
5. Mollie-Gegenbuchung der zurückgenommenen Rückbuchung und Erstattungs-Satz (e) kommen mit Teil B und Stufe 2b.
