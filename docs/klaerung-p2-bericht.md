# Klärungsweg P2: Worker-Aktion `beleg_klaeren` (Bericht)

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

## Was NICHT gebaut / NICHT geprüft ist

- **0-%-Position (K3)**: der Kern rechnet 0 % nicht zusammen mit 19/7 (Probe: `UNBEKANNT satz_fehlt`). Die Aktion lehnt 0 % ab (`null_prozent_nicht_unterstuetzt`). "Eigener Beleg" (zweites Dokument, Brutto des Originals kürzen, Dedup, `plattform_ref`) ist nicht gebaut; Gutschein-Fälle (BO Nr. 9) bleiben offen.
- **E7 Firmenkunde als Kleinunternehmer-Einnahme mit roter Warnung (K2)**: nicht gebaut (Kleinunternehmer am Tag wird mit `status_nicht_regel` abgelehnt; Belege mit `ust_unklar` ebenso). Offen für ein Folgepaket.
- **Gegenaktion (Rücknahme)**: nur die Daten stehen am Beleg (Vertrag Abschnitt 5), die Aktion fehlt.
- Rundung: fest 1 Cent je Satz (eine Position je Satz). Die Toleranz "ceil(n/2) bei n Zeilen" aus Variante B kann der Worker nicht rechnen, weil er die Zeilenzahl nicht speichert; große Bestellungen mit vielen Zeilen und Plattform-Steuer weichen eventuell um mehr als 1 Cent ab. Dann lässt der Dialog `ust_cent` weg (Kern rechnet).
- Belege mit `plattform_daten` ohne gültige Signatur (zum Beispiel PLATTFORM_DATEN_HMAC_KEY fehlt) werden nie geklärt (`plattform_daten_ungeprueft`). Konzept 2.4 sah dort "nur Nutzerwerte" vor; ich habe die sichere Seite genommen. Entscheidung für Jona offen.
- Die Plattform-Vorbelegung (Abweichungen zur Plattform) ist nur getestet, soweit der Test sie nicht berührt: kein Test mit signierten Plattformdaten und `positionen` (Abweichungsliste, Audit `abweichungen`). Lücke.
- Echter Browser, echtes Firestore, Emulator für die Firestore-Regeln, Produktion, Nutzlasten echter Shops: nicht geprüft. Kern-Modus "an" in Produktion unbekannt.
- Nicht getestet: Beleg aus der Umstellung (`herkunft.weg 'migration'`) und v2-Belege mit altem v1-Hash (`neu_pruefen`) in dieser Aktion; Code läuft über `klaerungsGrundlage` wie die Sammelklärung, aber ohne eigenen Test.
- `kategorie`/Sachkonto: bleiben unverändert (bei Mischbestellung A keine Kategorie, wie bei B). DATEV-Export eines so geklärten Einzelsatz-Belegs (19 % allein) nicht Ende zu Ende geprüft.

## Offene Zweifel

1. Antwortcode bei geänderter `update_time` des Aufrufers ist `KLAERUNG_ABGELEHNT/beleg_geaendert`, bei einer Änderung zwischen Lesen und Schreiben `PARALLELER_AUFRUF`; die App sollte beide als "Beleg neu laden" behandeln.
2. Alt-Monatsabschluss und Festschreibung sperren mit `GESPERRT`; die Sammelklärung benutzt dieselbe Logik, aber nicht denselben Code (nachgebaut aus `altMonateSperren`).
3. P1b (Kleinunternehmer-Einnahmen im Kern-Modus an) läuft parallel im Zweig `klaerung-p1-datum`; bei Überschneidung nur gelesen, `webhookDatumFuerKern` nicht verändert.
