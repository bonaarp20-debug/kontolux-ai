# Klärungsweg P6: Fremdwährung (Konzept)

Stand 01.12.2026. Zweig `klaerung-p6` (Worker und App, Basis `phase1-merge`). Nichts deployt, nichts gepusht. Das ist keine Steuer- oder Rechtsberatung; Kontolux bleibt Rechenhilfe, der Nutzer verantwortet die bestätigten Angaben.

Quellen: BO (Inventur Nr. 40 bis 42, Paket P6), J3 (Fremdwährung, § 16 Abs. 6 UStG, UStAE 16.4), Y (Bauplan 2b-II, V4), `docs/stufe2b2-worker-bericht.md`, `steuerkern/beleg.js` und `steuerkern/wirkung.js` (selbst gelesen), P5b-Konzept (`klaerung-p5b-konzept.md`, Zweig `klaerung-p5b`, nur gelesen). Rechtsaussagen sind aus J3 und Y übernommen und nicht selbst an Primärquellen geprüft.

## 1. Welche Fälle heute offen und ohne Ausweg sind

| Nr. | Fall | Zustand heute | Ausweg heute |
|---|---|---|---|
| F1 | Webhook-Beleg in Fremdwährung mit **mehreren Sätzen** (`fremd.status mischsatz`) | offen (`ust_unklar`), Fremdbetrag in den Altfeldern, zählt nirgends; `beleg_klaeren` lehnt `fremdwaehrung_oder_unklar` ab; App-Anleitung: „rechnet Kontolux noch nicht“ | **keiner** |
| F2 | Beleg `vorlaeufig_kurs_fehlt`, Monatskurs steht **nicht** in der Tabelle `config/ust_kurse_JJJJ` (BMF noch nicht veröffentlicht, Abruf oder EZB-Gegenprobe gescheitert) | offen, wartet auf den Tageslauf | **keiner**; ist der Monat in der Tabelle, trägt Kontolux den Kurs automatisch nach (Webhook-Ende und Cron), das ist kein Fall |
| F3 | `nicht_unterstuetzt` (Währung nicht auf der BMF-Liste, `RUB` ausgesetzt, Währung mit drei Nachkommastellen) | offen | keiner |
| F4 | `klaerung_managed_markets` (Global-e als Verkäufer) | offen | keiner |
| F5 | `oss_ezb` | hat laut Bericht 2b-II keinen Aufrufer, entsteht nicht | nicht nötig |
| F6 | Berichtszeile in Fremdwährung (`FREMDWAEHRUNG`, `UMRECHNUNG`; Mollie, Shopify, Stripe, PayPal) | Prüfen, Tag nicht gebucht; P5b erlaubt nur `schon_erfasst` und `nicht_buchen`; der Gebührenteil einer EUR-Zeile mit `fremd` wird gebucht | „von Hand mit Kurs buchen“ (P5b-Konzept 6). **Fund:** das Beleg-Formular v2 kennt **keine** Fremdwährung (kein `fremd` in `beleg-formular-v2-logik.js`), der Weg ist so nicht beschrieben |
| F7 | Belege aus der Zeit vor `fremdwaehrung` an: Text „Fremdwährung … nicht in Euro umgerechnet“, **kein** Feld `fremd` | offen | keiner (nur Sammelklärung-Sperre) |

## 2. Rechtsgrundlage (aus J3, nichts erfunden)

- § 16 Abs. 6 UStG: Werte in Fremdwährung werden nach den **BMF-Monatsdurchschnittskursen** umgerechnet, Satz 1 und 2: Soll = Monat der Leistung (Anzahlung: Monat der Vereinnahmung), Ist = Monat der Vereinnahmung. Satz 3: Tageskurs **nur mit Gestattung** des Finanzamts, nachzuweisen durch Bankmitteilung oder Kurszettel. Satz 4: EZB-Kurs nur in den Sonderverfahren (OSS).
- UStAE 16.4 Abs. 1 S. 2: Kursänderungen zwischen Leistung und Vereinnahmung bleiben unberücksichtigt; Abs. 2 S. 2: Vormonatskurs nur mit Gestattung.
- Bemessungsgrundlage (§ 10 Abs. 1): der Betrag, den der **Kunde** zahlt. Gebühren, Umrechnungsgebühr und Kursabschlag der Plattform mindern ihn nicht (J3).
- Y V4 und J3 „Was die App nie automatisch tut“: nie den Plattformkurs oder einen Tageskurs für die USt, nie den Bank-Euro-Betrag als Bemessungsgrundlage, nie einen fehlenden Monatskurs schätzen und endgültig übernehmen.

**Folge für die Pflichtbestätigung:** Der vom Nutzer bestätigte Rechenweg ist immer der BMF-Monatskurs. Der von der Plattform gemeldete Euro-Betrag ist **keine** Buchungsgrundlage, auch nicht mit Bestätigung (ohne Gestattung des Finanzamts); er bleibt Kontrollzahl (die Kursdifferenz rechnet der Kern schon aus `fremd.plattform`). Eine Gestattung (Tageskurs, Vormonatskurs) bräuchte neue Kursquellen im Kern (Abschnitt 6).

## 3. Auswege je Fall

**(a) F1: Mischsatz in Fremdwährung.** Neue Worker-Aktion `beleg_fremd_klaeren` (Abschnitt 4). Der Nutzer trägt je Satz (19 und 7 %) den **Fremdwährungsbetrag brutto** ein (Summe = Kundenbetrag auf den kleinsten Cent, sonst Ablehnung), bestätigt Währung, Kursmonat und Kurs ausdrücklich. Kontolux rechnet nach dem Monatskurs **je Position** in Euro (`Steuerkern.fremdUmrechnen`, kaufmännisch gerundet, Summe = Summe der Positionen), baut daraus den Kern-Beleg (Positionen je Satz, Kz 81/86, EÜR, DATEV je Satz) und setzt `fremd` auf `endgueltig` mit `fremd.positionen`. Der Kern kann das schon (`fremdGueltig` mit `positionen`, `fremdPruefung` mit `A_INLAND_19` und gemischten Positionen): **keine Kern-Änderung**.

**(b) F2: Kurs fehlt.** Steht der Monat in der Tabelle, ist nichts zu tun (automatisch). Fehlt er, trägt der Nutzer den **veröffentlichten BMF-Monatskurs** selbst ein (Dezimaltext, bis sechs Nachkommastellen) und bestätigt dreifach: Währung und Monat, „aus der Veröffentlichung des BMF entnommen, nicht der Tageskurs meiner Bank“, und bei fehlendem oder abweichendem Vergleichskurs nochmals. Gespeichert wird `kurs_beleg { quelle: 'nutzer', eingegeben_am }`, damit der Beleg als „vom Nutzer eingetragener Kurs“ erkennbar bleibt. Sperren: der Monat muss beendet sein (vorher gibt es keinen BMF-Kurs), die Tabelle hat Vorrang (steht der Monat dort, gilt ihr Wert, ein abweichender Nutzerkurs wird abgelehnt), RUB und Währungen außerhalb der BMF-Liste nie. Vergleichswerte zur Plausibilität (ohne Netz): Kurse der Nachbarmonate aus der Tabelle, Plattformkurs und der aus der Plattform-Euro-Gutschrift abgeleitete Kurs; über 5 % Abweichung (Schwelle wie Kern-Hinweis `W_KURSDIFFERENZ_GROSS`) oder gar kein Vergleichswert: Zusatzbestätigung `kurs_abweichung_bestaetigt`. Das ist eine technische Entscheidung dieses Pakets, keine Rechtsaussage (zur Bestätigung durch Jona, Abschnitt 7).

**(c) F6: Berichtszeile in Fremdwährung.** Die Bericht-Dateien (B15, P5b) werden nicht angefasst. Gebaut wird der wiederverwendbare Rechenkern (`fremdEuroBerechnen` im Worker, `rechenhilfe` in der App) und ein Ausweg, der ohne Eingriff in den Bericht-Import funktioniert: eine **Rechenhilfe** (Dialog „In Euro umrechnen“: Währung, Monat, Betrag, Satz oder Sätze; Kurs aus der Tabelle über `POST /ust-kurs`, sonst Eintrag von Hand; Ergebnis in Euro brutto, netto und Umsatzsteuer je Satz zum Abschreiben). Mit dem Euro-Betrag legt der Nutzer den Beleg im Beleg-Formular als Euro-Beleg an (Verweis auf die Berichtszeile im Buchungstext) und markiert die Zeile danach im P5b-Weg als `schon_erfasst`. Der **Einbau** der Rechenhilfe in die Bericht-Oberfläche liegt in B15/P5b-Dateien und ist nicht gebaut (Abschnitt 6). Abgrenzung zur Kern-Grenze: JPY (null Nachkommastellen) rechnet; drei Nachkommastellen (KWD, BHD, …) und Währungen ohne BMF-Kurs nie (`waehrung_nicht_unterstuetzt`).

## 4. Worker: Aktionen

- `POST /migration { aktion: 'beleg_fremd_klaeren', anfrage_id, beleg_id, update_time?, modus?: 'vorschau', bestaetigt, angaben { rechnungsdatum, leistungsdatum?, positionen? [{ satz_bp 1900|700, betrag_cent }], kurs? }, kurs_bestaetigt, kurs_eigener_bestaetigt?, kurs_abweichung_bestaetigt?, abweichung_bestaetigt?, datum_abweichung_bestaetigt?, nur_nutzerwerte? }`. Datei `regel/fremd-klaeren.js`, Einhängestelle `worker.js` (zwei Zeilen). Schalter `klaerung_fremd`, zusätzlich verlangt: `klaerungsdialog` an (kern_max aus = aus), Kern-Option `fremdwaehrung` des Kontos (Schalter `fremdwaehrung` und Zustimmung). Fehlt eines davon: 503, nichts gelesen außer der Konfiguration, nichts geschrieben. Standard aus.
- `beleg_fremd_klaerung_zuruecknehmen`: stellt Altfelder, `fremd`, Steuerteil und Schema aus der Klärungsmarke (`steuer.migration.klaerung`, `art: 'klaerung_fremd'`) wieder her; nicht nach späterer Bearbeitung (Hash), nicht in festgeschriebenen Zeiträumen, nicht bei verknüpfter Erstattung; prüft die Schalter nicht (Notaus sperrt nie den Rückweg), wie `beleg_klaerung_zuruecknehmen`.
- Zulässige Belege: Einnahme einer klärbaren Quelle (Shopify, Mollie, Stripe, PayPal), `fremd.status` `mischsatz` oder `vorlaeufig_kurs_fehlt`, Kurs-Quelle `bmf_monat`, Inland, kein `channel_liable`, keine Erstattung, nicht gelöscht, nicht gesperrt, Regelbesteuerung am Leistungstag (Kleinunternehmer nur beim Einzelsatz-Fall `vorlaeufig_kurs_fehlt`, Steuerfall `A_KU`).
- Reihenfolge der Rechnung: Datum prüfen, Kursmonat aus dem Kern (`fremdKursMonat`, Ist = Zahlungsmonat, Soll = Leistungsmonat), Kurs aus Tabelle oder Nutzer, `fremdUmrechnen` je Position, Kern-Beleg (`normalisiereEingabe` mit Positionen und **einer** Zahlung über den Euro-Betrag), `validiereBeleg` streng, Gegenprobe über `alleWirkungen` mit Option `fremdwaehrung` (der Kern darf den Beleg nicht ausschließen), Festschreibung (neu und alt), Drift-Gegenprobe.
- Geschrieben wird in einem Schreibvorgang mit `updateTime`-Vorbedingung samt Audit (`beleg_fremd_klaeren`, nur IDs und Zähler): `fremd` (`status endgueltig`, Kurs, Monat, Bezug, Beleg, `euro_cent`, `positionen`), `betrag` und `betrag_netto` in Euro, `mwst_satz` (`gemischt` oder Satz), `datum`, `buchungstext` (Fremdwährungs- und Offen-Hinweise raus, Umrechnungsvermerk und „Von dir bestätigt am …“ rein), `ust_unklar` gelöscht, `steuer`, `schema_version 2`.
- Rückfall: ohne `klaerung_fremd` antwortet die Aktion 503 und ändert nichts; alle anderen Pfade unverändert (Rückfalltest gegen die Baseline).

## 5. App (Zweig `klaerung-p6`, Basis `phase1-merge`)

Neue Dateien `regel/klaerungsdialog-fremdwaehrung-logik.js`, `-texte.js`, `-ui.js`: Einteilung der Fremdwährungsfälle, Prüfung der Eingaben (Summe auf den Cent, Kurs-Format), Anfrage an den Worker, Fehlertexte, Rechenhilfe. Einbau in `klaerungsdialog-ui.js` minimal und abgegrenzt: bei den Anleitungsfällen `fremdwaehrung` und `fremdwaehrung_mischsatz` ein zusätzlicher Knopf „Beträge in Euro umrechnen“, nur mit Schalter `klaerung_fremd`.

## 6. Was Kern -30 (Phase 2) braucht und was offen bleibt

Für (a) und (b) ist **kein** Kern-Eingriff nötig. Kern -30 brauchen:

1. Kursquellen mit Gestattung (`tageskurs_gestattet`, `bmf_vormonat_gestattet`): erst dann darf der Euro-Betrag der Plattform oder ein Vormonatskurs Buchungsgrundlage sein. Heute liest `fremdPruefung` nur `bmf_monat`.
2. Währungen ohne BMF-Kurs, ausgesetzte Währungen, drei Nachkommastellen (Kern-Konvention 1/100): eigener Status und Rechenweg.
3. Managed Markets (Global-e als Verkäufer): Steuerfall im Kern fehlt.
4. Erstattungen zu einem Mischsatz-Original in Fremdwährung: P4 (anteilige Korrektur je Satz), bleibt `original_satz_unklar`.
5. Null-Prozent-Positionen und 16/5-%-Satzliste: wie in P2 (`null_prozent_nicht_unterstuetzt`, `satzliste_datum`).

Nicht gebaut, mit Aufwand: Einbau der Rechenhilfe in die Bericht-Oberfläche (0,5 PT, nach B15/P5b-Merge); Belege ohne `fremd`-Feld (F7: Feld aus Text und signierten Plattformdaten nachbilden, 1 PT); Vorbelegung der Sätze aus den Euro-Anteilen der Plattform (0,5 PT); Kontenliste für `klaerung_fremd` (0,25 PT, Namensliste in `gemeinsam.js`, wegen der gleichzeitigen Arbeit anderer Agenten an dieser Datei nicht angefasst).

## 7. Entscheidungen für Jona

- Z1: Schwelle 5 % und Zusatzbestätigung beim selbst eingetragenen Kurs (technische Vorsicht, nicht rechtlich begründet). Vorschlag: so lassen.
- Z2: Der von der Plattform gemeldete Euro-Betrag wird **nicht** als Buchungsgrundlage angeboten (Abschnitt 2). Vorschlag: so lassen, Gestattung als Kern-Paket.
- Z3: Eigener Kurs nur für beendete Monate, Tabelle hat Vorrang. Vorschlag: so lassen.

## 8. Aufwand

Gebaut: Worker-Aktion und Rücknahme, App-Logik, Texte und Dialog, Rechenhilfe, Tests, Mutationsproben (etwa 2,5 PT). Rest (Abschnitt 6): etwa 2,25 PT ohne die Kern-Pakete.
