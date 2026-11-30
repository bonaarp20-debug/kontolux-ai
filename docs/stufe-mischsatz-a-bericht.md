# Stufe Mischsatz A: Bericht (Phase 1, Paket 2)

Stand 30.11.2026. Zweig `mischsatz-a` (Worker-Worktree `/Users/jona/Desktop/integr-wt2/KontoluxWorker`, abgezweigt von `integrationen` bei a030a19). Nicht deployt, nicht gepusht. Datenvertrag v5 (`docs/plattformbericht-vertrag.md`) nicht angefasst. App: keine Änderung (Worktree `/Users/jona/Desktop/integr-wt2/Kontolux` nur angelegt, um die App-abhängigen Testskripte zu laufen).

## Geändert

1. **Erkennung und Offenlassen (Variante A)**, `worker.js`:
   - `shopifyMischsatz(payload)` (Gegenstück zu `shopifyEinheitlicherSatz`: mehr als ein Satz in Steuerzeilen mit Betrag über 0 in Bestellung, Positionen oder Versand).
   - `mollieMischsatz(payment)`: mehr als ein `vatRate` in `lines[]`, nur Zeilen mit Betrag ungleich 0 und lesbarem Satz zählen (0 % zählt, wenn eine andere Zeile einen Satz hat; Zeile ohne Satz sagt nichts aus).
   - `mwstSettingAnwenden(belegData, setting, { mischsatz })`: bei erkannter Mischung und Einstellung ungleich `'keine'` wird der Satz der Einstellung NICHT angewendet: `mwst_satz 'gemischt'`, keine Kategorie, kein Sachkonto, `betrag_netto` gelöscht (kein Netto aus `total_tax`; das Schreiben setzt wie bei jedem offenen Beleg den Brutto-Betrag als Netto-Altfeld), Hinweis `MISCHSATZ_HINWEIS`.
   - Eingehängt in `handleShopifyWebhook` (mit und ohne Feature `plattform`, nur `orders/paid`), `handleMollieWebhook` und `steuerfallFuerPlattformBeleg` (neuer Parameter `mischsatz`, nur im Zweig Inland und Land fehlt; Auslandskunde bleibt im Auslandsweg).
   - Unverändert: Kleinunternehmer (Einstellung `keine`), Fremdwährung (eigener Weg, Satz offen), Auslandskunde, Erstattungen, einheitlicher Satz, Bestellung ohne `tax_lines`/`lines`.
2. **PayPal-Fix**, `regel/plattform.js`: Orders-v2-Item hat laut Doku (https://developer.paypal.com/api/orders/v2/definitions/purchase_unit, heute gelesen: Felder name, unit_amount, tax, quantity, description, sku, url, category, image_url, upc, billing_plan) kein `tax_rate`. Der Code liest es nicht mehr; es werden keine Positionen und keine Sätze gespeichert (`saetze: []`), der Steuerbetrag `steuer_cent` aus `amount.breakdown.tax_total` bleibt. Kein Satz aus `tax/unit_amount` errechnet (Entscheidung E3 steht aus). Fixture `test/plattform-fixtures/paypal-order-fr.json`: erfundenes `tax_rate` entfernt.
3. **Stripe** `plattformSteuerAusEvent` Zweig `checkout.session`: nur dokumentiert, nicht gebaut. Der Handler übergibt immer den PaymentIntent (`worker.js` Stripe-Handler, `stripeEventToBeleg`), der Zweig wird nie erreicht; PaymentIntent liefert `null` (Test festgehalten).

## Kundenwirkung (was der Nutzer sieht)

- Hinweistext im Buchungstext des Belegs: "Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Bitte im Beleg die Steuersätze ergänzen." (Wortregeln-Test: kein "Steuerberater", "korrekt", "geprüft" usw.; beginnt nicht mit "Steuersatz offen:").
- App (Code gelesen, nicht im Browser gesehen): Belegzeile zeigt bei `gemischt` ohne Steuerteil "MwSt: mehrere Sätze" (`kxPolaMwstText`, `index.html` ~16833-16870). Die Legacy-USt-Schätzung zählt den Beleg nicht (`index.html` ~20047-20090: nur '19' oder '7', 'gemischt' ohne `steuer` wird ausgelassen). DATEV: Einnahme steht NICHT im Stapel, Warnung "n Einnahme(n) mit mehreren Steuersätzen konnten nicht sicher ... aufgeteilt werden ..." (`worker.js` DATEV-Export; bestehender Test `test/datev-mischsatz.test.mjs` Zeile 233 deckt Altbeleg gemischt ohne Steuerteil ab). Kern: Altfeld 'gemischt' wird `steuerwahl weiss_nicht` (UNBEKANNT), getestet.
- Händler mit vielen Mischbestellungen sehen mehr offene Belege (statt falscher Zahl): kommunizieren.
- Erstattung zu einem gemischten Original: `korrekturBauen` liefert `original_satz_unklar` (getestet), es wird kein Satz geraten.

## Tests

- Neu `test/mischsatz-a.test.mjs`: 25 Tests. Rot-Commit zuerst (15 rot von 25, 10 grün als Rückfall-/Schutztests), danach alle grün.
- Vorher (Basis a030a19, mit App-Worktree fehlend): `npm test` Hauptlauf 1949 Tests, 1945 pass, 0 fail (4 übersprungen/todo); Zeitraumlauf 149/149; Testskripte 16 ok, 2 übersprungen (App-Repo fehlte). Rot vorher: keine.
- Nach Änderung, erster Lauf: 3 bestehende Tests rot, weil sie das alte Verhalten festschrieben (beabsichtigt, angepasst): `integr-s2a-restfehler` (f) (Mischung: Netto 144,96 aus Satz 19, jetzt 'gemischt'), `plattform-steuerfall` "Feature an" (#1003 Mischung hatte '19'/Einnahmen 19 %; PayPal `saetze [2000]` jetzt `[]`), `plattform-steuerfall` PayPal Capture (`saetze [2000]` jetzt `[]`). Rückfalltests für einheitlichen Satz (19, 7, ohne tax_lines, Mollie ohne lines, Kleinunternehmer) unverändert grün, ohne Anpassung.
- Endstand, mit App-Worktree: `npm test` zweimal: Hauptlauf 1974 Tests, 1974 pass, 0 fail; Zeitraumlauf 149/149; Testskripte 18 ok, 0 fehlgeschlagen, 0 übersprungen (inkl. `test-datev-rundreise-lokal`, `test-sachkonten-sync` gegen den App-Stand). `node scripts/deploy-check.mjs`: "deploy-check OK". Der Lauf ohne App-Repo (1970 pass bei 1974) enthielt die 4 App-abhängigen als übersprungen.
- Mutationsproben (alle vom neuen Test erkannt): Kleinunternehmer-Ausnahme entfernt (2 rot), `mischsatz` im Plattformpfad nicht durchgereicht (2 rot), Fremdwährungsausnahme entfernt (1 rot), Mollie-Nullbetrag-Zeilen nicht ausgenommen (1 rot), Hinweis nicht gesetzt (6 rot).
- App-Skripte im App-Worktree: nicht einzeln gelaufen (keine App-Änderung); nur die vom Worker-Lauf eingebundenen zwei.

## NICHT geprüft

- Keine echten Nutzlasten (Shopify mit 7-%-Überschreibung, Mollie `lines`, PayPal-Order mit Items), nur Fixtures/selbstgebaute Beispiele. Mollie-Feldform (`lines[].vatRate` als Text, `totalAmount`) aus dem BM-Bauplan übernommen (belegt dort am 29.11.), heute nicht neu gelesen.
- Anzeige in der App nur per Code gelesen, nicht im Browser (Browser-Gate steht aus). Ob die App 'gemischt'-Belege in EÜR-Ansichten (Einnahmen/Netto) wie erwartet summiert: das Netto-Altfeld steht auf dem Brutto-Betrag (wie bei allen offenen Plattform-Belegen); nicht Ende zu Ende geprüft.
- Produktion: ob Feature `plattform`, Kern-Modus `an` aktiv sind, nicht geprüft.
- DATEV-Warntext nennt "deinem Steuerberater" (passt nicht zur Positionierung "selbst machen"); nicht geändert, weil er auch für Ausgaben gilt und Goldtests daran hängen.

## Offene Zweifel

- Nicht erkannt: Mischung aus 19 % und einer Position ohne Steuerzeile (z. B. nicht steuerpflichtiger Artikel, `tax_lines` leer) bei Shopify: gilt weiter als einheitlich (wie `shopifyEinheitlicherSatz`, zu viel statt zu wenig USt). Versand mit anderem Satz als die Artikel gilt als Mischung (offen, sicher).
- Mollie-Zeilen ohne `vatRate` neben Zeilen mit Satz: nicht als Mischung gewertet (nicht raten), Einstellung gilt wie bisher.
- PayPal, Stripe, SumUp, Digistore24, CopeCart, Ablefy: Mischsätze nicht erkennbar (keine Satzdaten oder Wiederverkäufer, siehe BM Abschnitt 2); unverändert. PayPal-Satz aus Beträgen (E3) offen.
- Fremdwährung plus Mischsatz bleibt im bisherigen Fremdwährungsweg (Satz offen, ohne Mischsatz-Hinweis).
- Es gibt keinen Weg in der App, einen offenen 'gemischt'-Webhook-Beleg nach Sätzen aufzuteilen (BM: nicht geprüft); der Hinweis verweist auf das Ergänzen im Beleg.
