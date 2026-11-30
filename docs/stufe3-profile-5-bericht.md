# Phase 1, Paket 5: fünf weitere Berichtsprofile (Shopify, Mollie, SumUp, Digistore24, CopeCart), alle "ungeprüft"

Stand 30.11.2026. Zweig `berichtsprofile-5` (aus `integrationen`), Worktrees `/Users/jona/Desktop/integr-wt4/KontoluxWorker` (dieser Bericht, ein Sperrtest) und `/Users/jona/Desktop/integr-wt4/Kontolux` (die Profile, der Parser). Nichts deployt, nichts gepusht, kein Tag, keine Produktionsaufrufe; Netz nur lesend (WebFetch, WebSearch) für Anbieter-Dokumentationen. Der Datenvertrag Version 5 (`docs/plattformbericht-vertrag.md`) ist in beiden Repos unverändert. Das ist keine Steuer- oder Rechtsberatung.

## 1. Kurzfassung

- **Die Profile liegen in der App, nicht im Worker.** `plattformbericht-profile.js`, Parser und Positivliste sind App-Dateien; der Worker hält nur seine Kopie der Positivliste und kennt nur `stripe` und `paypal`. Der Auftrag nennt `regel/` und `test/` des Worker-Repos: Dort gibt es keine Profile, deshalb sind die Profile im App-Worktree gebaut (Zweig `berichtsprofile-5`, zwei Commits Code und Test), im Worker-Worktree nur ein Sperrtest und dieser Bericht.
- **Fünf Profile gebaut, aber nur zwei sind aus der Doku wirklich gedeckt.** Shopify und Mollie folgen einer Doku-Tabelle mit Spaltennamen. SumUp (Köpfe nur aus einer Suchmaschinen-Zusammenfassung zu Drittseiten), Digistore24 (Köpfe vermutet, keine Quelle) und CopeCart (Köpfe der Tabellenansicht, nicht der CSV; Währung vermutet) sind Rahmen: Ihre Arten sind gesperrt, jede Zeile steht unter "Prüfen". Passt eine echte Datei nicht, wird sie abgelehnt (`KEIN_BERICHT`), nicht falsch gelesen.
- **Nichts ist eingeschaltet.** Die Standardlisten `PROFILE` und `POSITIVLISTE` sind unverändert (Tests prüfen das); der Parser erkennt die neuen Profile nur, wenn der Aufrufer `PROFILE_MIT_5` und `POSITIVLISTE_MIT_5` ausdrücklich übergibt. Der Worker lehnt die Plattformen mit `FORM` ab (Sperrtest).
- **Kennzeichnung:** Jedes Profil trägt `ungeprueft: true` und `pruefstufe: 'ungeprueft'`, `kopf_quelle`, `ungeprueft_grund` und `quellen[]` (URL, Beleg, Abrufdatum); jedes Leseergebnis trägt `profil_ungeprueft: true`, `profil_pruefstufe`, `profil_kopf_quelle`, `ungeprueft_hinweis`.
- **Parser erweitert** um fünf optionale Profilfelder (`ref_aus`, `art_aus_praefix`, `gebuehr_null`, `ref_bereinigen`, `gleiche_waehrung`). Kein bestehendes Profil trägt sie; alle bisherigen Tests laufen unverändert grün (Zahlen unten).

## 2. Was gebaut ist

App-Worktree (`/Users/jona/Desktop/integr-wt4/Kontolux`), Commits `7c55880` (Tests, rot) und `a5b6785` (Code, grün):

| Datei | Inhalt |
|---|---|
| `plattformbericht-profile-5.js` (neu) | `PROFILE_5` (fünf Profile), `PROFILE_MIT_5` = `PROFILE` plus `PROFILE_5` |
| `plattformbericht-positivliste-5-daten.js` (neu) | `POSITIVLISTE_5_PROFILE` (Zusatzspalten der fünf Profile), `POSITIVLISTE_MIT_5`; **Vorschlag für Version 6**, nicht im Vertragsblock |
| `plattformbericht.js` | die fünf Optionen, zwei neue Ergebnisfelder; sonst unverändert |
| `scripts/test-plattformbericht-profile5.mjs` (neu) | 25 Tests |

Worker-Worktree (`/Users/jona/Desktop/integr-wt4/KontoluxWorker`), Commit `e66d22f`: `test/integr-p5-profile-gesperrt.test.mjs` (3 Tests, von Anfang an grün: sie halten den heutigen Zustand fest) und dieser Bericht. **Kein Worker-Code geändert.**

Neue Profilfelder (Daten, im Kopf von `plattformbericht-profile-5.js` beschrieben): `gebuehr_null` (Bericht führt keine Gebühr je Zeile: `gebuehr_cent` ist 0), `ref_aus` (fehlt die ID der Zeile, entsteht `ref` als `praefix_` plus 32 Hex-Zeichen SHA-256 aus den genannten Feldern; eine vorhandene, aber ungültige ID bleibt `REF_UNGUELTIG`), `art_aus_praefix` (Art aus dem Anfang einer Kennung; die Kennung selbst steht nie in `art_roh`), `ref_bereinigen` (nur für optionale Kennungen: führendes `#` entfernen, `.` durch `_` ersetzen, Regel `REF_RE` des Vertrags bleibt), `gleiche_waehrung` (zwei Rollen müssen gleich sein, sonst `WAEHRUNG_UNLESBAR`). Außerdem darf eine Spalte zwei Rollen tragen (brutto und netto aus einer Betragsspalte).

## 3. Je Plattform

Alle Dateien in den Tests sind erfunden (`TEST`, `ERFUNDEN`, `example.invalid`); es gibt keine echte Berichtsdatei und keine Kundendaten. Abruf aller Quellen am 30.11.2026.

### 3.1 Shopify (`shopify_zahlungen`, Export der Auszahlungstransaktionen), Köpfe: offiziell

- **Quelle:** https://help.shopify.com/en/manual/payments/shopify-payments/payouts/view-details
- **Spalten (wörtlich aus der Doku):** Transaction Date, Type, Order, Card Brand, Card Source, Payout Status, Payout Date, Payout ID, Available On, Amount, Fee, Net, Checkout, Payment Method Name, Presentment Amount, Presentment Currency, Currency; je nach Region VAT, GST, Effective Fee (%).
- **Rollen:** zeit (`transaction date`, Versatz im Feld, Beispiel der Doku `2017-06-20 11:26:40 -0400`), art (`type`), objekt (`order`, ohne `#`), auszahlung_ref (`payout id`), brutto (`amount`), gebuehr (`fee`, positiv berichtet, abgezogen: Doku "Net = Amount minus Fee"), netto (`net`), waehrung (`currency`), fremd (`presentment amount`, `presentment currency`).
- **Typen laut Doku:** charge, refund, refund_failure, chargeback, chargeback won, adjustment, fraud protect adjustment, reserved_funds, bill payment, bill refund, marketplace sales tax, shop_cash_credit. **Zugeordnet nur vier:** charge (Verkauf, +), refund (Erstattung, -), chargeback (Rückbuchung, -), chargeback won (Rückbuchung zurück, +). Alles andere bleibt `ART_UNBEKANNT`. Das Vorzeichen als Plausibilitätsprüfung ist Annahme: Die Doku sagt nichts über Vorzeichen.
- **Zusatzspalten:** card brand, payout status, payout date, available on, checkout (ID), vat, gst, effective fee. `card source` und `payment method name` stehen **nicht** drin (treffen Muster der Negativliste: Karte, Name).
- **Annahmen:** Trennzeichen offen (null = beliebig), Dezimalpunkt ohne Tausendertrenner, Datumsfamilie ISO für Zusatzdaten, Fremdwährung nur bei abweichender Währung.
- **Lücke, die zählt:** Die Doku nennt **keine Kennung je Transaktionszeile.** `ref` entsteht deshalb aus Zeit, Typ, Bestellung, Beträgen und Währung (ohne Auszahlungsfelder, damit sie sich bei der Auszahlung nicht ändert). Folge: zwei vollkommen gleiche Zeilen (gleiche Sekunde, gleiche Bestellung, gleiche Beträge) werden zu **einer** Dublette; das ist unwahrscheinlich, aber möglich. Eine echte Datei muss zeigen, ob es doch eine ID gibt.
- **Steuer:** VAT/GST ungleich 0 wird **nicht** von der App blockiert, sondern steht unverändert im `zusatz` (wie `sales tax` bei PayPal EN). Die Sperre (`ZUSATZBETRAG`) liegt im Plan des Workers (`ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL`, `regel/plattformbericht-plan.js`), der das Profil heute nicht kennt: **Vor dem Einschalten muss dort `vat`, `gst` eingetragen werden.** Ein unlesbarer VAT-Wert sperrt die Zeile schon in der App.
- **Ungeprüft:** alles. **Echte Datei für Test-Tag 2:** "Export payout transactions" einer Auszahlung mit mindestens einer Zahlung, Erstattung, einem Chargeback und einer Fremdwährungszeile; dazu die Auszahlungsliste (`payouts_export`) derselben Auszahlung (Spalten Charges, Refunds, Fees, Total, Bank Reference für den Abgleich) und, falls Steuer je Satz gebraucht wird, der Bestellexport desselben Zeitraums. Bitte Datei in deutscher und englischer Admin-Sprache, falls möglich (deutsche Köpfe sind nirgends belegt).

### 3.2 Mollie (`mollie_abrechnung`, Abrechnungsbericht CSV), Köpfe: offiziell (Beispieltabelle)

- **Quellen:** https://docs.mollie.com/docs/settlement-report (Spalten, Beispielzeilen), https://docs.mollie.com/reference/get-settlement (Bankreferenz wie `07049691.2406.01`), https://docs.mollie.com/reference/get-payment (`tr_`), https://docs.mollie.com/reference/get-chargeback (`chb_`).
- **Spalten (Doku-Beispieltabelle, die Doku sagt selbst, sie könne vom Export abweichen):** Date, Payment method, Currency, Amount, Status, ID, Description, Consumer name, Consumer bank account, Consumer BIC, Settlement currency, Settlement amount, Settlement reference, Amount refunded.
- **Rollen:** zeit (`date`, Zeitzone vom Nutzer: die Doku nennt keine), ref (`id`), status, waehrung (`currency`), brutto (`amount`), abrechnungswaehrung, netto (`settlement amount`), auszahlung_ref (`settlement reference`, `.` wird `_`). **Gebühr je Zeile gibt es nicht** (Doku: Gebühren je Abrechnung zusammengefasst, im Beispiel als eigene Zeile "Withheld fees"): `gebuehr_null`. `Amount refunded`, Description und alle Consumer-Spalten werden nicht gelesen.
- **Art aus dem Anfang der ID:** `tr_` Zahlung (Verkauf, +, Annahme), `re_` Erstattung (-, belegt: Doku-Beispielzeile `re_xxxxxxxxx`), `chb_` Rückbuchung (-, Annahme), leere ID = Gebührenzeile (Gebühr, -, Annahme: nur das eine Beispiel), alles andere `ART_UNBEKANNT`. Gebührenzeilen ohne ID bekommen `ref` aus Zeit, Betrag, Währung und Bankreferenz.
- **Status:** `paidout` und leer gelten als gebucht (so zeigt es die Doku: Erstattung und Gebührenzeile haben keinen Status); alles andere `STATUS_UNBEKANNT`. Schwäche: Eine Zahlung mit leerem Status würde ebenfalls durchgehen.
- **Zeilen mit anderer Währung als Abrechnungswährung** (Doku-Beispiel: 70,93 PLN gleich 16,28 EUR) werden nicht gelesen (`WAEHRUNG_UNLESBAR`, Tag blockiert): Für sie fehlt die Gebühr und der Umrechnungsweg.
- **Doku-Widerspruch:** Das Datum steht in der Doku als `yyyy-mm-dd hh-mm-ss` (Bindestriche in der Uhrzeit). Der Parser liest nur Doppelpunkte; die Bindestrich-Schreibweise ergibt `ZEIT_UNLESBAR` (nicht geraten). Das Beispiel hat sehr wahrscheinlich einen Tippfehler, ist aber nicht belegt.
- **Nicht belegt / offen:** Trennzeichen, Kodierung, Zeitzone, niederländische Köpfe (Datei wird als `KEIN_BERICHT` abgelehnt), **Verknüpfung einer Erstattung mit ihrer Zahlung** (jede Erstattung und Rückbuchung steht deshalb unter `OBJEKT_REF_FEHLT`), USt auf Gebühren (steht laut Analyse nur in der Settlements-API, nicht in der CSV), ob eine Zahlungszeile mit Teilerstattung `Amount refunded` zusätzlich zur Erstattungszeile trägt. **Die Bankreferenz verlässt die App mit `_` statt `.`:** Wer sie mit dem Kontoauszug abgleicht, muss dieselbe Umformung anwenden.
- **Echte Datei für Test-Tag 2:** Settlement-CSV einer Abrechnung mit Zahlung, Erstattung, Chargeback, Gebührenzeile und einer Fremdwährungszahlung; dazu MT940 derselben Abrechnung und, falls erreichbar, die Settlements-API-Antwort derselben Abrechnung (für USt auf Gebühren).

### 3.3 SumUp (`sumup_transaktionen`, Transaktionsbericht CSV), Köpfe: **Drittquelle, nicht selbst gelesen**

- **Quellen:** https://developer.sumup.com/api/transactions/list (API, JSON, nicht CSV: Felder transaction_code, amount, currency, timestamp, status PENDING/SUCCESSFUL/CANCELLED/FAILED/REFUNDED, type PAYMENT/REFUND/CHARGE_BACK, payout_date), https://help.sumup.com/en-GB/articles/1K6tiRe1quFjBtGgGSs21e-reports (Hilfeseite: beim Abruf kam kein Seiteninhalt; die Suchtreffer sagen CSV oder XLS), https://www.kontocsv.de/en/guides/sumup-zettle-sales-csv (gelesen, **nennt keine Kopfnamen**).
- **Die Kopfnamen** (Transaction code, Date, Time, Time zone, Status, Payment type, Entry mode, Amount, Tip amount, VAT amount, Currency, Card type, Card last 4 digits, Merchant code, Fee amount, Payout amount, Payout date, Payout ID) stammen aus der **Zusammenfassung einer Suchmaschine zu einer Drittseite**. Ich habe sie nicht auf einer Seite gelesen. Sie sind ein Rahmen, kein Beleg.
- **Rollen:** ref (`transaction code`), datum/uhrzeit/zone (Zeitzonenkürzel wie PayPal; `Europe/Berlin` o. ä. ergibt `ZEITZONE_UNBEKANNT`), status (API-Werte), art (`transaction type`, nur wenn vorhanden), waehrung, brutto (`amount`), gebuehr (`fee amount`, Annahme: positiv berichtet), netto (`payout amount`, Annahme: Betrag nach Gebühr; stimmt es nicht, schlägt die Summenprobe an und die Zeile wird lokal gesperrt), auszahlung_ref (`payout id`).
- **Arten gesperrt** (alle Zeilen `ART_UNBEKANNT`). Status: `successful` gebucht; `failed` und `cancelled` ausgelassen; `pending`, `refunded` und alles andere `STATUS_UNBEKANNT`.
- **Zusatz:** payment type, entry mode, payout date, tip amount, vat amount (die letzten beiden sind Prüfspalten, siehe Shopify: Plan des Workers muss sie kennen). `card type` und `card last 4 digits` stehen nicht drin (Negativliste: Karte).
- **Offener Zweifel:** Die CSV der Dashboard-Berichte hat laut Suchtreffer in manchen Ländern andere Felder (Direction, Reference, Payout ID); mehrere Berichtsarten (Transaktionen, Auszahlungen, Gebühren) haben vermutlich verschiedene Spalten.
- **Echte Datei für Test-Tag 2:** Transaktionsliste (Verkaufsverlauf, CSV) eines Monats mit Verkauf, Trinkgeld, Erstattung; Auszahlungsbericht (Payout Report) und Gebührenbericht desselben Monats (auch wenn nur PDF: dann ist eine CSV nicht lesbar und das ist ein Befund). Keine Datei kann eingeschätzt werden, ohne dass jemand die erste Zeile (Kopfzeile) kennt.

### 3.4 Digistore24 (`digistore24_bericht`), Köpfe: **vermutet**

- **Quellen (nur als Suchtreffer gesehen, die Seiten selbst lieferten HTTP 403):** https://help.digistore24.com/hc/en-us/articles/24064944999825-Automatically-Create-Analytics-Reports (Berichtsvorlagen, XLSX, CSV für Excel, CSV für Mac), https://help.digistore24.com/hc/en-us/articles/24074855844881-Export-KPI-Table-as-a-CSV-file-Analytics (KPI-Tabelle). **Keine Spaltennamen.** Eine Suche nach Transaktionsexport und Gutschriftsformat ergab nichts Lesbares.
- **Das Profil ist ein Rahmen** mit allgemeinen Namen (`transaction id`, `date`, `currency`, `amount`; `amount` doppelt als brutto und netto, weil keine Gebühr belegt ist). Sie sind erfunden. Der Nutzen: ein fester Platz für die Einordnung (Wiederverkäufer, Arten gesperrt, ungeprüft). Der Schutz: Eine echte Datei mit anderen Köpfen wird abgelehnt, nicht falsch gelesen.
- **Keine Zusatzspalten, kein Status, keine Steuer, Arten gesperrt, `wiederverkaeufer: true`:** Digistore24 ist laut Plan Wiederverkäufer; Beleg ist die Gutschrift, nicht der Endkundenumsatz (offen, Analyse `integrationen-vollstaendigkeit`).
- **Echte Datei für Test-Tag 2:** jeder Export, den das Konto anbietet (Analytics-Export als CSV und XLSX, Transaktions-/Auszahlungsübersicht), und die Gutschrift (PDF) eines Monats. Ohne Dateien bleibt das Profil nur ein Rahmen.

### 3.5 CopeCart (`copecart_bericht`, Vendor Transactions), Köpfe: teils offiziell

- **Quellen:** https://help-eu.copecart.com/en/articles/9973888-transactions-with-copecart-overview-and-instructions (Tabellenspalten, Status), https://help-eu.copecart.com/en/articles/9059078-download-invoice-create-csv-file (CSV: frei wählbare Spalten, **keine Namen**).
- **Spalten der Tabellenansicht (nicht der CSV):** Order ID, Date and time, Invoice number, TR-ID, TR type (sale oder refund), TR status (pending, successful, test phase, failed), Product ID and product name, Order count, Gross price; Zahlungsstatus Paid, Failed, Pending, Trial.
- **Rollen:** ref (`tr-id`), objekt (`order id`), zeit (`date and time`, Zone vom Nutzer), rechnung (`invoice number`), art (`tr type`), status, brutto und netto (beide `gross price`, keine Gebühr belegt), waehrung (`currency`: **vermutet**, die Doku nennt keine Währungsspalte).
- **Status:** `successful`, `paid` gebucht; `failed`, `pending`, `test phase`, `trial` ausgelassen (Testbestellungen sind laut Doku kein echter Umsatz); alles andere `STATUS_UNBEKANNT`.
- **Arten gesperrt, `wiederverkaeufer: true`** (CopeCart kauft und verkauft weiter; Gutschrift ist der Beleg). Zusatz: nur `order count`. Produktname wird nie gelesen (Freitext).
- **Echte Datei für Test-Tag 2:** Vendor-Transactions-CSV mit **allen** Spalten (nicht nur den Standardspalten), eine Gutschrift (PDF) desselben Monats und die Auszahlungsübersicht; dazu eine feste Empfehlung für den Export, weil die Spalten frei wählbar sind (jede Datei kann anders sein).

## 4. Prüfstufe und Einschaltlogik

**Was im Bestand existiert (gelesen):** Der Parser setzt `profil_ungeprueft` und `ungeprueft_hinweis` (B7); die Doku nennt, B14 zeige beides in Vorschau und Protokoll. **Was fehlt (Lücken, nicht gebaut):**

1. `index.html` und alle anderen App-Dateien lesen `profil_ungeprueft` heute **nirgends** (Suche über das Repo: nur Parser, Profile, Tests, Doku). Die Anzeige "ungeprüft" in Vorschau und Protokoll gibt es also noch nicht. Sie ist Teil der Oberfläche B12/B14.
2. Der Worker kennt die Marke nicht: Der Datenvertrag v5 hat kein Feld dafür, `profil_version` und `profil_id` tragen sie nicht, das Protokoll speichert sie nicht. Ein ungeprüftes Profil könnte also nach dem Einschalten des Workers ohne Warnung gebucht werden. Der Vertrag braucht in Version 6 ein Feld (zum Beispiel `profil_pruefstufe` in der Anfrage und im Protokoll) und der Worker eine Regel, ob `buchen` für `ungeprueft` erlaubt ist.
3. Was ich gebaut habe: (a) **Opt-in statt Schalter**: Die Standardlisten enthalten die neuen Profile nicht; wer sie nicht ausdrücklich übergibt, bekommt `KEIN_BERICHT`. (b) Das Ergebnis trägt die Prüfstufe und die Herkunft der Köpfe. (c) Der Worker lehnt jede der fünf Plattformen mit `FORM` ab (Sperrtest). (d) Ein Test fordert für jedes neue Profil Grund, Quellen mit URL und Abrufdatum und die Kopfherkunft; ein Profil ohne diese Angaben fällt durch.
4. Nicht gebaut: eine Sperre in der App, die `buchen` für ungeprüfte Profile verweigert. Das ist Oberflächenlogik (B12) und braucht die Entscheidung des Gründers zur Stufe (nur Vorschau, oder Buchen mit Warnung).

## 5. Datenvertrag v5

Unverändert (Hash und Text; die beiden Repos tragen weiter dieselbe Datei). Das heißt: `plattform` (Abschnitt 1: `stripe` oder `paypal`), `profil_id` (zwei Werte) und der Positivlisten-Block (4.2) kennen die fünf Plattformen **nicht**. Das war gewollt (Auftrag: v5 nicht brechen); es ist zugleich der Grund, warum der Worker sie ablehnt. Die Aufnahme braucht Version 6 mit: Plattformen und Profil-IDs, den fünf Positivlisten (`plattformbericht-positivliste-5-daten.js` als Vorschlag), Prüfspalten je Profil, einem Feld für die Prüfstufe, der Anbieter-Sitzlandtabelle (`ANBIETER_LAND` im Plan; die Sitzländer der fünf Anbieter habe ich nicht recherchiert), und den vom Worker-Plan benötigten Zuordnungen. Die Positivliste-Datengleichheit (App, Worker gegen Vertragsblock) bleibt grün, weil die Vorschlagsdaten in einer eigenen Datei stehen.

## 6. Tests

(Zahlen siehe Abschnitt 7.) Neue Tests: App `scripts/test-plattformbericht-profile5.mjs` (25), Worker `test/integr-p5-profile-gesperrt.test.mjs` (3). Inhalt der App-Tests: je Profil eine Fixture mit von Hand gerechneten Erwartungen (Beträge in Cent, UTC-Zeit, Berliner Tag, Art, Prüfcode); Mutationsdenken: Spalten vertauscht (brutto/netto, Präfix `tr_`/`re_`), Vorzeichen der Erstattung (entfernt, umgedreht, Erstattung mit positivem Betrag), Dezimalkomma, falsches Datumsformat (`14.10.2026 16:00`, Zeit mit Bindestrichen, Zeitzone `Europe/Berlin` als Kürzel, Datumsreihenfolge TT/MM gegen MM/TT), leere Zeilen und Zeile ohne Schlussumbruch, doppelte Betrags- und Gebührenköpfe (`KOPF_DOPPELT`), Pflichtspalte fehlt, fremde Köpfe (niederländisch), Personenspalten (Namen, E-Mail, IBAN, BIC, Adresse, Karte, Telefon, Notiz) als unbekannte Spalten **und** als Wert in einer Zusatzspalte (E-Mail im Kartenmarken-Feld wird verworfen und gezählt); der Wertvergleich prüft `JSON.stringify` des ganzen Ergebnisses und des abgelehnten Ergebnisses (Strukturbericht) auf jeden Personenwert. Mutationstest der Profile: 38 Mutanten (Köpfe, Vorzeichen, Arten, Status, Datum, Betrag, alle fünf neuen Optionen), keiner überlebt (einzeln geprüft: keiner scheitert mit Ausnahme, alle ändern das Ergebnis); Mutationstest der Positivliste (Spalte entfernt, Typ vertauscht, Prüfeintrag entfernt): überlebende Mutanten null.
Gegenprobe zu sich selbst: Die Tests liefen **vorher rot** (Commit `7c55880`: 3 von 25 grün, alle drei trivial, weil sie ohne Profil bestehen; 22 rot), und sind **nachher grün**.

## 7. Läufe

Auf dem Worker-Worktree `integr-wt4/KontoluxWorker` mit dem App-Worktree `integr-wt4/Kontolux` als Nachbar (Zweig `berichtsprofile-5`, App Commit `a5b6785`), Systemzeit Europe/Berlin, 30.11.2026:

| Lauf | Ergebnis |
|---|---|
| `npm test` (node --test), Lauf 1 | **1952 Tests, 1952 grün** (vorher 1949: +3 neue Sperrtests) |
| `npm test`, Zeitraum-Lauf (`DATEV_LESEMODUS=zeitraum`), Lauf 1 | 149 von 149 grün |
| `npm test`, `scripts/test-skripte.mjs`, Lauf 1 | 18 ok, 0 fehlgeschlagen, 0 übersprungen |
| `npm test`, zweiter kompletter Lauf | 1952 von 1952, 149 von 149, 18 ok |
| `scripts/test-skripte.mjs` einzeln | 18 ok |
| `node scripts/deploy-check.mjs` | "deploy-check OK: Paritätswächter und npm test grün." |
| `node test-integrationen-lokal.mjs` | 86 bestanden, 0 fehlgeschlagen |
| App `scripts/test-plattformbericht-profile5.mjs` | **25 von 25 grün** (neu) |
| App alle übrigen `scripts/test-plattformbericht-*.mjs` | b7 26, be 15, betrag 15, fixtures 43, hash 6, lesen 65, negativliste 29, positivliste 27, zeit 16, zip 53 (alle grün); indexes 6, rules 6, storage 1 (node:test, alle grün); dazu `test-2b2-app-av-korrektur` 16, `test-zuv-g5` 13 grün |

**Rote Tests getrennt:**
- *Vorher rot (bewusst, Tests zuerst):* App `test-plattformbericht-profile5.mjs` im Commit `7c55880`: 22 von 25 rot, 3 grün (drei Tests, die ohne Profile bestehen: Positivliste normiert (leer), niederländische Köpfe abgelehnt, fehlende Pflichtspalte abgelehnt). Danach `a5b6785`: 25 von 25 grün (zwei Korrekturen am Test selbst nach dem ersten Lauf: `card source` und `card type` treffen die Negativliste und wurden aus der Positivliste genommen; VAT und Trinkgeld ungleich 0 werden durchgereicht und nicht in der App gesperrt, siehe 3.1).
- *Bestehende rote Tests (vor meiner Änderung):* keine (Ausgangsstand 1949 grün laut B9-Abschlussbericht, eigener Gegenlauf nicht gemacht).
- *Neu rot durch diese Änderung:* keine.
- Der Worker-Sperrtest (3 Tests) war von Anfang an grün (er hält den Ist-Zustand fest; ein erster Entwurf einer Zeilenprüfung war zu schwach und wurde vor dem Commit verschärft).

## 8. Was NICHT geprüft ist

- Keine echte Berichtsdatei einer der fünf Plattformen; kein Kopfname, kein Wert, kein Trennzeichen, keine Kodierung, kein Datumsformat, kein Vorzeichen ist an echten Daten bestätigt.
- SumUp-Köpfe nicht auf einer Seite gelesen; Digistore24-Köpfe erfunden; CopeCart-Währung erfunden.
- Kein Browser, keine Oberfläche, kein Worker-Lauf mit diesen Profilen (der Worker lehnt sie ab), kein Firestore, kein DATEV-Export.
- Der Plan des Workers (`planBilden`) und die Steuerlogik für die Plattformen (Sitzland der Gebühr, § 13b, Wiederverkäufer, Gutschriftverfahren, Marketplace-Steuer bei Shopify) sind nicht angefasst und nicht geprüft; Steuerwerte werden weder gelesen noch gewertet, nur durchgereicht.
- Keine Prüfung in anderen Zeitzonen als Europe/Berlin (Systemzeit).
- Deutsche Köpfe sind für keine der fünf Plattformen belegt oder gebaut.
- Das Einfrieren der Profilversion (Hash je Profil wie bei Stripe/PayPal in `test-plattformbericht-b7.mjs`) ist für die neuen Profile **nicht** gebaut.

## 9. Offene Zweifel

1. **Shopify ohne Zeilen-ID:** Die erzeugte `ref` macht gleiche Zeilen zu einer Dublette und ändert sich, wenn Shopify einen Betrag oder die Sekunde anders ausgibt. Eine echte Datei muss zeigen, ob eine ID existiert.
2. **Mollie-Erstattungen ohne Zahlungsbezug:** Alle Erstattungen und Rückbuchungen stehen unter `OBJEKT_REF_FEHLT`. Das kann bei vielen Erstattungen lästig sein; die Alternative (Verknüpfung über Description) wäre Freitext und kommt nicht in Frage.
3. **Mollie-Status leer = gebucht** (nur so ist das Doku-Beispiel lesbar).
4. **SumUp "Payout amount" als Netto:** Wenn das Feld etwas anderes ist, werden alle Zeilen lokal gesperrt (sicher, aber der Tag ist dann nicht importierbar).
5. **Vorzeichen** der Shopify-Typen und der Mollie-Zeilen sind Annahmen; falsch geratene führen nur zu `ART_UNBEKANNT`, nicht zu falschen Buchungen.
6. **Positivliste und Prüfspalten:** Steuerspalten (Shopify VAT/GST, SumUp VAT/Tip) werden durchgereicht, nicht gesperrt. Ohne Eintrag im Worker-Plan würden sie nach dem Einschalten ungeprüft gebucht. Das ist die wichtigste Bedingung vor dem Einschalten.
7. **Wiederverkäufer (Digistore24, CopeCart):** Ob diese Berichte überhaupt der richtige Beleg sind, ist offen (die Gutschrift ist es laut Analyse). Das Profil stellt sie nur lesbar dar.
8. Die Doku-Seiten von SumUp und Digistore24 waren nicht lesbar (leer, HTTP 403); möglicherweise stehen die Spalten dort. Ein späterer Lauf mit einem Browser könnte das klären.
