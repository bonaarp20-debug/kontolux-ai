# Klärungsweg P2: Vertrag der Worker-Aktion `beleg_klaeren`

Stand 30.11.2026. Code: `regel/beleg-klaeren.js`, Einhängestelle `worker.js` (Route `POST /migration`, vor `erstattung_zuordnen`). Tests: `test/klaerung-p2-aktion.test.mjs`. Das ist keine Steuer- oder Rechtsberatung; der Nutzer verantwortet die bestätigten Angaben.

## 1. Schalter

`config/features.features.klaerungsdialog` (`'an'`). Fehlt der Name, steht er auf `'aus'`, ist das Dokument nicht lesbar oder die UID nicht auf einer Kontenliste (`features_konten`, nur falls für den Namen vorhanden): HTTP 503 `{ ok: false, fehler: [{ code: 'VORUEBERGEHEND_ABGESCHALTET', grund: 'FEATURE_AUS' }] }`, nichts gelesen außer der Konfiguration, nichts geschrieben. Keine AGB-Bindung. Seit P3: hängt am Kern (`kern_max: 'aus'` = Klärung und Vorschau 503 `FEATURE_AUS`; `schatten` und `an` klären) und hat eine optionale Kontenliste (`features_konten.klaerungsdialog`, nur die genannten Konten; ohne Eintrag alle; leere Liste niemand). Die Rücknahme prüft keinen dieser Schalter (Abschnitt 15). Token, E-Mail-Bestätigung und Ratenlimit der Route `/migration` gelten unverändert.

## 2. Anfrage (Aufruf `POST /migration`)

```
{ aktion: 'beleg_klaeren',
  anfrage_id: '<8-64 Zeichen, wie bei klaerung_beleg>',
  beleg_id: '<Dokument-ID>',
  update_time?: '<updateTime des Belegs, wie die App ihn gelesen hat>',
  angaben: {
    rechnungsdatum: 'JJJJ-MM-TT',
    leistungsdatum?: 'JJJJ-MM-TT',      // ohne Angabe = Rechnungsdatum
    positionen: [ { satz_bp: 1900 | 700, brutto_cent: <ganze Cent > 0>, ust_cent?: <ganze Cent>, netto_cent?: <ganze Cent> } ],  // 1 bis 3 Einträge, je Satz einer
    kategorie?: 'Einnahmen 19%' | 'Einnahmen 7%' | 'Einnahmen steuerfrei'   // P3, Abschnitt 16
  },
  bestaetigt: true,                      // Pflicht (ausdrückliche Bestätigung des Nutzers), außer bei modus 'vorschau'
  modus?: 'vorschau',                    // rechnet und prüft alles, schreibt nichts
  versand?: { brutto_cent, ware: [ { satz_bp, brutto_cent } ] },   // nur für den Versand-Vorschlag (K1), wird nie gebucht
  nur_nutzerwerte?: true,                // Pflicht, wenn der Beleg Plattformdaten ohne gültige Signatur trägt (Abschnitt 9)
  ku_warnung_bestaetigt?: true,          // Pflicht bei angaben.ku_einnahme (Abschnitt 10)
  abweichung_bestaetigt?: true,          // Pflicht, wenn die Steuer des Nutzers mehr als 1 Cent je Satz unter der signierten Plattformsteuer liegt (Abschnitt 12)
  datum_abweichung_bestaetigt?: true }   // Pflicht, wenn das Datum in einem anderen Voranmeldungszeitraum liegt als Bestell-/Zahltag (Abschnitt 12)
```

Bei `angaben.ku_einnahme: true` (K2, Abschnitt 10) entfallen `positionen` (sie sind dann verboten).

- Brutto des Belegs ist fest (aus dem Beleg gelesen, nie vom Browser). Die Summe der `brutto_cent` muss es auf den Cent treffen.
- `ust_cent` fehlt: der Kern rechnet die Steuer aus dem Brutto. `ust_cent` da: höchstens 1 Cent Abweichung zur Kern-Rechnung je Satz. `netto_cent` ist nur eine Gegenprobe (muss brutto minus Steuer sein).
- Unbekannte Schlüssel an Anfrage, `angaben` oder Position: 400 `SCHLUESSEL_UNBEKANNT` bzw. `ANGABEN_UNGUELTIG`.
- Netto und Brutto sind Ganzzahlen (Cent), keine Kommazahlen.

## 3. Antwort

| HTTP | Inhalt | Bedeutung |
|---|---|---|
| 200 | `{ ok: true, code: 'geklaert', beleg_id, steuerfall: 'A_INLAND_19' \| 'A_INLAND_7', versand_vorschlag? }` | geschrieben |
| 200 | `{ ok: true, code: 'bereits_geklaert', beleg_id }` | dieselbe `anfrage_id` hat den Beleg schon geklärt (Netzabbruch), nichts geschrieben |
| 200 | `{ ok: true, code: 'vorschau', beleg_id, update_time, vorschau: { steuerfall, positionen[{satz_bp,netto_cent,ust_cent,brutto_cent}], summe, rechnungsdatum, leistungsdatum, abweichungen_zur_plattform[], quelle_vorbelegung }, versand_vorschlag? }` | nur `modus: 'vorschau'` |
| 400 | `{ ok: false, fehler: [{ code }] }` | Form: `BODY_UNGUELTIG`, `NICHT_ANGEMELDET`, `AKTION_UNBEKANNT`, `SCHLUESSEL_UNBEKANNT`, `ANFRAGE_ID_UNGUELTIG`, `BELEG_ID_UNGUELTIG`, `UPDATE_TIME_UNGUELTIG`, `MODUS_UNGUELTIG`, `BESTAETIGUNG_FEHLT`, `ANGABEN_UNGUELTIG`, `VERSAND_UNGUELTIG` |
| 404 | `BELEG_FEHLT` | Beleg gibt es nicht unter dieser UID (fremde Belege sehen genauso aus) |
| 409 | `PROFIL_NICHT_BESTAETIGT` | Steuerprofil nicht bestätigt |
| 409 | `GESPERRT` + `grund` (`beleg_gesperrt`, `zeitraum_festgeschrieben`) | Beleg oder Wirkzeitraum festgeschrieben (neue Festschreibung oder alter Monatsabschluss) |
| 409 | `KLAERUNG_ABGELEHNT` + `grund` (+ `blocker[]` bei `kern_ungueltig`) | Prüfung nicht bestanden, nichts geschrieben |
| 409 | `KLAERUNG_ABGELEHNT` mit `grund: 'abweichung_bestaetigung_fehlt'` + `abweichungen[]` (je Satz `plattform_*`/`nutzer_*` Brutto und Steuer in Cent) oder `grund: 'datum_abweichung_bestaetigung_fehlt'` + `referenz_datum` | Pflichtbestätigung fehlt (Abschnitt 12) |
| 409 | `PARALLELER_AUFRUF` | Beleg zwischen Lesen und Schreiben geändert (updateTime-Vorbedingung); App liest neu |
| 503 | `BUDGET_ERSCHOEPFT`, `VORUEBERGEHEND_ABGESCHALTET`, `PLATTFORM_SCHLUESSEL_FEHLT` | Schalter aus; Signatur am Beleg, aber der Prüfschlüssel fehlt im Worker (fail-closed, kein „nur Nutzerwerte“) |

Gründe (`grund`) bei `KLAERUNG_ABGELEHNT`: `beleg_geaendert` (mitgelieferte `update_time` passt nicht), `keine_einnahme`, `quelle_nicht_unterstuetzt` (nur Shopify, Mollie, Stripe, PayPal; keine Wiederverkäufer), `beleg_geloescht`, `erstattung`, `fremdwaehrung_oder_unklar`, `nur_nutzerwerte_bestaetigung_fehlt` (Plattformdaten ohne gültige Signatur, Abschnitt 9; `pd_grund` nennt den Grund), `ku_warnung_bestaetigung_fehlt`, `ausland`, `channel_liable`, `firmenkunde_ust_id`, `kern_fehler`, `nicht_offen` (Kern sieht den Beleg nicht als offen, auch nach einer früheren Klärung mit anderer `anfrage_id`), `grund_nicht_klaerbar`, `brutto_unklar`, `datum_ungueltig`, `satzliste_datum` (Tag mit anderer Satzliste als 19/7, zum Beispiel 16/5 im 2. Halbjahr 2020), `null_prozent_nicht_unterstuetzt`, `satz_doppelt`, `satz_unzulaessig`, `summe_passt_nicht`, `rundung`, `netto_passt_nicht`, `status_nicht_regel` (am Leistungstag weder Regelbesteuerung noch Kleinunternehmer), `status_kleinunternehmer` (Positionen geschickt, Konto ist am Leistungstag Kleinunternehmer: `ku_einnahme` nutzen), `status_nicht_kleinunternehmer` (`ku_einnahme`, aber kein Kleinunternehmer), `kern_ungueltig`, `drift_gegenprobe`.

## 4. Prüfungen (Reihenfolge)

Schalter, Profil bestätigt, Beleg im Konto, Signatur der Plattformdaten (falls vorhanden; fehlender Schlüssel = 503), Beleg nicht gesperrt, Idempotenz (vor `update_time`: eine Wiederholung nach Netzabbruch mit der alten `update_time` ergibt `bereits_geklaert`), `update_time` (falls geliefert), Beleg klärbar (Einnahme, Quelle, nicht gelöscht, keine Erstattung, kein Fremdwährungs- oder `ust_unklar`-Beleg, Inland, Euro, keine USt-IdNr., nicht `channel_liable`), Kern sieht den Beleg als `UNBEKANNT` mit klärbarem Grund (`satz_fehlt`, `mwst_keine_mehrdeutig`, `steuerfall_nicht_gewaehlt`, `datum_fehlt`), Daten (Kalendertag, nicht nach heute in Europe/Berlin), Satzliste, 0 % abgelehnt, Sätze 19/7 je einmal, Summe gleich Brutto, Rundung, Status Regel am Leistungstag, Kern (`normalisiereEingabe` mit Positionen je Satz, `validiereBeleg` streng ohne jeden Blocker, erwarteter Steuerfall), Pflichtbestätigungen (Abschnitt 12), Festschreibung (neu: `festschreibung`, alt: `monatsabschluesse`; auch `modus: 'vorschau'` meldet sie schon als 409 `GESPERRT`), Drift-Gegenprobe (`driftStatus 'ok'`, `belegFuerKern` liefert denselben Steuerfall).

## 5. Was geschrieben wird (ein Schreibvorgang plus Audit, `updateTime`-Vorbedingung)

- `steuer`: vom Kern (`A_INLAND_19` bei mehreren Sätzen oder 19 %, `A_INLAND_7` bei nur 7 %), Positionen je Satz, `steuerfall_herkunft 'nutzer'`, `herkunft.weg` (`klaerungsdialog`, bei Umstellungsbelegen `migration`), `migration.legacy_hash`, `migration.klaerung`.
- `schema_version: 2`.
- Altfelder (`kassenbelegAltfelder`, wie Kassenbuch): `mwst_satz` (`'gemischt'` bei zwei Sätzen, sonst `'19'`/`'7'`), `betrag_netto`, `datum` (= Rechnungsdatum, nötig für den Drift-Wächter), `ust_unklar` gelöscht, `buchungstext` (Offen-Hinweise der Varianten A und Satz-Offen entfernt, Vermerk angehängt: `Von dir bestätigt am 30.11.2026: 19 % (23,80 € brutto) und 7 % (10,70 € brutto)`, bei Abweichung zur Plattform zusätzlich `abweichend von den Angaben der Plattform`). `betrag`, `bezahlt_am`, `plattform_ref`, `quelle`, `typ`, Kategorie bleiben.
- Audit (`users/{uid}/audit_v2`, Aktion `beleg_klaeren`, neu in `AUDIT_AKTIONEN`): `details { weg, beleg_id, steuerfall, saetze, abweichungen }`, keine Beträge.

### Daten für die Rücknahme (Gegenaktion: Abschnitt 11)

`steuer.migration.klaerung`:
`{ art: 'klaerungsdialog', steuerwahl, am, vorher (Offen-Grund), anfrage_id, quelle, bestaetigt_von_nutzer: true, quelle_vorbelegung, abweichungen[], legacy_vorher { mwst_satz, betrag_netto, datum, ust_unklar, buchungstext } (fehlende Werte null), vorher_schema_version (1 oder 2), vorher_steuer (nur falls es einen gab) }`.


## 6. Versand-Vorschlag (K1)

`versandVorschlag({ versand_brutto_cent, ware[] })` (exportiert, rein): verteilt den Versand anteilig nach Warenwert (brutto) auf die Sätze der Ware, Cent-Rundung nach größtem Rest (Gleichstand: höherer Satz zuerst), Summe genau; `null` bei ungültiger Eingabe. Die Aktion gibt ihn nur zurück (`versand_vorschlag`), sie bucht ihn nie; der Nutzer trägt im Dialog (P3) die bestätigten Beträge selbst in `angaben.positionen` ein. Der Worker kennt Ware und Versand getrennt nur aus der Plattform-Nutzlast, die er nicht speichert (die gespeicherten Positionen fassen Ware und Versand je Satz zusammen); darum liefert der Aufrufer `ware` mit.

### P3: Datenquelle des Versands (Shopify)

Der Shopify-Handler legt bei Schalter `klaerungsdialog` an (Konto auf der Kontenliste, Kern nicht aus) in `plattform_daten.plattform_steuer.versand` den Versandanteil je Satz aus `shipping_lines` ab: `[{ satz_bp, brutto_cent, netto_cent, ust_cent }]` (nur Zahlen, keine Personendaten; nur wenn die Positionen zur Bestellsumme passen; Gratisversand entfällt; nur Bestellungen, keine Erstattungen). Das Feld liegt in der signierten Struktur (die Signatur deckt `plattform_daten` als Ganzes; Version 1 bleibt, Altbelege ohne Feld bleiben gültig). Ohne Schalter wird das Feld nicht geschrieben (Dokument byte-gleich wie vorher).
`beleg_klaeren` mit `modus: 'vorschau'` und ohne `versand` im Aufruf liefert daraus `versand_vorschlag: { vorschlag: true, positionen: [{satz_bp, brutto_cent}], quelle: 'plattform', versand: { satz_bp, brutto_cent }, ware: [{satz_bp, brutto_cent}] }`, nur wenn: Plattformdaten gültig signiert, genau ein Versandsatz (19 oder 7 %), Positionen ergeben genau den Betrag des Belegs, Versand passt in seinen Satz, die Ware liegt nicht allein im Versandsatz. Sonst fehlt das Feld (nie raten). Der Vorschlag wird nie gebucht; der Nutzer trägt die bestätigten Beträge selbst in `angaben.positionen` ein. Ein vom Aufrufer gelieferter `versand` gilt weiter und hat Vorrang (Antwort ohne `quelle`). Beispiel Buch 7 % 15,00 € + T-Shirt 19 % 20,00 € + Versand 19 % 5,00 €: Vorschlag 19 %: 2,86 €, 7 %: 2,14 €.

## 7. Nicht in P2

0-%-Positionen (Kern rechnet 0 % nicht zusammen mit 19/7: `null_prozent_nicht_unterstuetzt`; K3 „eigener Beleg“ nicht gebaut, Skizze im Bericht), Fremdwährung, Ausland, Reseller, Erstattungen, Bericht-Sammelbeleg, Sammelbestätigung (P3, die Aktion klärt einen Beleg je Aufruf).

## 8. Firestore-Regeln

Keine Änderung nötig [aus dem Code gelesen, Emulator nicht gelaufen]: Der Worker schreibt mit dem Dienstkonto (umgeht die Regeln). Neue Felder sind nur Unterfelder von `steuer.migration` und die schon vorhandenen Altfelder. Die Regel für Client-Schreibzugriffe auf `steuer` und `schema_version` prüft nur, wenn ein Client diese Felder selbst schreibt (`firestore.rules` Zeile 228); das Fenster „Beleg bearbeiten“ ändert sie nicht.

## 9. Plattformdaten ohne gültige Signatur (Altbelege, Entscheidung Jona)

Trägt der Beleg `plattform_daten`, deren Signatur fehlt oder ungültig ist, wird er nicht abgelehnt. Die Plattformdaten zählen dann wie nicht vorhanden: keine Vorbelegung, keine Abweichungsliste, keine Ausschlüsse (Ausland, USt-IdNr., `channel_liable`) aus ungeprüften Daten. Der Aufruf braucht `nur_nutzerwerte: true`, sonst 409 `KLAERUNG_ABGELEHNT` mit `grund: 'nur_nutzerwerte_bestaetigung_fehlt'` und `pd_grund` (`signatur_fehlt`, `signatur_ungueltig`, `schluessel_fehlt`). Alle übrigen Prüfungen unverändert (Summe, Satzliste, Datum, Status, Kern, Festschreibung). Vermerk am Beleg: `Beträge von dir eingegeben`; `klaerung.nur_nutzerwerte true`, `klaerung.pd_grund`; Audit `details.nur_nutzerwerte`. `modus: 'vorschau'` verlangt die Bestätigung nicht und meldet `vorschau.nur_nutzerwerte: true`. Folge: Ein Beleg mit gefälschten oder fehlenden Plattformdaten (zum Beispiel ein Auslandskunde ohne Signatur) lässt sich mit deutscher Steuer klären, wenn der Nutzer es ausdrücklich bestätigt; er verantwortet das. Zeigen die ungeprüften Daten auf Ausland, Fremdwährung, Firmenkunde oder `channel_liable`, trägt Vorschau und Antwort `hinweis_ausland_ungeprueft: true` (nur Warnung, auch am Beleg in `klaerung`). Ist eine Signatur da, aber der Prüfschlüssel fehlt im Worker, gilt das nicht als ungeprüft: 503 `PLATTFORM_SCHLUESSEL_FEHLT` (fail-closed).

## 10. K2: E7 Firmenkunde als Kleinunternehmer-Einnahme

Anfrage mit `angaben: { rechnungsdatum, leistungsdatum?, ku_einnahme: true }` (ohne `positionen`) und `ku_warnung_bestaetigt: true`. Nur für Belege mit `ust_unklar` (sonst `ku_nicht_noetig`), nur wenn das Konto am Leistungstag Kleinunternehmer ist (sonst `status_nicht_regel`); ohne die Pflichtbestätigung `ku_warnung_bestaetigung_fehlt`. Der Kern rechnet `A_KU` (Beleg-Steuerwahl `ku`, Betrag aus dem Beleg; keine Umsatzsteuer in der Voranmeldung). Altfelder: `mwst_satz 'keine'`, `betrag_netto` gleich Brutto, `datum`, `ust_unklar` gelöscht. Vermerk: `Von dir bestätigt am TT.MM.JJJJ: als Kleinunternehmer-Einnahme gebucht. ACHTUNG: Der Kunde hat im Shop Umsatzsteuer gezahlt. Als Kleinunternehmer schuldest du diese Steuer eventuell nach § 14c UStG (Stand 30.11.2026). Bitte die Steuer im Shop ausschalten.` Die Antwort trägt `warnung_14c` (derselbe Text). Der Kern berechnet die Steuer nach § 14c (Kz 69) nicht und Kontolux meldet sie nicht; das steht im Warntext. `ku_einnahme` gilt für jeden offenen Beleg (E7 `ust_unklar`, Mischbestellung `gemischt`, Satz offen), wenn das Konto am Leistungstag Kleinunternehmer ist. Eine deutsche USt-IdNr. am Kunden (signiert, `land_rechnung` DE) sperrt hier nicht, eine ausländische schon (`firmenkunde_ust_id`). Der Warntext im Vermerk lautet: `ACHTUNG: Hat der Shop deinem Kunden Umsatzsteuer berechnet und steht sie gesondert auf einer Rechnung in deinem Namen, schuldest du sie als Kleinunternehmer eventuell nach § 14c UStG (unberechtigter Steuerausweis, Stand 02.12.2026). Kontolux rechnet diese Steuer nicht aus und meldet sie nicht (Kz 69). Bitte die Steuer im Shop ausschalten.`

## 11. Gegenaktion `beleg_klaerung_zuruecknehmen`

`{ aktion: 'beleg_klaerung_zuruecknehmen', anfrage_id, beleg_id, update_time?, bestaetigt: true }`, gleicher Schalter (`klaerungsdialog`, sonst 503), gleiche Prüfungen für Besitz und Profil. Stellt aus `steuer.migration.klaerung` den Vorzustand her: `mwst_satz`, `betrag_netto`, `datum`, `buchungstext`, `ust_unklar` aus `legacy_vorher` (null = Feld wird gelöscht), `steuer` aus `vorher_steuer` (fehlt = gelöscht), `schema_version` (`vorher_schema_version` 1 = gelöscht, 2 = gesetzt). Rundreise Klären, Zurücknehmen ergibt das Dokument unverändert (Test mit v1-Beleg, S3-Fall, KU-Beleg, Umstellungsbeleg v2 und v2 mit altem v1-Hash). Antworten: 200 `zurueckgenommen`; 404 `BELEG_FEHLT`; 409 `GESPERRT` (Wirkzeitraum des geklärten oder des wiederhergestellten Steuerteils festgeschrieben, neu oder alt); 409 `KLAERUNG_ABGELEHNT` mit `grund`: `nicht_geklaert` (keine Klärungsmarke: nie geklärt oder schon zurückgenommen, nichts geändert; die App behandelt es als erledigt), `beleg_veraendert` (Altfelder wurden seit der Klärung geändert, `legacy_hash` passt nicht mehr: nichts wird überschrieben), `beleg_geaendert` (`update_time` passt nicht), `beleg_gesperrt`; 409 `PARALLELER_AUFRUF`. Audit `beleg_klaerung_zuruecknehmen` (nur IDs und Steuerfall). Verweist eine Erstattung auf den geklärten Beleg (`ursprung_id` oder `steuer.bezug.korrigiert_beleg_id`), lehnt die Rücknahme mit `erstattung_verknuepft` ab (zwei `runQuery`). Reihenfolge der Prüfungen: `nicht_geklaert` vor `update_time`, damit eine Wiederholung nach Netzabbruch nicht als `beleg_geaendert` erscheint.

## 12. Pflichtbestätigungen (Rückfragen)

- **Zu niedrige Umsatzsteuer gegenüber der Plattform** (`abweichung_bestaetigt`): Nur mit gültig signierten Plattformpositionen. Liegt die Steuer des Nutzers in einem Satz mehr als 1 Cent unter der Plattformsteuer (zum Beispiel Plattform 34,50 € komplett zu 19 %, Nutzer 34,50 € zu 7 %), antwortet der Worker 409 `abweichung_bestaetigung_fehlt` mit `abweichungen[]` („Plattform sagt x, gerechnet y“, Cent je Satz). Erst mit `abweichung_bestaetigt: true` wird gebucht; `klaerung.abweichung_bestaetigt` und der Vermerk „abweichend von den Angaben der Plattform“ halten es fest. Höhere Steuer als die Plattform oder Gleichstand braucht keine Rückfrage. Hintergrund: Bei zu niedrigem Ausweis schuldet der Händler den gesetzlichen Satz trotzdem (BN2).
- **Datum** (`datum_abweichung_bestaetigt`): Fällt das Rechnungs- oder Leistungsdatum in einen anderen Voranmeldungszeitraum als der Bestelltag (signiert) beziehungsweise der Zahltag, verlangt der Worker die Bestätigung (409 `datum_abweichung_bestaetigung_fehlt` mit `referenz_datum`). Derselbe Zeitraum braucht keine.
- Die Vorschau-Antwort trägt `update_time` (Versionskennung des Belegs); der Dialog schickt sie beim Speichern als `update_time` zurück. Hat sich der Beleg dazwischen geändert: 409 `KLAERUNG_ABGELEHNT` `grund: 'beleg_geaendert'`, nichts geschrieben; eine Wiederholung derselben `anfrage_id` nach erfolgreichem Speichern ergibt weiter `bereits_geklaert` (Idempotenz vor `update_time`). Ändert sich der Beleg erst zwischen Lesen und Schreiben: 409 `PARALLELER_AUFRUF`.
- `modus: 'vorschau'` liefert `vorschau.abweichungen_zur_plattform[]` (geprüfte Plattformwerte je Satz), `abweichung_bestaetigung_noetig`, `datum_abweichung_bestaetigung_noetig`, `referenz_datum`, `hinweis_ausland_ungeprueft`, `nur_nutzerwerte` und meldet eine Festschreibung schon als 409 `GESPERRT`; die geklärte Antwort liefert `abweichungen[]` ebenfalls mit.

## 13. Jeder offene Fall: ein benannter Ausweg (für P3)

| Fall | Heute in P2 | Benannter Ausweg für den Dialog |
|---|---|---|
| Mischbestellung 19/7, Satz offen, Satz weicht ab (Regelbesteuerung) | klärbar | Beträge je Satz eintragen (Abschnitt 2) |
| Kleinunternehmer-Konto (E7, Mischbestellung) | klärbar mit `ku_einnahme` | Pflichtbestätigung mit Warnung (Abschnitt 10); Hinweis „Steuer im Shop ausschalten“ |
| 0-%-Position (Gutschein, steuerfrei) | `null_prozent_nicht_unterstuetzt` | bleibt offen; Anleitung: Beleg im Belegarchiv lassen, die 0-%-Position als eigenen Beleg im Beleg-Formular erfassen und den Plattformbeleg auf den Rest kürzen; K3 (eigener Beleg, Skizze im Bericht) ist ein Folgepaket |
| Fremdwährung | `fremdwaehrung_oder_unklar` | Kursnachtrag (Feature `fremdwaehrung`) abwarten oder Beleg von Hand erfassen; Anleitung im Dialog |
| Ausland, Firmenkunde mit USt-IdNr., `channel_liable` (Managed Markets) | `ausland`, `firmenkunde_ust_id`, `channel_liable` | bleibt offen; Anleitung: Plattform-/OSS-Klärung (Auslandskunde) nutzen; Ware an Firmen im EU-Ausland, Ausfuhr und Managed Markets rechnet Kontolux noch nicht (K7: eigenes Kernprojekt), bis dahin Steuerfall mit der eigenen Buchhaltung klären und den Beleg bearbeiten |
| Wiederverkäufer (Digistore24, CopeCart, Ablefy) | `quelle_nicht_unterstuetzt` | bleibt offen; Anleitung: Satz in der Integration einstellen (Sammelklärung 19/7) |
| Erstattungen | `erstattung` | Erstattung zuordnen (Schalter `erstattung_korrektur`); anteilige Erstattung zu Mehrsatz-Originalen ist P4 |
| Kleinunternehmer mit Kz 69 | `ku_einnahme` bucht die Einnahme, Kz 69 rechnet der Kern nicht | Warntext nennt es; Steuerschuld selbst melden |

## 14. Hinweise für P3 (App-Dialog)

- Anzeige: aus der Vorschau je Satz Brutto, Steuer, Netto, „laut Plattform“-Wert (`abweichungen_zur_plattform`), Kern-Ergebnis (`positionen`, `summe`), Warnungen (`hinweis_ausland_ungeprueft`, `warnung_14c`), Pflichtbestätigungen als eigene Kästchen, Festschreibungshinweis, wenn die Vorschau 409 `GESPERRT` liefert.
- Versand-Vorschlag (K1): Der Worker speichert Ware und Versand nicht getrennt (die gespeicherten Positionen fassen beides je Satz zusammen), darum ist der Vorschlag erst mit einer Datenquelle für den Versandanteil je Satz (zum Beispiel ein neues signiertes Feld in `plattform_daten`, geschrieben im Shopify-Handler) vollständig baubar. P2 liefert nur die Rechenfunktion und nimmt `versand.ware` vom Aufrufer; die Änderung am Shopify-Handler ist bewusst nicht Teil von P2.
- Fehlercode zu Nutzertext (laienverständlich, Vorschlag):

| Code / Grund | Text |
|---|---|
| `FEATURE_AUS` | Diese Funktion ist gerade nicht freigeschaltet. |
| `PLATTFORM_SCHLUESSEL_FEHLT` | Die Plattformdaten dieser Bestellung können gerade nicht geprüft werden. Bitte später noch einmal versuchen. |
| `summe_passt_nicht` | Die Beträge ergeben zusammen nicht den bezahlten Betrag. |
| `rundung` / `netto_passt_nicht` | Die Steuer weicht um mehr als einen Cent von der Rechnung aus dem Betrag ab. Lass das Feld leer, Kontolux rechnet dann. |
| `abweichung_bestaetigung_fehlt` | Die Plattform meldet mehr Steuer (x) als du (y). Bitte bestätige ausdrücklich, dass deine Beträge gelten. |
| `datum_abweichung_bestaetigung_fehlt` | Das Datum liegt in einem anderen Voranmeldungszeitraum als die Bestellung. Bitte bestätige das Datum. |
| `datum_ungueltig` | Das Datum ist kein gültiger Tag oder liegt in der Zukunft. |
| `satzliste_datum` | An diesem Tag galten andere Steuersätze (zum Beispiel 16 und 5 Prozent 2020). Diesen Fall rechnet Kontolux noch nicht. |
| `null_prozent_nicht_unterstuetzt` | 0 Prozent zusammen mit 19 oder 7 Prozent rechnet Kontolux noch nicht (Anleitung siehe Abschnitt 13). |
| `status_kleinunternehmer` / `status_nicht_kleinunternehmer` / `status_nicht_regel` | An diesem Tag gilt für dich ein anderer Umsatzsteuer-Status. |
| `nur_nutzerwerte_bestaetigung_fehlt` | Für diese Bestellung liegen keine geprüften Plattformdaten vor. Bitte bestätige, dass die Beträge von dir stammen. |
| `ku_warnung_bestaetigung_fehlt` | Bitte lies die Warnung zur Umsatzsteuer und bestätige sie. |
| `GESPERRT` (`zeitraum_festgeschrieben`, `beleg_gesperrt`) | Der Zeitraum ist abgeschlossen. Hebe die Festschreibung auf, wenn du den Beleg ändern willst. |
| `beleg_geaendert` / `PARALLELER_AUFRUF` | Der Beleg wurde zwischenzeitlich geändert. Bitte neu laden. |
| `nicht_offen` / `nicht_geklaert` | Der Beleg ist schon geklärt (oder war es nie). Nichts zu tun. |
| `beleg_veraendert` | Der Beleg wurde nach der Klärung bearbeitet. Die Klärung lässt sich nicht automatisch zurücknehmen. |
| `erstattung_verknuepft` | Zu diesem Beleg gibt es eine Erstattung. Die Klärung lässt sich nicht zurücknehmen, solange die Erstattung daran hängt. |
| `ausland`, `firmenkunde_ust_id`, `channel_liable`, `fremdwaehrung_oder_unklar`, `quelle_nicht_unterstuetzt`, `erstattung`, `keine_einnahme` | Diesen Fall rechnet Kontolux hier noch nicht (Anleitung je Fall: Abschnitt 13). |

## 15. Notaus: Klärung und Rücknahme (P3, Opus-Lesung Merge)

- **Klärung und Vorschau** (`beleg_klaeren`): brauchen `klaerungsdialog` an (fehlt oder nicht lesbar = aus), das Konto auf der Kontenliste (falls vorhanden) und `kern_max` nicht `aus`. Sonst 503 `VORUEBERGEHEND_ABGESCHALTET` / `FEATURE_AUS`, nichts gelesen außer der Konfiguration, nichts geschrieben.
- **Rücknahme** (`beleg_klaerung_zuruecknehmen`): prüft den Schalter nicht, auch nicht bei `kern_max: 'aus'` oder bei einem Konto, das von der Kontenliste genommen wurde. Begründung: Sie stellt nur den gespeicherten Vorzustand her (Altfelder, Steuerteil, Schema), erzeugt keine neue Kern-Wirkung, und ein Notaus darf den Rückweg nie sperren. Sie braucht Rücknahmedaten am Beleg (`steuer.migration.klaerung`); ohne sie 409 `nicht_geklaert` (auch bei Schalter aus). Besitz (404 `BELEG_FEHLT` bei fremdem Beleg), bestätigtes Profil, Festschreibung (neu und alt), `update_time`, `beleg_veraendert`, `erstattung_verknuepft` und Audit gelten unverändert.
- Der Widerruf der Mischsatz-B-Freigabe schreibt nur, wenn eine Freigabe besteht (sonst Antwort `keine`, kein Schreibvorgang, auch kein `updated_at`).

## 16. Kategorie (P3)

`angaben.kategorie` (optional): nur Namen aus der Kategorieliste des Kerns mit Richtung Einnahme, und zwar Regelbesteuerung `Einnahmen 19%` oder `Einnahmen 7%` (der Satz der Kategorie muss unter den Positionen vorkommen: sonst 409 `kategorie_passt_nicht_zum_satz`), Kleinunternehmer (`ku_einnahme`) `Einnahmen steuerfrei`. Alles andere (auch `Einnahmen steuerfrei` bei Regelbesteuerung, OSS, Kasse, Umsatzsteuer-Durchlauf, Ausgabenkategorien, freier Text) 409 `kategorie_unzulaessig`; kein Text oder leer: 400 `ANGABEN_UNGUELTIG`. Geschrieben wird `kategorie` am Beleg und `steuer.kategorie` (Fingerabdruck `legacy_hash` enthält sie). Die Rücknahmedaten (`legacy_vorher.kategorie`, null = Feld war nicht da) stellen die alte Kategorie genau wieder her; Klärungen ohne `kategorie` und ältere Marken lassen das Feld unberührt. DATEV: Der Export nimmt das Erlöskonto der Kategorie (8400/4400 bzw. 8300/4300) und tauscht es je Satzgruppe auf das Konto des Satzes (Mischbeleg); die Vorschau meldet `vorschau.kategorie`. Ohne Kategorie bleibt das Erlöskonto je Satz wie bisher.

## 17. P5a: Bericht-Sammelbeleg „fehlt im Webhook“ (Klärungsweg für `beleg_pb_`-Einnahmebelege)

Stand 01.12.2026. Code: `regel/klaerung-bericht.js` (Prüfung), `regel/beleg-klaeren.js` (Ausnahme in `klaerungBauen` und `ruecknahmeBauen`). Tests: `test/klaerung-p5a-worker.test.mjs`, `test/klaerung-p5a-datev.test.mjs`, Mutationen `test/klaerung-p5a-mutanten.test.mjs`. Der Steuerkern ist unverändert.

**Was der Beleg ist.** Der Bericht-Import (`POST /plattformbericht`, `buchen` mit `bestaetigungen.einnahme_fehlt`) schreibt für die Berichtszeilen eines Tages ohne Deckung durch einen Webhook-Beleg einen Sammelbeleg: ID `beleg_pb_<32 hex>`, `bericht_art 'einnahme'`, `quelle 'plattformbericht_<plattform>'`, Steuerfall immer `UNBEKANNT` / `steuerfall_nicht_gewaehlt`, `gesperrt: true`, `gesperrt_durch ['plattformbericht']`, `bericht_sig`. Ein Beleg fasst die Zahlungen EINES Tages mit EINEM Land-Schlüssel zusammen (Länderkennung oder `-` = im Bericht nicht angegeben).

**Aktion.** Keine neue Aktion: `beleg_klaeren` und `beleg_klaerung_zuruecknehmen` gelten auch für diesen Beleg. Begründung: Alle Prüfungen (Besitz, Schalter, Summe, Rundung, Satzliste, Status am Tag, Kern streng, Festschreibung neu und alt, Idempotenz, `update_time`, Drift-Gegenprobe, Rücknahme-Daten, Audit) sind schon da und getestet; eine eigene Aktion hätte sie kopiert. Die Ausnahme ist eng: `klaerungBauen` nimmt einen gesperrten Beleg nur an, wenn der Aufrufer (Handler) die Prüfung `berichtSammelbelegPruefen` mit `ok: true` mitgibt; ohne sie bleibt jeder gesperrte Beleg `beleg_gesperrt`.

**Prüfung `berichtSammelbelegPruefen` (fail-closed, 1 `batchGet` plus 2 Abfragen, Reihenfolge):** ID, `bericht_art 'einnahme'`, Typ, Quelle `plattformbericht_*`, `gesperrt === true`; `gesperrt_durch` genau `['plattformbericht']` (jede weitere Sperre = Festschreibung: 409 `GESPERRT` / `zeitraum_festgeschrieben`); Protokoll des Imports lesbar, nennt den Beleg (`beleg_ids`), Plattform passt, Tag in `tage_gebucht`; Signatur `bericht_sig` gültig (`berichtBelegPruefen`; fehlt der Schlüssel im Worker: 503 `PLATTFORM_SCHLUESSEL_FEHLT`); Tag nicht in `tage_zurueckgezogen` und kein Storno-Gegenbeleg `beleg_pbs_` (`stornoBelegId`): sonst `bericht_zurueckgezogen`; alle Tagespakete des Belegs lesbar, Prüfsumme (`sha256` der Zeilen) und Signatur (`paketPruefen`) stimmen, die Zeilen mit `beleg_id` gleich dem Beleg haben Klasse `fehlt_im_webhook`, den Tag des Belegs, ihre Anzahl gleich `bericht.zeilen_anzahl` und ihre Summe genau den Betrag des Belegs; keine Korrektur der App zeigt auf den Beleg (`steuer.bezug.storniert_beleg_id`, `korrigiert_beleg_id`): sonst `bericht_korrektur_vorhanden`. Andere Fehler: `bericht_nicht_pruefbar`. Lesefehler und Budget laufen wie überall (503 bzw. 409 `PARALLELER_AUFRUF`).

**Zusätzliche Regeln in `beleg_klaeren` für diesen Beleg.**
- Datum: `angaben.rechnungsdatum` und (falls angegeben) `leistungsdatum` müssen der Zahltag des Berichts (`bezahlt_am`) sein; sonst `datum_nicht_zahltag` bzw. `leistungstag_nicht_zahltag`. Ohne `leistungsdatum` gilt der Zahltag. Grund: Der Kern hebt ein Paar aus Berichtbeleg und Storno-Gegenbeleg beim Rückzug nur auf, wenn der Gegenbeleg das Wirkdatum des Leistungstags des Originals trägt (`berichtStornoPaare`: `s.wirkdatum === leistung.bis`). Ein anderer Leistungstag würde den späteren Rückzug des Tages scheitern lassen (409 `kern_kann_nicht_spiegeln`). Der Test `gegenprobeRueckzug` mit verschobenem Leistungstag belegt das. Außerdem wandert kein Umsatz still in einen anderen Zeitraum.
- Land: Länderkennung ungleich DE: `ausland` (nichts geschrieben). Land `-` (im Bericht nicht angegeben): die Vorschau meldet `vorschau.bericht.land_bestaetigung_noetig: true`; das Buchen braucht `land_unbekannt_bestaetigt: true`, sonst `land_bestaetigung_fehlt`. Land DE braucht nichts.
- Offen-Grund des Kerns muss `steuerfall_nicht_gewaehlt` sein.
- Sätze 19/7 wie sonst (`ku_einnahme` bei Kleinunternehmer-Konto mit `ku_warnung_bestaetigt`). 0 % bleibt `null_prozent_nicht_unterstuetzt`.
- Neue Anfrage-Schlüssel: `land_unbekannt_bestaetigt` (Wahrheitswert). Die Vorschau trägt `vorschau.bericht { tag, land, zahlungen, land_bestaetigung_noetig }`.

**Was geschrieben wird.** Wie Abschnitt 5 (steuer, `schema_version 2`, Altfelder `mwst_satz`/`betrag_netto`/`datum`, Vermerk „Von dir bestätigt am …“, `ust_unklar` gelöscht, Marke `steuer.migration.klaerung` mit zusätzlich `bericht_sammelbeleg: true`, `bericht_tag`, bei unbekanntem Land `land_unbekannt_bestaetigt: true`; Audit `details.bericht_sammelbeleg`). `herkunft.weg` bleibt `plattformbericht` (der Kern erkennt Berichtbelege daran). Nicht angefasst werden `gesperrt`, `gesperrt_durch`, `bericht`, `bericht_sig`, `bericht_art`, `bezahlt_am`, Quelle: der Beleg bleibt gesperrt und echt (Test). Firestore-Regeln unverändert: Der Client darf `beleg_pb_` weder anlegen noch `steuer` ändern; nur der Worker schreibt.

**Rücknahme.** Wie Abschnitt 11, mit derselben Prüfung: nach dem Rückzug des Tages oder bei einer Korrektur der App ist sie abgelehnt (`bericht_zurueckgezogen`, `bericht_korrektur_vorhanden`), damit das Paar aus Original und Gegenbeleg nicht auseinanderfällt (der Gegenbeleg spiegelt den Steuerfall des Originals zum Zeitpunkt des Rückzugs). Rückzug nach der Rücknahme funktioniert wie vor der Klärung (Test).

**Zusammenspiel (getestet).** Klären, dann Tag zurückziehen: der Gegenbeleg spiegelt die Sätze (19/7), der Kern neutralisiert das Paar, die Gesamtauswertung gleicht der ohne Import, DATEV-Stapel gleich dem ohne Import. Erst zurückziehen, dann klären: abgelehnt. Hängende Korrektur der App: Klärung abgelehnt; nach der Klärung blockiert sie den Rückzug wie bisher (`korrektur_vorhanden`). Voranmeldung Kz 81/86 und EÜR (Kz 112/140) je Satz; DATEV zwei Zeilen mit gleicher Belegnummer, beide Lesemodi. Erneuter Import derselben Datei lässt den geklärten Beleg unverändert.

**Sammelklärung (`klaerung_beleg`, `klaerung`).** Unverändert: Berichtbelege bleiben dort `gesperrt` (Test). `KLAERBARE_GRUENDE` braucht keine Erweiterung (`steuerfall_nicht_gewaehlt` steht schon drin; die Sperre, nicht der Grund, hält den Beleg zurück). Begründung gegen eine Erweiterung: Die Prüfung braucht je Beleg 3 bis 4 Lesezugriffe (Protokoll, Pakete, Gegenbeleg, zwei Abfragen); die Sammelklärung klärt bis zu 100 Belege je Aufruf unter dem Free-Limit von 50 Unteranfragen, und Land `-` verlangt eine Bestätigung, die die Sammelwahl nicht kennt. Ausweg: App-Sammelklärung zeigt die Sammelbelege als „einzeln klärbar“ mit Knopf zum Dialog.

**Fälle ohne Klärung (benannter Ausweg, Texte in der App `regel/klaerungsdialog-texte.js`).** Ausland, Satzliste 16/5 %, Leistung in anderem Monat, Tag zurückgezogen, Korrektur vorhanden, nicht prüfbar: der Beleg bleibt offen (zählt noch nicht in der Voranmeldung); die Anleitung nennt Zurückziehen des Tages (Bericht-Import) und Einzelerfassung im Beleg-Formular. Gebührenbelege (`bericht_art 'gebuehr'`, Steuerart `UNKLAR`) und Korrekturbelege bleiben gesperrt und sind NICHT Teil dieses Pakets.

### 17a. Teil 2 (01.12.2026): Doppelzählung, freier Leistungstag, Gebührenbeleg, Warntext

**Doppelzählung (beide Reihenfolgen, ohne Kern-Änderung).**
- *Einzelbelege schon da:* Vor einer neuen Klärung (Vorschau und Buchen) sucht die Prüfung Webhook-Belege (Einnahmen, nicht gelöscht, nicht storniert, keine Berichtbelege), deren `plattform_ref` auf eine Zahlung des Sammelbelegs zeigt (`<plattform>:<bezug_ref>` und `<plattform>:<ref>` der Paketzeilen, Details seit Teil 3 in 17b). Treffer: 409 `bericht_einzelbelege_vorhanden` mit `anzahl`, nichts geschrieben. Ausweg: diese Belege zuerst behandeln (löschen, wenn es dieselbe Zahlung ist) oder den Tag zurückziehen. Ein schon geklärter Beleg prüft das nicht erneut (Wiederholung bleibt `bereits_geklaert`); die Rücknahme prüft es nie.
- *Webhook später:* Die Klärung speichert am Sammelbeleg `bericht_zahlungsrefs` (und seit Teil 3 `bericht_zahlungsnetz`; Felder nur beim Worker schreibbar, weil der Beleg gesperrt ist). `writeBelegAsAdmin` fragt bei Webhook-Einnahmen KLÄRBARER Quellen (shopify, mollie, stripe, paypal) mit gültiger `plattform_ref` und eingeschaltetem Schalter `klaerungsdialog` nach einem wirksamen Sammelbeleg (geklärt, nicht gelöscht, kein Gegenbeleg). Treffer: der Webhook-Beleg wird offen geschrieben (`ust_unklar`, Hinweis, Marke `moeglicherweise_doppelt`). Bei Abfrage- oder Budgetfehler wird er nicht normal gezählt, sondern ebenfalls offen geschrieben (Marke `pruefung_doppelt_unmoeglich`); Einzelheiten, Abfragen und Budget stehen in 17b. Nach Rücknahme, Rückzug oder Löschen des Sammelbelegs werden spätere Webhook-Belege normal gezählt. Digistore24, CopeCart, Ablefy und SumUp werden nie geprüft oder markiert (ein markierter Beleg dieser Quellen wäre mit `beleg_klaeren` nie klärbar gewesen).
- *Auflösung eines markierten Belegs:* löschen (dieselbe Zahlung) oder die Klärung des Sammelbelegs zurücknehmen; danach ist der markierte Beleg mit `beleg_klaeren` klärbar wie ein normaler offener Beleg (die Sperre `ust_unklar` gilt dann nicht). Solange der Sammelbeleg wirksam ist: 409 `einzelbeleg_doppelt`.

**Freier Leistungstag.** Die Festlegung auf den Zahltag (Abschnitt 17) entfällt: `rechnungsdatum` und `leistungsdatum` sind frei bis heute (Berlin); liegen sie in einem anderen Voranmeldungszeitraum als der Zahltag, gilt die Pflichtbestätigung `datum_abweichung_bestaetigt` (Abschnitt 12). Damit der Rückzug das Paar weiter aufhebt, bildet `stornoSteuer` das Wirkdatum des Gegenbelegs aus demselben Tag wie der Kern bei der Paarbildung (Leistungstag, sonst Rechnungsdatum, sonst Wirkdatum des Originals; sonst Tag des Imports). Für alle bisherigen Berichtbelege ist das der Tag des Imports (unverändert). Die Gegenprobe `gegenprobeRueckzug` bleibt Pflicht; Festschreibung prüft die Zeiträume von Original und Gegenbeleg (Test mit Leistungstag im Vorquartal).

**Gebührenbeleg mit Steuerart UNKLAR.** Dieselbe enge Ausnahme für `bericht_art 'gebuehr'` (Typ `rechnung_eingehend`, `gebuehr_steuerart 'UNKLAR'`, UNBEKANNT/`steuerfall_nicht_gewaehlt`). Anfrage: `angaben { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' | 'STEUERFREI_LAUT_ANBIETER' }` (sonst nichts; Datum ist der Zahltag, Kategorie bleibt `Bankgebühren`). Ergebnis `E_INLAND_VORSTEUER` (deutsche Umsatzsteuer auf der Gebührenrechnung, Vorsteuer Kz 66) bzw. `E_INLAND_OHNE_VORSTEUER`. Prüfungen zusätzlich zur Prüfkette: Zeilen mit `gebuehr_beleg_id` gleich dem Beleg, Summe der Gebührenbeträge gleich dem Betrag des Belegs, Anzahl gleich `bericht.zeilen_anzahl`; nur Regelbesteuerung am Zahltag (`status_nicht_regel`). Gründe: `gebuehr_steuerart_fehlt`, `steuerart_nicht_unterstuetzt` (Reverse Charge, UNKLAR, unbekannt), `steuerart_nur_bei_gebuehr`, `nicht_offen` (Steuerart schon bestätigt). Reverse Charge (RC_13B_EU) bleibt der Import-Weg: Tag zurückziehen, Steuerart in den Einstellungen wählen, neu importieren. Rücknahme und Rückzug wie bei der Einnahme (Test, DATEV beide Lesemodi).

**Warntext § 14c für Berichtszahlungen** (`KU_WARNUNG_BERICHT`, Antwort `warnung_14c`, Vorschau und Vermerk wortgleich; Webhook-Belege behalten den Text aus Abschnitt 10): `ACHTUNG: Steht bei einer dieser Zahlungen Umsatzsteuer gesondert auf einer Rechnung in deinem Namen, schuldest du sie als Kleinunternehmer eventuell nach § 14c UStG (unberechtigter Steuerausweis, Stand 02.12.2026). Kontolux rechnet diese Steuer nicht aus und meldet sie nicht (Kz 69). Bitte stelle die Steuer bei der Plattform ab.`

### 17b. Teil 3 (01.12.2026, Fixrunde nach der Opus-Lesung)

**M1 Korrektur auf dem Gebührenbeleg.** Die Prüfung fragt die Korrekturen der App (`steuer.bezug.storniert_beleg_id`, `korrigiert_beleg_id`) jetzt VOR der Rückkehr für Gebühren ab: ein Storno oder eine Korrektur auf dem UNKLAR-Gebührenbeleg ergibt `bericht_korrektur_vorhanden`, nichts wird geschrieben (sonst hätte das Original Vorsteuer Kz 66 bekommen und der Storno mit anderem Steuerfall nichts ausgeglichen).

**Kein Limit von 300 Verweisen mehr.** Die Suche nach Einzelbelegen liest die Webhook-Belege des Zahltags und der beiden Nachbartage mit EINER Abfrage (`bezahlt_am IN [Tag-1, Tag, Tag+1]`, höchstens 1500, sonst `bericht_zu_viele_belege`) und gleicht im Speicher ab; die Zahl der Zahlungen beeinflusst die Unteranfragen nicht (Test: 170 Verkäufe, Klärung ohne Mehrverbrauch). Harte Grenze nur noch die Dokumentgröße: höchstens `REFS_MAX` = 5000 Verweise je Sammelbeleg, darüber `bericht_zu_viele_zahlungen` (Anleitung in der App). Beleg und Gegenstellen außerhalb von drei Tagen um den Zahltag erkennt die Suche nicht; der spätere Webhook-Abgleich (unten) ist davon unabhängig.

**Abgleich: welche Referenz teilen Bericht und Webhook.** Gelesen aus dem Code, nicht gegen echte Dateien geprüft: Stripe: Webhook `plattform_ref` ist die PaymentIntent-ID (`stripe:pi_…`), die Berichtszeile trägt sie als `bezug_ref`; PayPal: Webhook Capture-ID, Bericht Transaktionscode; Mollie: Zahlungs-ID `tr_…` in beiden; Shopify: Webhook numerische Bestell-ID, der Bericht nennt die Bestellnummer: der Shopify-Webhook (`orders/paid`) speichert deshalb zusätzlich `plattform_ref_alt` (`shopify:<Bestellnummer ohne #>`, nur Kennung, keine Personendaten); Digistore24, CopeCart, Ablefy, SumUp: keine gemeinsame Spalte belegt, dort greift das Netz. Beide Verweise (`plattform_ref`, `plattform_ref_alt`) zählen beim Abgleich.

**Netz über Tag und Betrag (entscheidet nie automatisch).** Der Sammelbeleg speichert bei der Klärung zusätzlich `bericht_zahlungsnetz` (`<Zahltag>|<Cent>` je Zahlung). (a) Vor der Klärung: ein Webhook-Einzelbeleg ohne gemeinsame Referenz, aber mit gleichem Betrag in EUR um den Zahltag: Vorschau meldet `einzelbelege_bestaetigung_noetig`, das Buchen verlangt `einzelbelege_ok: true`, sonst 409 `bericht_einzelbelege_moeglich` mit `anzahl`; Treffer über die Referenz blockieren endgültig. (b) Nach der Klärung: ein Webhook-Beleg mit gleichem Zahltag und Betrag wie eine Zahlung eines wirksamen Sammelbelegs wird offen geschrieben und markiert (`moeglicherweise_doppelt { sammelbeleg_id, art: 'netz' }`). Er bleibt klärbar, wenn der Nutzer `doppelt_anderer_verkauf_bestaetigt: true` schickt (sonst 409 `doppelt_bestaetigung_fehlt`; Vorschau meldet `doppelt_bestaetigung_noetig`). Marken mit `art: 'ref'` (gleiche Kennung) bleiben bis zur Rücknahme oder zum Löschen gesperrt (`einzelbeleg_doppelt`).

**Abfragefehler beim Webhook.** `sammelbelegDoppelt` fragt höchstens drei Abfragen (Referenz, zweite Referenz, Netz; je `limit 3`, Budget 12 Unteranfragen) und liest die Konfiguration je Konto 30 Sekunden zwischengespeichert. Schlägt eine Abfrage fehl oder ist das Budget erschöpft, schreibt `writeBelegAsAdmin` den Beleg offen (`ust_unklar`) mit dem Hinweis `Prüfung auf Doppelzählung nicht möglich, bitte klären …` und der Marke `pruefung_doppelt_unmoeglich: true`; im Log steht `sammelbeleg_doppelt_fehler` (Schritt und Art, keine Daten). Der Webhook wird nie abgelehnt. Solche Belege sind mit `beleg_klaeren` klärbar (der Nutzer prüft selbst), oder löschbar. Schalter aus oder Konfiguration nicht lesbar: normal wie bisher (ein Konfigurationsfehler lässt sich von „Schalter aus“ nicht unterscheiden).

**Gebühren bei Anbieter im Ausland.** `DE_UST_AUSGEWIESEN` bei einer Plattform, deren Anbieter laut `ANBIETER_LAND` im Ausland sitzt (Stripe IE, PayPal LU), verlangt `anbieter_ausland_bestaetigt: true`, sonst 409 `anbieter_ausland_bestaetigung_fehlt` (mit `anbieter_land`); die Vorschau meldet `anbieter_land` und `anbieter_ausland_bestaetigung_noetig`. `STEUERFREI_LAUT_ANBIETER` braucht sie nicht.

**Hinweistext (wortgleich in Worker und App):** `Möglicherweise doppelt: Diese Zahlung steht schon in einem von dir geklärten Sammelbeleg aus deinem Plattform-Bericht. Der Beleg zählt nicht in der Umsatzsteuer-Voranmeldung, bis du ihn behandelst.`

Neue Anfrage-Schlüssel: `einzelbelege_ok`, `doppelt_anderer_verkauf_bestaetigt`, `anbieter_ausland_bestaetigt` (Wahrheitswerte).

### 17c. Teil 4 (01.12.2026, Fixrunde nach der Opus-Zweitlesung)

- **Nur klärbare Quellen:** Die Doppelt-Prüfung beim Webhook (Referenz, zweite Referenz, Netz) und die zweite Referenz laufen nur für `KLAER_QUELLEN` (gleich der Quellenliste von `beleg_klaeren`: shopify, mollie, stripe, paypal). Für Digistore24, CopeCart, Ablefy, SumUp bleibt der Schreibweg unverändert (auch keine Unteranfragen im SumUp-Abruf).
- **Hinweis je Marke (wortgleich in Worker und App):** Marke über die Kennung: `DOPPELT_HINWEIS` (Abschnitt 17b). Marke nur über Tag und Betrag: `Möglicherweise doppelt: Eine Zahlung mit gleichem Betrag am selben Tag steht schon in einem von dir geklärten Sammelbeleg aus einem Plattform-Bericht. Ob es dieselbe Zahlung ist, kann Kontolux nicht erkennen. Der Beleg zählt nicht in der Umsatzsteuer-Voranmeldung, bis du ihn behandelst.`
- **Netz nur in EUR:** Fremdwährungsbelege (Fremdwährungsinfo oder -text) werden beim Webhook nicht über Tag und Betrag markiert, wie vor der Klärung.
- **Marke `pruefung_doppelt_unmoeglich` beim Klären:** `beleg_klaeren` holt die Prüfung nach (gleiche Abfragen). Treffer über die Kennung: `einzelbeleg_doppelt`; Treffer nur über Tag und Betrag: `doppelt_bestaetigung_fehlt` bis zur Bestätigung; Abfragefehler: 409 `doppelt_pruefung_nicht_moeglich`; kein Treffer: klärbar. Der Hinweis „Prüfung auf Doppelzählung nicht möglich“ wird mit der Klärung aus dem Buchungstext entfernt.
- **Log:** Ein Fehler beim Lesen des Schalters wird als `klaerungsdialog_konfig_fehler` geloggt (ohne UID); die Prüfung entfällt dann, Doppelzählung höchstens zu hoch.
