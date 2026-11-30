# Stufe Mischsatz B: Konzept (vor dem Bau)

Stand 30.11.2026. Zweig `mischsatz-b` (Worker `/Users/jona/Desktop/integr-wt6/KontoluxWorker`, App `/Users/jona/Desktop/integr-wt6/Kontolux`), abgezweigt von `mischsatz-a` (60fd61f / 1ec1beb). Grundlage: BM (3.3, 3.6, 4 P2/P3), BN3 (verbindlich), BN1/BN2, Bericht `stufe-mischsatz-a-bericht.md`. Nichts deployt, nichts gepusht.

## 1. Ansatz in drei Sätzen

Eine Shopify-Bestellung mit 7 % und 19 % bleibt EIN Beleg (Dedup, Abgleich, Bericht-Import unverändert). Der Beleg trägt weiter das Altfeld `mwst_satz 'gemischt'` (wie in Variante A), bekommt aber zusätzlich im Kern-Modus `an` einen Steuerteil `steuer` mit einer Position je Satz (netto und Steuer von Shopify), ein Rechnungs- und Leistungsdatum (Bestell-/Zahlungstag) und den Hinweis "Sätze laut Shopify". Alles andere, was nicht lückenlos zusammenpasst, bleibt wie in Variante A (offen, kein Satz geraten).

Der Steuerkern wird NICHT geändert: `normalisiereEingabe` nimmt `positionen [{netto_cent, ust_cent, satz_bp}]` samt Beleg-Steuerwahl schon heute an (vorab per Probelauf geprüft: Kz 81 = 2000/380, Kz 86 = 1000/70, kein Pflichtfeldfehler mit Rechnungs- und Leistungsdatum; ohne Datum UNBEKANNT mit PF_LEISTUNG/PF_RECHNUNGSDATUM wie BM 1.4 sagt). Kern-Version bleibt -28; kein Kern-Sync, kein App-Eingriff. Die App rechnet 'gemischt' mit `steuer.positionen` bereits (`berechneUstSchaetzwert` `ustCentMehrereSaetze`, `kxPolaMwstText`), DATEV teilt sie bereits (`datevMischsatzGruppen`).

## 2. Datenfluss

1. `handleShopifyWebhook` erkennt wie in A die Mischung (Schalter `mischsatz`), setzt A-Ergebnis (`gemischt`, Hinweis, offen).
2. NEU, nur wenn A erkannt hat: Schalter `mischsatz_b` (config/features, fail-closed, nur gelesen wenn A greift) UND Freigabe der Integration (`webhook_secrets/shopify.mischsatz_b_bestaetigt_am` plus `mischsatz_b_hinweis_version`, Muster `ku_13b_hinweis_bestaetigt`; die Oberfläche kommt in Paket 4) UND Feature `plattform` (nur dort stehen die Positionen in `plattform_daten`) UND Kern-Modus `an` wird später im Schreibweg geprüft (sonst bleibt nur der Altfeld-Teil, das ist exakt A).
3. Reine Entscheidung `mischsatzBEntscheiden` (neues Modul `regel/mischsatz-b.js`) prüft ALLE Bedingungen aus Abschnitt 3. Ergebnis `{ b: true, positionen, tag, saetze }` oder `{ b: false, grund }` (Grund nur für Tests und Log, nie ein Satz).
4. Bei `b: true`: Altfelder `mwst_satz 'gemischt'` (bleibt), `betrag_netto` = Summe der Plattform-Netto, `datum` = Bestelltag (Rechnungsdatum, damit der Drift-Wächter des Kerns passt: ohne `datum` müsste das Rechnungsdatum dem Tag von `createdAt` entsprechen, bei verspäteter Zustellung wäre `steuer` ungültig), Hinweis `MISCHSATZ_B_HINWEIS` statt `MISCHSATZ_HINWEIS`, keine Kategorie, kein Sachkonto. Das Objekt `belegData.mischsatzB` (nur im Speicher) steuert die Kern-Eingabe.
5. `schreibwegV2` baut die Kern-Eingabe wie bisher und ergänzt über `mischsatzBEingabe` Positionen, `steuerwahl` des Belegs (inland_19, Muster Kassenbuch), `rechnungsdatum`, `leistungsdatum`. Ohne `belegData.mischsatzB` gibt die Funktion die Eingabe unverändert zurück (Rückfall byte-gleich).
6. DATEV: eine Zeile je Satz mit gleicher Belegnummer (vorhandener Weg, Erlöskonten je Satz, keine feste Kategorie).

## 3. Wann B gilt (alles muss stimmen, sonst Variante A)

Shopify `orders/paid`; Euro; Regelbesteuerung (Einstellung nicht `keine`); Inlandskunde (`plattform_daten.fall 'inland'`, Land DE); nicht `channel_liable`; `plattform_steuer.summe_passt` und die Positionen summieren sich EXAKT auf `total_price` (keine 1-Cent-Toleranz je Position wie beim Speichern); genau die Sätze 1900 und 700, mindestens zwei, alle Positionen mit Brutto über 0; keine 0-%-Position (auch kein Artikel ohne Steuerzeile); Satzliste datumsabhängig (Bestelltag ab 2021-01-01: 19/7; 1.7.-31.12.2020 wäre 16/5, davor anderes, dort A, weil auch die Kern-Whitelist fest 1900/700/0 ist); Versand: hat eine bezahlte Versandzeile nur 19 % und liegt 7-%-Ware in der Bestellung, bleibt A (BN3 E4); Steuerabweichung je Satz zwischen Shopify-Steuer und Kern-Rechnung aus dem Brutto höchstens aufgerundete halbe Zeilenzahl in Cent (Rundung: n einzeln gerundete Zeilen weichen höchstens n/2 Cent von der Gruppensumme ab), sonst A; Zahlart nur `shopify_payments` oder `paypal` (Rechnung, Nachnahme, "manuell", unbekannte Gateways und erkennbares Klarna/Rechnung: A, BN3 E2); kein Abo (`selling_plan_allocation`, `source_name` mit subscription); kein steuerbefreiter/Wiederverkäufer-Kunde (`customer.tax_exempt`, `tax_exemptions`); kein Paket zum Festpreis (Positionen mit `components`/`group`: A, nicht verifiziert); dieselbe SKU mit zwei Sätzen in einer Bestellung: A (Fehleinstellung, Warnzeichen).

## 4. Nicht Teil dieser Stufe (mit Grund)

- **Mollie bleibt A.** Die gespeicherten Mollie-Positionen haben keine Summenprobe (`summe_passt` fehlt), `lines` sind optional, Rabatt-/Versandzeilen und Vorzeichen sind nicht an echten Daten gesehen. Nicht ebenso verlässlich wie Shopify.
- **Versand mit zwei Steuerzeilen (7 und 19) bei Shopify:** die gespeicherte Position summiert die Sätze EINER Zeile (Kanada-Logik, 26 %), die Zeile fiele durch die Satzliste auf A. Eine eigene Aufteilung ohne echte Nutzlast (Testbestellung steht aus) baue ich nicht.
- **P3 Erstattungen aufgeteilt:** bleibt bei dem sicheren Zustand `original_satz_unklar` (Original `gemischt`: kein Korrekturbeleg, Erstattung ohne Bezug, kein geratener Satz). Der Aufteilungs-Korrekturbeleg bräuchte einen Kern-Eingriff (Korrektur gegen ein Original mit mehreren Positionen und Teilerstattung nach Shopify-`refund_line_items`), Kern -29, App-Sync und Opus-Lesung. Begründung und Aufwand im Bericht.
- **S2 begrenzen** ("pauschale Regel nur für Erstattungen zu gemischten Originalen"): braucht die Verknüpfung Erstattung zu Original im DATEV-Lauf und in der App-Schätzung; die gibt es nur mit `ursprung_id`/`plattform_daten.bezug` und die App kennt den Worker-Schalter nicht. Unverändert pauschal (vorsichtige Richtung).
- Gleiche SKU mit anderem Satz in ANDEREN Bestellungen (Warnung): braucht Verlauf je Artikel, nicht gebaut.

## 5. E7 (Kleinunternehmer mit von Shopify ausgewiesener Steuer), hinter `mischsatz_b`

Einstellung `keine` und die Bestellung weist Steuer aus (`total_tax` über 0): Beleg bleibt Kleinunternehmer-Einnahme (wie heute), dazu Hinweis "Steuer im Shop ausschalten". Ist ein Firmenkunde erkennbar (Firmenname oder USt-IdNr., `kundenlandAusEvent.unternehmer` nicht `nein`): Beleg offen (`ust_unklar`, Kern UNBEKANNT wie bei Fremdwährung). Ohne Schalter: byte-gleich zum Stand `mischsatz-a`.

## 6. Risiken und wie sie abgedeckt sind

| Risiko (BN) | Behandlung |
|---|---|
| Rabatte/Gutscheine | Rabatt je Position über `discount_allocations` (vorhandene Berechnung); Summenprobe exakt; Test mit Rabatt auf 7-%-Ware. Gutschein als Zahlungsmittel ändert `total_price` nicht; Gutschein-Verkauf (0-%-Zeile) bleibt A. |
| Cent-Rundung | Steuer aus Shopify wird als ausgewiesene Steuer übernommen (R-RD-04), Probe gegen die Kern-Rechnung mit Toleranz (Abschnitt 3); Test mit Mehrfach-Zeilen. Bei mehr als 1 Cent Abweichung zeigt der Kern den bekannten Hinweis W_UST_ABWEICHUNG, kein Blocker. |
| Pakete zum Festpreis | Schutzregel auf `components`/`group` (nicht an echten Daten gesehen): Lücke dokumentiert. |
| Satzliste datumsabhängig | Funktion `saetzeAm(tag)`; Test 2020 und 2026. |
| Gleiche SKU, verschiedene Sätze | in einer Bestellung A; über Bestellungen hinweg Lücke. |
| Hinweistext mit Datum | Text trägt "Stand 30.11.2026". |
| Falsche Shopify-Überschreibung | einmalige Freigabe je Integration, ohne sie bleibt A. |

## 7. Aufwand und Kern-Version

Gebaut in dieser Stufe: P2 (Shopify) plus E7: etwa 1,5 bis 2 Personentage. Offen, nicht gebaut: P3 (Aufteilungs-Erstattung) 2 bis 3 PT mit Kern -29, S2-Begrenzung 0,5 bis 1 PT, Versand mit zwei Steuerzeilen und Mollie je 0,5 bis 1 PT nach Testbestellung. Kern-Version: bleibt `2026.11.28-28`. Ein Kern-Sprung auf -29 würde erst mit P3 nötig.
