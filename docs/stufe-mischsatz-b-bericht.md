# Stufe Mischsatz B: Bericht (Phase 1, Pakete 2 und 3)

Stand 30.11.2026. Zweig `mischsatz-b` in Worker (`/Users/jona/Desktop/integr-wt6/KontoluxWorker`) und App (`/Users/jona/Desktop/integr-wt6/Kontolux`), abgezweigt von `mischsatz-a`. Nichts deployt, nichts gepusht, keine Produktionsaufrufe, kein Netz. Konzept: `docs/stufe-mischsatz-b-konzept.md`. Entscheidungen: BN3.

## Kurzfassung

- **P2 (Shopify, aufgeteilt buchen) ist gebaut und getestet**, hinter dem eigenen Schalter `mischsatz_b` (Standard aus), einer einmaligen Freigabe je Integration, dem Feature `plattform` und dem Kern-Modus `an`. Ohne eine dieser Voraussetzungen ist das Ergebnis dasselbe wie im Stand `mischsatz-a` (Variante A), gegengeprüft: die Rückfalltests laufen auch gegen den A-Code grün.
- **Der Steuerkern wurde nicht geändert** (Version bleibt `2026.11.28-28`, Manifest geprüft). Der Kern nimmt Positionen je Satz schon heute an. Es gibt keinen Kern-Sprung auf -29 und keinen Sync.
- **P3 (Erstattungen aufgeteilt) und die Begrenzung der S2-Regel sind NICHT gebaut.** Grund: Kern-Eingriff (Kern -29) und Verknüpfung, größer als die sichere Stufe; Begründung unten. Der sichere Zustand bleibt und ist getestet (Erstattung zu einem B-Original: `original_satz_unklar`, kein geratener Satz).
- **Mollie bleibt Variante A** (die Positionsdaten sind nicht ebenso verlässlich, siehe unten).
- Ergebnis der Prüfung vor dem Einschalten: **die B-Bedingungen sind eng.** Bezahlter Versand mit nur 19 % bei 7-%-Ware (laut BN der häufigste Fall bei deutschen Shops mit Steuer-Überschreibung) bleibt A, ebenso Versand mit zwei Steuerzeilen. B greift daher vor allem bei kostenlosem Versand oder digitalen Waren. Wie oft B in der Praxis greift, zeigt erst eine echte Testbestellung.

## Geändert (Worker)

1. **Neu `regel/mischsatz-b.js`** (reine Funktionen plus zwei fail-closed Leser):
   - `mischsatzBEntscheiden({ payload, daten, bezahltAm })`: alle Bedingungen aus dem Konzept (Abschnitt 3), Ergebnis `{ b: true, positionen, tag, ... }` oder `{ b: false, grund }`. Gründe: `keine_daten`, `nicht_inland`, `fremdwaehrung`, `channel_liable`, `inklusive_unklar`, `zahlart`, `abo`, `befreit`, `paket`, `sku`, `tag`, `satzliste_datum`, `summe`, `negativ`, `null_prozent`, `saetze`, `keine_mischung`, `versand_satz`, `rundung`, `fehler`.
   - `saetzeAm(tag)` (datumsabhängige Satzliste), `freigabeGueltig`, `mischsatzBEingabe` (Kern-Eingabe mit Positionen, `steuerwahl inland_19`, Rechnungs- und Leistungsdatum = Bestelltag), `mischsatzBAnwenden` (Altfelder), E7: `kuSteuerAusgewiesen`, `kuFirmenkunde`, `mischsatzBKuAnwenden`.
   - Leser `mischsatzBSchalterAn` und `mischsatzBBereit` (Schalter UND Kern-Modus env und config UND bestätigtes Profil; eine Unteranfrage, nur wenn Variante A die Mischung erkannt hat und alle reinen Prüfungen bestanden sind).
2. **`worker.js`**: Import; `handleShopifyWebhook` (B-Block und E7-Block vor der Sachkonto-Auflösung); `schreibwegV2` hängt `mischsatzBEingabe` an die Eingabe (ohne `belegRoh.mischsatzB` dasselbe Objekt wie vorher); `writeBelegAsAdmin` schreibt das Altfeld `datum` (Rechnungsdatum = Bestelltag) NUR bei einem B-Beleg. Grund: Der Drift-Wächter des Kerns verlangt ohne `datum`, dass das Rechnungsdatum dem Tag von `createdAt` entspricht; bei verspäteter Zustellung wäre `steuer` sonst ungültig (im Test mit Mutation belegt).
3. `package.json`: `test/mischsatz-b-datev.test.mjs` im Zeitraum-Lauf.
4. Tests: `test/mischsatz-b.test.mjs` (59), `test/mischsatz-b-rueckfall.test.mjs` (12), `test/mischsatz-b-datev.test.mjs` (3), Helfer `test/mischsatz-b-helfer.mjs`. App: `scripts/test-mischsatz-b-app.mjs` (4), keine App-Änderung.

## Was der Beleg bei B enthält (Beispiel Buch 10,70 mit 7 %, T-Shirt 23,80 mit 19 %, Shopify-Steuer 0,70 und 3,80)

Altfelder: `betrag 34,50`, `mwst_satz 'gemischt'`, `betrag_netto 30,00`, `datum` und `bezahlt_am` 26.10.2026, keine Kategorie, kein Sachkonto. Steuerteil: `A_INLAND_19` mit zwei Positionen (19 %: netto 20,00 / Steuer 3,80; 7 %: netto 10,00 / Steuer 0,70), Summe 30,00 / 4,50 / 34,50, Rechnungs- und Leistungsdatum 26.10.2026. Wirkung (mit dem echten Kern geprüft): Voranmeldung Kz 81 = 2000 netto / 380 Steuer, Kz 86 = 1000 / 70, Zeitraum 2026-Q4; EÜR Kz 112 = 3000 und Kz 140 = 450; DATEV zwei Zeilen mit gleicher Belegnummer (SKR03 8400 und 8300, SKR04 4400 und 4300). Der Steuerteil ist gültig im Sinn des Drift-Wächters (`steuerGueltig`), `legacy_hash` passt.

## Kundenwirkung (Texte)

- Hinweis im Buchungstext bei B (Stand nach der Fixrunde, siehe unten): "Sätze laut Shopify übernommen: 7 % und 19 % (Stand 30.11.2026). Stimmt ein Satz nicht, ändere ihn in Shopify für künftige Bestellungen; für diese Bestellung gilt die von Shopify ausgewiesene Steuer. Bei Erstattungen zu dieser Bestellung bleibt die Umsatzsteuer vorerst voll stehen, bis die anteilige Erstattung möglich ist."
- E7 (Kleinunternehmer, Shopify weist Steuer aus, Schalter an): "Shopify hat deinem Kunden Umsatzsteuer berechnet, obwohl du Kleinunternehmer bist. Bitte die Steuer in Shopify ausschalten (Stand 30.11.2026)." Bei erkennbarem Firmenkunden (Firmenname, USt-IdNr., Steuerbefreiung am Kunden) zusätzlich "Der Kunde ist ein Unternehmen: der Beleg bleibt offen, bis du ihn geklärt hast (Stand 30.11.2026)." und der Beleg ist offen (`ust_unklar`, keine Kategorie, Kern UNBEKANNT).
- Wortregeln (keine verbotenen Wörter, mit Datum) sind getestet. Texte nicht von Jona oder einem Anwalt gelesen: Opus-Gegenlesung nötig (Arbeitsregel Kundenwirkung).
- Händler sehen: bei B einen Beleg statt eines offenen Belegs; bei den vielen Fällen, die A bleiben (Versand, Rechnung, 0 %), weiter den offenen Beleg mit dem A-Text.

## Tests und Zahlen

- **Vorher** (Basis `mischsatz-a`, dieser Worktree): `npm test` Hauptlauf 1991 Tests, 1991 pass, 0 fail; Zeitraumlauf 150/150; Testskripte 18 ok. Rot vorher: keine.
- **Rot-Commit zuerst** (`6aec126`): die beiden B-Testdateien (Entscheidung/Ende zu Ende und DATEV) scheiterten ganz, weil `regel/mischsatz-b.js` fehlte (Import-Fehler); die 12 Rückfalltests waren schon grün (sie benutzen nichts Neues).
- **Nach dem Bau** (`4cc7a02`): erster Lauf: `deploy-check` OK (enthält einen vollen `npm test` samt Paritätswächter). Zweiter, getrennter Lauf `npm test`: Hauptlauf **2065 Tests, 2065 pass, 0 fail, 0 skipped** (vorher 1991, neu 74); Zeitraumlauf **153/153** (vorher 150, neu 3); `scripts/test-skripte.mjs` 18 ok, 0 fehlgeschlagen, 0 übersprungen. Rot neu: keine. Zwischenzeitlich rot (Testfehler und Reihenfolge-Fehler, behoben): 2 Entscheidungstests (fehlende Positionen bei nicht passender Summe, Reihenfolge der Prüfungen), 3 DATEV-Tests (Belegnummer `#4001` wird von DATEV zu `4001` bereinigt; zweiter Beleg im Stapel nötig).
- **Rückfall:** `test/mischsatz-b-rueckfall.test.mjs` läuft gegen den Stand `mischsatz-a` (in dessen Worktree kopiert, nicht committet) 12/12 grün: die wörtlichen A-Erwartungen (Buchungstext, Netto 34,50, Kern UNBEKANNT mit einer Position ohne Satz) gelten im A-Code und im B-Code. In B-Code zusätzlich: Schalter fehlt, Freigabe fehlt, falsche Fassung, Feature plattform aus, Kern env aus, Kern config aus, Profil unbestätigt: Dokument bis auf die Zeit gleich dem Dokument ohne jede B-Einstellung. Kern: Version und SHA-256 aller Kern-Dateien gleich dem Manifest. Kern-Eingabe für Webhook-Belege unverändert (wörtlich). Einheitlicher Satz unverändert. Die bestehenden Goldens (`datev-mischsatz-golden.json`, Kern-Vektoren) sind unverändert und grün.
- **App:** `test-mischsatz-b-app` 4/4 (neu), `test-mischsatz-a-app` 9/9, `test-2b2-app-rueckfall` 8/8, `test-regel-sammelklaerung` 12/12, `test-kasse-sperren` 40/40, `test-kasse-dashboard-kern` 19/19, `test-2b2-app-a1-loader` 5/5, `test-2b2-app-aq-korrektur` 25/25, `test-2b2-app-a5-zuordnen` 25/25, Kern-Paritätswächter OK. Nicht alle App-Skripte gelaufen. Der App-Worktree brauchte einen Symlink auf `node_modules` (nicht committet).
- **Mutationen** (20, alle vom Testsatz erkannt, je mit der Anzahl roter Tests): Satzliste (2), Rundungstoleranz unbegrenzt (1), Versandregel (2), `datum` nicht geschrieben (2), Leistungsdatum in der Eingabe fehlt (11), Freigabe nicht geprüft (2), Kern/Schalter-Bereitschaft nicht geprüft (4), Summe mit Toleranz (1), Nullzeilen nicht ignoriert (1), E7 ohne Schalter (1), E7 Firmenkunde nicht offen (1), Eingabe nicht eingehängt (7), 0-%-Position erlaubt (1), Zahlart nicht geprüft (5), SKU-Regel (1), Abo-Regel (2), Befreiung (2), Plattform-Netto nicht gesetzt (2), Steuerwahl weiss_nicht (10), channel_liable (1).

## P3 und S2: warum nicht gebaut

- Ein Korrekturbeleg für eine Teilerstattung eines gemischten Originals muss die Rückzahlung auf die Sätze verteilen. Dazu müsste `korrekturBauen` (heute `Steuerkern.migrationsPlan`, ein Satz je Original) gegen ein Original mit mehreren Positionen laufen und Shopify-`refund_line_items` (Netto und Steuer je Satz) in Positionen des Korrekturbelegs übersetzen, mit Rundungs-Restbetragsregel (K9) und Prüfung gegen die Geldsumme der Transaktionen. Das ist ein Kern-Eingriff (Kern -29, App-Sync, Kern-Goldtests) und braucht eigene Opus-Gegenlesung. Das habe ich nach Konzept und erstem sicheren Teil nicht angefangen.
- Zustand jetzt, getestet: Erstattung zu einem B-Original wird kein Korrekturbeleg (`original_satz_unklar`), die Erstattung bleibt ohne Bezug und ohne Steuerteil; die Umsatzsteuer der Originalbestellung bleibt voll stehen (zu hoch, nie zu niedrig), bis der Nutzer die Erstattung zuordnet. Das ist derselbe Zustand wie in A.
- S2 ("pauschale Regel nur für Erstattungen zu gemischten Originalen") braucht die Verknüpfung Erstattung zu Original im DATEV-Lauf und in der App-Schätzung; sie liegt nur mit `ursprung_id` oder `plattform_daten.bezug` vor, und die App kennt den Worker-Schalter nicht. Unverändert pauschal: auch B-Belege sind `gemischt`, die Quelle verliert dadurch wie bisher den "zuletzt benutzten Satz" für Erstattungen (vorsichtige Richtung).
- Aufwand: P3 etwa 2 bis 3 PT mit Kern -29 und zwei Opus-Lesungen; S2-Begrenzung 0,5 bis 1 PT.

## NICHT geprüft

- **Keine echte Shopify-Nutzlast** (Testbestellung steht aus). Angenommene Felder: `payment_gateway_names`, `taxes_included`, `line_items[].tax_lines/discount_allocations/sku`, `shipping_lines[].tax_lines`, `selling_plan_allocation`, `components`/`group`, `customer.tax_exempt/tax_exemptions`, `source_name`. Insbesondere Versandsteuerzeilen: wie Shopify bei deutschen Shops mit Steuer-Überschreibung den Versand in einer Mischbestellung darstellt (eine Zeile 19 %, zwei Zeilen, anteilig), ist nur aus BN1/BN2 und Forenberichten bekannt, nicht gesehen. Versand mit zwei Steuerzeilen ist bewusst NICHT gebaut (A), weil die gespeicherte Position die Sätze einer Zeile addiert (26 %).
- Ob `payment_gateway_names` im `orders/paid`-Webhook immer gefüllt ist. Fehlt es, bleibt B aus (A).
- Rechnung/Klarna "später bezahlen" über Shopify Payments ist an der Nutzlast nicht erkennbar (Gateway `shopify_payments`). Solche Bestellungen würden als B gebucht (Bestelltag). Betrifft die Monatszuordnung, nicht die Sätze.
- Paketerkennung (`components`, `group`, `group_id`, `bundle`) und das Abo-Merkmal (`selling_plan_allocation`) sind aus Feldnamen abgeleitet, nicht an echten Daten bestätigt.
- Satz-Warnung "gleiche SKU, anderer Satz in ANDEREN Bestellungen" nicht gebaut (braucht Verlauf je Artikel); nur innerhalb einer Bestellung.
- **Freigabe der Integration hat noch keine Oberfläche** (Paket 4). Achtung für Paket 4: `handleWebhookSettings` ersetzt das ganze Dokument `webhook_secrets/shopify` (PATCH ohne Maske); die Felder `mischsatz_b_bestaetigt_am` und `mischsatz_b_hinweis_version` gehen bei jedem Speichern der Integration verloren, wenn sie dort nicht wie `sync_cursor` übernommen werden. Folge ohne Übernahme: Rückfall auf A (sicher, aber lästig). Die Fassung `MISCHSATZ_B_FREIGABE_VERSION` ist im Worker festgelegt, die Oberfläche muss sie mitschicken.
- Browser nicht geprüft (nichts an der App geändert; die Lesetests nutzen die Funktionen aus `index.html` per Ausschnitt). Ob die App den Kern-Hinweis `W_UST_ABWEICHUNG` (ab 2 Cent Rundungsunterschied, Beleg bleibt gültig) sichtbar macht oder stört: nicht angesehen.
- Das Diagnose-Log `steuerkern_warnung` (nur Zählung) zeigt für B-Belege weiter `PF_LEISTUNG`/`PF_RECHNUNGSDATUM`, weil `steuerkernWarnung` die Eingabe ohne Positionen baut. Keine Wirkung auf den Beleg, nur Diagnose; nicht angepasst.
- Der DATEV-Test baut den Beleg mit denselben Funktionen und dem Kern nach, nicht aus der Ausgabe des Handlers; die Ausgabe des Handlers prüft `datevMischsatzGruppen` im Ende-zu-Ende-Test (zwei Gruppen, Summe = Belegbrutto).
- Produktion: ob Feature `plattform` und Kern-Modus `an` an sind, nicht geprüft. `plattform_daten` ist in den Tests ohne HMAC-Schlüssel ungeprüft markiert; B stützt sich darauf nicht (die Entscheidung läuft im selben Aufruf auf den frisch berechneten Daten).
- Steuerrecht: alle Regeln stammen aus BN3 (keine Rechtsberatung); eigene rechtliche Prüfung nicht erfolgt.

## Offene Zweifel

- Rundungs-Toleranz `ceil(n/2)` Cent bei n Zeilen ist eine Annahme (jede Zeile höchstens 0,5 Cent); an echten Bestellungen ungeprüft. Zu eng: mehr A (sicher). Zu weit wäre schlimmer; die Mutation "unbegrenzt" wird erkannt.
- `steuerwahl inland_19` am Beleg mit 7-%-Positionen folgt dem Kassenbuch; die Kennzahl richtet sich nach dem Satz der Position (geprüft). Der Kern schreibt bei Mischsatz ins Altfeld '19', der Worker bleibt bei 'gemischt'; das zählt der Worker wie beim Kassenbuch nur als Diagnose-Code (`WK_LEGACY_SATZ_ABWEICHUNG`).
- Das Altfeld `datum` ist für Webhook-Belege neu (nur bei B). Es steht auf dem Bestelltag, gleich `bezahlt_am`; Auswirkungen auf Altansichten der App außer USt-Schätzung und Belegzeile nicht durchgesehen.
- Opus-Gegenlesung (Kundenwirkung und Kernnähe) steht aus und ist vor jedem Einschalten nötig.

## Nächste Schritte (Vorschlag)

1. Echte Shopify-Testbestellung (Buch, T-Shirt, Versand, Rabatt) ansehen, Nutzlast mit den angenommenen Feldern abgleichen; erst dann entscheiden, ob Versand mit zwei Steuerzeilen und die Paket-/Abo-Merkmale gebaut werden.
2. Paket 4: Freigabe-Oberfläche (inklusive Übernahme der Felder im Settings-Handler), Texte.
3. P3 mit Kern -29 als eigener Auftrag, danach S2 begrenzen.


---

# Fixrunde nach der Opus-Gegenlesung (30.11.2026)

Wo dieser Abschnitt dem Text oben widerspricht, gilt dieser Abschnitt. Tests zuerst (rot-Commit `8bca6b7` Worker, App-Gegenstück), dann Code. Nichts deployt oder gepusht.

## Behoben

- **M1 Versand:** In einer Mischbestellung bleibt JEDER bezahlte Versand, der nur einen einzigen Satz trägt, bei A (auch nur 7 %: sonst fehlte der 19-%-Anteil des Versands, zu wenig Umsatzsteuer). Kostenloser Versand (Betrag 0) und Bestellungen ohne Versand bleiben B. Eine echte Aufteilung auf mehrere Steuerzeilen ist weiter nicht gebaut (zwei Steuerzeilen fallen auf A, Grund `saetze`). Der alte Test (7-%-Versand wird B) ist umgedreht, dazu die Probe des Gegenlesers (Versand 15,00 netto / 1,05 Steuer).
- **M2 Hinweistext und Sperre in der App:** Neuer Text (siehe Kundenwirkung): Änderung in Shopify wirkt nur für künftige Bestellungen, für diese gilt die ausgewiesene Steuer, Erstattungen bleiben vorerst voll stehen. App (`index.html`): neue Funktion `kxMischsatzBSperre` (gemischt UND mindestens zwei Sätze in den Positionen); im Fenster "Beleg bearbeiten" sind Satzwahl und Nettobetrag dann gesperrt, mit Grund; `kxWebhookEditFelder` schreibt bei solchen Belegen nie Satz oder Netto (Buchungstext und Datei bleiben änderbar). Belege in Variante A bleiben wie in A bearbeitbar. Verhaltenstests im App-Skript, Mutation (Netto-Sperre entfernt) wird erkannt. Hinweis: `kxBelegSperre` (Erstattungs-/Fremdwährungssperre) habe ich nicht verändert, die B-Sperre steht daneben und hängt nur an den Daten, nicht an einem Schalter.
- **S1 Rückfall auf A-Felder:** `writeBelegAsAdmin` setzt die B-Altfelder (Hinweis "übernommen", Plattform-Netto, `datum`) auf die A-Felder zurück (A-Hinweis, Netto = Brutto, kein `datum`, kein Steuerteil), wenn der Kern nicht wirklich einen Steuerteil `A_INLAND_19` mit mindestens zwei Positionen geschrieben hat (Ausnahme, Lesefehler, kern_max, Blocker). Test mit eingespieltem Lesefehler bei den Festschreibungen. Log `mischsatz_b_zurueck` (nur Grund, keine Beträge).
- **S2 Abo:** zusätzlich `line_items[].selling_plan_id != null` (REST-Feld, laut Hinweis des Gegenlesers seit API 2026-10, von mir nicht selbst in der Shopify-Doku nachgelesen); `selling_plan_allocation` bleibt als zusätzliches Merkmal. Test.
- **S3 Rundung je Satzgruppe:** Toleranz `ceil(n/2)` mit n = Zeilen DIESES Satzes (nicht der Bestellung). Test: 7-%-Zeile 10,70 mit Shopify-Steuer 0,66 statt 0,70 plus sieben 19-%-Zeilen: A (`rundung`); mit 0,70: B.
- **S5:** Der Rückfalltest prüft nicht mehr die feste Version `2026.11.28-28`, sondern Manifest-Version gleich `KERN_VERSION` und alle Kern-Dateien gleich dem Manifest ("Kern durch B unverändert"). Bleibt nach dem Merge mit Kern -29 grün.
- **Nits:** Die Probe `bezahltAm !== tag` ist heute immer erfüllt (beide Werte stammen aus `processed_at`); ich habe sie bewusst behalten und im Code begründet (fängt eine spätere Änderung an einer der beiden Stellen ab), Test bleibt. Diagnose-Log `steuerkern_warnung` dokumentiert (unten).

## S6: Firmenkunde bei E7 ist eine Sackgasse (geprüft)

Der offene E7-Beleg (Kleinunternehmer, erkennbarer Firmenkunde, `ust_unklar`) ist im Worker mit der Sammelklärung NICHT auflösbar: Mit Kleinunternehmer-Profil liefert `klaerungEinheit` für `inland_19`, `inland_7` und `ohne_ust_ausgewiesen` jeweils `nicht_aufloesbar` (Ausgang kennt nur 19 und 7 %, außerdem fehlt dem Webhook-Beleg das Datum, Kern-Grund `datum_fehlt`/`leistung`). Das ist als Test festgehalten (`E7/S6 mit Kleinunternehmer-Profil`). Ob die App-Sammelklärung diesen Beleg anzeigt und anbietet, habe ich nicht im Browser gesehen. Der Hinweistext verspricht deshalb nichts mehr: "Der Kunde ist ein Unternehmen: der Beleg bleibt offen und zählt vorerst nicht in Gewinn und Umsatz. Eine Klärung in Kontolux ist noch nicht möglich (Stand 30.11.2026)." **Offene Sackgasse für die Entscheidung:** entweder einen Klärungsweg für Kleinunternehmer (Wahl "ohne Umsatzsteuer" plus Datum) bauen, oder E7-Firmenkunde nicht offen lassen, sondern als Kleinunternehmer-Einnahme buchen mit rotem Hinweis (§ 14c Abs. 2: Steuer schuldet er bis zur Berichtigung). Das ist eine Entscheidung gegen BN3 und liegt bei Jona. E7-Tests laufen jetzt auch mit Kleinunternehmer-Profil (Privatkunde: Kleinunternehmer-Einnahme mit Hinweis; Firma: offen).

## S4 Entscheidungspunkt für Paket 4 (kein Worker-Fix)

`handleWebhookSettings` ersetzt das ganze Dokument `webhook_secrets/<plattform>` (PATCH ohne Maske). Jedes volle Speichern der Integration verliert `mischsatz_b_bestaetigt_am` und `mischsatz_b_hinweis_version`. Entscheidung für Paket 4: (a) die beiden Felder beim Speichern übernehmen wie `sync_cursor`, oder (b) bewusst zurücksetzen und die Freigabe nach jeder Änderung der Integration neu abfragen, mit Hinweis im Dialog. Bis dahin Rückfall auf A (sicher). Variante (b) ist die vorsichtigere (nach einer Änderung der Steuereinstellung in Shopify ist die Freigabe ohnehin zu erneuern); (a) ist bequemer.

## Diagnose-Log `steuerkern_warnung`

Für B-Belege zeigt das Log `steuerkern_warnung` (nur Zählung) weiter `PF_LEISTUNG`, `PF_RECHNUNGSDATUM`, `W_LEISTUNGSDATUM_FEHLT`: `steuerkernWarnung` baut die Kern-Eingabe ohne die B-Positionen und ohne Datum. Das ist erwartet, ohne Wirkung auf den Beleg und kein Fehler; wer die Zähler liest, sollte B-Belege so deuten. Das Log `steuerkern_v2` des Schreibwegs zeigt dagegen nur `WK_LEGACY_SATZ_ABWEICHUNG` (Kern '19' gegen Altfeld 'gemischt', wie beim Kassenbuch).

## Browser-Gate vor dem Einschalten (Schritte des Opus-Berichts)

Voraussetzungen: Testkonto mit Schalter `mischsatz`, `mischsatz_b` an, Feature `plattform` an, Kern-Modus `an`, bestätigtes Steuerprofil (Regelbesteuerung), Freigabe der Integration gesetzt (bis Paket 4 von Hand im Dokument), Shop mit Steuer-Überschreibung für das Buch (7 %). Gateway: Bestellungen mit `shopify_payments` (im Testmodus mit `WEBHOOK_TESTMODUS=1` des Workers, sonst werden Shopify-Testbestellungen nie gebucht); das Gateway `bogus` führt immer zu A, weil es nicht in der Liste der Zahlarten steht.
1. **Testbestellung a:** Buch (7 %) plus T-Shirt (19 %) plus BEZAHLTER Versand. Erwartung: bleibt A (offen, A-Hinweis, kein Steuerteil mit Positionen, `datum` fehlt).
2. **Testbestellung b:** dieselbe Mischung mit KOSTENLOSEM Versand. Erwartung: wird B (Hinweis "Sätze laut Shopify", Altfeld gemischt, Netto aus Shopify, `datum` = Bestelltag, Steuerteil mit zwei Positionen, Voranmeldung Kz 81 und 86, DATEV zwei Zeilen).
3. Nutzlast jeder Bestellung ansehen und gegen die angenommenen Felder abgleichen: `payment_gateway_names` (gefüllt?), `taxes_included` (Boolean?), `line_items[].tax_lines` (`rate`, `price`), `line_items[].discount_allocations`, `line_items[].sku`, `shipping_lines[].price` und `shipping_lines[].tax_lines` (eine Zeile oder zwei, welcher Satz), `selling_plan_id` bei einem Abo-Artikel, `customer.tax_exempt/tax_exemptions`, `source_name`, `total_price`, `total_tax`, `currency`/`presentment_currency`, `processed_at`.
4. Danach im Browser: Belegzeile (Sätze mit Steuer je Satz), Fenster "Beleg bearbeiten" am B-Beleg (Satzwahl und Netto gesperrt, Grund sichtbar), am A-Beleg (bearbeitbar wie in A), Handy-Breite, USt-Schätzung, DATEV-Export.

## Zahlen der Fixrunde

- **Vorher** (Stand nach dem ersten Bericht): Hauptlauf 2065/2065, Zeitraumlauf 153/153, Testskripte 18 ok; App-Skripte grün. Rot vorher: keine.
- **Rot-Commit** der Fixrunde: 5 Worker-Tests rot (Hinweistext, M1, S1, S2, S3) und die neuen App-Tests (Marker fehlte), alle übrigen grün.
- **Nachher:** `deploy-check` OK (enthält einen vollen `npm test` samt Paritätswächter); zweiter, getrennter `npm test`: Hauptlauf **2069 Tests, 2069 pass, 0 fail, 0 skipped** (neu gegenüber vorher +4: S1, S2, S3, E7/S6; der M1-Test ist umgedreht), Zeitraumlauf **153/153**, Testskripte **18 ok, 0 fehlgeschlagen, 0 übersprungen**. Rot neu: keine. Zwischenzeitlich rot: das A-App-Skript `test-mischsatz-a-app` (es schneidet `kxWebhookEditFelder` aus und kannte `kxMischsatzBSperre` nicht), angepasst, jetzt 9/9.
- **App:** `test-mischsatz-b-app` 8/8 (neu +4), `test-mischsatz-a-app` 9/9, `test-2b2-app-rueckfall` 8/8, `test-regel-sammelklaerung` 12/12, `test-kasse-sperren` 40/40, `test-kasse-dashboard-kern` 19/19, `test-2b2-app-a1-loader` 5/5, `test-2b2-app-aq-korrektur` 25/25, `test-2b2-app-a5-zuordnen` 25/25, Kern-Paritätswächter OK. Nicht alle App-Skripte gelaufen.
- **Mutationen der Fixrunde** (alle erkannt): Versandregel nur für 19 % (1 rot), Rundung je Bestellung (1), S1 ohne Rückfall (1), S2 ohne `selling_plan_id` (1), alter Hinweistext (1), App ohne Netto-Sperre (2).

## Weiter NICHT geprüft

Alles aus dem Abschnitt "NICHT geprüft" oben gilt weiter (keine echte Nutzlast, kein Browser, Produktion). Zusätzlich: `selling_plan_id` und der Zeitpunkt "seit API 2026-10" stammen vom Gegenleser; die Anzeige des offenen E7-Firmenbelegs in der App-Sammelklärung ist nicht gesehen; der Hinweistext zu Erstattungen ("bleibt vorerst voll stehen") beschreibt den getesteten Worker-Zustand, nicht eine Anzeige in der App.
