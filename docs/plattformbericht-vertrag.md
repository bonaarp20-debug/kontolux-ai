vertrag_version: 6
sha256_inhalt: c421a5bddb149f52a51d4fcb3922459d296bcfe8dab2c8071faf6ad12a3a91b6
stand: 2026-11-30

# Datenvertrag Bericht-Import (Stufe 3), Version 6

Verbindlich für Worker (Plan, Endpunkt `POST /plattformbericht`) und App (Parser, Oberfläche). Diese Datei liegt mit gleichem Inhalt in beiden Repos (`docs/plattformbericht-vertrag.md`). Sie enthält keinen Code. Änderungen nur mit neuer `vertrag_version` und Notiz an alle laufenden Aufträge (Z Abschnitt 2, B1, Regeln). Version 2 setzt die Gegenlesung `D:AS-gegenlesung-datenvertrag.md` um (Abschnitt 14) und die Entscheidung des Gründers zu Q8 (kein vertragliches Limit, Abschnitt 11). Version 3 setzt die Berichte B5 (Parser) und B6 (Plan-Modul) sowie die Opus-Prüfung Q18/Q28 (Kleinunternehmer mit § 13b-Gebühr, negative § 13b-Position) um; die Liste aller Änderungen steht in Abschnitt 16, die Gegenlesungsnotizen in Abschnitt 14. **Version 4** setzt das Gutachten AX (Grundsatzentscheidung Option B: feste Positivliste der Zusatzspalten statt Negativliste, Abschnitt 4), die Korrektur des Plan-Moduls B6 nach der Gegenlesung AW, die Befunde M-B5-3 bis M-B5-5 und M-B8-1 sowie die kontoweite Einwilligung zur Erinnerungsmail (AY B-M1, B-M2) um; die Liste aller Änderungen steht in Abschnitt 17, die Gegenlesungsnotizen in Abschnitt 14. **Version 5** setzt die Gegenlesung BE (Parser B5 nach Version 4) um: doppelte Rollenköpfe lehnen die Datei ab (BE-M1), der IBAN-Filter im Typ `id` gilt nur für den ganzen Wert mit Prüfziffer (BE-M2), vom Händler belegbare Kennungen verlassen die Positivliste (BE-M3), die deutsche PayPal-Variante prüft Steuer-, Trinkgeld- und Gebührenspalten (BE-M4), dazu die Antworten auf die Fragen des Parsers und fünf Entscheidungen zum Plan-Modul B6 (Abschnitt 18, mit Bedingungen vor dem Freischalten in 4.8). **Version 6** (rückwärtskompatibel zu Version 5: jede gültige Anfrage von Version 5 für Stripe und PayPal bleibt gültig und liefert dieselbe Antwort) nimmt die fünf ungeprüften Berichtsprofile Shopify, Mollie, SumUp, Digistore24 und CopeCart auf (Abschnitt 4.9): Felder `plattform` und `profil_id` der fünf, Prüfstufe `pruefstufe` und Kopfherkunft `kopf_quelle` in der Anfrage, ihre Positivlisten der Zusatzspalten als Vertragsbestandteil, einen eigenen Schalter `bericht_import_ungeprueft` (Standard aus), das Opt-in des Nutzers (`ungeprueft_hinweis_bestaetigt`, Fehler `UNGEPRUEFT_NICHT_BESTAETIGT`), die Kennzeichnung jeder Buchung als zu prüfen und die Prüfspalten für Steuer und Trinkgeld; die Liste der Änderungen steht in Abschnitt 19. Das ist keine Steuer- oder Rechtsberatung.

## 0. Prüfsumme, Kürzel, Kennzeichnung

**Prüfsumme.** Die Kopfzeile `sha256_inhalt` ist die SHA-256 (hex, klein, 64 Zeichen) über den Dateiinhalt **ohne diese eine Zeile** (die Zeile wird samt ihrem Zeilenumbruch entfernt, alle anderen Bytes bleiben unverändert, UTF-8, Zeilenende LF). Prüfung in beiden Repos:

```
grep -v '^sha256_inhalt: ' docs/plattformbericht-vertrag.md | shasum -a 256
```

Das Ergebnis muss dem Wert in der Kopfzeile entsprechen. Beide Kopien müssen bytegleich sein (`shasum -a 256` über die ganze Datei in beiden Repos gibt denselben Wert). Keine andere Zeile darf mit dem Text der Kopfzeile beginnen. Wer die Datei ändert, berechnet die Summe neu, setzt sie ein und hebt bei Regeländerungen `vertrag_version` an. Notizen im Abschnitt 14 (Gegenlesung) ändern nur diesen Abschnitt und die Summe; die Version bleibt dann unverändert. [Annahme]

**Kürzel.**
- `A:` = `/Users/jona/Desktop/integr-wt/Kontolux` (App, Zweig `integrationen`)
- `W:` = `/Users/jona/Desktop/integr-wt/KontoluxWorker` (Worker, Zweig `integrationen`, Stand nach Commit `a12bc18`)
- `D:` = `/Users/jona/Desktop/Kontolux/docs/integrationen-analyse/`
- `T 3.5` = Abschnitt 3.5 in `D:T-stufe3-design.md`; `Z Ä3` = Änderung Ä3 in `D:Z-bauplan-stufe3.md` Abschnitt 1.1; `Z B9` = Auftrag B9 in Z; `X2 Nr. 11` = `D:X2-pruefung-entscheidungen-stufe3.md`; `J2 5(d)` = `D:J2-zeitpunkt-sammelbuchung-kundendaten.md` Frage 5 Teil (d); `J3 10(d)` = `D:J3-fremdwaehrung-erstattung.md` Abschnitt 10(d); `F 1.1` = `D:F-berichts-import.md`; `Y` = `D:Y-bauplan-2b2.md`; `W-API` = `W:docs/integrationen-2b-api.md`; `W-2b2` = `W:docs/stufe2b2-worker-bericht.md`; `AX` = `D:AX-entscheidung-extra-spalten.md` (Gutachten, Option B); `AW` = `D:AW-gegenlesung-stufe3-bausteine.md` (Befunde M-B5-n, M-B8-n, H-/M-/N-B6-n); `AY` = `D:AY-gegenlesung-b13-und-av.md` (B-M1, B-M2); `B5` = `A:docs/stufe3-b5-bericht.md`; `B6` = `W:docs/stufe3-b6-bericht.md` (Nr. = Nummer im Bericht; Abschnitt "Korrektur nach Gegenlesung AW"); `AS`, `AU` wie in Abschnitt 14.

**Kennzeichnung je Zeile** (Spalte "Fundstelle" oder Klammer am Zeilenende):
- Fundstelle in eckigen Klammern: aus dieser Quelle übernommen oder dort selbst gelesen.
- **[Annahme]**: eigene Festlegung dieses Vertrags ohne Beleg. Wird in Abschnitt 13 geführt, wenn sie ein Risiko trägt.
- **[belegt]** (Cloudflare, Firestore): Grenze der Plattform, belegt auf developers.cloudflare.com und firebase.google.com (Abschnitt 11). Der Paid-Plan ist aktiv; "Paid-Annahme" und "Basis"-Spalte (Free als Rückfallebene) gibt es nicht mehr.
- **[technisch]**: Grenze je Aufruf, die der Vertrag selbst setzt; **nicht vertraglich** und keine Kundengrenze (Abschnitt 11).

Bei Unklarheit gilt in diesem Vertrag die vorsichtige Variante (nicht buchen, Zeile unter "Prüfen") und die Frage steht in Abschnitt 13 (Z Gemeinsame Regeln Nr. 9).

---

## 1. Grundbegriffe

| Begriff | Festlegung | Fundstelle |
|---|---|---|
| `plattform` | `stripe` oder `paypal` (Stufe 3); **Version 6:** mit der Freigabe aus Abschnitt 4.9 zusätzlich `shopify`, `mollie`, `sumup`, `digistore24`, `copecart`. Kleinbuchstaben und Ziffern, `^[a-z][a-z0-9]{2,19}$` (Version 5: `^[a-z]{3,20}$`; `digistore24` enthält Ziffern) | [T 3.2, Z 0] |
| `profil_id` | `stripe_payout_itemized` oder `paypal_aktivitaet`; **Version 6:** `shopify_zahlungen`, `mollie_abrechnung`, `sumup_transaktionen`, `digistore24_bericht`, `copecart_bericht` (je Plattform genau ein Profil, Tabelle in 4.9) | [T 3.2, Z B7] |
| `pruefstufe` | **Version 6.** `ungeprueft` (das Profil folgt der Anbieter-Dokumentation, keine echte Datei ist geprüft) oder `geprueft`. Die Tabelle steht im Worker (4.9, Daten); die Anfrage wiederholt sie, eine Abweichung ist `FORM`. Stripe und PayPal: kein Feld nötig (Version 5); `geprueft` ist erlaubt, `ungeprueft` nicht | [Paket 5 Bericht] |
| `kopf_quelle` | **Version 6.** Herkunft der Spaltenköpfe des Profils: `offiziell` (Namen stehen in der Anbieter-Dokumentation), `teils_offiziell`, `dritt` (Drittquelle, nicht selbst gelesen), `vermutet` (keine Quelle). Pflicht bei den fünf neuen Profilen, bei Stripe und PayPal verboten | [Paket 5 Bericht] |
| `profil_version` | ganze Zahl ab 1; jede Änderung an `kopf`, `arten` oder `status_*` eines Profils erhöht sie; eine Änderung der Positivliste der Zusatzspalten **nicht** (dafür `zusatz_version`) | [Z Ä3, B7] |
| `zusatz_version` | ganze Zahl ab 1; Version der Positivliste der Zusatzspalten (Abschnitt 4.2); jede Änderung der Liste erhöht sie. Sie geht **nicht** in `profil_version`, `regel_id`, `import_id` oder `paket_id` ein, damit gemerkte Regeln gültig bleiben | [AX 5.1] |
| `konto_ref` | Kennung des Plattformkontos, `^[a-z0-9_-]{1,32}$`. Stufe 3 kennt ein Konto je Plattform; Standardwert `standard`. Das Modell trägt schon mehrere | [T 3.5/3.6, E-T10 in Z 1.1 Schluss] [Annahme: Standardwert] |
| `tag` | Kalendertag in Europe/Berlin, `JJJJ-MM-TT` | [T 3.5, `berlinDatumAlsString`, `W:worker.js:340`] |
| `monat` | `JJJJ-MM` | [T 3.6 e] |
| Betrag | ganze Zahl in der kleinsten Einheit (1/100), mit Vorzeichen, `|x| <= 10^12` | [T 3.5] [Annahme: Obergrenze] |
| Zeitstempel in Dokumenten | Firestore-Timestamp, vom Worker gesetzt | [T 3.6] |
| Einzelaufruf | Eine Anfrage trägt Zeilen **eines** Berliner Tages (nie über eine Tag- oder Monatsgrenze). Mehr als die Grenze aus Abschnitt 11: Teilaufrufe `teil` von `teile` | [T 3.12 Übertragung, Z Ä2] |

---

## 2. Normalisierte Zeile (App an Worker, Positivliste der Felder je Zeile)

Die App liest die Datei nur im Browser und sendet je Zeile genau diese Felder. Unbekannte Felder: Fehler `SCHLUESSEL_UNBEKANNT` (kein stilles Verwerfen). [T 2 Nr. 1, W-API 6 (Muster Positivliste)]

| Feld | Typ, Regel | Pflicht | Fundstelle |
|---|---|---|---|
| `z` | Zeilenschlüssel: SHA-256 (hex klein, **32 Zeichen**) über `plattform\|konto_ref\|ref\|waehrung\|vorzeichen` (UTF-8, Trenner `\|`). `vorzeichen` = `+`, `-` oder `0` nach `netto_cent` (bei `netto_cent == 0` nach `brutto_cent`, sonst `0`) | ja | [T 3.5] [Annahme: Regel für `vorzeichen`] |
| `ref` | Transaktions-ID der Plattform (Stripe `balance_transaction_id`, PayPal Transaktionscode), `^[A-Za-z0-9_-]{1,64}$` | ja | [T 3.5] |
| `bezug_ref` | Stripe `payment_intent_id`, ersatzweise `charge_id`; PayPal `Zugehöriger Transaktionscode` / `Reference Txn ID`. Gleiche Zeichen wie `ref` | nein | [T 3.5] |
| `auszahlung_ref` | Stripe `automatic_payout_id`; PayPal: Transaktionscode der Abbuchungszeile, wenn bestimmbar. Gleiche Zeichen wie `ref` | nein | [T 3.5] |
| `objekt_ref` | Objekt-ID der Zeile bei der Plattform: Stripe `source_id` (`re_…`, `dp_…`, `ch_…`), PayPal der Transaktionscode der Zeile selbst. **Der Parser setzt `objekt_ref` für jede Zeile, für die es eine Quelle gibt, unabhängig von `art`** (damit eine Regel mit Ziel `erstattung`, Abschnitt 5, greifen kann; AW M-B5-5); die Pflichtprüfung bleibt beim Worker. **Pflicht** bei `erstattung` und `rueckbuchung`, **auch wenn die Art erst durch eine Regel entsteht**: Fehlt es (Stripe: Pflichtspalte im Profil), gilt `moeglicherweise_gedeckt` mit `pruefen: 'OBJEKT_REF_FEHLT'` (der Parser setzt den Code bei Profilart `erstattung` oder `rueckbuchung`, der Worker bei einer Regelzeile). Gleiche Zeichen wie `ref` | bedingt | [AS H2] |
| `saldo_wirkung` | PayPal `Balance Impact` normiert: `debit`, `credit` oder `memo`; Stripe leer | nein | [AS Q24, M4] |
| `art` | Klasse, einer von `verkauf`, `erstattung`, `gebuehr`, `rueckbuchung`, `rueckbuchung_zurueck`, `umrechnung`, `auszahlung`, `auszahlung_zurueck`, `sonstiges` | ja | [T 3.3 Profilfeld `arten`] |
| `art_roh` | normierter Rohwert (Kleinbuchstaben, `[a-z0-9 _./:-]`), höchstens 60 Zeichen | ja | [T 3.5] |
| `zeit_utc` | `JJJJ-MM-TTThh:mm:ssZ` | ja | [T 3.5] |
| `tag` | muss dem Berliner Kalendertag von `zeit_utc` entsprechen; der Worker rechnet nach, Abweichung ist `FORM` | ja | [T 3.5, `berlinDatumAlsString`, `W:worker.js:340`] [Annahme: Nachrechnen] |
| `brutto_cent`, `gebuehr_cent`, `netto_cent` | ganze Zahlen mit Vorzeichen. **Festlegung:** `gebuehr_cent` ist so vorzeichenbehaftet, dass `brutto_cent + gebuehr_cent == netto_cent` gilt (Stripe: `gebuehr_cent = -fee`; PayPal: `Entgelt` wie berichtet, negativ). Der Worker prüft die Gleichung: Verletzung ergibt immer `FORM`; die App sendet solche Zeilen nie (sie stehen in `lokal_pruefen`, Abschnitt 2a; AW M-B5-4). In Währungen ohne genau 2 Nachkommastellen tragen die Beträge die kleinste Einheit der Währung (Abschnitt 2a) | ja | [T 3.3 Summenprobe] [Annahme: Vorzeichenfestlegung] |
| `waehrung` | ISO 4217, `^[A-Z]{3}$` | ja | [T 3.5] |
| `fremd` | `{ waehrung, betrag_cent }` des Kunden (Stripe `customer_facing_*`). Wird **nur** gesetzt, wenn `fremd.waehrung != waehrung` (Stripe füllt `customer_facing_*` auch bei EUR; dann bleibt `fremd` leer) | nein | [T 3.5, AS M2] |
| `land` | `{ code: ^[A-Z]{2}$, quelle: 'kaeufer_paypal' \| 'karte' \| 'adresse' }` | nein | [T 3.5, J2 5(d)] |
| `artikel` | höchstens 80 Zeichen, Wertfilter (Abschnitt 4.3) angewandt; Stripe aus `product_names`, **nicht** aus `description` | nein | [T 3.5] |
| `rechnung_nr` | höchstens 40 Zeichen; E-Mail-Filter angewandt (Treffer: Feld ungültig und leer, Abschnitt 4.3) | nein | [T 3.5] |
| `pruefen` | Code, warum die Zeile unter "Prüfen" steht, `^[A-Z0-9_]{1,40}$`. Bekannte Codes: `ART_UNBEKANNT`, `STATUS_UNBEKANNT`, `STATUS_FEHLT`, `ZEITZONE_UNBEKANNT`, `WAEHRUNG_STELLEN`, `FREMDWAEHRUNG`, `SALDO_ABWEICHUNG`, `WIEDERGUTSCHRIFT`, `UMRECHNUNG`, `ZEILE_MEHRDEUTIG`, `OBJEKT_REF_FEHLT`, `GEBUEHR_RUECKGABE`, `GEBUEHR_MIT_STEUER`, `ZEITRAUM_FESTGESCHRIEBEN`, `REGEL_AUSZAHLUNG_ABGELEHNT`, `REGEL_VORZEICHEN`, `DECKUNG_FEHLT`, `MOEGLICHERWEISE_GEDECKT`, `BETRAG_WEICHT_AB`, `OHNE_SALDOWIRKUNG`, `AUSZAHLUNG_MIT_GEBUEHR`, `ZUSATZBETRAG`, `KORREKTUR_*`; `GEBUEHR_BEI_PRUEFEN` ist nur ein Hinweis, kein Zeilencode (Abschnitt 3). Die Liste ist nicht abschließend. In der **Anfrage** sind nur die sieben Parser-Codes aus Abschnitt 2a zulässig; alle anderen Codes setzt der Worker (`SUMMENPROBE_ZEILE` ist seit Version 4 ein reiner App-Code für `lokal_pruefen`). Nur `ART_UNBEKANNT` darf eine Regel (Abschnitt 5) ändern; `ART_UNBEKANNT` ist nur zusammen mit `art == 'sonstiges'` zulässig, jede andere Kombination ist `FORM` (`feld: 'pruefen'`; AW N-B6-1) | nein | [T 3.4 letzte Zeile, T 3.10] [Annahme: Codeliste] |
| `profil_id` | wie Abschnitt 1 | ja | [Z B1] |
| `profil_version` | wie Abschnitt 1 | ja | [Z B1] |
| `zusatz` | Map **nur** der Zusatzspalten aus der Positivliste des Profils (Abschnitt 4.2). Schlüssel = normierter Kopfname aus der Liste; Wert = Text nach dem Typ der Spalte (`betrag`, `datum`, `id`, `wert`, `text`, Abschnitt 4.1). Leere Zellen und Werte, die nicht zum Typ passen oder einen Wertfilter treffen, werden weggelassen und gezählt (`zusatz_verworfen`). Höchstens **40** Schlüssel je Zeile, Schlüssel höchstens **60** Zeichen. **Ersetzt das Feld `extra` aus Version 3** (ein Aufruf mit `extra` ergibt `SCHLUESSEL_UNBEKANNT`). Eigene `zusatz_version` (Aufrufebene, Abschnitt 7.2) | nein | [AX Option B] [Annahme: Grenzen] |
| `steuer_einbehalt_cent` | ganze Zahl (kleinste Einheit der Währung): Stripe Spalte `withheld_tax` (Profilrolle `steuer_einbehalt`, in der Gebühr einbehaltene Steuer), wie berichtet; fehlt die Spalte oder ist die Zelle leer, fehlt das Feld (gilt als 0). Ein Wert ungleich 0 ergibt `GEBUEHR_MIT_STEUER` (Abschnitt 3). Eigenes Feld statt Zusatzspalte, weil der Plan damit entscheidet und Werte, die die Buchung beeinflussen, nicht in eine Map gehören; PayPal: kein Feld | nein | [AX 6.1, B6 Nr. 4] |
| `saldo_cent` | optional, PayPal `Guthaben`/`Balance` nach der Zeile, ganze Zahl (bei `saldo_wirkung == 'memo'` ändert die Zeile den Saldo nicht, Abschnitt 2a) | nein | [Z B1, T 3.3 PayPal] |

**Nicht Teil der Zeile (nie gelesen, nie übertragen, nie gespeichert):** alle Spalten, die weder Profilrolle noch Zusatzspalte der Positivliste (Abschnitt 4.2) sind. Die App zählt sie nur (Abschnitt 4.5); ihr vollständiger Inhalt steht in der Originaldatei (Abschnitt 6.2). Der Worker lehnt unbekannte Schlüssel ab, statt nachzufiltern (Abschnitt 4.4). [AX Option B]

**Positivliste gilt rekursiv:** auch für alle verschachtelten Objekte (`zeilen[]`, `fremd`, `land`, `original`, `bestaetigungen` und seine Unterobjekte, `bank`, `auszahlungen[]`); jedes unbekannte Feld ergibt `SCHLUESSEL_UNBEKANNT`. `anfrage_id` dient nicht der Entdoppelung (Idempotenz tragen Inhalts-Hash-IDs und der Tagesindex). Die Map `zusatz` ist die einzige Map mit variablen Schlüsseln; ihre Schlüssel prüft der Worker gegen die Positivliste des Profils (Abschnitt 4.4). Schlüssel von `zusatz` dienen nie als Firestore-Feldpfade, sie stehen nur im kanonischen JSONL (Abschnitt 10.2).

**Vom Worker an der gespeicherten Zeile ergänzt** (nicht in der Anfrage erlaubt): `klasse` (`gebucht`, `offen`, `gedeckt`, `fehlt_im_webhook`, `pruefen`, `ohne_buchung`; in den gespeicherten Paketen nur `gebucht`, `gedeckt`, `fehlt_im_webhook`, `pruefen`, `ohne_buchung`, `offen` nur für Rückbuchungen ohne Antwort), `beleg_id` (Beleg, der die Zeile bucht: Einnahme-Sammelbeleg, Korrekturbeleg, bei einer reinen Gebührenzeile der Gebührenbeleg; bei `gedeckt` der deckende Beleg; sonst `null`), `gebuehr_beleg_id` (Beleg, der den Gebührenteil der Zeile bucht, sonst `null`; nötig, weil eine Zeile, zum Beispiel ein gedeckter Verkauf mit gebuchter Gebühr, zwei Belege berührt und `beleg_id` nur einen trägt), `herkunft`. Grund: Prüferexport mit Zuordnung zur Sammelbuchung (J2 5(d) Aufbewahrung: "Prüferexport, CSV je Zeitraum ... Zuordnung zur Sammelbuchung"). [J2 6(d) Prüferexport] [Annahme: Feldnamen]

**Doppelter Schlüssel.** Gleiches `z` und gleiche Werte in `brutto_cent`, `gebuehr_cent`, `netto_cent`, `ref`, `art`, `art_roh`, `zeit_utc`, `pruefen`, `saldo_cent` und `saldo_wirkung`: eine Zeile (Dublette). Alle übrigen Felder (`zusatz`, `artikel`, `rechnung_nr`, `land`, `fremd`) spielen für den Vergleich keine Rolle; es bleibt die Zeile, deren kanonisches JSON (Abschnitt 10.2) bytegenau am kleinsten ist (Reihenfolge ohne Bedeutung). Die App entdoppelt **vor dem Senden** (gezählt als `dubletten`) und bildet `summen_app` über die gesendeten, entdoppelten Zeilen; der Worker entdoppelt zur Sicherheit nochmals (zählt im Protokoll), **bevor** er `summen_app` nachrechnet. `summen_app` wird also nie über Dubletten gebildet. Gleiches `z` mit abweichenden Werten in einem dieser Felder (auch abweichendem `pruefen`, `zeit_utc`, `art_roh`, `saldo_cent`, `saldo_wirkung`, Beträgen): **alle** betroffenen Zeilen erhalten `pruefen: 'ZEILE_MEHRDEUTIG'` und werden nicht gebucht (App und Worker; eine zweite Zeile mit `STATUS_UNBEKANNT` fällt so nicht still weg, AW N-B6-2, N-B5-6). [Annahme, Frage O7; B5 Nr. 6, B6 Nr. 7]

**Reihenfolge ohne Bedeutung, `saldo_vor_cent`.** Die Reihenfolge der Zeilen in `zeilen[]` hat **keine Bedeutung**: weder für Plan, Index und Pakete (Paketzeilen sind nach `z` sortiert) noch für die Saldenkette (Abschnitt 5 Nr. 2). Das optionale Anfragefeld `saldo_vor_cent` (Abschnitt 7.2) liefert je Währung den Saldo vor der zeitlich ersten Zeile des Aufrufs, wie die Vorzeile der Datei ihn nennt (nur PayPal); ohne es bleibt der Anfang einer Saldenkette unbelegt. [B6 Korrektur M-B6-4, AW M-B6-4]

### 2a. Vorgaben des Parsers (B5)

**Zeilen, die keine Vertragszeile sein können (`lokal_pruefen`).** Fehlt einer Zeile ein eindeutiger Zeitpunkt, eine gültige `ref`, ein lesbarer Betrag oder eine lesbare Währung, oder stimmt die Spaltenzahl nicht, oder gilt `brutto_cent + gebuehr_cent != netto_cent` (AW M-B5-4), oder ist ein nicht leerer Wert der Spalte `withheld_tax`, einer Spalte aus `pruefen_wenn_ungleich_null` oder einer Prüfspalte der deutschen PayPal-Variante (Abschnitt 4.2, `pruefspalten_andere_varianten`) kein lesbarer Betrag, oder ist der Wert einer solchen Prüfspalte ungleich 0 (App-Codes `ZEITZONE_UNBEKANNT`, `ZEIT_UNLESBAR`, `DATUM_UNLESBAR`, `REF_UNGUELTIG`, `BETRAG_UNLESBAR`, `WAEHRUNG_UNLESBAR`, `SPALTENZAHL`, `SUMMENPROBE_ZEILE`, `ZUSATZBETRAG_UNGEPRUEFT`), kann sie nicht als Vertragszeile gesendet werden (ein unlesbarer Gebührenbetrag dürfte sonst still wegfallen). Die App sendet sie **nie** (sie steht nur lokal in `lokal_pruefen` mit Zeilennummer, Code und, falls gültig, `ref`), nimmt sie nicht in `summen_app` auf und **blockiert die Buchung** des betroffenen Berliner Tages in der Oberfläche (B14); ist der Tag nicht bestimmbar, blockiert sie die Buchung der ganzen Datei. Ein Monat mit solchen Zeilen wird nicht als `vollstaendig` angeboten (Abschnitt 7.6). Der Worker kennt diese Codes nicht; `ZEITZONE_UNBEKANNT` steht zwar in der Codeliste, kann aber nie in einer gesendeten Zeile stehen. [B5 Nr. 3] [Annahme: Blockade bei nicht bestimmbarem Tag und Monatsmarkierung]

**Parser-Codes und Rangfolge.** Eine gesendete Zeile trägt höchstens **einen** Parser-Code in `pruefen`, in dieser festen Rangfolge (der erste zutreffende gilt): `STATUS_FEHLT`, `STATUS_UNBEKANNT`, `WAEHRUNG_STELLEN`, `SALDO_ABWEICHUNG`, `OBJEKT_REF_FEHLT`, `ZEILE_MEHRDEUTIG`, `ART_UNBEKANNT` (zuletzt, damit eine Regel keinen festen Code übersteuert). Nur diese **sieben** Codes sind in der Anfrage zulässig (Version 3: acht; `SUMMENPROBE_ZEILE` ist nach `lokal_pruefen` gewandert); jeden anderen Code in `pruefen` lehnt der Worker mit `FORM` (`feld: 'pruefen'`) ab. `FREMDWAEHRUNG`, `UMRECHNUNG`, `GEBUEHR_MIT_STEUER`, `ZUSATZBETRAG` und `OBJEKT_REF_FEHLT` bei Regelzeilen setzt der Worker (Abschnitt 3). [B5 Codes, AW M-B5-4]

**Doppelte Rollenköpfe (Version 5, BE-M1).** Kommt der normierte Kopf einer **genutzten Profilrolle** (jede Rolle, die das Profil in dieser Datei erkannt hat: `ref`, `brutto`, `gebuehr`, `netto`, `steuer_einbehalt`, `waehrung`, `saldo`, `status` und alle übrigen) mehr als einmal in der Datei vor, lehnt die App die **ganze Datei** ab (App-Code `KOPF_DOPPELT`, nichts gelesen, nichts gesendet; Hinweis "Eine Pflicht-, Gebühren- oder Steuerspalte kommt in der Datei doppelt vor"). Bisher galt das nur für Spalten aus `pruefen_wenn_ungleich_null`; ein zweites `fee` oder `withheld_tax` wurde still mit dem ersten Vorkommen gelesen und konnte eine Steuer unter den Tisch fallen lassen (Probe BE A5). Spalten, die weder Rolle noch Positivlistenspalte sind, dürfen doppelt vorkommen (sie werden nur als ignoriert gezählt). [BE-M1]

**Summenprobe je Zeile (`SUMMENPROBE_ZEILE`, geändert in Version 4).** Gilt `brutto_cent + gebuehr_cent != netto_cent`, gehört die Zeile nach `lokal_pruefen` (Code `SUMMENPROBE_ZEILE`, mit Zeilennummer und, falls gültig, `ref`): Sie wird **nie gesendet**, steht nicht in `summen_app` und **blockiert den Berliner Tag** wie jede andere lokal geprüfte Zeile (siehe oben; ist der Tag nicht bestimmbar, die Datei). Der Worker prüft die Gleichung bei jeder gesendeten Zeile: Verletzung ergibt **immer** `FORM` (`feld: 'brutto_cent'`, `zeile`), und der Aufruf schreibt nichts; ein Parser-Code `SUMMENPROBE_ZEILE` in der Anfrage ist ebenfalls `FORM`. Grund: Eine gesendete verletzte Zeile hätte sonst den ganzen Tag beim Worker abgelehnt (AW M-B5-4). [B5 Nr. 2, AW M-B5-4]

**Status (PayPal).** Nur `Status = completed` ist buchbar. `pending` und `voided` lässt die App aus: nicht gesendet, nicht in `summen_app`, gezählt als `ausgelassen.status_nicht_gebucht` und in der Vorschau sichtbar; sie blockieren den Tag nicht, weil dieselbe Transaktion in einer späteren Datei mit anderem Status wiederkommt. `refunded` und jeder andere Wert (auch jeder deutsche) ergibt `STATUS_UNBEKANNT`, eine fehlende Spalte `STATUS_FEHLT`. Stripe-Berichte haben keine Statusspalte. Wie sich ausgelassene Zeilen auf die Saldenkette auswirken, zeigt erst die echte Datei (Frage O14). [B5 Nr. 5] [Annahme: belegt ist nur `completed`]

**Land (Rangfolge).** Stripe: `customer_address_country` (`quelle: 'adresse'`) vor `card_country` (`'karte'`). PayPal: `Transaction Buyer Country Code` (`'kaeufer_paypal'`) vor `Country Code` (`'adresse'`). Ohne Treffer fehlt `land`. [B5 Nr. 4] [Annahme, Frage O17]

**Saldoprobe, Memo-Zeilen (Version 4, AW M-B5-3).** Die Saldoprobe der App (Saldo der Zeile = Saldo der Vorzeile + Betrag, `SALDO_ABWEICHUNG`) nimmt bei `saldo_wirkung == 'memo'` den Betrag 0: Eine Memo-Zeile ändert den Saldo nicht und wird bei unverändertem Saldo nie `SALDO_ABWEICHUNG` (der Code wäre fest, würde die Dateiprobe des ganzen Aufrufs rot machen und jede Regel `auszahlung` und `ohne_wirkung` sperren). Der Worker rechnet gleich (Abschnitt 5 Nr. 2).

**Steuereinbehalt und Zusatzbeträge (Version 4).** Stripe `withheld_tax` (Profilrolle `steuer_einbehalt`) wird als ganze Zahl in der kleinsten Einheit der Währung nach `steuer_einbehalt_cent` gelesen (leer: Feld fehlt). Die Zusatzspalten aus `pruefen_wenn_ungleich_null` (PayPal englisch, Abschnitt 4.2) liest die App als `betrag`; ob sie ungleich 0 sind, entscheidet der Worker (Abschnitt 3). **Deutsche PayPal-Variante (Version 5, BE-M4):** Sie hat keine Zusatzspalten und überträgt nichts aus diesen Spalten; die App liest aber die Köpfe aus `pruefspalten_andere_varianten.de` (Abschnitt 4.2) als reine **Prüfspalten**: Ist ihr Wert ungleich 0, kommt die Zeile nach `lokal_pruefen` (Code `ZUSATZBETRAG_UNGEPRUEFT`, nie gesendet, der Berliner Tag ist blockiert), ist er nicht lesbar `BETRAG_UNLESBAR`; 0 und leer lassen die Zeile unberührt. Grund: Dort fehlte sonst die Prüfung `ZUSATZBETRAG` (Abschnitt 3), und eine Umsatzsteuer oder ein Trinkgeld ungleich 0 fiele still weg. Die Köpfe sind vorläufig (unbelegt, O2, O26); die Variante bleibt bis zu den Bedingungen in 4.8 gesperrt. [BE-M4, AX 5.2, 6.1]

**Währungen ohne genau 2 Nachkommastellen.** `brutto_cent`, `gebuehr_cent`, `netto_cent`, `saldo_cent` und `fremd.betrag_cent` tragen die **kleinste Einheit der Währung** (JPY: ganze Yen, KWD: Fils), nicht 1/100. Jede Zeile in einer solchen Währung (Tabelle der App `plattformbericht-betrag.js`; Stripe rechnet HUF und TWD abweichend, sie zählen ebenfalls) trägt `pruefen: 'WAEHRUNG_STELLEN'`; sie wird nie gebucht, nie als 1/100 gelesen, und keine Regel ändert den Code. Der Worker führt dieselbe Tabelle als Daten (ein Test vergleicht beide) und setzt `WAEHRUNG_STELLEN` selbst, wenn eine Zeile den Code nicht trägt. **Version 5 (B6 Frage 8):** Das geschieht in der **Formprüfung des Endpunkts** (Abschnitt 7.1 Schritt 5, B9) **vor** dem Plan; der Plan setzt den Code nicht selbst. Eine Zeile in einer solchen Währung ohne den Code, die den Plan doch erreicht, endet dort als `FREMDWAEHRUNG` (nie gebucht, also sicher). Hat `customer_facing_currency` (Stripe) nicht 2 Stellen, bleibt `fremd` leer und die Zeile ist `WAEHRUNG_STELLEN`. [B5 Nr. 10]

**Weitere Parser-Festlegungen.** `artikel` nur bei `art == 'verkauf'` (T 3.5). `rechnung_nr` mit E-Mail-Treffer oder über 40 Zeichen: Feld weggelassen (nicht gekürzt). Ein leerer `art_roh` wird `leer`. [B5 Nr. 12]

**Kennung der Lücke beim Entdoppeln (Version 5, BE-N2).** Trug eine beim Entdoppeln entfernte Zeile die Kennung "davor fehlt eine nicht lesbare Zeile" (Lücke), geht sie auf die überlebende Zeile der Gruppe über; die Saldoprobe prüft nie über eine Lücke hinweg. [BE-N2]

### 2b. Mehrteilige Dateien (B7, AW M-B8-1)

Das Zusammenführen mehrteiliger PayPal-Berichte (mehrere CSV-Teile in einer ZIP, die B8 liest) ist bisher keinem Baustein zugewiesen (weder B5 noch B8 tun es; B8-Bericht, offene Punkte Nr. 5). **Zuständig ist B7** (Dateiaufnahme und Profile); B14 ruft es auf. [AW M-B8-1]
- **Reihenfolge der Teile:** nach Dateiname sortiert, Ziffernfolgen als Zahl (`teil2` vor `teil10`). Mac-Metadaten (`__MACOSX/`, `._…`) sind keine Teile (B14 überspringt sie). [Annahme]
- **Kopfzeilen:** Alle Teile müssen dieselbe normierte Kopfzeile (gleiche Spaltenfolge), dasselbe Trennzeichen und dieselbe Profilvariante haben, sonst wird die **ganze Eingabe** abgelehnt (App-Code `TEILE_KOPF_UNGLEICH`, nichts gesendet).
- **Zusammenführen vor dem Entdoppeln:** Die Zeilen aller Teile werden zu einer Folge vereinigt und **dann** nach Abschnitt 2 ("Doppelter Schlüssel") entdoppelt, damit eine Dublette über eine Teilgrenze erkannt wird. Abnahmetest (Z B8): drei Teile mit einer Dublette über die Grenze. Zeilennummern in `lokal_pruefen` tragen zusätzlich die Teilnummer.
- **Summen:** `summen_app` wird je Tagesaufruf **nach** dem Zusammenführen und Entdoppeln gebildet (nie je Teil, nie je Datei; AW Hinweis B9). Die Saldoprobe (2a) läuft über die zusammengeführte Folge; `saldo_vor_cent` stammt aus der Vorzeile der Datei.
- **Hash:** `datei_sha256` ist der SHA-256 der **unveränderten Eingabe**; ist die Eingabe eine ZIP, der Hash der ZIP-Bytes (gleich `original_sha256`, AW Hinweis B9). `teil` und `teile` (Abschnitt 7.2) bezeichnen Aufrufe, nicht Dateiteile.
- **Einzeln ausgewählte Teile ohne ZIP** werden **nicht** angenommen (App-Code `TEILE_EINZELN`, Hinweis: zuerst zu einer ZIP packen): Es gäbe keinen eindeutigen `datei_sha256` und kein Archiv nach B8 (Frage O22). [Annahme, vorsichtige Variante]

---

## 3. Klassen (Zeilenart, Betriebsart `hybrid`)

**Beträge (Festlegung Version 2, H4, M11).** Bruttoprinzip: Einnahmen und Erstattungen laufen **brutto**, die Gebühr wird nie mit ihnen verrechnet.
- **Einnahme-Sammelbeleg** = Σ `brutto_cent` der `fehlt_im_webhook`-Zeilen des Tages (nie netto).
- **Korrekturbeleg** (Erstattung, Rückbuchung): `cent = |brutto_cent|`. Ein Gebührenanteil der Zeile (zum Beispiel PayPal `Entgelt > 0` bei Rückzahlung) geht **nicht** in den Korrekturbeleg, sondern in die Gebühren.
- **Gebührenbetrag einer Zeile** (`gebuehr_betrag_cent`): bei `art == 'gebuehr'` gleich `−netto_cent`, sonst `−gebuehr_cent`. Positiv = Gebühr, negativ = Gebührenrückgabe (zum Beispiel Stripe-Streitgebühr bei gewonnenem Streit, anteilige PayPal-Rückgabe). Reine Gebührenzeilen (Stripe `reporting_category = fee`, PayPal-Gebührenzeilen) haben `brutto_cent < 0`, `gebuehr_cent = 0` und `netto_cent < 0`.
- **Gebührenrückgaben (Q28 = nein, Version 3).** Der Kern nimmt keine negative § 13b-Position an (Abschnitt 8, Abschnitt 13.2 Q28). Hat eine Zeile einen Gebührenbetrag < 0 (Gebührenrückgabe), kommt die **ganze Zeile** unter "Prüfen" (`pruefen: 'GEBUEHR_RUECKGABE'`, Index `p`): keine Teilbuchung, auch nicht ihr Verkaufs- oder Erstattungsteil, weil der Index keinen Status "Hauptteil gebucht, Gebühr Prüfen" kennt und eine Teilbuchung beim nächsten Aufruf doppelt gebucht würde. Das gilt auch für eine PayPal-Erstattung mit Entgelt-Rückgabe. Es gibt keinen Rückgabebeleg (`gebuehr_art: 'rueckgabe'` bleibt reserviert, Abschnitt 8). Je Tag und Steuerschlüssel werden nur Gebühren (Betrag > 0) summiert: ein Gebührenbeleg (`gebuehr_art` `transaktion`, `sonstige` oder `streit`).
- Zuordnung von `gebuehr_art` je Zeile nach `arten` des Profils: Gebührenanteil einer Zahlungs- oder Erstattungszeile `transaktion`; reine Gebührenzeile `sonstige`; Gebührenanteil oder Gebührenzeile mit `art_roh` für Streit/Chargeback/Dispute `streit` (nicht `reversal` allein: `partial_capture_reversal` ist keine Streitgebühr, AW N-B6-4); ein negativer Betrag steht unter "Prüfen" (vorige Aufzählung). [Annahme]
- Hat die Zeile `steuer_einbehalt_cent != 0` (Stripe, in der Gebühr einbehaltene Steuer; seit Version 4 ein eigenes Zeilenfeld statt eines Schlüssels in `extra`, Abschnitt 2), kommt die **ganze Zeile** unter "Prüfen" (`pruefen: 'GEBUEHR_MIT_STEUER'`, Index `p`, keine Teilbuchung), weil `RC_13B_EU` dann nicht passt. [Annahme]
- **PayPal-Betragsspalten (Version 4, AX 5.2; Version 5: nur englische Variante, die deutsche prüft die App selbst, Abschnitt 2a).** Die Zusatzspalten `campaign fee`, `credit transactional fee`, `installment fee`, `sales tax` und `tip` (`pruefen_wenn_ungleich_null`, Abschnitt 4.2) sind Gebühren oder Steuern, die nicht in `gebuehr_cent` stehen. Ist eine davon ungleich 0, kommt die **ganze Zeile** unter "Prüfen" (`pruefen: 'ZUSATZBETRAG'`, Index `p`, keine Teilbuchung), bis B7 mit einer echten Datei und der Steuerberater die Wirkung klären (Frage O20). Der Worker setzt den Code aus `zusatz` (kein Parser-Code). Ein Parser-Code und `GEBUEHR_MIT_STEUER` gehen vor; nach einer Regel für `ART_UNBEKANNT` gilt `ZUSATZBETRAG`; an der Zeile steht immer nur ein Code. Grund: Sonst fehlte der Gebührenanteil still als Betriebsausgabe.
- **Gebühr bei Zeilen unter "Prüfen" (Version 4, AW M-B6-5): Hinweis `GEBUEHR_BEI_PRUEFEN`, keine Teilbuchung.** Eine Zeile unter "Prüfen" wird weiterhin **nie teilweise** gebucht (einzige Ausnahme `f`: `FREMDWAEHRUNG` bei EUR-Zeile mit `fremd`). Damit der Gebührenteil nicht unbemerkt fehlt, meldet der Worker in `vorschau` und `buchen` `hinweise[]`: je Kombination aus Prüfen-Code und Währung `{ code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code, waehrung, anzahl, summe_cent }`, mit `summe_cent` = Σ Gebührenbetrag > 0 (Definition oben; bei `sonstiges` `−gebuehr_cent`) der Zeilen mit Index `p` oder `w` (nicht `f`; Zeilen mit Gebührenrückgabe zählen nicht). Zeilen eines **festgeschriebenen Tages** (`ZEITRAUM_FESTGESCHRIEBEN`) zählen **nicht** (Version 5, B6 Frage 3: `FESTGESCHRIEBEN` und `belege_geplant` melden den Fall schon; sonst stünde jede Gebühr des Tages im Hinweis). Der Hinweis ist **kein Fehler**: Er ändert weder `buchbar` noch den Protokollstatus; die App zeigt ihn deutlich ("Gebühren in Höhe von … sind noch nicht als Ausgabe gebucht, weil Zeilen unter Prüfen stehen; sie fehlen bis zur Klärung als Betriebsausgabe"). **Begründung der vorsichtigen Variante** (statt Status `f` für `MOEGLICHERWEISE_GEDECKT`, `BETRAG_WEICHT_AB`, `OBJEKT_REF_FEHLT`, `DECKUNG_FEHLT`, `KORREKTUR_*`): (1) Eine Zeile wird nie halb gebucht; ein weiterer Teilstatus erhöht das Risiko einer Doppelbuchung beim nächsten Aufruf. (2) Bei `MOEGLICHERWEISE_GEDECKT` und `BETRAG_WEICHT_AB` kann die Gebühr schon anders erfasst sein (Webhook, von Hand); eine Doppelbuchung einer § 13b-Gebühr (Kz 46/47) wöge steuerlich schwerer als eine zeitweise fehlende Ausgabe. (3) Bei `OBJEKT_REF_FEHLT`, `KORREKTUR_*` ist unklar, ob die Zeile Verkauf, Erstattung oder Streit ist, damit auch die `gebuehr_art`. (4) Eine spätere Nachbuchung verschiebt Betriebsausgabe und § 13b-Steuer in einen anderen Zeitraum; ob das zulässig ist, ist eine steuerliche Frage **für den Steuerberater** (Frage O18). [AW M-B6-5, B6 Prüfung]

| `art` | Prüfung im Worker | Ergebnis (`klasse`) | Buchung | Fundstelle |
|---|---|---|---|---|
| `verkauf` | `deckung` Verkauf (Abschnitt 9.1) | `gedeckt` | keine (der Gebührenanteil der Zeile läuft getrennt über die Gebühren) | [T 3.4] |
| `verkauf` | nicht gedeckt | `fehlt_im_webhook` | Einnahme-Sammelbeleg je Tag (Σ `brutto_cent`), **nur** mit `bestaetigungen.einnahme_fehlt = true`; Steuerfall immer `UNBEKANNT`, Satz offen | [T 3.4, T 3.9, E-T7 in Z 1.1 Schluss] |
| Zeile mit Gebührenbetrag `!= 0` (auch `art == 'gebuehr'`) | Steuerart bestätigt? Altbestand `stripe_fee_<ref>` vorhanden (Abschnitt 9.1 Weg G)? | Gebührenbeleg (Abschnitt 8); bei Altbestand Gebühr `gedeckt`; Gebührenbetrag < 0: ganze Zeile `pruefen: 'GEBUEHR_RUECKGABE'` | nur mit bestätigter Steuerart, sonst `gebuehren_offen` | [T 3.8, Z Ä3] |
| `erstattung` | `deckung` Erstattung (Abschnitt 9.1, über `objekt_ref`, nicht über das Original) | `gedeckt` | keine | [T 3.4] |
| `erstattung` | nicht gedeckt | `offen` bis `bestaetigungen.erstattung_tag = true`, dann Korrekturbeleg (Abschnitt 9) | nach Bestätigung je Tag | [T 3.4, T 3.9, Z Ä3] |
| `rueckbuchung` | wie `erstattung`, dazu Frage "bestritten" | Korrekturbeleg `rueckbuchung`; bei `bestritten: null` bleibt `s: 'o'` (Abschnitt 10.3) | siehe Abschnitt 9 | [Z Ä11, X2 Nr. 15] |
| `rueckbuchung_zurueck` | Wiedergutschrift | **Prüfen**, `pruefen: 'WIEDERGUTSCHRIFT'`, Index `s: 'w'` | **keine** in Version 3 (Abschnitt 12 Nr. 3). Eine offene `WIEDERGUTSCHRIFT` verhindert `monat_vollstaendig: true` für ihren Monat (Abschnitt 7.6) und steht in der Festschreibungsvorschau als offener Punkt | [W-API 2.2, Y 3.1 Schluss] |
| `umrechnung`, Zeile mit `waehrung != 'EUR'` | – | **Prüfen**, `pruefen: 'UMRECHNUNG'` bzw. `'FREMDWAEHRUNG'`, **vollständig** (auch ihre Gebühr) | keine in Version 3 (Abschnitt 12 Nr. 5) | [T 3.10 "Vor 2b"] |
| Zeile mit `waehrung == 'EUR'` und `fremd` (nur gesetzt, wenn `fremd.waehrung != waehrung`, Abschnitt 2) | – | Verkaufs- oder Erstattungsteil **Prüfen** (`pruefen: 'FREMDWAEHRUNG'`), Index `s: 'f'` | **Gebührenteil wird gebucht** (der Kern nimmt die Gebühr nicht in die Kursdifferenz, Y V3/K6; kein Doppelzählen); der Verkaufs-/Erstattungsteil keine | [T 3.10, Y V3/K6, AS 3.4] |
| `auszahlung`, `auszahlung_zurueck` | – | `ohne_buchung` | nur Auszahlungsdatensatz (Abschnitt 10.4), keine Einnahme | [T 3.4, `A:regel/plattform-klaerung-daten.js:20-21` laut T] |
| Zeile ohne Saldowirkung (`saldo_wirkung == 'memo'`, oder alle drei Beträge 0) | Regel mit Ziel `ohne_wirkung` (Abschnitt 5) | `ohne_buchung` | keine | [AS M4] |
| `sonstiges`, unbekannte Art | – | `pruefen`, `pruefen: 'ART_UNBEKANNT'` (die **einzige** Klasse, die Regeln aus Abschnitt 5 zuordnen dürfen) | keine | [T 3.4, T 3.10] |
| unbekannter Status, Zeitzone unbekannt, Währung mit Nachkommastellen != 2, mehrdeutige Zeile, Saldoabweichung | – | `pruefen` mit `STATUS_UNBEKANNT`, `STATUS_FEHLT`, `ZEITZONE_UNBEKANNT`, `WAEHRUNG_STELLEN`, `ZEILE_MEHRDEUTIG`, `SALDO_ABWEICHUNG` | keine; **feste Codes, keine Regel ändert sie** | [T 3.4, T 3.10, AS H3] |
| Zeile, deren Deckung unsicher ist (`moeglicherweise_gedeckt`, `betrag_weicht_ab`) oder zu der kein Deckungsergebnis übergeben wurde | – | `pruefen` mit `MOEGLICHERWEISE_GEDECKT`, `BETRAG_WEICHT_AB`, `DECKUNG_FEHLT` (vorsichtig) | keine; feste Codes | [B6 Nr. 8, Abschnitt 9.1] |
| Zeile mit Buchungsart (`verkauf`, `erstattung`, `gebuehr`, …) ohne Saldowirkung (`memo` oder alle Beträge 0) und ohne Regel `ohne_wirkung` | – | `pruefen: 'OHNE_SALDOWIRKUNG'` | keine; fester Code | [B6 Nr. 8, AS M4] |
| `auszahlung`, `auszahlung_zurueck` mit Gebührenbetrag `!= 0` | – | `pruefen: 'AUSZAHLUNG_MIT_GEBUEHR'` (vorsichtig: ein Gebührenanteil an der Auszahlung ist nicht vorgesehen) | keine; fester Code | [B6 Nr. 8] |
| Zeile mit Zusatzbetrag (`campaign fee`, `credit transactional fee`, `installment fee`, `sales tax`, `tip`) ungleich 0 | – | `pruefen: 'ZUSATZBETRAG'` (vorsichtig, bis O20 geklärt) | keine; fester Code | [AX 5.2] |
| Zeile eines festgeschriebenen Tages | Festschreibung prüfen (Abschnitt 7.3) | `pruefen`, `pruefen: 'ZEITRAUM_FESTGESCHRIEBEN'` | keine; Weg siehe Abschnitt 7.3 | [AS M12] |

**Regeln wirken nur auf `ART_UNBEKANNT` (H3).** Die "Prüfen"-Regeln (Abschnitt 5) ordnen ausschließlich Zeilen mit `pruefen == 'ART_UNBEKANNT'` einer Klasse zu. Alle anderen Codes (`STATUS_*`, `ZEITZONE_UNBEKANNT`, `WAEHRUNG_STELLEN`, `FREMDWAEHRUNG`, `UMRECHNUNG`, `WIEDERGUTSCHRIFT`, `SUMMENPROBE_ZEILE`, `SALDO_ABWEICHUNG`, `ZEILE_MEHRDEUTIG`, `REGEL_*`, `KORREKTUR_*`, `GEBUEHR_*`, `OBJEKT_REF_FEHLT`, `ZEITRAUM_FESTGESCHRIEBEN`, `DECKUNG_FEHLT`, `MOEGLICHERWEISE_GEDECKT`, `BETRAG_WEICHT_AB`, `OHNE_SALDOWIRKUNG`, `AUSZAHLUNG_MIT_GEBUEHR`, `ZUSATZBETRAG`) sind fest.

---

## 4. Positivliste der Zusatzspalten (`zusatz_version: 1`) und Negativliste (`negativliste_version: 5`)

Neu in Version 4 (Entscheidung nach dem Gutachten AX, Option B). Version 1 bis 3 speicherten alle Spalten außer denen einer Negativliste (Feld `extra`); AW M-B5-1 zeigte, dass eine Verbotsliste unbekannten Köpfen hinterherläuft (43 von 63 erfundenen, realistischen Köpfen kamen samt Wert durch). Das ist eine Eigenschaft der Methode, kein einmal behebbarer Fehler.

### 4.1 Grundsatz, Normierung, Typen

**Grundsatz.** Aus einem Plattformbericht werden **nur** gespeichert: (a) die Spalten, die das Profil als Rolle benennt (sie werden Felder der Zeile, Abschnitt 2), und (b) die Zusatzspalten der Positivliste des Profils (4.2, Feld `zusatz`). **Alle anderen Spalten werden nicht gelesen, nicht übertragen und nicht gespeichert; die App zählt sie nur** (4.5). Ihr vollständiger Inhalt steht allein in der Originaldatei (Pflichtwahl, Abschnitt 6.2); die Aufbewahrung trägt das Original, nicht die gespeicherten Zeilen. Das ersetzt "Gespeichert werden alle Spalten außer denen der Negativliste" (Z Ä5, X2 Nr. 11); die Pflichtwahl aus X2 Nr. 11 bleibt. Gründe (AX 5.1): (1) `extra` erfüllte keine Aufbewahrungspflicht, schuf aber unveränderbare, signierte Pakete mit möglichen Personenwerten; (2) nur eine Positivliste macht die Zusage zur Datenminimierung beweisbar (Art. 25 Abs. 2 DSGVO, Datenschutz durch Voreinstellung); (3) der Fehler dreht sich um: Eine neue Anbieterspalte fehlt höchstens, bis sie bewusst aufgenommen wird, statt still durchzurutschen. Das ist keine Rechtsberatung (Fragen O23, O24).

**Normierung und Abgleich.** Der Kopf jeder Spalte wird normiert: zuerst Unicode NFKC und Entfernen der Formatzeichen (`\p{Cf}`, auch Nullbreite), dann `normKopf` (`A:kontoauszug.js:1205-1208`: klein, ä/ö/ü/ß ersetzt, Klammerzusätze `(…)` und `*` entfernt, Leerraum zusammengefasst und am Rand entfernt; Beispiel `Payflow Transaction ID (PNREF)` wird `payflow transaction id`). Der Abgleich mit der Positivliste ist ein **exakter Vergleich** des normierten Kopfes mit den Schlüsseln der Liste: kein Muster, kein Teiltreffer. [AW N-B5-3] Die Schlüssel der Liste sind selbst normiert. Eine Profilrolle hat Vorrang; Rollen und Positivliste sind überschneidungsfrei (Test, 4.6). Kommt ein normierter Kopf einer Positivlistenspalte in der Datei mehrfach vor, wird **keines** der Vorkommen gelesen (alle zählen als ignoriert); gehört er zu `pruefen_wenn_ungleich_null` oder zu den Prüfspalten (4.2), ist es eine Gebühren- oder Steuerspalte, und die **ganze Datei** wird abgelehnt (`KOPF_DOPPELT`). Dasselbe gilt für den normierten Kopf jeder **genutzten Profilrolle** (Abschnitt 2a, BE-M1). [Annahme]

**Typen** (JSON in 4.2, `typen`). Eine leere Zelle ergibt kein Feld. Ein Wert, der nicht zum Typ passt oder einen Wertfilter trifft, wird weggelassen und gezählt (`zusatz_verworfen`, 4.5); nur beim Typ `text` wird ein Filtertreffer durch `[entfernt]` ersetzt. Vor dem Typ werden Steuerzeichen (`\p{Cc}`, auch Zeilenumbrüche) durch ein Leerzeichen ersetzt und Randleerzeichen entfernt.
- `betrag`: Dezimalzahl als **Text** mit Punkt, höchstens 12 Vorkommastellen und 10 Nachkommastellen (Version 5, BE-N3: Kurse wie Stripe `exchange_rate` haben oft mehr als 6; nie gerundet, nie Gleitkomma; die App wendet Dezimal- und Tausenderzeichen des Profils an). Keine Wertfilter (die Form ist streng).
- `datum`: `JJJJ-MM-TT` oder `JJJJ-MM-TT hh:mm:ss` (auch `T`), von der App aus der Datumsfamilie des Profils umgeschrieben, **ohne** Zeitzonenumrechnung (Zeitzone des Anbieters unbelegt, Frage O19). Keine Wertfilter.
- `id`: `^[A-Za-z0-9_.:-]{1,64}$`; **nur von der Plattform vergebene Kennungen** (Transaktions-, Beleg-, Rechnungs-, Abonnement- und Konto-IDs der Plattform). Kennungen, die der Händler oder ein Partner selbst belegt (PayPal `Item ID`, `Payment Tracking ID`, `Original Invoice ID`, Stripe `order_id` und vergleichbare), können Namen tragen (`Erika_Mustermann`) und stehen **nicht** in der Liste (BE-M3); sie kommen erst mit einer echten Datei und einem dazu passenden AVV-Text (4.8) in die Liste. Wertfilter: E-Mail (Teilfolge) und IBAN **nur als ganzer Wert und nur mit bestandener Prüfziffer mod 97** (`regex_iban_ganz`, `iban_pruefziffer`, 4.3): Zufällige Stripe-IDs enthalten in etwa jedem fünften Fall eine Folge, die wie ein IBAN-Anfang aussieht (BE-M2); ein Ziffern- oder Kartengruppenfilter träfe echte Plattform-IDs, zum Beispiel PayPal-Belegnummern. [Annahme]
- `wert`: fester, kurzer Wert aus `[A-Za-z0-9 _./-]`, höchstens 40 Zeichen; alle Wertfilter (die IBAN als Teilfolge, ohne Prüfziffer: lieber ein Fehltreffer zu viel als ein Durchrutschen; BE-M2 Vorschlag 2 bewusst nicht übernommen, Datenschutz-Linie AX).
- `text`: kurzer Händlertext, höchstens 80 Zeichen (Kürzung auf 79 Zeichen plus `…`); alle Wertfilter (4.3). Hier können Personenangaben verbleiben (4.7).

Höchstens **40** Schlüssel je Zeile, Schlüssel höchstens 60 Zeichen. Eine neue Spalte kommt nur durch eine neue `zusatz_version` in die Liste (nach Prüfung gegen eine echte Datei und gegen die Negativliste); sie ändert `profil_version`, `regel_id` und `import_id` **nicht** und plant bereits gebuchte Zeilen nicht neu.

### 4.2 Positivliste je Profil (Daten, nicht Code)

Startfassung aus der Anbieter-Dokumentation (Stripe `payout_reconciliation.itemized.6/.7`, https://docs.stripe.com/reports/report-types/payout-reconciliation; PayPal Activity Download, https://developer.paypal.com/reports/activity-download; beide durch AX am 28.11.2026 abgerufen; die Einstufung "harmlos" ist AX' Bewertung). Stripe 29, PayPal 32 Spalten (Version 4: 30 und 35; Version 5 nimmt die vom Händler oder Partner belegbaren Kennungen Stripe `order_id` und PayPal `Item ID`, `Payment Tracking ID`, `Original Invoice ID` heraus, BE-M3). **Vor B7 gegen echte Dateien prüfen** (Frage O19). Stripe `withheld_tax` steht **nicht** hier, sondern ist als Profilrolle das Zeilenfeld `steuer_einbehalt_cent` (Abschnitt 2). `nur_variante` nennt die Profilvariante der App, in der die Spalten gelesen werden: Die **deutsche PayPal-Variante hat keine Zusatzspalten**, bis eine echte Datei die Köpfe belegt (B20); das ist die sichere Voreinstellung. `pruefspalten_andere_varianten` (Version 5, BE-M4) nennt je Variante ohne Zusatzspalten die normierten Köpfe, die die App nur **prüft** (Wert ungleich 0 oder nicht lesbar: Zeile `lokal_pruefen`, Abschnitt 2a), aber nie überträgt; sie zählen als `ignoriert`. Die Liste für `de` ist vorläufig und bewusst weit: die fünf englischen Köpfe (für eine Datei mit englischen Köpfen im deutschen Profil) und die erwarteten deutschen Entsprechungen von Umsatzsteuer, Trinkgeld, Kampagnen-, Raten- und Kreditgebühr (Abschnitt 4.8). `pruefen_wenn_ungleich_null`: Zeilen mit einem Wert ungleich 0 in einer dieser Spalten kommen unter "Prüfen" (`ZUSATZBETRAG`, Abschnitt 3).

**Ausdrücklich nicht** in der Liste (Auszug AX 5.2): Stripe `description`, alle `customer_*` außer `customer_address_country` (Profilrolle), alle `*_address_*`, alle `*_metadata[…]`, `connected_account_name`; Stripe `order_id`; PayPal `Item ID`, `Payment Tracking ID`, `Original Invoice ID` (vom Händler oder Partner belegbar, BE-M3), `Name`, alle E-Mail- und Adressspalten, `Buyer ID`, `Buyer Wallet`, `CounterParty Status`, `Option 1/2 Value`, `Item Details`, `Comment 1/2`, `Subject`, `Note`, `Custom Number`, `Customer Reference Number`, `PO Number`, `Invoice Number Text`, `Item URL`, `Tax ID`, `Tax ID Type`, `Loyalty Card Number`, `Card Type`, `Bank Reference ID`, `Risk Filter`.

```json
{
  "zusatz_version": 1,
  "max_schluessel": 40,
  "hinweis": "Schluessel = normierter Kopfname (normKopf, NFKC, ohne Formatzeichen), exakter Vergleich; Typen siehe 'typen'; jede Spalte, die hier nicht steht und keine Profilrolle ist, wird nicht gelesen",
  "typen": {
    "betrag": { "regex": "^-?[0-9]{1,12}([.][0-9]{1,10})?$", "filter": [] },
    "datum":  { "regex": "^[0-9]{4}-[0-9]{2}-[0-9]{2}([ T][0-9]{2}:[0-9]{2}:[0-9]{2})?$", "filter": [] },
    "id":     { "regex": "^[A-Za-z0-9_.:-]{1,64}$", "filter": ["regex_email", "regex_iban_ganz"] },
    "wert":   { "regex": "^[A-Za-z0-9 _./-]{1,40}$", "filter": ["alle"] },
    "text":   { "max_zeichen": 80, "filter": ["alle"] }
  },
  "profile": {
    "stripe_payout_itemized": {
      "nur_variante": "standard",
      "spalten": {
        "available_on": "datum", "available_on_utc": "datum",
        "automatic_payout_effective_at": "datum", "automatic_payout_effective_at_utc": "datum",
        "charge_created": "datum", "charge_created_utc": "datum",
        "fee_net_of_withheld_tax": "betrag", "exchange_rate": "betrag",
        "invoice_id": "id", "subscription_id": "id", "destination_payment_id": "id",
        "connected_account_id": "id", "connected_account_direct_charge_id": "id", "trace_id": "id", "payout_reference_token": "id",
        "payment_method_type": "wert", "card_brand": "wert", "card_funding": "wert", "card_network": "wert",
        "is_link": "wert", "is_managed_payments": "wert", "trace_id_status": "wert", "dispute_reason": "wert",
        "regulatory_tag": "wert", "country": "wert", "connected_account_country": "wert",
        "statement_descriptor": "text", "payout_statement_descriptor": "text", "product_ids": "text"
      },
      "pruefen_wenn_ungleich_null": []
    },
    "paypal_aktivitaet": {
      "nur_variante": "en",
      "spalten": {
        "shipping and handling amount": "betrag", "insurance amount": "betrag", "sales tax": "betrag", "tip": "betrag",
        "discount": "betrag", "installment amount": "betrag", "installment fee": "betrag", "credit transactional fee": "betrag",
        "credit promotional fee": "betrag", "campaign fee": "betrag", "campaign discount": "betrag",
        "receipt id": "id", "escrow id": "id", "payflow transaction id": "id", "sellerid": "id",
        "payment source": "wert", "payment source subtype": "wert", "transaction event code": "wert", "auction site": "wert",
        "protection eligibility": "wert", "authorization review status": "wert", "number of installments": "wert",
        "credit term": "wert", "credit offer type": "wert", "campaign discount currency": "wert", "decline code": "wert",
        "fastlane checkout transaction": "wert", "quantity": "wert",
        "closing date": "datum",
        "campaign name": "text", "coupons": "text", "special offers": "text"
      },
      "pruefen_wenn_ungleich_null": ["campaign fee", "credit transactional fee", "installment fee", "sales tax", "tip"],
      "pruefspalten_andere_varianten": {
        "de": ["campaign fee", "credit transactional fee", "installment fee", "sales tax", "tip",
               "umsatzsteuer", "mehrwertsteuer", "steuer", "trinkgeld",
               "kampagnengebuehr", "ratenzahlungsgebuehr", "gebuehr fuer ratenzahlung", "kreditgebuehr", "transaktionsgebuehr fuer kredit"]
      }
    }
  }
}
```

### 4.3 Negativliste und Wertfilter (Daten), `negativliste_version: 5`

Die Negativliste bleibt als **Daten**, hat aber nur noch zwei Aufgaben: (a) der **Wertfilter** für `artikel`, `rechnung_nr` und die Zusatzwerte der Typen `text`, `wert` und `id` (Regeln im JSON, `wertfilter`), und (b) die **Prüfung im Test**: Keine Profilrolle und keine Positivlistenspalte darf ein Verbotsmuster treffen (Ausnahmen stehen in `ausser_immer`, jede einzeln begründet; die Positivlisten-Ausnahmen `^card_(funding|network)$` und `^customer_facing_(amount|currency)$`: reine Kartenmerkmale beziehungsweise Beträge, keine Personendaten). Sie filtert in Version 4 **keine Spalten** mehr; was nicht in der Positivliste steht, wird nie gelesen. **Version 5:** Kein Kopf einer Profilrolle trifft ein Muster, mit genau einer Ausnahme je Profil, die in den Daten steht (`rollen_ausnahmen`, mit Begründung; heute PayPal `beschreibung`, Muster `freitext`); jede weitere Ausnahme braucht eine Änderung der Daten und des Vertrags. Normierung, Muster und Rollen wie in Version 3 (zwei Formen `normiert` und `kompakt`; `B` = Wortanfang `(^|[ _/.:-])`, `E` = Wortende `([ _/.:-]|[0-9]|$)`).

Änderungen gegenüber Version 3 (`negativliste_version` 3 auf 4): `E` lässt eine Ziffer zu (`note1`, `comment1` rutschten durch); zusätzliche Wortstücke `regex_kompakt` und das Muster `personenwoerter` (AW M-B5-1: `fullname`, `payerid`, `empfaenger`, `tel`, `kreditkarte`, `wohnort` u. a.); `customer_facing_` nur noch für `amount` und `currency`; `^card_(funding|network)$` in `ausser_immer`; der Wertfilter wird nach Typ angewandt (Hinweis im JSON). Die Schärfung dient dem Test (b), nicht dem Filtern von Spalten (AX 6.1). Die Zusage in 4.7 nennt Freitexte ausdrücklich.

Änderungen gegenüber Version 4 (`negativliste_version` 4 auf 5, Version 5 des Vertrags): `ausser_immer` um `country code$` (BE Antwort 1: deckt `transaction buyer country code` und `country code`; `_country$` stand schon dort; die Ausnahme im Test entfällt); neuer Schlüssel `rollen_ausnahmen` je Profil (statt einer festen Liste im Test; BE Antwort 1, BE-N5: `beschreibung` nicht global ausnehmen, weil das Wort sonst echter Freitext ist); Wertfilter `regex_iban_ganz` und `iban_pruefziffer` für Zusatz-IDs (BE-M2). Der Wertfilter für `text`, `wert`, `artikel` ist unverändert. Die letzte Zeile von `telefon_ausnahme_ganzer_wert` (Dezimalbetrag mit Komma als Tausenderzeichen) bleibt als bekannte Redundanz (BE Antwort 2).

```json
{
  "negativliste_version": 5,
  "rollen": {
    "stripe_payout_itemized": {
      "exakt": ["customer_email", "customer_name", "customer_id", "customer_description", "description"],
      "praefix_ausser_suffix": [
        { "praefix": "customer_address_", "ausser": ["_country"] },
        { "praefix": "customer_shipping_address_", "ausser": ["_country"] },
        { "praefix": "card_address_", "ausser": ["_country"] },
        { "praefix": "shipping_address_", "ausser": ["_country"] }
      ],
      "praefix": ["payment_metadata[", "refund_metadata[", "transfer_metadata["]
    },
    "paypal_aktivitaet": {
      "exakt": [
        "name",
        "absender e-mail-adresse", "absender", "empfaenger e-mail-adresse",
        "from email address", "to email address",
        "shipping address", "lieferadresse",
        "name der bank", "bankkonto",
        "tax id", "tax id type",
        "town/city", "ort", "plz", "zip/postal code",
        "state / province / region / territory / prefecture / republic", "bundesland",
        "address line 1", "address line 2 / district / neighborhood", "address status",
        "adresszeile 1", "adresszeile 2", "adresszusatz",
        "contact phone number", "telefonnummer",
        "buyer id", "kaeufer-id",
        "comment 1", "comment 2", "item details",
        "option 1 value", "option 2 value", "option 1 wert", "option 2 wert",
        "customer reference number", "custom number",
        "subject", "betreff", "note", "hinweis",
        "loyalty card number"
      ]
    }
  },
  "rollen_ausnahmen": {
    "paypal_aktivitaet": [
      { "kopf": "beschreibung", "muster": "freitext",
        "grund": "Deutsche Profilrolle typ (Transaktionsart): wird nur als art_roh normiert, gefiltert und auf 60 Zeichen gekuerzt gelesen, nie als Freitext uebertragen; mit einer echten Datei pruefen (B7, B20)" }
    ]
  },
  "muster_auf_normierten_kopf": {
    "hinweis": "gilt fuer jede Spalte, die keine Rolle des Profils ist; JavaScript-Syntax, ohne Flags; B = (^|[ _/.:-]) und E = ([ _/.:-]|[0-9]|$) sind unten ausgeschrieben; 'regex' laeuft auf dem normierten Kopf, 'regex_kompakt' auf dem kompakten (nur a-z0-9)",
    "ausser_immer": ["_country$", "^card_country$", "^card[ _]brand$", "^customer_facing_(amount|currency)$", "^card_(funding|network)$", "country code$"],
    "verbotene_muster": [
      { "name": "mail",        "regex": "mail" },
      { "name": "name",        "regex": "(^|[ _/.:-])(name|namen)[0-9]*$",
        "ausser": ["^(product|produkt|item|artikel|plan|price|preis|tarif|campaign|kampagne|option [0-9])[ _/.:-]?(name|names|namen)$"],
        "regex_kompakt": "buyername|kaeufername|payername|zahlername|customername|kundenname|recipientname|empfaengername|vorname|nachname|firstname|lastname|familienname|surname|accountholder|cardholder|karteninhaber|kontoinhaber" },
      { "name": "person",      "regex": "(^|[ _/.:-])(buyer|payer|kaeufer|zahler|empfaenger|recipient|absender|sender|inhaber|holder)([ _/.:-]|[0-9]|$)" },
      { "name": "personenwoerter", "regex": "(^|[ _/.:-])(tel|login|username|fullname|benutzername)([ _/.:-]|[0-9]|$)",
        "regex_kompakt": "fullname|username|benutzername|payerid|buyerid|empfaenger|auftraggeber|beguenstigt|kontaktperson|ansprechpartner|kreditkarte|cardnumber|kartennummer|wohnort|postfach|hausnummer|steuernummer|vatnumber|geburt|birth|whatsapp" },
      { "name": "kunde",       "regex": "(^|[ _/.:-])(customer|kunde|kunden|client)([ _/.:-]|[0-9]|$)|(^|[ _/.:-])custom[ _/.:-]?number([ _/.:-]|[0-9]|$)",
        "regex_kompakt": "customerid|customerdescription|kundennummer|kundennr|customerreference" },
      { "name": "adresse",     "regex": "address|adress|anschrift|strasse|street|(^|[ _/.:-])(plz|postleitzahl|postal|zip)([ _/.:-]|[0-9]|$)|postal ?code",
        "regex_kompakt": "shippingaddress|billingaddress|lieferadresse|rechnungsadresse" },
      { "name": "ort",         "regex": "(^|[ _/.:-])(ort|stadt|city|town|gemeinde)([ _/.:-]|[0-9]|$)", "regex_kompakt": "towncity|stadtort" },
      { "name": "region",      "regex": "(^|[ _/.:-])(state|province|region|territory|prefecture|republic|bundesland|provinz|kanton|county|bezirk)([ _/.:-]|[0-9]|$)" },
      { "name": "telefon",     "regex": "telefon|phone|mobil|fax|rufnummer|handy" },
      { "name": "bank",        "regex": "bank|iban|(^|[ _/.:-])bic([ _/.:-]|[0-9]|$)|kontonummer|(^|[ _/.:-])blz([ _/.:-]|[0-9]|$)" },
      { "name": "karte",       "regex": "(^|[ _/.:-])(karte|card|kartennummer)([ _/.:-]|[0-9]|$)" },
      { "name": "ip",          "regex": "(^|[ _/.:-])ip([ _/.:-]|[0-9]|$)" },
      { "name": "steuer_id",   "regex": "steuer-?id|ust-?id|tax[ _]?id" },
      { "name": "freitext",    "regex": "(^|[ _/.:-])(notiz|note|notes|betreff|subject|nachricht|message|comment|comments|kommentar|hinweis|bemerkung|anmerkung|memo|details|detail|beschreibung|description|verwendungszweck|freitext|wert|value)([ _/.:-]|[0-9]|$)" },
      { "name": "metadata",    "regex": "metadata" }
    ]
  },
  "wertfilter": {
    "hinweis": "gilt fuer Zusatzwerte der Typen text und wert (alle Filter), fuer Zusatzwerte des Typs id (nur regex_email und regex_iban_ganz), fuer das Feld artikel (alle Filter) und fuer rechnung_nr (nur regex_email; Treffer: Feld wird verworfen und bleibt leer); NICHT fuer die Typen betrag und datum und NICHT fuer ref, bezug_ref, auszahlung_ref, objekt_ref; Treffer bei den Typen id und wert machen den Wert ungueltig (Feld weggelassen, gezaehlt), bei text und artikel wird der Treffer durch den Ersatz ersetzt; regex_iban_ganz (nur Typ id, gehoert nicht zu alle): trifft nur, wenn der GANZE Wert (ohne Randleerzeichen) passt und mit iban_pruefziffer die Pruefziffer mod 97 besteht (Leerzeichen ignoriert, Buchstaben A=10 bis Z=35, die ersten vier Zeichen ans Ende, Rest 1), damit zufaellige Plattform-IDs nie verworfen werden; eingabe_max_zeichen: jeder Wert wird vor allen Filtern auf die ersten 2000 Zeichen gekappt (Rest verworfen); telefon_ausnahme_ganzer_wert: passt der GANZE Wert (ohne Randleerzeichen) auf eines dieser Muster, laeuft regex_telefon auf diesen Wert nicht, alle anderen Filter laufen weiter",
    "ersatz": "[entfernt]",
    "regex_email": "[^\\s@<>\"']+@[^\\s@<>\"']+\\.[^\\s@<>\"']+",
    "regex_iban": "[A-Za-z]{2}[0-9]{2}(?:[ ]?[A-Za-z0-9]{4}){2,7}(?:[ ]?[A-Za-z0-9]{1,3})?",
    "regex_iban_ganz": "^[A-Za-z]{2}[0-9]{2}[A-Za-z0-9]{11,30}$",
    "iban_pruefziffer": "mod97",
    "regex_ziffern": "[0-9]{12,}",
    "regex_kartengruppen": "(?:[0-9]{4}[ -]){3}[0-9]{1,4}",
    "regex_telefon": "\\+?[0-9][0-9 ()/.-]{7,}[0-9]",
    "eingabe_max_zeichen": 2000,
    "telefon_ausnahme_ganzer_wert": [
      "^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?( ?UTC|Z|[+-][0-9]{2}:?[0-9]{2})?)?$",
      "^[0-9]{1,2}[./][0-9]{1,2}[./][0-9]{4}$",
      "^-?[0-9]{1,11}[.,][0-9]{1,6}$",
      "^-?[0-9]{1,3}([.][0-9]{3})+,[0-9]{1,6}$",
      "^-?[0-9]{1,3}(,[0-9]{3})+[.][0-9]{1,6}$"
    ]
  }
}
```

### 4.4 Worker: ablehnen statt nachfiltern (ersetzt "zweite Verteidigung" aus Version 3)

Der Worker hält die Positivliste (4.2) und die Negativliste (4.3) als **Daten** (kein eingebettetes Duplikat im Code; ein Test vergleicht beide JSON-Blöcke dieses Vertrags mit den Daten, `zusatz_version`, `negativliste_version`). Er kennt die Liste der aktuellen `zusatz_version` und die der unmittelbar vorigen.
- Anfragefeld `zusatz_version` (Abschnitt 7.2): unbekannte Version ergibt `FORM` (`feld: 'zusatz_version'`).
- Ein Schlüssel in `zusatz`, der in der Liste des Profils (`profil_id`) der angegebenen Version nicht steht, ergibt `SCHLUESSEL_UNBEKANNT` (`feld: 'zusatz'`, `zeile`); ebenso das entfallene Feld `extra`. **Es wird nicht nachgefiltert und nicht gestrichen.**
- Ein Wert, der den Typ verletzt, ergibt `FORM` (`feld: 'zusatz'`, `zeile`): Die App lässt solche Werte weg, eine gesendete Verletzung ist ein Fehler der App. Das gilt auch für den Typ `id`: ein ganzer Wert, der `regex_iban_ganz` mit bestandener Prüfziffer (`iban_pruefziffer`) trifft, ist eine Typverletzung (Version 5, BE-M2; der Worker wendet denselben Filter an wie die App); der Typ `betrag` erlaubt bis zu 10 Nachkommastellen (BE-N3).
- Der **Wertfilter** (4.3) läuft nochmals auf `zusatz`-Werten vom Typ `text`, auf `artikel` und `rechnung_nr`: Treffer werden durch `[entfernt]` ersetzt (bei `rechnung_nr`: Feld verworfen) und im Protokoll als `werte_nachgefiltert` gezählt (Zahl; keine Namen, keine Werte). Eingabekappung 2.000 Zeichen wie in der App. Reine Funktion ohne Netz.
- `steuer_einbehalt_cent` ist ein Zeilenfeld (ganze Zahl), nie Teil von `zusatz`.

### 4.5 Zählung der Spalten (Anfragefeld `spalten`, Protokoll)

Jeder Aufruf (`vorschau`, `buchen`) trägt `spalten`: `{ gesamt, rollen, zusatz, ignoriert, zusatz_verworfen, kopf_sha256 }`. `gesamt` = Zahl der Spalten (Kopfzellen) der Datei; `rollen` = **vom Profil erkannte** Profilspalten (Version 5: auch Rollenspalten, die die Zeile nicht nutzt, etwa `created` neben `created_utc`; BE Antwort 6); `zusatz` = gelesene Zusatzspalten (Spalten, nicht Werte); `ignoriert` = alle übrigen (auch die Prüfspalten der deutschen PayPal-Variante, 4.2); es gilt `gesamt = rollen + zusatz + ignoriert`. `zusatz_verworfen` = Zahl der Zellen, die wegen Typ oder Wertfilter wegfielen, **gezählt nur über Zeilen, die gelesen wurden und nicht in `lokal_pruefen` oder unter den ausgelassenen Status stehen** (Version 5, BE Antwort 7; Zeilen, die beim Entdoppeln entfallen, zählen mit; Summe über die Datei). `kopf_sha256` = SHA-256 (hex, klein, 64) über die normierten Kopfnamen **aller** Spalten in Dateireihenfolge, mit `\n` verbunden (UTF-8, kein Schlusszeichen): Ein Formatwechsel des Anbieters wird erkennbar, ohne dass Namen gespeichert werden. Bei mehrteiligen Dateien zählt der Kopf des ersten Teils (alle sind gleich, Abschnitt 2b). Die **Namen** der ignorierten Spalten verlassen den Browser nie; die Vorschau der App zeigt sie nur lokal ("Diese Spalten übernimmt Kontolux nicht; sie bleiben in der Originaldatei."). Der Worker prüft nur Form und Summe, speichert die Werte beim Anlegen des Protokolls (Abschnitt 10.1) und lehnt einen späteren Aufruf desselben `import_id` mit abweichenden Werten mit `FORM` (`feld: 'spalten'`) ab. [Annahme]

### 4.6 Testpflicht (B5, B9)

1. **Fixture-Pflicht bleibt:** Jede Spalte der PayPal-Dokumentation (englisch, 86) und von Stripe `payout_reconciliation.itemized.7` hat eine Fixture-Zeile mit erfundenem Personenwert; Test: Wert nirgends im Ergebnis (Zeilen, `zusatz`, `lokal_pruefen`, Strukturbericht). Deutsche PayPal-Köpfe mit den Köpfen der echten Datei (B20), bis dahin mit den vermuteten.
2. **Angriffsköpfe:** die 63 Köpfe aus AW M-B5-1 (`Fullname`, `PayerID`, `Zahlungsempfänger`, `Kreditkarte`, `Wohnort`, `Note1` u. a.) als fester Test: **0 Treffer in `zusatz`** (und in keinem anderen Feld).
3. **Datengleichheit:** App und Worker halten Positivliste und Negativliste identisch mit den JSON-Blöcken dieses Vertrags (Tiefenvergleich).
4. **Positivliste gegen Negativliste:** Kein Kopf der Positivliste und keine Profilrolle trifft ein Muster der Negativliste (Ausnahmen aus `ausser_immer`).
5. **Mutationstest der Positivliste:** jede Spalte entfernt, jeder Typ vertauscht, jeder Eintrag aus `pruefen_wenn_ungleich_null` entfernt: Test rot. Mutationstest des Wertfilters (jede Regex, jede `telefon_ausnahme_ganzer_wert`-Zeile). Der Mutationstest der Rollen und Muster aus Version 3 entfällt, weil sie keine Spalten mehr filtern; ihre Wirkung prüfen die Tests 2 und 4. [Annahme]
6. **Worker:** Schlüssel außerhalb der Liste (auch `extra`) ergibt `SCHLUESSEL_UNBEKANNT`, Typverletzung `FORM`, unbekannte `zusatz_version` `FORM`.
7. **Typen:** je Typ Wert passt, passt nicht (Buchstaben im `betrag`, `@` in `id`, 41 Zeichen in `wert`), `text` mit Filtertreffer.

8. **Version 5 (Gegenlesung BE):** (a) jede genutzte Profilrolle einzeln doppelt: Datei abgelehnt (`KOPF_DOPPELT`); (b) 10.000 zufällige Stripe-IDs im Typ `id`: keine verworfen, echte IBAN (ganzer Wert) verworfen; Mutationstest `regex_iban_ganz` und `iban_pruefziffer`; (c) die vom Händler belegbaren Kennungen stehen in keiner Positivliste, ein Personenwert darin erscheint nirgends; (d) deutsche PayPal-Variante: Steuer, Trinkgeld und Gebühren ungleich 0 oder unlesbar unter `lokal_pruefen`, Mutationstest jedes Eintrags von `pruefspalten_andere_varianten`; (e) zwei Zeilen mit gleichem `z` und verschiedenem Saldo oder verschiedener Saldowirkung bleiben zwei (`ZEILE_MEHRDEUTIG`); (f) Lücken-Kennung beim Entdoppeln; (g) `rollen_ausnahmen` aus den Daten statt fester Liste im Test.

Der Stand B5 aus Version 3 (86 Mutanten, etwa 45 von 86 PayPal-Spalten im Repo) bleibt bis zum Umbau in B5; die vollständige PayPal-Spaltenliste bleibt Frage O13.

### 4.7 Zusage zur Datenminimierung (Wortlaut für AVV Anhang II, Datenschutzerklärung 10a und Hilfe; die Texte gehören zu B18, nicht zu diesem Vertrag)

Aus Berichtsdateien übernimmt Kontolux nur die Spalten, die in der Hilfe aufgeführt sind (Beträge, Datumsangaben, von der Plattform vergebene Transaktions-, Beleg-, Rechnungs- und Abonnementkennungen, Land, Zahlart). Namen-, Kontakt-, Adress-, Bank- und Kartenspalten stehen nicht in dieser Liste und werden nicht gelesen; ebenso nicht Kennungen, die der Verkäufer oder ein Partner selbst vergibt (zum Beispiel PayPal Item ID, Payment Tracking ID, Original Invoice ID, Stripe order_id), weil sie Personenangaben tragen können (Version 5, BE-M3; Entscheidung bis B7 mit echter Datei und AVV-Text). In der Artikelbezeichnung, der Rechnungsnummer und den Textzusatzspalten (Typ `text`) können Personenangaben verbleiben; sie sind nicht filterbar und von der Zusage ausgenommen (der Wertfilter fängt nur E-Mail, IBAN, Telefon, lange Ziffernfolgen und Kartengruppen). Auf Wahl des Verantwortlichen liegt zusätzlich die unveränderte Originaldatei mit allen darin enthaltenen Käuferdaten im Dateispeicher (Pflichtwahl `kontolux`). Die Hilfe-Tabelle "Welche Spalten übernimmt Kontolux?" wird aus den Profildaten erzeugt (AX 6.3). Anwaltsfragen: O24.

### 4.8 Bedingungen vor dem Freischalten (Version 5, für B7 und B20)

Diese Punkte sind **Bedingungen**, keine Empfehlungen; vorher darf der jeweilige Teil nicht aktiv werden. [BE 5, BE-M3, BE-M4, BE-N3 bis BE-N5]

1. **Deutsche PayPal-Variante.** Sie wird in B7 erst freigeschaltet (Profil `de`: `arten` gefüllt, Zeilen buchbar), wenn (a) eine echte deutsche Datei die Köpfe belegt, (b) `pruefspalten_andere_varianten.de` aus dieser Datei bestätigt ist und die englischen Prüfspalten (`sales tax`, `tip`, `campaign fee`, `credit transactional fee`, `installment fee`) dort ihre Entsprechung haben, und (c) die Prüfung `ZUSATZBETRAG` für die Variante greift (entweder die Spalten werden als `nur_variante` des Profils geführt und der Worker prüft sie, oder die Prüfspalten-Regel dieser Version bleibt scharf und ist mit der echten Datei getestet). Bis dahin stehen alle Zeilen der Variante unter "Prüfen" (`arten` leer, `ART_UNBEKANNT`) und Zeilen mit Wert ungleich 0 in einer Prüfspalte nie im Plan (`lokal_pruefen`).
2. **Vom Händler belegbare Kennungen** (BE-M3) bleiben außerhalb der Positivliste, bis B7 mit einer echten Datei und dem AVV-Text anders entscheidet (Entscheidung Jona vor dem Text für AVV und Datenschutzerklärung, O26).
3. **Echte Dateien prüfen** (B7): Stripe `exchange_rate` (Nachkommastellen, BE-N3); Format der Stripe-IDs gegen `regex_iban_ganz` (BE-M2); Köpfe mit Klammerzusatz wie `Statement_Descriptor (Kundenname)`, die `normKopf` auf einen gelisteten Schlüssel abbildet (BE-N4; kommen zwei vor, werden beide ignoriert); PayPal `Beschreibung` und `Type` als `art_roh` ohne Freitext (BE-N5, `rollen_ausnahmen`); Exporte von US-Konten mit `PST`/`PDT` (dann ist jede Zeile blockiert, `ZEITZONE_UNBEKANNT`).
4. **Versionen einfrieren.** `profil_version` und `zusatz_version` bleiben bis zum ersten Deploy bei 1 (es gibt noch keine gemerkten Regeln, Pakete oder Protokolle); mit dem ersten Deploy gelten sie als eingefroren. Jede spätere Änderung an `kopf`, `arten` oder `status` eines Profils erhöht `profil_version`, jede Änderung der Positivliste `zusatz_version` (BE Antwort 4). `negativliste_version` steht auf 5.
5. **Mehrteilige Dateien (2b):** Die Lücken-Kennung geht beim Entdoppeln mit (BE-N2, Abschnitt 2a); Dubletten über Teilgrenzen mit verschiedenem Saldo werden getestet (BE-N1).

### 4.9 Die fünf ungeprüften Profile, Prüfstufe und Opt-in (Version 6, Paket 5b)

Quelle: Bericht Paket 5 (`W:docs/stufe3-profile-5-bericht.md`, Stand 30.11.2026); Profile und Parser liegen in der App (`A:plattformbericht-profile-5.js`, `A:plattformbericht-positivliste-5-daten.js`). Dieser Abschnitt macht die **Tabelle der Profile und ihre Positivlisten** zum Vertragsbestandteil. Die Positivliste 4.2 (Version 5) bleibt **unverändert** (`zusatz_version: 1`, nur Stripe und PayPal); die Einträge der fünf Profile stehen ausschließlich im Datenblock dieses Abschnitts und gelten nur für die fünf Profile und nur mit der Freigabe. Beide Repos halten den Block als Daten (Worker: `regel/plattformbericht-profile-v6-daten.js`; App: `plattformbericht-profile-5.js` und `plattformbericht-positivliste-5-daten.js`); je ein Test vergleicht ihn mit dem Block (Tiefenvergleich), ein dritter die beiden Vertragskopien bytegleich.

```json
{
  "profile_v6_version": 1,
  "pruefstufen": [
    "ungeprueft",
    "geprueft"
  ],
  "kopf_quellen": [
    "offiziell",
    "teils_offiziell",
    "dritt",
    "vermutet"
  ],
  "ungeprueft_hinweis_fassungen": [
    "bericht-ungeprueft-v1"
  ],
  "profile": {
    "shopify": {
      "profil_id": "shopify_zahlungen",
      "anzeige": "Shopify",
      "profil_version": 1,
      "pruefstufe": "ungeprueft",
      "kopf_quelle": "offiziell",
      "wiederverkaeufer": false,
      "nur_vorschau": false,
      "positivliste": {
        "nur_variante": "en",
        "spalten": {
          "card brand": "wert",
          "payout status": "wert",
          "payout date": "datum",
          "available on": "datum",
          "checkout": "id",
          "vat": "betrag",
          "gst": "betrag",
          "effective fee": "betrag"
        },
        "pruefen_wenn_ungleich_null": [
          "vat",
          "gst"
        ]
      }
    },
    "mollie": {
      "profil_id": "mollie_abrechnung",
      "anzeige": "Mollie",
      "profil_version": 1,
      "pruefstufe": "ungeprueft",
      "kopf_quelle": "teils_offiziell",
      "wiederverkaeufer": false,
      "nur_vorschau": false,
      "positivliste": {
        "nur_variante": "en",
        "spalten": {
          "payment method": "wert"
        },
        "pruefen_wenn_ungleich_null": []
      }
    },
    "sumup": {
      "profil_id": "sumup_transaktionen",
      "anzeige": "SumUp",
      "profil_version": 1,
      "pruefstufe": "ungeprueft",
      "kopf_quelle": "dritt",
      "wiederverkaeufer": false,
      "nur_vorschau": true,
      "positivliste": {
        "nur_variante": "en",
        "spalten": {
          "payment type": "wert",
          "entry mode": "wert",
          "payout date": "datum",
          "tip amount": "betrag",
          "vat amount": "betrag"
        },
        "pruefen_wenn_ungleich_null": [
          "tip amount",
          "vat amount"
        ]
      }
    },
    "digistore24": {
      "profil_id": "digistore24_bericht",
      "anzeige": "Digistore24",
      "profil_version": 1,
      "pruefstufe": "ungeprueft",
      "kopf_quelle": "vermutet",
      "wiederverkaeufer": true,
      "nur_vorschau": true,
      "positivliste": {
        "nur_variante": "en",
        "spalten": {},
        "pruefen_wenn_ungleich_null": []
      }
    },
    "copecart": {
      "profil_id": "copecart_bericht",
      "anzeige": "CopeCart",
      "profil_version": 1,
      "pruefstufe": "ungeprueft",
      "kopf_quelle": "teils_offiziell",
      "wiederverkaeufer": true,
      "nur_vorschau": true,
      "positivliste": {
        "nur_variante": "en",
        "spalten": {
          "order count": "wert"
        },
        "pruefen_wenn_ungleich_null": []
      }
    }
  }
}
```

`wiederverkaeufer` (Plattform kauft und verkauft weiter, Beleg ist die Gutschrift) und `nur_vorschau` (Fixrunde, Entscheidung O29: der Worker bucht nie) gelten bei Wiederverkäufern und bei `kopf_quelle` `dritt` oder `vermutet`; ein Test hält `nur_vorschau` gleich dieser Regel. `anzeige` ist der Anzeigename der Plattform in Belegen und Buchungstexten (nie Käuferdaten). `profil_version` ist 1 und, wie in 4.8 Nr. 4, bis zum ersten Deploy nicht eingefroren. `kopf_quelle` stammt aus dem Bericht Paket 5: Shopify `offiziell` (Spaltennamen aus einer Doku-Tabelle), Mollie `teils_offiziell` (Beispieltabelle mit Platzhaltern wie `yyyy-mm-dd hh-mm-ss` und `tr_xxxxxxxxx`, kein echter Export; Köpfe in den Niederlanden niederländisch; Fixrunde: Gebührenzeile der Doku hat die ID `re_…` und Amount -2.88 bei Settlement amount -2.09), SumUp `dritt` (Köpfe nur aus der Zusammenfassung einer Suchmaschine zu Drittseiten), Digistore24 `vermutet` (allgemeine Namen, das Profil ist ein Rahmen), CopeCart `teils_offiziell` (Köpfe der Tabellenansicht, nicht der CSV; Währungsspalte vermutet). `pruefen_wenn_ungleich_null` hat dieselbe Bedeutung wie in 4.2 (`ZUSATZBETRAG`, Abschnitt 3); Shopify `vat` und `gst` sowie SumUp `tip amount` und `vat amount` sind Steuer- und Trinkgeldspalten.

**Freigabe (Schalter).** Die Formprüfung kennt `shopify`, `mollie`, `sumup`, `digistore24` und `copecart` (Plattform und Profil) **nur**, wenn der Worker-Schalter `bericht_import_ungeprueft` für das Konto an ist (zusätzlich zu `bericht_import`; Standard und fehlender Name = aus; hängt am Kern, `features_konten` wirkt wie bei den anderen Schaltern). Ist er aus, gilt die Form von Version 5 unverändert: `FORM` mit `feld: 'plattform'` (auch für `einstellungen`), nichts gelesen, nichts geschrieben. Die Positivliste der Zusatzspalten der fünf Profile (Datenblock) wird ebenfalls nur mit der Freigabe angewandt; ohne sie ist jeder Schlüssel in `zusatz` ein `SCHLUESSEL_UNBEKANNT`.

**Prüfstufe und Kopfherkunft in der Anfrage.** `vorschau` und `buchen` tragen `pruefstufe` und `kopf_quelle` (Abschnitt 1). Der Worker hält die Werte in seiner Tabelle (Datenblock) und vergleicht: Abweichung, fehlendes Feld und eine `profil_version` ungleich der Tabelle sind `FORM` (`feld` nennt das Feld). Der Client darf die Prüfstufe also nie herabsetzen. Stripe und PayPal: kein Pflichtfeld (Version 5 bleibt gültig); `pruefstufe: 'ungeprueft'` und jede `kopf_quelle` sind dort `FORM`. **Bekannte Unschärfe:** Die App kennzeichnet die Profile Stripe und PayPal weiter als `ungeprueft: true` (B7: keine echte Datei, Freigabe erst nach dem Browser-Gate B20), ohne `pruefstufe`; der Worker behandelt sie wie bisher als `geprueft` im Sinn dieses Vertrags (die Schalter `bericht_import` und `bericht_import_paypal` sind ihre Freigabe). Ob sie in Version 7 zur Stufe `ungeprueft` wechseln, ist offen (Frage O28).

**Nur Vorschau (Fixrunde, Entscheidung O29).** `buchen` ist für Profile mit `nur_vorschau: true` (SumUp, Digistore24, CopeCart) 403 `NUR_VORSCHAU` (`plattform`, deutsche `meldung`), nichts gelesen außer dem Statusdokument, nichts geschrieben; geprüft **nach** dem Opt-in. `vorschau` bleibt möglich. Regeln mit Ziel `verkauf` oder `erstattung` sind für Wiederverkäufer (Digistore24, CopeCart) in `einstellungen` `FORM` (`feld: 'regeln_setzen'`): Einnahme- und Korrekturbelege entstehen dort nie.

**Doppelerfassung (Fixrunde M1).** Die Deckung (Abschnitt 9.1) gleicht Zeilen der fünf Profile zuerst über `plattform_ref` ab (Mollie: `bezug_ref` ist die Zahlungs-ID `tr_…`, gleich dem Webhook-Ref `mollie:<payment.id>`; nur bei Zahlungszeilen). Findet Weg 1 keinen Beleg, gilt für diese Profile zusätzlich: Gibt es am Tag einen Beleg derselben Plattform mit `plattform_ref` (nicht aus `plattformbericht_*`) oder ist der Webhook der Plattform verbunden (`webhook_secrets/{plattform}.enabled`), ist die Zeile `moeglicherweise_gedeckt` (Prüfen), nie `nicht_gedeckt`: kein zweiter Einnahmebeleg. Das macht bei verbundenem Webhook alle Zeilen der fünf Profile zu "Prüfen" (bewusst, vorsichtig). Stripe und PayPal: unverändert.

**Korrektur ohne Schalter (Fixrunde S3).** `nachtrag` und `zurueckziehen` für einen Import, zu dem ein Protokoll derselben Plattform existiert, hängen weder an `bericht_import_ungeprueft` noch am Opt-in (ein Notaus darf die Korrektur nicht sperren); `bericht_import` und die übrigen Prüfungen gelten weiter. Ohne Protokoll gilt alles wie oben. Storno-Gegenbelege erben `pruefstufe` und `zu_pruefen` des Originals.

**Opt-in des Nutzers (Einwilligungsmuster wie `ku_13b_hinweis_bestaetigt`, Abschnitt 6.3).** Der Nutzer bestätigt vor dem ersten Import mit einem ungeprüften Profil den Hinweis (Text und Pflichtinhalt: Datei `A:docs/stufe3-profil-v6-ui-anforderungen.md`): `einstellungen` mit `plattform`, `ungeprueft_hinweis_bestaetigt: true` und `ungeprueft_hinweis_version` aus der festen Liste (`ungeprueft_hinweis_fassungen`). Der Worker speichert Zeitpunkt (eigene Uhr) und Fassung je Plattform (6.1) und schreibt einen Audit-Eintrag (Plattform, Feldname). **Jede** Aktion außer `einstellungen` für eine der fünf Plattformen (`vorschau`, `buchen`, `nachtrag`, `auszahlung_bank`, `monat_vollstaendig`, `zurueckziehen`) prüft die gespeicherte Bestätigung **nach** der Formprüfung und **vor** jeder weiteren Arbeit; fehlt sie oder ist die Fassung nicht in der Liste: 403 `UNGEPRUEFT_NICHT_BESTAETIGT` mit `plattform` und der deutschen `meldung`, nichts gelesen außer dem Statusdokument, nichts geschrieben. Es gibt keinen Widerruf in dieser Version (Fassung steigt, wenn der Text sich ändert; ältere Fassungen bleiben in der Liste gültig, solange sie dort stehen).

**Kennzeichnung "zu prüfen".** Jeder Beleg (`dokumente`), den ein Import mit einem ungeprüften Profil erzeugt (`buchen`, `nachtrag`), trägt in der Map `bericht` zusätzlich `pruefstufe: 'ungeprueft'` und `zu_pruefen: true` (damit in der Signatur `bericht_sig`, Abschnitt 8); das Protokoll trägt `pruefstufe`, `kopf_quelle`, `ungeprueft_hinweis_version` und `vertrag_version: 6` (10.1); `vorschau` und `buchen` melden in der Antwort `pruefstufe`, `kopf_quelle`, `ungeprueft_hinweis` und den Hinweis `PROFIL_UNGEPRUEFT` in `hinweise[]`. Zeilen, Belege und Protokolle von Stripe und PayPal tragen nichts davon (byte-gleich Version 5). Die Kennzeichnung ändert keine Steuerwirkung; sie macht die Buchung auffindbar (Oberfläche: Paket 4, `A:docs/stufe3-profil-v6-ui-anforderungen.md`). Die bestehenden Bestätigungen je Tag (`einnahme_fehlt`, `erstattung_tag`, Gebühren-Steuerart) bleiben Pflicht; sie ersetzen das Opt-in nicht.

**Steuerspalten.** `ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL` (Plan, Abschnitt 3) enthält je Profil genau die Liste `pruefen_wenn_ungleich_null` des Datenblocks (Shopify `vat`, `gst`; SumUp `tip amount`, `vat amount`; die anderen leer); ein Test hält beide Tabellen gleich. Ein Wert ungleich 0, negativ, winzig oder kein lesbarer Betragstext stellt die **ganze Zeile** unter "Prüfen" (`ZUSATZBETRAG`): kein Beleg, kein Gebührenbeleg, Hinweis `GEBUEHR_BEI_PRUEFEN`. Die App sperrt solche Zeilen schon im Parser (`ZUSATZBETRAG_UNGEPRUEFT` für die deutsche PayPal-Variante, 4.2; für die fünf Profile lässt sie den Wert in `zusatz` und der Plan entscheidet). Leere Zellen fallen weg (Wert 0 angenommen, wie bei PayPal). Eine **fehlende Spalte** (der Bericht der Region hat keine VAT-Spalte) ist keine Prüfung: Ob ein Shopify-Konto Steuer in einer anderen Form führt, zeigt erst eine echte Datei (Bericht Paket 5, Abschnitt 3.1).

**Anbieterland.** Das Sitzland der Anbieter ist für die fünf Profile **nicht belegt** und steht nicht in `ANBIETER_LAND`. Ist die Gebühren-Steuerart `RC_13B_EU` bestätigt, wird die Gebühr **nicht** gebucht (`gebuehren_offen[].code = ANBIETER_LAND_FEHLT`, Abschnitt 7.1, vor `RC_EINGANG_AUS`); die anderen Steuerarten sind unverändert möglich. Die Zeilen selbst (Einnahmen, Erstattungen) laufen wie bei Stripe und PayPal.

**Nicht Teil dieser Version:** Deutsche Köpfe der fünf Profile, die Verbindung zu Gutschriften der Wiederverkäufer (Digistore24, CopeCart), ein Widerruf des Opt-ins, die Anzeige in der Oberfläche (Paket 4).

---

## 5. Regelschlüssel (Prüfen-Regeln, gemerkt je Zeilenart)

`regel_id = sha256(plattform|profil_id|profil_version|art_roh|vorzeichen)[0:24]` (hex klein, 24 Zeichen; `vorzeichen` wie bei `z`, aber ohne die Brutto-Ausnahme: `+`, `-` oder `0` nach `netto_cent`). [Z B1]

Ziele: `gebuehr` | `auszahlung` | `verkauf` | `erstattung` | `umrechnung` | `ohne_wirkung`. **Kein** Ziel "ignorieren": `ohne_wirkung` ist nur für Zeilen ohne Saldowirkung zulässig (Regel 3). [Z Ä3, X2 Nr. 10 Änderung 2, AS M4]

Gespeichert in `users/{uid}/plattformbericht_status/{plattform}` unter `regeln.<regel_id>`: `{ ziel, profil_id, profil_version, art_roh, vorzeichen, angelegt_am, geaendert_am }`. Höchstens **300** Regeln je Plattform; beim Speichern dürfen Regeln mit fremder `profil_version` entfernt werden (mit Audit). [Z B1 `einstellungen`, AS L10]

**Prüfregeln** (im Worker bei jeder Anwendung, Funktion rein, ohne Netz): [Z Ä3, X2 Nr. 10 Änderungen 1 bis 4]
0. **Eine Regel wirkt nur auf Zeilen mit `pruefen == 'ART_UNBEKANNT'`.** Alle anderen Codes (Abschnitt 3) sind fest; eine Regel ändert sie nie. [AS H3]
1. Eine Regel gilt nur, wenn die aus Plattform, `profil_id`, `profil_version`, `art_roh` und `vorzeichen` der Zeile berechnete `regel_id` der gespeicherten entspricht. Ändert sich `profil_version`, trifft keine Regel mehr; die App fragt neu.
2. Ziel `auszahlung` wirkt nur, wenn die Zeile das Plattformguthaben mindert und die **Dateiprobe** grün ist. "Mindert das Guthaben": `saldo_wirkung == 'debit'` und `netto_cent < 0`; fehlt `saldo_wirkung`, genügt `netto_cent < 0`. **Dateiprobe** (prüft die Datei, nicht nur die Übertragung): Stripe `netto_cent` der Auszahlungszeile gleich `−betrag_cent` der Auszahlung (`auszahlungen[]`, = Σ `net` der übrigen Zeilen je `automatic_payout_id`); PayPal Saldenkette je Währung, **unabhängig von der Reihenfolge der Zeilen**: Jede Zeile mit `saldo_cent` ist eine Kante "Saldo vor = `saldo_cent` − Betrag" nach "Saldo nach = `saldo_cent`" mit Betrag `netto_cent`, bei `saldo_wirkung == 'memo'` Betrag 0; die Kette ist grün, wenn alle Kanten einer Währung einen zusammenhängenden Weg bilden (Reihenfolge und mehrere Zeilen in derselben Sekunde ohne Bedeutung). Der Anfang des Weges gilt als **unbelegt**, außer das Anfragefeld `saldo_vor_cent` (Abschnitt 7.2) belegt ihn; ein falscher Wert macht die Kette rot. Eine Auszahlungszeile am Anfang des Aufrufs ist deshalb ohne `saldo_vor_cent` nicht prüfbar (Regel abgelehnt); Stripe ohne Eintrag in `auszahlungen[]` keine grüne Probe. Die Dateiprobe der Regel `ohne_wirkung` ist die globale der ganzen Datei. [B6 Nr. 11] Zusätzlich muss die **Übertragungsprobe** grün sein (`summen_app` gleich Nachrechnung der Zeilen). Sonst bleibt die Zeile unter "Prüfen" mit `pruefen: 'REGEL_AUSZAHLUNG_ABGELEHNT'`. [Annahme: Kriterium; Q24 beantwortet]
3. Ziel `gebuehr` setzt `netto_cent < 0` voraus (die Zeile mindert das Guthaben; ihr Gebührenbetrag ist dann `−netto_cent`, Abschnitt 3); Ziel `verkauf` setzt `brutto_cent > 0` voraus; Ziel `erstattung` setzt `brutto_cent < 0` voraus; Ziel `ohne_wirkung` setzt `saldo_wirkung == 'memo'` **oder** `brutto_cent == 0 und gebuehr_cent == 0 und netto_cent == 0` voraus **und** grüne Dateiprobe. Sonst `pruefen: 'REGEL_VORZEICHEN'`. Ziel `erstattung` setzt außerdem ein `objekt_ref` der Zeile voraus (Abschnitt 2); fehlt es, setzt der Worker `pruefen: 'OBJEKT_REF_FEHLT'`. [Annahme, AW M-B5-5]
4. Ziele `verkauf` und `erstattung` brauchen trotz Regel die Bestätigung je Tag (`bestaetigungen`, Abschnitt 7.3). Ziel `gebuehr` läuft über die Gebührenbestätigung je Import (Abschnitt 7.3).
5. Ziele `umrechnung` und `ohne_wirkung` ordnen nur die Klasse zu; gebucht wird nichts (Abschnitt 3). Eine Regel `umrechnung` gibt der Zeile Klasse `ohne_buchung` und Index `g` (erledigt); die vom Profil erkannte Art `umrechnung` bleibt dagegen `UMRECHNUNG` unter "Prüfen" (Index `p`). Der Unterschied ist gewollt: Die Regel ist die ausdrückliche Entscheidung des Nutzers für diese Zeilenart, die Profilart nur eine Erkennung (Abschnitt 12 Nr. 5). [B6 Nr. 10]
6. Jede Anlage, Änderung und Anwendung steht im Protokoll (`regeln_angewandt[]`, Abschnitt 10.1) und in der Audit-Kette, dort nur IDs und Zähler, keine Beträge. [X2 Nr. 10 Änderung 4, Z Gemeinsame Regeln Nr. 5]
7. In jeder Vorschau erscheinen die angewandten Regeln als Block (`regeln_angewandt`) mit `anzahl`, `summe_netto_cent`, `angelegt_am` für den Knopf "Regel ändern". [X2 Nr. 10 Änderung 3]

---

## 6. Einstellungen (Aktion `einstellungen`) und Originaldatei

### 6.1 Felder in `users/{uid}/plattformbericht_status/{plattform}` (nur der Worker schreibt)

| Feld | Inhalt | Fundstelle |
|---|---|---|
| `original_archiv` | `'kontolux'` oder `'selbst'`; **keine Vorauswahl**: ohne Wert verweigert `buchen` mit `ARCHIV_FEHLT` | [Z Ä4, X2 Nr. 11] |
| `original_archiv_gewaehlt_am`, `original_archiv_hinweis_version` | Zeitpunkt (vom Worker) und Version des angezeigten Hinweistextes | [Z B1] |
| `erinnerung_*` | **entfällt je Plattform** (Version 4): Einwilligung, Schalter und Merker der Erinnerungsmail gelten kontoweit und stehen im Kontodokument (Abschnitt 6.1a) | [AY B-M2, Entscheidung Jona] |
| `ku_13b_hinweis_bestaetigt_am`, `ku_13b_hinweis_version` | Banner zu § 13b-Pflichten bestätigt (Pflichtinhalt: Abschnitt 8, "Kleinunternehmer und § 13b"; ändert sich der Text, steigt `ku_13b_hinweis_version`). Gilt je Plattform | [Z Ä9, B1] [Annahme: je Plattform statt je Konto] |
| `ungeprueft_hinweis_bestaetigt_am`, `ungeprueft_hinweis_version` | **Version 6.** Opt-in für ein ungeprüftes Profil (Abschnitt 4.9): Zeitpunkt (vom Worker) und Fassung des angezeigten Hinweises aus der festen Liste (`bericht-ungeprueft-v1`). Gilt je Plattform; nur bei den fünf Plattformen aus 4.9 | [Paket 5b] |
| `regeln` | Map `regel_id` → Regel (Abschnitt 5), höchstens 300 | [Z B1, AS L10] |
| `konto_ref_liste` | Liste der `konto_ref`, höchstens 5, in Stufe 3 genau ein Eintrag | [T 3.6 e, E-T10] |
| `monate` | Map `JJJJ-MM` → `{ vollstaendig, markiert_am, import_ids[] }` (Aktion `monat_vollstaendig`) | [T 3.6 e] |
| `aktualisiert_am` | Zeitstempel | [Annahme] |

Das Verrechnungskonto für DATEV (`datev_plattformkonten.<plattform>`) liegt **nicht** hier, sondern in `profil/settings` (Client darf `profil/settings` schreiben, `A:firestore.rules:276-279` laut T 3.6 g); der Export prüft es bei jedem Lauf (B11). [Z Ä1, Z B11, Frage O4] Ebenso die Gebühren-Steuerart: `profil/settings.plattform_gebuehr_steuerart.<plattform> = { wert, bestaetigt_am, vorschlag, hinweis_version }`. [T 3.6 g]

### 6.1a Kontodokument `users/{uid}/plattformbericht_status/_konto` (Version 4, nur der Worker schreibt)

**Entscheidung (Jona, nach AY B-M2): Die Einwilligung zur Erinnerungsmail gilt für das ganze Konto, ein Schalter, Standard aus.** Sie steht in **einem** Dokument mit der festen ID `_konto` in der Sammlung `plattformbericht_status` (Plattform-IDs sind `^[a-z]{3,20}$`, kollidieren also nie mit `_konto`; die Firestore-Regel `plattformbericht_status/{document}` aus B10 gilt unverändert: Eigentümer liest, der Client schreibt nie; ein Regeltest für `_konto` kommt zu B10). Die Sammlungsgruppen-Abfrage von B13 (`erinnerung_mail == true`) findet damit nur noch Kontodokumente; Code, der Plattformdokumente auflistet, nimmt `_konto` aus. Das Dokument fehlt = keine Einwilligung.

| Feld | Inhalt | Fundstelle |
|---|---|---|
| `erinnerung_mail` | Boolean, Standard `false` (fehlt = `false`); **ein** Schalter für das ganze Konto, wirkt auch für später verbundene Plattformen | [AY B-M2, T 3.6 e, Z Ä7] |
| `erinnerung_mail_zustimmung_am` | Zeitstempel, **nur Server-Zeit des Workers**, nur beim Übergang von nicht-wahr auf `true` gesetzt; bleibt beim erneuten Speichern von `true` stehen; **Widerruf löscht** ihn (Aktion `einstellungen` mit `false` und Abmeldelink) | [AY B-M1] |
| `erinnerung_hinweis_version` | Kennung der gezeigten Fassung des Einwilligungstextes aus der **festen Liste** (unten); Pflicht bei `erinnerung_mail: true` | [AY B-M1, AN M-2] |
| `erinnerung_hinweis_gesehen_am` | Zeitstempel (Server-Zeit), wann das Hinweisfenster gezeigt und beantwortet oder geschlossen wurde; **keine** Einwilligung (kein Ja, auch bei "Später entscheiden") | [AY, AM 11.1] |
| `erinnerung_<JJJJ-MM>_am` | Merker gegen Doppelversand, schreibt der Mail-Lauf (B13); eine Mail je Monat für das ganze Konto | [T 3.6 e] |
| `aktualisiert_am` | Zeitstempel | [Annahme] |

**Feste Liste der Fassungen** (Daten, nicht Code; einzige zulässige Werte von `erinnerung_hinweis_version`): `bericht-erinnerung-popup-v1` (Hinweisfenster), `bericht-erinnerung-schalter-v1` (Schalter in den Einstellungen). Der Worker (Aktion `einstellungen`) und B13 (`einwilligungVollstaendig`) prüfen **dieselbe** Liste; ein Wert außerhalb der Liste ist `FORM` (`feld: 'erinnerung_hinweis_version'`) beziehungsweise keine Einwilligung. Ändert sich ein Wortlaut, bekommt er eine neue Kennung, die der Liste hinzugefügt wird. Die endgültige Liste und die Wortlaute legen Anwalt, B12 und B14 fest (Frage O25).

**Abmeldelink:** wirkt kontoweit (`erinnerung_mail: false`, `erinnerung_mail_zustimmung_am` gelöscht; Fassung und Merker bleiben). **Schalter an der Funktion:** Ohne die Schalter `bericht_erinnerung` und `bericht_import` in `config/features` kommt keine Mail; die Einwilligung bleibt gespeichert.

### 6.2 Originaldatei (Pflichtwahl, Z Ä4)

- Wahl `kontolux`: Die App packt die **unveränderte** Datei im Browser als ZIP und legt sie unter `users/{uid}/plattformberichte/{import_id}.zip` ab (nicht im Firestore, nicht über den Worker). Ist die Eingabe schon ein ZIP, wird sie nicht neu gepackt. [Z Ä4, Z B8]
- Storage-Regeln (`A:storage.rules`, geprüft): Anlegen erlaubt für den Eigentümer mit bestätigter E-Mail, `application/zip` (und `application/x-zip-compressed`) erlaubt, Größe **kleiner als** `10 * 1024 * 1024` = 10.485.760 Bytes; **Überschreiben nur** für `logo` und `sammelbelege/…`, also nicht für diesen Pfad; **Löschen** für alle Dateien gesperrt; Lesen nur der Eigentümer. `storage.rules` bleibt unverändert. [`A:storage.rules:6-16`]
- Gepackt 10.485.760 Bytes oder mehr: Wahl `selbst` mit Hinweis (kein Upload). Das ist eine **technische** Grenze der Storage-Regel, keine Vertragsgrenze (Abschnitt 11); der Upload zählt in keinem Kontingent (Q8). Ob für `plattformberichte` eine höhere Grenze gelten soll (AX 4: etwa 50 MB) oder die App den Import nach Monaten teilt, ist offen (Frage O21); `storage.rules` bleibt vorerst unverändert. [Z Ä4]
- **Wiederholung nach gescheitertem `buchen`:** Existiert das Objekt schon (Überschreiben ist gesperrt), lädt die App es und prüft es mit `archivPruefen` gegen `original_sha256` (die Deflate-Ausgabe kann sich schon mit einem Browser-Update ändern; deshalb nicht neu packen und vergleichen); bei Erfolg übernimmt sie Größe und `archiv_sha256` des vorhandenen Objekts und fährt ohne neuen Upload fort, sonst Wahl `selbst` mit Hinweis. Der Worker prüft bei `modus: 'kontolux'` mit **einem** Storage-Metadaten-GET (1 Unteranfrage) Existenz und Größe (`archiv_groesse`); sonst `ARCHIV_FEHLT` (Zusatzfeld `grund`: `nicht_gefunden`, `groesse_abweichend`). [AS L4, Q7, AW N-B8-5]
- Dieselbe Datei nach einem Profil-Update bekommt ein neues Protokoll (`profil_version` im Hash) und einen neuen ZIP-Pfad (doppelte Ablage); die Zeilen bleiben über den Tagesindex idempotent. Hingenommen. [AS Nr. 9]
- Wahl `selbst`: Der Worker schreibt den Bestätigungszeitpunkt ins Protokoll (`original_archiv_bestaetigt_am`). Der angezeigte Hinweistext (`original_archiv_hinweis_version`) sagt ausdrücklich, dass die in Kontolux gespeicherten Zeilen die Originaldatei **nicht ersetzen** und dass bei Verlust der Datei der Beleg fehlt; Vorschlag der Bestätigung: "Ich bewahre die Originaldatei 10 Jahre selbst auf. Mir ist klar, dass die in Kontolux gespeicherten Zeilen sie nicht ersetzen." (Frage O23). [Z B9, AX 4]
- Prüferzugriff: `plattformberichte` kommt in `PRUEFER_DATEI_ORDNER` (`W:worker.js:4433`; Liste dort heute: `kasse`, `belege`, `rechnungen`, `mahnungen`, `sammelbelege`, `uploads`). Das ist **Abnahmepunkt** von B9 (Änderung) und B18 (Test: Prüfer-Link kann die ZIP unter `plattformberichte/` lesen): Seit Version 4 liegt der vollständige Inhalt allein im Originalarchiv, der Prüferzugriff ist damit die einzige Quelle für den maschinellen Datenzugriff nach § 147 Abs. 6 AO. [Z Ä16, AX 2.1, AX 6.1]

### 6.3 Aktion `einstellungen`: Anfrage

Positivliste der Felder (alle optional außer `aktion`, `anfrage_id`; mindestens ein Änderungsfeld). **`plattform` ist Pflicht, sobald ein Plattformfeld gesetzt wird** (`original_archiv`, `ku_13b_hinweis_bestaetigt`, `regeln_setzen`, `regeln_loeschen`, `konto_ref_liste`). Die **Kontofelder** `erinnerung_mail`, `erinnerung_hinweis_version`, `erinnerung_hinweis_gesehen` dürfen ohne `plattform` kommen und wirken immer auf das Kontodokument `_konto` (Abschnitt 6.1a), auch wenn zugleich eine Plattform genannt ist:

| Feld | Typ |
|---|---|
| `aktion` | `'einstellungen'` |
| `anfrage_id` | `^[A-Za-z0-9_-]{8,64}$` |
| `plattform` | Abschnitt 1 (nur bei Plattformfeldern Pflicht) |
| `original_archiv` | `'kontolux'` \| `'selbst'`, dazu `hinweis_version` (Text, höchstens 40 Zeichen) |
| `erinnerung_mail` | Boolean (Kontofeld, Abschnitt 6.1a); bei `true` ist `erinnerung_hinweis_version` Pflicht; `true` setzt der Client nur nach ausdrücklichem Ja des Nutzers, nie als Vorbelegung |
| `erinnerung_hinweis_version` | Kennung aus der festen Liste (Abschnitt 6.1a), höchstens 40 Zeichen |
| `erinnerung_hinweis_gesehen` | `true` (Kontofeld): Hinweisfenster gezeigt und beantwortet oder geschlossen; setzt `erinnerung_hinweis_gesehen_am`, **nie** eine Einwilligung |
| `ku_13b_hinweis_bestaetigt` | `true`, dazu `ku_13b_hinweis_version` (Text, höchstens 40 Zeichen) |
| `ungeprueft_hinweis_bestaetigt` | **Version 6.** Nur `true` (kein Widerruf), dazu `ungeprueft_hinweis_version` aus der festen Liste (4.9); nur für die fünf Plattformen aus 4.9 und nur mit dem Schalter `bericht_import_ungeprueft`; für Stripe oder PayPal `FORM` (`feld: 'ungeprueft_hinweis_bestaetigt'`). Setzt `ungeprueft_hinweis_bestaetigt_am` mit der Uhr des Workers; Audit nennt nur Plattform und Feldname |
| `regeln_setzen` | Liste (höchstens 50) von `{ regel_id, ziel, art_roh, vorzeichen, profil_id, profil_version }`; der Worker rechnet `regel_id` nach |
| `regeln_loeschen` | Liste (höchstens 50) von `regel_id` |
| `konto_ref_liste` | Liste (höchstens 5) von `konto_ref` |

**Antwort 200:** `{ "ok": true, "plattform": "stripe", "gesetzt": ["original_archiv", "erinnerung_mail"], "status": { …Felder aus 6.1 ohne `regeln`… }, "konto": { `erinnerung_mail`, `erinnerung_hinweis_version`, `erinnerung_hinweis_gesehen_am` (ohne Zeitstempel der Zustimmung als Pflicht: er darf mitkommen) } }` (`plattform` und `status` nur, wenn eine Plattform genannt war; die App liest beim Öffnen der Einstellungen neu, nie aus dem Zwischenspeicher, weil der Abmeldelink den Schalter ändern kann).
**Fehler:** `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`, `FORM` (Wert ungültig, auch eine Fassungskennung außerhalb der Liste), `SCHLUESSEL_UNBEKANNT`, `EMAIL_NICHT_BESTAETIGT` (nur bei `erinnerung_mail: true`), `KONFLIKT`.
**Schreibt:** `plattformbericht_status/{plattform}` (Plattformfelder) und/oder `plattformbericht_status/_konto` (Kontofelder; Vorbedingung `updateTime`, bei Neuanlage `exists=false`) und einen Audit-Eintrag (nur Feldnamen und Weg). Die Einwilligung setzt nur der Worker (der Client kann `plattformbericht_status` nicht schreiben). [T 3.16, Z Ä7]

**Pflichten für die Einwilligung (Version 4, AY B-M1; verbindlich für B9, danach Opus-Gegenlesung des Wegs der Einwilligung in B9 und B12 vor dem Einschalten):**
1. **Zeitpunkte nur vom Server.** `erinnerung_mail_zustimmung_am` und `erinnerung_hinweis_gesehen_am` setzt der Worker mit seiner Uhr, nie aus der Anfrage (kein Zeitfeld in der Positivliste), und `erinnerung_mail_zustimmung_am` nur beim Übergang auf `true`.
2. **Nur feste Fassungskennungen** (Liste in 6.1a), auch in `einwilligungVollstaendig` (B13): dieselbe Liste; sonst `FORM` beziehungsweise keine Einwilligung.
3. **Widerruf löscht:** `erinnerung_mail: false` löscht `erinnerung_mail_zustimmung_am` (Fassung und Merker bleiben); der Abmeldelink tut dasselbe.
4. **Nur mit bestätigter E-Mail-Adresse:** `erinnerung_mail: true` wird nur angenommen, wenn das Token eine bestätigte Adresse trägt (`emailVerified`, oder ein Google-Anbieter mit gleicher Adresse, dieselbe Regel wie `verifyFirebaseToken`, `W:worker.js:2031-2037`); sonst 403 `EMAIL_NICHT_BESTAETIGT`, nichts geschrieben. Widerruf braucht das nicht. Ob die ganze Route `emailVerifiedRequiredPaths` (`W:worker.js:720-725`) aufnimmt, entscheidet B9; die Einwilligung verlangt es in jedem Fall.
5. **Keine Vorbelegung:** Schließen oder "Später entscheiden" schreibt höchstens `erinnerung_hinweis_gesehen_am`.
6. **Audit** mit Weg (`popup` oder `schalter`, aus der Fassung abgeleitet), ohne Adresse und ohne Beträge.

---

## 7. Endpunkt `POST /plattformbericht`

### 7.1 Gemeinsames

- Authentifizierung wie die anderen `regel/`-Endpunkte: Firebase-ID-Token; der Router setzt `body.userId`, die UID kommt nie aus dem Body. [`W:regel/gemeinsam.js:30-40` Grundprüfung]
- Pflichtfelder jeder Anfrage: `aktion`, `anfrage_id` (`^[A-Za-z0-9_-]{8,64}$`, `W:regel/gemeinsam.js:8`). Antwort: `{ "ok": true, … }` oder `{ "ok": false, "fehler": [ { "code": "…" } ], …Zusatzfelder }` (`fehlerAntwort`, `W:regel/gemeinsam.js:17-19`).
- **Prüfreihenfolge** (T 3.13, wie `W:regel/kasse.js:7-9`, `:146-160`): 1. Grundprüfung (Größe, `anfrage_id`) 2. Schalter `bericht_import` (für **`vorschau` und `buchen`** mit `plattform = 'paypal'` zusätzlich `bericht_import_paypal`, sonst `PAYPAL_NUR_LESEN`; Nicht-Piloten sehen die PayPal-Vorschau nur im Browser, ihre Zeilen gehen nie an den Worker) 3. Steuerprofil bereit (`PROFIL_FEHLT`) 4. AGB-Mindestfassung `AGB_MINDESTFASSUNG_BERICHT`, **fail-closed** (leerer Wert schaltet nichts frei) 5. Aktion bekannt, Positivliste, Formprüfung jeder Zeile (dazu seit Version 5 die Tabelle der Währungen ohne 2 Nachkommastellen: fehlt `WAEHRUNG_STELLEN`, setzt der Endpunkt es hier, Abschnitt 2a) 6. Festschreibung des Zeitraums (409 nur für diesen Tag) 7. Unteranfragen-Budget vorab rechnen (`U ≤ 400`, Abschnitt 11, sonst `BUDGET_ERSCHOEPFT`), Plan bilden, dann je Aufruf **ein** `:commit` 8. bei Konflikt höchstens 3 Wiederholungen (ganze Prüfung läuft neu), danach 409 `KONFLIKT`.
- Keine Beträge, Kundendaten oder Zeileninhalte in Logs und Audit. [Z Gemeinsame Regeln Nr. 5, T 3.13]
- Mit allen Schaltern aus antwortet der Worker 503 `VORUEBERGEHEND_ABGESCHALTET` mit `grund: 'FEATURE_AUS'` (`featureAusAntwort`, `W:regel/gemeinsam.js:22-24`); die Vertragsbezeichnung dafür ist `FEATURE_AUS`. [Z B9 Abnahme]

**Fehlercodes** (Vertragsnamen; HTTP-Status in Klammern):

| Code | Status | Bedeutung | Fundstelle |
|---|---|---|---|
| `FEATURE_AUS` | 503 | Schalter aus (Wire-Form `VORUEBERGEHEND_ABGESCHALTET`, `grund FEATURE_AUS`) | [Z B1] |
| `AGB_FASSUNG` | 403 | Zustimmung zur Mindestfassung fehlt (das Kassenbuch nennt den Code `AGB_FEHLT`, `W:regel/kasse.js:156`; die App behandelt beide gleich) | [Z B1, Ä8] [Annahme: Name] |
| `PROFIL_FEHLT` | 403 | Steuerprofil nicht bestätigt | [Z B1, `W:regel/kasse.js:154`] |
| `FORM` | 400 | Feldwert oder Zeile ungültig; Zusatzfeld `feld` (Name, nie der Wert) und `zeile` (Index) | [Z B1] |
| `SCHLUESSEL_UNBEKANNT` | 400 | Feld nicht in der Positivliste; auch ein Schlüssel von `zusatz`, der nicht in der Positivliste des Profils steht (Abschnitt 4.4), und das entfallene Feld `extra` | [W-API 6] |
| `AKTION_UNBEKANNT` | 400 | `aktion` fehlt oder unbekannt | [W-API 6, `W:regel/kasse.js:158`] |
| `BODY_ZU_GROSS`, `BODY_UNGUELTIG`, `ANFRAGE_ID_UNGUELTIG` | 400 | Grundprüfung | [`W:regel/gemeinsam.js:32-40`] |
| `NICHT_ANGEMELDET` | 401 | kein gültiges Token | [`W:regel/gemeinsam.js:34`] |
| `NUR_VORSCHAU` | 403 | **Version 6, Fixrunde.** `buchen` für ein Profil mit `nur_vorschau` (4.9). Zusatzfelder `plattform`, `meldung` | [Fixrunde O29] |
| `UNGEPRUEFT_NICHT_BESTAETIGT` | 403 | **Version 6.** Aktion (außer `einstellungen`) für eine der fünf Plattformen aus 4.9, aber die Bestätigung nach 4.9 fehlt oder gilt nicht (kein Zeitpunkt, Fassung nicht in der Liste, andere Plattform). Zusatzfelder `plattform` und `meldung` (deutsch). Nichts gelesen, nichts geschrieben | [Paket 5b] |
| `PAYPAL_NUR_LESEN` | 403 | `vorschau` oder `buchen` für PayPal, aber `bericht_import_paypal` für dieses Konto aus (die App zeigt dann nur die Browser-Vorschau) | [Z B1, B9, Ä10, AS M3] |
| `ARCHIV_FEHLT` | 409 | Wahl `kontolux` ohne `archiv_sha256` und `archiv_pfad`, gar keine Wahl, `original.modus` weicht vom gespeicherten `original_archiv` ab, oder das Archivobjekt fehlt bzw. hat andere Größe (Zusatzfeld `grund`: `modus_abweichend`, `nicht_gefunden`, `groesse_abweichend`) | [Z B1, B9, AS L3, L4] |
| `FESTGESCHRIEBEN` | 409 | Der Zeitraum dieses Tages ist festgeschrieben; Zusatzfelder `zeitraum`, `weg` (`entsperren`, der Standardweg) und `wege` (`['entsperren','ausnehmen']`, Abschnitt 7.3); nichts geschrieben; die Zeilen stehen als `ZEITRAUM_FESTGESCHRIEBEN` unter "Prüfen" | [Z B1, T 3.13 Punkt 6, AS M12] |
| `KONFLIKT` | 409 | Wettlauf (Tagesindex, Protokoll, Auszahlung, Status) auch nach 3 Versuchen | [T 3.13, `W:regel/kasse.js:57`] |
| `BELEG_VORHANDEN` | 409 | Die Beleg-ID ist schon belegt; nur dieser Tag bricht ab; Zusatzfeld `beleg_id` | [T 3.7, Z B1] |
| `SUMME_ABWEICHUNG` | 409 | Die Nachrechnung des Workers weicht von `summen_app` oder den bestätigten Summen ab; nichts geschrieben | [T 3.19 Nr. 5, Z B1] |
| `KU_13B_HINWEIS_FEHLT` | – | **kein HTTP-Fehler**: erscheint als `gebuehren_offen[].code` in der Antwort (Gebühren eines Kleinunternehmers nach § 13b ohne Bestätigung des Banners) | [Z Ä9, B6] |
| `KU_13B_GOLDENTEST_OFFEN` | – | **kein HTTP-Fehler**: `gebuehren_offen[].code` (und `grund_offen`), wenn bei einem Kleinunternehmer-Konto `ku_13b_goldentest_gruen` nicht `true` ist (Zusatzfeld `grund`: `goldentest_rot`, `zeitraum_offen`; Abschnitt 7.3) | [B6 Nr. 8 und 9, AU Q18] |
| `ANBIETER_LAND_FEHLT` | – | **kein HTTP-Fehler**: `gebuehren_offen[].code`, wenn die Steuerart `RC_13B_EU` bestätigt ist, für das Profil aber kein Sitzland des Anbieters in den Daten steht (Version 6: alle fünf Profile aus 4.9); die Gebühr wird nicht gebucht (Abschnitt 8) | [Paket 5b] |
| `RC_EINGANG_AUS` | – | **kein HTTP-Fehler**: `gebuehren_offen[].code` (und `grund_offen`), wenn die Steuerart `RC_13B_EU` bestätigt ist, aber die Kern-Option `rc_eingang` des Kontos aus ist (der Kern schlösse den Beleg aus, Abschnitt 8) | [AU Q18 B-1] |
| `PROFIL_UNGEPRUEFT` | – | **kein HTTP-Fehler**: `hinweise[].code` in `vorschau` und `buchen` bei einem ungeprüften Profil (Zusatzfelder `pruefstufe`, `kopf_quelle`) | [Paket 5b] |
| `GEBUEHR_BEI_PRUEFEN` | – | **kein HTTP-Fehler und kein Zeilencode**: erscheint als `hinweise[].code` in `vorschau` und `buchen` (Gebührenteil von Zeilen unter "Prüfen", Abschnitt 3) | [AW M-B6-5, B6] |
| `EMAIL_NICHT_BESTAETIGT` | 403 | `einstellungen` mit `erinnerung_mail: true`, aber keine bestätigte E-Mail-Adresse im Token (Abschnitt 6.3) | [AY B-M1] |
| `IMPORT_UNBEKANNT` | 404 | `import_id` hat kein Protokoll (`nachtrag`, `zurueckziehen`) | [Annahme] |
| `AUSZAHLUNG_UNBEKANNT` | 404 | kein Auszahlungsdatensatz | [Annahme] |
| `BANK_BEREITS_ZUGEORDNET` | 409 | Auszahlung ist schon einer anderen Bankzeile zugeordnet, **oder** die Bankzeile (Fingerabdruck) ist schon einer anderen Auszahlung zugeordnet (Zusatzfeld `seite`: `auszahlung` \| `bankzeile`) | [Annahme, AS M13] |
| `OFFENE_PUNKTE` | 409 | `monat_vollstaendig: true` bei offener `WIEDERGUTSCHRIFT` im Monat; Zusatzfeld `punkte` | [AS 3.5] |
| `NICHT_ZURUECKZIEHBAR` | 409 | Beleg oder Tag festgeschrieben, oder Import nicht gebucht | [Annahme] |
| `SCHLUESSEL_FEHLT` | 503 | Signaturschlüssel (HMAC) nicht gesetzt; Buchung verweigert (fail-closed) | [`W:regel/plattform-signatur.js:24-26` Gegenstück, Frage Q9] |
| `PLAN_INKONSISTENT` | 500 | Die interne Probe des Plans schlägt fehl (Belegsummen weichen von den Komponenten der verpackten Zeilen ab); nichts geschrieben; kein Kundenfehler | [B6 Nr. 8 und 14] |
| `BUDGET_ERSCHOEPFT`, `LESEFEHLER` | 503 | Unteranfragen-Budget `U > 400` (Abschnitt 11) oder Lesefehler; nichts geschrieben; die App teilt kleiner | [W-API 6] |

### 7.2 Aktion `vorschau` (schreibt nichts)

**Anfrage, Positivliste:**

| Feld | Typ, Regel | Pflicht |
|---|---|---|
| `aktion` | `'vorschau'` | ja |
| `anfrage_id` | siehe 7.1 | ja |
| `plattform`, `konto_ref` | Abschnitt 1 (`konto_ref` Standard `standard`) | `plattform` ja |
| `profil_id`, `profil_version` | Abschnitt 1 | ja |
| `pruefstufe`, `kopf_quelle` | Abschnitt 1 und 4.9 (Version 6); Pflicht bei den fünf neuen Profilen, bei Stripe und PayPal höchstens `pruefstufe: 'geprueft'` | bedingt |
| `datei_sha256` | SHA-256 (hex, 64 Zeichen) der **unveränderten** Datei | ja |
| `datei_groesse` | ganze Zahl, Bytes | ja |
| `tag` | Berliner Tag aller Zeilen | ja |
| `teil`, `teile` | ganze Zahlen ab 1, `teil <= teile <= 200` (Standard 1 und 1) | nein |
| `zeilen` | Liste normalisierter Zeilen (Abschnitt 2), Grenzen Abschnitt 11 | ja |
| `summen_app` | Map `"<art>\|<waehrung>"` → `{ n, brutto_cent, gebuehr_cent, netto_cent }` über die **gesendeten, entdoppelten** Zeilen dieses Aufrufs (Abschnitt 2, "Doppelter Schlüssel"; ohne ausgelassene und lokal geprüfte Zeilen, Abschnitt 2a; fehlt `summen_app` oder ist es keine Map: `FORM`, `feld: 'summen_app'`, AW M-B6-3) | ja |
| `zeitzone_datei` | `'utc'` \| `'europe_berlin'`, nur Stripe `created` ohne `_utc` (bestätigt ohne Vorauswahl) | nein |
| `auszahlungen` | wie in 7.3 (optional; ohne sie meldet die Vorschau `betrag_cent` und `differenz_cent` als `null`) | nein |
| `zusatz_version` | ganze Zahl, Version der Positivliste (Abschnitt 4.2), nach der die App `zusatz` gebildet hat; unbekannt: `FORM` | ja |
| `spalten` | `{ gesamt, rollen, zusatz, ignoriert, zusatz_verworfen, kopf_sha256 }`, Zählung der Spalten der Datei (Abschnitt 4.5) | ja |
| `saldo_vor_cent` | Map `"<WAEHRUNG>"` → ganze Zahl: Saldo vor der zeitlich ersten Zeile des Aufrufs je Währung, wie die Vorzeile der Datei ihn nennt (nur PayPal). Belegt den Anfang der Saldenkette (Abschnitt 5 Nr. 2); ein falscher Wert macht die Kette rot. Die Reihenfolge der Zeilen hat keine Bedeutung (Abschnitt 2) | nein |

Die Vorschau gleicht die Zeilen mit Webhook-Belegen ab (Abschnitt 8) und mit dem Tagesindex (schon gebuchte Zeilen).

**Antwort 200:**

```
{
  "ok": true,
  "import_id": "<32 hex>",
  "tag": "JJJJ-MM-TT", "teil": 1, "teile": 1,
  "zeilen": { "gesamt": n, "neu": n, "schon_gebucht": n },
  "klassen": { "<art>|<waehrung>": { "n": n, "brutto_cent": n, "gebuehr_cent": n, "netto_cent": n } },
  "deckung": { "gedeckt": n, "moeglicherweise_gedeckt": n, "fehlt_im_webhook": n, "betrag_weicht_ab": n },
  "belege_geplant": [ { "beleg_id": "… oder null, solange die ID von einer fehlenden Bestätigung abhängt (Gebühr ohne Steuerart)", "bericht_art": "gebuehr|einnahme|korrektur", "gebuehr_art": "transaktion|sonstige|streit oder null", "steuerschluessel": "…", "land": "…", "waehrung": "EUR", "anzahl": n, "summe_cent": n, "buchbar": true|false, "grund_offen": "KU_13B_HINWEIS_FEHLT|KU_13B_GOLDENTEST_OFFEN|RC_EINGANG_AUS|GEBUEHR_STEUERART_FEHLT|BESTAETIGUNG_FEHLT|BESTRITTEN_OFFEN|FESTGESCHRIEBEN" } ],
  "gebuehren_offen": [ { "code": "…", "summe_cent": n } ],
  "gebuehr_erwartet": { "summe_cent": n },
  "hinweise": [ { "code": "GEBUEHR_BEI_PRUEFEN", "pruefen_code": "…", "waehrung": "EUR", "anzahl": n, "summe_cent": n } ],
  "pruefen": [ { "code": "…", "anzahl": n, "beispiele": [ { "z": "…", "tag": "…", "art_roh": "…", "netto_cent": n } ] } ],
  "regeln_angewandt": [ { "regel_id": "…", "ziel": "…", "anzahl": n, "summe_netto_cent": n, "angelegt_am": "…" } ],
  "auszahlungen": [ { "auszahlung_ref": "…", "summe_netto_cent": n, "betrag_cent": n oder null, "differenz_cent": n oder null } ],
  "summenprobe": { "ok": true, "abweichung_cent": 0 },
  "paket_vorschau": { "pakete": n, "bytes": n }
}
```

`beispiele` enthält höchstens 20 Zeilen je Code und nie Personendaten. Antwort höchstens 100 KB [Annahme]. Der `belege_geplant`-Eintrag einer Erstattung oder Rückbuchung ohne Tagesbestätigung hat `buchbar: false` mit `grund_offen: 'BESTAETIGUNG_FEHLT'` (die Beleg-ID ist von der Bestätigung unabhängig und steht trotzdem da). Eine Rückbuchung ohne Antwort auf "bestritten" hat `buchbar: false` mit `grund_offen: 'BESTRITTEN_OFFEN'`. `belege_geplant` zeigt alle Belege, auch wenn die ganze Zeile wegen einer Bestätigung wartet (Abschnitt 7.3, Wirkung Nr. 1). `gebuehr_erwartet.summe_cent` ist der Wert, den die App in `bestaetigungen.gebuehr_steuerart.gebuehr_summe_cent` zurückschickt (Definition in 7.3). `auszahlungen[]` trägt zusätzlich `betrag_cent` und `differenz_cent` (`null`, wenn die Datei den Betrag nicht nennt). Gebühren von Zeilen, deren Altbestand `stripe_fee_<ref>` schon vorhanden ist, erscheinen unter `deckung` als `gedeckt` und nicht in `belege_geplant`. **Fehler:** alle Codes aus 7.1 außer `ARCHIV_FEHLT`, `BELEG_VORHANDEN`, `OFFENE_PUNKTE` (die Vorschau liest nur; `PAYPAL_NUR_LESEN` gilt auch hier); `FESTGESCHRIEBEN` wird hier nicht als Fehler, sondern als `belege_geplant[].buchbar=false` mit `grund_offen: 'FESTGESCHRIEBEN'` gemeldet. [Annahme]

**`hinweise[]` ist ein gemeinsames Hinweisfeld (Version 5, B6 Frage 2).** Es enthält in dieser Reihenfolge: `{ code: 'DUBLETTEN', anzahl }` (beim Entdoppeln entfernte Dublettenzeilen des Aufrufs, nur wenn > 0), `{ code: 'EINNAHME_STEUERFALL_UNBEKANNT', anzahl }` (Einnahme-Sammelbelege mit Steuerfall `UNBEKANNT`, nur wenn > 0), `{ code: 'RUECKBUCHUNG_OFFEN', anzahl }` (Rückbuchungen, die auf die Antwort zu `bestritten` warten, nur wenn > 0), `{ code: 'WIEDERGUTSCHRIFT_OFFEN', anzahl }` (Zeilen mit `WIEDERGUTSCHRIFT`, nur wenn > 0) und danach je Prüfen-Code und Währung (aufsteigend nach `pruefen_code`, dann `waehrung`) `{ code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code, waehrung, anzahl, summe_cent }` (Abschnitt 3; leer, wenn keine Zeile unter "Prüfen" einen Gebührenteil trägt). Alle Hinweise ändern weder `buchbar` noch den Protokollstatus und sind kein Fehler. Der Endpunkt reicht das Array unverändert durch; die App zeigt die ihr bekannten Codes und ignoriert unbekannte. Begründung: Der Plan hat die vier Hinweise seit Version 3, ein zweites Feld brächte nur eine zweite Prüfung.

**Beispiel (erfunden, Stripe, 14.10.2026):**

Anfrage:

```json
{
  "aktion": "vorschau", "anfrage_id": "TEST_vorschau_0001", "plattform": "stripe", "konto_ref": "standard",
  "profil_id": "stripe_payout_itemized", "profil_version": 1,
  "datei_sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", "datei_groesse": 48213,
  "tag": "2026-10-14", "teil": 1, "teile": 1, "zeitzone_datei": "utc",
  "zusatz_version": 1,
  "spalten": { "gesamt": 40, "rollen": 16, "zusatz": 3, "ignoriert": 21, "zusatz_verworfen": 0, "kopf_sha256": "b7e0c41d9a2f58630e1d7a94c3b58f02a6d19e47c0b3825f7d64a1e9083cf5b2" },
  "summen_app": {
    "verkauf|EUR": { "n": 1, "brutto_cent": 5950, "gebuehr_cent": -114, "netto_cent": 5836 },
    "erstattung|EUR": { "n": 1, "brutto_cent": -2000, "gebuehr_cent": 0, "netto_cent": -2000 }
  },
  "zeilen": [
    { "z": "3f9a1c52b7d04e68a1c93be07d5f2a84", "ref": "txn_TEST_0001", "bezug_ref": "pi_TEST_0001", "auszahlung_ref": "po_TEST_0001",
      "art": "verkauf", "art_roh": "charge", "zeit_utc": "2026-10-14T09:12:44Z", "tag": "2026-10-14",
      "brutto_cent": 5950, "gebuehr_cent": -114, "netto_cent": 5836, "waehrung": "EUR",
      "land": { "code": "DE", "quelle": "karte" }, "artikel": "TEST Kurs Einsteiger",
      "profil_id": "stripe_payout_itemized", "profil_version": 1,
      "zusatz": { "available_on_utc": "2026-10-16 00:00:00", "payment_method_type": "card", "card_brand": "visa" } },
    { "z": "c04e7b19a2d85f36e1b70c9a4d28f563", "ref": "txn_TEST_0002", "bezug_ref": "pi_TEST_0001", "auszahlung_ref": "po_TEST_0001",
      "objekt_ref": "re_TEST_0001",
      "art": "erstattung", "art_roh": "refund", "zeit_utc": "2026-10-14T15:40:02Z", "tag": "2026-10-14",
      "brutto_cent": -2000, "gebuehr_cent": 0, "netto_cent": -2000, "waehrung": "EUR",
      "profil_id": "stripe_payout_itemized", "profil_version": 1,
      "zusatz": { "available_on_utc": "2026-10-16 00:00:00" } }
  ]
}
```

Antwort (Gebühren-Steuerart noch nicht bestätigt, Erstattung ohne Webhook und ohne Tagesbestätigung):

```json
{
  "ok": true, "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14", "teil": 1, "teile": 1,
  "zeilen": { "gesamt": 2, "neu": 2, "schon_gebucht": 0 },
  "klassen": {
    "verkauf|EUR": { "n": 1, "brutto_cent": 5950, "gebuehr_cent": -114, "netto_cent": 5836 },
    "erstattung|EUR": { "n": 1, "brutto_cent": -2000, "gebuehr_cent": 0, "netto_cent": -2000 }
  },
  "deckung": { "gedeckt": 1, "moeglicherweise_gedeckt": 0, "fehlt_im_webhook": 0, "betrag_weicht_ab": 0 },
  "belege_geplant": [
    { "beleg_id": null, "bericht_art": "gebuehr", "steuerschluessel": "gebuehr/-/transaktion/-", "land": "-", "waehrung": "EUR", "gebuehr_art": "transaktion", "anzahl": 1, "summe_cent": 114, "buchbar": false, "grund_offen": "GEBUEHR_STEUERART_FEHLT" },
    { "beleg_id": "beleg_pb_9e27d4b0a1c85f3672b0e4d19a8c7f60", "bericht_art": "korrektur", "steuerschluessel": "korrektur/-/-/-", "land": "-", "waehrung": "EUR", "gebuehr_art": null, "anzahl": 1, "summe_cent": 2000, "buchbar": false, "grund_offen": "BESTAETIGUNG_FEHLT" }
  ],
  "gebuehren_offen": [ { "code": "GEBUEHR_STEUERART_FEHLT", "summe_cent": 114 } ],
  "gebuehr_erwartet": { "summe_cent": 114 },
  "hinweise": [],
  "pruefen": [],
  "regeln_angewandt": [],
  "auszahlungen": [ { "auszahlung_ref": "po_TEST_0001", "summe_netto_cent": 3836, "betrag_cent": null, "differenz_cent": null } ],
  "summenprobe": { "ok": true, "abweichung_cent": 0 },
  "paket_vorschau": { "pakete": 1, "bytes": 1342 }
}
```

### 7.3 Aktion `buchen` (je Aufruf **ein** Tages-Commit)

**Anfrage:** alle Felder von `vorschau` (7.2), dazu (Positivliste):

| Feld | Typ, Regel | Pflicht |
|---|---|---|
| `aktion` | `'buchen'` | ja |
| `original` | `{ modus: 'kontolux' \| 'selbst', original_sha256, archiv_sha256, archiv_pfad, archiv_groesse }`. Bei `kontolux` sind `archiv_sha256` (64 hex) und `archiv_pfad` (`users/<uid>/plattformberichte/<import_id>.zip`, der Worker prüft den Pfad auf die eigene UID und `import_id`) Pflicht, sonst `ARCHIV_FEHLT`. Ist die Eingabe ein ZIP, gilt `archiv_sha256 == original_sha256`. `modus` muss gleich `plattformbericht_status.original_archiv` sein, sonst `ARCHIV_FEHLT` (`grund: 'modus_abweichend'`). Bei `kontolux` prüft der Worker mit einem Storage-Metadaten-GET Existenz und Größe (Abschnitt 6.2) | ja |
| `tage_erwartet` | Liste der Berliner Tage der ganzen Datei (höchstens 400), in jedem Aufruf gleich; bestimmt, wann das Protokoll `gebucht` wird | ja |
| `zeitraum` | `{ von, bis }` der Datei (Tage) | ja |
| `auszahlungen` | Liste (höchstens 50) von `{ auszahlung_ref, datum, betrag_cent, waehrung }`: Gesamtbetrag laut Datei (Stripe: Summe `net` der übrigen Zeilen je `automatic_payout_id`; PayPal: Betrag der Abbuchungszeile). Jeder Tagesaufruf sendet die Liste erneut; der **erste** gespeicherte `betrag_cent` gilt, eine Abweichung ergibt `SUMME_ABWEICHUNG` mit `feld: 'auszahlungen'` | nein |
| `tage_ausnehmen` | Liste (höchstens 400) von Berliner Tagen, die der Nutzer **bewusst nicht** buchen will; nur zulässig für Tage, deren Zeitraum festgeschrieben ist (Weg b, unten), sonst `FORM` (`feld: 'tage_ausnehmen'`). In jedem Aufruf gleich | nein |
| `bestaetigungen` | siehe unten | nein |
| `zeilen_gesamt`, `app_version`, `kern_version` | ganze Zahl; Text höchstens 40 Zeichen | ja |

**`bestaetigungen`** (Positivliste): [T 2 Nr. 5, Z Ä3, Ä11, X2 Nr. 15]
- `gebuehr_steuerart`: `{ wert: 'RC_13B_EU' \| 'STEUERFREI_LAUT_ANBIETER' \| 'DE_UST_AUSGEWIESEN' \| 'UNKLAR', hinweis_version, gebuehr_summe_cent }` (`gebuehr_summe_cent` = Summe der Gebührenbeträge > 0 aller **neuen** Zeilen des Aufrufs (nicht schon `g` oder `o` im Index), die **nicht** durch Altbestand `stripe_fee_<ref>` gedeckt sind und **nicht** unter "Prüfen" stehen, als positive Zahl, **unabhängig** davon, ob die Zeile wegen einer anderen Bestätigung (Einnahme, Erstattung) wartet; die Vorschau meldet den Wert als `gebuehr_erwartet.summe_cent`, denn die Vorschau kennt keine `bestaetigungen`. Ein Feld für Gebührenrückgaben gibt es in Version 3 nicht, weil Zeilen mit Rückgabe unter "Prüfen" stehen; Abschnitt 3. [B6 Nr. 1]). Der Worker vergleicht `wert` mit `profil/settings.plattform_gebuehr_steuerart.<plattform>.wert` (muss gleich sein, sonst bleiben die Gebühren offen mit Code `GEBUEHR_STEUERART_ABWEICHT`) und `gebuehr_summe_cent` mit seiner Nachrechnung (sonst `SUMME_ABWEICHUNG`). Die bestätigte Steuerart gilt für alle Gebühren des Aufrufs. Fehlt die Angabe: Gebühren offen (`gebuehren_offen`, Code `GEBUEHR_STEUERART_FEHLT`). [T 3.8]
- `einnahme_fehlt`: Boolean (Bestätigung für alle `fehlt_im_webhook`-Zeilen dieses Tages). Steuerfall bleibt `UNBEKANNT` (Frage O8). [T 3.9, Z 1.1 Schluss]
- `erstattung_tag`: Boolean (Bestätigung für alle Erstattungen ohne Webhook dieses Tages). [Z Ä3]
- `rueckbuchungen`: Liste (höchstens 40) von `{ z, bestritten: true \| false \| null }`. `null` heißt "Weiß ich noch nicht". Keine Vorauswahl in der App. Eine Rückbuchung ohne Eintrag in `rueckbuchungen` gilt wie `bestritten: null` (offen, `s: 'o'`; der Gebührenteil der Zeile wird gebucht). [Z Ä11, X2 Nr. 15, B6 Nr. 12]

**Wirkung (ein `:commit` je Tag, Vorbedingungen):** [T 3.13, Z B9]
1. Paket(e) `plattformpakete/{paket_id}` (`exists=false`), Abschnitt 10.2. Aufgenommen werden alle Zeilen des Aufrufs, **außer** Zeilen, deren Buchung an einer fehlenden Bestätigung hängt (Gebühr ohne Steuerart, `fehlt_im_webhook` ohne `einnahme_fehlt`, Erstattung ohne `erstattung_tag`): Sie werden weder gepackt noch indexiert und beim nächsten Aufruf neu geplant (Antwort `zeilen.offen`). Es wartet immer die **ganze Zeile**, sobald **eine** ihrer Teilbuchungen an einer fehlenden Bestätigung hängt (auch wenn nur ihr Gebührenteil fehlt): Eine Zeile wird nie halb gebucht, sonst entstünde beim nächsten Aufruf eine Doppelbuchung. Die Vorschau zeigt trotzdem alle Belege (`belege_geplant`, `buchbar: false`). [Annahme, B6 Nr. 2]
2. Tagesindex `plattformtage/{plattform}_{konto_ref}_{tag}` (Vorbedingung `updateTime`, Neuanlage `exists=false`), Abschnitt 10.3.
3. Belege `dokumente/{beleg_id}` (`exists=false`, `gesperrt: true`, `gesperrt_durch: ['plattformbericht']`), Abschnitt 8.
4. Tagesbewegung gebündelt: ein Inkrement auf `tagesdaten/{tag}` (Einnahmen) und auf `profil/settings.ausgabe_<tag>` (Ausgaben), je Beleg ein Dokument `tagesbuchungen/tb_<beleg_id>` mit `exists=false` (Wiederholung scheitert an der Vorbedingung, statt doppelt zu erhöhen). [T 3.13, Z B9 S10]
5. Auszahlungsdatensätze (Abschnitt 10.4), Protokoll (Abschnitt 10.1, `tage_gebucht` per `appendMissingElements`), Audit-Kopf (`updateTime`), Belegzähler.
6. **Zähler (nur Messung, nie Grenze):** Im Tages-Commit ein **Inkrement-Write** `schreibe.erhoehen(belegZaehlerPfad(…), …, { anzahl: n, zeilen: m })` auf `users/{uid}/webhook_processed/zaehler_belege_{JJJJ-MM}`: `n` = Zahl der neu gebuchten Belege, `m` = Zahl der neu indexierten Zeilen dieses Commits (ein Inkrement je Commit). Monat = Monat des Buchungszeitpunkts in Berlin (Q17 beantwortet). `n` ist die Zahl der Belege des Commits, `m` zählt nur Zeilen, die vor dem Commit nicht im Index standen (den Vorgängerstatus liest der Worker aus dem Index, der Plan allein kennt ihn nicht). `zaehleBeleg` (eigener Commit, `W:regel/integr-fundament.js:72-75`, Aufruf `W:worker.js:8210`) bleibt unverändert und wird hier **nicht** aufgerufen. Der Bericht-Import prüft den Zähler nie (Abschnitt 11, Q27 beantwortet). [Z Ä15, AS L8, B6 Hinweise]
7. Mindestens **1 Sekunde Abstand** zwischen zwei Tages-Commits desselben Kontos, sobald `profil/settings` betroffen ist (die App sendet die Tage nacheinander). Das gilt unabhängig vom Paid-Plan. [T 3.13, Z B9 Regeln]

Weitere Regeln:
- Schreibt der Aufruf nichts Neues (alle Zeilen schon im Index): Antwort 200 mit `ergebnis: 'nichts_zu_buchen'`. Ein zweiter Import derselben Datei bucht nichts. [Z B9 Abnahme]
- Ist das Protokoll dieses `import_id` schon `gebucht`: `ergebnis: 'nichts_zu_buchen'`, `grund: 'IMPORT_SCHON_GEBUCHT'`.
- Korrektur-/Rückbuchungszeilen je Aufruf höchstens 40, **gezählt nach Anwendung der Regeln** (eine Zeile, die eine Regel zur Erstattung macht, zählt mit; ebenso `G` und `K` im Budget, Abschnitt 11; AW M-B6-2) (technisch: Commit-Größe und Unteranfragen); mehr: `FORM`, die App teilt in `teil`. [Annahme]
- **Festgeschriebener Tag (M12).** Stripe-Berichte grenzen nach Auszahlungsdatum ab; eine Datei kann Tage festgeschriebener Monate enthalten. `buchen` für einen solchen Tag schreibt nichts und antwortet 409 `FESTGESCHRIEBEN` mit `weg`; seine Zeilen sind `ZEITRAUM_FESTGESCHRIEBEN` ("Prüfen"). Zwei Wege: (a) `entsperren`: der Nutzer hebt die Festschreibung auf und wiederholt den Import (idempotent, gebucht wird nur das Fehlende); (b) `ausnehmen`: der Nutzer bestätigt, den Tag **nicht** zu buchen (`tage_ausnehmen`); der Worker prüft die Festschreibung, vermerkt `tage_ausgenommen[]` im Protokoll (Audit, nur Tage) und zählt den Tag für `status` wie einen gebuchten (`tage_erwartet ⊆ tage_gebucht ∪ tage_ausgenommen`). Der Plan liefert `weg: 'entsperren'` und `wege`; mit `tage_ausnehmen` (nur bei festgeschriebenem Tag) endet er ohne Fehler mit `ausgenommen: true`. Eine Buchung in einem offenen Zeitraum ersatzweise gibt es nicht ohne Rücksprache. `monat_vollstaendig` gilt nach **Transaktionstag**, nicht nach Datei (Abschnitt 7.6, B13). [Annahme]
- **Deckung vor Gebühr.** Der Altbestand `stripe_fee_<ref>` (Abschnitt 9.1 Weg G) gilt je Zeile; nur nicht gedeckte Gebühren gehen in den Gebührenbeleg.
- Der Worker rechnet den Plan aus den Zeilen selbst nach und vergleicht mit `summen_app`; Abweichung lehnt ab (`SUMME_ABWEICHUNG`). [T 3.19 Nr. 5]
- Kern-Voraussetzung und Kleinunternehmer-Sperre (reine Funktion): **Reihenfolge der Gründe für `RC_13B_EU` (Version 5, B6 Frage 5):** 1. `GEBUEHR_STEUERART_ABWEICHT` (die bestätigte Steuerart weicht von der Einstellung ab), 2. `RC_EINGANG_AUS`, 3. die KU-Sperren (b) vor (c); der erste zutreffende Grund gilt, es steht genau einer je Aufruf in `gebuehren_offen` und `grund_offen`. Begründung: Zuerst muss die bestätigte Steuerart überhaupt gelten, dann die Kern-Voraussetzung, dann erst die Sperre der Kleinunternehmer. (a) `RC_13B_EU` bei ausgeschalteter Kern-Option `rc_eingang` des Kontos ergibt `gebuehren_offen` mit Code `RC_EINGANG_AUS` (für alle Konten, geht den KU-Sperren vor; Abschnitt 8). (b) `RC_13B_EU` bei Steuerstatus `ku` am Tag ohne `ku_13b_hinweis_bestaetigt_am` ergibt `KU_13B_HINWEIS_FEHLT`. (c) `RC_13B_EU` bei Steuerstatus `ku` und `ku_13b_goldentest_gruen !== true` ergibt `KU_13B_GOLDENTEST_OFFEN` (Zusatzfeld `grund`: `goldentest_rot`, `zeitraum_offen`). **Q18 ist beantwortet (ja):** Der Goldentest B3 ist grün (Commit `668ada4`: 25 Tests, 16 Mutanten rot). Der Endpunkt setzt `ku_13b_goldentest_gruen` auf `true`, **wenn** B3 grün ist (Konstante des Builds) **und** die Voraussetzungen B-1 (`gegenpartei.land` aus dem Plattformprofil, `rc_eingang` an) und B-2 (bestätigter Voranmeldungszeitraum im Steuerprofil) erfüllt sind (Abschnitt 8); sonst `false` (vorsichtig). Mit grünem Test und erfüllten Voraussetzungen entfällt die dauerhafte Sperre, es bleibt die Bestätigung des Banners (b). Die Sperren treffen nur `RC_13B_EU`; `STEUERFREI_LAUT_ANBIETER` (PayPal) bleibt frei. [Z Ä9, B3, B6, AU Q18]
- Streitgebühr erbt die Steuerart der Transaktionsgebühr desselben Anbieters. [T 3.8, J1 laut T]

**Antwort 200:**

```
{
  "ok": true,
  "ergebnis": "gebucht" | "nichts_zu_buchen" | "teilweise",
  "import_id": "…", "tag": "…", "teil": 1, "teile": 1,
  "pakete": [ "pp_stripe_20261014_5c1e0a9d7b3f_1_1" ],
  "belege": [ { "beleg_id": "…", "bericht_art": "gebuehr|einnahme|korrektur", "summe_cent": n } ],
  "zeilen": { "neu": n, "schon_gebucht": n, "offen": n, "pruefen": n },
  "gebuehren_offen": [ { "code": "…", "summe_cent": n } ],
  "offene_rueckbuchungen": [ "<z>" ],
  "hinweise": [ { "code": "GEBUEHR_BEI_PRUEFEN", "pruefen_code": "…", "waehrung": "EUR", "anzahl": n, "summe_cent": n } ],
  "auszahlungen": [ { "auszahlung_ref": "…", "status": "bank_offen|differenz|fremdwaehrung", "differenz_cent": n } ],
  "protokoll": { "status": "teilweise|gebucht", "tage_gebucht": n, "tage_erwartet": n }
}
```

**Fehler:** alle Codes aus 7.1 (`FESTGESCHRIEBEN`, `KONFLIKT`, `BELEG_VORHANDEN`, `SUMME_ABWEICHUNG`, `ARCHIV_FEHLT`, `PAYPAL_NUR_LESEN`, …) für **diesen** Tag; die App setzt mit dem nächsten Tag fort, weil der Tagesindex gebuchte Zeilen kennt.

**Beispiel (erfunden):** Anfrage = Beispiel aus 7.2 mit `"aktion": "buchen"` und

```json
{
  "original": { "modus": "kontolux", "original_sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                "archiv_sha256": "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
                "archiv_pfad": "users/TESTUID0001/plattformberichte/5c1e0a9d7b3f48268e0d4a1c9b7f3e52.zip", "archiv_groesse": 9120 },
  "tage_erwartet": ["2026-10-14"], "zeitraum": { "von": "2026-10-14", "bis": "2026-10-14" },
  "auszahlungen": [ { "auszahlung_ref": "po_TEST_0001", "datum": "2026-10-16", "betrag_cent": 3836, "waehrung": "EUR" } ],
  "bestaetigungen": {
    "gebuehr_steuerart": { "wert": "RC_13B_EU", "hinweis_version": "2026-11-1", "gebuehr_summe_cent": 114 },
    "erstattung_tag": true
  },
  "zeilen_gesamt": 2, "app_version": "TEST", "kern_version": "2026.11.28-28"
}
```

Antwort:

```json
{
  "ok": true, "ergebnis": "gebucht", "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14", "teil": 1, "teile": 1,
  "pakete": ["pp_stripe_20261014_5c1e0a9d7b3f_1_1"],
  "belege": [
    { "beleg_id": "beleg_pb_b41f7a2e0c9d4368a5e1d7f20b83c6a9", "bericht_art": "gebuehr", "summe_cent": 114 },
    { "beleg_id": "beleg_pb_9e27d4b0a1c85f3672b0e4d19a8c7f60", "bericht_art": "korrektur", "summe_cent": 2000 }
  ],
  "zeilen": { "neu": 2, "schon_gebucht": 0, "offen": 0, "pruefen": 0 },
  "gebuehren_offen": [], "offene_rueckbuchungen": [], "hinweise": [],
  "auszahlungen": [ { "auszahlung_ref": "po_TEST_0001", "status": "bank_offen", "differenz_cent": 0 } ],
  "protokoll": { "status": "gebucht", "tage_gebucht": 1, "tage_erwartet": 1 }
}
```

### 7.4 Aktion `nachtrag` (einzelner Korrekturbeleg nach späterer Antwort)

Zweck: Eine Rückbuchung mit `bestritten: null` blieb im Tagesindex `s: 'offen'`; jetzt liegt die Antwort vor. Ein **eigener Commit**, nur dieser Beleg. [Z Ä11, B1, B9]

**Anfrage:** `aktion: 'nachtrag'`, `anfrage_id`, `plattform`, `konto_ref`, `import_id`, `tag`, `z` (Zeilenschlüssel der Rückbuchung), `bestritten` (`true` \| `false`; `null` ist hier nicht erlaubt), optional `bestaetigungen.erstattung_tag: true` (nicht nötig für Rückbuchungen). Weitere Felder: `SCHLUESSEL_UNBEKANNT`.

**Wirkung:** Der Worker liest die Zeile aus dem Paket (über den Tagesindex `p`), baut den Korrekturbeleg (Abschnitt 9), und schreibt in **einem** Commit: den Beleg (`exists=false`), die Tagesbewegung (`tb_<beleg_id>`, ein Inkrement), den Tagesindex (Vorbedingung `updateTime`: `s` von `offen` auf `gebucht`), das Protokoll (Vermerk in `nachtraege[]`), Audit, Zähler (+1). Das Paket bleibt unverändert.

**Antwort 200:** `{ "ok": true, "ergebnis": "gebucht", "beleg_id": "…", "z": "…", "protokoll": { "status": "…" } }`; ist die Zeile schon `gebucht`: `ergebnis: 'nichts_zu_buchen'`.
**Fehler:** `IMPORT_UNBEKANNT`, `FESTGESCHRIEBEN`, `KONFLIKT`, `BELEG_VORHANDEN`, `FORM` (`z` nicht `offen`), `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`, `PAYPAL_NUR_LESEN`.

**Beispiel (erfunden):**

```json
{ "aktion": "nachtrag", "anfrage_id": "TEST_nachtrag_0001", "plattform": "stripe", "konto_ref": "standard",
  "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-20", "z": "8d21f6a0c3b94e57d0a18f2b6c7e4953", "bestritten": false }
```

```json
{ "ok": true, "ergebnis": "gebucht", "beleg_id": "beleg_pb_2a6f9c0d4e8b41735f1a9d6c0b2e8f47", "z": "8d21f6a0c3b94e57d0a18f2b6c7e4953", "protokoll": { "status": "gebucht" } }
```

### 7.5 Aktion `auszahlung_bank`

Zweck: Eine Bankzeile einer Auszahlung zuordnen. Die App sendet erst nach Bestätigung durch den Nutzer. [T 3.11, T 3.13]

**Anfrage:** `aktion: 'auszahlung_bank'`, `anfrage_id`, `plattform`, `konto_ref`, `auszahlung_ref`, `bank`: `{ datum (Tag), betrag_cent, fingerabdruck }` (`fingerabdruck`: strenger Umsatz-Fingerabdruck der App, Text `^[A-Za-z0-9]{1,32}$`, keine IBAN im Klartext, `A:kontoauszug.js:575-584`), `zugeordnet_durch` (`'automatisch'` \| `'nutzer'`; `automatisch` heißt: Vorschlag der App, vom Nutzer bestätigt), `nutzer_bestaetigt: true` (Pflicht in beiden Fällen).

**Wirkung:** im selben Commit ein **Sperrdokument** `plattformbank/{plattform}_{konto_ref}_{fingerabdruck}` (`exists=false`, Inhalt `{ auszahlung_ref, zugeordnet_am }`): Eine Bankzeile gehört nur **einer** Auszahlung; Wiederholung derselben Zuordnung ist idempotent (Worker liest das Sperrdokument vorher), eine andere Auszahlung ergibt `BANK_BEREITS_ZUGEORDNET` (`seite: 'bankzeile'`). Auszahlungsdatensatz (Vorbedingung `updateTime`): `bank` gesetzt, `zugeordnet_am`, `zugeordnet_durch`; Status `bank_zugeordnet`, wenn `bank.betrag_cent == betrag_cent` und `differenz_cent == 0`, sonst `differenz` (gebucht wird dabei nichts, J2 6(d) "Differenz größer 0,00 EUR führt zu Klärung"). Fremdwährungsauszahlungen bleiben `fremdwaehrung`. Audit-Eintrag (nur IDs). [T 3.6 d, T 3.11]

**Antwort 200:** `{ "ok": true, "auszahlung_ref": "…", "status": "bank_zugeordnet" | "differenz", "differenz_cent": n }`.
**Fehler:** `AUSZAHLUNG_UNBEKANNT`, `BANK_BEREITS_ZUGEORDNET`, `KONFLIKT`, `FORM`, `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`.

**Beispiel (erfunden):**

```json
{ "aktion": "auszahlung_bank", "anfrage_id": "TEST_bank_0001", "plattform": "stripe", "konto_ref": "standard", "auszahlung_ref": "po_TEST_0001",
  "bank": { "datum": "2026-10-16", "betrag_cent": 3836, "fingerabdruck": "7a3k9x2m4q" }, "zugeordnet_durch": "nutzer", "nutzer_bestaetigt": true }
```

```json
{ "ok": true, "auszahlung_ref": "po_TEST_0001", "status": "bank_zugeordnet", "differenz_cent": 0 }
```

### 7.6 Aktion `monat_vollstaendig`

**Anfrage:** `aktion`, `anfrage_id`, `plattform`, `konto_ref`, `monat` (`JJJJ-MM`), `vollstaendig` (Boolean; `false` hebt die Markierung auf), `import_ids` (Liste, höchstens 10, jeweils 32 hex), optional `offene_punkte_bestaetigt` (`true`).
**Wirkung:** `monat_vollstaendig` gilt nach dem **Transaktionstag** der Zeilen (nicht nach dem Zuschnitt der Datei): Ein Monat darf erst `vollstaendig: true` werden, wenn die Berichte seine Tage abdecken; die Erinnerungslogik (B13) richtet sich danach. `vollstaendig: true` ist nicht möglich, solange im Monat eine **offene `WIEDERGUTSCHRIFT`** steht (Index `s: 'w'`, Abschnitt 10.3): `OFFENE_PUNKTE` mit `punkte: ['WIEDERGUTSCHRIFT']`, es sei denn, die Anfrage trägt `offene_punkte_bestaetigt: true` (ausdrückliche Bestätigung des Nutzers, ins Audit). `plattformbericht_status/{plattform}.monate.<monat> = { vollstaendig, markiert_am, import_ids }` (Vorbedingung `updateTime`), Audit (Monat, Zahl der Importe). Sie schaltet erst die Rückrichtung (Webhook ohne Bericht) für diesen Monat frei. [T 3.4 Rückrichtung, T 3.13]
**Antwort 200:** `{ "ok": true, "monat": "2026-10", "vollstaendig": true, "markiert_am": "<ISO>" }`.
**Fehler:** `FORM`, `KONFLIKT`, `OFFENE_PUNKTE`, `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`.

**Beispiel (erfunden):**

```json
{ "aktion": "monat_vollstaendig", "anfrage_id": "TEST_monat_0001", "plattform": "stripe", "konto_ref": "standard", "monat": "2026-10", "vollstaendig": true,
  "import_ids": ["5c1e0a9d7b3f48268e0d4a1c9b7f3e52"] }
```

```json
{ "ok": true, "monat": "2026-10", "vollstaendig": true, "markiert_am": "2026-11-05T08:00:00Z" }
```

### 7.7 Aktion `zurueckziehen`

Zweck: Fehlerhaften Import zurücknehmen, **je Tag ein Aufruf**. [T 3.13, Z B9]

**Anfrage:** `aktion`, `anfrage_id`, `plattform`, `konto_ref`, `import_id`, `tag`.
**Wirkung (ein Commit je Tag):** Jeder Bericht-Beleg des Tages erhält einen **Storno-Gegenbeleg** (ID `beleg_pbs_<sha256(uid|beleg_id|storno)[0:32]>`, `exists=false`, `storno_von: <beleg_id>`, gegengleiche Beträge, `gesperrt: true`), sofern der Zeitraum nicht festgeschrieben ist (Datum und Rechnungsnummer des Gegenbelegs tragen den **Tag des Originalbelegs**, Abschnitt 8); die Tagesbewegung wird gegengebucht (`tb_<storno-beleg_id>`); die Indexeinträge der Zeilen dieses Imports werden entfernt, gleich welchen Status (`g`, `o`, `p`, `f`, `w`; Vorbedingung `updateTime`); Pakete **bleiben unverändert**, der Vermerk steht im Tagesindex (`zurueckgezogen_pakete[]`) und im Protokoll (`tage_zurueckgezogen[]`); Protokollstatus `zurueckgezogen`, wenn alle Tage zurückgezogen sind. [T 3.13 "Storno-Korrekturbeleg"] [Annahme: Storno-Gegenbeleg statt Flag `storniert`, Frage O9]
**Antwort 200:** `{ "ok": true, "import_id": "…", "tag": "…", "ergebnis": "zurueckgezogen" | "nichts_zu_tun", "storno_belege": [ "…" ], "protokoll": { "status": "…", "tage_zurueckgezogen": n } }`.
**Fehler:** `IMPORT_UNBEKANNT`, `NICHT_ZURUECKZIEHBAR` (festgeschrieben), `FESTGESCHRIEBEN`, `KONFLIKT`, `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`.

**Beispiel (erfunden):**

```json
{ "aktion": "zurueckziehen", "anfrage_id": "TEST_zurueck_0001", "plattform": "stripe", "konto_ref": "standard", "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14" }
```

```json
{ "ok": true, "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14", "ergebnis": "zurueckgezogen",
  "storno_belege": ["beleg_pbs_6b0d3e9a1c7f4825a2e8d0b4c9f61e73", "beleg_pbs_0c9e4a7d2b6f4183e5a1d8c3b7f20a96"],
  "protokoll": { "status": "zurueckgezogen", "tage_zurueckgezogen": 1 } }
```

(Die Aktion `einstellungen` mit Anfrage, Antwort und Fehlern steht in Abschnitt 6.3. Beispiel: Anfrage `{ "aktion": "einstellungen", "anfrage_id": "TEST_einst_0001", "plattform": "stripe", "original_archiv": "kontolux", "hinweis_version": "2026-11-1", "erinnerung_mail": true, "erinnerung_hinweis_version": "bericht-erinnerung-schalter-v1" }`, Antwort `{ "ok": true, "plattform": "stripe", "gesetzt": ["original_archiv", "erinnerung_mail"], "status": { "original_archiv": "kontolux" }, "konto": { "erinnerung_mail": true, "erinnerung_hinweis_version": "bericht-erinnerung-schalter-v1" } }`; Einwilligung ohne Plattform: `{ "aktion": "einstellungen", "anfrage_id": "TEST_einst_0002", "erinnerung_mail": true, "erinnerung_hinweis_version": "bericht-erinnerung-popup-v1" }`.)

### 7.8 Plan-Schnittstelle (`planBilden`, B6)

`W:regel/plattformbericht-plan.js` ist eine reine Funktion (kein Netz, kein Firestore, keine Uhr); der Endpunkt liest vorher, was sie braucht, und übergibt es als `kontext`. **Ablauf je Aufruf** (`vorschau` und `buchen`):

1. `deckungBenoetigt(eingabe)` liefert `verkauf[]`, `erstattung[]` (Zeilenschlüssel `z`, auch Zeilen mit Regel) und `gebuehr_refs[]` (Stripe, für `stripe_fee_<ref>`) für die gebündelten Abfragen (Abschnitt 9.1, Budget Abschnitt 11).
2. `planBilden` mit `kontext.deckung` und `kontext.gebuehr_altbestand`.
3. Für jeden Beleg des Plans mit `korrektur` (`art`, `cent`, `tag`, `bezug_ref`, `objekt_ref`, `plattform_ref`, `basis`) ruft der Endpunkt `originalFinden` und `korrekturBauen` auf (Abschnitt 9.2). Kommt `{ grund }` zurück, setzt er `kontext.korrektur[z] = { grund }`.
4. Gab es mindestens einen Grund, rechnet er den Plan **ein zweites Mal**: Die Zeile wird `KORREKTUR_<GRUND>` unter "Prüfen", der Beleg entfällt. Erst dieser zweite Plan wird gebucht beziehungsweise als Vorschau gemeldet.

| `kontext`-Feld | Pflicht | Inhalt |
|---|---|---|
| `index` | **ja** | `{ zeilen: Map z16 → '<p>:<s>', pakete_anzahl }` (Tagesindex, Abschnitt 10.3): Objekt mit `zeilen`-Objekt und ganzzahligem `pakete_anzahl >= 0`. Fehlt er, würden schon gebuchte Zeilen doppelt gebucht |
| `festschreibung` | **ja** | `{ festgeschrieben` (Boolean)`, zeitraum }` |
| `steuerstatus` | **ja** | `'regel'` \| `'ku'` am Tag (der Plan liest zusätzlich `'kleinunternehmer'` als `'ku'`; der Endpunkt liefert nur `regel` oder `ku`) |
| `gebuehr_altbestand` | **ja bei Stripe** | Liste der `ref`, zu denen `stripe_fee_<ref>` vorhanden ist; PayPal braucht sie nicht |
| `regeln` | nein (Standard leer) | Map `regel_id` → Regel (Abschnitt 5) |
| `deckung` | nein | Map `z` → `{ ergebnis, quelle, beleg_id?, paket_id?, betrag_cent? }` (Abschnitt 9.1); fehlt das Ergebnis zu einer Zeile, ist sie `DECKUNG_FEHLT` |
| `korrektur` | nein | Map `z` → `{ grund }` aus `korrekturBauen` |
| `einstellungen` | nein (fehlende Felder gelten vorsichtig) | `{ gebuehr_steuerart` (Wert aus `profil/settings`), `ku_13b_hinweis_bestaetigt_am`, `ku_13b_goldentest_gruen` (Abschnitt 7.3), `rc_eingang` (Boolean, Kern-Option des Kontos), `gebuehr_rueckgabe_moeglich` (Version 3: immer `false`, Q28; der Schalter und `gebuehr_rueckgabe_summe_cent` entfallen im Code mit Version 4, Abschnitt 12 Nr. 18) `}` |
| `paket_zaehler_start` | nein | Abschnitt 10.2 (Standard 1) |
| `grenzen` | nein | optional `{ paket_bytes, paket_zeilen, unteranfragen_max }` |

**Fail-closed (Version 4, B6 Korrektur, AW H-B6-2, M-B6-3).** Fehlt ein Pflichtfeld oder hat es die falsche Form, lehnt der Plan mit `FORM` (`feld: 'kontext.<name>'`) ab und schreibt nichts (nie die unsichere Variante); ebenso `eingabe.summen_app` (`feld: 'summen_app'`). `deckungBenoetigt` läuft vor dem Lesen von Deckung, Altbestand und Summen und braucht deshalb nur `kontext.index`. **`PLAN_VERTRAG_VERSION`:** Der Plan-Code führt diese Konstante; sie steht im Stand `dec93fd` auf 3 und ist mit Version 4 **im Code auf 4 anzupassen** (Änderung in B6, mit den übrigen Nachzügen, Abschnitt 17); ein Test vergleicht sie mit `vertrag_version` dieser Datei.

**Ausgabe:** Klasse je Zeile; `belege[]` (Felder nach Abschnitt 8; `bericht_sig` und `steuer` über `schreibwegV2` setzt der Endpunkt, `kern` trägt die Kern-Eingabe; `netto_cent` **nur** bei `RC_13B_EU`, sonst `brutto_cent`, genau eines von beiden, vom Endpunkt ohne Umbenennung übernommen, Abschnitt 8; `rechnungsnr` unverändert übernehmen, Abschnitt 8); `pakete[]` (ohne `sig`, den HMAC setzt der Endpunkt); `index_pakete[]` und `index_eintraege` (`z16` → `'<p>:<s>'`, `p` setzt `pakete_anzahl` fort); `tagesbewegung` (`einnahmen_cent`, `ausgaben_cent` mit Vorzeichen, `eintraege[]` je Beleg `tb_<beleg_id>`); `auszahlungen_commit[]` (nur erstmals indexierte Zeilen, ohne Auszahlungszeilen); `offene_rueckbuchungen[]`; `offene_wiedergutschriften[]`; die Teile der Vorschau (Abschnitt 7.2); Fehler `FORM`, `SUMME_ABWEICHUNG`, `BUDGET_ERSCHOEPFT`, `FESTGESCHRIEBEN`, `PLAN_INKONSISTENT`; bei einem Fehler sind Pakete, Belege, Index und Bewegung leer. Der Plan rechnet `tag` (Berliner Tag aus `zeit_utc`), `z`, die Gleichung `brutto + gebuehr = netto` (Abschnitt 2a), `profil_id` und `profil_version` sowie die Größen (2.000 Zeilen, 40 Korrekturzeilen) nach; Positivliste der Felder, Zusatzspalten (Abschnitt 4) und Wertfilter prüft der Endpunkt; der Plan liest `steuer_einbehalt_cent` (`GEBUEHR_MIT_STEUER`) und aus `zusatz` die Spalten aus `pruefen_wenn_ungleich_null` (`ZUSATZBETRAG`), setzt `OBJEKT_REF_FEHLT` bei Regelzeilen ohne `objekt_ref` und meldet `hinweise` (`GEBUEHR_BEI_PRUEFEN`, Abschnitt 3). Die interne Probe `PLAN_INKONSISTENT` vergleicht die Belegsummen mit den Komponenten der verpackten Zeilen (Einnahme: Σ `brutto`, Gebühren, Korrekturen). [B6]

---

## 8. Bericht-Belege (Felder in `users/{uid}/dokumente`)

| Feld | Inhalt | Fundstelle |
|---|---|---|
| ID | `beleg_pb_<sha256(uid\|plattform\|konto_ref\|tag\|bericht_art\|steuerschluessel\|land\|waehrung\|sortierte Zeilenschlüssel)[0:32]>`; Zeilenschlüssel `z` aufsteigend, mit `,` verbunden. Korrekturbelege (ein `z` je Beleg) bilden die ID mit `bericht_art = 'korrektur'` und enthalten **nicht** die Antwort zu `bestritten`, damit `nachtrag` dieselbe ID erzeugt. Unabhängig von der Import-ID. Anlage mit `exists=false` | [T 3.7, Z Ä12] |
| `quelle` | `plattformbericht_<plattform>` (Plattformquelle ohne Kernänderung), `manuell: false`, `bezahlt: true`, `bezahlt_am: tag` | [T 3.7, T 1.2 B7] |
| `name`, `absender` | **Anzeigename der Plattform** (`Stripe` bzw. `PayPal`), nie Käuferdaten; sonst gäbe `kiBelegAbsender` Bericht-Belege roh an die KI weiter (AD N9, AN N-6) | [AS M5] |
| `bericht_art` | `gebuehr` \| `einnahme` \| `korrektur` (`kursdifferenz` reserviert, in Version 3 nie geschrieben) | [T 3.7] [Annahme: Reservierung, Abschnitt 12 Nr. 5] |
| `bericht` | `{ import_id, paket_ids[], zeilen_anzahl, sha256 }`; bei Korrekturbelegen zusätzlich `z`; **Version 6:** bei einem ungeprüften Profil (4.9) zusätzlich `pruefstufe: 'ungeprueft'` und `zu_pruefen: true` (nie bei Stripe und PayPal). `sha256` ist die SHA-256 über die Zeilenschlüssel des Belegs | [T 3.7] [Annahme: `z` am Korrekturbeleg] |
| `bericht_sig` | HMAC wie Abschnitt 10.2 über `uid`, `beleg_id` und das kanonische JSON von `bericht` | [T 3.7] |
| `gesperrt`, `gesperrt_durch` | `true`, `['plattformbericht']` | [T 3.7, T 1.2 B14] |
| `buchungstext` | ohne Personendaten, zum Beispiel "Stripe Gebühren 14.10.2026, 37 Zahlungen" | [T 3.7, J2 5(d)] |
| `rechnungsnr` | `PB-<JJJJMMTT>-<import_id[0:6]>-<beleg_id[9:21]>` (`beleg_id[9:21]` = die ersten 12 Hex-Zeichen der Beleg-ID nach dem Präfix `beleg_pb_`; 31 Zeichen, höchstens 36; DATEV-Belegfeld 1). **Kein Zähler** (Version 3: `<lfd>` zählte je Aufruf ab 1 und vergab dieselben Nummern in Teil- und Folgeaufrufen doppelt, AW M-B6-1): deterministisch und eindeutig je Beleg. Storno-Gegenbelege (`beleg_pbs_…`): `PBS-<JJJJMMTT>-<beleg_id[10:22]>`; `<JJJJMMTT>` ist der **Tag des Originalbelegs** (`tag` der Aktion `zurueckziehen`, Abschnitt 7.7; der Gegenbeleg gehört in denselben Berliner Tag und denselben Zeitraum, deshalb ist das Zurückziehen bei festgeschriebenem Zeitraum gesperrt); `beleg_id[10:22]` sind die ersten 12 Hex-Zeichen der Storno-Beleg-ID nach `beleg_pbs_` (Version 5, B6 Frage 7) [Annahme] | [T 3.7] [Annahme: Form] |
| `steuer` | über `schreibwegV2` wie Webhook-Belege; `herkunft: 'plattform'` | [T 3.7] |
| `gebuehr_steuerart` | bei `gebuehr`: `RC_13B_EU` \| `STEUERFREI_LAUT_ANBIETER` \| `DE_UST_AUSGEWIESEN` \| `UNKLAR` | [T 3.8] |
| `gebuehr_art` | bei `gebuehr`: `transaktion` \| `sonstige` \| `streit`. `rueckgabe` ist **reserviert und wird in Version 3 nie geschrieben** (Q28 = nein: Gebührenrückgaben stehen unter "Prüfen", Abschnitt 3) | [T 3.8, J1 laut T, AS H4; Version 3: AU Q28] |
| `aufbewahrung_bis` | `<JJJJ des Tages + 10>-12-31` | [T 3.6 b, J2 5(d)] |

**`steuerschluessel`** (Teil der ID, damit gleiche Inhalte gleiche ID ergeben; die ID eines Gebührenbelegs hängt von der bestätigten Steuerart ab, solange sie fehlt, meldet die Vorschau `beleg_id: null`): `<bericht_art>/<gebuehr_steuerart oder '-'>/<gebuehr_art oder '-'>/<satz_bp oder '-'>` [Annahme: Form] `land` ist bei Gebühren und Korrekturbelegen `-`.

**Abbildung Steuerart auf Kern-Eingabe** (T 3.8, T 1.2 B7):

| `gebuehr_steuerart` | Kern-Eingabe | Steuerfall |
|---|---|---|
| `RC_13B_EU` | `steuerwahl: 'reverse_charge_eu'`, Netto = Gebühr, `gegenpartei.land`, Kern-Option `rc_eingang` (unten) | `E_13B_EU_DL` |
| `STEUERFREI_LAUT_ANBIETER` | `steuerwahl: 'ohne_ust_ausgewiesen'`, Brutto = Gebühr (netto = brutto) | `E_INLAND_OHNE_VORSTEUER` |
| `DE_UST_AUSGEWIESEN` | `steuerwahl: 'inland_19'`, **Brutto** = Gebühr (`betrag.art: 'brutto'`) | `E_INLAND_VORSTEUER` |
| `UNKLAR` | `steuerwahl: 'weiss_nicht'`, Brutto = Gebühr | `UNBEKANNT` (Beleg wird gebucht, steht nicht in den Summen) |

**Negative § 13b-Position (Q28 = nein).** Der Kern nimmt keine negative § 13b-Position an (`PF_BETRAG`, `negative_zahlung`, `rc_korrektur`; der Goldentest B3-10 hält das als Wächter fest). Jede in den Kern geschriebene Rückgabe machte Kz 83 und die EÜR des ganzen Zeitraums zum Zwischenwert, auch für die richtigen Gebührenbelege. Deshalb schreibt der Worker **keinen** Rückgabebeleg und keinen Korrekturbeleg zu einer Gebühr in den Kern; der Rückfall `GEBUEHR_RUECKGABE` (ganze Zeile "Prüfen", Abschnitt 3) gilt **verbindlich**. Wird später eine § 17-Berichtigung im Kern gebaut (AU 7.3 Q28-3), ist B3-10 auf die Soll-Werte der Prüfung umzustellen und der Vertrag erhält Version 4.

**Kern-Eingabe der Gebühr (Q18, Voraussetzung B-1).** Der Gebührenbeleg geht über denselben Weg wie ein Webhook-Beleg in den Kern: `weg: 'kern-b'`, `richtung: 'eingang'`, `steuerwahl` laut Tabelle, `betrag: { cent, art }` mit `art: 'netto'` **nur bei `RC_13B_EU`**, sonst `art: 'brutto'` (siehe unten), `rechnungsdatum` = `leistungsdatum` = Tag der Gebühr, eine Zahlung am selben Tag, `kategorie` des Workers (Nebenkosten des Geldverkehrs). Für `RC_13B_EU` gehören zwingend dazu:
- `gegenpartei.land` = **Sitzland des Anbieters aus dem Plattformprofil**. Der Worker führt die Zuordnung `profil_id` → `anbieter_land` als Daten: `stripe_payout_itemized` → `IE`, `paypal_aktivitaet` → `LU` (**Version 6:** für die fünf Profile aus 4.9 gibt es keinen Eintrag; `RC_13B_EU` ergibt dort `gebuehren_offen` mit `ANBIETER_LAND_FEHLT`) (AU Q18 Abschnitt 4, Proben P1 und P13; Frage O15). Ohne Land schließt der Kern den Beleg aus (`rc_land_fehlt`). Das Feld `land` des Steuerschlüssels bleibt `-` (es ist nur Teil der Beleg-ID).
- die Kern-Optionen des Kontos mit **`rc_eingang`**, gebildet wie in der App (`optionenAusFeatures`, `A:regel/ausland-ui-logik.js:76` laut AU) und an den Kern übergeben. Ist die Option aus, wird `RC_13B_EU` **nicht gebucht** (`gebuehren_offen`, Code `RC_EINGANG_AUS`), weil der Kern den Beleg sonst ohne Summenwirkung schriebe.

**Netto oder brutto (Version 4, AW H-B6-1, B6 Korrektur).** Die Berichtsgebühr ist der abgezogene Betrag, also **brutto**. "Netto = Gebühr" gilt nur für `RC_13B_EU` (die Gebühr ist dort die Bemessungsgrundlage ohne ausgewiesene Steuer). Für `DE_UST_AUSGEWIESEN` geht der Betrag als `art: 'brutto'` in den Kern, der 19 % herausrechnet (Beispiel 11,90 € brutto: netto 10,00 €, Vorsteuer 1,90 €, nicht 19 % von 11,90 €); für `STEUERFREI_LAUT_ANBIETER` und `UNKLAR` ist netto gleich brutto, ebenfalls `art: 'brutto'`. Das Plan-Feld heißt `kern.netto_cent` (nur `RC_13B_EU`) oder `kern.brutto_cent` (alle anderen). **DATEV (B11):** Bei `DE_UST_AUSGEWIESEN` brutto mit BU 9; die Belegnummer ist `rechnungsnr` (eindeutig, oben). Der Goldentest deckt alle vier Steuerarten bis zur Kern-Ausgabe ab (B9, B3).

**Kleinunternehmer und § 13b (Q18 = ja).** Die Opus-Prüfung AU und der Goldentest B3 (Commit `668ada4`, grün) bestätigen: Für ein Kleinunternehmer-Konto rechnet der Kern eine § 13b-Gebühr (`E_13B_EU_DL`) mit Kz 46 (Netto in vollen Euro) und Kz 47 (19 %, aus der Summe des Zeitraums), **Kz 83 = Kz 47**, **Kz 67 = 0** (keine Zeile 41, keine Wirkung `rc_vorsteuer`), EÜR Kz 183 in Höhe der Zahlung (nichts in Kz 185) sowie `W_RC_KU_KEIN_VORSTEUERABZUG` und `HN_RC_KU_VORANMELDUNG`; beim Regelbesteuerten kommt Kz 67 in gleicher Höhe dazu, die Zahllast ist 0. Voraussetzungen und Pflichtinhalt des Banners (`ku_13b_hinweis_bestaetigt_am`, Abschnitt 6.1):
- **B-1:** `gegenpartei.land` und `rc_eingang` (oben).
- **B-2:** Hat das Steuerprofil keinen `voranmeldung_verlauf`, nimmt der Kern Quartale an und setzt Kz 83 auf Zwischenwert (`W_VORANMELDUNG_ANGENOMMEN`). Das Banner lässt den Voranmeldungszeitraum (Quartal vorbelegt) bestätigen und speichert ihn als `voranmeldung_verlauf`; ohne diese Bestätigung `KU_13B_GOLDENTEST_OFFEN` (`grund: 'zeitraum_offen'`).
- **B-3:** `kennzahlen['67']` ist `0`, nicht leer: Die App zeigt in Zeile 41 keinen Eintrag "0,00".
- **B-5:** Der Kern füllt in der 4a-Voranmeldung Zeile 23 (Kz 48, steuerfreie Kleinunternehmer-Umsätze) nicht. Das Banner weist darauf hin (laut ELSTER-Hilfe 2026 einzutragen; ob die Zeile in der reinen § 18 Abs. 4a-Voranmeldung Pflicht ist, ist offen, Frage O16).
- **B-6:** Die § 13b-Steuer erscheint in der EÜR (Kz 186) erst über eine **erfasste Zahlung ans Finanzamt**; das Banner weist darauf hin (Vorschlag aus Kz 47).
- **B-7:** Kz 47 aus der Summe des Zeitraums kann von einer DATEV-Summe je Beleg um Cent abweichen (`HN_RD_SUMME`); das ist kein Fehler.

Die Abbildung des Steuerfalls `STEUERFREI_LAUT_ANBIETER` auf den Kernnamen `E_INLAND_OHNE_VORSTEUER` ist in der Wirkung richtig (Betriebsausgabe ohne Vorsteuer, kein § 13b, Kz 46/47 leer; der Name ist nur Anzeige).

Vorschlag der App: Stripe `RC_13B_EU`, PayPal-Standardgebühr `STEUERFREI_LAUT_ANBIETER`, PayPal-Zusatzprodukte `UNKLAR`. Bestätigung erst durch den Nutzer; ohne Bestätigung nie buchen. [T 3.8, E-T8 in Z 1.1 Schluss] Keine Kernänderung. [Z Gemeinsame Regeln Nr. 3]

---

## 9. Deckungsschnittstelle `deckung` und Korrekturbeleg-Schnittstelle

### 9.1 `deckung` (Worker, gebündelt; der Plan liest nicht selbst, die Ergebnisse werden übergeben)

Die Deckung läuft **gebündelt** über Gleichheits- und `in`-Abfragen mit **höchstens 30 Werten** je Abfrage (Abschnitt 11, H5); nie ein Aufruf je Zeile. Stripe-Webhook-Einnahmen haben eine aus der Ereignis-ID abgeleitete Dokument-ID (`W:worker.js:7982`), also lässt sich `pi_…` nicht per `batchGet` auflösen, sondern nur über das Feld `plattform_ref`. Alle Abfragen laufen mit Eltern `users/{uid}` (`runQuery`); höchstens 6 gleichzeitig.

Eingabe je Zeile: `{ uid, plattform, art, ref, bezug_ref?, objekt_ref?, betrag_cent?, waehrung?, tag? }`. [Z Ä12, B1]

**Verkauf** (Bezugszahlung `bezug_ref` = PaymentIntent bzw. Capture-ID):
1. **Beleg mit `plattform_ref`:** `plattform_ref in ['<plattform>:<bezug_ref>', …]` (Form `stripe:<pi_…>`, `paypal:<capture>`, höchstens 80 Zeichen nach dem Doppelpunkt, nicht signiert), `typ = rechnung_ausgehend`, nicht gelöscht, nicht storniert. Genau ein Treffer mit gleichem Betrag in der Bruttowährung: `gedeckt`. Genau ein Treffer mit anderem Betrag: `betrag_weicht_ab`. Mehr als ein Treffer: `moeglicherweise_gedeckt`. [W-API 2.1, `W:regel/erstattung-korrektur.js:141-169` Muster]
2. **Tagesindex einer Paketzeile mit `herkunft: 'webhook'`:** Der Worker berechnet den Zeilenschlüssel wie in Abschnitt 2 und sucht ihn im Tagesindex (Abschnitt 10.3). Eintrag gefunden, dessen Paket `herkunft: 'webhook'` trägt: `gedeckt`. (Version 3 schreibt nur `herkunft: 'bericht'`; der Weg ist für F2 vorbereitet.) [Z Ä12]
3. **Altbestand ohne `plattform_ref`** (Stripe): Belege des Tages (Gleichheit `bezahlt_am == tag`, höchstens 10 Seiten) mit `buchungstext`, der `pi_…` der Zeile enthält, oder mit gleichem Betrag: `moeglicherweise_gedeckt`. PayPal-Altbestand: nur Betrag und Tag, ebenfalls `moeglicherweise_gedeckt`. Nie über E-Mail abgleichen. [T 3.13 "Webhook-Belege lesen", T 3.19 Altbestand, Frage O1]

**Erstattung und Rückbuchung (H2).** Die Webhook-Erstattung ist ein **Korrekturbeleg** (`refund.created` → `typ = rechnung_eingehend`, `erstattung: true`, `plattform_ref = <plattform>:<re_…>` bzw. Streit-ID, `W:worker.js:9311`, W-API 2.2); die Deckung sucht daher **diese** Belege über `objekt_ref`, nicht das Original:
- **Weg E1:** `plattform_ref in ['<plattform>:<objekt_ref>', …]` mit `typ = rechnung_eingehend` **und** `erstattung == true` (auch `erstattung_status: 'ohne_bezug'`), nicht gelöscht, nicht storniert. Genau ein Treffer mit gleichem Betrag (|brutto|): `gedeckt`. Ein Treffer mit anderem Betrag: `betrag_weicht_ab`. Mehrere: `moeglicherweise_gedeckt`.
- **Weg E1b:** Korrekturbelege mit `ursprung_id` = Beleg-ID des Originals (aus Weg 1 über `bezug_ref`) und gleichem Betrag am selben Tag (`ursprung_id in […]`, höchstens 30 Werte): `moeglicherweise_gedeckt`.
- Erst wenn E1 und E1b nichts finden: `nicht_gedeckt` (die Zeile ist `offen`).
- **Fehlt `objekt_ref`:** Stripe `source_id` ist für Erstattungen und Streitfälle **Pflichtspalte** im Profil (B7). Fehlt sie, gilt `moeglicherweise_gedeckt` mit `pruefen: 'OBJEKT_REF_FEHLT'`; die Zeile wird nie als `offen` gebucht. PayPal: `objekt_ref` ist der Transaktionscode der Zeile selbst; Deckung bis zur Antwort auf O1 nur `moeglicherweise_gedeckt`.

**Weg G (Gebühren, Stripe, M7).** Je Aufruf ein `batchGet` auf `dokumente/stripe_fee_<ref>` (`ref` = `balance_transaction_id` der Zeile; höchstens 50 Dokumente je Anfrage [Annahme]). Der Worker hatte früher einen Weg `POST /stripe-gebuehren` (`W:worker.js:4768-4790`, Route heute 410), der Gebührenbelege `stripe_fee_<txn>` mit `quelle: 'stripe_gebuehr'` anlegte. Bei Treffer ist der Gebührenteil der Zeile `gedeckt` und wird nicht noch einmal gebucht. Dazu zeigt der Steuerart-Dialog (B15) den Hinweis: "Hast du Stripe-Gebühren für diesen Zeitraum schon gebucht?", weil von Hand gebuchte Gebührenrechnungen der Worker nicht erkennt. PayPal-Gebühren: kein Altbestand-Weg.

Ausgabe: `{ ergebnis: 'gedeckt' | 'moeglicherweise_gedeckt' | 'betrag_weicht_ab' | 'nicht_gedeckt', quelle: 'beleg' | 'korrekturbeleg' | 'tagesindex' | 'altbestand' | 'gebuehr_altbestand' | null, beleg_id?, paket_id?, betrag_cent? }`. `gedeckt` über alle Wege wird gleich behandelt. `moeglicherweise_gedeckt` und `betrag_weicht_ab` werden **nie** als "fehlt im Webhook" oder als Korrekturbeleg gebucht; sie erscheinen in der Vorschau und stehen unter "Prüfen" (`pruefen: 'MOEGLICHERWEISE_GEDECKT'` bzw. `'BETRAG_WEICHT_AB'`; fehlt das Deckungsergebnis zu einer Zeile ganz, vorsichtig `'DECKUNG_FEHLT'`). [Z Ä12, Z B1 Punkt "Deckungsschnittstelle"]

### 9.2 Korrekturbeleg-Schnittstelle (Erstattung, Rückbuchung)

Gemeinsamer Erzeuger ist `korrekturBauen` mit `originalFinden` aus `W:regel/erstattung-korrektur.js` (nicht `korrektur.js rueckzahlungEntwurf`). [Z Ä14; Stand HEAD `a12bc18`: `originalFinden` `:141`, `kontoKern` `:226`, `korrekturBauen` `:244`]

**Eingaben an `originalFinden(fs, uid, info, quelle, weitereIds)`** (Testpflicht B9: `migrationsPlan` mit der Kombination Quelle `plattformbericht_*` und Original `stripe_webhook`, Q2): `info = { art: 'erstattung' | 'rueckbuchung', ref, bezugRef, abgeleiteteIds[] }`; **`quelle` ist die Webhook-Quelle des Originals** (`stripe_webhook`, `paypal_webhook`), nicht `plattformbericht_*`, weil `istOriginalKandidat` auf gleiche Quelle prüft (`:136`, Aufrufe `:145`, `:149`). `bezugRef` ist der `plattform_ref` der Zahlung (`stripe:<pi_…>`). Ergebnis `{ id, daten }` oder `{ grund }`. [Z B9, Frage Q2]

**Eingaben an `korrekturBauen({ fs, uid, profil, docId, tag, cent, art, bezugRef, orig, erst, felder, zeit, basis, optionen, fremdErst })`** (`:244`):
- `docId` = Beleg-ID nach Abschnitt 8, `tag` = Tag der Rückzahlung, `cent` = `|brutto_cent|` der Zeile (positiv; ein Gebührenanteil geht in die Gebühren, Abschnitt 3), `art` = `'erstattung'` | `'rueckbuchung'`, `orig` = `{ id, daten }`, `erst` = Altfelder der Erstattung (`betrag`, `quelle: 'plattformbericht_<plattform>'`, `createdAt`, `buchungstext`, `name` und `absender` **beide** = Plattformname, Abschnitt 8), `felder` = REST-kodierte Felder des Korrekturbelegs, `basis = { erstattung: true, korrektur_art, plattform_ref (der Erstattung, falls bekannt), datum: tag }`, `optionen` = Kern-Optionen des Kontos (`kontoKern`, `:226`; mit `plattform_erstattung` gelten K9 Restbetrag und K10 Kleinunternehmer), `fremdErst = null` in Version 1.
- Ergebnis `{ grund }` oder `{ zusatz, steuer, overrides, entfernen }`. Bei `{ grund }` bleibt die Zeile unter "Prüfen" mit `pruefen: 'KORREKTUR_<GRUND in Großbuchstaben>'`; der Endpunkt rechnet danach den Plan ein zweites Mal (Abschnitt 7.8).
- Gründe (`erstattung_grund`): `daten_unvollstaendig`, `fremdwaehrung`, `kein_bezug`, `profil_fehlt`, `status_nicht_regel`, `nicht_gefunden`, `mehrdeutig`, `original_nicht_bezahlt`, `original_nach_erstattung`, `original_satz_unklar`, `ueber_ursprungsentgelt`, `kern_summe`, `zeitraum_festgeschrieben`, `kern_lehnt_ab`, `drift`, `lesefehler` (`W:regel/erstattung-korrektur.js:39-40`) und **`kurs_offen`** (von `korrekturBauen` zurückgegeben, `:255`, fehlt aber in der exportierten Liste `ERSTATTUNG_GRUENDE`; in B9 ergänzen, Q23). [W-API 2.2, W-2b2 Abschnitt 3 W4]

**Felder am Korrekturbeleg:** `typ: 'rechnung_eingehend'`, `erstattung: true`, `korrektur_art`, `ursprung_id` (Beleg-ID des Originals), `plattform_ref` (der Erstattung), `datum` = Tag der Rückzahlung, `erstattung_status: 'zugeordnet'`, `schema_version: 2`, `steuer` (Korrekturbeleg des Kerns, `rueckzahlung { datum, betrag_cent }`), bei Rückbuchung `steuer.kennzeichen ∋ 'rueckbuchung'`, plus die Bericht-Felder aus Abschnitt 8. [W-API 2.2]

**Werte `korrektur_art`:** `'erstattung'` | `'rueckbuchung'`. Mehr kennt der Worker nicht (`ERSTATTUNG_ARTEN`, `:35`). `'wiedergutschrift'` aus Z B1 und `erstattung_voll`/`erstattung_teil` aus J3 10(d) gehören **nicht** in Version 3 (Abschnitt 12 Nr. 1 und 3); `gebuehr_erstattet` ist kein `korrektur_art`, sondern eine Gebührenrückgabe, die in Version 3 unter "Prüfen" steht (`GEBUEHR_RUECKGABE`, Abschnitt 3).

**`rueckbuchung.bestritten`:** `true` \| `false` \| `null`, am Beleg als `rueckbuchung: { bestritten }` **gespeichert** (für einen späteren Kennzahl-50-Ausbau). Die Antwort ändert heute **keine Kennzahl** und keine Zeile 51; der Kern setzt nur Kennzeichen `rueckbuchung` und Hinweis `W_RUECKBUCHUNG`. Der Buchungstext trägt zusätzlich den Hinweis aus `HINWEIS_RUECKBUCHUNG` (`:163`), solange `bestritten` nicht beantwortet ist. [Y V1, X1 Nr. 1 laut Z Ä11, X2 Nr. 15] Frage an den Nutzer ohne Vorauswahl: "Ja, er bestreitet sie" / "Nein" / "Weiß ich noch nicht". Bei "Weiß ich noch nicht" bleibt dieser Beleg unter "Prüfen" (Index `s: 'offen'`), der übrige Tag wird gebucht; später `nachtrag`. [Z Ä11]

**Kleinunternehmer:** `korrekturBauen` lässt Kleinunternehmer-Erstattungen mit der Kern-Option `plattform_erstattung` zu (Steuerfall `A_KU`, K10); ohne Option `status_nicht_regel`. Der Vertrag folgt dem Ergebnis des Erzeugers, nicht einer pauschalen Sperre (Abschnitt 12 Nr. 4). [W-2b2 W4, Y K10]

**Nie:** Korrekturbelege werden nicht verdichtet (jeder braucht seinen Bezug); die Summe der Minderungen darf das Ursprungsentgelt nicht übersteigen (`ueber_ursprungsentgelt`). [T 3.9, J3 10(d) Rechenregel Nr. 3]

---

## 10. IDs, Sammlungen und Protokoll

Alle Sammlungen unter `users/{uid}/`. Der Eigentümer liest, nur der Worker schreibt (`allow write: if false`). [T 3.16, Z B10]

### 10.1 Protokoll `plattformimporte/{import_id}`

`import_id` = erste 32 Zeichen (hex klein) von `sha256(uid|datei_sha256|profil_id|profil_version)`. [T 3.6 (a)] [Annahme: Version im Hash, damit dieselbe Datei mit neuem Profil ein eigenes Protokoll bekommt]
`import_id` und `paket_id` enthalten kein `konto_ref`: Stufe 3 kennt genau ein Konto je Plattform; vor einem zweiten Konto je Plattform ist der Vertrag zu ändern (sonst kollidiert dieselbe Datei am selben Tag; AW N-B6-5). [Annahme]

Felder (T 3.6 (a), Z B1): `plattform`, `konto_ref`, `profil_id`, `profil_version`, `vertrag_version` (= 5 für Stripe und PayPal, unverändert; = 6 für die fünf Profile aus 4.9), `pruefstufe`, `kopf_quelle` und `ungeprueft_hinweis_version` (Version 6, **nur** bei den fünf Profilen aus 4.9; bei Stripe und PayPal fehlen die drei Felder), `datei_sha256`, `dateigroesse`, `zeilen_anzahl` (je Klasse), `zeitraum { von, bis }`, `summen` (je Klasse und Währung), `abweichungen` (Codes), `bestaetigungen` (Gebühren-Steuerart, Einnahme fehlt, Rückbuchung bestritten, Regeln mit Zeitpunkt), `regeln_angewandt[]` (`{ regel_id, ziel, anzahl, summe_netto_cent }`), `zeitzone_datei`, `original_archiv` (`kontolux` \| `selbst`), `original_sha256`, `archiv_sha256`, `archiv_pfad` (`users/{uid}/plattformberichte/{import_id}.zip`), `original_archiv_bestaetigt_am` (bei `selbst`), `status` (`teilweise` \| `gebucht` \| `zurueckgezogen`), `tage_erwartet[]`, `tage_gebucht[]`, `tage_ausgenommen[]`, `tage_zurueckgezogen[]`, `nachtraege[]` (`{ z, am, bestritten }`), `paket_ids[]`, `beleg_ids[]`, `spalten` (`{ gesamt, rollen, zusatz, ignoriert, zusatz_verworfen, kopf_sha256 }`, Abschnitt 4.5; ersetzt `extra_nachgefiltert`), `zusatz_version`, `werte_nachgefiltert` (Zahl, Abschnitt 4.4), `app_version`, `kern_version`, `erstellt_am`, `aktualisiert_am`.

Das Protokoll wird mit dem ersten Tages-Commit angelegt (`exists=false`) und mit jedem weiteren per `updateTime` fortgeschrieben; der Status `vorschau` aus T entfällt, weil `vorschau` nichts schreibt (Abschnitt 12 Nr. 6). `status` wird `gebucht`, wenn `tage_erwartet ⊆ tage_gebucht ∪ tage_ausgenommen` und keine Rückbuchung `offen` (`s: 'o'`) ist, sonst `teilweise`. Zeilen mit Status `p`, `f` oder `w` im Index ("Prüfen") verhindern `gebucht` nicht, stehen aber in der Vorschau und im Prüfer-CSV. Daneben je Import ein `audit_log`-Eintrag mit `fingerabdruck` für den vorhandenen Dublettenweg und ein Eintrag in der Audit-Kette (`W:regel/audit.js`), ohne Beträge. [T 3.6 (a), Z Gemeinsame Regeln Nr. 5]

### 10.2 Tagespaket `plattformpakete/{paket_id}` (unveränderbar, Anlage `exists=false`)

- `paket_id = pp_<plattform>_<JJJJMMTT>_<quelle12>_<aufruf_teil>_<paket_nr>`; `quelle12` = die ersten 12 Zeichen von `import_id` (bei `herkunft: 'bericht'`) bzw. der Webhook-Lauf-Kennung (`quelle_ref`, bei `herkunft: 'webhook'`); `aufruf_teil` = `teil` des Aufrufs; `paket_nr` ab `paket_zaehler_start` (beim ersten Planen 1). Zeichen `[a-z0-9_]`. [T 3.6 (b)] [Annahme: zwei Zählfelder statt einem `<teil>`]
- Felder: `plattform`, `konto_ref`, `tag`, `monat`, `import_id`, `herkunft` (`'bericht'` \| `'webhook'`), `quelle_ref` (Import-ID oder später Webhook-Lauf), `teil`, `zusatz_version`, `zeilen` (**ein** Textfeld, kanonisches JSONL), `zeilen_anzahl`, `sha256`, `summen` (je Art und Währung), `beleg_ids[]` (nur die **eigenen** Bericht-Belege des Pakets, nicht die deckenden Belege gedeckter Zeilen), `aufbewahrung_bis`, `sig`. [T 3.6 (b), Z B1]
- **Kanonisches JSONL:** Je Zeile ein JSON-Objekt (normalisierte Zeile plus die Worker-Felder aus Abschnitt 2), Schlüssel rekursiv aufsteigend sortiert (inklusive `zusatz`), ohne Leerraum, UTF-8, Standard-JSON-Maskierung, Zeilen aufsteigend nach `z` (bytegenau), jede Zeile mit `\n` beendet. `sha256` = SHA-256 (hex klein) über die UTF-8-Bytes des Feldes `zeilen`. [T 3.6 (b)] [Annahme: Einzelheiten der Kanonisierung]
- **Teilung nach Bytes:** Ein Paket enthält höchstens **700.000 Bytes** im Feld `zeilen` (UTF-8); die Zeilenzahl (höchstens 2.000 je Paket) ist nur die zweite Grenze. Grund: `zusatz` und `artikel` vergrößern die Zeilen (seit Version 4 begrenzt: höchstens 40 Zusatzschlüssel, Werte höchstens 80 Zeichen), das Firestore-Dokument darf 1 MiB nicht überschreiten. [Z B1, T 3.6 (b); 700.000 statt 700 KB: Annahme] Auch das ist unabhängig vom Paid-Plan.
- **`sig`:** `{ v, alg: 'HS256', mac }`, `mac = base64url(HMAC-SHA256(Schlüssel v, 'kontolux.plattformbericht.v' + v + '\n' + uid + '\n' + paket_id + '\n' + sha256))` nach dem Muster `W:regel/plattform-signatur.js`. Fehlt der Schlüssel: `SCHLUESSEL_FEHLT`, es wird nichts geschrieben. [T 3.6 (b); Frage Q9]
- **Erneute Planung derselben `import_id`** (neue Regel, Zeilen mit `p`, `f`, `w`): `paket_id` enthält nur `aufruf_teil` und `paket_nr`; ein zweites Paket mit derselben Nummer kollidierte mit `exists=false`. Der Worker übergibt dem Plan deshalb `paket_zaehler_start` = 1 + Zahl der Einträge in `pakete[]` (über alle Fortsetzungsdokumente des Tages) mit gleicher `quelle_ref`; die `paket_nr` läuft ab diesem Wert. [Annahme, B6 Nr. 6]
- Ein Vermerk "zurückgezogen" steht **nicht** am Paket (es bleibt unveränderbar), sondern im Tagesindex und im Protokoll (Abschnitt 7.7).

### 10.3 Tagesindex `plattformtage/{plattform}_{konto_ref}_{tag}`

- Veränderbar nur mit Vorbedingung `updateTime`.
- Felder: `plattform`, `konto_ref`, `tag`, `pakete[]` (Liste von `{ id, herkunft, quelle_ref }`), `zeilen` (Map), `zurueckgezogen_pakete[]`, `geaendert_am`. [T 3.6 (c)]
- **`zeilen`:** Map; Schlüssel = die ersten 16 Zeichen von `z`; Wert = **ein Text** `"<p>:<s>"` (ein Feld je Eintrag statt einer Map `{ p, s }`, damit das Feldlimit je Dokument nicht gefährdet wird, AS M10). `p` = Position des Pakets in `pakete[]` (Kurzverweis, Dezimalzahl), `s` = Status, einer von:
  - `g` **gebucht/erledigt**: gebucht, gedeckt, `ohne_buchung` (Auszahlung, `ohne_wirkung`, `umrechnung`); die Zeile ist endgültig.
  - `o` **offen**: Zeile im Paket, Korrekturbeleg noch nicht gebucht (Rückbuchung mit `bestritten: null`); `nachtrag` setzt `g`.
  - `p` **prüfen**: Zeile im Paket, nicht gebucht (`ART_UNBEKANNT`, `STATUS_*`, `KORREKTUR_*`, …); **erneut planbar**.
  - `f` **prüfen, Gebührenteil gebucht**: Verkaufs-/Erstattungsteil unter "Prüfen" (`FREMDWAEHRUNG` bei EUR-Zeile mit `fremd`), der Gebührenteil ist gebucht und wird bei erneuter Planung **nicht** noch einmal gebucht; erneut planbar.
  - `w` **Wiedergutschrift offen** (`WIEDERGUTSCHRIFT`): wie `p`, blockiert zusätzlich `monat_vollstaendig` (Abschnitt 7.6).
  Zeilen mit `p`, `f` oder `w` werden bei einem neuen Aufruf (zum Beispiel nach einer neuen Regel) **erneut geplant**; das neue Paket ersetzt per `p` den Verweis, der alte Paketeintrag gilt als **überholt** (Prüfer-CSV, Spalte `ueberholt_durch`, Abschnitt 15). Zeilen mit `g` und `o` werden nie neu geplant. Zeilen, die nie geschrieben wurden (fehlende Bestätigung, Abschnitt 7.3 Wirkung Nr. 1), stehen nicht im Index. [AS L1, M1, M10]
- **Fortsetzung:** ab **8.000** Einträgen am Tag Dokument `…_2`, `…_3` (T nennt 20.000; 8.000 bleibt konservativ, Messung im Gate, Frage O10). [T 3.6 (c)] [Annahme]
- Zweck: Idempotenz auf Zeilenebene (Eintrag mit `g` oder `o` vorhanden = Zeile erledigt bzw. wartet nur noch auf die Antwort, **gleich welcher Herkunft**; Einträge `p`, `f`, `w` werden erneut geplant), Index "Transaktions-ID → Paket" (J2 6(d)) und die Deckung über `herkunft: 'webhook'`.

### 10.4 Auszahlung `plattformauszahlungen/{plattform}_{sha256(ref)[0:24]}`

Felder: `plattform`, `konto_ref`, `ref`, `datum`, `betrag_cent`, `waehrung`, `summe_netto_bericht_cent`, `differenz_cent`, `status` (`'bank_offen'` \| `'bank_zugeordnet'` \| `'differenz'` \| `'fremdwaehrung'`), `bank { datum, betrag_cent, fingerabdruck }`, `import_ids[]`, `zugeordnet_am`, `zugeordnet_durch` (`'automatisch'` \| `'nutzer'`). `summe_netto_bericht_cent` summiert der Worker je Tages-Commit über **alle Zeilen, die in diesem Commit zum ersten Mal in den Index gelangen** und diese `auszahlung_ref` tragen, **gleich welcher Klasse** (auch gedeckte Verkäufe, Gebührenanteile, "Prüfen"; ein späterer Wechsel `p`/`f`/`w` nach `g` zählt nicht erneut), **ohne** die Auszahlungszeilen selbst (`auszahlung`, `auszahlung_zurueck`) (Vorbedingung `updateTime`); `differenz_cent = betrag_cent − summe_netto_bericht_cent`. [T 3.6 (d), T 3.11] [Annahme: Lese-Ändern-Schreiben statt Inkrement, damit `differenz_cent` im selben Commit stimmt]

### 10.5 Status `plattformbericht_status/{plattform}` und Kontodokument `plattformbericht_status/_konto`: siehe Abschnitt 6.1 und 6.1a.

### 10.6 Belege in `dokumente`: siehe Abschnitt 8. **Nicht** die Sammlung `sammelbelege` verwenden (sie ist schon für Plattform-Sammelrechnungen belegt, `A:firestore.rules:557-562` laut Z B10).

### 10.7 Listen

Die sechs Sammlungen (`plattformimporte`, `plattformpakete`, `plattformtage`, `plattformauszahlungen`, `plattformbank`, `plattformbericht_status`) kommen in `ARCHIV_SAMMLUNGEN` (`W:worker.js:6549`), in die Kontolöschung und in den Datenexport (`KX_EXPORT_SAMMLUNGEN`, `A:index.html`, laut T B15); der Ordner `plattformberichte` in `PRUEFER_DATEI_ORDNER` (`W:worker.js:4433`; fehlt heute, Abnahmepunkt B9/B18, Abschnitt 6.2). Das Kontodokument `_konto` liegt in der Sammlung `plattformbericht_status` und ist damit in Löschung und Datenexport enthalten. [T 1.2 B15, Z B9, Ä16]

**Löschung einzelner Importe (M8).** Die Zusage "frühere Löschung auf Wunsch" (AD, AGB 2d/DS 10a) wird als **Handprozess** erfüllt, ohne neuen Endpunkt in Version 3: Pakete sind unveränderbar und Storage verbietet das Löschen, daher löscht der Betreiber auf Weisung des Kunden einzelne Importe (Protokoll, Pakete, Indexeinträge, ZIP) nur über den Admin-/Worker-Weg, mit Audit-Eintrag (Import-ID, Weisung, Datum; keine Beträge). Bereits gebuchte Belege bleiben, solange sie gebucht sind (Aufbewahrungspflicht); vorher ist der Import zurückzuziehen (Abschnitt 7.7). Im Prüfer-CSV erscheinen gelöschte Importe nicht mehr.

---

## 11. Größengrenzen (technisch, nicht vertraglich)

**Es gibt kein vertragliches Monats-, Zeilen-, Import- oder Belegelimit** für den Bericht-Import. Die Preiskarte nennt "unbegrenzt"; **Entscheidung Jona (Gründer) zu Q8**: Alle Grenzen in diesem Abschnitt sind **technische Grenzen je Aufruf** (Bytes, Zeilen, Unteranfragen, Commit-Größe) oder Grenzen der Plattformen (Browser, Firestore, Storage, Cloudflare). Sie begrenzen die Größe **eines** Aufrufs; was darüber hinausgeht, teilt die App in mehrere Aufrufe (`teil` von `teile`, Abschnitt 7.2). Sie sind keine Kundengrenze und dürfen in Oberflächen, AGB oder Preiskarte nicht als solche erscheinen. Es gibt **keinen Volumenvorbehalt** und keine Sperre je Konto, Monat oder Tag (siehe "Zähler" unten).

**Belegte Plattformgrenzen** (Cloudflare Workers, Paid-Plan aktiv; Quelle https://developers.cloudflare.com/workers/platform/limits/ und https://developers.cloudflare.com/workers/platform/pricing/, durch AS am 28.11.2026 abgerufen [belegt]; Konto auf Paid [Auftrag 28.11.2026]):
- Subrequests je Aufruf **10.000**; CPU je HTTP-Aufruf **30 s** (Standard, `W:wrangler.toml` hat keinen `[limits]`-Block); Arbeitsspeicher **128 MB** je Isolate; **6** gleichzeitig offene Verbindungen je Aufruf; **30 Mio. CPU-ms im Monat** inklusive. Die Grenzen sind belegt, nicht mehr "angenommen".
- Firestore: Dokument 1 MiB, Feldwert 1 MiB − 89 Bytes, **10 MiB je API-Anfrage** (Commit), Schreibrate je Dokument etwa 1/s dauerhaft (Best Practice) [belegt, https://firebase.google.com/docs/firestore/quotas]. Eine `in`-Abfrage erlaubt höchstens **30** Werte [Firestore-Dokumentation, von AS genannt, in diesem Vertrag nicht erneut abgerufen].

| Grenze (je Aufruf, wenn nicht anders genannt) | Wert | Art / Beleg |
|---|---|---|
| Datei im Browser | Auswahl höchstens 50 MB; ZIP höchstens 20 Einträge, 200 MB entpackt, je CSV 60 MB; höchstens 300.000 Zeilen je Datei (die App teilt in Aufrufe) | technisch (Browser-Speicher) [T 3.12] |
| Zeilen je Aufruf | höchstens **2.000** (bewusst weit unter dem, was Cloudflare erlaubt) | technisch, konservativ [T 3.12] |
| Größe je Aufruf (JSON-Text des Bodys) | höchstens **1.500.000** Zeichen (`maxZeichen` der Grundprüfung, `W:regel/gemeinsam.js:32`); die App teilt auch nach dieser Größe | technisch, konservativ (Speicher 128 MB, Messung B20) |
| Zeilen je Paket | höchstens 2.000, zweite Grenze nach Bytes | technisch (Firestore) [Z B1] |
| Bytes `zeilen` je Paket | höchstens **700.000** | technisch (Firestore-Dokument 1 MiB) [Annahme] |
| **Unteranfragen (Firestore) je Aufruf** | Budget `PLATTFORMBERICHT_UNTERANFRAGEN_MAX = 400` (eigener Wert für diesen Endpunkt, **nicht** `REGEL_UNTERANFRAGEN_MAX` = 35, `W:regel/gemeinsam.js:12`; weit unter 10.000) | technisch, aus der Cloudflare-Grenze abgeleitet |
| Korrektur-/Rückbuchungszeilen je Aufruf | höchstens 40, gezählt nach Anwendung der Regeln | technisch (Commit-Größe, Unteranfragen) [Annahme] |
| Schreibvorgänge je Commit | Vertragsgrenze **100**, geplant höchstens 60; Anfrage höchstens 10 MiB | technisch (Firestore) |
| Abstand zwischen Tages-Commits | mindestens **1 Sekunde**, sobald `profil/settings` betroffen ist | technisch (Schreibrate je Dokument) [T 3.13, Z B9] |
| Wiederholungen bei Konflikt | 3 | technisch [`W:regel/kasse.js:57`] |
| Gleichzeitige Deckungsabfragen | höchstens 6 | technisch (Cloudflare) |
| `teile` je Tag | höchstens 200 | technisch [Annahme] |
| `tage_erwartet` | höchstens 400 | technisch [Annahme] |
| Antwort `vorschau` | höchstens 100 KB, `beispiele` höchstens 20 je Code | technisch [Annahme] |
| Archiv-ZIP | kleiner als 10.485.760 Bytes | technisch (`storage.rules`, nicht Vertrag) |
| Index je Tagesdokument | höchstens 8.000 Einträge (ein Textwert je Eintrag, Abschnitt 10.3) | technisch (Firestore) [Annahme, Frage O10] |
| Altbestand-Suche (Deckung Weg 3) | höchstens 10 Seiten | technisch (Budget) [Annahme] |
| Regeln je Plattform | höchstens 300 | technisch (Dokumentgröße) |

**Unteranfragen-Budget (H5).** Die Deckung läuft **gebündelt**, nie je Zeile: Gleichheits- und `in`-Abfragen mit **höchstens 30 Werten** (Abschnitt 9.1), Altbestand-Gebühren über `batchGet` mit höchstens 50 Dokumenten je Anfrage [Annahme]. Unteranfragen eines Aufrufs mit `Z` Zeilen, `G` Zeilen mit Gebührenbetrag und `K` Korrektur-/Rückbuchungszeilen (`G` und `K` nach Anwendung der Regeln gezählt: eine Regel `gebuehr` erhöht `G`, eine Regel `erstattung` erhöht `K`; AW M-B6-2):

`U(Z, G, K) = 8 + 2·⌈Z/30⌉ + ⌈G/50⌉ + 10 + 3·K`

(8 = Index, Status, Profil, AGB, Festschreibung, Auszahlungen, Commit; `2·⌈Z/30⌉` = Deckung über `plattform_ref`/`objekt_ref` und Weg 1b über `ursprung_id`; `⌈G/50⌉` = Altbestand `stripe_fee_*`; 10 = Altbestand-Seiten; `3·K` = `originalFinden` und `fruehereErstattungen` je Korrekturbeleg, `W:regel/erstattung-korrektur.js`.) Bei den Grenzen `Z = 2.000`, `G = 2.000`, `K = 40`: `U = 8 + 134 + 40 + 10 + 120 = 312 ≤ 400`. Die App teilt so, dass `U ≤ 400` gilt; der Worker rechnet `U` vor dem ersten Lesen und antwortet sonst `BUDGET_ERSCHOEPFT`, ohne etwas zu schreiben. Die Grenzen sind damit aus dem Budget abgeleitet: `U(Z, G, K) ≤ 400` nach `Z` aufgelöst ergibt mit `K = 40` und `G = Z` etwa 3.000 Zeilen; gewählt werden bewusst 2.000. Eine "Basis"- oder Rückfallspalte für den Free-Plan gibt es nicht mehr (Free ist keine Option).

**Zähler (M9, entschieden zu Q8).** Der Belegzähler `users/{uid}/webhook_processed/zaehler_belege_{JJJJ-MM}` und ein Zeilenzähler im selben Dokument werden **nur gemessen** (Abschnitt 7.3 Nr. 6). Der Bericht-Import prüft sie **nie** und sperrt auf keiner Stufe (**kein** `429 GRENZE_ERREICHT`, keine Grenze je Konto und Tag). Begründung: Jede Obergrenze je Konto, Monat oder Tag wäre eine Kundengrenze und widerspräche "unbegrenzt"; die Größe eines einzelnen Aufrufs ist ohnehin technisch begrenzt, die Schreibrate je Dokument durch die 1 s Abstand. Missbrauchsschutz geschieht **ohne Kundengrenze**: Der Admin-Bericht (nicht Teil dieses Vertrags) weist auffälliges Volumen aus; ein Eingriff geschieht nur im Einzelfall nach AGB, von Hand, nicht durch eine automatische Sperre.

**Q27 beantwortet (Prüfung am Worker-Stand `3097c17` und im App-Zweig).** `zaehler_belege_*` ist im Worker an genau zwei Stellen in Gebrauch: Schreiben über `zaehleBeleg` (`W:worker.js:8210`, `incrementWebhookBelegCount`, ohne Sperre, Fehler werden verschluckt) und Lesen über `leseBelegZaehler` (`W:worker.js:8378`) nur für das Feld `belegzaehler` der Integrationsstatus-Antwort (Anzeige; ein Lesefehler ergibt `null`). Nirgends wird `anzahl` mit einer Grenze verglichen: In `W:regel/` steht der Zähler nur in `integr-fundament.js` (Definition, Schreiben, Lesen), die Suche nach `GRENZE_ERREICHT` und Monatslimits fand nichts, `W:worker.js:7798` hält fest, dass das Upload-Kontingent nicht mehr existiert; die App verwendet weder `zaehler_belege` noch `belegzaehler` (nur Dokumente erwähnen sie). `leseBelegZaehler` liest nur `anzahl`; das zusätzliche Feld `zeilen` stört nicht. Folge: Bericht-Belege erhöhen `anzahl` und erscheinen in der Anzeige "Belege in diesem Monat" der Integrationen; das ist reine Anzeige und wird hingenommen.

---

## 12. Abweichungen und Abgleich mit Y, T, X2, Z, W-API (Frage Q1, beantwortet)

Dieser Abschnitt führt **43** Abweichungen (Nr. 1 bis 43), durchgehend nummeriert; Nr. 17 bis 28 sind neu in Version 3, Nr. 29 bis 43 neu in Version 4. Verweise im Vertrag ("Abschnitt 12 Nr. N") beziehen sich auf diese Nummern.

| Nr. | Gegenstand | Befund | Entscheidung dieses Vertrags |
|---|---|---|---|
| 1 | **Feldnamen** `korrektur_art`, `ursprung_id`, `erstattung`, `plattform_ref`, `datum` | Stimmen mit W-API 2.2 und Y überein (Y V1 und Abschnitt 2.3 führen `korrektur_art 'rueckbuchung'`, `ursprung_id`, `rueckzahlung { datum, betrag_cent, abfluss_cent }`; im Worker `W:regel/erstattung-korrektur.js:364`, `:429`). Abweichend: J3 10(d) und T 3.9 nennen `erstattung_voll`, `erstattung_teil`, `wiedergutschrift`, `gebuehr_erstattet` | Nur `'erstattung'` und `'rueckbuchung'` (Abschnitt 9.2). Z Ä14/B9 verlangt `'wiedergutschrift'`; der Worker kennt den Wert nicht (`ERSTATTUNG_ARTEN`) |
| 2 | **Z Ä14, Zeilenangaben** | Z nennt `:140-152`, `:185-242`; im Stand `a12bc18` stehen `originalFinden :141`, `korrekturBauen :244`. `korrekturBauen` hat neue Eingaben `optionen`, `fremdErst` und den Grund `kurs_offen` (Y W4) | Fundstellen in Abschnitt 9.2 neu. Z Ä14 gilt sonst unverändert (gemeinsamer Erzeuger) |
| 3 | **Wiedergutschrift** (`rueckbuchung_zurueck`) | T 3.4, T 3.9 und Z Ä11: Korrekturbeleg `wiedergutschrift`. Y (Abschnitt 3.1 Schluss: "Jun neue Einnahme +100,00 / +19,00") und W-API: eine **neue Einnahme**, kein Korrekturbeleg; der Worker hat keinen Weg dafür | Seit Version 2: Zeile bleibt "Prüfen" (`WIEDERGUTSCHRIFT`), keine Buchung. Frage O11 |
| 4 | **Kleinunternehmer-Erstattung** | Z Ä14: "bleiben bis 2b-II unter Prüfen" (`status_nicht_regel`). Y K10 und W4 (Stand `a12bc18`) lassen sie mit der Kern-Option `plattform_erstattung` zu (`A_KU`) | Überholt: Vertrag folgt dem Ergebnis von `korrekturBauen` (Abschnitt 9.2). Der Goldentest B3 ist seit Version 3 grün; die Voraussetzungen und die Sperre für § 13b-Gebühren stehen in Abschnitt 7.3 und 8 |
| 5 | **Fremdwährung und Kursdifferenz** | T 3.10 "Nach 2b": die App bucht einen Kursdifferenz-Sammelbeleg je Tag. Y K6: der **Kern** rechnet die Kursdifferenz an der Einnahme aus `fremd.plattform` (Euro-Gutschrift, Gebühr); ein zweiter Beleg würde doppelt zählen. W-2b2 Abschnitt 7: Erstattungen ohne Abfluss-Angabe rechnen mit dem Ursprungsanteil "bis Stufe 3 sie bucht" | Seit Version 2: Zeilen mit Fremdwährungssaldo (`waehrung != 'EUR'`) und Umrechnungszeilen bleiben vollständig "Prüfen" (`FREMDWAEHRUNG`, `UMRECHNUNG`). `fremd` wird nur gesetzt, wenn die Kundenwährung von `waehrung` abweicht (Stripe füllt `customer_facing_*` auch bei EUR). Bei `waehrung == 'EUR'` mit `fremd` bleibt nur der Verkaufs-/Erstattungsteil "Prüfen"; der Gebührenteil wird gebucht (kein Doppelzählen, Y V3/K6). `bericht_art 'kursdifferenz'` ist reserviert und wird **nicht** geschrieben. Ob Stufe 3 später Euro-Gutschrift/Abfluss an Webhook-Belege nachträgt: Frage O12 |
| 6 | **Wert `status` des Protokolls** | T 3.6 (a) nennt `'vorschau'`; `vorschau` schreibt nach Z nichts | `'vorschau'` entfällt (Abschnitt 10.1) |
| 7 | **Index-Größe** | T 3.6 (c): Fortsetzung ab 20.000 Zeilen; Z B1 macht die Werte größer (`{ p, s }`) | 8.000 Einträge, je Eintrag **ein Textwert** `"<p>:<s>"` statt Map `{ p, s }` (ein Feld je Eintrag; Feldlimit je Dokument, AS M10) (Abschnitt 10.3) |
| 8 | **`paket_id`** | T 3.6 (b): `pp_<plattform>_<tag>_<import_id[0:12]>_<teil>`; Aufruf-Teil und Paketnummer sind zwei Zähler | `…_<aufruf_teil>_<paket_nr>` (Abschnitt 10.2) |
| 9 | **`import_id`** | T 3.6 (a): aus uid, Datei-SHA-256 und Profil | zusätzlich `profil_version` im Hash (Abschnitt 10.1) |
| 10 | **Unterschalter PayPal "nur lesen"** | X2 Nr. 14 schlägt `bericht_import_paypal_lesen` vor; Z Ä10/Ä17 rechnen die Vorschau für alle ausschließlich im Browser | Kein Worker-Schalter für "lesen". Im Worker gelten `bericht_import` und `bericht_import_paypal`: `bericht_import_paypal` ist für **`vorschau` und `buchen`** mit `plattform = 'paypal'` Pflicht (sonst `PAYPAL_NUR_LESEN`), damit Zeilen von Nicht-Piloten den Browser nie verlassen (AS M3). Nicht-Piloten erhalten die PayPal-Vorschau nur im Browser |
| 11 | **Fehlercode AGB** | Z: `AGB_FASSUNG`; Kassenbuch: `AGB_FEHLT` (`W:regel/kasse.js:156`) | `AGB_FASSUNG` (Abschnitt 7.1) |
| 12 | **Rohzeile und Positivliste** | T 2 Nr. 1 und T 3.5 ("Rohzeile verlässt `leseBericht` nicht") | ersetzt durch die Negativliste (Z Ä5, X2 Nr. 11); seit Version 4 weiter ersetzt durch die Positivliste (Nr. 29) |
| 13 | **Originaldatei** | T 3.12 und E-T4: keine Archivierung als Standard | ersetzt durch die Pflichtwahl ohne Vorauswahl (Z Ä4) |
| 14 | **Belegzähler** | T 3.13: `reserviereZaehler`; Z Ä15: `zaehleBeleg` | Der Worker schreibt im Tages-Commit einen **Inkrement-Write** (`schreibe.erhoehen(belegZaehlerPfad(…), …, { anzahl: n, zeilen: m })`); `zaehleBeleg` (eigener Commit, `W:regel/integr-fundament.js:72-75`) bleibt unverändert. Gezählt werden Belege **und Zeilen**, nur zur Messung, nie als Grenze (Abschnitt 7.3 Nr. 6, Abschnitt 11) |
| 15 | **Kommentarzeile in Fixtures** | T 4 Teststrategie Nr. 2 und Z B4 | nicht Gegenstand dieses Vertrags |
| 16 | **Weitere Abweichungen von Z/T** | (a) `KU_13B_HINWEIS_FEHLT` steht in Z B1 in der Fehlerliste, ist aber kein HTTP-Fehler. (b) Z Ä3 verbietet "ignorieren" nur für Zeilen **mit** Saldowirkung. (c) T 3.13 zählt "Belege und Zeilen", Z nur Belege. (d) Das Kassenbuch nennt den Formfehler `FORMAT` (`W:regel/kasse.js`) | (a) erscheint nur als `gebuehren_offen[].code` (Abschnitt 7.1). (b) Ziel `ohne_wirkung` ist **nur** bei fehlender Saldowirkung zulässig, jedes andere "Ignorieren" bleibt verboten (Abschnitt 5). (c) Belege und Zeilen im selben Zähler, nur gemessen (Nr. 14). (d) Bewusst `FORM` (Z B1); die App behandelt `FORM` und `FORMAT` gleich |
| 17 | **`SUMMENPROBE_ZEILE` gegen `FORM`** (B5 Nr. 2) | Version 2 ließ beides zu: Der Worker lehnt `brutto + gebuehr != netto` mit `FORM` ab, die Codeliste führt aber `SUMMENPROBE_ZEILE` als Prüfen-Code | Abschnitt 2a: Trägt die Zeile den Parser-Code, bleibt sie unter "Prüfen" und wird nie gebucht; ein nicht gekennzeichneter Bruch ist `FORM` |
| 18 | **Gebührenrückgabe als eigener Beleg** (T 3.8, AS H4) | Version 2 sah einen Rückgabebeleg `gebuehr_art: 'rueckgabe'` mit negativer Position vor, wenn der Kern sie abbilden kann; die Opus-Prüfung AU zeigt: Der Kern nimmt keine negative § 13b-Position an (Q28 = nein) | Kein Rückgabebeleg in Version 3; ganze Zeile unter "Prüfen" (`GEBUEHR_RUECKGABE`, Abschnitt 3 und 8); `rueckgabe` reserviert; `gebuehr_rueckgabe_summe_cent` entfällt |
| 19 | **Dauerhafte KU-Sperre bei rotem Goldentest** (Z Ä9, B3) | Z und Version 2: Sperre, solange Q18 offen ist; AU und B3: Q18 = ja | Sperre nur noch bei fehlender Bannerbestätigung oder nicht erfüllten Voraussetzungen B-1/B-2 (Abschnitt 7.3 und 8) |
| 20 | **Kern-Eingabe der Gebühr** (T 3.8, T 1.2 B7) | "Netto = Gebühr" genügt nicht: Ohne `gegenpartei.land` oder ohne Kern-Option `rc_eingang` schließt der Kern den Beleg aus (AU B-1) | Abschnitt 8: Land aus dem Profil, Kern-Option, Code `RC_EINGANG_AUS` |
| 21 | **`beleg_id` je Zeile** (Z Ä12) | Eine Zeile kann zwei Belege berühren (gedeckter Verkauf mit gebuchter Gebühr, B6 Nr. 5) | `beleg_id` genauer gefasst, neues Feld `gebuehr_beleg_id` (Abschnitt 2 und 15) |
| 22 | **Codeliste `pruefen` und `gebuehren_offen`** | Version 2 nannte "Bekannte Codes" ohne die Codes des Plan-Moduls | Neue Codes (Abschnitt 2, 3, 7.1): `DECKUNG_FEHLT`, `MOEGLICHERWEISE_GEDECKT`, `BETRAG_WEICHT_AB`, `OHNE_SALDOWIRKUNG`, `AUSZAHLUNG_MIT_GEBUEHR`, `KU_13B_GOLDENTEST_OFFEN`, `RC_EINGANG_AUS`, `BESTRITTEN_OFFEN`, `PLAN_INKONSISTENT` |
| 23 | **`summen_app` bei Dubletten** (B5 Nr. 6, B6 Nr. 7) | B6 rechnet gegen die rohen Zeilen mit Dubletten, B5 entdoppelt vor dem Senden; beides passt nur, wenn die Summen über dieselbe Menge laufen | `summen_app` über die gesendeten, entdoppelten Zeilen; der Worker entdoppelt vor der Nachrechnung (Abschnitt 2 und 7.2) |
| 24 | **Wertfilter Telefon** (Z B1 Punkt 3) | `regex_telefon` auf alle behaltenen Texte verstümmelt ISO-Daten und Dezimalbeträge (B5 Nr. 1) | `telefon_ausnahme_ganzer_wert`, `eingabe_max_zeichen`, `negativliste_version: 3` (Abschnitt 4) |
| 25 | **`paket_nr` bei erneuter Planung** (T 3.6 (b)) | Version 2 zählte ab 1; ein zweites Paket derselben Nummer kollidiert (B6 Nr. 6) | `paket_zaehler_start` (Abschnitt 10.2) |
| 26 | **PayPal-Status** (Z 3.2 "Refunded laut Profil") | Z nennt keinen Wert; belegt ist nur `completed` (B5 Nr. 5) | Nur `completed` gebucht, `pending` und `voided` ausgelassen, `refunded` und der Rest `STATUS_UNBEKANNT` (Abschnitt 2a) |
| 27 | **Zeilen ohne Zeit oder ID** (T 3.5) | Version 2 führte `ZEITZONE_UNBEKANNT` in der Codeliste, eine solche Zeile ist aber nicht sendbar (B5 Nr. 3) | `lokal_pruefen`: nie gesendet, blockiert den Tag (Abschnitt 2a) |
| 28 | **Betrag in 1/100** (T 3.5) | Für JPY, KWD und ähnliche Währungen ist 1/100 falsch (B5 Nr. 10) | Kleinste Einheit der Währung, immer `WAEHRUNG_STELLEN` (Abschnitt 2a) |
| 29 | **Speicherung der übrigen Spalten** (X2 Nr. 11, Z Ä5: "alle außer der Negativliste") | Eine Verbotsliste hinkt jeder neuen Spalte hinterher (AW M-B5-1: 43 von 63 Köpfen kamen durch); `extra` erfüllt keine Aufbewahrungspflicht (das Original trägt sie), schafft aber unveränderbare, signierte Pakete mit möglichen Personenwerten (AX) | Option B: nur Profilrollen und feste Positivliste je Profil (`zusatz`, `zusatz_version`); alle anderen Spalten nicht gelesen, nur gezählt; Pflichtwahl Originaldatei bleibt (Abschnitt 4) |
| 30 | **`withheld_tax`** (Version 3: Schlüssel in `extra`) | Ein Wert, der die Buchung beeinflusst, gehört nicht in eine Map (AX 6.1) | Eigenes Zeilenfeld `steuer_einbehalt_cent` (Abschnitt 2, 3) |
| 31 | **`SUMMENPROBE_ZEILE` in der Anfrage** (Version 3, Nr. 17) | Eine gesendete Zeile mit verletzter Gleichung lähmt den ganzen Tag beim Worker (AW M-B5-4) | Zeile nach `lokal_pruefen`, nie gesendet, blockiert den Tag; der Worker lehnt jede Verletzung mit `FORM` ab; sieben statt acht Parser-Codes (Abschnitt 2a) |
| 32 | **Kern-Eingabe der Gebühr** (T 3.8: "Netto = Gebühr") | Gilt nur für `RC_13B_EU`; sonst ist die Berichtsgebühr brutto (AW H-B6-1) | `art: 'netto'` nur bei `RC_13B_EU`, sonst `'brutto'`; DATEV BU 9 (Abschnitt 8) |
| 33 | **`rechnungsnr` mit Zähler `<lfd>`** (T 3.7) | Doppelte Nummern in Teil- und Folgeaufrufen (AW M-B6-1) | `<beleg_id[9:21]>` statt Zähler (Abschnitt 8) |
| 34 | **Zeilenreihenfolge und Saldenkette** (Version 3: "in der Reihenfolge der Datei") | Plan setzte aufsteigende Reihenfolge voraus; erste Zeile eines Tages ohne Vorgänger (AW M-B6-4) | Reihenfolge ohne Bedeutung; Kantenmodell; optionales `saldo_vor_cent` (Abschnitt 2, 5, 7.2) |
| 35 | **Dublette** (Version 3: Beträge und `ref`) | Zweite Zeile mit abweichendem `pruefen` fiel still weg (AW N-B6-2, N-B5-6) | Vergleich um `art`, `art_roh`, `zeit_utc`, `pruefen`, `saldo_cent`, `saldo_wirkung`; Abweichung `ZEILE_MEHRDEUTIG` (Abschnitt 2) |
| 36 | **Gebühr bei Zeilen unter "Prüfen"** (Version 3: stillschweigend nie gebucht) | Gebühr fehlt dauerhaft als Betriebsausgabe, ohne dass es jemand sieht (AW M-B6-5) | Hinweis `GEBUEHR_BEI_PRUEFEN`, keine Teilbuchung; Begründung in Abschnitt 3; steuerliche Frage O18 |
| 37 | **PayPal-Gebühren- und Steuerspalten** | `Campaign Fee`, `Credit Transactional Fee`, `Installment Fee`, `Sales Tax`, `Tip` liegen außerhalb von `gebuehr_cent` (AX 5.2) | Zeile unter "Prüfen" (`ZUSATZBETRAG`), bis O20 geklärt (Abschnitt 3, 4.2) |
| 38 | **`objekt_ref` nur bei Profilart** (Version 3) | Eine Regel `erstattung` konnte nie greifen: PayPal-Zeilen sind `sonstiges` (AW M-B5-5) | `objekt_ref` für jede Zeile mit Quelle; Pflichtprüfung beim Worker auch für Regelzeilen (Abschnitt 2, 5) |
| 39 | **Saldoprobe bei Memo-Zeilen** | Memo-Zeile mit unverändertem Saldo wurde `SALDO_ABWEICHUNG` und sperrte Regeln (AW M-B5-3) | Memo = Betrag 0 in App und Worker (Abschnitt 2a, 5) |
| 40 | **`PLAN_VERTRAG_VERSION`** | Der Plan-Code nennt 3 (Stand `dec93fd`) | Vertrag: Code ist auf 4 anzupassen, Test gegen `vertrag_version` (Abschnitt 7.8) |
| 41 | **Mehrteilige PayPal-Dateien** | Zusammenführen war keinem Baustein zugewiesen (AW M-B8-1) | B7 (Abschnitt 2b); Einzelteile ohne ZIP abgelehnt (O22) |
| 42 | **Einwilligung zur Erinnerungsmail je Plattform** (T 3.6 e, Z Ä7, Version 3 Abschnitt 6.1) | Ein Pop-up-Ja bei einem Konto ohne Statusdokument hatte keinen Speicherort, später verbundene Plattformen hatten keine Einwilligung, der Zustimmungszeitpunkt war je Plattform uneinheitlich (AY B-M2); Entscheidung Jona: ein Schalter für das ganze Konto | Kontodokument `_konto` (Abschnitt 6.1a), Pflichten der Aktion `einstellungen` (Abschnitt 6.3), B13 liest `_konto` |
| 43 | **Kontext des Plans fehlt** (Version 3 ohne Pflicht) | Fehlender Kontext buchte die unsichere Variante (AW H-B6-2) | Spalte "Pflicht" in der `kontext`-Tabelle; `FORM` statt Buchung (Abschnitt 7.8) |
| 44 | **Doppelte Rollenköpfe** | Ein zweites `fee` oder `withheld_tax` wurde still ignoriert (BE-M1) | Datei abgelehnt, `KOPF_DOPPELT` (Abschnitt 2a) |
| 45 | **IBAN-Filter im Typ `id`** | Etwa jede fünfte Stripe-ID wurde verworfen (BE-M2) | Nur ganzer Wert mit Prüfziffer mod 97 (Abschnitt 4.1, 4.3) |
| 46 | **Kennungen, die der Händler belegt** | `Item ID`, `Payment Tracking ID`, `Original Invoice ID`, `order_id` können Namen tragen (BE-M3) | Aus der Positivliste genommen, Zusage 4.7 präzisiert, Bedingung in 4.8 |
| 47 | **Deutsche PayPal-Variante ohne Prüfung `ZUSATZBETRAG`** | Umsatzsteuer oder Trinkgeld ungleich 0 fiele still weg (BE-M4) | Prüfspalten der App (`lokal_pruefen`, `ZUSATZBETRAG_UNGEPRUEFT`), Variante bleibt bis 4.8 gesperrt |
| 48 | **`hinweise[]`, festgeschriebener Tag, Gründe `RC_13B_EU`, PBS-Datum, `WAEHRUNG_STELLEN`-Tabelle** | Fragen 2, 3, 5, 7, 8 des B6-Nachzugs auf Version 4 | Entschieden nach der Variante des Plan-Moduls (Abschnitte 2a, 3, 7.2, 7.3, 7.7, 7.8) |

Übereinstimmungen mit Y: `plattform_ref` an Einnahmen (`stripe:<pi_…>`, `paypal:<capture>`) ohne Schalter (W-API 2.1); `ursprung_id` und `korrekturBauen` als gemeinsamer Erzeuger; die Restbetragsregel K9 und das Entfallen von `kern_summe` bei glatten Teilerstattungen (Y K9) gelten damit auch für Bericht-Erstattungen, sobald die Kern-Optionen des Kontos an `korrekturBauen` gehen; `kernNimmtKorrekturAn` prüft gegen den Kern. Y Abschnitt 8.2 (Notaus `erstattung_korrektur`): Bericht-Korrekturbelege folgen demselben Schalter, weil sie `kontoKern` nutzen (`{ an: false }` ergibt keinen Korrekturbeleg, sondern "Prüfen").

---

## 13. Fragen (Stand Version 5)

Stand nach B5, B6, der Opus-Prüfung Q18/Q28, dem Gutachten AX, der Gegenlesung AW und AY. **Offene Fragen: `O1` bis `O17` wie in Version 3, neu in Version 4 `O18` bis `O25`, neu in Version 5 `O26` und `O27`, neu in Version 6 `O28` und `O29` (beide in der Fixrunde entschieden)** (Spalte "früher" nennt die alte Nummer; Verweise im Vertrag verwenden die neuen Nummern). Beantwortete Fragen stehen darunter mit ihrer alten Nummer `Q…`, weil Berichte und Abschnitte sich darauf beziehen. Status: **offen, kein Blocker** (vorsichtige Variante gilt bis zur Antwort). **In Version 3 gibt es keinen Blocker mehr** (Q18 ist beantwortet). Bei Unklarheit gilt die vorsichtige Variante (Z Gemeinsame Regeln Nr. 9).

### 13.1 Offene Fragen

| Nr. | früher | Frage | Status | Vorsichtige Variante |
|---|---|---|---|---|
| O1 | Q3 | Ist die PayPal-Transaktions-ID im Bericht gleich der Capture-ID/Refund-ID im Webhook? | offen, kein Blocker (echte Datei, B20) | Deckung nur `moeglicherweise_gedeckt` |
| O2 | Q4 | Deutscher PayPal-Aktivitätsbericht: Köpfe (`Status`; `Typ` oder `Beschreibung`), Trennzeichen, Status- und Typwerte, Köpfe der Personenspalten für den Test (Abschnitt 4.6) | offen, kein Blocker (echte Datei, B5/B20) | Englisch belegt (`Status`, `Type`). Deutsch Annahme: beide Typ-Varianten gebaut; ohne `Status` alle Zeilen `STATUS_FEHLT`; Trennzeichen unbelegt (Excel-Erkennung nur über die Zahlenschreibweise); Fixture mit den vermuteten Köpfen |
| O3 | Q5 | Zeitzone der Stripe-Dashboard-CSV bei `created` (ohne `_utc`) | offen, kein Blocker (echte Datei) | Frage an den Nutzer ohne Vorauswahl (`zeitzone_datei`) |
| O4 | Q10 | Wo liegt `datev_plattformkonten`, und liest der DATEV-Export dort? | offen, kein Blocker (B11) | `profil/settings`, Prüfung bei jedem Export |
| O5 | Q11 | Fassungsnummer der Paid-Start-Fassung | offen, kein Blocker (Jona/B2, B12) | `AGB_MINDESTFASSUNG_BERICHT = null` (fail-closed) |
| O6 | Q12 | Gilt das Sperrfenster 20.12. bis 12.01. auch für Index-Deploys? | offen, kein Blocker (Jona beim Go für B10) | Deploy vor dem 20.12. |
| O7 | Q13 | Gleiches `z` mit abweichenden Beträgen | offen, kein Blocker (echte Datei, B7/B20) | Alle betroffenen Zeilen "Prüfen" (`ZEILE_MEHRDEUTIG`) |
| O8 | Q16 | Satzwahl für "Einnahme fehlt" | offen, kein Blocker (Jona, Default reicht) | Nur `UNBEKANNT`, kein Satz geraten |
| O9 | Q19 | Storno als Gegenbeleg oder Flag `storniert`? | offen, kein Blocker (B9 mit Kern-Nachbau) | Storno-Gegenbeleg (`beleg_pbs_…`) |
| O10 | Q20 | Größe des Tagesindex bei 8.000 Einträgen; Index-Ausnahme für `zeilen` | offen, kein Blocker (B10, Messung) | Ein Textwert je Eintrag (Abschnitt 10.3), Fortsetzung ab 8.000, Messung im Gate |
| O11 | Q21 | Weg für Wiedergutschriften (neue Einnahme mit Bezug, Y) | offen, kein Blocker (Jona/Y-Bauer) | "Prüfen", keine Buchung; offene Wiedergutschrift blockiert `monat_vollstaendig` |
| O12 | Q22 | Trägt Stufe 3 Euro-Gutschrift/Abfluss an Webhook-Belege nach? | offen, kein Blocker (Jona) | Nein; Fremdwährung bleibt "Prüfen" (Gebühr in EUR wird gebucht) |
| O13 | neu (B5 Nr. 7) | Vollständige Spaltenliste des PayPal-Aktivitätsberichts (86 Spalten laut Dokumentation, im Repo etwa 45) | offen, kein Blocker (B4/B20) | Bekannte und plausible Personenspalten getestet, Mustertests decken ähnliche Köpfe; Nachtrag aus der PayPal-Dokumentation |
| O14 | neu (B5 Nr. 5, 8; Hinweise B7) | Welche Typ- und Statuswerte kennen die Berichte: Stripe `adjustment` (Streit), `transfer`, `partial_capture_reversal`; PayPal-Typwerte, Status `refunded`, Abbuchungszeile der Auszahlung, Wirkung ausgelassener Zeilen auf die Saldenkette | offen, kein Blocker (B7 mit echter Datei) | Stripe: nur `charge`, `refund`, `fee`, `payout_reversal` belegt, alles andere `ART_UNBEKANNT`; PayPal: `arten` leer (Regeln des Nutzers), `refunded` und unbekannte Status `STATUS_UNBEKANNT`, `auszahlung_ref` nicht bestimmt |
| O15 | neu (AU B-1) | Ist das Sitzland des Rechnungsstellers je Konto immer `IE` (Stripe) und `LU` (PayPal)? Rechnungen anderer Gesellschaften (zum Beispiel Drittland) bräuchten einen anderen Steuerfall (`E_13B_DRITTLAND_DL`) | offen, kein Blocker (Jona; Hinweis im Steuerart-Dialog B15) | Land aus dem Profil; der Nutzer bestätigt die Steuerart anhand seiner Rechnung, `UNKLAR` bleibt möglich |
| O16 | neu (AU B-5, B3-6, J1 3 (f)) | Steuerliche Fragen aus Q18: Pflicht von Zeile 23 (Kz 48) in der reinen § 18 Abs. 4a-Voranmeldung; EÜR beim Jahreswechsel (§ 11 Abs. 2 S. 2 EStG, Test B3-6); § 13b-Steuer in Kz 186 oder brutto nach § 9b EStG | offen, kein Blocker (Jona) | Banner-Hinweise wie in Abschnitt 8; EÜR nach Abfluss (§ 11 Abs. 2 S. 1 EStG); die Zahlen im Kern bleiben unverändert |
| O17 | neu (B5 Nr. 4) | Rangfolge der Landquelle (Stripe Adresse vor Karte, PayPal Käufer-Land vor Adresse) mit J2 5(d) abgleichen | offen, kein Blocker (Jona) | Rangfolge aus Abschnitt 2a |
| O18 | neu (AW M-B6-5) | **Steuerberater:** Gebühr bei Zeilen unter "Prüfen" (Hauptzeile unklar): Ist die Gebühr in dem Zeitraum zu erfassen, in dem sie verrechnet wurde, auch wenn die Hauptzeile noch offen ist? Ist eine spätere Nachbuchung in einen schon abgegebenen Voranmeldungszeitraum (§ 13b, Kz 46/47) oder ein festgeschriebenes EÜR-Jahr eine Berichtigung (§ 11 EStG, § 17 UStG)? | offen, kein Blocker (Steuerberater) | Hinweis `GEBUEHR_BEI_PRUEFEN`, keine Teilbuchung (Abschnitt 3) |
| O19 | neu (AX 5.2) | Startfassung der Positivliste gegen echte Dateien: Spaltennamen, Typen, Datums- und Betragsformate, Zeitzone der Stripe-Datumsspalten ohne `_utc` (`available_on`, `charge_created`), deutsche PayPal-Köpfe | offen, kein Blocker (B7/B20) | Liste aus 4.2; deutsche PayPal-Variante ohne Zusatzspalten; Datum ohne Zeitzonenumrechnung |
| O20 | neu (AX 5.2, AX 7 Nr. 2) | Wirkung der PayPal-Spalten `Campaign Fee`, `Credit Transactional Fee`, `Installment Fee`, `Sales Tax`, `Tip` auf Gebühren und Umsatz | offen, kein Blocker (B7 mit echter Datei; Steuerberater) | Zeile `ZUSATZBETRAG` unter "Prüfen" (Abschnitt 3) |
| O21 | neu (AX 4) | Archivgrenze 10 MB: höhere Storage-Grenze für `plattformberichte` (etwa 50 MB) oder Import nach Monaten teilen? | offen, Entscheidung Jona (B10 ließ `storage.rules` unverändert) | 10 MB bleibt; ab 10.485.760 Bytes Wahl `selbst` mit Hinweis (Abschnitt 6.2) |
| O22 | neu (AW M-B8-1, Abschnitt 2b) | Mehrere einzeln gewählte Teildateien ohne ZIP: Archivierung und `datei_sha256` | offen, kein Blocker (Jona, B7/B14) | Nur ZIP; Einzelteile abgelehnt (`TEILE_EINZELN`) |
| O23 | neu (AX 7 Nr. 1, 3) | **Steuerberater:** Genügen Originaldatei, Sammelbelege, Paket-CSV und Protokoll für die Aufbewahrung und den Datenzugriff (§ 147 Abs. 2 und 6 AO), sind die gespeicherten Teilzeilen dafür nicht erforderlich, und was gilt bei Verlust des Originals bei Wahl `selbst`? | offen, kein Blocker (Steuerberater) | Pflichtwahl ohne Vorauswahl; Hinweistext zu `selbst` (Abschnitt 6.2) |
| O24 | neu (AX 7 Nr. 4 bis 6) | **Anwalt:** Tragfähigkeit des AVV-/Datenschutztextes (Abschnitt 4.7, Rest-Freitext in `artikel`, `rechnung_nr`, Textzusatzspalten), Löschbitte eines Käufers gegen das archivierte Original, "empfohlen" für die Archivwahl | offen, kein Blocker (Anwalt, B18) | Zusage nur im Umfang von 4.7 |
| O25 | neu (AY B-M1, AN M-2) | Endgültige Liste der Fassungskennungen der Einwilligung zur Erinnerungsmail und ihr Wortlaut | offen, kein Blocker (Anwalt, B12/B14) | Liste aus 6.1a (`bericht-erinnerung-popup-v1`, `bericht-erinnerung-schalter-v1`); B9 und B13 akzeptieren nur diese |
| O26 | neu (BE-M3) | Vom Verkäufer oder Partner belegbare Kennungen (PayPal `Item ID`, `Payment Tracking ID`, `Original Invoice ID`, Stripe `order_id`) für die Prüferexport-Zuordnung gebraucht? Wenn ja: Aufnahme mit echter Datei und AVV-Text | offen, Entscheidung Jona (vor B7 und B18) | Nicht gelesen (Abschnitt 4.8) |
| O27 | neu (BE-M4) | Köpfe der deutschen PayPal-Prüfspalten (Umsatzsteuer, Trinkgeld, Kampagnen-, Raten-, Kreditgebühr) laut echter Datei | offen, kein Blocker (B7/B20) | Vorläufige weite Liste (Abschnitt 4.2), Variante gesperrt (Abschnitt 4.8) |
| O28 | neu (Paket 5b) | Stripe und PayPal tragen in der App die Marke `ungeprueft: true` (B7), im Worker gelten sie als `geprueft`: Soll das Opt-in aus 4.9 auch für sie gelten, bis das Browser-Gate B20 mit echter Datei bestanden ist? | **entschieden (Fixrunde):** kein Opt-in für Stripe/PayPal; Browser-Gate B20 ist feste Bedingung für `bericht_import`/`bericht_import_paypal`, danach App-Marke entfernen |
| O29 | neu (Paket 5b) | Ungeprüftes Profil mit `kopf_quelle` `dritt` oder `vermutet` (SumUp, Digistore24): Buchen mit Opt-in erlauben, oder nur Vorschau, bis eine echte Datei die Köpfe belegt? | **entschieden (Fixrunde):** nur Vorschau, der Worker erzwingt es (`NUR_VORSCHAU`) |

### 13.2 Beantwortete Fragen (alte Nummern)

| Nr. | Frage | Antwort |
|---|---|---|
| Q1 | Stimmen Z Ä14 und B9 mit Y überein? | Abschnitt 12 (28 Abweichungen) |
| Q2 | Akzeptiert `korrekturBauen` eine Erstattung mit `erst.quelle = plattformbericht_stripe` gegen ein Original mit Quelle `stripe_webhook`? | Ja: `istOriginalKandidat` prüft die übergebene Quelle (`W:regel/erstattung-korrektur.js:136`), `herkunft.weg` wird `plattformbericht_stripe` (`wegVon`, `:328`). `istWebhookErstattungKorrektur` wertet jeden Weg außer `migration` als Webhook-Korrektur; DATEV exportiert Bericht-Korrekturen daher auch bei ausgeschaltetem Schalter (gewollt). Testpflicht: B11 (Export) und B9 (`migrationsPlan` mit dieser Kombination) |
| Q6 | `CompressionStream('deflate-raw')` in allen Browsern? | Seit 2023 in Chrome, Firefox und Safari verfügbar [Wissen, nicht abgerufen]; Rückfall Methode 0 (gespeichert), sonst Wahl `selbst` mit Hinweis bleibt |
| Q7 | Prüft der Worker die archivierte ZIP selbst? | Ja: ein Storage-Metadaten-GET (1 Unteranfrage) prüft Existenz und Größe (Abschnitt 7.3) |
| Q8 | Zählt der Archiv-Upload in `/check-upload-limit`, gibt es ein Monatslimit? | **Entschieden (Jona):** Kein vertragliches Monats- oder Belegelimit ("unbegrenzt"); alle Grenzen sind technisch je Aufruf; kein Volumenvorbehalt; der Archiv-Upload zählt nicht in `/check-upload-limit`, die App ruft es dafür nicht auf; Zähler nur messen (Abschnitt 11) |
| Q9 | Gleicher HMAC-Schlüssel oder eigener? | Gleicher Schlüssel (`PLATTFORM_DATEN_HMAC_KEY`) mit eigenem Nachrichtenpräfix `kontolux.plattformbericht.v` (Domänentrennung); fail-closed (`SCHLUESSEL_FEHLT`) |
| Q14 | Kürzung von `extra`-Werten über 200 Zeichen für die Aufbewahrungspflicht? | Unproblematisch: die gespeicherten Zeilen ersetzen die Originaldatei nicht, die Aufbewahrung läuft über die Pflichtwahl; kein Steuerberater nötig (AS 7.1). **Version 4:** weitgehend gegenstandslos, weil `extra` entfällt; Zusatzwerte sind kurz und typisiert (höchstens 80 Zeichen bei `text`), das Original trägt die Aufbewahrung (AX 2.1) |
| Q15 | Wertfilter verliert lange Ziffern-IDs in `extra` | Filtern ist richtig (Datenschutz vor Vollständigkeit; die Originaldatei deckt ab). **Version 4:** Zusatz-IDs (Typ `id`) laufen nur durch E-Mail- und IBAN-Filter, der Ziffernfilter trifft nur noch `text`, `wert` und `artikel` (Abschnitt 4.1) |
| Q17 | Monat des Belegzählers: Buchungszeitpunkt oder Tag der Belege? | Buchungszeitpunkt (heutige Semantik, `zaehleBeleg(fs, userId, berlinDatumAlsString().slice(0,7), …)`, `W:worker.js:8210`) |
| Q18 | Rechnet der Kern § 13b-Gebühren beim Kleinunternehmer ohne Kz 67 (Goldentest B3)? | **Ja** (Opus-Prüfung AU, Kern 2026.11.28-28; Goldentest B3 grün, Commit `668ada4`): Kz 46/47, Kz 83 = Kz 47, Kz 67 = 0, EÜR Kz 183. Voraussetzungen B-1 (`gegenpartei.land`, `rc_eingang`) und B-2 (bestätigter Zeitraum); Banner-Hinweise B-5 und B-6 (Abschnitt 8) |
| Q23 | `kurs_offen` fehlt in `ERSTATTUNG_GRUENDE` | Bestätigt (`:255` gibt zurück, `:39-40` führt nicht): Grund in der Liste ergänzen (Änderung am Worker in B9) |
| Q24 | "Mindert das Guthaben" für Regel `auszahlung` | PayPal `Balance Impact` existiert [belegt]: `saldo_wirkung == 'debit'` und `netto_cent < 0`; fehlt die Spalte, nur `netto_cent < 0` plus Dateiprobe; `Memo` führt zu Ziel `ohne_wirkung` (Abschnitt 5) |
| Q25 | Paid-Plan: Grenzen und Messung | Belegt: 10.000 Subrequests, 30 s CPU, 128 MB, 30 Mio. CPU-ms/Monat; Aufrufgrenzen konservativ (Abschnitt 11). Zu messen bleiben nur CPU und Speicher bei 2.000 Zeilen (B20); der Parser braucht bei 300.000 Zeilen in Node rund 1,2 GB, im Browser Gate B20 |
| Q26 | Prüfer-CSV: `extra` als eine Spalte oder je Schlüssel? | Version 3: eine Spalte `extra_json`. **Version 4:** eine Spalte `zusatz_json` (der CSV-Kopf bleibt über `zusatz_version` stabil; die Schlüssel sind abschließend und stehen in der Hilfe), dazu `zusatz_version` und der Verweis auf das Original (Abschnitt 15) |
| Q27 | Speist `zaehler_belege_*` oder der neue Zeilenzähler irgendwo eine Grenze oder Anzeige (Tarifregel), die den Bericht-Import treffen könnte? | **Nein** (Prüfung `3097c17`): nur Schreiben ohne Sperre und Anzeige `belegzaehler` im Integrationsstatus; keine Grenze (Abschnitt 11) |
| Q28 | Nimmt der Kern eine negative § 13b-Position (Gebührenrückgabe) an? | **Nein, Rückfall aktiv:** Der Kern lehnt jede Form ab (`PF_BETRAG`, `negative_zahlung`, `rc_korrektur`). Rückgabebelege nicht in den Kern schreiben; `GEBUEHR_RUECKGABE` gilt verbindlich (Abschnitt 3 und 8); B3-10 ist Wächter |

---

## 14. Gegenlesung (Notizen)

Die Notizen ändern nur diesen Abschnitt und die Summe (Abschnitt 0). Regeländerungen aus Gegenlesungen laufen über eine neue `vertrag_version` (Version 3: siehe unten und Abschnitt 16; Version 4: Abschnitt 17).

- **AS (Opus, 28.11.2026, `D:AS-gegenlesung-datenvertrag.md`):** Gegenlesung von Version 1 mit den Befunden H1 bis H5 und M1 bis M13 sowie den niedrigen Befunden L1 bis L13. Alle H- und M-Befunde sind in **Version 2** umgesetzt oder begründet abgelehnt (Tabelle unten). Dazu kommt die Entscheidung von Jona zu Q8 (kein vertragliches Limit). Die Prüfsumme und die Bytegleichheit der Kopien in Version 1 hat AS bestätigt.
- **B5 (Parser, `A:docs/stufe3-b5-bericht.md`, 28.11.2026):** Gebaut gegen Version 2, 116 Tests grün, Mutationstest der Negativliste mit 86 Mutanten (einer als bekannte Redundanz zugelassen). Die Fixture-Pflicht aus AS H1 ist für Stripe (26 Spalten), PayPal englisch (30) und PayPal deutsch (18, vermutete Köpfe) erfüllt; die vollständige Spaltenliste fehlt (O13). Die 13 Fragen und Annahmen des Berichts sind in Version 3 umgesetzt oder als offene Fragen geführt (Abschnitt 16). Wirkungsvollster Befund: `regex_telefon` verstümmelte Daten und Beträge (Nr. 1). Die Zusage zur Datenminimierung (Abschnitt 4.3) bleibt unverändert.
- **B6 (Plan-Modul, `W:docs/stufe3-b6-bericht.md`, 28.11.2026):** Gebaut gegen Version 2, nicht verdrahtet. Die 14 Entscheidungen des Berichts sind in Version 3 übernommen, eine davon (Nr. 7, `summen_app` mit Dubletten) mit Gegenvorschlag (Abschnitt 12 Nr. 23, Abschnitt 16). Der Bericht hat den Eintrag "B6: ausstehend" in dieser Datei bewusst nicht geändert; er ist hiermit erledigt.
- **B3 und Opus-Prüfung Q18/Q28 (`D:AU-q18-13b-kleinunternehmer.md`, `A:docs/stufe3-b3-bericht.md`, 28.11.2026):** Q18 = ja, Q28 = nein. Der Goldentest B3 (Commit `668ada4`: 25 Tests, 16 Mutanten rot) stimmt in den Zahlen mit der Handrechnung und der Opus-Prüfung überein; B3 hat zusätzlich N3 (Gebühr plus Rückgabe) geprüft: Eine in den Kern geschriebene Rückgabe macht Kz 83 und die EÜR des ganzen Zeitraums zum Zwischenwert, das begründet den Rückfall `GEBUEHR_RUECKGABE`. Unsicher bleibt der EÜR-Zeitpunkt im Jahreswechsel (§ 11 Abs. 2 S. 2 EStG, B3-6; Frage O16). Befunde B-1 bis B-7 und Q28-1 bis Q28-4: Abschnitt 16.
- **AW (Opus, 28.11.2026, `D:AW-gegenlesung-stufe3-bausteine.md`):** Gegenlesung von B5 (Parser), B8 (ZIP) und B6 (Plan-Modul) gegen Version 2. Die Befunde zu B6 sind im Worker-Code korrigiert (`W:docs/stufe3-b6-bericht.md`, Abschnitt "Korrektur nach Gegenlesung AW", Commits `e6ebea0`, `dec93fd`, `d9f3dd6`) und hier in **Version 4** als Vertragsänderungen nachgezogen; ebenso M-B5-3 bis M-B5-5 und M-B8-1. M-B5-1 (Negativliste mit Lücken) ist durch die Grundsatzentscheidung AX ersetzt (Positivliste).
- **AX (Opus, 28.11.2026, `D:AX-entscheidung-extra-spalten.md`):** Grundsatzgutachten zu M-B5-1 mit den Optionen A (Negativliste nachschärfen), B (Positivliste je Profil) und C (kein `extra`). **Entscheidung (Jona, folgt der Empfehlung): Option B.** Umsetzung in Version 4 (Abschnitt 4, 2, 10.1, 15). Offene Punkte nur für Anwalt und Steuerberater: O18, O20, O23, O24.
- **BE (Opus, 28.11.2026, `D:BE-gegenlesung-app-b5v4-ba.md`):** Gegenlesung des Parsers B5 nach Version 4 und der App-Korrektur nach BA. Keine hohen Befunde; vier mittlere (BE-M1 bis BE-M4) und sieben niedrige (BE-N1 bis BE-N7). Alle vier mittleren sind in Version 5 umgesetzt (Abschnitt 18), BE-N1 bis BE-N3 im Parser, BE-N4 und BE-N5 als Bedingungen in 4.8.
- **B6-Bericht Korrektur AW (`W:docs/stufe3-b6-bericht.md`):** fünf Vertragsänderungen (Kern-Eingabe brutto, `rechnungsnr`, Reihenfolge und `saldo_vor_cent`, Kontext-Pflicht, Dublette) sowie die Frage M-B6-5 (Gebühr bei Prüfen) in Version 4 übernommen (Abschnitt 17). Der B5-Bericht (`A:docs/stufe3-b5-bericht.md`) enthält gegenüber Version 3 nichts Neues.
- **AY (Opus, 28.11.2026, `D:AY-gegenlesung-b13-und-av.md`, B-M1, B-M2):** Der Weg der Einwilligung zur Erinnerungsmail fehlte, das Datenmodell war je Plattform. **Entscheidung (Jona): ein kontoweiter Schalter, Standard aus.** Version 4: Kontodokument `_konto` (Abschnitt 6.1a), Pflichten der Aktion `einstellungen` (Abschnitt 6.3), Opus-Gegenlesung von B9 und B12 vor dem Einschalten. B-M3 (Impressum in der Mail) und B-M4 (bestätigte Adresse beim Versand) sind Code und Text von B13, nicht Vertragsinhalt.

**Befund → Änderung in Version 2 / bewusst nicht**

| Befund | Änderung bzw. Begründung | Stelle |
|---|---|---|
| H1 Negativliste lässt Personenspalten durch | **umgesetzt:** Rollen PayPal/Stripe ergänzt (`town/city`, `state / province …`, `buyer id`, `comment 1/2`, `item details`, `option 1/2 value`, `customer_description`, `customer_id`, `description`; deutsche Köpfe `adresszeile`, `adresszusatz`, `bundesland`, `hinweis`, `option 1 wert`, `kaeufer-id`); Muster mit Leerzeichen und Schrägstrich, zusammengesetzte Wörter über `muster_kompakt`; Telefon- und E-Mail-Wertfilter; Fixture-Pflicht B5; `negativliste_version: 2` | 4 |
| H2 Erstattungsdeckung sucht das Original | **umgesetzt:** neues Feld `objekt_ref`; Deckung über `plattform_ref` der Webhook-Erstattung (`rechnung_eingehend`, `erstattung == true`), Weg 1b über `ursprung_id`; fehlt `objekt_ref`, gilt `moeglicherweise_gedeckt` | 2, 9.1 |
| H3 Regeln überschreiben Sicherheitscodes | **umgesetzt:** Regeln wirken nur bei `ART_UNBEKANNT` | 3, 5 |
| H4 Gebührenbetrag undefiniert | **umgesetzt:** `gebuehr_betrag_cent` (`−netto` bei `art == 'gebuehr'`, sonst `−gebuehr_cent`); Rückgaben als eigener Beleg `gebuehr_art: 'rueckgabe'`, sonst `GEBUEHR_RUECKGABE` "Prüfen"; Regel 3 für `gebuehr`: `netto_cent < 0`. Goldentest B3 um negative Position erweitern (Q28). **Version 3:** Q28 = nein, der Rückgabebeleg entfällt, `GEBUEHR_RUECKGABE` gilt verbindlich (Abschnitt 12 Nr. 18) | 3, 5, 8 |
| H5 Unteranfragen-Budget | **umgesetzt:** gebündelte `in`-Abfragen (höchstens 30 Werte), Formel `U(Z, G, K)`, eigenes Budget 400, Grenzen daraus abgeleitet, `BUDGET_ERSCHOEPFT` vor dem Lesen | 9.1, 11 |
| M1 Index- und Paketstatus von Prüfen-/gedeckt-Zeilen | **umgesetzt:** Indexstatus `p`, `f`, `w` (erneut planbar), `ueberholt_durch` im CSV; Auszahlungssumme über alle neu indexierten Zeilen | 10.3, 10.4, 15 |
| M2 Fremdwährungs-Auslöser zu weit | **umgesetzt:** `fremd` nur bei abweichender Währung; Gebühr in EUR wird gebucht (Index `f`) | 2, 3 |
| M3 PayPal-Vorschau geht an den Worker | **umgesetzt:** `vorschau` und `buchen` für PayPal verlangen `bericht_import_paypal`, sonst `PAYPAL_NUR_LESEN`; Nicht-Piloten nur Browser-Vorschau | 7.1, 7.2 |
| M4 Kein Ziel für Memo-Zeilen | **umgesetzt:** Ziel `ohne_wirkung` (nur `memo` oder alle Beträge 0, mit grüner Dateiprobe), Zusatzfeld `saldo_wirkung` | 2, 5 |
| M5 `name`/`absender` der Bericht-Belege | **umgesetzt:** `name = absender` = Plattformname (`Stripe`, `PayPal`) | 8, 9.2 |
| M6 Zweite Verteidigung im Worker zu schwach | **umgesetzt:** Worker wendet das ganze JSON (Rollen, Muster, Wertfilter) an, `extra_nachgefiltert` | 4.4 |
| M7 Doppelte Gebühren durch alte `stripe_fee_*` | **umgesetzt:** Altbestand-Deckung über `batchGet`, Vorschauhinweis im Steuerart-Dialog | 3, 9.1 (Weg G) |
| M8 Kein Löschweg für einzelne Importe | **umgesetzt als dokumentierter Handprozess** (kein neuer Endpunkt in Version 2) | 10.7 |
| M9 Grenze und Zähler je Konto und Tag | **teilweise, bewusst nicht als Grenze:** Zähler für Belege und Zeilen werden **nur gemessen**; keine Grenze und kein `429 GRENZE_ERREICHT`, weil jede Konto-/Tagesgrenze eine Kundengrenze wäre und "unbegrenzt" berührt (Entscheidung Jona zu Q8). Missbrauchsschutz ohne Kundengrenze über Admin-Bericht und Einzelfallprüfung | 7.3, 11 |
| M10 Index-Eintrag als Map mit drei Feldern | **umgesetzt:** ein Textwert `"<p>:<s>"` je Eintrag | 10.3 |
| M11 Betrag des Korrekturbelegs | **umgesetzt:** `cent = \|brutto_cent\|`, Gebührenanteil in die Gebühren, Einnahme fehlt = Σ brutto | 3, 9.2 |
| M12 Zeilen aus festgeschriebenen Tagen | **umgesetzt:** `ZEITRAUM_FESTGESCHRIEBEN` mit Weg (Entsperren oder bewusst ausnehmen, `tage_ausnehmen`), `monat_vollstaendig` nach Transaktionstag | 7.3, 7.6 |
| M13 Bankzeile mehreren Auszahlungen | **umgesetzt:** Sperrdokument `plattformbank/…` mit `exists=false` | 7.5, 10.7 |
| L1 bis L13 (niedrig) | **umgesetzt:** L1/L2 (siehe M1), L3 (`modus` gleich Status), L4 (Archiv-Wiederholung, Storage-GET), L5 (`automatisch`), L7 (Auszahlungsbetrag: erster Wert gilt), L8 (Inkrement-Write im Commit), L9 (CSV `zurueckgezogen`), L10 (höchstens 300 Regeln), L11 (Fundstelle `berlinDatumAlsString`), L12 (Commit-Grenze), L13 (`FORM`/`FORMAT` in Abschnitt 12). Beispiel: Korrekturbeleg `buchbar: false` ohne Bestätigung. `withheld_tax` führt zu `GEBUEHR_MIT_STEUER`. **Bewusst nicht:** Steuerfall `A_KU` statt `UNBEKANNT` bei "Einnahme fehlt" (optional laut AS, Satzwahl bleibt O8 (früher Q16) bei Jona) und Umbenennung `E_INLAND_OHNE_VORSTEUER` (nur Anzeige, Kernname) | verteilt |

---

## 15. Feldliste der Paket-CSV (Prüferexport, B15)

Zweck: maschinell auswertbarer Export der Pakete je Zeitraum (Datenzugriff nach § 147 Abs. 6 AO, J2 5(d) Aufbewahrung, J2 6(b) Nr. 5; Z Ä16). Format: CSV nach RFC 4180, Trenner `;`, Zeilenende CRLF, UTF-8 mit BOM, Beträge als ganze Cent-Zahlen (keine Formatierung), leere Zelle für fehlende Werte. [Annahme: Format, Frage Q26]

Spalten in dieser Reihenfolge (Felder der normalisierten Zeile plus `zusatz` plus `paket_id`, `beleg_id`, `gebuehr_beleg_id`, `sha256` und die Verweise auf das Original): [Z B1 "Feldliste für die Paket-CSV"]

`paket_id`, `beleg_id`, `gebuehr_beleg_id`, `sha256`, `herkunft`, `plattform`, `konto_ref`, `import_id`, `profil_id`, `profil_version`, `tag`, `zeit_utc`, `z`, `ref`, `bezug_ref`, `objekt_ref`, `auszahlung_ref`, `art`, `art_roh`, `klasse`, `brutto_cent`, `gebuehr_cent`, `netto_cent`, `steuer_einbehalt_cent`, `waehrung`, `fremd_waehrung`, `fremd_betrag_cent`, `land_code`, `land_quelle`, `artikel`, `rechnung_nr`, `pruefen`, `saldo_cent`, `saldo_wirkung`, `ueberholt_durch`, `zurueckgezogen`, `zusatz_version`, `zusatz_json`, `original_sha256`, `original_ablage`

- `sha256` = Prüfsumme des Pakets (nicht der Zeile). `beleg_id` = `beleg_id` der Paketzeile, sonst der Beleg mit `bericht.z == z` (nachgetragene Korrekturbelege), sonst leer. `gebuehr_beleg_id` = `gebuehr_beleg_id` der Paketzeile (Beleg des Gebührenteils), sonst leer.
- `zusatz_json` = `zusatz` als JSON-Text (Schlüssel sortiert; die Schlüssel sind die der Positivliste, Abschnitt 4.2). Die Liste ist abschließend, deshalb genügt eine Spalte; der CSV-Kopf bleibt über `zusatz_version` stabil. [AX 6.1, Q26]
- **Verweis auf das Original (Version 4):** `original_sha256` = SHA-256 der Originaldatei laut Protokoll (über `import_id`); `original_ablage` = `archiv_pfad` bei Wahl `kontolux`, sonst `selbst:<original_archiv_bestaetigt_am>`. Der Export legt außerdem eine Begleitdatei `LIESMICH_plattformberichte.txt` bei: "Dieser Export enthält ausgewählte Spalten der Berichte (Positivliste, `zusatz_version` N). Der vollständige Inhalt steht in den Originaldateien (Spalten `original_sha256` und `original_ablage`)." [AX 6.1, Annahme: Dateiname]
- `ueberholt_durch` = `paket_id` des neueren Pakets, auf das der Tagesindex für diese Zeile inzwischen verweist (Zeile wurde erneut geplant, Abschnitt 10.3), sonst leer. `zurueckgezogen` = Tag des Zurückziehens (Abschnitt 7.7) oder leer; zurückgezogene Pakete bleiben unverändert. [AS L1, L9]
- Für Zeilen mit `herkunft: 'webhook'` (später, F2) gelten dieselben Spalten.

---

## 16. Änderungen Version 2 → Version 3 (Quelle → Änderung / bewusst nicht)

Stand Version 3; die Stellenangaben nennen die Abschnittsnummern von Version 3 (Abschnitt 4 ist seit Version 4 neu gegliedert). Die Änderungen auf Version 4 stehen in Abschnitt 17.

Quellen: **B5** = `A:docs/stufe3-b5-bericht.md` (Nr. = Nummer in "Fragen und Annahmen"), **B6** = `W:docs/stufe3-b6-bericht.md` (Nr. = Nummer in "Entscheidungen"), **AU** = `D:AU-q18-13b-kleinunternehmer.md`, **B3** = `A:docs/stufe3-b3-bericht.md`. Die Spalte "Stelle" nennt den Abschnitt dieses Vertrags.

| Quelle | Änderung bzw. bewusst nicht (mit Grund) | Stelle |
|---|---|---|
| B5 Nr. 1 `regex_telefon` trifft ISO-Daten und Dezimalbeträge | **umgesetzt:** `telefon_ausnahme_ganzer_wert` (nur wenn der ganze Wert so aussieht; alle anderen Filter laufen weiter); `negativliste_version: 3` | 4.2, 4.3 |
| B5 Nr. 2 `SUMMENPROBE_ZEILE` gegen `FORM` | **umgesetzt:** Parser-Code gesetzt = Zeile unter "Prüfen", nie gebucht; nicht gekennzeichneter Bruch = `FORM`; Rangfolge der Parser-Codes festgeschrieben | 2a, 12 Nr. 17 |
| B5 Nr. 3 Zeilen ohne Zeit oder ID | **umgesetzt:** `lokal_pruefen`, nie gesendet, nicht in `summen_app`, Oberfläche blockiert den Tag (ist er nicht bestimmbar, die Datei) | 2a, 12 Nr. 27 |
| B5 Nr. 4 Rangfolge Land | **festgelegt** [Annahme]: Stripe Adresse vor Karte, PayPal Käufer-Land vor Adresse; Abgleich mit J2 5(d) bleibt offen (J2 nennt keine Rangfolge) | 2a, O17 |
| B5 Nr. 5 PayPal-Status | **umgesetzt:** nur `completed` gebucht; `pending` und `voided` ausgelassen und gezählt; `refunded` und der Rest `STATUS_UNBEKANNT`; Werte offen (O14) | 2a, 12 Nr. 26 |
| B5 Nr. 6 Entdoppeln in der App | **umgesetzt:** App entdoppelt vor dem Senden, Worker nochmals vor der Nachrechnung | 2, 7.2, 12 Nr. 23 |
| B5 Nr. 7 PayPal-Spaltenliste unvollständig | **übernommen als Pflicht und offene Frage** (Nachtrag B4/B20); Mutationstest als Teil der Testpflicht | 4.5, O13 |
| B5 Nr. 8 und 9 Q4, Q5, Trennzeichen PayPal deutsch | **offen geführt** (echte Datei, B20): Trennzeichen und Typ-Spalte in O2, Zeitzone Stripe in O3 | 13.1 |
| B5 Nr. 10 Nicht-Cent-Währungen | **umgesetzt:** kleinste Einheit der Währung, immer `WAEHRUNG_STELLEN`, gleiche Tabelle im Worker, Worker setzt den Code selbst | 2a, 12 Nr. 28 |
| B5 Nr. 11 Kappung der Wertfilter-Eingabe | **umgesetzt:** `eingabe_max_zeichen: 2000` in der Negativliste, App und Worker gleich | 4.2, 4.3 |
| B5 Nr. 12 `artikel`, `rechnung_nr`, `art_roh` | **umgesetzt:** `artikel` nur bei `verkauf`; `rechnung_nr` bei E-Mail oder über 40 Zeichen weggelassen; leerer `art_roh` = `leer` | 2a |
| B5 Nr. 13 Strukturbericht | **bewusst nicht:** reine App-Interna (Maskierung in `kontoauszug.js`), kein Vertragsinhalt | – |
| B5 Hinweise B7 (Profile) | **teilweise:** Profilspalten-Ausnahme nur für die gewählte Spalte (4.3); unbelegte Arten (Stripe Streit, PayPal Typwerte) als O14. **Bewusst nicht:** Regel "Profiländerung erhöht `profil_version`" (steht schon in Abschnitt 1) | 4.3, O14 |
| B5 Messung 300.000 Zeilen (rund 1,2 GB in Node) | **bewusst nicht geändert:** Grenze 300.000 Zeilen bleibt (Abschnitt 11); Messung im Browser ist Gate B20, ein Rückfall (Web Worker) wäre App-Sache, nur bei Scheitern Version 4 | 13.2 Q25 |
| B6 Nr. 1 Gebührensumme der Bestätigung | **umgesetzt:** Definition von `gebuehr_summe_cent`, neues Feld `gebuehr_erwartet` in der Vorschau | 7.2, 7.3 |
| B6 Nr. 2 Ganze Zeile wartet | **umgesetzt:** nie halbe Zeile; Vorschau zeigt alle Belege | 7.3 Nr. 1 |
| B6 Nr. 3 Gebührenrückgabe (mit Q28) | **umgesetzt:** ganze Zeile `GEBUEHR_RUECKGABE`, auch PayPal-Erstattung mit Entgelt-Rückgabe; kein Rückgabebeleg; `gebuehr_rueckgabe_summe_cent` entfällt | 3, 8, 12 Nr. 18 |
| B6 Nr. 4 `withheld_tax` | **umgesetzt:** ganze Zeile `GEBUEHR_MIT_STEUER` (der Vertrag sagte nur "Gebührenteil") | 3 |
| B6 Nr. 5 `gebuehr_beleg_id` | **umgesetzt:** Feld an der gespeicherten Zeile, Paket-CSV-Spalte, genauere Fassung von `beleg_id`, `beleg_ids[]` nur eigene Belege | 2, 10.2, 15, 12 Nr. 21 |
| B6 Nr. 6 `paket_id`-Kollision | **umgesetzt:** `paket_zaehler_start` = 1 + Pakete mit gleicher `quelle_ref` | 10.2, 12 Nr. 25 |
| B6 Nr. 7 `summen_app` mit Dubletten | **anders gelöst (Gegenvorschlag):** `summen_app` über die entdoppelten Zeilen, weil die App schon entdoppelt sendet; B6 muss gegen entdoppelte Zeilen rechnen. Grund: Roh-Summen setzten voraus, dass die App Dubletten sendet | 2, 7.2, 12 Nr. 23 |
| B6 Nr. 8 neue Codes | **umgesetzt:** alle acht Codes des Berichts (`DECKUNG_FEHLT`, `MOEGLICHERWEISE_GEDECKT`, `BETRAG_WEICHT_AB`, `OHNE_SALDOWIRKUNG`, `AUSZAHLUNG_MIT_GEBUEHR`, `KU_13B_GOLDENTEST_OFFEN`, `BESTRITTEN_OFFEN`, `PLAN_INKONSISTENT`) und neu `RC_EINGANG_AUS` aus AU B-1; in der Anfrage nur die acht Parser-Codes zulässig | 2, 3, 7.1, 7.2, 12 Nr. 22 |
| B6 Nr. 9 Kleinunternehmer § 13b | **umgesetzt, mit Q18 = ja:** `ku_13b_goldentest_gruen` darf `true` sein, wenn B3 grün und B-1/B-2 erfüllt; sonst `false` | 7.3, 8 |
| B6 Nr. 10 Regel `umrechnung` (`g`) gegen Profilart (`p`) | **bewusst nicht geändert, klargestellt:** Regel = Nutzerentscheidung, Profilart = Erkennung | 5 Nr. 5 |
| B6 Nr. 11 Dateiprobe PayPal und Stripe | **umgesetzt:** Einzelheiten (Memo, Zeile am Anfang, Stripe ohne `auszahlungen[]`) | 5 Nr. 2 |
| B6 Nr. 12 Rückbuchung ohne Eintrag | **umgesetzt:** gilt wie `bestritten: null` | 7.3 |
| B6 Nr. 13 `FESTGESCHRIEBEN` | **umgesetzt:** `weg`, `wege`; `tage_ausnehmen` nur bei festgeschriebenem Tag, sonst `FORM` | 7.1, 7.3 |
| B6 Nr. 14 `PLAN_INKONSISTENT` | **umgesetzt:** interner Fehler (500), nichts geschrieben | 7.1, 7.8 |
| B6 Hinweise B9 (Reihenfolge, `kontext`, Ausgabe) | **umgesetzt:** `deckungBenoetigt` → `planBilden` → `korrekturBauen` → zweiter Plan; Tabelle der `kontext`-Felder (neu `rc_eingang`); Vorschau-`auszahlungen[]` mit `betrag_cent` und `differenz_cent`; Zähler `m` | 7.2, 7.3, 7.8, 9.2 |
| B6 Hinweis Worktree (fremde Änderungen, 4 rote Tests) | **bewusst nicht:** kein Vertragsinhalt | – |
| AU Q18 = ja, B-1 | **umgesetzt:** `gegenpartei.land` aus dem Plattformprofil (`anbieter_land`), Kern-Option `rc_eingang`, sonst `RC_EINGANG_AUS` | 8, 7.3 |
| AU B-2 | **umgesetzt:** Zeitraum im Banner bestätigen und als `voranmeldung_verlauf` speichern, sonst `KU_13B_GOLDENTEST_OFFEN` (`zeitraum_offen`) | 8 |
| AU B-3, B3 Hinweis | **umgesetzt:** `kennzahlen['67']` ist `0`, Zeile 41 ohne Eintrag | 8 |
| AU B-4 veraltete Normzitate im Kern | **bewusst nicht:** Kern und Kundentext, kein Vertragsinhalt; beim nächsten Kern-Release mit dem Bündel | – |
| AU B-5 Zeile 23 / Kz 48 | **umgesetzt als Banner-Hinweis**; Pflicht in der 4a-Voranmeldung als O16 | 8, O16 |
| AU B-6 Kz 186 | **umgesetzt als Banner-Hinweis** (erfasste Zahlung ans Finanzamt) | 8 |
| AU B-7, B3 Hinweis Cent-Abweichung | **umgesetzt als Vermerk** (kein Fehler) | 8 |
| AU Q28 = nein, Q28-1 | **umgesetzt:** Q28 beantwortet, Rückfall verbindlich, kein Rückgabe- und kein Korrekturbeleg in den Kern | 3, 8, 13.2 |
| AU Q28-2 Saldieren von Gebühr und Rückgabe im selben Zeitraum | **bewusst nicht:** AU nennt es [unsicher], es verändert das Tagesbeleg-Modell und die Deckung; ohne Kernänderung kein Gewinn, der die Mehrdeutigkeit rechtfertigt | – |
| AU Q28-3 § 17-Berichtigung im Kern | **bewusst nicht:** Kernänderung mit Opus-Gegenlesung; käme als Version 4 | 8 |
| AU Q28-4 und B3-10 als Wächter | **umgesetzt:** B3-10 hält die Ablehnung fest; bei einer Kernänderung auf die Soll-Werte umstellen | 8 |
| AU Gegenprobe DATEV (3143, BU 95 beim Kleinunternehmer) | **bewusst nicht:** nicht Gegenstand der Kernprüfung, gehört zu B11 | – |
| B3 Abweichung EÜR Jahreswechsel (§ 11 Abs. 2 S. 2 EStG), Zahllast Z. 45 | **offen geführt** (EÜR-Zeitpunkt [unsicher]); Zahllast stimmt mit AU überein | O16 |
| B3 Hinweis "Test nicht in `test-steuerkern-alle.mjs`" | **bewusst nicht:** Repo-Pflege, kein Vertragsinhalt | – |
| Q27 (Zähler speist keine Grenze) | **beantwortet:** Nachweis im Worker-Code (Schreiben und Anzeige, keine Grenze); Fundstelle `:8208` auf `:8210` berichtigt | 11, 7.3 Nr. 6, 13.2 |
| Offene Fragen | **neu nummeriert** (`O1` bis `O17`), beantwortete Fragen in 13.2; fünf neue offene Fragen (O13 bis O17) | 13 |
| Form | `vertrag_version: 3`, `negativliste_version: 3`, Vertragsversion im Protokoll (10.1), Abschnitt 12 Nr. 17 bis 28, Abschnitt 14 B5, B6, B3/AU, Prüfsumme neu | 0, 10.1, 12, 14 |

---

## 17. Änderungen Version 3 → Version 4 (Quelle → Änderung / bewusst nicht)

Quellen: **AX** = `D:AX-entscheidung-extra-spalten.md`; **AW** = `D:AW-gegenlesung-stufe3-bausteine.md`; **B6** = `W:docs/stufe3-b6-bericht.md` (Abschnitt "Korrektur nach Gegenlesung AW"); **B5** = `A:docs/stufe3-b5-bericht.md`; **AY** = `D:AY-gegenlesung-b13-und-av.md` (B-M1, B-M2, Entscheidung Jona: kontoweite Einwilligung). Die Spalte "Stelle" nennt den Abschnitt dieses Vertrags. "Bewusst nicht" nennt den Grund.

| Quelle | Änderung bzw. bewusst nicht (mit Grund) | Stelle |
|---|---|---|
| AX Option B (Empfehlung, entschieden) | **umgesetzt:** nur Profilrollen und feste Positivliste je Profil; alle anderen Spalten nicht gelesen, nur gezählt; Feld `extra` wird `zusatz` (Typen, eigene `zusatz_version`, die nicht in `profil_version`, `regel_id`, `import_id` eingeht); X2 Nr. 11 in diesem Punkt geändert, Pflichtwahl bleibt | 1, 2, 4.1, 12 Nr. 29 |
| AX 5.2 Startliste | **umgesetzt:** 30 Stripe- und 35 PayPal-Spalten mit Typ (`betrag`, `datum`, `id`, `wert`, `text`); deutsche PayPal-Variante ohne Zusatzspalten; "Ausdrücklich nicht"-Liste; Prüfung gegen echte Dateien offen (O19). **Abweichung von AX:** `withheld_tax` steht nicht in der Zusatzliste, sondern ist Profilrolle (eigenes Feld) | 4.2, O19 |
| AX 6.1 Feld `steuer_einbehalt_cent` | **umgesetzt** (AX empfiehlt das eigene Feld): Stripe `withheld_tax`, leer = fehlt, unlesbar = `lokal_pruefen` (`BETRAG_UNLESBAR`) | 2, 2a, 3, 12 Nr. 30 |
| AX 5.2 PayPal-Gebührenspalten (`Campaign Fee`, `Credit Transactional Fee`, `Installment Fee`, `Sales Tax`, `Tip`) | **umgesetzt:** Zeile mit Wert ungleich 0 unter "Prüfen" (`ZUSATZBETRAG`) bis B7 mit echter Datei klärt; **kein** neuer Parser-Code (der Worker entscheidet aus `zusatz`, wie bei `GEBUEHR_MIT_STEUER`; so bleibt die Parser-Codeliste kurz und der Worker ist die zweite Verteidigung); unlesbarer Wert dieser Spalten = `lokal_pruefen` (sonst fiele eine Gebühr still weg) | 2a, 3, 4.2, 12 Nr. 37, O20 |
| AX 6.1 Abschnitt 4 neu; Negativliste nur Testprüfung und Wertfilter; AW-Schärfungen übernehmen | **umgesetzt:** `negativliste_version: 4` (`E` mit Ziffer, `personenwoerter`, `customer_facing_` eingeengt, `^card_(funding|network)$` ausgenommen); Wertfilter nach Typ (`id`: nur E-Mail und IBAN, damit PayPal-Belegnummern nicht als Kartengruppe fallen); Mutationstest von Rollen und Muster entfällt (sie filtern keine Spalten mehr), ersetzt durch Positiv-gegen-Negativ-Test und 63-Köpfe-Test | 4.3, 4.6 |
| AX 6.1 Worker: ablehnen statt nachfiltern | **umgesetzt:** unbekannter Schlüssel `SCHLUESSEL_UNBEKANNT`, Typfehler `FORM`, Wertfilter nur noch auf `text`, `artikel`, `rechnung_nr` (`werte_nachgefiltert`) | 4.4, 7.1 |
| AX 6.1 Protokoll (`spalten_*`, `kopf_sha256`, `zusatz_version`, `zusatz_verworfen`) | **umgesetzt** als Anfragefeld `spalten` (nur die App kennt die Datei) und Protokollfeld; Namen der ignorierten Spalten verlassen den Browser nie | 4.5, 7.2, 10.1 |
| AX 6.1 Pakete (Begründung Byte-Teilung), Paket-CSV | **umgesetzt:** Begründung angepasst, `zusatz_version` am Paket; CSV mit `zusatz_json` statt `extra_json` (feste Spalten je Profil **bewusst nicht**: der Kopf bliebe sonst nicht über `zusatz_version` stabil), `steuer_einbehalt_cent`, `original_sha256`, `original_ablage`, Begleitdatei `LIESMICH_plattformberichte.txt` | 10.2, 15 |
| AX 6.1 Beispiel 7.2 mit `extra` widerspricht der Regel | **korrigiert:** `reporting_category` ist Profilrolle (`art`), die Beispielzeilen tragen `zusatz` mit Zusatzspalten, dazu `zusatz_version` und `spalten` | 7.2 |
| AX 6.2 Prüferzugriff `plattformberichte` in `PRUEFER_DATEI_ORDNER` (`W:worker.js:4433`) | **umgesetzt als Abnahmepunkt B9/B18** (Eintrag fehlt heute; Fundstelle von `:4396` auf `:4433` berichtigt) | 6.2, 10.7 |
| AX 4 und 6.2 Text zu `selbst`, 10-MB-Grenze | **umgesetzt:** Hinweistext zu `selbst` (Vorschlag der Bestätigung). **Bewusst nicht entschieden:** höhere Storage-Grenze (Entscheidung Jona, O21) | 6.2, O21 |
| AX 6.1 Frage Q14, Q15, Q26 | **neu beantwortet** (Version 4 in der Antwort) | 13.2 |
| AX 6.3 Texte (AVV Anhang II, Datenschutzerklärung 10a, Hilfe, App, Verfahrensdokumentation) | **bewusst nicht im Vertrag** (Texte gehören zu B18); der Wortlaut der Zusage steht in 4.7, die Anwaltsfragen als O24 | 4.7, O24 |
| AX 7 Steuerberater, Anwalt | **als offene Fragen geführt** (O23, O24; Wirkung der PayPal-Spalten O20, Gebühr bei Prüfen O18) | 13.1 |
| AX 6.4 Übergangslösung | **bewusst nicht Vertragsinhalt** (Stufe 3 ist nicht live; Pflicht an B9: vor dem ersten Pilot prüfen, dass keine `plattformpakete` mit `extra` existieren, Testkonten leeren) | – |
| B6 Nr. 1 `betrag.art` | **umgesetzt:** `art: 'netto'` nur für `RC_13B_EU`, sonst Berichtsgebühr brutto (`kern.brutto_cent`); DATEV BU 9 bei `DE_UST_AUSGEWIESEN` | 7.8, 8, 12 Nr. 32 |
| B6 Nr. 2 `rechnungsnr` | **umgesetzt:** `PB-<JJJJMMTT>-<import_id[0:6]>-<beleg_id[9:21]>`, kein Zähler; Storno-Gegenbelege `PBS-…` [Annahme] | 8, 12 Nr. 33 |
| B6 Nr. 3 Zeilenreihenfolge, `saldo_vor_cent` | **umgesetzt:** Reihenfolge ohne Bedeutung, Kantenmodell der Saldenkette, optionales Anfragefeld `saldo_vor_cent` (je Währung) | 2, 5, 7.2, 12 Nr. 34 |
| B6 Nr. 4 Tabelle `kontext` mit Spalte "Pflicht" | **umgesetzt:** `FORM` mit `feld: 'kontext.<name>'` bei fehlendem `index`, `festschreibung`, `steuerstatus`, `gebuehr_altbestand` (Stripe); `summen_app` je Aufruf; `deckungBenoetigt` braucht nur `index` | 7.8, 12 Nr. 43 |
| B6 Nr. 5 Dubletten-Definition | **umgesetzt:** gleiche Beträge, `ref`, `art`, `art_roh`, `zeit_utc`, `pruefen`, `saldo_cent`; **zusätzlich `saldo_wirkung`** (AW N-B5-6; der Worker-Code nimmt es noch auf, B6 hat es nicht). Abweichung: `ZEILE_MEHRDEUTIG`; bei echter Dublette bleibt die Zeile mit dem kleinsten kanonischen JSON | 2, 12 Nr. 35 |
| B6 `PLAN_VERTRAG_VERSION` 3 auf 4 | **umgesetzt als Vertragsklärung:** der Code ist auf 4 anzupassen, Test gegen `vertrag_version` | 7.8, 12 Nr. 40 |
| B6 M-B6-5 (Gebühr bei Zeilen unter "Prüfen") | **vorsichtige Variante umgesetzt:** Hinweis `GEBUEHR_BEI_PRUEFEN` (`hinweise[]` je Prüfen-Code und Währung), **keine Teilbuchung**. Begründung: nie halbe Zeile (Doppelbuchungsrisiko), bei `MOEGLICHERWEISE_GEDECKT` und `BETRAG_WEICHT_AB` kann die Gebühr schon anders erfasst sein (Doppelbuchung einer § 13b-Gebühr wöge schwerer), bei `OBJEKT_REF_FEHLT` und `KORREKTUR_*` ist die `gebuehr_art` unklar. Status `f` für diese Codes **bewusst nicht**, solange die steuerliche Frage offen ist: **Steuerberater (O18):** Ist die Gebühr im Zeitraum der Verrechnung zu erfassen, auch wenn die Hauptzeile offen ist, und ist die spätere Nachbuchung in einen abgegebenen Voranmeldungszeitraum (§ 13b, Kz 46/47) oder ein festgeschriebenes EÜR-Jahr eine Berichtigung? | 3, 7.2, 7.3, 12 Nr. 36, O18 |
| B6 Prüfung "Regel-Erstattungen zählen für Grenze und Budget" (AW M-B6-2) | **umgesetzt:** 40 Korrekturzeilen, `G` und `K` nach Anwendung der Regeln gezählt | 7.3, 11 |
| B6 fehlendes `summen_app` (AW M-B6-3) | **umgesetzt:** `FORM`, `feld: 'summen_app'` | 7.2, 7.8 |
| B6 N-B6-1 (widersprüchliche Eingabe), N-B6-4 (`reversal` im Streitmuster) | **umgesetzt:** `ART_UNBEKANNT` nur mit `art == 'sonstiges'` sonst `FORM`; `reversal` allein ist keine Streitgebühr | 2, 3 |
| B6 N-B6-5 (`konto_ref` nicht in `paket_id`/`import_id`) | **vermerkt:** ein Konto je Plattform in Stufe 3; vor einem zweiten Konto Vertragsänderung | 10.1 |
| B6 N-B6-6 (`berlinTag` Vektortest in beiden Repos) | **bewusst nicht Vertragsinhalt:** Sache von B9/B12 | – |
| B6 offen: `RC_EINGANG_AUS`, `gegenpartei.land` fehlen im Modul; `gebuehr_rueckgabe_summe_cent` noch hinter Schalter | **Vertrag unverändert** (gilt seit Version 3); Nachzug im Code (Abschnitt "Folgen") | 8, 7.8 |
| AW M-B5-3 (Memo-Zeilen in der Saldoprobe) | **umgesetzt:** Memo = Betrag 0 in App und Worker | 2a, 5, 12 Nr. 39 |
| AW M-B5-4 (`SUMMENPROBE_ZEILE`) | **umgesetzt:** nach `lokal_pruefen`, nie gesendet, Tag blockiert; Worker: Verletzung immer `FORM`; sieben Parser-Codes | 2, 2a, 12 Nr. 31 |
| AW M-B5-5 (`objekt_ref` für Regelzeilen `erstattung`) | **umgesetzt:** `objekt_ref` für jede Zeile mit Quelle; Worker setzt `OBJEKT_REF_FEHLT` bei Regelzeilen ohne `objekt_ref` | 2, 5, 12 Nr. 38 |
| AW M-B8-1 (mehrteilige PayPal-Dateien) | **B7 zugewiesen** mit Regeln (Teile sortieren, gleiche Köpfe, vor dem Entdoppeln zusammenführen, `summen_app` je Tagesaufruf, Hash); Einzelteile ohne ZIP abgelehnt (O22) | 2b, 12 Nr. 41 |
| AW M-B5-1 (Negativliste mit Lücken) | **ersetzt durch AX** (Positivliste); Schärfungen im Test | 4.3 |
| AW M-B5-2 (Speicherbedarf, 1,5 GB bei 180.000 Zeilen) | **bewusst nicht geändert:** Grenze 300.000 Zeilen bleibt (Abschnitt 11); Lesen im Web Worker oder zeilenweise ist App-Sache, Messung Gate B20 | 11 |
| AW N-B5-2 (Wertfilter-Lücken, Freitexte) | **bewusst nicht:** Freitexte sind von der Zusage ausgenommen und nicht filterbar | 4.7 |
| AW N-B5-3 (NFKC, Formatzeichen) | **umgesetzt** für den Abgleich mit der Positivliste | 4.1 |
| AW N-B5-4, N-B5-5, N-B5-7 (Testlücke, Zeitzonenfrage, Bruchteilsekunden), N-B8-1 bis N-B8-4 (Mac-ZIP, Texte, Größen) | **bewusst nicht Vertragsinhalt:** B5-Test, B7 mit echter Datei, B14 | – |
| AW N-B8-5 (Archiv-Wiederholung) | **umgesetzt:** vorhandenes Objekt laden, mit `archivPruefen` gegen `original_sha256` prüfen, Größe und `archiv_sha256` übernehmen | 6.2 |
| AW Hinweise B9 (`summen_app` je Aufruf, Hash bei ZIP, Wertfilter-Kappung, Zusatzschlüssel nie als Feldpfade, Index über Fortsetzungsdokumente) | **umgesetzt**, soweit Vertragsinhalt; Indexzusammenführung bleibt Pflicht für B9 | 2, 2b, 4.4, 10.2 |
| AY B-M1 (Weg der Einwilligung, Aktion `einstellungen`) | **umgesetzt als Pflicht für B9** mit anschließender Opus-Gegenlesung von B9 und B12: Server-Zeit, feste Fassungsliste (auch in `einwilligungVollstaendig`), Widerruf löscht, nur mit bestätigter Adresse (`EMAIL_NICHT_BESTAETIGT`), keine Vorbelegung, Audit mit Weg | 6.3, 7.1, 12 Nr. 42 |
| AY B-M2 (Datenmodell je Plattform) und Entscheidung Jona (ein Schalter, Standard aus) | **umgesetzt:** kontoweites Kontodokument `plattformbericht_status/_konto` mit `erinnerung_mail`, `erinnerung_mail_zustimmung_am`, `erinnerung_hinweis_version`, `erinnerung_hinweis_gesehen_am`, Merker; `erinnerung_*` entfallen je Plattform; Wirkung für später verbundene Plattformen; Abmeldelink kontoweit; `einstellungen` ohne `plattform` für Kontofelder. Firestore-Regel B10 deckt `_konto` ab (Regeltest ergänzen) | 6.1, 6.1a, 6.3, 10.5, O25 |
| AY B-M3 (Impressum in der Mail), B-M4 (bestätigte Adresse beim Versand) | **bewusst nicht Vertragsinhalt:** Mailtext und Code von B13 | – |
| B5-Bericht | **nichts Neues** gegenüber Version 3 (alle 13 Punkte in Abschnitt 16); Testzahlen (86 Mutanten) gelten bis zum Umbau | 4.6 |
| Form | `vertrag_version: 4`, `negativliste_version: 4`, `zusatz_version: 1`, Abschnitt 4 neu gegliedert, 2b neu, 6.1a neu, Abschnitt 12 Nr. 29 bis 43, Fragen O18 bis O25, Abschnitt 14 (AW, AX, B6, AY), Prüfsumme neu | 0, 4, 12, 13, 14 |

### Folgen für die Bausteine (Code-Änderungen nach Version 4)

- **B5 (App-Parser):** `planeExtra`/`wendeExtraAn`/`zweiteVerteidigung` durch `planeZusatz` (Positivliste, Typen, NFKC, Zählung) ersetzen, kein `extra`; `spalten` samt `kopf_sha256`; `withheld_tax` als Rolle `steuer_einbehalt` (unlesbar: `lokal_pruefen`); unlesbare Werte der `pruefen_wenn_ungleich_null`-Spalten: `lokal_pruefen`; `SUMMENPROBE_ZEILE` nach `lokal_pruefen`, sieben Parser-Codes; Saldoprobe Memo = 0; `objekt_ref` für jede Zeile mit Quelle; Dublettenvergleich (`pruefen`, `zeit_utc`, `art_roh`, `saldo_cent`, `saldo_wirkung`, kleinstes kanonisches JSON, Abweichung `ZEILE_MEHRDEUTIG`); Negativlisten-Daten Version 4 (JSON aus 4.3); Tests: Angriffsköpfe, Positiv gegen Negativ, Mutation der Positivliste.
- **B6 (Worker-Plan):** `PLAN_VERTRAG_VERSION` 4 mit Test; `steuerEinbehalt` liest `steuer_einbehalt_cent`; `ZUSATZBETRAG` aus `zusatz`; `hinweise` (`GEBUEHR_BEI_PRUEFEN`); `OBJEKT_REF_FEHLT` bei Regelzeilen ohne `objekt_ref`; Parser-Codes der Anfrage sieben, `SUMMENPROBE_ZEILE` in der Anfrage `FORM`; Dublettenvergleich um `saldo_wirkung` und kleinstes kanonisches JSON; `RC_EINGANG_AUS` und `gegenpartei.land` (aus Version 3 noch offen); `gebuehr_rueckgabe_summe_cent` und den Schalter entfernen; Rechnungsnummer Storno-Gegenbeleg.
- **B7 (Profile):** Stripe-Rolle `steuer_einbehalt`; Positivliste als Daten (4.2) mit `nur_variante`; Zusammenführen mehrteiliger Dateien (2b); `saldo_vor_cent` aus der Vorzeile der Datei (Sortierrichtung der echten Datei klären); `datei_sha256` bei ZIP; `profil_version` bleibt bei Zusatzänderungen; Spaltennamen, Typen, Formate und deutsche Köpfe mit echter Datei prüfen (O19, O20).
- **B9 (Endpunkt):** neue Felder `zusatz_version`, `spalten`, `saldo_vor_cent`; Positivlistenprüfung (`SCHLUESSEL_UNBEKANNT`, `FORM`), `extra` entfällt, Wertfilter auf `text`, `artikel`, `rechnung_nr` (`werte_nachgefiltert`); alle Pflicht-Kontexte lesen, Index über Fortsetzungsdokumente zusammenführen; `kern.netto_cent`/`brutto_cent` ohne Umbenennung übernehmen; `rechnungsnr` übernehmen; `hinweise` in `vorschau` und `buchen`; Protokollfelder (`spalten`, `zusatz_version`, `werte_nachgefiltert`, `vertrag_version` 4); 40 Korrekturzeilen nach Regeln; `plattformberichte` in `PRUEFER_DATEI_ORDNER`; **Aktion `einstellungen`:** Kontodokument `_konto` ohne `plattform` für Kontofelder, Server-Zeit, feste Fassungsliste, Widerruf löscht, nur mit bestätigter Adresse (`EMAIL_NICHT_BESTAETIGT`), keine Vorbelegung, Audit mit Weg, danach **Opus-Gegenlesung** (B9 und B12) vor dem Einschalten; vor dem ersten Pilot prüfen, dass keine `plattformpakete` mit `extra` existieren.
- **B10 (Regeln, Indizes):** keine Regeländerung (`_konto` fällt unter `plattformbericht_status/{document}`); Regeltest für `_konto` ergänzen; Feld-Override `erinnerung_mail` bleibt gültig.
- **B11 (DATEV):** Belegfeld 1 ist die eindeutige `rechnungsnr` (`…-<beleg_id[9:21]>`, Storno `PBS-…`); `DE_UST_AUSGEWIESEN` brutto mit BU 9; kein Zugriff auf `extra`/`zusatz`.
- **B12 (App-Einbindung):** Positivlisten- und Negativlisten-Daten sowie neue Module in `sw.js` und Cache aufnehmen; `kontoauszug.js` umleiten wie bisher; Einstellungen: Schalter ruft `einstellungen` ohne `plattform` (kontoweit).
- **B13 (Erinnerungslauf):** liest das Kontodokument `_konto` statt je Plattform (Sammlungsgruppen-Abfrage findet nur noch `_konto`; Plattformdokumente ausnehmen); `einwilligungVollstaendig` kontoweit mit der festen Fassungsliste; Merker `erinnerung_<JJJJ-MM>_am` im Kontodokument; Abmeldelink schreibt das Kontodokument; B-M3 und B-M4 (AY) wie dort beschrieben.
- **B14/B15/B18 (Oberfläche, Hilfe, Texte):** Anzeige "N Spalten übernimmt Kontolux nicht"; Hilfe-Tabelle der übernommenen Spalten aus den Profildaten; Hinweis `GEBUEHR_BEI_PRUEFEN`; Hinweistext zu `selbst`; AVV-, Datenschutz- und Hilfetexte nach 4.7; Prüferzugriff als Abnahmetest.

---

## 18. Änderungen Version 4 → Version 5 (Quelle → Änderung / bewusst nicht)

Quellen: **BE** = `D:BE-gegenlesung-app-b5v4-ba.md` (Opus, 28.11.2026); **B5** = `A:docs/stufe3-b5-bericht.md` (Abschnitt "Korrektur nach Gegenlesung BE und Vertrag v5"); **B6** = `W:docs/stufe3-b6-bericht.md` (Abschnitt "Nachzug auf Vertrag v4", Fragen 1 bis 8). Entscheidungen des Koordinators (Datenschutz-Linie des Gutachtens AX): a) bis e) in den Zeilen unten.

| Quelle | Änderung bzw. bewusst nicht (mit Grund) | Stelle |
|---|---|---|
| BE-M1 (doppelter Rollenkopf, Entscheidung b) | **umgesetzt:** Der normierte Kopf jeder genutzten Profilrolle darf nur einmal vorkommen, sonst wird die ganze Datei abgelehnt (`KOPF_DOPPELT`, Hinweis "Pflicht-, Gebühren- oder Steuerspalte"). Grund: Ein zweites `fee` oder `withheld_tax` fiel still weg. Gilt auch für Rollen, die die Zeile nicht nutzt, wenn das Profil sie erkannt hat | 2a, 4.1, 12 Nr. 44 |
| BE-M2 (IBAN-Filter im Typ `id`, Entscheidung c) | **umgesetzt:** `regex_iban_ganz` (ganzer Wert) und `iban_pruefziffer` (mod 97); der Typ `id` filtert E-Mail und diese IBAN. **Bewusst nicht übernommen:** Prüfziffer auch für `text`, `wert`, `artikel` (BE Vorschlag 2): Dort bleibt der Teilfolgen-Filter ohne Prüfziffer (ein falsch getippte IBAN oder eine Test-IBAN im Freitext würde sonst durchrutschen; Fehltreffer in Freitext sind harmlos; Datenschutz-Linie AX) | 4.1, 4.3, 4.4, 12 Nr. 45 |
| BE-M3 (Kennungen, die der Händler belegt, Entscheidung a) | **umgesetzt:** Stripe `order_id` und PayPal `Item ID`, `Payment Tracking ID`, `Original Invoice ID` aus der Positivliste genommen (Stripe 29, PayPal 32 Spalten), Zusage 4.7 präzisiert; Wiederaufnahme nur mit echter Datei und AVV-Text (4.8, O26). `SellerID` bleibt (Kennung des Händlers selbst, von PayPal vergeben) | 4.1, 4.2, 4.7, 4.8, 12 Nr. 46 |
| BE-M4 (deutsche Variante ohne `ZUSATZBETRAG`, Entscheidung d) | **umgesetzt, vorsichtige Variante:** `pruefspalten_andere_varianten.de` (Prüfspalten, nie übertragen); Wert ungleich 0 oder unlesbar: Zeile `lokal_pruefen` (`ZUSATZBETRAG_UNGEPRUEFT`, `BETRAG_UNLESBAR`), Tag blockiert. Begründung der Wahl (statt die Datei der Variante ganz abzulehnen): Die Variante bleibt für die Vorschau lesbar, alle ihre Zeilen stehen ohnehin unter "Prüfen" (`arten` leer); abgelehnt würde nur, was nachweislich eine Steuer, ein Trinkgeld oder eine Gebühr trägt, und auch dann nur die betroffene Zeile. Die Kopfliste ist vorläufig und weit (4.2), die Variante bleibt bis zu den Bedingungen in 4.8 Nr. 1 gesperrt (B7 darf `arten` für `de` nicht füllen) | 2a, 4.2, 4.8, 12 Nr. 47 |
| BE-N1 (Testlücke Dublettenvergleich ohne Saldo-Felder) | **umgesetzt im Test:** zwei Zeilen mit gleichem `z` und verschiedenem Saldo oder verschiedener Saldowirkung bleiben zwei (`ZEILE_MEHRDEUTIG`); Mutante rot (B5-Bericht) | 4.6 Nr. 8 |
| BE-N2 (Lücken-Kennung beim Entdoppeln) | **umgesetzt:** Die überlebende Zeile erbt die Kennung der entfernten Dublette; vorsichtig (nie ein falsches `SALDO_ABWEICHUNG` über eine Lücke) | 2a |
| BE-N3 (`exchange_rate` mit mehr als 6 Nachkommastellen) | **umgesetzt:** Typ `betrag` erlaubt bis zu 10 Nachkommastellen (nie gerundet); längere Werte werden weiter verworfen und gezählt. Mit echter Datei prüfen (4.8 Nr. 3) | 4.1, 4.2 |
| BE-N4 (Kopf mit Klammerzusatz), BE-N5 (`Beschreibung` als `art_roh`) | **dokumentiert als Bedingung** für B7 mit echter Datei (4.8 Nr. 3); N5 zusätzlich durch `rollen_ausnahmen` je Profil statt fester Liste im Test | 4.3, 4.8 |
| BE-N6 (Mutante `altfaelleAn` mit beliebigem wahrem Wert) | **umgesetzt im Test** der App-Korrektur BA (kein Vertragsinhalt) | – |
| BE-N7 (`ALTFALL_NOCH_NICHT` für Quellen außerhalb der Worker-Liste) | **bewusst nicht geändert:** Es änderte Kundentexte und den Rückfalltest (Verhalten bei Schalter aus gleich Stand `da5c6bd`), das ist die Schutzlinie der Freigabe; beim Umschalten gilt ohnehin `ALTFALL_NICHT_ZUORDENBAR` (kein Versprechen). Kein Vertragsinhalt | – |
| BE Antwort 1 (Verbotsmuster bei Rollen) | **umgesetzt:** `country code$` in `ausser_immer`; `beschreibung` nicht global ausgenommen, sondern über `rollen_ausnahmen` je Profil mit Begründung; `negativliste_version` 5 | 4.3 |
| BE Antwort 2 (letzte `telefon_ausnahme`-Zeile) | **vermerkt:** bleibt als bekannte Redundanz | 4.3 |
| BE Antwort 4 (`profil_version`) | **entschieden:** bleibt 1 bis zum ersten Deploy, dann eingefroren; gleiches für `zusatz_version` | 4.8 Nr. 4 |
| BE Antworten 6 und 7 (`rollen` erkannte Spalten, `zusatz_verworfen` nur gesendete Zeilen) | **umgesetzt im Wortlaut** | 4.5 |
| B6 Frage 2 (`hinweise[]` gemeinsam) | **entschieden nach dem Plan-Modul:** gemeinsames Array mit allen fünf Codes und fester Reihenfolge; Clients ignorieren unbekannte Codes | 7.2 |
| B6 Frage 3 (festgeschriebener Tag) | **entschieden nach dem Plan-Modul:** kein `GEBUEHR_BEI_PRUEFEN` für Zeilen mit `ZEITRAUM_FESTGESCHRIEBEN` (`FESTGESCHRIEBEN` und `belege_geplant` melden es schon) | 3 |
| B6 Frage 4 (unlesbarer Wert in einer der fünf Spalten) | **bestätigt:** im Plan gilt ein unlesbarer Wert als ungleich 0 (`ZUSATZBETRAG`, zweite Verteidigung); ein Wert mit Komma ist unlesbar (die App schreibt Punkt) | 3 |
| B6 Frage 5 (Reihenfolge der Gründe für `RC_13B_EU`) | **entschieden nach dem Plan-Modul:** `GEBUEHR_STEUERART_ABWEICHT`, dann `RC_EINGANG_AUS`, dann die KU-Sperren (Hinweis vor Goldentest) | 7.3 |
| B6 Frage 7 (Datum der PBS-Nummer) | **entschieden:** Tag des Originalbelegs (`tag` der Aktion `zurueckziehen`), nicht der Tag des Stornos: Der Gegenbeleg gehört in denselben Zeitraum; das Zurückziehen ist bei festgeschriebenem Zeitraum gesperrt. Der Plan-Helfer nimmt das Datum als Parameter, B9 übergibt `tag` | 7.7, 8 |
| B6 Frage 8 (Tabelle `WAEHRUNG_STELLEN`) | **entschieden nach dem Plan-Modul:** gehört in die Formprüfung des Endpunkts (B9), vor dem Plan | 2a, 7.1 |
| Form | `vertrag_version: 5`, `negativliste_version: 5`, `zusatz_version: 1` (Inhalt geändert, aber noch nie ausgeliefert: eingefroren erst mit dem ersten Deploy, 4.8 Nr. 4), Abschnitt 4.8 und 18 neu, Abschnitt 12 Nr. 44 bis 48, Fragen O26 und O27, Notiz BE in Abschnitt 14 | – |

### Folgen für die Bausteine (Code-Nachzug nach Version 5)

- **B5 (App-Parser):** umgesetzt in diesem Stand (`KOPF_DOPPELT` für Rollen, `regex_iban_ganz` mit Prüfziffer, Positivliste 29/32, `pruefspalten_andere_varianten`, `ZUSATZBETRAG_UNGEPRUEFT`, `betrag` bis 10 Nachkommastellen, Lücken-Kennung, `rollen_ausnahmen`).
- **B6 (Worker-Plan):** `PLAN_VERTRAG_VERSION` 5 (Test gegen `vertrag_version`); `hinweise[]` bleibt wie gebaut (Frage 2 bestätigt); kein `GEBUEHR_BEI_PRUEFEN` bei festgeschriebenem Tag (Frage 3, schon so); Reihenfolge der Gründe (Frage 5, schon so); `stornoRechnungsnr` bekommt von B9 den `tag` der Aktion; sonst keine Planänderung. Der Plan kennt `ZUSATZBETRAG_UNGEPRUEFT` nicht (App-Code).
- **B9 (Endpunkt):** Positivliste und Negativliste aus den JSON-Blöcken dieser Version (29/32 Spalten, `betrag` bis 10 Nachkommastellen, `id` mit `regex_iban_ganz` und Prüfziffer `mod97`, Wertfilter für `text`, `artikel`, `rechnung_nr` unverändert); Prüfziffer als reine Funktion, mit denselben Vektoren wie die App testen (gültig: `DE89370400440532013000`, `GB82WEST12345698765432`; ungültig: `DE00370400440532013000`); `WAEHRUNG_STELLEN`-Tabelle in der Formprüfung (7.1 Schritt 5); `hinweise[]` unverändert durchreichen; `rollen_ausnahmen` ist reine Testprüfung, kein Laufzeitfilter; `spalten.rollen` zählt erkannte Rollenspalten.
- **B7 (Profile):** Bedingungen in 4.8 (deutsche Variante nicht freischalten, `profil_version` einfrieren, Prüfungen mit echten Dateien); Kopf-Doppelungen von Rollen schon im Parser abgelehnt.
- **B12 (App-Einbindung):** keine Dateiänderung durch Version 5; die Dateien des Parsers bleiben in der Cache-Liste von `sw.js` und im Lader.
- **B14/B18 (Oberfläche, Texte):** Anzeige für `ZUSATZBETRAG_UNGEPRUEFT` (Tag blockiert: "Eine Zeile enthält einen Steuer-, Trinkgeld- oder Gebührenbetrag, den Kontolux in dieser Berichtsvariante noch nicht buchen kann"); Hilfe-Tabelle und Zusage 4.7 ohne die vom Verkäufer belegbaren Kennungen; Wortlaut für `KOPF_DOPPELT` im Hinweis der App.


## 19. Änderungen Version 5 → Version 6 (Quelle → Änderung / bewusst nicht)

Quellen: **P5** = `W:docs/stufe3-profile-5-bericht.md` (Paket 5, Abschnitte 4, 5, 9 Nr. 6); **AX** und **BI** wie oben; Auftrag Paket 5b (30.11.2026). Rückwärtskompatibel: Jede gültige Anfrage von Version 5 für Stripe und PayPal ist unverändert gültig und liefert dieselbe Antwort; Zeilen, Pakete, Belege und Protokolle dieser beiden Plattformen bleiben byte-gleich (Ausnahme: `PLAN_VERTRAG_VERSION` im Plan-Modul steht auf 6, schreibt aber nichts).

| Quelle | Änderung bzw. bewusst nicht (mit Grund) | Stelle |
|---|---|---|
| P5 Abschnitt 5 (Plattformen und Profil-IDs der fünf) | **umgesetzt:** `plattform` und `profil_id` der fünf Profile; Muster der Plattformkennung `^[a-z][a-z0-9]{2,19}$` (wegen `digistore24`); nur mit der Freigabe | 1, 4.9 |
| P5 Abschnitt 4 Nr. 2 (Worker kennt die Prüfstufe nicht) | **umgesetzt:** `pruefstufe` und `kopf_quelle` in der Anfrage, Tabelle im Worker, Abweichung ist `FORM`; Stripe und PayPal ohne Pflicht | 1, 4.9, 7.2 |
| P5 Abschnitt 5 (Positivlisten der fünf als Vorschlag) | **umgesetzt:** Datenblock 4.9 als Vertragsbestandteil; die Positivliste 4.2 (`zusatz_version: 1`) bleibt unverändert, `zusatz_version` bleibt 1 | 4.9 |
| P5 Abschnitt 4 Nr. 4 (Entscheidung zur Stufe: nur Vorschau oder Buchen mit Warnung) | **entschieden im Rahmen des Auftrags Paket 5b:** Buchen ist mit ausdrücklichem Opt-in erlaubt; jede Buchung ist als zu prüfen gekennzeichnet; ohne Opt-in `UNGEPRUEFT_NICHT_BESTAETIGT`. **Fixrunde (O29 entschieden):** Für `kopf_quelle` `dritt` oder `vermutet` und für Wiederverkäufer erzwingt der Worker nur Vorschau (`NUR_VORSCHAU`) | 4.9, 7.1 |
| Auftrag 5b (eigener Schalter, Standard aus) | **umgesetzt:** `bericht_import_ungeprueft`; fehlt er, bleiben die fünf bei `FORM`/`plattform` (Sperrverhalten von Paket 5 unverändert) | 4.9, 7.1 |
| P5 Abschnitt 9 Nr. 6 (Steuerspalten ohne Eintrag im Plan) | **umgesetzt:** `ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL` für alle fünf aus den Daten; Gleichheitstest | 4.9, 3 |
| P5 Abschnitt 5 (Sitzländer nicht recherchiert) | **bewusst nicht erfunden:** kein Eintrag in `ANBIETER_LAND`; `RC_13B_EU` ergibt `ANBIETER_LAND_FEHLT` (keine Buchung). Sitzländer erst mit Beleg | 4.9, 7.1, 8 |
| Neu | `einstellungen`: `ungeprueft_hinweis_bestaetigt`, `ungeprueft_hinweis_version`; Status: `ungeprueft_hinweis_bestaetigt_am`, `ungeprueft_hinweis_version` | 6.1, 6.3 |
| Neu | Fehlercode `UNGEPRUEFT_NICHT_BESTAETIGT` (403), Gebührengrund `ANBIETER_LAND_FEHLT`, Hinweis `PROFIL_UNGEPRUEFT`; `bericht.pruefstufe`, `bericht.zu_pruefen`; Protokoll `pruefstufe`, `kopf_quelle`, `ungeprueft_hinweis_version`, `vertrag_version` 6 (nur bei den fünf) | 7.1, 8, 10.1 |
| Fixrunde (O28 entschieden) | Stripe und PayPal: **kein Opt-in**. Bedingung: Das Browser-Gate B20 mit echter Datei ist feste Voraussetzung für `bericht_import` und `bericht_import_paypal`; danach wird die App-Marke `ungeprueft` für beide entfernt (nicht in Version 6 geändert) | 4.9 |
| Fixrunde M1 | Doppelerfassung: Mollie `bezug_ref` = `tr_…`; Rückfall `moeglicherweise_gedeckt` bei Webhook-Beleg am Tag oder verbundenem Webhook für alle fünf | 4.9, 9.1 |
| Fixrunde M2, O29 | Wiederverkäufer: keine Regeln verkauf/erstattung; `nur_vorschau`: `NUR_VORSCHAU` für SumUp, Digistore24, CopeCart | 4.9, 7.1 |
| Fixrunde M3, S1, S2 | App: Ausschlussspalten für Digistore24; identische Zeilen mit selbst gebildeter ref sind `ZEILE_MEHRDEUTIG`; Mollie nach der Doku (Gebührenzeile mit ID `re_…`, Summenprobe; Zeile ohne ID nicht als Gebühr; `teils_offiziell`) | 4.9 |
| Fixrunde S3 | `nachtrag`/`zurueckziehen` mit vorhandenem Protokoll ohne Schalter und Opt-in; Storno erbt die Kennzeichnung | 4.9 |
| Nicht geändert | `negativliste_version: 5`, `zusatz_version: 1`, Abschnitte 2 (Felder der Zeile), 2a, 5, 9, 10.2 bis 10.4, 11; keine Kernänderung | – |
| Form | `vertrag_version: 6`; Prüfsumme neu; beide Repos tragen dieselbe Datei | 0 |

### Folgen für die Bausteine (Nachzug nach Version 6)

- **Worker:** `regel/plattformbericht-profile-v6-daten.js` (Daten 4.9), Formprüfung mit Freigabe (`anfrageFormPruefen(body, { ungeprueft })`), Prüfung der Bestätigung im Endpunkt, Kennzeichnung in `belegFertig`, Protokoll, Plan (Namen, Profil-Tabelle, Prüfspalten, `ANBIETER_LAND_FEHLT`, Hinweis), Schalter `bericht_import_ungeprueft` in `FEATURES_BERICHT`.
- **App:** `plattformbericht-v6.js` (Tabelle, `anfrageKopf`, `kennzeichnung`); der Parser trägt Prüfstufe und Kopfherkunft auch in abgelehnten Ergebnissen eines neuen Profils; Oberfläche und Texte: Paket 4 (`A:docs/stufe3-profil-v6-ui-anforderungen.md`). `sw.js` und Lader: die neue Datei `plattformbericht-v6.js` gehört bei der Einbindung (B12) in die Cache-Liste.
- **Vor dem Einschalten (Bedingungen, kein Deploy in diesem Paket):** echte Dateien je Plattform (Bericht Paket 5, Abschnitt 3), Sitzland der Anbieter mit Beleg, Entscheidung O28 und O29, AVV-Anhang und Datenschutzerklärung nennen die fünf Anbieter (Texte gehören zu B18).
