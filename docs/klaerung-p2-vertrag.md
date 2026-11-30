# Klärungsweg P2: Vertrag der Worker-Aktion `beleg_klaeren`

Stand 30.11.2026. Code: `regel/beleg-klaeren.js`, Einhängestelle `worker.js` (Route `POST /migration`, vor `erstattung_zuordnen`). Tests: `test/klaerung-p2-aktion.test.mjs`. Das ist keine Steuer- oder Rechtsberatung; der Nutzer verantwortet die bestätigten Angaben.

## 1. Schalter

`config/features.features.klaerungsdialog` (`'an'`). Fehlt der Name, steht er auf `'aus'`, ist das Dokument nicht lesbar oder die UID nicht auf einer Kontenliste (`features_konten`, nur falls für den Namen vorhanden): HTTP 503 `{ ok: false, fehler: [{ code: 'VORUEBERGEHEND_ABGESCHALTET', grund: 'FEATURE_AUS' }] }`, nichts gelesen außer der Konfiguration, nichts geschrieben. Keine AGB-Bindung. Token, E-Mail-Bestätigung und Ratenlimit der Route `/migration` gelten unverändert.

## 2. Anfrage (Aufruf `POST /migration`)

```
{ aktion: 'beleg_klaeren',
  anfrage_id: '<8-64 Zeichen, wie bei klaerung_beleg>',
  beleg_id: '<Dokument-ID>',
  update_time?: '<updateTime des Belegs, wie die App ihn gelesen hat>',
  angaben: {
    rechnungsdatum: 'JJJJ-MM-TT',
    leistungsdatum?: 'JJJJ-MM-TT',      // ohne Angabe = Rechnungsdatum
    positionen: [ { satz_bp: 1900 | 700, brutto_cent: <ganze Cent > 0>, ust_cent?: <ganze Cent>, netto_cent?: <ganze Cent> } ]  // 1 bis 3 Einträge, je Satz einer
  },
  bestaetigt: true,                      // Pflicht (ausdrückliche Bestätigung des Nutzers), außer bei modus 'vorschau'
  modus?: 'vorschau',                    // rechnet und prüft alles, schreibt nichts
  versand?: { brutto_cent, ware: [ { satz_bp, brutto_cent } ] },   // nur für den Versand-Vorschlag (K1), wird nie gebucht
  nur_nutzerwerte?: true,                // Pflicht, wenn der Beleg Plattformdaten ohne gültige Signatur trägt (Abschnitt 9)
  ku_warnung_bestaetigt?: true }         // Pflicht bei angaben.ku_einnahme (Abschnitt 10)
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
| 200 | `{ ok: true, code: 'vorschau', vorschau: { steuerfall, positionen[{satz_bp,netto_cent,ust_cent,brutto_cent}], summe, rechnungsdatum, leistungsdatum, abweichungen_zur_plattform[], quelle_vorbelegung }, versand_vorschlag? }` | nur `modus: 'vorschau'` |
| 400 | `{ ok: false, fehler: [{ code }] }` | Form: `BODY_UNGUELTIG`, `NICHT_ANGEMELDET`, `AKTION_UNBEKANNT`, `SCHLUESSEL_UNBEKANNT`, `ANFRAGE_ID_UNGUELTIG`, `BELEG_ID_UNGUELTIG`, `UPDATE_TIME_UNGUELTIG`, `MODUS_UNGUELTIG`, `BESTAETIGUNG_FEHLT`, `ANGABEN_UNGUELTIG`, `VERSAND_UNGUELTIG` |
| 404 | `BELEG_FEHLT` | Beleg gibt es nicht unter dieser UID (fremde Belege sehen genauso aus) |
| 409 | `PROFIL_NICHT_BESTAETIGT` | Steuerprofil nicht bestätigt |
| 409 | `GESPERRT` + `grund` (`beleg_gesperrt`, `zeitraum_festgeschrieben`) | Beleg oder Wirkzeitraum festgeschrieben (neue Festschreibung oder alter Monatsabschluss) |
| 409 | `KLAERUNG_ABGELEHNT` + `grund` (+ `blocker[]` bei `kern_ungueltig`) | Prüfung nicht bestanden, nichts geschrieben |
| 409 | `PARALLELER_AUFRUF` | Beleg zwischen Lesen und Schreiben geändert (updateTime-Vorbedingung); App liest neu |
| 503 | `BUDGET_ERSCHOEPFT`, `VORUEBERGEHEND_ABGESCHALTET` | siehe oben |

Gründe (`grund`) bei `KLAERUNG_ABGELEHNT`: `beleg_geaendert` (mitgelieferte `update_time` passt nicht), `keine_einnahme`, `quelle_nicht_unterstuetzt` (nur Shopify, Mollie, Stripe, PayPal; keine Wiederverkäufer), `beleg_geloescht`, `erstattung`, `fremdwaehrung_oder_unklar`, `nur_nutzerwerte_bestaetigung_fehlt` (Plattformdaten ohne gültige Signatur, Abschnitt 9; `pd_grund` nennt den Grund), `ku_warnung_bestaetigung_fehlt`, `ku_nicht_noetig` (Beleg hat kein `ust_unklar`), `ausland`, `channel_liable`, `firmenkunde_ust_id`, `kern_fehler`, `nicht_offen` (Kern sieht den Beleg nicht als offen, auch nach einer früheren Klärung mit anderer `anfrage_id`), `grund_nicht_klaerbar`, `brutto_unklar`, `datum_ungueltig`, `satzliste_datum` (Tag mit anderer Satzliste als 19/7, zum Beispiel 16/5 im 2. Halbjahr 2020), `null_prozent_nicht_unterstuetzt`, `satz_doppelt`, `satz_unzulaessig`, `summe_passt_nicht`, `rundung`, `netto_passt_nicht`, `status_nicht_regel` (am Leistungstag nicht Regelbesteuerung), `kern_ungueltig`, `drift_gegenprobe`.

## 4. Prüfungen (Reihenfolge)

Schalter, Profil bestätigt, Beleg im Konto, Signatur der Plattformdaten (falls vorhanden), `update_time` (falls geliefert), Beleg nicht gesperrt, Idempotenz, Beleg klärbar (Einnahme, Quelle, nicht gelöscht, keine Erstattung, kein Fremdwährungs- oder `ust_unklar`-Beleg, Inland, Euro, keine USt-IdNr., nicht `channel_liable`), Kern sieht den Beleg als `UNBEKANNT` mit klärbarem Grund (`satz_fehlt`, `mwst_keine_mehrdeutig`, `steuerfall_nicht_gewaehlt`, `datum_fehlt`), Daten (Kalendertag, nicht nach heute in Europe/Berlin), Satzliste, 0 % abgelehnt, Sätze 19/7 je einmal, Summe gleich Brutto, Rundung, Status Regel am Leistungstag, Kern (`normalisiereEingabe` mit Positionen je Satz, `validiereBeleg` streng ohne jeden Blocker, erwarteter Steuerfall), Festschreibung (neu: `festschreibung`, alt: `monatsabschluesse`), Drift-Gegenprobe (`driftStatus 'ok'`, `belegFuerKern` liefert denselben Steuerfall).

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

## 7. Nicht in P2

0-%-Positionen (Kern rechnet 0 % nicht zusammen mit 19/7: `null_prozent_nicht_unterstuetzt`; K3 „eigener Beleg“ nicht gebaut, Skizze im Bericht), Fremdwährung, Ausland, Reseller, Erstattungen, Bericht-Sammelbeleg, Sammelbestätigung (P3, die Aktion klärt einen Beleg je Aufruf).

## 9. Plattformdaten ohne gültige Signatur (Altbelege, Entscheidung Jona)

Trägt der Beleg `plattform_daten`, deren Signatur fehlt oder ungültig ist, wird er nicht abgelehnt. Die Plattformdaten zählen dann wie nicht vorhanden: keine Vorbelegung, keine Abweichungsliste, keine Ausschlüsse (Ausland, USt-IdNr., `channel_liable`) aus ungeprüften Daten. Der Aufruf braucht `nur_nutzerwerte: true`, sonst 409 `KLAERUNG_ABGELEHNT` mit `grund: 'nur_nutzerwerte_bestaetigung_fehlt'` und `pd_grund` (`signatur_fehlt`, `signatur_ungueltig`, `schluessel_fehlt`). Alle übrigen Prüfungen unverändert (Summe, Satzliste, Datum, Status, Kern, Festschreibung). Vermerk am Beleg: `Beträge von dir eingegeben`; `klaerung.nur_nutzerwerte true`, `klaerung.pd_grund`; Audit `details.nur_nutzerwerte`. `modus: 'vorschau'` verlangt die Bestätigung nicht und meldet `vorschau.nur_nutzerwerte: true`. Folge: Ein Beleg mit gefälschten oder fehlenden Plattformdaten (zum Beispiel ein Auslandskunde ohne Signatur) lässt sich mit deutscher Steuer klären, wenn der Nutzer es ausdrücklich bestätigt; er verantwortet das.

## 10. K2: E7 Firmenkunde als Kleinunternehmer-Einnahme

Anfrage mit `angaben: { rechnungsdatum, leistungsdatum?, ku_einnahme: true }` (ohne `positionen`) und `ku_warnung_bestaetigt: true`. Nur für Belege mit `ust_unklar` (sonst `ku_nicht_noetig`), nur wenn das Konto am Leistungstag Kleinunternehmer ist (sonst `status_nicht_regel`); ohne die Pflichtbestätigung `ku_warnung_bestaetigung_fehlt`. Der Kern rechnet `A_KU` (Beleg-Steuerwahl `ku`, Betrag aus dem Beleg; keine Umsatzsteuer in der Voranmeldung). Altfelder: `mwst_satz 'keine'`, `betrag_netto` gleich Brutto, `datum`, `ust_unklar` gelöscht. Vermerk: `Von dir bestätigt am TT.MM.JJJJ: als Kleinunternehmer-Einnahme gebucht. ACHTUNG: Der Kunde hat im Shop Umsatzsteuer gezahlt. Als Kleinunternehmer schuldest du diese Steuer eventuell nach § 14c UStG (Stand 30.11.2026). Bitte die Steuer im Shop ausschalten.` Die Antwort trägt `warnung_14c` (derselbe Text). Der Kern berechnet die Steuer nach § 14c (Kz 69) nicht; sie bleibt Sache des Nutzers.

## 11. Gegenaktion `beleg_klaerung_zuruecknehmen`

`{ aktion: 'beleg_klaerung_zuruecknehmen', anfrage_id, beleg_id, update_time?, bestaetigt: true }`, gleicher Schalter (`klaerungsdialog`, sonst 503), gleiche Prüfungen für Besitz und Profil. Stellt aus `steuer.migration.klaerung` den Vorzustand her: `mwst_satz`, `betrag_netto`, `datum`, `buchungstext`, `ust_unklar` aus `legacy_vorher` (null = Feld wird gelöscht), `steuer` aus `vorher_steuer` (fehlt = gelöscht), `schema_version` (`vorher_schema_version` 1 = gelöscht, 2 = gesetzt). Rundreise Klären, Zurücknehmen ergibt das Dokument unverändert (Test mit v1-Beleg, S3-Fall, KU-Beleg, Umstellungsbeleg v2 und v2 mit altem v1-Hash). Antworten: 200 `zurueckgenommen`; 404 `BELEG_FEHLT`; 409 `GESPERRT` (Wirkzeitraum des geklärten oder des wiederhergestellten Steuerteils festgeschrieben, neu oder alt); 409 `KLAERUNG_ABGELEHNT` mit `grund`: `nicht_geklaert` (keine Klärungsmarke: nie geklärt oder schon zurückgenommen, nichts geändert; die App behandelt es als erledigt), `beleg_veraendert` (Altfelder wurden seit der Klärung geändert, `legacy_hash` passt nicht mehr: nichts wird überschrieben), `beleg_geaendert` (`update_time` passt nicht), `beleg_gesperrt`; 409 `PARALLELER_AUFRUF`. Audit `beleg_klaerung_zuruecknehmen` (nur IDs und Steuerfall). Nicht geprüft wird, ob ein Erstattungsbeleg auf den geklärten Beleg verweist.

## 8. Firestore-Regeln

Keine Änderung nötig [aus dem Code gelesen, Emulator nicht gelaufen]: Der Worker schreibt mit dem Dienstkonto (umgeht die Regeln). Neue Felder sind nur Unterfelder von `steuer.migration` und die schon vorhandenen Altfelder. Die Regel für Client-Schreibzugriffe auf `steuer` und `schema_version` prüft nur, wenn ein Client diese Felder selbst schreibt (`firestore.rules` Zeile 228); das Fenster „Beleg bearbeiten“ ändert sie nicht.
