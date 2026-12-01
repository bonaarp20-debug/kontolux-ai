# Klärungsweg P5a: Bericht-Sammelbeleg „fehlt im Webhook“ (Bericht)

Stand 01.12.2026. Zweig `klaerung-p5a` in beiden Repos, aufgebaut auf `phase1-merge` (Worker `6eca6ea`, App `eff51b6`), Worktrees `/Users/jona/Desktop/worktrees/p5a-wt/KontoluxWorker` und `.../Kontolux`. Nichts deployt, nichts gepusht, keine Produktionsaufrufe, kein Netz. Der Steuerkern ist in beiden Repos unverändert. Das ist eine Rechenhilfe, keine Steuer- oder Rechtsberatung.

Kennzeichnung: **[Test]** mit Test belegt, **[gelesen]** nur im Code gelesen, **[nicht geprüft]** ausdrücklich nicht geprüft.

## Teil 2 (01.12.2026, auf Wunsch der Koordination, gleicher Zweig)

Gebaut wurden die früheren offenen Zweifel 1, 2, 7 und 8. Vertrag: Abschnitt 17a in `docs/klaerung-p2-vertrag.md`. Kurz:
- **Doppelzählung (1):** Klärung wird abgelehnt, wenn schon Webhook-Einzelbelege zu Zahlungen des Sammelbelegs existieren (Abgleich `plattform_ref` gegen `bezug_ref`/`ref` der Paketzeilen, `bericht_einzelbelege_vorhanden`, Ausweg: diese Belege löschen oder den Tag zurückziehen). Trifft danach ein Webhook-Beleg zu einer Zahlung eines geklärten, wirksamen Sammelbelegs ein, schreibt `writeBelegAsAdmin` ihn offen (`ust_unklar`, Hinweis „Möglicherweise doppelt“, Marke `moeglicherweise_doppelt`): er zählt nicht. Auflösung: löschen oder die Klärung des Sammelbelegs zurücknehmen, danach ist er klärbar. Der Sammelbeleg trägt dafür `bericht_zahlungsrefs` (nur der Worker schreibt es). Ohne Kern-Änderung, nur mit Schalter `klaerungsdialog`, fail-open (ein Fehler bei der Abfrage bucht normal, Webhooks lehnen nie ab).
- **Freies Datum (2):** gebaut. Der Rückzug nimmt als Wirkdatum des Gegenbelegs denselben Tag, den der Kern bei der Paarbildung nimmt (Leistungstag, sonst Rechnungsdatum, sonst Wirkdatum). Für alle bisherigen Belege ist das derselbe Tag wie vorher; `gegenprobeRueckzug` bleibt. Liegt der Leistungstag in einem anderen Voranmeldungszeitraum als der Zahltag, verlangt der Worker die schon vorhandene Bestätigung. Getestet mit Leistungstag im Vorquartal (Kz 81 im Q3, Rückzug hebt das Paar auf, Festschreibung des Q3 sperrt Klärung und nach der Klärung den Rückzug).
- **Gebührenbeleg UNKLAR (7):** klärbar mit der Wahl „deutsche Umsatzsteuer (19 %)“ (`E_INLAND_VORSTEUER`, Vorsteuer Kz 66) oder „steuerfrei laut Anbieter“ (`E_INLAND_OHNE_VORSTEUER`); Reverse Charge und „weiß nicht“ zeigen eine Anleitung (Rückzug, Steuerart in den Einstellungen setzen, neu importieren). Nur Regelbesteuerung am Zahltag. Summenprüfung über die Gebührenbeträge der Paketzeilen.
- **Warntext § 14c (8):** eigener Wortlaut für Berichtszahlungen („bei einer dieser Zahlungen … bei der Plattform abstellen“), im Worker (`KU_WARNUNG_BERICHT`), im Vertrag und in der App wortgleich (Test). Der Text der Webhook-Belege bleibt.
- **Zweifel 3 und 4** (Satz je Zahlung, eine Bestätigung für mehrere Tage) bewusst nicht gebaut, siehe unten.

## Teil 4 (01.12.2026, Fixrunde nach der Opus-Zweitlesung)

Vertrag: Abschnitt 17c. Gebaut:
- **Muss A:** Die Doppelt-Prüfung beim Webhook läuft nur noch für die klärbaren Quellen (shopify, mollie, stripe, paypal; `KLAER_QUELLEN`). Digistore24, CopeCart, Ablefy und SumUp werden nie markiert und bei Abfragefehlern nicht offen gelassen (sonst wäre nur Löschen geblieben, also Umsatz und Umsatzsteuer zu niedrig). Test je ausgeschlossener Quelle und für die vier Plattformen (Mutant M60). Das entschärft auch den SumUp-Abruf (keine Unteranfragen je Einnahme).
- **Soll A:** Netz-Marken tragen einen eigenen Hinweis („Eine Zahlung mit gleichem Betrag am selben Tag …“), wortgleich in Worker, Vertrag und App (Test).
- **Soll B:** Die Marke „Prüfung nicht möglich“ wird beim Klären erneut geprüft: Treffer über die Kennung `einzelbeleg_doppelt`, nur Tag und Betrag mit Bestätigung, Abfragefehler `doppelt_pruefung_nicht_moeglich`, sonst klärbar (Test, M62/M63).
- **Soll C:** Vertrag 17a berichtigt (kein „fail-open“ mehr, Verweis auf 17b/17c).
- **Nits:** Konfigurationsfehler beim Lesen des Schalters wird geloggt (`klaerungsdialog_konfig_fehler`, ohne UID); Kommentar in `worker.js` berichtigt; `DOPPELT_FEHLER_HINWEIS` verschwindet mit der Klärung (M65); Netz beim Webhook nur für EUR (M64); „nicht sicher abgleichen“ umformuliert; Einleitung nennt Kennung derselben Plattform und plattformübergreifend Tag und Betrag.
- **Tests:** `klaerung-p5a4-worker` 8 Tests (EINZEL_MAX, Cache mit zwei Konten, Bestellnummer: Berichtszeilen mit „#“ lehnt der Import ab, die Bereinigung ist nur Absicherung); Mutationen 53 (Gegenprobe plus 52, alle rot); App 31 Tests, 32 Mutanten alle rot. Rot zuerst (eigene Commits). Voller Lauf (`deploy-check`): 2393 von 2393 grün, DATEV-Lauf `zeitraum` 174, `test-skripte` 18 ok, Paritätswächter OK; App relevante Skripte (17) alle Exit 0. Nicht gelaufen: voller Lauf aller App-Skripte, P3-Mutationsskript.

## Teil 3 (01.12.2026, Fixrunde nach der Opus-Lesung und Jonas drei Restrisiken)

Vertrag: Abschnitt 17b. Gebaut:
- **M1 (Muss):** Die Prüfung fragt Korrekturen der App jetzt auch für Gebührenbelege ab, bevor sie „ok“ meldet (`bericht_korrektur_vorhanden`). Test mit Scratch-Fall des Lesers (Storno auf dem UNKLAR-Gebührenbeleg): abgelehnt, kein Vorsteuerabzug; Mutant M40.
- **S1:** Einleitung auf „Belege derselben Plattform“ eingegrenzt, dazu die Frage „Sind diese Verkäufe schon über einen Shop oder von Hand erfasst?“ als eigene Rückfrage mit zwei gleichen Schaltflächen („Nein, noch nicht erfasst“ geht weiter, „Ja, schon erfasst“ zeigt die Anleitung, nichts wird gebucht).
- **S2 und Restrisiko 2 (Limit 300):** entfernt. Die Suche nach Einzelbelegen liest die Webhook-Belege des Zahltags ±1 Tag mit einer Abfrage und gleicht im Speicher ab (Test: 170 Verkäufe, höchstens 14 Unteranfragen je Vorschau). Harte Grenze nur noch 5000 Verweise je Sammelbeleg (Dokumentgröße, `bericht_zu_viele_zahlungen`) und 1500 Belege in den drei Tagen (`bericht_zu_viele_belege`), beide mit eigener Anleitung (Rückzug, über die Plattform-Verbindung oder einzeln erfassen); Test der Grenze über den Parameter `refsMax`.
- **S4:** Im Bericht-Modus ist der Leistungstag mit dem Zahltag vorbelegt und wird immer mitgesendet (Test, Mutant A26).
- **S5:** Gebühr mit „deutsche Umsatzsteuer“ bei Anbieter mit Sitz im Ausland (Stripe IE, PayPal LU laut `ANBIETER_LAND`): Hinweis an der Wahl, eigene Pflichtbestätigung (`anbieter_ausland_bestaetigt`), im Vermerk festgehalten.
- **N2:** Konfiguration je Konto 30 Sekunden zwischengespeichert (Test: drei Aufrufe, ein Zugriff; Mutant M45). Grenze: Schaltet jemand `klaerungsdialog` ein, wirkt die Doppelt-Prüfung für Webhooks bis zu 30 Sekunden später.
- **N3:** verrutschten Kommentar an der Import-Zeile in `worker.js` zurechtgerückt. **N4:** Hinweistext nennt „in der Umsatzsteuer-Voranmeldung“, wortgleich in Vertrag, Worker und App (Test). **N7:** Anleitung „status“ nennt auch das Datum.
- **Restrisiko 1 (Referenzen):** Shopify-Webhook speichert zusätzlich die Bestellnummer als `plattform_ref_alt` (nur Kennung); Abgleich und Webhook-Prüfung nutzen beide Referenzen. Für Plattformen ohne gemeinsame Referenz gibt es das Netz über Zahltag und Betrag (EUR): Vor der Klärung fragt Kontolux nach („Sind das andere Verkäufe?“, `einzelbelege_ok`), nach der Klärung wird ein Webhook-Beleg mit gleichem Tag und Betrag offen als „möglicherweise doppelt“ markiert und ist mit der Bestätigung „anderer Verkauf“ (`doppelt_anderer_verkauf_bestaetigt`) klärbar; entschieden wird nie automatisch. Welche Referenz je Plattform geteilt wird, steht im Vertrag 17b (Stripe `pi_`, PayPal Capture-ID, Mollie `tr_`, Shopify Bestellnummer; gelesen aus dem Code, nicht an echten Berichtsdateien geprüft).
- **Restrisiko 3 (Abfragefehler):** Bei Abfrage- oder Budgetfehler schreibt der Webhook den Beleg offen mit Hinweis „Prüfung auf Doppelzählung nicht möglich, bitte klären“ und Marke `pruefung_doppelt_unmoeglich`, statt normal zu zählen; Webhooks werden nicht abgelehnt; `Log sammelbeleg_doppelt_fehler` mit Schritt und Art; Ausweg: Klärungsdialog (klärbar) oder Löschen. Abfrage-Budget 12, `limit 3`.
- **Testlücken geschlossen:** Gebühr mit Korrektur, Grenze `refsMax`, Budget und Fehler in `sammelbelegDoppelt`, Bedingung `!erstattungInfo` (Mutant M49), Vorbelegung des Leistungstags in der App, Wirkung des markierten Belegs im Kern (UNBEKANNT, keine berechnete Umsatzsteuer-Wirkung).
- **M2 (Bedingung, nicht gebaut):** Ohne die Rückzug-Oberfläche von B15 entstehen Sackgassen dort, wo die Anleitungen den Rückzug im Bericht-Import nennen. Sie ist durch B15 gelöst, sobald es live ist; Voraussetzung für das Einschalten von `klaerungsdialog` mit Bericht-Import. Bis dahin gilt der benannte Zwischenweg: der Beleg bleibt offen (zählt nicht), Rücknahme der Klärung und Löschen einzelner Belege gehen in der App.
- **Nicht umgesetzt, weil nicht spezifiziert:** „S3“ und „N6“ standen in der Aufgabe ohne Text; ich habe dazu nichts gebaut.

## Ergebnis in Kürze

Der Bericht-Sammelbeleg (Einnahmen eines Tages, die der Webhook nicht kannte; `beleg_pb_`, `bericht_art einnahme`, immer `UNBEKANNT`, gesperrt) hat jetzt einen vollständigen Weg zur fertigen Buchung: Dialog „Beleg klären“ in der App, Worker-Aktion `beleg_klaeren` mit Vorschau und Buchen, Vermerk „Von dir bestätigt am …“, Rücknahme. Der Beleg bleibt dabei gesperrt und echt; nur der Worker schreibt. Das Paar aus Beleg und Gegenbeleg beim Rückzug des Tages bleibt intakt (Kern rechnet es auf null), DATEV, EÜR und Voranmeldung (Kz 81/86) stimmen. Fälle, die nicht gehen (Ausland, 16/5 % Tag, Leistung in anderem Monat, Tag schon zurückgezogen, Korrektur vorhanden, nicht prüfbar), zeigen eine Anleitung mit nächstem Schritt statt einer Sackgasse.

## Entscheidung: `beleg_klaeren` erweitern, keine neue Aktion

Gewählt: die vorhandene Aktion mit einer eng begrenzten Ausnahme. Gründe: (1) Alle geforderten Prüfungen (Besitz, Schalter, Summe, Rundung, Satzliste nach Datum, Status am Tag, Kern streng, Festschreibung neu und alt, Idempotenz, `update_time`, Drift-Gegenprobe, Rücknahme-Daten, Audit) sind dort schon gebaut und getestet; eine eigene Aktion hätte rund 300 Zeilen Sicherheitslogik kopiert und zwei Orte zum Pflegen geschaffen. (2) Die Ausnahme ist klein: `klaerungBauen` und `ruecknahmeBauen` nehmen einen gesperrten Beleg nur an, wenn der Handler die Prüfung `berichtSammelbelegPruefen` (neue Datei `regel/klaerung-bericht.js`) mit `ok: true` mitgibt; ohne sie bleibt jeder gesperrte Beleg `beleg_gesperrt` [Test: Webhook-, Kassen- und gefälschter beleg_pb_-Beleg]. (3) Der gesperrte Charakter wird nie angefasst: `gesperrt`, `gesperrt_durch`, `bericht`, `bericht_sig`, `bericht_art`, `bezahlt_am` und Quelle bleiben byte-gleich; der Beleg bleibt für `berichtBelegPruefen` echt [Test]. Die Firestore-Regeln brauchen keine Änderung [gelesen: `beleg_pb_` darf der Client nicht anlegen, an einem gesperrten Beleg nur Felder aus `gesperrtErlaubt()` ändern, `steuer` gehört nicht dazu; `plattformimporte`/`plattformpakete` sind für den Client schreibgeschützt; Emulator nicht gelaufen].

## Was die Prüfung verlangt (fail-closed, `regel/klaerung-bericht.js`)

ID `beleg_pb_<32 hex>`, `bericht_art einnahme`, Typ, Quelle `plattformbericht_*`, `gesperrt`; `gesperrt_durch` genau `['plattformbericht']` (jede weitere Sperre ist eine Festschreibung: 409 `GESPERRT`); Protokoll des Imports nennt den Beleg, Tag ist gebucht; `bericht_sig` stimmt (fehlender Schlüssel: 503); Tag nicht zurückgezogen und kein Gegenbeleg `beleg_pbs_` (sonst fiele das Paar auseinander); alle Tagespakete lesbar, Prüfsumme und Signatur stimmen, die Zeilen des Belegs haben Klasse `fehlt_im_webhook`, Tag, Anzahl und Summe des Belegs; keine Korrektur der App zeigt auf den Beleg (M1-Abfrage, zwei Abfragen); dazu das Land der Zahlungen aus den Paketzeilen. Je Klärung 7, je Rücknahme 9 Firestore-Anfragen [Messung im Test-Firestore], weit unter dem Free-Limit von 50.

## Entscheidungen, die du kennen solltest

1. **Datum (Teil 2).** Rechnungs- und Leistungstag sind frei wählbar (nicht nach heute), Vorschlag ist der Zahltag. Liegt eines in einem anderen Voranmeldungszeitraum als der Zahltag, fragt der Worker nach (Pflichtbestätigung). Der Rückzug bildet das Wirkdatum des Gegenbelegs aus dem Leistungstag des Originals, damit der Kern das Paar weiter aufhebt [Test]. In Teil 1 war das Datum zunächst auf den Zahltag festgelegt, weil der Rückzug sonst gescheitert wäre; das ist damit behoben.
2. **Land.** Im Bericht steht das Land der Zahlung (Stripe: Adresse oder Karte, PayPal: Käufer). Land DE: keine Rückfrage. Land fehlt (`-`): eigene Rückfrage (zwei gleich gestaltete Schaltflächen) mit Bestätigung `land_unbekannt_bestaetigt`, sonst 409. Land ungleich DE: `ausland`, Anleitung. Kern-Fälle wie innergemeinschaftliche Lieferung oder OSS rechnet Kontolux hier weiter nicht.
3. **Sammelklärung (`klaerung_beleg`) bleibt unverändert und schreibt Berichtbelege weiter nie** [Test: `gesperrt`]. `KLAERBARE_GRUENDE` braucht keine Erweiterung (`steuerfall_nicht_gewaehlt` steht schon drin; die Sperre hält den Beleg zurück). Gegen eine Erweiterung sprechen: die Prüfung braucht je Beleg mehrere Lesezugriffe (bis zu 100 Belege je Aufruf unter dem Limit von 50 Unteranfragen), und die Land-Bestätigung kennt die Sammelwahl nicht. Stattdessen zeigt die **App-Sammelklärung** (nur mit Funktion `klaerungsdialog`) den Sammelbeleg unter „Einzeln zu klären“ als klärbar mit Knopf zum Dialog [Test]. Ohne Funktion bleibt die Ausgabe byte-gleich [Test].
4. **Kleinunternehmer.** Konto am Zahltag Kleinunternehmer: keine Satzfelder, nur `ku_einnahme` mit der § 14c-Warnung (Text des Workers, Stand 30.11.2026) [Test]. Für Berichtszahlungen gilt seit Teil 2 ein eigener Warntext („Zahlungen“, „Plattform“); der Text der Webhook-Belege („Shop“) bleibt.
5. **Fremdwährung.** Zeilen in Fremdwährung kommen nie in den Sammelbeleg; sie bleiben im Import unter „Prüfen“ (`FREMDWAEHRUNG`) [gelesen: Plan, Mutant M07]. Für sie ist P5a nichts; der Weg ist P5b (siehe unten).
6. **Gebührenbelege** mit Steuerart `UNKLAR` sind seit Teil 2 klärbar (siehe oben); Gebührenbelege mit bestätigter Steuerart und Korrekturbelege bleiben gesperrt [Test].

## Geändert

Worker (`/Users/jona/Desktop/worktrees/p5a-wt/KontoluxWorker`):
- neu `regel/klaerung-bericht.js` (Prüfung), geändert `regel/beleg-klaeren.js` (Ausnahme in `klaerungBauen`/`ruecknahmeBauen`, Datum, Land, Marke, Handler), `docs/klaerung-p2-vertrag.md` (Abschnitt 17), `package.json` (neuer DATEV-Test im zweiten Lauf), dieser Bericht.
- Tests: `test/klaerung-p5a-worker.test.mjs`, `test/klaerung-p5a-datev.test.mjs`, `test/klaerung-p5a-mutanten.test.mjs`.

App (`/Users/jona/Desktop/worktrees/p5a-wt/Kontolux`):
- `regel/klaerungsdialog-logik.js` (`istBerichtSammelbeleg`, Einteilung inklusive „Tag zurückgezogen“, Anfrage mit Land-Bestätigung, Deutung, Anleitungsfälle), `regel/klaerungsdialog-texte.js` (Texte, Gründe, sechs Anleitungen), `regel/klaerungsdialog-ui.js` (fester Zahltag statt Datumsfeldern, Land-Rückfrage, Hinweise, Einstiege mit Bestand), `regel/sammelklaerung.js` (Sammelbeleg als klärbar, nur mit Funktion).
- `index.html` unverändert [Test gegen `phase1-merge`]; kein neues Modul, `loader.js` unverändert.
- Tests: `scripts/test-klaerung-p5a-app.mjs`, `scripts/test-klaerung-p5a-mutanten.mjs`, `scripts/lib/klaerung-p5a-fixtures.mjs`.

## Tests (Zahlen, rot getrennt)

**Teil 1.** Rot vor dem Bau: Worker `klaerung-p5a-worker.test.mjs` 24 Tests, 19 rot, 5 grün (die fünf halten Ablehnungen, die schon galten); App `test-klaerung-p5a-app.mjs` 17 Tests, 14 rot, 3 grün.

**Teil 2.** Rot vor dem Bau (eigene Commits): Worker `klaerung-p5a2-worker.test.mjs` (15 Tests) lief gar nicht (Import `KU_WARNUNG_BERICHT` fehlte), dazu die geänderten Datums- und Gebühren-Erwartungen in `klaerung-p5a-worker`; App `test-klaerung-p5a-app.mjs` von 17 auf 25 Tests: 11 rot, 14 grün. Danach alles grün.

**Jetzt:** Worker `klaerung-p5a-worker` 28, `klaerung-p5a2-worker` 15, DATEV `klaerung-p5a-datev` 3 (je beide Lesemodi), Mutationen `klaerung-p5a-mutanten` 36 (Gegenprobe plus 35 Mutanten, alle rot gemacht; neu u. a. Einzelbeleg-Suche, Wirksamkeit des Sammelbelegs, Zahlungsverweise speichern und entfernen, Doppelt-Marke, Gebühr-Whitelist, Gebühr-Status, Wirkdatum des Gegenbelegs, Warntext). App 25 Tests und 23 Mutanten (alle rot, in einer Kopie des Repos).

**Voller Lauf Worker, einmal am Ende** (`scripts/deploy-check.mjs`, das den Paritätswächter und `npm test` enthält): erster Lauf 2353 Tests, 3 rot. Die drei roten waren bestehende Bericht-Storno-Tests, die die Gegenprobe über einen verschobenen Leistungstag des Originals provozierten; das Paar bildet sich seit Teil 2 auch dann (Wirkdatum folgt dem Leistungstag), also provozieren sie die Gegenprobe jetzt über eine abweichende Summe (Test geändert, Verhalten bewusst, kein Rückschritt). Zweiter voller Lauf: `node --test test/*.test.mjs` 2353 Tests, 2353 grün, 0 rot; `DATEV_LESEMODUS=zeitraum` 174 Tests grün; `scripts/test-skripte.mjs` 18 ok; Paritätswächter Kern App/Worker byte-gleich; deploy-check OK. Die Basis `phase1-merge` habe ich nicht neu komplett gemessen.

**App (relevante Skripte, nach Teil 2):** `test-klaerung-p5a-app`, `test-klaerungsdialog-logik` (14), `-ui` (46), `-einstiege` (26), `test-regel-sammelklaerung`, `test-regel-loader`, `test-eb-loader`, `test-ec-loader`, `test-2b2-app-a1-loader`, `test-2b2-app-rueckfall`, `test-gui-lib`, `test-regel-r1-zustimmung-gate`, `test-fixz-layout`, `test-politur-a-layout`, `pruefe-kern-paritaet`, `pruefe-kern-reinheit`, `pruefe-testdateien`: alle Exit 0. Das bestehende P3-Mutationsskript (48 Mutanten) lief nur nach Teil 1 durch (alle rot), nicht nach Teil 2. Der volle Lauf aller mehreren hundert App-Skripte lief nicht.

**Tests Teil 3.** Rot zuerst (eigene Commits): Worker `klaerung-p5a3-worker.test.mjs` lief nicht (Import fehlte), App `test-klaerung-p5a-app.mjs` von 25 auf 30 Tests, 8 rot. Jetzt grün: Worker p5a3 15 Tests, Mutationen 47 (Gegenprobe plus 46 Mutanten, alle rot; neu M40 bis M50), App 30 Tests und 32 Mutanten (alle rot). Der erste volle Lauf hatte 3 rote Tests (`integr-2b2-rueckfall` byte-gleich bei Schalter aus, `tr-integration-schreibwege` Unteranfragen): Ursache war meine Änderung (Konfigurationszugriff auch für Belege ohne Plattform-Kennung, `plattform_ref_alt` ohne Schalter). Behoben: Die Prüfung und die zweite Referenz gelten nur mit Schalter und nur für Belege mit gültiger `plattform_ref`; ohne Schalter bleibt der Schreibweg byte-gleich (Test). Zweiter voller Lauf (`deploy-check`): 2379 von 2379 grün, DATEV-Lauf `zeitraum` 174 grün, `test-skripte` 18 ok, Paritätswächter OK, deploy-check OK. App relevante Skripte (17): alle Exit 0. Nicht gelaufen: voller Lauf aller App-Skripte und das P3-Mutationsskript. Folge der Einschränkung: Webhook-Belege ohne `plattform_ref` (zum Beispiel Testaufrufe, manche Wiederverkäufer) werden nicht gegen Sammelbelege geprüft.

## Zusammenspiel (geprüft)

| Thema | Ergebnis |
|---|---|
| Klären, dann Tag zurückziehen (`zurueckziehen`) | Gegenbeleg spiegelt 19/7 %; der Kern bildet das Paar (`berichtStornoPaarIds`), keine Wirkung in Kz 81/86 und EÜR; Gesamtauswertung (Dashboard, USt-VA, EÜR, Hinweise, Warnungen) gleich der Auswertung ohne Import [Test, auch Kleinunternehmer] |
| Erst zurückziehen, dann klären | abgelehnt (`bericht_zurueckgezogen`), auch wenn nur der Protokollvermerk oder nur der Gegenbeleg vorhanden ist [Test] |
| Klärung zurücknehmen nach dem Rückzug | abgelehnt, nichts geändert [Test]; vor dem Rückzug: Rücknahme stellt den Beleg wieder her (gleiche Felder) und der Rückzug geht danach wie vorher [Test] |
| `gegenprobeRueckzug` | geklärter Beleg mit Gegenbeleg: 0 Wirkungen übrig; derselbe Beleg mit anderem Leistungstag: Wirkungen bleiben übrig (Beweis für den festen Zahltag) [Test] |
| M1-Abfrage „hängende Korrektur“ | Korrektur der App auf den Sammelbeleg: Klärung und Rücknahme abgelehnt (`bericht_korrektur_vorhanden`); nach der Klärung blockiert sie den Rückzug wie bisher (`korrektur_vorhanden`), nichts geschrieben [Test] |
| Teil 2: freier Leistungstag | Leistungstag im Vorquartal mit Bestätigung: Kz 81 im Q3, Rückzug hebt das Paar auf (Auswertung gleich ohne Import); Festschreibung Q3 sperrt Klärung, nach der Klärung den Rückzug (Zeitraum des Originals) [Test] |
| Teil 2: Doppelzählung | Einzelbeleg schon da: Klärung abgelehnt; Webhook später: markiert und offen; nach Rücknahme, Rückzug, gelöscht oder ohne Schalter normal gezählt; markierter Beleg klärbar erst, wenn der Sammelbeleg nicht mehr wirkt [Test] |
| Teil 2: Gebührenbeleg | 19 % und steuerfrei: Kern-Fall, Vorsteuer Kz 66, Rücknahme, Rückzug (Auswertung gleich ohne Import), DATEV beide Lesemodi [Test] |
| Voranmeldung / EÜR | Kz 81: 20,00 € netto, 3,80 € Steuer; Kz 86: 10,00 € / 0,70 €; EÜR Kz 112: 30,00 €, Kz 140: 4,50 € im 4. Quartal 2026 (Beispiel 23,80 € + 10,70 €) [Test] |
| DATEV | zwei Zeilen (23,80 und 10,70) mit gleicher Belegnummer, keine Warnung zu Steuersätzen; nach Klärung plus Rückzug gleicher Stapel wie ohne Import; beide Lesemodi (voll, zeitraum) [Test] |
| Bericht-Deckung / erneuter Import | derselbe Import erneut ändert den geklärten Beleg nicht [Test]. Siehe unten: später eintreffende Webhook-Belege werden nicht gegen den Sammelbeleg abgeglichen |
| Festschreibung | neue Festschreibung des Quartals, alter Monatsabschluss und zusätzliche Sperre am Beleg sperren Klärung (Vorschau meldet es schon) und Rücknahme [Test] |
| Idempotenz, `update_time`, Besitz, Schalter | gleiche `anfrage_id` = `bereits_geklaert` mit einem Commit; falsche `update_time` = `beleg_geaendert`; fremder Beleg 404; Schalter aus 503; unbestätigtes Profil 409 [Test] |
| Echtheit | falsche Signatur, geänderter `bericht`, Beleg nicht im Protokoll, geänderte oder neu signierte Pakete mit anderer Summe oder Zeilenzahl, falsche Paketsignatur, fehlendes Paket, fehlender Schlüssel (503): nichts geschrieben [Test] |

## Kundenwirkung (Texte)

Nur wirksam, wenn beide Schalter an sind: `klaerungsdialog` (Standard aus, App und Worker) und ein Bericht-Import, der überhaupt Sammelbelege erzeugt (`bericht_import`, Standard aus). Alle Texte stehen in `regel/klaerungsdialog-texte.js` (App), du-Form, Wortregeln per Test (kein „Steuerberater“, „korrekt“, „geprüft“, keine Sie-Form, keine Codes). Wichtige neue Texte:

- Einleitung: „Dieser Beleg fasst Zahlungen aus deinem Plattform-Bericht zusammen, zu denen Kontolux keinen Verkauf aus der Verbindung zur Plattform (Webhook) kannte. Solange der Steuersatz offen ist, zählt der Beleg nicht in der Umsatzsteuer-Voranmeldung. … Stehen zu diesen Zahlungen schon einzelne Belege in Kontolux (zum Beispiel über die Verbindung zur Plattform), klärt Kontolux den Beleg nicht, damit nichts doppelt zählt.“
- Datum: „Alle Zahlungen dieses Belegs stammen vom 14.10.2026. Ohne andere Angabe gilt dieser Tag als Leistungstag. Lag die Leistung in einem anderen Monat, trag den Leistungstag unten ein; liegt er in einem anderen Voranmeldungszeitraum, fragt Kontolux noch einmal nach.“
- Gebühren: „Was steht auf den Gebührenrechnungen deines Anbieters?“ mit vier Wahlen (deutsche Umsatzsteuer 19 %, steuerfrei laut Anbieter, Reverse Charge, weiß nicht).
- Warntext Berichtszahlungen: „ACHTUNG: Hat ein Kunde bei einer dieser Zahlungen Umsatzsteuer gezahlt, schuldest du diese als Kleinunternehmer eventuell nach § 14c UStG (Stand 01.12.2026) … Bitte stelle die Steuer bei der Plattform ab.“
- Rückfrage Land: „Im Bericht steht nicht, aus welchem Land deine Kunden bezahlt haben. Kontolux rechnet diese Zahlungen deshalb mit deutscher Umsatzsteuer. Bitte bestätige, dass das für diese Zahlungen gilt …“
- Ergebnis: „Der Sammelbeleg bleibt Teil deines Bericht-Imports (fest) und lässt sich nur dort zurücknehmen, als ganzer Tag. Die Klärung kannst du hier zurücknehmen, solange der Tag nicht zurückgezogen ist.“
- Anleitungen mit nächstem Schritt: Ausland, 16/5-%-Tag, Tag zurückgezogen, Korrektur vorhanden, nicht prüfbar, Einzelbelege vorhanden, möglicherweise doppelt, Gebühr mit Reverse Charge, Gebühr „weiß nicht“, Gebühr im Kleinunternehmer-Konto. Sie nennen den Rückzug im Bericht-Import „sobald diese Funktion in deinem Konto freigeschaltet ist“: Die Oberfläche dafür baut parallel B15, hier ist sie noch nicht da, deshalb steht der Vorbehalt im Text.
- Fenster „Beleg bearbeiten“ und Sammelklärung: eigene Hinweise mit Knopf zum Dialog.

Die Texte sind nicht von Opus oder Jona gelesen. Rechtsstände in den Texten: Stand 01.12.2026 (16/5 % im 2. Halbjahr 2020; § 14c-Text des Workers Stand 30.11.2026) [nicht geprüft an Primärquellen].

## Was NICHT geprüft ist

- **Kein Browser, kein echter Worker, kein echtes Firestore.** App nur in jsdom mit echtem Kern und einer Attrappe des Workers (nach Vertrag Abschnitt 17); Worker nur gegen den In-Memory-Firestore. Layout, Handy-Breite, Tastatur und Fokus des neuen Dialogschritts „Land“ und des Knopfs „Lag eine Leistung in einem anderen Monat?“ nicht im Browser gesehen (der Dialograhmen ist der geprüfte aus P3).
- Firestore-Regeln nur gelesen, Emulator nicht gelaufen.
- Echte Berichtsdateien und echte Pakete aus der Produktion (alle Berichte nennen sie als offen); die Tests bauen den Sammelbeleg über den echten Import-Weg `regelPlattformbericht`, nicht aus echten Plattformdateien.
- Produktionswerte der Schalter (`klaerungsdialog`, `bericht_import`, Kern-Modus) und das Secret `PLATTFORMBERICHT_HMAC_KEY` im Worker (ohne ihn: 503 `PLATTFORM_SCHLUESSEL_FEHLT`, fail-closed).
- Kein Opus-Review der Texte und der Prüfung.
- Der volle Lauf der gesamten App-Skripte (mehrere hundert) lief nicht; es liefen die für diesen Bau relevanten (siehe Tests).

## Offene Punkte, jeder mit Ausweg und Aufwand

Nach Teil 2 bleibt nichts als Sackgasse offen; was nicht gebaut ist, hat einen Zwischenweg im Dialog:

1. **Satz je Zahlung statt Summen je Satz (Komfort).** Heute trägt der Nutzer die Beträge je Satz für den ganzen Tag ein (Summen aus dem Bericht). Zwischenweg: das funktioniert vollständig, nur eine Rechnung aus dem Bericht ist nötig. Ausbau: Liste der Zahlungen im Dialog (Paketzeilen, in der App lesbar) mit Satzwahl je Zeile, Summen automatisch: etwa 1 bis 1,5 PT, nur App.
2. **Mehrere Tage mit gleichem Satz, eine Bestätigung (Komfort).** Heute ein Dialog je Tag. Zwischenweg: jeder Tag lässt sich einzeln in wenigen Klicks klären. Ausbau: App-Schleife über `beleg_klaeren` je Beleg mit einer gemeinsamen Bestätigung, Worker unverändert (7 Anfragen je Beleg): etwa 1,5 PT.
3. **Ausland, Drittland, Firmenkunden, 16/5 %-Tage:** bleiben offen mit Anleitung (Einzelerfassung plus Rückzug). Kern-Fälle sind Phase 2 / Projekt P7.
4. **Fremdwährung, ZUSATZBETRAG, MOEGLICHERWEISE_GEDECKT u. a. (Prüfen-Zeilen des Imports):** nicht Teil von P5a, Weg ist P5b (`zeile_entscheiden`, 5 bis 8 PT laut Konzept).
5. **Gebühren mit Reverse Charge und Gebühren im Kleinunternehmer-Konto:** Anleitung (Tag zurückziehen, Steuerart in den Einstellungen setzen, neu importieren). Ein Direktweg bräuchte die Kern-Optionen `rc_eingang` und die Kleinunternehmer-Sperren des Imports im Klärweg: etwa 1,5 PT plus Opus-Lesung.
6. **Rückzug-Oberfläche in der App fehlt noch** (B15 parallel). Die Anleitungen verweisen mit Vorbehalt darauf. Der Worker-Rückzug ist getestet.
7. **Restrisiken der Doppelzählung (nach Teil 3):** (a) Webhook-Belege mit Zahltag mehr als einen Tag vom Berichtstag entfernt werden bei der Suche vor der Klärung nicht gesehen (die Prüfung nach der Klärung ist davon unabhängig). (b) Das Netz über Tag und Betrag fängt nur Beträge in EUR am selben Tag; bei Fremdwährung oder Teilzahlungen greift es nicht. (c) Die Referenzen je Plattform sind aus dem Code gelesen, nicht an echten Berichtsdateien geprüft. (d) Die Konfiguration wird 30 Sekunden gemerkt; ein Konfigurationsfehler lässt sich von „Schalter aus“ nicht unterscheiden (dann wird normal gezählt). (e) Mehraufwand bei eingeschaltetem Schalter je Webhook-Einnahme: bis zu drei Abfragen (nur Einnahmen, nicht Erstattungen), gemessen im Test-Firestore, nicht im Betrieb.
8. **Rechtsaussagen in den Texten:** nicht von Opus oder dir gelesen (Stand 01.12.2026).
9. **Merge:** Konflikte möglich in `regel/klaerungsdialog-*.js`, `regel/sammelklaerung.js`, `worker.js` (eine Einhängestelle in `writeBelegAsAdmin` plus Import) und `regel/plattformbericht-aktionen.js` (`stornoSteuer`), falls B15 oder die Testumgebung dieselben Stellen anfassen; `index.html` unverändert.

## Browser-Gate (vor dem Einschalten; Worker `klaerungsdialog` und `bericht_import` an, App-Schalter `klaerungsdialog` an, Testkonto)

1. Schalter aus: Belegarchiv, Sammelklärung und Fenster wie vorher; Netzwerk-Reiter ohne `/migration`.
2. Testbericht mit zwei Zahlungen ohne Webhook-Beleg importieren (Land DE und ein Tag ohne Land): Sammelbeleg erscheint, Zeile mit „Beleg klären“, Dialog mit festem Tag, Beträge je Satz, Vorschau (Zahl der Zahlungen), Rückfrage Land beim Tag ohne Land, (j/n), Ergebnis. Auf 375 px, 768, 1280; Tab/Escape/Fokus.
3. Danach Voranmeldung (Kz 81/86), EÜR, DATEV-Export (zwei Zeilen); Fenster „Beleg bearbeiten“ gesperrt.
4. Rücknahme; Rückzug des Tages nach Klärung (Gesamtwerte wie ohne Import); Klären nach Rückzug (Anleitung statt Sackgasse).
5. Kleinunternehmer-Konto: Warnung § 14c. Zahlung aus dem Ausland im Bericht: Anleitung.
6. Texte von Opus (Laien) lesen lassen.
7. Teil 2: Leistungstag im Vormonat eintragen (Rückfrage zum Zeitraum), Voranmeldung im Vorquartal, Rückzug des Tages. Einzelbeleg aus der Plattform-Verbindung zu einer Zahlung des Berichts anlegen, dann Klären (Anleitung „Zu den Zahlungen gibt es schon einzelne Belege“). Nach der Klärung ein Webhook-Ereignis zu einer Zahlung des Sammelbelegs senden: Beleg erscheint offen mit „Möglicherweise doppelt“, Anleitung, löschen oder Klärung zurücknehmen und den Beleg klären. Gebührenbeleg mit Steuerart UNKLAR: 19 %, steuerfrei, Reverse Charge (Anleitung), Rücknahme; Voranmeldung Kz 66 und DATEV.
