# Klärungsweg P2: Worker-Aktion `beleg_klaeren` (Bericht, Runde 1 und 2)

Stand 30.11.2026, Zweig `klaerung-p2-aktion` (aufgebaut auf `klaerung-p1-datum`, Worker `/Users/jona/Desktop/integr-wt10/KontoluxWorker`). Nicht deployt, nicht gepusht, keine Produktionsaufrufe. Der Steuerkern wurde nicht geändert (Paritätswächter App/Worker grün). Vertrag: `docs/klaerung-p2-vertrag.md`.

## Geändert

- Neu `regel/beleg-klaeren.js`: Handler `regelBelegKlaeren`, reine Entscheidung `klaerungBauen`, `eingabeFehler`, `versandVorschlag` (K1).
- `regel/gemeinsam.js`: Konstante `FEATURE_KLAERUNGSDIALOG` (nicht in `FEATURE_STANDARD`: fehlt = aus). `regel/audit.js`: Aktion `beleg_klaeren`. `worker.js`: Import und eine Zeile in der Route `/migration` (nur für `aktion: 'beleg_klaeren'`).
- Neu `test/klaerung-p2-aktion.test.mjs` (18 Tests, rot-Commit `36db891` vorweg), `docs/klaerung-p2-vertrag.md`.

## Was die Aktion kann

Klärt einen offenen Webhook-Beleg (Shopify, Mollie, Stripe, PayPal; Einnahme, Inland, Euro, Regelbesteuerung am Leistungstag) mit den vom Nutzer bestätigten Beträgen je Satz (19/7 %) und Datum: Mischbestellung Variante A (`gemischt`, auch B-Rückfälle, die so gespeichert sind), Satz offen, Satz weicht ab (S3), Datum fehlt im Kern-Modus an. Kern-Positionen je Satz, Altfelder wie Kassenbuch (`mwst_satz 'gemischt'` bei zwei Sätzen, sonst `'19'`/`'7'`), `datum`, Vermerk "Von dir bestätigt am ...", Audit, Daten für die Rücknahme, Idempotenz über `anfrage_id`, `updateTime`-Vorbedingung, Vorschau-Modus ohne Schreiben, Versand-Vorschlag nur als Rückgabe.

## Tests (Zahlen)

- Neue Datei: 18 von 18 grün. Rot vorher: Modul fehlte (Commit `36db891`).
- `npm test` im Worker, zwei volle Läufe: je 2110 von 2110 Tests, 156 von 156 (DATEV-Gruppe), `scripts/test-skripte.mjs` 18 ok / 0 fehlgeschlagen; `scripts/deploy-check.mjs` OK. Für die Läufe liegt im Worktree ein lokaler Symlink `node_modules` auf das P1-Worktree (nicht committet, ignoriert).
- App-Worktree (nur Lesen, nicht geändert): `test-eb-loader` 30/30, `test-features-anzahl` 4/4, `test-2b2-app-a1-loader` 5/5, `test-regel-loader` 22/22, `pruefe-kern-paritaet` OK.
- Mit echtem Kern geprüft: Kz 81 (2000/380) und Kz 86 (1000/70) im Quartal 2026-Q4, EÜR Kz 112 (3000) und 140 (450), DATEV-Gruppen (`datevMischsatzGruppen`, zwei Gruppen), Drift-Wächter `gueltig`/`legacy_hash` gleich `legacyHash(d)`, Einzelsatz 7 % (S3-Fall) mit Altfeld `'7'`, Kern-Modus an.
- Mutationsproben (Zeile entfernt, Tests müssen rot werden): Summenprüfung, Festschreibung, Schalter, Idempotenz, `updateTime`-Prüfung, Signaturprüfung, Quellenliste, Statusprüfung: alle von mindestens einem Test erkannt. Die Satzlistenprüfung am Leistungstag ist doppelt abgesichert (Leistungs- und Rechnungstag); eine einzelne Entfernung bleibt folgenlos, beide zusammen wurden nicht einzeln geprobt.

## Kundenwirkung (nur hinter dem Schalter `klaerungsdialog`, Standard aus)

Aus: Anfrage 503, nichts ändert sich; alle anderen Aktionen und Routen laufen den unveränderten Weg (die bestehenden 2110 Tests und Rückfall-Goldens sind grün). Der neue Text am Beleg (nur nach Nutzerbestätigung): "Von dir bestätigt am TT.MM.JJJJ: 19 % (x,xx € brutto) und 7 % (y,yy € brutto)" und, bei Abweichung zur Plattform, "abweichend von den Angaben der Plattform". Der Text ist nicht in der Opus-Wortprüfung gewesen; Test prüft nur die Wörter Steuerberater, korrekt, geprüft. Die Oberfläche (P3) fehlt, die Aktion ist ohne App nicht erreichbar.

## Runde 2 (gleicher Zweig)

1. **Gegenaktion** `beleg_klaerung_zuruecknehmen` (Vertrag Abschnitt 11): Rundreise Klären, Zurücknehmen lässt das Dokument unverändert (Tests: v1-A-Beleg, S3-Fall mit Kategorie und Datum, KU-Beleg, Umstellungsbeleg v2, v2 mit altem v1-Hash); Schalter, Festschreibung (neu und alt), `update_time`, Parallelzugriff, Nutzeränderung danach (`beleg_veraendert`, nichts überschrieben), nie geklärt oder schon zurückgenommen (`nicht_geklaert`). Danach lässt sich der Beleg erneut klären.
2. **Plattformdaten ohne gültige Signatur**: nicht mehr abgelehnt; nur Nutzerwerte, Pflichtbestätigung `nur_nutzerwerte: true`, Vermerk "Beträge von dir eingegeben", keine Vorbelegung und keine Ausschlüsse aus ungeprüften Daten (Vertrag Abschnitt 9).
3. **K2 E7 Firmenkunde**: `ku_einnahme` mit Pflichtbestätigung, Kern `A_KU` (Beleg-Steuerwahl `ku`, ohne Kern-Änderung), Warnvermerk § 14c und "Steuer im Shop ausschalten" im Vermerk und in der Antwort (Abschnitt 10). Der Zweig `klaerung-p1-datum` (P1b) wurde nur gelesen; ich brauche daraus nichts, weil die Aktion den Status am Leistungstag direkt aus dem Profil liest.
4. **Testlücken geschlossen**: signierte Plattformdaten (Abweichungsliste je Satz, Audit-Zähler `abweichungen`, Vermerk, Vorschau; Sperren für Ausland, USt-IdNr., `channel_liable`, Fremdwährung); Umstellungsbeleg v2 und v2 mit altem v1-Hash (`neu_pruefen`); DATEV-Ende-zu-Ende mit dem echten Export (`test/klaerung-p2-datev.test.mjs`, in der DATEV-Gruppe von `npm test`): geklärter Einzelsatz 19 % und 7 % je eine Zeile, Mischbestellung zwei Zeilen mit gleicher Belegnummer, Summe 34,50, keine Steuersatz-Warnung.

### Zahlen Runde 2
- Neue/erweiterte Tests: `klaerung-p2-aktion` 29 Tests, `klaerung-p2-datev` 2 Tests, alle grün (rot-Commit vorweg).
- `npm test` erster Lauf: 2123 von 2123 und 158 von 158 (DATEV-Gruppe), Testskripte 18 ok. Weitere Läufe: 2123/2123 und 158/158 (zweiter und dritter Lauf), Testskripte je 18 ok; `scripts/deploy-check.mjs` OK. App und Kern unverändert (Paritätswächter im deploy-check grün).
- Mutationsproben Runde 2 (je ein roter Test): `beleg_veraendert`-Prüfung, Festschreibung der Rücknahme, Wiederherstellung von `vorher_steuer`, Pflichtbestätigung `nur_nutzerwerte`, Pflichtbestätigung K2. Überlebt: die zusätzliche Prüfung `art === 'klaerungsdialog'` (doppelt abgesichert durch `legacy_vorher`).

## K3 (0-%-Position als eigener Beleg): Konzeptskizze, nicht gebaut

1. Kern-Grenze: `normalisiereEingabe` rechnet 0 % nicht zusammen mit 19/7 (Probe: `UNBEKANNT satz_fehlt`); 0 % allein geht nur als `A_INLAND_0_PV` mit `bestaetigung_12_abs_3`, Mehrzweck-Gutschein als `gutschein_mehrzweck`. Das Kassenbuch lehnt die Mischung ebenfalls ab (`STEUERFALL_UNZULAESSIG: 0 % nur allein`).
2. Lösung ohne Kern-Änderung: der Original-Beleg behält die steuerpflichtigen Sätze (19/7) mit gekürztem Brutto, die 0-%-Position wird ein zweiter Beleg `<id>_n0` (gleiche Quelle, `plattform_ref` `<ref>#0`, Typ Einnahme, Brutto = 0-%-Betrag, Steuerwahl je gewählter Art: `gutschein_mehrzweck` oder `inland_0_pv` mit Bestätigung § 12 Abs. 3).
3. Verknüpfung: beide Belege tragen `klaerung_gruppe` (ID des Originals) und gegenseitig `steuer.migration.klaerung.geschwister`; die Summe beider Brutto muss den ursprünglichen Betrag treffen (Prüfung im Worker).
4. Offene Frage: Das Original-Brutto (`betrag`) ändert sich. Bank-/Auszahlungsabgleich und Duplikatprüfung (Brutto plus `plattform_ref`) müssen den Zahlbetrag der Plattform weiter über beide Belege zusammen finden.
5. Zwei Dokumente in einem Schreibvorgang (Original ändern, Geschwister anlegen mit `exists: false`), Audit, `updateTime`-Vorbedingung; Rücknahme löscht das Geschwister und stellt das Original-Brutto wieder her.
6. Festschreibung für beide Belege prüfen; die Rücknahme darf das Geschwister nur löschen, wenn es nicht festgeschrieben und nicht verändert ist.
7. Erstattungen zur Bestellung: bleiben `original_satz_unklar` (P4).
8. Aufwand: etwa 2 bis 3 Personentage mit Tests, plus Entscheidung zu Punkt 4.

## Fixrunde 3 (nach der Opus-Gegenlesung)

Vorab: `klaerung-p1-datum` (P1b, `59c21c1`) ist per Merge im Zweig (Merge-Commit `a1b4b83`, ohne Konflikt, `npm test` danach grün: 2132/2132).

- **M1** zu niedrige Umsatzsteuer: bei signierten Plattformdaten und Steuer des Nutzers mehr als 1 Cent je Satz unter der Plattform: 409 `abweichung_bestaetigung_fehlt` mit beiden Werten, Pflichtbestätigung `abweichung_bestaetigt`; Antwort und Vorschau liefern die Abweichungen (mit Steuerwerten). Getestet: 7 % statt 19 % (Plattform 5,51 €, Nutzer 2,26 €), bestätigt, Gegenrichtung ohne Rückfrage.
- **M2** Kleinunternehmer E7 mit deutscher USt-IdNr. und Rechnungsland DE: klärbar; ausländische USt-IdNr. und Regelbesteuerte bleiben gesperrt.
- **S1** `update_time` nach der Idempotenz (Klärung) und nach `nicht_geklaert` (Rücknahme): Wiederholung nach Netzabbruch bleibt `bereits_geklaert` beziehungsweise `nicht_geklaert`.
- **S2** Datum in anderem Voranmeldungszeitraum als Bestell-/Zahltag: Pflichtbestätigung `datum_abweichung_bestaetigt` (Test: Zahlung 26.10.2026, Rechnungsdatum 05.01.2026; gleiches Quartal ohne Rückfrage).
- **S3** Signatur da, Schlüssel fehlt im Worker: 503 `PLATTFORM_SCHLUESSEL_FEHLT`, nicht "nur Nutzerwerte".
- **S4** ungeprüfte Plattformdaten mit Auslandshinweis: nur Warnung `hinweis_ausland_ungeprueft` (Vorschau, Antwort, Beleg), Klärung bleibt zulässig.
- **S5** `ku_einnahme` für jeden offenen Beleg im Kleinunternehmer-Konto (Mischbestellung getestet). Satz offen ("keine") ist im Kleinunternehmer-Konto seit P1b schon `A_KU`, dort gibt es nichts zu klären. Statusnamen: `status_kleinunternehmer`, `status_nicht_kleinunternehmer`. Jeder offene Fall hat im Vertrag (Abschnitt 13) einen benannten Ausweg oder "bleibt offen mit Anleitung".
- **S6** Versand-Vorschlag: nur im Vertrag beschrieben (Datenquelle fehlt: Ware und Versand sind in den gespeicherten Positionen zusammengefasst; ein signiertes Feld im Shopify-Handler wäre nötig). Der Shopify-Handler wurde nicht angefasst.
- **S7** Rücknahme lehnt ab, wenn eine Erstattung verweist (`erstattung_verknuepft`, zwei Abfragen, beide Verweisformen getestet).
- **S8** Warntext ergänzt: Kontolux rechnet diese Steuer nicht aus und meldet sie nicht (Kz 69).
- **Nits**: Vorschau meldet Festschreibung (neu und alt) als `GESPERRT`; `netto_passt_nicht` getestet; Idempotenz mit `update_time` getestet; Kommentar im Kopf der Datei aktualisiert; Vertragsabschnitte neu geordnet; Vertrag Abschnitt 14 für P3 (Anzeige, Fehlercode-zu-Text, Versand-Datenquelle).
- Mutationsproben (je roter Test): Pflichtbestätigung M1, Datum S2, Schlüssel S3, USt-IdNr.-Ausnahme M2. Die Flagge `ust_niedriger` je Eintrag ist nur doppelt abgesichert (die Prüfung `ustNiedriger` bleibt über die Liste), eine Einzelmutation fällt nicht auf.

## Was NICHT gebaut / NICHT geprüft ist (Stand nach Runde 2)

- K3 (siehe Skizze), Fremdwährung, Ausland, Reseller, Erstattungen, Bericht-Sammelbeleg, Sammelbestätigung (P3).
- Versand-Vorschlag (K1) ist mangels Datenquelle noch nicht im Dialog baubar (Vertrag 14).
- Rundung: fest 1 Cent je Satz; die Toleranz `ceil(n/2)` der Variante B ist nicht rechenbar, weil die Zeilenzahl nicht gespeichert wird. Bei vielen Zeilen kann der Dialog `ust_cent` weglassen (Kern rechnet).
- Wiederholung der Rücknahme (gleiche `anfrage_id`) liefert 409 `nicht_geklaert`, nicht 200; die App muss das als erledigt behandeln.
- Unsignierte Plattformdaten: Ein Altbeleg eines Auslandskunden kann mit deutscher Steuer geklärt werden, wenn der Nutzer `nur_nutzerwerte` bestätigt (so entschieden).
- K2: Die Steuer nach § 14c (Kz 69) rechnet der Kern nicht; der Beleg zählt als Kleinunternehmer-Einnahme, die mögliche Steuerschuld steht nur als Warnung am Beleg. Der Warntext ist nicht durch den Opus-Review gelaufen.
- Wortregel-Review der Vermerktexte steht aus (Test prüft nur Steuerberater, korrekt, geprüft).
- Echter Browser, echtes Firestore, Emulator der Firestore-Regeln, Produktion, echte Shop-Nutzlasten: nicht geprüft.
- `kategorie`/Sachkonto bleiben unverändert.
