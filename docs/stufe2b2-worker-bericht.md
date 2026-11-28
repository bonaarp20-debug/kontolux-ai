# Stufe 2b-II, Worker-Teil: Bericht (28.11.2026)

Gebaut im Worker-Arbeitsbaum `/Users/jona/Desktop/integr-wt/KontoluxWorker`, Zweig `integrationen` (Basis `bee6c57`). Bauplan `docs/integrationen-analyse/Y-bauplan-2b2.md` (W1 bis W6, Datenvertrag 2.1 bis 2.3), Kern-Bericht `docs/stufe2b2-kern-bericht.md` (Auftrag W4, Abschnitt 8), Gegenlesung AL (M1). Kein Deploy, kein Push, kein Tag, kein Netz. `wrangler.toml`, `firestore.rules` und `config/features` sind nicht geändert; beide neuen Schalter (`fremdwaehrung`, `ust_kurse`) sind aus. Das ist keine Steuerberatung, Hinweistexte sind Entwürfe. API-Beschreibung: `docs/integrationen-2b-api.md` (Nachtrag ab Abschnitt 11).

## 1. Kern-Kopie (Schritt 0)

Die uncommittete -27-Kopie wurde mit `git restore steuerkern` verworfen, dann `node scripts/sync-steuerkern.mjs --ausfuehren --nach /Users/jona/Desktop/integr-wt/KontoluxWorker` (nur dieser Pfad) aus dem App-Worktree (Kern `2026.11.28-28`, Commit `c0700e7`). Der Handedit-Schutz blockierte nicht. `sync --pruefen --streng` OK (auch mit `--nach` auf den Worktree), `pruefe-kern-paritaet --streng` OK, `test/steuerkern-paritaet.test.mjs` grün. Eigener Commit `9140306`. Das Hauptverzeichnis `/Users/jona/Desktop/KontoluxWorker` wurde nicht beschrieben (`git status` dort leer).

## 2. Commits (alle mit Co-Authored-By-Zeile, alle lokal)

| Hash | Inhalt |
|---|---|
| `9140306` | Kern-Kopie -28 (nur generiert) |
| `1956b77` | Rückfalltest gegen `bee6c57` (Szenarien plus Golden) |
| `b0c6d18` | W6: Schalter, Kern-Abhängigkeit, AGB-Bindung, Versionsliste -28 |
| `5d9aa4e` | W1: Kurstabelle, Parser, EZB-Gegenprobe, Cron, `POST /ust-kurs` |
| `2f8c508` | W2/W3: Feld `fremd` (alle Plattformen), Kursnachtrag |
| `a4fbcea` | W4: Erstattungen (K9, K10, K11, Fremdwährung), alle Punkte aus AL M1 |
| `4c47b1f` | W5: DATEV |
| `933e114` | W6 Rest: Sammelklärung, Festschreibung |

Dazu die Doku (dieser Bericht, API-Nachtrag), siehe letzter Commit.

## 3. Was gebaut ist

### Rückfalltest (Vorgabe: Schalter aus, byte-gleich zu `bee6c57`)
`test/integr-2b2-szenarien.mjs` fährt acht Plattformen (Stripe, PayPal, Mollie, Digistore24, CopeCart, Shopify, Ablefy je EUR und USD, Stripe JPY und Kleinunternehmer, Erstattungen in EUR und USD) in vier Schalterkombinationen (`fremdwaehrung_sperre` und `erstattung_korrektur` je an/aus, die neuen Schalter fehlen) und dumpt die Dokumente des Kontos (normiert: `createdAt`, Datum, zufällige IDs, Kern-Version). Das Golden `test/integr-2b2-rueckfall-golden.json` wurde **vor dem Umbau** erzeugt und zusätzlich gegen einen frischen Checkout von `bee6c57` bestätigt (`bee6c57 == Golden: true`). `test/integr-2b2-rueckfall.test.mjs` vergleicht byte-genau, grün über alle Schritte.

### W6 (Schalter und Listen, `regel/gemeinsam.js`)
`FEATURE_FREMDWAEHRUNG`, `FEATURE_UST_KURSE`, `FEATURES_INTEGRATIONEN_2B2`; `fremdwaehrung` in `KERN_ABHAENGIG`; `FEATURES_AGB_2B2 = [erstattung_korrektur, fremdwaehrung]` bindet beide Kern-Optionen an die Zustimmung zur Fassung B (`kernOptionenFuerKonto`, `kernOptionenBrauchenZustimmung`), wie die Kern-Liste `KERN_FEATURES_AGB.B`; `FEATURES_AGB_RELEASE_B` (paritätsgetestet gegen den Lader) bleibt unverändert. `test/kern-20-texte.test.mjs` und `test/eb-kern-optionen.test.mjs` auf -27/-28 und die zwei neuen Optionen. Festschreibung nennt `vorlaeufige_kurs_belege` (Antwort `UNVOLLSTAENDIG_NICHT_BESTAETIGT` und Protokoll), sperrt nicht. Sammelklärung sperrt vorläufige Belege über `fremd.status` (auch ohne `fremdwaehrung_sperre`).

### W1 (`regel/ust-kurse.js`)
Parser für die BMF-CSV (ISO-8859-1, Semikolon, Dezimalkomma, Zellen "1,1202 USD", Kopf mit Fußnotenmarken): prüft Kopf (zwölf Monate in Folge) und jede Zelle streng (Ziffern in falschem Format, wechselnde Währung, Kurs 0, weniger als 20 Währungen: Abbruch mit Alarm, nie raten); Kurs als Text mit Punkt, nie gerundet. Link von der Portalseite jedes Mal neu gelesen (nur Host `www.bundesfinanzministerium.de`, `&amp;` aufgelöst). EZB-Gegenprobe: eine Mehrwährungs-Abfrage je Monat (`D.USD+GBP+….EUR.SP00.A`), Monatsmittel, über 0,5 %: nicht übernehmen, Alarm; EZB nicht erreichbar: nichts übernehmen. Ablage `config/ust_kurse_<JJJJ>` nach Bauplan 5.2 (ganzer Jahresstand mit `updateTime`-Vorbedingung, gespeicherter Monat wird nie überschrieben, abweichende Neuabfrage nur Alarm `kurs_geaendert`). Alarm am fünften Werktag ohne Vormonat (einmal je Tag über KV). Tageslauf im bestehenden Cron `0 3 * * *` (Zweig `GESPERRT_LOESCH_CRON`, `wrangler.toml` unverändert). `POST /ust-kurs` (Token, E-Mail, Ratenlimit 60/10 min, KV `ustkurs:v1:<JJJJ-MM>:<W>`, Antwort mit Quelle und Lizenz, bei fehlendem Monat `schaetzung` mit Vormonatskurs nur zur Anzeige).

### W2 (`regel/fremd-feld.js`, Hooks in `worker.js`)
`fremdwaehrungAnwenden` merkt Währung und Kundenbetrag in `belegData.fremdInfo` (nur Daten, wird nie geschrieben, solange der Schalter aus ist). Die Handler ergänzen die Euro-Gutschrift der Plattform: Stripe (nur mit API-Schlüssel: `balance_transaction` über die Charge), PayPal (`seller_receivable_breakdown`), Mollie (`settlementAmount`), Shopify (V5: `total_price_set.presentment_money` für Shop in EUR und Kunde in Fremdwährung, `shop_money` als Plattform-Gutschrift; Managed Markets über dokumentierte Kennungen, `channel_liable`, Mischsatz); Digistore24, CopeCart, Ablefy ohne Euro-Angabe (nicht belegt). `writeBelegAsAdmin` schreibt `fremd` (Status `vorlaeufig_kurs_fehlt`, Sofortsperre S0 bleibt), merkt das Konto im KV vor und trägt den Kurs sofort nach, wenn der Monat in der Tabelle steht. Grenzfälle: JPY (Rohwert mal 100), drei Nachkommastellen und Währungen ohne BMF-Kurs (`nicht_unterstuetzt`), kein gewählter Satz (kein `fremd`, bleibt offen wie heute), Auslandskunde (nie `fremd`; **berichtigt nach Gegenlesung AR M1:** der zuerst genannte Weg "Shopify-EU-Kunde mit `plattform`: `oss_ezb`" war toter Code, kein Aufrufer setzte `oss`, er ist nicht gebaut).

### W3 (`regel/kurs-nachtrag.js`)
Monat aus dem Kern-Beleg (`Steuerkern.fremdKursMonat`, Ist = Zahlung, Soll = Leistung, Berliner Tag; gespeichertes `steuer` zählt nur mit Leistungstag, sonst der Beleg aus den Altfeldern), Euro-Betrag aus `Steuerkern.fremdUmrechnen`. Im selben PATCH mit `updateTime`-Vorbedingung: `fremd` (Kurs als Text, Monat, Bezug, `kurs_beleg`, `euro_cent`, `endgueltig`) und Altfelder (`betrag`, `betrag_netto`, `mwst_satz`, `kategorie`, `sachkonto`, `ust_unklar` weg, Hinweise raus; `betrag` als `doubleValue`). **Vorher prüft der Kern nach** (`alleWirkungen` mit Option `fremdwaehrung`): würde er den Beleg ausschließen, wird nichts geschrieben. Festgeschriebener UStVA- oder EÜR-Zeitraum (neue und bisherige Wirkung): Beleg bleibt, Eintrag in `users/{uid}/klaerliste_kurs/{belegId}` (V7). Ein Audit-Eintrag je Schreibvorgang (`kurs_nachtrag`, nur Zähler, Monate, IDs). Kern-Modus `an`: gespeichertes `steuer` wird über den Schreibweg neu gebildet (sonst entfernt), damit der Drift-Wächter passt. Tageslauf: Konten aus der KV-Liste `kursoffen:v1:<uid>` (**berichtigt nach AR M3/M4**: Rotation ohne gespeicherten Zustand, Gesamtobergrenze, Seiten und Zurückstellen, siehe Abschnitt 8), monatlicher Prüflauf der schon endgültigen Belege auf geänderten Kursmonat (Soll/Ist-Wechsel). Danach der Nachbau wartender Erstattungen (`kurs_offen`).

### W4 (`regel/erstattung-korrektur.js`, `regel/erstattung-zuordnen.js`) und AL M1
- **`kernNimmtKorrekturAn`** nimmt K10-Kleinunternehmer-Erstattungen an (keine USt-Minderung, Kz 183 berechnet, Vermerke `ku_umsatz_minderung`/`ku_umsatz_ueberhang` mit Status `information` erlaubt, alles andere nicht) und bekommt die **Kern-Optionen des Kontos** (`kontoKern`, über `kernOptionenFuerKontoLaden`, auch in `erstattung_zuordnen`) statt `{}`: K9 greift, `kern_summe` fällt bei glatten Teilerstattungen weg.
- **`migrationsPlan(…, { kern_version, regeln: { plattform_erstattung } })`**, Kleinunternehmer-Zweig: Original und Rückzahlung im Status `ku`, Steuerfall `A_KU`; Statuswechsel dazwischen bleibt `status_nicht_regel`.
- **Fremdwährung:** Ursprungsanteil mit `fremdAnteilEuroCent(…, { fruehere_fremd_cent, fruehere_euro_cent })` (der letzte Teil nimmt den Rest), `steuer.rueckzahlung.abfluss_cent` (Abfluss laut Plattform, sonst gleich dem Ursprungsanteil mit Hinweis im Buchungstext), **Altfeld `betrag` = Abfluss** (Datenvertrag Y 2.3), `betrag_netto` gleich, `ust_unklar` weg, Hinweise im Buchungstext ersetzt, `legacy_hash` über diese Altfelder, Feld `fremd` an der Erstattung (`kurs_regel 'ursprungskurs'`). **Drift-Gegenprobe:** `steuerGueltig` mit den Optionen plus feste Gleichungen (`betrag` Altfeld = `abfluss_cent`, `rueckzahlung.betrag_cent` = Ursprungsanteil), sonst Grund `drift`. `ueber_ursprungsentgelt` wird gegen die Fremdbeträge des Originals (und den Ursprungs-Euro) geprüft, nie gegen Abflüsse.
- **Neuer Grund `kurs_offen`:** Original noch ohne Kurs. Beleg trägt `fremd` und `erstattung_bezug`; der Tageslauf baut den Korrekturbeleg nach dem Kursnachtrag (Grund wird gelöscht). Euro-Erstattung zu Fremdwährungs-Original und umgekehrt: `fremdwaehrung`.
- `steuerGueltig` in `regel/drift.js` nimmt optional Optionen entgegen. Stripe/PayPal/Mollie liefern den Abfluss (Stripe: `balance_transaction` der Erstattung nur mit Schlüssel).

### W5 (DATEV, `worker.js`, `regel/datev-export-regeln.js`)
Erkennung nicht mehr nur über den Text: `fremd.status` ungleich `endgueltig` hält Belege aus dem Stapel (Warnung "ohne endgültigen Kurs"); nach dem Nachtrag wie eine Euro-Einnahme. Kursdifferenz als eigene Zeile (Datum Zahlungstag, ohne Schlüssel, Bankkonto der Einnahme; Aufwand Haben, Ertrag Soll) auf SKR03 2150/2660 und SKR04 6880/4840 (`KURSDIFFERENZ_KONTEN`, eine Stelle, Warnung nennt die Konten), nur mit der Kern-Option `fremdwaehrung` (Notaus). Ohne Euro-Gutschrift oder bei Netto ohne Gebührenangabe keine Zeile, Warnung. Erstattung in Fremdwährung über B-1 (Ursprungsanteil), Differenz zum Abfluss als Kursdifferenz-Zeile. Warnung zur 1-Cent-Abweichung bei Teilerstattungen bis zum vollen Betrag (DATEV rechnet je Zeile), keine Zusatzbuchung.

## 4. Tests: rot, dann grün

Alle neuen Tests wurden vor dem Code geschrieben und liefen rot (fehlende Module, fehlendes Verhalten); die Pfade danach grün.

| Datei | Tests | Inhalt |
|---|---|---|
| `integr-2b2-rueckfall.test.mjs` | 2 | byte-gleich zu `bee6c57` |
| `integr-2b2-schalter.test.mjs` | 9 | W6, Sammelklärung, Festschreibung |
| `integr-2b2-kurse.test.mjs` | 15 | W1 (Parser, Link, EZB, Lauf, Alarm, Endpunkt) |
| `integr-2b2-router.test.mjs` | 2 | `/ust-kurs` über den Router, Cron |
| `integr-2b2-fremd.test.mjs` | 29 | W2/W3, G1, G5, G6, G8, G9 von Hand gerechnet, alle Plattformen |
| `integr-2b2-erstattung.test.mjs` | 13 | W4: K9, K10, K11, K8 (G17, G18, E9), kurs_offen, Zuordnung |
| `integr-2b2-datev.test.mjs` | 9 | W5 (auch im Zeitraum-Lauf) |

Bestehende Tests angepasst, weil sie das **alte** Verhalten festhielten, das W4 laut Bauplan ablöst: sechs Tests in `integr-s2b-erstattung/-zuordnen/-gegenlesung` (50 + 50 auf 100 und 33,33 + 33,33 + 33,34 sind jetzt Korrekturbelege statt `kern_summe`, die Rest-Zahlen stehen in den Kern-Wirkungen G13 bis G15; Kleinunternehmer ist jetzt `A_KU` statt `status_nicht_regel`), `test/ec-release-c.test.mjs` (Bindung der 2b-II-Regeln) und das Test-Mock `test/integr-s1-helfer.mjs` (Abfragen liefern die echte `updateTime`, nötig für die Vorbedingung des Nachtrags). Kein Wert und keine Erwartungszahl wurde an den Code angepasst.

**Endzahlen** (Worker-Arbeitsbaum, Stand letzter Code-Commit):
- Ausgangslage mit der -28-Kopie vor W6: 1.394 bestanden, 2 rot (die beiden Auftrags-Fälle `kernOptionenFuer` und `kern-20-texte`).
- `npm test`: **1.476 von 1.476 bestanden** (Hauptlauf), **149 von 149** im Zeitraum-Lauf (`DATEV_LESEMODUS=zeitraum`, DATEV-Dateien inklusive der neuen), Testskripte **18 ok**, 0 fehlgeschlagen. Ebenso mit `TZ=UTC`.
- `node test-integrationen-lokal.mjs`: **86 bestanden**, 0 fehlgeschlagen (auch mit `TZ=UTC`).
- `node scripts/deploy-check.mjs`: OK.
- App-Worktree: `sync-steuerkern --pruefen --streng` OK (App, Worker-Worktree), `pruefe-kern-paritaet --streng` OK, `test-steuerkern-alle.mjs` 93 von 93 OK (die vier Paritätstests, die mit der alten Kopie rot waren, sind grün).

## 5. Abweichungen vom Bauplan (mit Grund)

1. **Arbeitsliste des Nachtrags über KV statt Abfrage über alle Konten.** Der Bauplan nennt "Belege mit `vorlaeufig_kurs_fehlt`" ohne Weg. Eine Sammlungsgruppen-Abfrage auf `fremd.status` bräuchte einen Firestore-Index (nicht änderbar). Stattdessen merkt `writeBelegAsAdmin` das Konto im KV (`kursoffen:v1:<uid>`, wie die SumUp-Liste), der Lauf liest je Konto mit einer Abfrage unter `users/{uid}` (kein Index nötig). Der Merker wird nach einem sauberen Monatslauf entfernt und beim nächsten Fremdwährungsbeleg neu angelegt.
2. **Sofortiger Kursnachtrag nach dem Schreiben** statt Rechnen im Schreibweg: ein Codepfad für Webhook und Tageslauf, derselbe Kern-Beleg (Leistungstag aus `plattform_daten` bei Shopify im Modus `an`).
3. **Sofortsperre S0 gilt immer, sobald `fremd` geschrieben wird**, auch ohne `fremdwaehrung_sperre`; sonst zählte ein vorläufiger Beleg den Fremdbetrag als Euro.
4. **Zweite AGB-Liste `FEATURES_AGB_2B2`** statt Erweiterung von `FEATURES_AGB_RELEASE_B` (Paritätstest gegen den Lader der App, A1 trägt beide Namen selbst ein).
5. **`erstattung_korrektur` schaltet K9/K10/K11 mit** (Kern-Option `plattform_erstattung`): wie im Bauplan 3 beschrieben. Mit nur diesem Schalter an ändern sich also die Fälle 50 + 50, Kleinunternehmer und Rückbuchungen; die Golden-Szenarien (Einzelerstattungen) bleiben byte-gleich.
6. **Kein `fremd` ohne gewählten Satz.** Der Beleg bleibt offen wie heute (Satz offen), statt vorläufig zu warten.
7. **DATEV-Kursdifferenz gegen das Bankkonto der Einnahme** ("Gegenkonto wie die Einnahme"): der Export kennt kein Plattform-Verrechnungskonto. Die Konten stehen unter O6 offen (Sekundärquelle).
8. **BMF `gz` und `datum_schreiben` bleiben `null`:** die CSV enthält sie nicht, die Portalseite war nicht abrufbar. Hash, URL, Versionsparameter und Abrufzeit werden gespeichert.
9. **Alarmweg (O5) festgelegt:** Log und Admin-Protokoll, keine Mail.
10. **Tagesbewegung** (`tagesdaten`/Dashboard-Kasse) einer Einnahme in Fremdwährung behält den Fremdbetrag (bestand schon so seit Stufe 1; nur Zuflüsse, keine Korrektur möglich); bei zugeordneten Erstattungen bucht sie den Abfluss in Euro.
11. **Feld `fremd` an der Erstattung ohne `kurs_quelle`:** der Kern prüft Erstattungen nicht wie Einnahmen (K5), er liest nur `fremd` am Original (K8).
12. **EZB-Gegenprobe alles oder nichts je Monat:** bei Abweichung einer Währung über 0,5 % wird der ganze Monat nicht übernommen.

## 6. Gate-Punkte (Browser-Gate und Betrieb)

B1 bis B14 aus dem Bauplan 8.3, soweit der Worker betroffen ist, dazu:
- **B2/W1:** Parser gegen die **echte** BMF-CSV 2026 und die echte Portalseite (Format ist nachgebaut), EZB-Mehrwährungs-URL live, Kurs Okt 2026 gegen die CSV und das Schreiben (GZ …/143), manipulierter Wert lokal (Alarm, kein Überschreiben). Cron-Lauf mit Budget (Cloudflare Paid; Free-Plan-Grenze 50 Unteranfragen würde nicht reichen).
- **B3/B8:** Stripe-Testkonto mit API-Schlüssel (`balance_transaction` der Zahlung und der Erstattung, `latest_charge`), PayPal-Sandbox (`seller_receivable_breakdown`, `seller_payable_breakdown`), Mollie (`settlementAmount` von Zahlung und Erstattung).
- **B6:** Shopify-Entwicklungsshop: `presentment_money` im Webhook (O1), Managed-Markets-Kennung (O2), Erstattung zu einer Bestellung in Fremdwährung (heute `fremdwaehrung`).
- **B7:** 50 + 50 über echte Webhooks; DATEV mit dem 1-Cent-Hinweis.
- **B9/B10:** Kleinunternehmer (selbes Jahr, Vorjahr nahe 80 %), Mollie-Rückbuchung (`W_RUECKBUCHUNG`).
- **B12:** Altfall in festgeschriebenem Monat und Klärliste (`klaerliste_kurs`) anzeigen (App A5), Firestore-Regeln für die neue Sammlung `klaerliste_kurs` und das Feld `fremd` (Regeln werden nicht geändert; Clients dürfen die Sammlung nicht schreiben: vor dem Deploy mit dem Emulator prüfen).
- **B13/B14:** DATEV-Zeilen auf 2150/2660 bzw. 6880/4840 (O6), Notaus `fremdwaehrung` und `erstattung_korrektur`: Verhalten wie in API 14.
- **Deploy-Fenster:** Worker -28 mit allen Schaltern aus gegen App -26: Festschreibung ohne `KERN_OPTIONEN_ABWEICHUNG` (die Rückfall-Zahlen sind belegt).

## 7. Offene Fragen

- **O1 bis O3, O9:** Plattform-Payloads (Shopify `presentment_money` und Managed-Markets-Kennung, PayPal `seller_receivable_breakdown`/`seller_payable_breakdown`, Stripe `balance_transaction` der Erstattung, Mollie `settlementAmount`) sind nach der Dokumentation **nachgebaut**. Fehlt ein Feld, gilt der sichere Weg: keine Euro-Angabe, keine Kursdifferenz, Warnung `W_EUR_ABGLEICH_OFFEN`; fehlt `presentment_money`, bleibt Shopify beim heutigen Verhalten. Mit echten Daten die Extraktionsfunktionen (`plattformAngaben`, `abflussAngaben`) und die Tests gegen die Fixtures abgleichen.
- **O6:** DATEV-Konten für die Kursdifferenz (Paar ohne Zusatz oder "nicht § 256a HGB") gegen die DATEV-Originalkontenrahmen 2026.
- **O8/J1:** AGB-Bindung (`FEATURES_AGB_2B2`, Fassung B) ist vorläufig; Zuordnung nach der AGB-Prüfung.
- **Shopify-Erstattung zu einer Bestellung in Fremdwährung (V5):** die Erstattung trägt vermutlich die Shop-Währung (EUR); sie wird dann `fremdwaehrung` (ohne Bezug), bis echte Refund-Payloads vorliegen.
- **Erstattung ohne Abfluss-Angabe** (Digistore24, CopeCart, Ablefy, Stripe ohne Schlüssel) rechnet die EÜR mit dem Ursprungsanteil, der Gewinn weicht dann um die Umrechnungskosten ab, bis Stufe 3 (Auszahlungsabgleich) sie bucht (Entscheidung J2: berechnet mit Hinweis).
- **Tagesbewegung** der Einnahme in Fremdwährung (Abweichung 10): soll sie nach dem Nachtrag auf den Euro-Betrag korrigiert werden? Heute nicht möglich ohne Abgang-Buchung.
- Die Kern-Version ist `-28`; ein Deploy-Tag mit anderem Datum verlangt neue Vektoren und neue Kopie (Kern-Bericht Abschnitt 8).

## 8. Korrektur nach Gegenlesung AR

Grundlage: `docs/integrationen-analyse/AR-gegenlesung-worker-2b2.md` (Opus, 28.11.2026). Gebaut im selben Arbeitsbaum, nur im Worker (`steuerkern/`, `wrangler.toml`, `firestore.rules`, `config/features` unverändert), nichts deployt, gepusht oder getaggt. Alle neuen Tests liefen zuerst rot (ohne die Änderung, per `git stash` der Quelldateien belegt), dann grün. Neue Tests: `test/integr-2b2-ar-korrektur.test.mjs` (17), `test/integr-2b2-rueckfall-formen.test.mjs` (2), dazu Ergänzungen in `integr-2b2-kurse`, `integr-2b2-schalter`, `integr-2b2-fremd` und `regel-archiv`. Das ist keine Steuerberatung.

### 8.1 Commits (alle lokal, alle mit Co-Authored-By-Zeile)

| Hash | Inhalt |
|---|---|
| `683797d` | M1, M2, N2 (Shopify) |
| `4b78717` | M3, M4 (Arbeitsliste, Durchsatz, Rotation) |
| `4c59b83` | N3 (Cron-Einstieg) |
| `bbd5fb2` | N4 (Notaus) |
| `1fc3913` | N1 (EZB-Gegenprobe) |
| `5639910` | N6 (Abfluss, Euro nur bei ausdrücklicher EUR-Angabe) |
| `a9a2536` | M5 (Worker-Teil) |
| `74414b8` | N10 (`/ust-kurs` Budget) |
| `fbab983` | N5 (Merker-Zähler) |
| `67685e8` | N2 (Rückfalltest über weitere Payload-Formen) |

### 8.2 Behoben

- **M1 (Shopify bei Auslandskunden).** Entscheidung: **kein `fremd` und kein Fremdwährungstext** für Kunden im Ausland, ohne Land oder Wiederverkäufer. Der V5-Zweig (Shop in EUR, Kunde zahlt in Fremdwährung) gilt nur noch für Inlandskunden (`plattform_daten.fall` = `inland`) oder ohne Plattform-Daten. Alle anderen behalten den heutigen Weg: Euro-Betrag des Shops, Auslands-Klärung wie bei ausgeschaltetem Schalter. Test mit PL-Kunde in PLN und US-Kunde in USD (Beleg gleich wie bei Schalter aus, Feld für Feld verglichen). Der Datenvertrag-Weg `oss_ezb` ist nicht gebaut (Berichtigung oben, API-Beschreibung ebenfalls). **Bewusst so gelassen:** ein Shop, dessen *eigene* Währung fremd ist (nicht der V5-Fall), und dessen Kunde im Ausland sitzt, bleibt wie in Stufe 1 (Hinweis, Satz offen, in der Klärung gesperrt, kein BMF-Weg). Das ist unverändert zu heute und kein neuer Zustand durch 2b-II; ein Auslandsweg mit OSS-/EZB-Kurs ist Entscheidung und Bau für später (V4).
- **M2 (Managed Markets, `channel_liable`).** Der rechnende Shopify-Zweig (V5 **und** Shop in Fremdwährung mit BMF-Kurs) läuft nur mit der Freigabe **`SHOPIFY_FREMD_FREIGABE = 'an'`** (Worker-Umgebungsvariable, nicht in `wrangler.toml`, nicht in `config/features`). **Ohne die Variable gilt die Sperre:** V5 bleibt beim heutigen Verhalten, ein Shop in Fremdwährung bleibt gesperrt wie in Stufe 1 (kein `fremd`). Die Variable darf erst gesetzt werden, wenn O1 (Feld `presentment_money`) und O2 (Erkennung Managed Markets) an einer echten Payload bestätigt sind (Gate B6). Mit Freigabe: Positivliste der Gateways (`shopify_payments`, `paypal`, `manual`); unbekanntes oder fehlendes Gateway = `klaerung_managed_markets` (klären statt rechnen); `channel_liable` wird aus `tax_lines[]` der Bestellung, der Positionen und der Versandzeilen gelesen (ein `true` genügt: kein `fremd`, Beleg bleibt in der Klärung), auch ohne Feature `plattform`. Tests für alle drei Fundstellen und die Positivliste.
- **M3 (Arbeitsliste).** Die Abfrage liest die vorläufigen Belege seitenweise nach ID (100 je Abfrage, ohne eigenen Index) und geht im selben Lauf alle Seiten durch, solange das Budget reicht. Belege, die schon in der Klärliste stehen und deren Zeiträume noch festgeschrieben sind, gelten als **zurückgestellt**: kein erneuter Eintrag, `erkannt_am` bleibt der erste Tag, die Abfrage ist nicht blockiert. Abgelehnte Belege (`kern_lehnt_ab`, `satz_offen`) halten ebenfalls niemanden mehr auf (sie kosten keine Unteranfragen). Alle neuen Klärfälle werden eingetragen (vorher nur 20 von 40). Wird ein Zeitraum entsperrt, trägt der Lauf nach und löscht den Klärlisten-Eintrag im selben commit. Test: 42 Belege im festgeschriebenen Q3 plus ein Oktober-Beleg, mehrere Läufe (Oktober im ersten Lauf nachgetragen); 45 abgelehnte Belege; Cursor über Seiten; Entsperren.
- **M4 (Durchsatz, Rotation). [Berichtigt durch Abschnitt 9: AT-M1/AT-M2. Die Aussagen „je Konto 50 Belege“ und „jedes Konto innerhalb von N/30 Tagen“ galten nur ohne Kern-Modus an bzw. ohne Budgetdruck.]** Je Konto 50 Belege je Lauf (vorher 20), je Konto höchstens 40 Unteranfragen **samt geschätzter Kosten der Schreibwege** (6 je `v2Neu`, das ein eigenes Budget hat); der Lauf bricht vor dem Ende des Budgets ab und **schreibt trotzdem** (vorher: `BudgetFehler` verwarf alle Schreibvorgänge des Kontos, das Konto hätte täglich dasselbe wieder versucht). Der Abbruch meldet einen Cursor (Beleg-ID) im Merker. Gesamtobergrenze 500 (geschätzte) Unteranfragen je Lauf über alle Konten. **Rotation ohne gespeicherten Zustand:** Fenster `[(Tag*30) mod N, +30)` der vorgemerkten Konten; ein scheiterndes `kv.put` (auch das des Cursors) kann keine Konten verhungern lassen, jedes Konto kommt innerhalb von N/30 Tagen dran (Test: 70 Konten, `put` und `delete` werfen immer, nach drei Tagen alle 70). Der alte Konten-Cursor `kursoffen-cursor:v1` entfällt. Der Merker trägt jetzt `cursor` und `zyklus_offen` (ein Merker wird nur gelöscht, wenn über alle Seiten eines Durchlaufs nichts offen war). **Nicht gebaut:** mehrfach täglicher Lauf vom 1. bis 10. (der vorhandene stündliche Cron `LOESCH_CRON` ruft den Nachtrag nicht auf; eine Änderung wäre ein Betriebsentscheid, siehe 8.4). Lasttest mit 1.000 Belegen: nur als Gate (B15).
- **M5 (Klärliste, Worker-Teil).** `klaerliste_kurs` steht in `REGEL_SAMMLUNGEN` (damit in `ARCHIV_SAMMLUNGEN`, Archiv, Kontolöschung, Speicher-Umzug und im Worker-Export) und in `AUFBEWAHRUNG_SAMMLUNGEN`. **Zusatzfund (nicht in AR):** der Wächtertest (liest jede im Worker-Code unter `users/{uid}/…` beschriebene Sammlung und prüft sie gegen `ARCHIV_SAMMLUNGEN`) fand `tagesbuchungen`, die der Worker seit langem schreibt, die aber in keiner Archiv-, Lösch- oder Exportliste stand; sie ist jetzt aufgenommen (Kontolöschung, Export, Aufbewahrung). `test/regel-archiv.test.mjs` prüft beides am echten Löschlauf.
- **N1.** Jede Währung der BMF-Liste, die in der CSV steht, muss in der EZB-Antwort vorkommen, sonst wird der ganze Monat nicht übernommen (neuer Alarm `ezb_luecke`, nächster Lauf versucht es erneut). Gespeichert werden nur geprüfte Währungen der Liste.
- **N2.** Die Mutante (Gate `fremdwaehrungOptionen` im V5-Zweig entfernt) wird jetzt vom **offiziellen Rückfalltest** erkannt (belegt: Mutante gesetzt, `integr-2b2-rueckfall-formen` rot) und von einem eigenen Test im Korrekturlauf. Neuer Rückfalltest `integr-2b2-rueckfall-formen` mit den Formen, die AR vermisste: `total_price_set.presentment_money` (Inland, Ausland, Global-e, ohne Land, `channel_liable`), Stripe mit `latest_charge` und `balance_transaction`, PayPal-Aufschlüsselungen, Mollie `settlementAmount`, Teilerstattung 50 + 50, Mollie-Rückbuchung; Golden aus einem frischen Checkout von `bee6c57` (18 Dokumente je Szenario, vier Schalterkombinationen), die Freigabe `SHOPIFY_FREMD_FREIGABE` ist dabei gesetzt. Ergebnis: Dokumente und Tagesdaten byte-gleich bei allen Schaltern aus; bei `erstattung_korrektur` an weicht nur die zweite Teilerstattung (50 + 50, K9) ab, wie im Bauplan gewollt (der Test benennt die Ausnahme).
- **N3.** Token-Abruf und Lauf stehen in einem `.catch` (`kursNachtragCron`); erst eine Lesung `config/features`, ohne den Schalter weder Konto-Zugriff noch KV-Liste. Test: kaputter Schlüssel, der Cron läuft ohne Ausnahme durch.
- **N4.** `klaerungSperrCode` sperrt Plattformbelege mit nicht endgültigem `fremd.status` **unabhängig von den Schaltern** (auch nach Notaus). Der Hinweistext allein sperrt weiter nur mit dem Schalter (Verhalten bei aus unverändert, da ohne `fremd` kein Beleg betroffen ist). Zwei alte Test-Erwartungen (Code `null` bei fehlendem Sperr-Objekt) hielten die Lücke fest und sind angepasst.
- **N5.** Der Merker zählt mit (`n`); löscht der Tageslauf, prüft er vorher, ob ein Beleg während des Laufs dazukam (dann bleibt der Merker). Nicht gebaut: Steuerprofil-Änderung setzt den Merker (siehe 8.4).
- **N6 (PayPal-Erstattung, Abfluss).** Befund bestätigt und ein echter Fehler gefunden: `seller_payable_breakdown.gross_amount` wird nur bei `currency_code = EUR` gelesen (ein USD-Wert wird nicht als Euro genommen), **aber** eine fehlende Währungsangabe zählte bisher als Euro (`eurCent` mit `undefined`). Behoben für alle Euro-Angaben (PayPal, Mollie, Shopify `shop_money`): nur bei ausdrücklichem `EUR`. Die Felder `net_amount_in_receivable_currency` und `net_amount_breakdown[].converted_amount` werden **nicht geraten**; bis die PayPal-Sandbox (O3) sie bestätigt, bleibt der Abfluss bei PayPal praktisch leer (sicherer Rückfall auf den Ursprungsanteil mit Hinweis).
- **N10.** Budget von `/ust-kurs` auf 6 (Config, Monat, drei Vormonate); die dritte Schätzungsstufe findet jetzt ihren Kurs (Test).

### 8.3 Vorschlag zu M5: Firestore-Regel und App-Leseweg (nichts geändert)

Vorschlag für `firestore.rules` der App (nicht eingetragen), gleiche Form wie `oss_meldung`:

```
// Klärliste des Kursnachtrags (Worker schreibt, Eigentümer liest): Belege, die wegen eines festgeschriebenen Zeitraums nicht nachgetragen wurden
match /users/{userId}/klaerliste_kurs/{belegId} {
  allow read: if istEigentuemer(userId);
  allow write: if false;
}
```

**Aufträge an den App-Agenten:**
1. Regel oben eintragen und mit dem Emulator prüfen (Eigentümer liest, fremdes Konto nicht, Schreiben nie), vor dem Deploy der Regeln.
2. **A5, Anzeige:** Klärliste lesen (`users/{uid}/klaerliste_kurs`), je Eintrag Beleg-ID, Währung, Kursmonat, Euro-Betrag und Zeiträume zeigen, mit Hinweis, dass in einem festgeschriebenen Zeitraum Einnahmen fehlen und eine berichtigte Voranmeldung nötig sein kann; kein Schreiben. Der Eintrag verschwindet, wenn der Worker den Beleg nach Entsperren nachträgt.
3. **Datenexport der App** (`index.html`, `KX_EXPORT_SAMMLUNGEN`, ca. Zeile 23894): `klaerliste_kurs` und `tagesbuchungen` aufnehmen (Art. 20 DSGVO). Der Worker-Export (gesperrte Konten) und die Kontolöschung enthalten beide schon.
4. Regel für `tagesbuchungen` prüfen (der Worker schreibt sie, die App-Regeln kennen sie nicht; Lesen durch Clients ist ohne Regel verboten, das ist vermutlich gewollt).
5. Shopify-Hinweis in der App-Oberfläche (falls vorgesehen): ohne die Freigabe `SHOPIFY_FREMD_FREIGABE` werden Shopify-Bestellungen in Fremdwährung nicht umgerechnet (bleiben gesperrt wie in Stufe 1).

### 8.4 Bewusst nicht gebaut (mit Grund) und neue Gate-Punkte

- **N5-Rest, Steuerprofil-Änderung setzt den Merker:** braucht einen Eingriff im Steuerprofil-Endpunkt (andere Zuständigkeit, Rückfallrisiko); die Folge ist begrenzt (der Kern schließt abweichende Kursmonate aus, kein falscher Wert).
- **N7 (Korrektur eines falsch gespeicherten Monatskurses):** nur Drehbuch: Monat im Dokument `config/ust_kurse_<JJJJ>` von Hand entfernen, betroffene Belege auf `vorlaeufig_kurs_fehlt` zurücksetzen (Altfelder wieder Fremdbetrag mit Sperre), KV-Schlüssel `ustkurs:v1:<JJJJ-MM>:<W>` löschen. Gehört vor `ust_kurse` an in das Drehbuch, kein Code.
- **N8 (Konten 2150/2660 oder "nicht § 256a HGB"), N9 (Tausenderpunkt in der echten CSV):** brauchen Berater bzw. die echte BMF-Datei (Gate B2), kein Code.
- **Mehrfach täglicher Nachtrag vom 1. bis 10.:** Betriebsentscheid (Cron). Die Rotation schafft 30 Konten je Lauf; bei vielen Fremdwährungskonten vor der UStVA-Frist den Cron oder die Fenstergröße (`MAX_KONTEN_JE_LAUF`) mit dem Betreiber abstimmen.
- **Neuer Gate-Punkt B15:** Lasttest des Nachtrags mit 1.000 Belegen unter Workers Paid (Unteranfragen je Aufruf, KV-Operationen), dabei die Schätzung `V2NEU_KOSTEN = 6` messen.
- **Neuer Gate-Punkt B16:** Freigabe `SHOPIFY_FREMD_FREIGABE` erst nach bestätigten O1 und O2.

### 8.5 Zahlen (Stand letzter Code-Commit)

Siehe Abschlussbericht des Auftrags: `npm test` Hauptlauf 1.497 von 1.497, Zeitraum-Lauf 149 von 149, Testskripte 18 ok (jeweils auch mit `TZ=UTC`), `test-integrationen-lokal.mjs` 86 bestanden, `deploy-check` OK, Kern-Paritätsprüfungen der App (Manifest, byte-gleich, `test-kern-b2-paritaet` 6, `test-kern-c-paritaet` 6, `test-eb-optionen-paritaet` 5) und `test/steuerkern-paritaet.test.mjs` (9) grün.

## 9. Korrektur nach Gegenlesung AT

Grundlage: `docs/integrationen-analyse/AT-gegenlesung-worker-2b2-korrektur.md` (Opus, 28.11.2026) und die Worker-Aufträge aus dem App-Bericht (Abschnitt „Korrektur nach Gegenlesung AQ“). Nur im Worker (`steuerkern/`, `wrangler.toml`, `firestore.rules`, `config/features` unverändert), nichts deployt, gepusht oder getaggt; alle Schalter bleiben aus. Tests liefen zuerst rot (Quelldateien per `git stash` zurückgesetzt), dann grün. Das ist keine Steuerberatung.

### 9.1 Commits (alle lokal, mit Co-Authored-By-Zeile)

| Hash | Inhalt |
|---|---|
| `4ec7248` | AT-M1, AT-M2, AT-N1, AT-N2, AT-N3, AT-N4 (Kursnachtrag) |
| `b902955` | AT-M3, AT-N5 (Shopify) |
| `ce9c7a6` | App-Aufträge 1 bis 3 (Drift, `periode_id`, Altfälle) |
| `0d17ff2` | AT-N7 (Speicher-Umzug) |
| `12e358f` | AT-N6 (API-Doku, dazu Neuzuordnung, Altfälle, Shopify) |
| `69d71e4` | Quelltext-Test des Speicher-Umzugs angepasst |
| letzter Commit | dieser Bericht |

### 9.2 Behoben

- **AT-M1 (Durchsatz bei Kern-Modus an).** Die Schreibweg-Schicht `v2Vorbereiten` hat ein eigenes Budget von 3 Unteranfragen (Konfiguration/Profil, Festschreibungen, Kern-Optionen); das ist zugleich ihre harte Grenze je Aufruf. `V2NEU_KOSTEN` ist deshalb 3 (vorher geschätzt 6), das Kontobudget 200 (50 Belege × 3 = 150, dazu etwa 10 Lesungen und Reserve), die Gesamtgrenze je Lauf 2.000 (20 % des Paid-Limits von 10.000, der Cron-Aufruf teilt sich das Limit mit den Löschläufen). Messung nicht möglich (der Schreibweg läuft auf einer eigenen Schicht), die Schicht zählt auf ihre eigene Grenze; Gate B15 bleibt für die Last. Test mit 200 Belegen `schema_version 2`: 50 geschrieben (vorher 5), `verbraucht` mindestens 3 je Beleg; die Mutante `V2NEU_KOSTEN = 0` wird erkannt (belegt, 2 Tests rot). Zweiter Test: knappes Budget 45 bricht ab und schreibt trotzdem.
- **AT-M2 (Rotation unter Last).** Die Konten werden nach Namen sortiert, der Lauf beginnt hinter dem zuletzt bearbeiteten Konto (KV-Wert `kursoffen-fortschritt:v1` mit dem Namen, nicht einem Index: bleibt richtig, wenn Konten dazukommen oder wegfallen). Fehlt der Wert oder scheitert das KV, gilt das Tagesfenster wie bisher. Konten mit `aus` zählen mit ihrem echten Verbrauch (die Funktion meldet ihn jetzt, vorher 0 und damit 40), ihr Merker bekommt `aus_seit` und wird nach 14 Tagen entfernt, aber nur, wenn im selben Lauf mindestens ein anderes Konto nicht aus war (ein Notaus für alle Konten oder `kern_max aus` löscht nichts; der nächste Beleg in Fremdwährung legt den Merker wieder an). **Berichtigung zu 8.2:** „jedes Konto kommt innerhalb von N/30 Tagen dran“ galt nur ohne Budgetdruck; jetzt gilt: nach höchstens N/(Konten je Lauf) Läufen. Test über 30 Tage schwerer Konten (je 40 Unteranfragen, Gesamtgrenze 500): N = 60 alle Konten, N = 300 alle in endlicher Zeit (Umlaufzeit höchstens N/Konten je Lauf + 2 Tage); ohne KV-Fortschritt (`put` scheitert immer) ohne Last weiter alle in 4 Tagen. Mutanten (Fortschritt abgeschaltet, Notaus-Schutz entfernt) werden erkannt.
- **AT-M3 (Shopify ohne Weg).** `channel_liable` und ein unbekanntes Gateway (nicht in der Positivliste und nicht als Global-e/Managed Markets erkannt: Klarna, Geschenkkarte, fehlend) lösen weder im V5-Zweig noch bei einem Shop in Fremdwährung den rechnenden Zweig aus: kein `fremd`; im V5-Zweig bleibt der Beleg byte-gleich zu „Schalter aus“ (kein Fremdwährungstext ohne `fremd`), beim Shop in Fremdwährung gilt die Stufe-1-Sperre ohne `fremd`. `klaerung_managed_markets` entsteht nur bei erkanntem Global-e (Text und Status stimmen dort). Die Tests `M2 channel_liable` und `M2 Positivliste` aus 8.2 hielten den alten Zustand fest und sind angepasst. **Ehrlicher Klärweg:** es gibt weiter keinen eigenen Klärweg für diese Belege (kein neuer Status ohne Kern-Änderung, `steuerkern/` ist tabu); sie bleiben Einzelfälle mit dem Stufe-1-Hinweis in der Sammelklärung (kein neuer Zustand durch 2b-II). Die App muss den Text dazu aus „kein `fremd`“ ableiten (ihr `fremdwaehrungsArt` tut das).
- **AT-N5 (V5 nur mit Feature `plattform`).** Der V5-Zweig verlangt `plattform_daten.fall === 'inland'` (vorher auch ohne Plattform-Daten). Ohne Feature `plattform` rechnet auch ein Inlandskunde nicht; alte Tests (`W2`) setzen jetzt `plattform`.
- **AT-N1.** Die Prüfung der endgültigen Belege liest seitenweise (100 je Abfrage) mit eigenem Cursor (`end_cursor` im Merker) statt nur die ersten 80; `geprueft_monat` wird erst gesetzt, wenn sie bis zum Ende gelesen hat (Ergebnisfeld `endGeprueft`), nicht mehr bei Abbruch mit Cursor. Test: 130 endgültige Belege mit altem Kursmonat, mehrere Läufe, alle 130 geprüft, Cursor nach dem ersten Lauf.
- **AT-N2.** Klärliste und Festschreibung: die Klärliste wird nicht mehr als Ganzes gelesen, sondern je Seite gezielt per `batchGet` (eine Unteranfrage je 100 Belege); der Verbrauch hängt nicht mehr von ihrer Größe ab (Test mit 2 und 700 Einträgen: gleiche Unteranfragen, kein Auflisten der Sammlung). Die Festschreibungen werden weiter als Liste gelesen (wenige Dokumente).
- **AT-N3.** Ein über die Monatsprüfung neu geschriebener endgültiger Beleg verliert seinen Klärlisten-Eintrag im selben commit (die Klärliste wird auch dort je Seite gelesen); ein teilweise entsperrter Fall behält `erkannt_am` und Zeiträume werden aktualisiert; ein unveränderter Eintrag wird nicht mehr bei jedem Lauf neu geschrieben.
- **AT-N4.** Mit AT-M2 erledigt (Merker von `aus`-Konten werden entfernt).
- **AT-N6.** API-Doku 12.4 und 14 sowie Abschnitt 6 und 12.1 aktualisiert.
- **AT-N7.** Der Speicher-Umzug liest `tagesbuchungen` und `klaerliste_kurs` nicht (keine URLs); Test zählt die Abfragen.

**App-Aufträge (aus dem App-Bericht, Korrektur AQ):**
1. **Neuzuordnung bei Drift.** `erstattung_zuordnen` nimmt bei einem Beleg mit `erstattung_status 'zugeordnet'` (oder echtem Korrekturbeleg) und `driftStatus 'veraltet'` die neue Zuordnung an, unter der `updateTime`-Vorbedingung, mit Audit (`details.drift`), auch zum selben Verkauf (`steuer` wird neu gebaut); Festschreibung der bisherigen und der neuen Wirkung sperrt wie sonst. Ohne Drift bleibt `BEREITS_ZUGEORDNET`. Tests: Drift mit anderem Verkauf, derselbe Verkauf, festgeschriebene bisherige Wirkung.
2. **`periode_id`.** Die Antwort `GESPERRT` trägt `periode_id` auf oberster Ebene (`ust-2026-Q2`, `euer-2026-05`; ust vor euer) für beide Pfade (Wirkung der Rückzahlung und bisherige Wirkung bei Neuzuordnung); die Form passt zum Muster der App.
3. **S6, Altfälle ohne Kennzeichen.** Neues optionales Body-Feld `altfall_bestaetigt` (nur der Wert `true` zählt; andere Typen 400 `ALTFALL_BESTAETIGUNG_UNGUELTIG`). Nur mit dieser ausdrücklichen Bestätigung je Beleg und nur bei Erkennung über die Textregel des Kerns (`kontextSchluessel`: Plattform-Quelle, Eingang, Satz `keine`, Text oder Feld `art`) wird der Beleg wie eine Erstattung behandelt; der Worker schreibt zusätzlich `erstattung: true`, `korrektur_art 'erstattung'` und `datum`; Audit `details.altfall`. Nie automatisch. Vorsichtige Variante bei Zweifel: Belege mit Rückbuchungs-Text (Chargeback, Dispute), mit vorhandener Markierung (`erstattung_status`, `erstattung_grund`, `korrektur_art`), gelöscht oder storniert bleiben `KEINE_ERSTATTUNG` (Rückbuchung: `ZUORDNUNG_ABGELEHNT`, `grund 'altfall_rueckbuchung'`). Tests: ohne Bestätigung nichts, mit Bestätigung Korrekturbeleg und Wächter gültig, Zweifelsfälle, Festschreibung.

### 9.3 Bewusst nicht gebaut

- **AT-N8 (Merker nicht atomar).** KV bietet kein atomares Zählen; das Restfenster bleibt (ein während des Laufs dazugekommener Beleg kann im ungünstigsten Fall seinen Merker verlieren, wenn `put` und `get` auseinanderlaufen). Folge: ein Beleg wartet, bis der nächste Beleg in Fremdwährung des Kontos den Merker neu anlegt. Abhilfe wäre ein regelmäßiger Vollabgleich (Firestore-Abfrage `fremd.status`), das ist ein Betriebsentscheid.
- **Eigener Klärweg für Klarna/Geschenkkarte/`channel_liable`** (AT-M3 zweite Option): braucht einen neuen `fremd.status` im Kern (tabu) und Entscheidung O2; bis dahin heutiges Verhalten.
- **Mehrfach täglicher Nachtrag vom 1. bis 10.** und **Lasttest B15** bleiben Betriebsentscheid bzw. Gate.

### 9.4 Fragen und Aufträge an den App-Agenten

- **Frage S6:** Reicht die vorsichtige Variante (keine Rückbuchungen, keine Belege mit vorhandener Markierung)? Falls Chargeback-Altfälle auch zuordenbar sein sollen, müsste `korrektur_art 'rueckbuchung'` mit dem Rückbuchungs-Hinweis gesetzt werden (Entscheidung).
- **`ALTFAELLE_ZUORDNEBAR` erst nach Opus-Gegenlesung umstellen.** Die App sendet `altfall_bestaetigt: true` erst nach der ausdrücklichen Bestätigung des Nutzers je Beleg (nie für eine ganze Gruppe still). Antwort `KEINE_ERSTATTUNG` heißt für Altfälle „nicht zuordenbar“.
- **GESPERRT:** `periode_id` steht auf oberster Ebene der Antwort (`d.periode_id`), die App liest es dort schon.
- **Neuzuordnung bei Drift** braucht keine neue Anfrageform (gleiche Anfrage wie bisher).
- Shopify-Hinweis (Abschnitt 8.3 Nr. 5) erweitert: Belege mit `channel_liable` oder unbekanntem Gateway bekommen auch mit Freigabe kein `fremd`.

### 9.5 Zahlen

Siehe Abschlussbericht des Auftrags (Läufe auf einer sauberen `git archive HEAD`-Kopie).

## 10. Korrektur nach Gegenlesung AV

Grundlage: `docs/integrationen-analyse/AV-gegenlesung-worker-at-korrektur.md` (Opus, 28.11.2026). Die Tests der Korrektur stehen in `test/integr-2b2-av-korrektur.test.mjs`. Reihenfolge wie immer: Tests zuerst rot (5 von 6 neuen M1-Tests und die M2-Tests rot gegen den Stand `6862dd2`), dann Code. Mit allen Schaltern aus ist das Verhalten unverändert (Rückfalltests und Golden-Dateien grün). Eine Anmerkung zur Git-Historie: Die Änderungen an `regel/kurs-nachtrag.js` (AV-M1) und den Tests dazu sind versehentlich im Commit `d76666d` des Parallel-Agenten B13 gelandet (gemeinsamer Index); der Inhalt ist richtig, nur die Commit-Nachricht passt nicht dazu.

### 10.1 Behoben

- **AV-M1 (Merker der `aus`-Konten).** Entscheidung: Ein Merker eines `aus`-Kontos wird nach `AUS_TAGE` (14 Tage) nur noch entfernt, wenn das Konto **nachweislich keinen vorläufigen Beleg mehr hat**. Das prüft `kursHatVorlaeufige` mit einer Abfrage je Konto (`fremd.status == 'vorlaeufig_kurs_fehlt'`, Seite 5; gelöschte und stornierte Belege zählen nicht; ist die Seite voll, gilt es als "ja"). Bei jedem Fehler der Abfrage bleibt der Merker (im Zweifel nie löschen). Die Abfrage zählt im `verbraucht` des Laufs und bei der Gesamtgrenze. Vor dem Löschen gilt weiter die Zählerprüfung (kam ein Beleg dazu, bleibt der Merker). Der bisherige Schutz "mindestens ein Konto im Lauf war nicht aus" entfällt: Er hatte Lücken (ein `fehler`-Konto hebelte ihn aus) und ist durch die Prüfung je Konto ersetzt; der globale Notaus steigt weiterhin vorher in `kursNachtragCron` aus. Begründung gegen die Alternativen: "nie löschen" ließe die Merker toter Konten für immer in der Rotation (Kosten ohne Nutzen); ein längerer Ablauf löst das Problem nicht, er verschiebt es. Die Prüfung ist genau und billig (eine Unteranfrage nur bei fälligen Löschungen). Folge: `aus`-Konten mit vorläufigen Belegen bleiben vorgemerkt, werden aber bei jedem Besuch nur mit 2 bis 3 Unteranfragen gezählt; sobald das Konto wieder zustimmt, holt der Nachtrag die Belege. Die Proben von Opus (R2: 29 gelöscht, R3: 40 von 40) ergeben jetzt 0 gelöscht. Der alte Test "AT-M2 Notaus-Schutz" legt jetzt vorläufige Belege an (Schutz je Konto statt "alle aus").
- **AV-M2 (Duplikate derselben Erstattung).** Neuer Code `DUPLIKAT_ERSTATTUNG` (409, Feld `grund 'duplikat_erstattung'`), nur Zuordnung, Beleg bleibt unberührt. Zwei Prüfungen: (1) in `korrekturBauen` gegen die früheren Erstattungen **desselben Originals** (gilt auch im Webhook-Weg, dort wird der Beleg als `ohne_bezug` mit `erstattung_grund 'duplikat_erstattung'` markiert, ohne zusätzliche Unteranfrage), (2) in `erstattung_zuordnen` eine Abfrage nach derselben `plattform_ref` bei Belegen mit Bezug zu **irgendeinem** Original. Duplikat heißt: gleiche Referenz und gleiche Art; bei Stripe und Mollie genügt das (die Referenz `re_...` ist die einzelne Erstattung), bei den übrigen Plattformen zusätzlich gleicher Betrag und gleicher Zahltag, weil dort die Referenz die Zahlung bezeichnen kann (Digistore24 und CopeCart: `transaction_id` für Erstattung und Rückbuchung; der bestehende Test S2 deckt das ab). Ohne `plattform_ref` gibt es keine sichere Erkennung (zwei echte Teilerstattungen gleicher Höhe am selben Tag sind möglich); das bleibt der Summenbremse (höchstens Original) überlassen. Tests: A1, A2 (beide Reihenfolgen, anderes Original), Stripe mit abweichendem Betrag und Tag, Digistore24 streng, Webhook-Weg, keine falschen Treffer.
- **AV-M3 (Sperre bei Neuzuordnung nach Drift).** Test: Zuordnung im Mai, Q2 und Mai festgeschrieben, `bezahlt_am` auf Juli geändert (Drift `veraltet`): Neuzuordnung zum selben und zu einem anderen Verkauf ergibt `GESPERRT` mit `periode_id 'ust-2026-Q2'`, die gemeldete Minderung bleibt am `2026-05-12`. Die Mutante "Prüfung der bisherigen Wirkung entfernt" wird erkannt (vorher überlebend).
- **AV-N5 (vier überlebende Mutanten).** `AUS_TAGE` (Tag 13 nicht, Tag 14 ja; auch ein Wert 20 wird erkannt), Verbrauch der `aus`-Konten (genau 63 bei 29 `aus`-Konten mit je 2 und einem arbeitenden mit 5; echte Funktion für `agb` und für fehlendes Feature), AT-N3 (die Prüfung ist nur in der Endgültig-Prüfung erreichbar, dort jetzt getestet: zweiter Lauf schreibt keinen commit, `erkannt_am` bleibt), Zählerprüfung beim Löschen. Eigene Mutantenprobe (`mut-av.py`, 15 Mutanten, dazu die Mutanten der Duplikat-Regel): alle erkannt.

### 10.2 Bewusst nicht gebaut oder nur dokumentiert

- **AV-N1 (Durchsatz unter Last):** Betriebsentscheid mit B15; keine Änderung der Grenzen.
- **AV-N2 (keine gemeinsame Zählung im 03:00-Cron):** dokumentiert im Quelltext (Kommentar bei `GESAMT_JE_LAUF`). Folge bei Überschreitung: `fehler`, atomare commits, nur ausgelassene Arbeit. Eine einfache gemeinsame Zählung bräuchte einen Eingriff in alle Läufe des Crons (auch die von B13); das gehört in B15.
- **AV-N3 (Chargebacks von Digistore24 und CopeCart als "Rückerstattung" ohne "Streit offen"):** nicht unterscheidbar. Der alte Text hieß für beide Fälle "Rückerstattung"; mit Bestätigung werden sie als `korrektur_art 'erstattung'` gebucht. Die Minderung ist gleich, nur der Hinweis fehlt. Keine vorsichtige Lösung im Worker möglich; die App weist im Bestätigungstext darauf hin.
- **AV-N4 (alte Stripe-Erstattungen werden nicht als Altfall erkannt):** Die Textregel des Kerns liest das Feld `name` nicht, der alte `buchungstext` war `re_... / pi_...`. Das ist eine Funktionslücke ohne Risiko (sicher: `KEINE_ERSTATTUNG`), die App erkennt gleich. Eine Erweiterung der Erkennung auf `name` wäre eine Entscheidung (mehr falsche Treffer möglich) und bleibt offen.
- **AV-N6 (v2-Altfälle):** harmlos, die Bestätigung des Nutzers und die Kern-Prüfung bleiben; Angleichung mit der App.

### 10.3 Aufträge an den App-Agenten (AV-M4)

1. Die App sendet `altfall_bestaetigt: true` nur nach ausdrücklicher Bestätigung je Beleg (heute fehlt das Feld; jede Zuordnung käme als `KEINE_ERSTATTUNG` zurück).
2. Die Erkennung der Altfälle (`istAltfallErstattung`) schließt Rückbuchungs-Texte (`chargeback`, `rückbuchung`, `dispute`) und vorhandene Markierungen (`erstattung_status`, `erstattung_grund`, `korrektur_art`) aus und lässt `schema_version 2` weg wie der Worker.
3. Texte für `ZUORDNUNG_ABGELEHNT` mit `grund 'altfall_rueckbuchung'` und neu für `DUPLIKAT_ERSTATTUNG` ("mögliches Duplikat: diese Erstattung ist schon zugeordnet").
4. Bestätigungstext mit Hinweis: bei Digistore24, CopeCart und PayPal kann eine alte "Rückerstattung" in Wahrheit eine Rückbuchung (Streit) gewesen sein (AV-N3).
5. `ALTFAELLE_ZUORDENBAR` erst danach und nach einer Opus-Gegenlesung des App-Teils auf `true`.

### 10.4 Zahlen

Siehe Abschlussbericht des Auftrags.

## 11. Korrektur nach Gegenlesung AY (28.11.2026)

Grundlage: `docs/integrationen-analyse/AY-gegenlesung-b13-und-av.md`, Abschnitt 4 (A-1 bis A-4). Betrifft nur `erstattung_korrektur` an und `fremdwaehrung` an; mit den Schaltern aus bleibt alles byte-gleich zu `bee6c57` (Golden-Tests `integr-2b2-rueckfall*` grün).

**A-1 / AV-M2 Altfälle ohne `plattform_ref`.** `einstufungDuplikat` (`regel/erstattung-korrektur.js`) stuft ein: `sicher` (Stripe, Mollie, PayPal, Shopify: gleiche Referenz und Art), `gleiche_ref` (strenge Plattformen: gleiche Referenz, Art, Betrag und Zahltag), `ohne_ref` (eine der beiden Seiten ohne Referenz, gleiche Art, gleicher Betrag, gleicher Tag; nur gegen frühere Erstattungen desselben Originals). Die Aktion `erstattung_zuordnen` antwortet bei `gleiche_ref` und `ohne_ref` mit **409 `MOEGLICHES_DUPLIKAT`** (Feld `grund: moegliches_duplikat`) und ordnet nur mit **`duplikat_bestaetigt: true`** zu (nur Boolean, sonst 400 `DUPLIKAT_BESTAETIGUNG_UNGUELTIG`). `sicher` bleibt eine harte Ablehnung (`DUPLIKAT_ERSTATTUNG`), auch mit Bestätigung. Webhook und Nachbau (`duplikatModus: 'hart'`): `ohne_ref` wird dort ignoriert, `gleiche_ref` bleibt wie bisher Duplikat (ohne_bezug, `duplikat_erstattung`); der Nutzer löst es dann über die Zuordnung mit Bestätigung. **Berichtigt (BB-N1, Abschnitt 12):** Für PayPal und Shopify ändert sich der Webhook-Weg doch: Dieselbe Refund-ID gilt dort jetzt auch bei abweichendem Betrag oder Tag als Duplikat (`ohne_bezug`, `duplikat_erstattung`), weil beide Plattformen in `REF_JE_ERSTATTUNG` stehen (siehe A-2). Das ist strenger und fachlich richtig, aber eine Änderung gegenüber dem früheren Stand (nur mit `erstattung_korrektur` an). Test mit realistischem Altfall (zwei Belege ohne Referenz, gleicher Betrag, gleicher Tag): zweiter 409, nicht 200.

**A-2 Digistore24/CopeCart.** Zwei echte Teilerstattungen gleicher Höhe am selben Tag zur selben `transaction_id`: nicht mehr hart abgelehnt, sondern Rückfrage; mit `duplikat_bestaetigt` zuordenbar (auch Rückbuchungen). **PayPal und Shopify** sind jetzt in `REF_JE_ERSTATTUNG`: Begründung: ihre Webhooks schreiben als `plattform_ref` die ID der einzelnen Erstattung (PayPal `resource.id` des Refunds, Shopify `refund_<id>`), nicht die der Zahlung. Gleiche Referenz und Art heißt dort dieselbe Erstattung, auch bei abweichendem Tag oder Betrag. SumUp und Ablefy bleiben streng.

**A-3 überlebende Mutanten.** Tests für die Unterscheidung nach Art (Rückbuchung gegen Erstattung mit gleicher Referenz), den Filter über `gutschrift_erteilt` ohne `ursprung_id` und "Seite voll gilt als ja" (`kursHatVorlaeufige`). Alle drei Mutanten fallen jetzt durch.

**A-4.** `kursHatVorlaeufige` sieht auch Erstattungen mit `erstattung_grund = 'kurs_offen'` (zweite Abfrage, nur wenn die erste nichts Brauchbares fand; Budget 2 genügt). Folge: ein aus-Konto ohne vorläufige Belege kostet bei der Löschprüfung jetzt zwei statt einer Unteranfrage (Test angepasst: 10*2 + 10*2 + 5).

**Aufträge an die App.** (1) Auf `MOEGLICHES_DUPLIKAT` einen Bestätigungsdialog zeigen ("Eine Erstattung mit gleichem Betrag am selben Tag ist diesem Verkauf schon zugeordnet. Ist das eine zweite, eigene Erstattung?") und bei Ja denselben Aufruf mit `duplikat_bestaetigt: true` wiederholen (neue `anfrage_id`). (2) `DUPLIKAT_ERSTATTUNG` bleibt eine Ablehnung ohne Ausweg. (3) Vor `ALTFAELLE_ZUORDENBAR = true` zusätzlich AV-M4 und die Opus-Gegenlesung des App-Teils.


## 12. Korrektur nach Gegenlesung BB und BA (28.11.2026)

Grundlage: `docs/integrationen-analyse/BB-gegenlesung-worker-ay-korrektur.md` (BB-M1, BB-M2, BB-N1, BB-N4) und `BA-gegenlesung-app-av-m4.md` (BA-M3 Punkt 2). Mit allen Schaltern aus bleibt alles byte-gleich zu `bee6c57` (Rückfalltests grün). Tests zuerst, vor der Änderung rot (8 rote Tests auf dem Stand davor), danach grün.

**BB-M1 Bestätigung im Audit.** `erstattung_zuordnen` schreibt bei einem tatsächlich übergangenen Duplikatverdacht (`duplikat_bestaetigt: true`, Einstufung `gleiche_ref` oder `ohne_ref`) in `details` des Audit-Eintrags `duplikat_bestaetigt: true` und `duplikat_einstufung`. Beide Prüfungen (über alle Originale: `doppelteErstattungMitRef`; gegen frühere Erstattungen desselben Originals: `korrekturBauen`, neues Rückgabefeld `duplikat_einstufung` nur im Modus `bestaetigt`) tragen bei; der stärkere Befund (`gleiche_ref`) gewinnt. Kein Eintrag, wenn kein Verdacht bestand (auch mit Bestätigung), bei Webhook und Nachbau (Modus `hart`) und ohne Bestätigung. `sicher` bleibt eine Ablehnung ohne Audit-Eintrag.

**BB-M2 Sperre gegen Platzhalter.** `erinnerungLauf` bricht nach der Schalterprüfung und vor jeder weiteren Abfrage ab (`abbruch: 'anbieter_fehlt'`, keine Mail, kein Merker, eine Logzeile ohne Personendaten), wenn in `anbieter` `PLATZHALTER` steht (ohne Rücksicht auf Groß- und Kleinschreibung) oder Name oder Anschrift leer oder keine Zeichenkette sind (`anbieterVollstaendig`). Folge: Solange `ANBIETER` den Platzhalter trägt, geht auch bei eingeschalteten Schaltern keine Erinnerungsmail hinaus. **Pflicht vor dem Einschalten von `bericht_erinnerung`: echte Angaben vom Anwalt in `ANBIETER` (Frage 20).** Testeinstieg: `berichtErinnerungCron(env, anbieter)` (in `worker.js` exportiert, der Cron ruft ohne zweites Argument auf); die Worker-Cron-Tests laufen damit mit erfundenen Angaben, ein Test über `scheduled` mit der Standardkonstante erwartet keine Mail.

**BA-M3 Punkt 2: Notaus für den Altfall-Weg.** Neuer Schalter `erstattung_altfall` (`FEATURE_ERSTATTUNG_ALTFALL`, `regel/gemeinsam.js`; fehlender Name, `aus` oder nicht lesbare Konfig = aus; `config/features` wird nicht geändert). In `erstattung_zuordnen` wird ein Beleg ohne Kennzeichen `erstattung: true` mit `altfall_bestaetigt: true` nur bei eingeschaltetem Schalter angenommen, sonst 503 `VORUEBERGEHEND_ABGESCHALTET` / `FEATURE_AUS` (dieselbe Antwort wie bei ausgeschaltetem `erstattung_korrektur`), nichts geschrieben, kein Audit. Unberührt: Fälle mit Kennzeichen (auch mit `altfall_bestaetigt`), Altfälle ohne Bestätigung (weiter `KEINE_ERSTATTUNG`), schon zugeordnete Altfälle (tragen das Kennzeichen, `bereits_zugeordnet`). Die Alttests (`at`, `az`, `av`) setzen den Schalter in ihrer Konfig auf `an`; neue Tests in `test/integr-2b2-bc-altfall-schalter.test.mjs`.

**BB-N1.** Bericht Abschnitt 11, A-1 berichtigt (siehe dort). **BB-N4.** Test: `ohne_ref` mit gleichem Betrag und anderem Tag (und umgekehrt) ergibt keine Rückfrage; die Mutante "Tag egal" fällt jetzt durch.

**Bewusst nicht:** BB-N2 (Idempotency-Key bei Resend), BB-N3 (Kontingent von Resend prüfen: Runbook), BB-N5 (gleichzeitige Zuordnungen), BB-N6 (Abmeldeseite verweist auf Einstellungen, die es erst mit B12/B14 gibt); `config/features`, `wrangler.toml`, `steuerkern/` unverändert.

**Aufträge an die App.** (1) In der App-Doku den serverseitigen Altfall-Notaus aufnehmen: Altfall-Weg nur bei `ALTFAELLE_ZUORDENBAR = true` **und** Worker-Schalter `erstattung_altfall = an`; die Antwort 503 `FEATURE_AUS` beim Altfall-Senden ist in der App wie ein ausgeschalteter Weg zu behandeln (Hinweis "vorübergehend nicht verfügbar", Liste ohne Altfälle neu laden), kein Wiederholen. (2) Der Lader der App liest `erstattung_altfall` über `aktivFrisch` (fehlt = aus, anders als die übrigen Namen mit Standard an), damit die App den Weg nicht anbietet, solange der Worker ihn sperrt. (3) Einschalt-Reihenfolge getrennt: Worker deployen (Schalter fehlt = aus), App deployen (`ALTFAELLE_ZUORDENBAR` zunächst `false`), danach `erstattung_altfall` im Worker an (ohne Wirkung für Nutzer), dann `ALTFAELLE_ZUORDENBAR = true` mit App-Deploy; Notaus ohne Deploy: `erstattung_altfall` auf `aus`. (4) Der Bestätigungsdialog für `MOEGLICHES_DUPLIKAT` sendet `duplikat_bestaetigt` nie vorbelegt oder automatisch; der Worker protokolliert die Bestätigung jetzt (BB-M1).
