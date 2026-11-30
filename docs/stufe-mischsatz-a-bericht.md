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


---

# Fixrunde nach der Opus-Gegenlesung (30.11.2026)

Zweige `mischsatz-a` in Worker und App (App-Worktree `/Users/jona/Desktop/integr-wt2/Kontolux`, Commit 3c4ca94; Worker-Commits nach ccaeb6b). Nichts deployt oder gepusht. Wo der obige Bericht der Fixrunde widerspricht, gilt die Fixrunde (Hinweistext, Schalter, Tests der ersten Runde).

## M2 Schalter `mischsatz`
- Neuer Schalter `mischsatz` in `config/features` (`FEATURE_MISCHSATZ` in `regel/gemeinsam.js`, Leser `mischsatzAn` in `regel/erstattung-korrektur.js`, Muster `featureAnFuerKonto`): fehlt, nicht lesbar oder ungleich 'an' = AUS (fail-closed), ohne AGB-Bindung, nur im Worker gelesen. Er wird nur gelesen, wenn eine Mischung/Abweichung erkannt wurde (keine zusätzliche Unteranfrage für normale Bestellungen). Nicht in die bestehenden Listen `FEATURES_*` aufgenommen (die Zähltests bleiben unberührt); die App liest den Namen nicht.
- AUS: Shopify und Mollie (mit Feature `plattform` an und aus) verhalten sich wie vorher (Satz der Einstellung, Kategorie, Netto aus Brutto und Satz, kein Hinweis). Getestet: fehlendes `config/features`, nur `plattform` an, kaputter Wert; Mollie 2 mal 2 Fälle. AN: Verhalten wie in der ersten Runde.
- Ehrlich dazu: PayPal-Fix und Fixture sind nicht hinter dem Schalter. Für echte Orders (ohne `tax_rate`) war das Ergebnis vorher schon identisch (`gruppiere` verwarf Zeilen ohne Satz); nur das erfundene Fixture lieferte früher `saetze [2000]`.
- Zwei bestehende Tests der ersten Runde, die ich damals auf das neue Verhalten umgestellt hatte (`integr-s2a-restfehler` (f), `plattform-steuerfall` #1003), sind jetzt wieder im Originalzustand grün (Rückfall ohne Schalter byte-gleich); nur die PayPal-Erwartungen (`saetze []`) bleiben geändert.

## M1 App: Beleg bearbeiten (`index.html`)
- `openWebhookBelegEditModal`: bei `mwst_satz 'gemischt'` eigene Auswahl "Mehrere Steuersätze, noch nicht aufgeteilt" (vorgewählt, 19 % springt nicht an), kein Netto-Vorschlag, Hinweiszeile. Speichern über die neue reine Funktion `kxWebhookEditFelder`: bleibt der Satz 'gemischt', wird `mwst_satz` nicht geschrieben; `betrag_netto` nur, wenn der Nutzer den Wert selbst geändert hat. Buchungstext, Kategorie, Datei bleiben änderbar. Belege ohne 'gemischt': Speichern wie vorher (getestet).
- Hinweistext Worker und App jetzt: "Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Der Beleg bleibt offen, bis die Aufteilung nach Sätzen möglich ist; die Beträge je Satz findest du in deiner Plattform." (Worker `MISCHSATZ_HINWEIS`); App-Text in der Sammelklärung entsprechend.

## S1, S2, S3, S4, S5
- **S1:** `freier_wert:gemischt` in `NIE_KLAERBARE_DETAILS` (`regel/klaerung.js`, Worker; Test: `klaerungEinheit` liefert `nicht_aufloesbar`, Gegenprobe offener Einzelsatz bleibt klärbar). App `regel/sammelklaerung.js`: `EINZELN_GRUND['freier_wert:gemischt']`, der Beleg steht unter "einzeln zu klären" mit Text, nie in einer Sammelgruppe (Test).
- **S2:** Erstattungen einer Quelle, die gemischte Einnahmen hat, bekommen keinen "zuletzt benutzten Satz": Worker `datevSatzJeQuelle` (`regel/datev-lesen.js`), App `berechneUstSchaetzwert` (`index.html`). Umsetzung bewusst nach Daten statt nach Schalter: 'gemischt'-Einnahmen mit Webhook-Quelle gibt es nur, wo der Schalter an war; ein Abschalten später ließe sonst alte gemischte Belege wieder Sätze raten, und die App hat keinen Zugriff auf den Schalter. Grobheit, die du kennen solltest: Es gibt keine Verknüpfung Erstattung -> Original ohne Feature `plattform`; deshalb gilt die Regel für ALLE Erstattungen der Quelle, auch zu Bestellungen mit einheitlichem Satz (sie landen dann als "ohne Satz" mit Warnung bzw. zählen in der App-Schätzung nicht). Das ist die vorsichtige Richtung (kein geratener Satz), kostet aber Komfort bei Shops mit vielen Mischbestellungen. Tests: Einheit (Worker), DATEV Ende zu Ende (`test/mischsatz-a-datev.test.mjs`, auch im Zeitraum-Lauf), App `test-mischsatz-a-app.mjs`.
- **S3:** Shopify, Schalter an: meldet die Bestellung genau einen Satz und die Einstellung ist 19 oder 7 und weicht ab (z. B. Einstellung 7, Bestellung nur 19 %), bleibt der Beleg offen (`mwst_satz 'keine'`, keine Kategorie, Hinweis `SATZ_ABWEICHT_HINWEIS`, beginnt mit "Steuersatz offen:", DATEV und Kern behandeln ihn wie "Satz offen", Sammelklärung mit einem Satz möglich, das richtige Plattform-Netto bleibt). Passende Einstellung, Kleinunternehmer, offene Einstellung: unverändert. Nur Shopify (Mollie nicht verlangt).
- **S4:** Doku gelesen (https://shopify.dev/docs/api/admin-rest/latest/resources/order, 30.11.2026): `line_items[].taxable` = "Whether the item was taxable."; ob `tax_lines` bei `taxable false` leer ist, sagt die Doku nicht (nur die ersten 100.000 von ~439.000 Zeichen der Seite gelesen). Umgesetzt (Schalter an): steuerpflichtige Steuerzeile (Satz und Betrag über 0) plus Position mit AUSDRÜCKLICHEM `taxable: false` und Preis über 0 = Mischung (19 % plus steuerfrei) -> 'gemischt'. Fehlendes `taxable`, Nullpreis, Bestellung ganz ohne Steuer (z. B. steuerbefreiter Kunde): keine Mischung. Lücke/Zweifel: Verhalten echter Shopify-Nutzlasten mit `taxable false` nicht gesehen; Shopify-Admin-GraphQL könnte andere Felder liefern.
- **Regeln festgehalten:** Mollie: jede Zeile trägt ihren Satz ausdrücklich, deshalb zählt 0 % als Satz (19 % plus 0 % ist Mischung; Zeilen mit Betrag 0 und Zeilen ohne lesbaren Satz zählen nicht). Shopify: Steuerzeilen mit Betrag 0 sind kein Satz, 0 % zählt dort nur über das ausdrückliche `taxable false` (S4). Code-Kommentare an `shopifySaetze`, `shopifySteuerfreiNeben`, `mollieMischsatz`.
- **S5:** Neu getestet: Mollie mit Feature `plattform` an und aus (Schalter an/aus, Rückfälle), Mollie Fremdwährung (USD, Fremdwährungsweg, kein Hinweis), die bisher tote `delete belegData.betrag_netto`-Zeile (jetzt lebendig über S4, Test würde ohne sie rot: Netto 150 statt `total_price - total_tax`; Mutation geprüft).
- **Nit:** DATEV-Warntext "deinem Steuerberater" (`worker.js` Warnung zu Einnahmen mit mehreren Steuersätzen) bleibt unverändert (Goldtests).

## Zahlen (Endstand)
- Worker `npm test`, zweimal gelaufen: Hauptlauf 1991 Tests, 1991 pass, 0 fail; Zeitraumlauf 150/150; `scripts/test-skripte.mjs` 18 ok, 0 fehlgeschlagen, 0 übersprungen. `deploy-check`: OK (Lauf vor den reinen App-Kommentar-Änderungen, Worker-Code seitdem unverändert).
- Neue Tests: `test/mischsatz-a.test.mjs` 41, `test/mischsatz-a-datev.test.mjs` 1 (vorher 1974 Tests im Hauptlauf; nach der ersten Runde: 25 neue).
- App: `scripts/test-mischsatz-a-app.mjs` 7/7; `test-regel-sammelklaerung` 12/12, `test-kasse-dashboard-kern` 19/19, `test-2b2-app-rueckfall` 8/8 (Wächter an die neuen Stellen angepasst: Marke "Mischsatz A", `EINZELN_GRUND` plus ein Schlüssel), `test-2b2-app-a1-loader` 5/5, `test-kasse-sperren` 40/40, `test-2b2-app-aq-korrektur` 25/25, `test-2b2-app-a5-zuordnen` 25/25. Nicht alle App-Skripte gelaufen.
- Rot vorher/neu: keine rot am Ende. Zwischenstände: `test-2b2-app-rueckfall` war nach der App-Änderung kurz rot (Wächter, siehe oben), jetzt grün.
- Mutationen (alle erkannt): Schalterabfrage Shopify (4 rot), Schalterabfrage Mollie (2), S3-Zweig (1), S4-Erkennung (1), `delete betrag_netto` (1), DATEV-Satz-je-Quelle (2), NIE_KLAERBARE (1); App: `delete felder.mwst_satz` (2), S2-Löschung (1), Sammelklärungstext (1), 19-%-Vorauswahl (1).

## Nicht geprüft / offen
- Alles im Browser (Fenster "Beleg bearbeiten" mit 'gemischt', Sammelklärung, Belegzeile): nur per Code und vm-Funktionstests, kein Browser-Gate.
- Echte Shopify-/Mollie-Nutzlasten; `taxable`-Verhalten (S4).
- Die App-Wächter-Skripte, die ich nicht gestartet habe, und die App-Firestore-Regeln: Speichern lässt bei 'gemischt' `mwst_satz` jetzt weg, also keine neue Regelwirkung erwartet (nicht gegen Regeln getestet).
- S2 wirkt pauschal je Quelle (siehe oben).
- Produktion: Schalterstand nicht geprüft; ohne ihn ist nichts von der Mischsatz-Wirkung aktiv.


---

# Mini-Runde nach der Opus-Zweitlesung (30.11.2026)

- **App-Fenster "Beleg bearbeiten", Sequenz gemischt -> 19 % -> wieder gemischt:** Der Satzwechsel-Listener setzt das Netto-Feld bei 'gemischt' jetzt zurück auf den Wert beim Öffnen (leer bzw. gespeicherter Wert, neue Funktion `kxWebhookEditNettoBeiSatz`), danach schreibt Speichern weder Satz noch Netto. Verhaltenstest für die Sequenz (mit und ohne gespeichertes Netto) in `scripts/test-mischsatz-a-app.mjs`; Mutation (Zurücksetzen entfernt) wird erkannt. Hat der Nutzer das Netto vorher selbst eingetippt, bleibt sein Wert stehen und wird geschrieben (bewusste Eingabe).
- **Kategorie neben 'gemischt':** Die Auswahl ist gesperrt, solange der Satz 'gemischt' ist (auch nach Wechsel dort hin), und beim Speichern wird nur die vorhandene Kategorie beibehalten, nie eine neue aus der Auswahl übernommen. Beim Wechsel auf einen Einzelsatz ist die Auswahl wieder frei.
- **Sammelklärungstext:** "Mehrere Steuersätze in diesem Beleg: ..." (neutral, da auch Rechnung-v2-Altbelege mit 'gemischt' betroffen sein können).
- **Korrektur zur ersten Runde (PayPal):** "identisch" gilt für die fachlichen Felder (`saetze []`, `steuer_cent`, keine Positionen). Technisch liefert `plattformSteuerAusEvent` für PayPal jetzt keine `positionen` mehr (fehlt), früher ein leeres Array `[]`; nach `plattformDatenBauen` ohne fachliche Wirkung (leere Listen entfallen dort), aber nicht byte-gleich auf Funktionsebene.
- **ENTSCHEIDUNGSPUNKT für Jona (S2):** Die Regel "Erstattungen ohne geratenen Satz" wirkt pauschal über ALLE Jahre und ALLE Erstattungen einer Quelle (Shopify, Mollie ...), sobald diese Quelle irgendeine Einnahme mit 'gemischt' hat, im DATEV-Export (`datevSatzJeQuelle`) und in der App-USt-Schätzung. Das ist bewusst vorsichtig (nie raten), betrifft aber auch Erstattungen zu einheitlichen Bestellungen: im DATEV-Stapel "ohne Satz" mit Textmarke und Warnung, in der App-Schätzung zählen sie nicht. Alternative wäre eine Verknüpfung Erstattung -> Original (nur mit Feature `plattform` oder über die Bestellnummer im Text möglich) und die Regel nur für Erstattungen zu gemischten Originalen; das ist ein eigener Auftrag. Bitte entscheiden, ob die pauschale Regel zum Start reicht.
- **Tests:** App `test-mischsatz-a-app` 9/9, `test-2b2-app-rueckfall` 8/8 (Marken im Wächter ergänzt), `test-regel-sammelklaerung` 12/12, `test-kasse-sperren` 40/40, `test-kasse-dashboard-kern` 19/19. Worker unverändert seit der Fixrunde (Zahlen dort gelten). Browser nicht geprüft.
