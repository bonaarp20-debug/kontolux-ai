# Klärungsweg P1: Datum der Webhook-Einnahmen im Kern-Modus „an“

Stand 30.11.2026. Zweig `klaerung-p1-datum` (Worker, Basis `mischsatz-b`). Nichts deployt, nichts gepusht, keine Produktionsaufrufe. Der Steuerkern (`steuerkern/`) ist unverändert (Paritätswächter App gegen Worker: byte-gleich).

## Befund (vorher)

Im Kern-Modus „an“ schrieb jede Webhook-Einnahme ohne Altfeld `datum` und ohne Leistungsdatum: Kern `UNBEKANNT / datum_fehlt` (Blocker `PF_LEISTUNG`, `PF_RECHNUNGSDATUM`), in der Sammelklärung `nicht_aufloesbar`. Das trat für alle Handler auf (Test rot, siehe unten), auch für einen normalen 19-%-Verkauf. Nur Variante-B-Belege umgingen das über `datum` (Bestelltag).

## Änderung (worker.js)

1. Neue reine, exportierte Funktion `webhookDatumFuerKern(belegData, heute)`: Berliner Kalendertag nach K6.
   Reihenfolge: `belegData.bestelltag`, dann `plattform_daten.leistung.datum` mit `herkunft: 'bestelldatum'`, dann der Zahltag (`bezahlt_am`; bei bezahlt ohne Angabe der heutige Berliner Tag, wie `writeBelegAsAdmin` ihn schreibt). Ein Kandidat zählt nur als echter Kalendertag, nicht vor 2021-01-01, nicht nach heute; sonst der nächste. Kein brauchbares Datum: `null` (kein Altfeld `datum`, Beleg bleibt wie bisher offen).
   Nur `rechnung_ausgehend`. Ausgenommen (Ergebnis `null`, Verhalten wie vorher): `mwst_satz === 'gemischt'` (Variante A) und `ust_unklar === true` (Fremdwährungssperre, Kleinunternehmer mit Firmenkunde), Gründe unten.
2. `writeBelegAsAdmin`: Das Altfeld `datum` wird VOR dem Kern in die Felder gesetzt (damit `legacy_hash` es enthält, Drift-Wächter gültig bei verspäteter Zustellung) und die Kern-Eingabe bekommt `rechnungsdatum` und `leistungsdatum`. Ergibt der Schreibweg keinen Steuerteil (Kern aus, `kern_max` aus, Profil unbestätigt, Ausnahme), wird `datum` wieder entfernt: Dokument byte-gleich wie vorher. Variante B (`mischsatzB`) behält ihre eigene Logik (Bestelltag aus `mischsatzB.tag`).
3. `steuerkernEingabeAusBeleg`: optionales, nur im Speicher geführtes Feld `webhookTag` setzt `rechnungsdatum` und `leistungsdatum`. Alle anderen Wege (Chat, Formular, Upload) tragen es nie.

## Plattformen: woher kommt das Datum, wo gibt es keinen Bestelltag

Gelesen aus den Handlern, nicht gegen echte Plattformen geprüft:

| Plattform | Datumsquelle (heute) | Bestelltag verfügbar? | Verhalten |
|---|---|---|---|
| Shopify | `processed_at`, sonst `created_at` (Berliner Tag in `bezahlt_am`); mit Feature `plattform` zusätzlich `plattform_daten.leistung` mit `herkunft: bestelldatum` | ja (Bestellzeitpunkt) | Bestelltag = Zahltag im Altfeld, dasselbe Datum |
| Stripe | `event.created` (Zahlungszeitpunkt, bewusst nicht die Anlage des PaymentIntent, Stufe 2a (d)) | nein (kein Bestellbegriff) | Zahltag |
| PayPal | `event.create_time` | nein im Ereignis (die Bestellung läge nur über einen zusätzlichen API-Aufruf vor) | Zahltag |
| Mollie | `paidAt`, sonst jetzt | `createdAt` der Zahlung existiert, wird nicht gelesen | Zahltag |
| SumUp | `timestamp` der Transaktion | nein (Kartenzahlung vor Ort, Zahlung = Leistung) | Zahltag |
| Digistore24 | `transaction_date`, sonst `transaction_processed_at`, `order_date`, `payment_date` | `order_date` nur als Rückfall | Zahltag |
| CopeCart | `transaction_date`, sonst `transaction_processed_at`, `order_date` | `order_date` nur als Rückfall | Zahltag |
| Ablefy | `success_date` (Zahlungszeit) vor `created_*` (Kaufdatum) | Kaufdatum nur als Rückfall | Zahltag |

Fehlt der Zeitstempel, nehmen die Handler schon heute „jetzt“; P1 übernimmt das (Zahltag). Bewusst KEINE zusätzliche Bestelltag-Auslese für Mollie, Digistore24, CopeCart, Ablefy: bei wiederkehrenden Zahlungen (Abo) wäre das Datum der ursprünglichen Bestellung für die Folgezahlung falsch. Die Entscheidung, ob einzelne Plattformen einen Bestelltag bekommen sollen (z. B. Mollie `createdAt`), steht offen (siehe Zweifel).

## Prüfung der Folgen mit dem echten Kern

- Normalverkauf 19 % und 7 % in allen sieben Handler-Wegen (Stripe, PayPal, Mollie, Digistore24, CopeCart, Shopify, Ablefy) und im SumUp-Abruf: `steuerfall` `A_INLAND_19` bzw. `A_INLAND_7`, kein `entwurf_blocker`, `rechnungsdatum` und `leistung` gleich `datum`.
- Zeitzone: 30.09.2026 22:30 UTC wird 01.10. Berlin, Quartal 2026-Q4 (nicht Q3), Kz 81 netto 10.000 / Steuer 1.900 je Beleg; 7 %: Kz 86 netto 11.121 / Steuer 779.
- Gesamt über sieben Belege (Q4): Kz 81 = 70.000, Steuer 13.300, Kz 83 = 13.300, Kz 86 = 0, nicht unvollständig; EÜR Zeile 15 (Kz 112) = 70.000, Zeile 17 (Kz 140) = 13.300. Gegenprobe im Test: mit Steuerfall `UNBEKANNT` (Stand vorher) wäre Kz 81 = 0.
- Drift-Wächter: `steuerGueltig` ist für alle sieben Belege gültig, auch bei verspäteter Zustellung (Zahltag nicht der Tag des Schreibens); `legacy_hash` passt. Mutation: ohne Altfeld `datum` wäre jeder Beleg nicht mehr gültig (`veraltet`).
- Sammelklärung: Shopify-Verkauf bei Einstellung „Satz offen“ trägt kein `PF_LEISTUNG` mehr; `klaerungEinheit` mit `inland_19` ergibt `geklaert` (vorher `nicht_aufloesbar`).
- DATEV: Für Einzelsatz-Einnahmen liest der Export den Steuerteil nicht (nur Mischsatz, Kasse, Korrekturen, Zeilen 5460, 5608, 5942 in worker.js). Test: dieselben sieben Buchungszeilen mit Kern an und mit Kern aus, auch gegenüber dem Stand „UNBEKANNT, ohne datum“; Belegdatum um Mitternacht (01.10.) korrekt. Auch im Lesemodus `DATEV_LESEMODUS=zeitraum` grün.
- Erstattungen (`rechnung_eingehend`): bleiben unverändert (kein `datum`), Test.

## Warum die Ausnahmen

Beim ersten Volllauf rissen zehn bestehende Tests. Die Analyse zeigte, dass der Datumsmangel bei zwei Belegarten zufällig als Schutz wirkte:

- Variante A (`gemischt`): Mit `datum` wäre der Beleg `UNBEKANNT / steuerfall_nicht_gewaehlt` OHNE die Einzelheit `freier_wert:gemischt` (die entsteht nur über die Altfelder, `NIE_KLAERBARE_DETAILS`). Die Sammelklärung (Probe) hätte eine Mischbestellung mit 19 % und 7 % als EIN Satz auf `geklaert` gesetzt (`inland_19` und `inland_7`). Das wäre still falsch. Darum bleibt Variante A ohne `datum` (wie vorher, Rückfalltests von A und B unverändert grün).
- `ust_unklar` (Fremdwährungssperre; Kleinunternehmer mit Firmenkunde, E7/S6): Test E7/S6 verlangt ausdrücklich „nicht auflösbar“; mit `datum` hätte `inland_19` bei Kleinunternehmer-Profil `geklaert` ergeben (Kern liefert dort `SPERRE_STUFE4`). Darum bleibt auch das wie vorher.

Beides löst später der Klärungsdialog im Beleg (P2), nicht P1.

## Geänderte Tests (Annahmen des alten Fehlers)

- `test/mischsatz-b-rueckfall.test.mjs`: „einheitlicher Satz (19 %)“ verlangte ausdrücklich `datum` undefined und `UNBEKANNT` („Webhook ohne Leistungsdatum bleibt wie bisher UNBEKANNT“); jetzt `datum` = Bestelltag und `A_INLAND_19`.
- `test/plattform-steuerfall.test.mjs`, Auslandskunde: Mit Feature `plattform` an unverändert `UNBEKANNT / auslandskunde`, keine Kz-81-Wirkung. Mit Feature `plattform` AUS kennt der Worker das Kundenland nicht; der französische Kunde war nur wegen des Datumsmangels `UNBEKANNT`. Jetzt gilt wie im Altverhalten (Kern aus) der Satz der Einstellung (A_INLAND_19, eine Kz-81-Wirkung). Das ist Parität zum Altverhalten, aber eine sichtbare Folge: Siehe Zweifel.

## Tests

Neu: `test/klaerung-p1-datum.test.mjs` (20 Tests), `test/klaerung-p1-datev.test.mjs` (3 Tests, auch im DATEV-Lauf der `npm test`-Liste), `test/klaerung-p1-helfer.mjs`. Erst als eigener Commit rot (10 von 14 rot: 4 reine Funktion, 6 Ende zu Ende; 4 waren schon grün: drei Rückfalltests und der Altdatum-Test, weil sie die Nicht-Änderung prüfen; die späteren Tests kamen im Umsetzungs-Commit dazu), dann grün.

Mutationen (je eine Zeile entfernt, mindestens ein Test rot, danach zurückgesetzt): Rückfall-Entfernung von `datum` (3 rot), Leistungsdatum in der Kern-Eingabe (8 rot), `datum` nicht ins Altfeld (6 rot), Ausnahmen (10 rot), Bereichsschutz 2021/heute (2 rot), Bestelltag ignoriert (2 rot).

Volle Läufe (Worker, Zweig `klaerung-p1-datum`):

- `npm test`: 2092 Tests, 2092 grün, 0 rot; zweiter Block (DATEV-Lesemodus): 156 von 156 grün; `scripts/test-skripte.mjs`: 18 ok, 0 fehlgeschlagen.
- `node scripts/deploy-check.mjs` (zweiter vollständiger Lauf von `npm test` plus Paritätswächter): OK, gleiche Zahlen.
- Zwischenstand der Entwicklung: erster Volllauf mit Datum für alle Belege: 10 rot (2073 von 2083), Ursachen oben; nach den Ausnahmen und den zwei angepassten Tests 0 rot.
- App (`integr-wt9/Kontolux`): nicht geändert; `scripts/pruefe-kern-paritaet.mjs`: „Steuerkern in App und Worker byte-gleich“. Weitere App-Skripte nicht gelaufen (kein App-Code berührt).

## Kundenwirkung

Nur bei Kern-Modus „an“ (Umgebungsvariable `STEUERKERN_MODUS=an` UND `config/features.kern_max=an`) und bestätigtem Steuerprofil, nur für neu geschriebene Webhook-Einnahmen:

- Neues Altfeld `datum` (gleich dem Zahltag, bei Shopify Bestelltag = Zahltag) auf Webhook-Belegen; sichtbar in App-Listen, die `datum || bezahlt_am` lesen (gleicher Wert).
- Normalverkäufe mit 19 %/7 % sind im Kern sauber und zählen in Kz 81/86 und EÜR; „Satz offen“ ist klärbar.
- Kern aus, `warnung`, `kern_max` aus oder Profil unbestätigt: Dokumente wie vorher (Tests).
- Altbelege werden nicht angefasst. Ein im Kern-Modus „an“ bereits geschriebener Webhook-Beleg bleibt `UNBEKANNT / datum_fehlt`, bis er im Beleg geklärt wird; einen Nachlauf gibt es nicht (nicht gebaut).

## Was NICHT geprüft ist

- Echte Plattform-Payloads (nur Attrappen der Tests); insbesondere Zeitzone und Format von Digistore24, CopeCart, Ablefy.
- Produktion: Schalterstand Kern-Modus, vorhandene Webhook-Belege mit Kern-Modus „an“, `config/features` (nicht abgefragt; `wrangler.toml` Zeile 31 hat `STEUERKERN_MODUS = "aus"`; ob Produktion davon abweicht (Dashboard-Variable), ist nicht geprüft).
- Warnmodus-Log: `steuerkernWarnung` bekommt `webhookTag` bewusst nicht; im Modus „an“ meldet das Log weiter `PF_LEISTUNG`, obwohl das Dokument sauber ist (nur Diagnose, kein Dokumenteffekt).
- Die App-Oberfläche der Sammelklärung mit den neuen Belegen (Anzeige, Wahlmöglichkeiten) wurde nicht im Browser geprüft.
- Zahlarten „später bezahlen“ (Kauf auf Rechnung, Klarna, Nachnahme, Konzept P1): NICHT umgesetzt. Bei Shopify bleibt der Bestelltag (`processed_at`) das Datum, auch wenn die Zahlung später kommt; das Liefertag-Leistungsdatum aus Inventur Nr. 10 gibt es weiter nicht.
- Fremdwährung ohne Schalter `fremdwaehrung_sperre`: Beleg bekommt `datum` und ist danach über die Sammelklärung auch mit Fremdwährungstext klärbar (gleich dem Altverhalten ohne Kern; die App filtert über den Text). Nicht geprüft.

## Offene Zweifel

1. **Kleinunternehmer-Einnahmen mit Altfeld `keine`** (neuer Fund, nicht P1): `steuerkernEingabeAusBeleg` macht aus `keine` die Steuerwahl `weiss_nicht`; der Kern erwartet für Kleinunternehmer `ohne_ust_ausgewiesen` (Probe: `A_KU`). Auch mit P1 bleibt jede Kleinunternehmer-Webhook-Einnahme im Modus „an“ `UNBEKANNT / steuerfall_nicht_gewaehlt` (vorher `datum_fehlt`); die Sammelklärung für Ausgang bietet nur 19 %/7 %. Das ist die nächste Lücke nach P1 (Profilbezug in der Eingabe nötig). Vor „an“ klären.
2. **Schalterstand Kern-Modus in der Produktion**: unbekannt; P1 wirkt nur, wenn beide Schalter „an“ sind. Vor dem Einschalten Browser-Gate (Arbeitsregel).
3. **Bestelltag je Plattform**: Soll Mollie `createdAt` oder PayPal die Bestellzeit gelesen werden? Bei Abos wäre das falsch (Folgezahlungen). Bis zur Entscheidung gilt überall der Zahltag.
4. **Variante A und ust_unklar bleiben datumlos** (Sackgasse „Rechnungsdatum fehlt“ in der App, das Fenster hat kein Datumsfeld): bis P2 bestehen.
5. **Feature `plattform` aus**: französischer Kunde zählt mit Kern „an“ wieder als 19 % Inland (wie Kern aus). Im Test angepasst; fachlich so gewollt?
6. **Altbelege** im Modus „an“ ohne Nachlauf (siehe Kundenwirkung).

## Commits (Zweig klaerung-p1-datum, Worker)

1. Tests (rot)
2. Umsetzung, Ausnahmen, angepasste Tests
3. DATEV-/Voranmeldungs-/EÜR-Tests mit echtem Kern, gemeinsamer Helfer, Bericht

---

# P1b: Kleinunternehmer-Webhook-Einnahmen (Nachtrag 30.11.2026)

## Änderung

- `steuerkernEingabeAusBeleg(weg, b, stichtag, profil)`: bei einer Webhook-Einnahme (mit `webhookTag`) mit Integrationssatz `keine` und Status `ku` am Leistungstag (Kern `statusAm`, bestätigtes Profil) wird die Steuerwahl `ohne_ust_ausgewiesen` gesetzt, der Kern liefert `A_KU`. `regel/schreibweg-v2.js` reicht das Profil als vierten Parameter an `eingabeFn` weiter (Kern unverändert).
- Nie geraten, bleibt offen wie bisher (`weiss_nicht`): Regelbesteuerte, Status unklar oder vor dem ersten Eintrag, Profil unbestätigt (dann gar kein Steuerteil), Fremdwährung (Text oder `fremdInfo`), Auslandskunde (`plattform_daten.fall`), Integrationssatz 19/7 bei Kleinunternehmer (bleibt `SPERRE_STUFE4`, § 14c, wie vom Kern vorgesehen).
- `regel/klaerung.js`: Worker nimmt in der Klärung für Einnahmen zusätzlich `ohne_ust_ausgewiesen` an (Altbelege eines Kleinunternehmers). Bei Regelbesteuerten ergibt es `UNBEKANNT / satz_0_ohne_angabe`, also `nicht_aufloesbar` (getestet).

## Tests
`test/klaerung-p1b-ku.test.mjs` (9 Tests; erst rot im eigenen Commit: 3 rot). Echter Kern: alle sieben Handler `A_KU`, keine Kz 81/86, keine EÜR-Zeile 140, Einnahmen 5 x 119,00 + 2 x 100,00 (Verkäuferanteil) = 795,00; Drift gültig. Mutationen (Status egal, Fremdwährung, Ausland, Satz egal): je 1 Test rot. Kern aus: Dokument ohne `datum`, `steuer`.
Volllauf: `npm test` 2101 von 2101 grün, DATEV-Block 156 von 156, `test-skripte` 18 ok; `deploy-check` siehe Rückbericht. Steuerkern unverändert.

## Nicht gemacht / offen
- **App-Oberfläche der Sammelklärung**: In `regel/sammelklaerung.js` (App) bietet `WAHLEN.ausgang` weiter nur 19/7. Eine Option „Rechnung ohne Umsatzsteuer (Kleinunternehmer)“ nur für Kleinunternehmer-Konten braucht Profilbezug in der App-UI und eigene Tests; nicht gebaut (Zeitrahmen). Der Worker nimmt die Wahl schon an. Für neue Webhook-Belege ist die UI-Option nicht nötig (sie sind direkt `A_KU`); nötig nur für Altbelege `datum_fehlt` und Fälle offen gebliebener Kleinunternehmer-Belege.
- Kleinunternehmer mit Firmenkunde (E7, `ust_unklar`), Variante A, Fremdwährung, Ausland bleiben offen (Ausweg P2).

## Frage an Jona (Zweifel 2): Feature `plattform` aus, französischer Kunde
- Heutiges Altverhalten (Kern aus): Der Beleg hat den Satz der Integrationseinstellung (19 %) und zählt als deutscher Umsatz in Kz 81. Der Worker kennt ohne Feature `plattform` das Kundenland nicht.
- Mit Kern „an“ und P1 gilt jetzt dasselbe (A_INLAND_19). Vorher stand er nur wegen des Datumsmangels offen.
- Richtig wäre: Verkauf an Privatkunden in der EU unter der Lieferschwelle: deutsche USt (also 19 % korrekt, oft); über der Grenze oder bei Firmenkunden mit USt-IdNr. andere Behandlung. Ohne Landesangabe kann Kontolux das nicht wissen.
- Vorschlag: Feature `plattform` für alle Konten mit Kern „an“ voraussetzen (Kern-Schalter und `plattform` zusammen einschalten), statt Kern „an“ ohne Länderwissen laufen zu lassen. Entscheidung Jona.

## Später bezahlen (Zweifel 3): Erkennungsmerkmale, soweit im Code belegt
Der Beleg bleibt dann offen (Ausweg P2 `beleg_klaeren`). Heute erkannt wird nur bei Shopify: `payment_gateway_names` mit `manual` ist in den Tests als „Kauf auf Rechnung“ (Variante A) verwendet (`test/mischsatz-b.test.mjs`, „Kauf auf Rechnung (Gateway manual)“); `shopifyGatewayUnbekannt` kennt Klarna/Geschenkkarte als nicht erkanntes Gateway. Für Stripe (`payment_method_types` mit `klarna`, `customer_balance`), PayPal, Mollie (`method`: `klarna`, `banktransfer`, `payafterdelivery`), Digistore24, CopeCart, Ablefy (Rechnungskauf) ist im Worker KEIN Erkennungsmerkmal gelesen oder belegt; ich nenne sie nicht als Tatsache. Umsetzung (nicht gebaut): Merkmal je Plattform erst aus echten Payloads belegen, dann diese Belege wie `ust_unklar` ausnehmen.
