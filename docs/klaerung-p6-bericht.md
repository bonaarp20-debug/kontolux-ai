# Klärungsweg P6: Fremdwährung (Bericht)

Stand 02.12.2026. Zweig `klaerung-p6` in beiden Repos (Worktree `~/Desktop/worktrees/p6-wt`), Basis `phase1-merge` (am Ende nachgezogen, siehe 6). Nichts deployt, gepusht oder getaggt. Konzept: `docs/klaerung-p6-konzept.md`. Kontolux bleibt Rechenhilfe; Rechtsaussagen nur aus J3 (§ 16 Abs. 6 UStG, UStAE 16.4) und Y (Managed Markets), nicht selbst an Primärquellen geprüft.

## 1. Was gebaut ist

**Worker** (`regel/fremd-klaeren.js`, zwei Zeilen in `worker.js`, Audit-Aktionen in `regel/audit.js`, Schalter in `regel/gemeinsam.js`)

- `POST /migration { aktion: 'beleg_fremd_klaeren' }` mit Vorschau (`modus: 'vorschau'`) und Buchen, Rücknahme `beleg_fremd_klaerung_zuruecknehmen`. Ein Schreibvorgang mit `updateTime`-Vorbedingung samt Audit (nur IDs und Zähler).
- **F1 Mischsatz in Fremdwährung:** Beträge je Satz in der Fremdwährung (Summe auf den kleinsten Betrag), Euro je Position nach dem Monatskurs (Kern `fremdUmrechnen`), Kern-Beleg mit Positionen je Satz und einer Zahlung über den Euro-Betrag, `fremd` endgültig mit `positionen`. Der Kern rechnet ohne Änderung (Kz 81/86, EÜR, Kursdifferenz Kz 183/103).
- **F2 Kurs fehlt:** Steht der Monat in der Tabelle, gilt er (Z3); bei `vorlaeufig_kurs_fehlt` antwortet die Aktion dann `kurs_automatisch` (der Tageslauf trägt nach). Fehlt der Monat: Rückfrage `kurs_eingabe_noetig` mit Kursmonat und Vergleichswerten (Vormonat, Folgemonat aus der Tabelle, Kurs aus der Euro-Gutschrift der Plattform), eigener Kurs nur für beendete Monate (`kurs_monat_offen`), dreifache Bestätigung (Kurs, „aus der BMF-Veröffentlichung, nicht Tageskurs“, über 5 % oder ohne Vergleichswert zusätzlich, Z1). Gespeichert als `kurs_beleg { quelle: 'nutzer', eingegeben_am }`, Buchungstext „von dir eingetragen“.
- **F7 Altbelege ohne `fremd`:** Feld aus Hinweistext und Betrag nachgebildet (beide müssen passen, Währung auf der BMF-Liste, signierte Plattformwährung darf nicht widersprechen), dann wie F1 (Beträge je Satz Pflicht). Marke `fremd.nachgebildet: true`; die Rücknahme entfernt das Feld wieder.
- **Kleinunternehmer:** A_KU ohne Satzaufteilung; bei Mischsatz (Plattform hat Steuer berechnet) nur mit Bestätigung der § 14c-Warnung (Frage F2 an Jona).
- **Vorbelegung aus Plattformdaten** (nur mit gültiger Signatur, nur wenn belastbar): Positionen in der Fremdwährung mit Summe gleich Kundenbetrag direkt; Positionen in Shop-Euro mit Summe gleich Euro-Gutschrift anteilig auf den Kundenbetrag (größter Rest). Weniger 19 % als die Plattform meldet: Pflichtbestätigung. Ungültige Signatur: nur Nutzerwerte mit Bestätigung.
- **Rechenhilfe** `fremdEuroBerechnen` (rein): je Position gerundet, Summe der Positionen, JPY ohne Nachkommastellen, nie Währungen ohne BMF-Kurs, RUB, drei Nachkommastellen.
- **Sperren:** Schalter `klaerung_fremd` (Standard aus) plus `klaerungsdialog` plus Kern-Option `fremdwaehrung` des Kontos (Schalter und Zustimmung); `kern_max` aus = aus; fehlt eines: 503, nichts geschrieben. Ausschlüsse mit Grund: Managed Markets, OSS-Weg, nicht unterstützte oder ausgesetzte Währung, Ausland, USt-IdNr., channel_liable, Erstattung, gelöscht, gesperrt, keine Einnahme, Wiederverkäufer, möglicherweise doppelt; Festschreibung neu und alt; Datum in anderem Voranmeldungszeitraum nur mit Bestätigung; Gegenprobe Drift-Wächter und `alleWirkungen` mit Option `fremdwaehrung` (der Kern darf den Beleg nicht ausschließen).
- **Rücknahme:** stellt Altfelder, `fremd`, Steuerteil und Schema genau her (Test: Dokument gleich dem Ausgangsstand); nicht nach Bearbeitung (`legacy_hash` und Kurs/Monat am Feld `fremd`), nicht in festgeschriebenen Zeiträumen, nicht bei verknüpfter Erstattung; prüft die Schalter nicht.
- **Kontenliste:** `klaerung_fremd` in `FEATURES_KLAERUNG` (damit in `FEATURES_KONTEN_NAMEN`, `/admin/features` nimmt ihn an) und in `KERN_ABHAENGIG`.

**App** (`regel/klaerungsdialog-fremdwaehrung-logik.js`, `-texte.js`, `-ui.js`; Einbau in `regel/klaerungsdialog-ui.js`, `regel/bericht-import-zeilen-ui.js`, Lader)

- Dialog „Fremdwährung klären“: Fremdbeträge je Satz mit Restanzeige, Datum, Kursfeld nur wenn der Worker ihn verlangt (mit Monat und Vergleichswerten), Euro-Tabelle mit Kurs, Monat, Gutschrift und Kursdifferenz, Rückfragen je Pflichtbestätigung mit zwei gleich gestalteten Schaltflächen, (j/n) mit Bestätigung von Währung, Monat und Kurs, Ergebnis mit Rücknahme. Escape und Klick daneben senden nichts.
- **Anleitungen statt Sackgasse** mit umsetzbarem nächsten Schritt: Währung ohne Monatskurs (F3), Managed Markets (F4), OSS, Kurs kommt automatisch, Monat noch offen, Ausland, Erstattung, doppelt, Satzliste, Status, sonst (siehe 3).
- Einbau „Beleg klären“: Bei den Anleitungsfällen `fremdwaehrung`, `fremdwaehrung_mischsatz` und `channel_liable` (mit Feld `fremd`) zusätzlich „Beträge in Euro umrechnen“ bzw. „Nächste Schritte bei Fremdwährung“; Belegzeile eines so umgerechneten Belegs bekommt „Klärung zurücknehmen“. Beides nur mit Schalter.
- **Rechenhilfe** „Fremdwährung in Euro“ (Kurs über `POST /ust-kurs` oder von Hand; Ergebnis zum Abschreiben, bucht nie) und Einbau in die Bericht-Oberfläche (P5b „Zeile entscheiden“, Prüfen-Code `FREMDWAEHRUNG`): Knopf „In Euro umrechnen (Rechenhilfe)“, Text mit Monatskurs statt „Kurs des Zahltags“, Escape schließt zuerst die Rechenhilfe. Nur mit Schalter.
- Lader: `klaerung_fremd` mit Bereitschaft, `STANDARD_AUS`, Modul registriert, Kontenliste (`FEATURES_KONTEN`, jetzt exportiert), keine eigene AGB-Bindung (die trägt `fremdwaehrung`).

**Schalter aus:** Worker-Aktion 503 ohne Lesen außer Konfiguration und ohne Schreiben; alle anderen Pfade unverändert (Rückfalltests `integr-2b2-rueckfall*` grün). App: kein DOM, kein Netzaufruf; Dialog „Beleg klären“ zeigt dieselben Schaltflächen wie vorher (Test), Bericht-Zeile denselben Kasten (Test gegen `wegText`).

## 2. Entscheidungen

Z1 (5 % und Zusatzbestätigung), Z2 (Euro-Betrag der Plattform nie Buchungsgrundlage, nur Kontrollzahl) und Z3 (eigener Kurs nur für beendete Monate, Tabelle hat Vorrang) wie im Konzept vorgeschlagen umgesetzt.

## 3. „Von Hand mit Kurs buchen“ im Beleg-Formular: Prüfung

Das Beleg-Formular v2 kennt **keine Fremdwährung** (kein Kursfeld, kein `fremd`; `waehrung` steht nur in der Schlüsselliste der Kassenausgabe). Der Weg geht so **nicht**. Er geht als **Euro-Beleg**: Das Formular nimmt bei Einnahmen mit inländischem Steuerfall mehrere Positionen mit 19 % und 7 % in Euro (bis 200 Positionen). Deshalb lautet der Ausweg jetzt überall: Euro-Beträge mit der Rechenhilfe (Monatskurs) ermitteln, im Beleg-Formular als Euro-Einnahme je Satz anlegen, Währung, Fremdbetrag und Kurs in den Buchungstext, danach bei Webhook-Belegen den Plattformbeleg im Belegarchiv löschen (weiche Löschung, nichts zählt doppelt) bzw. bei der Berichtszeile „Die Zahlung ist schon gebucht“ wählen.

**F3/F4 (Kern-Grenze), Anleitung mit nächstem Schritt:**
- F3 Währung ohne Monatskurs: Hinweis auf § 16 Abs. 6 Satz 3 UStG (Tageskurs nur mit Gestattung, Nachweis Bankmitteilung oder Kurszettel, J3); Schritte: mit dem Finanzamt den Kurs klären und Nachweis aufheben, Euro-Einnahme im Beleg-Formular anlegen, Plattformbeleg löschen.
- F4 Managed Markets: Vertragspartner ist Global-e (Text aus Y); Schritte: Abrechnung in Shopify öffnen, Erfassung des Verkaufs an Global-e klären (Kontolux rechnet das nicht), dann Beleg in Euro mit dem geltenden Steuerfall anlegen und Plattformbeleg löschen.

## 4. Tests

- **Rot zuerst** (eigene Commits): Worker `test/klaerung-p6-fremd.test.mjs` (0153d4d), App `scripts/test-klaerung-p6-app.mjs` (bc64e5a).
- **Worker:** `klaerung-p6-fremd` 24 Tests grün (Rechenhilfe, Kursvergleich, Vorbelegung, F7, Schalter und Kontenliste, Router, F1 Vorschau und Buchen mit Kern-Wirkungen Kz 81/86/EÜR/Kursdifferenz, Eingaben, Idempotenz, F2 samt Sperren Z1/Z3, Kleinunternehmer, Grenzen, Festschreibung, Datum, Vorbelegung/Signatur, F7, Rücknahme). Mutationsproben `klaerung-p6-mutanten`: Gegenprobe plus 21 Mutanten, alle rot.
- **App:** `test-klaerung-p6-app` 19 Tests grün (Logik, Parität mit dem Worker: Währungsliste, Schwelle, Rechenhilfe, Vorbelegung, Warntext; Wortregeln; Dialog F1, F2, Kleinunternehmer, Anleitungen, Escape, Injektion; Rechenhilfe; Einbau „Beleg klären“, Belegzeile, Bericht-Zeile; Lader). Mutationsproben `test-klaerung-p6-mutanten`: Gegenprobe plus 24 Mutanten, alle rot.
- **Voller Lauf Worker** (einmal am Ende, nach dem Merge, `scripts/deploy-check.mjs`, kein Deploy): `node --test test/*.test.mjs` 2567 von 2567 grün, DATEV-Lesemodus `zeitraum` 179 grün, `test-skripte` 18 ok, Paritätswächter Kern App/Worker OK.
- **Voller Lauf App** (alle 407 `scripts/test-*.mjs` einzeln, 300 s je Skript): 384 Exit 0. Ein roter Test war meiner (`test-regel-r1-zustimmung-gate`, Liste der Standard-aus-Funktionen ohne `klaerung_fremd`), behoben und grün. Die übrigen 22: Emulator- bzw. Netzskripte (Firestore-/Storage-Regeln, Bughunt, `fixzd`, `politur-a`: „fetch failed“), `tr-quellen-tabellen`, `tr-quellen-vorschau`, `tr-luecken-abdeckung` und `klaerungsdialog-mutanten` (5 veraltete Anker M25, M27, M35, M38, M45) sind auf der Basis `phase1-merge` gleich rot (gegen eine ausgepackte Kopie geprüft); `tr-ustva-mutation` und `bughunt-server` liefen in die Zeitgrenze. `klaerung-p5b-mutanten` (Zeitgrenze im Gesamtlauf) einzeln: Anker B15 nach meinem Escape-Vorrang nachgezogen, sonst alle rot; `p5b-einbau-mutanten` alle rot.
- Rückfall: `integr-2b2-rueckfall*` (Worker, byte-gleich mit Schaltern aus) und `test-2b2-app-rueckfall` grün; listenbasierte Tests (`integr-s3-b9-schalter`, `test-eb-loader`, `test-2b2-app-rueckfall`, `test-gui-lib`, Seed) additiv um `klaerung_fremd` ergänzt.

## 5. Offen, mit Aufwand

1. **P5b-Grundtext `FREMDWAEHRUNG` ist falsch** (`regel/bericht-import-zeilen-texte.js` AUSWEG_TEXT, aus `phase1-merge`): „Erfasse sie im Beleg-Formular mit Fremdwährung und dem Kurs des Zahltags“. Das Formular hat keine Fremdwährung, und ein Tageskurs gilt nur mit Gestattung (§ 16 Abs. 6 S. 3 UStG, J3). Mit `klaerung_fremd` an ersetze ich ihn (Monatskurs plus Rechenhilfe); ohne Schalter bleibt er wegen der Regel „Schalter aus = byte-gleich“ stehen. Fix ohne Schalter: eine Textzeile, 0,1 PT, kundenwirksam (Gegenlesung). Frage 1.
2. **Kursmonat ändert sich nach der Klärung** (zum Beispiel Profil von Soll auf Ist): Bei Mischsatz-Belegen rechnet der Kursnachtrag nicht nach (Satz je Position, `satz_offen`), der Kern schließt den Beleg mit `W_KURS_MONAT_ABWEICHEND` aus. Ausweg heute: Umrechnung zurücknehmen und neu klären (geht, weil sich die Altfelder nicht ändern). Kursnachtrag positionsfähig machen: 0,25 PT.
3. **Sammelklärung** zeigt bei Fremdwährungs-Mischsatz weiter „Bitte prüfe den Beleg selbst“ ohne Knopf; der Weg geht über die Belegzeile („Wie geht es weiter?“ → „Beträge in Euro umrechnen“). Knopf in der Sammelklärung: 0,25 PT.
4. **Fenster „Beleg bearbeiten“** sperrt Satz und Netto bei umgerechneten Einzelsatz-Belegen nicht (Mischsatz ist über die bestehende Sperre gesperrt). Eine Änderung dort bricht den Wächter; der Kern schließt den Beleg dann aus (wie heute nach dem Kursnachtrag). Sperre ergänzen: 0,25 PT.
5. Kern -30 (unverändert): Gestattung Tages-/Vormonatskurs, Währungen ohne BMF-Kurs und drei Nachkommastellen, Managed Markets als Steuerfall, Erstattungen zu Mischsatz-Originalen in Fremdwährung, 0 %/16-5 %. Bis dahin Anleitung mit nächstem Schritt (Abschnitt 3).
6. Technisch: In beiden Worktrees liegt ein Symlink `node_modules` auf die vorhandenen Ordner im Haupt-Repo (nicht eingecheckt, nichts installiert).

## 6. Merge `phase1-merge`

`git merge phase1-merge` in beiden Repos am Ende (Worker d413d47 ohne Konflikt; App 45ac392 mit zwei Konflikten in `regel/loader.js` und `scripts/test-eb-loader.mjs`, additiv gelöst: `bericht_buchen`/`bericht_zeilen_entscheiden` und `klaerung_fremd` nebeneinander). Danach Einbau der Rechenhilfe in `regel/bericht-import-zeilen-ui.js` (73779a7).

## 7. Fragen an Jona

1. Den falschen P5b-Text „Kurs des Zahltags“ auch ohne Schalter korrigieren (Vorschlag ja, mit Opus-Gegenlesung)?
2. Kleinunternehmer mit Mischsatz-Beleg in Fremdwährung: gebaut als A_KU mit Pflichtbestätigung der § 14c-Warnung (das Konzept nannte KU nur beim Einzelsatz). So lassen?
3. Anleitung F3 „Klär mit deinem Finanzamt, welcher Kurs gelten soll“ und F4 „Klär, wie der Verkauf an Global-e zu erfassen ist“: Wortlaut so in Ordnung?
4. Vor dem Einschalten: Opus-Gegenlesung (Kundenwirkung) und Browser-Gate; Schalter `klaerung_fremd` erst mit Kontenliste (Testkonto).

## 8. Fixrunde nach der Gegenlesung BT (02.12.2026)

Grundlage: `Kontolux/docs/integrationen-analyse/BT-gegenlesung-p6.md`. Je Muss zuerst roter Test (eigene Commits: Worker 05277b0, App dae921b), dann Fix.

| Fund | Fix | Belege |
|---|---|---|
| M1 Rechenhilfe mit altem Kurs | Wechsel von Währung oder Monat leert Kurs, Status und Ergebnis; Tabellenkurs gilt nur für die Währung und den Monat, für die er geholt wurde (sonst „von dir eingetragen“); Ergebnis nennt Monat und Quelle; keine stille USD-Vorbelegung, Währung ohne Monatskurs zeigt die Anleitung F3 | App-Test M1 (USD→JPY ergibt 61,18 € statt 8.926,98 €), Mutanten M1a-c |
| M2 DATEV ohne Kursdifferenz bei Mischsatz | Kursdifferenz-Zeile auch im Mischsatz-Zweig (`worker.js`) | `test/klaerung-p6-datev.test.mjs` beide Lesemodi (Regel Mischsatz 31,87/21,25 plus 2,12 auf 2150; Einzelsatz; Kleinunternehmer; nach Rücknahme nicht im Stapel), in `package.json` für `zeitraum` eingetragen, Mutante |
| M3 Sackgasse `kurs_automatisch` | nur ohne eigene Beträge und nur wenn der Kursnachtrag diesen Beleg wirklich umrechnet (`nachtragWuerdeSchreiben`, rein); sonst Klärung mit dem Tabellenkurs (Z3 bleibt) | Tests: Shop-Satz „keine“, falscher Shop-Satz 7 %, Kleinunternehmer mit Shop-Satz 19 %; 3 Mutanten |
| M4 Bearbeiten nimmt still aus der Voranmeldung | Fenster „Beleg bearbeiten“ sperrt bei `fremd.status endgueltig` Satz, Netto und Kategorie (nur mit Schalter); P6-Beleg: Knopf „Umrechnung zurücknehmen“, Nachtrag-Beleg: Weg über Beleg-Formular; Text `beleg_veraendert` mit Weg | App-Test M4, Mutanten M4a/b |
| S1 Rücknahme vertraut gefälschter Marke | `vorher_steuer` mit `wirkungslos`/`gesperrt` oder ohne Steuerfall: `marke_ungueltig`, auch in P2 (`beleg-klaeren.js`) | Test beide Aktionen, 2 Mutanten |
| S2 eigener Kurs nie gegen die Tabelle | Tageslauf vergleicht P6-Belege mit `kurs_beleg.quelle nutzer`, sobald der Monat in der Tabelle steht; Abweichung = Klärliste `nutzerkurs_abweichend`, kein Überschreiben | Test, Mutante |
| S3 channel_liable | eigene Anleitung „Plattform schuldet die Umsatzsteuer“, Erkennung vor der Eingabe | Test, Mutante |
| S4 Ablehnungen ohne Weg | `GESPERRT` zeigt den Text zum Grund (Festschreibung aufheben); `erstattung_verknuepft`, `marke_ungueltig`, `beleg_veraendert` mit nächstem Schritt | Test, Mutante |
| S5 unlesbarer Betrag | eigene Anleitung `betrag_unlesbar` (Rechenhilfe, Beleg-Formular, Plattformbeleg löschen) | Test, Mutante |
| S6 Kursmonat ändert sich | Tageslauf rechnet P6-Belege nie still neu: Klärliste `kurs_monat_geaendert`; Klären und Rücknahme löschen den Klärlisten-Eintrag; App: Belegzeile „Umrechnung prüfen“, Dialog nennt Grund und Weg | Tests Worker und App, Mutanten |
| Hinweise | H1a Werktag-Aussage entfernt; H1c § 14c-Warnung an den Steuerausweis auf der Rechnung geknüpft (App und Worker gleich); H2 Anzahlung im Datumshinweis; H3 Kehrwert in der Rückfrage; H4 `update_time` der Vorschau geht beim Buchen mit; H6 „warte, bis er veröffentlicht ist“; H9 Kommentar im Lader | Tests |

Offen aus den Hinweisen: H1b (Quelle für „Tageskurs nur mit Gestattung“ bei Währungen ohne BMF-Kurs liegt nur in J3), H4 Teil 2 (5-%-Bestätigung als Kurstext statt Wahrheitswert, Vertragsänderung), H5 (Rücknahme verwirft spätere Notizen; `fremd.positionen` nicht hashgeschützt), H7 (Monat aus der Berichtszeile ist der Zahltag; Soll-Nutzer stellen um, der Text sagt es), H8, H10 (Erstattung zu umgerechnetem Mischsatz-Original: Kern -30).

**Tests der Fixrunde (nur betroffene, kein voller Lauf, wie vereinbart):** Worker `klaerung-p6-fremd` 24, `klaerung-p6-fix` 6, `klaerung-p6-datev` 3 (beide Lesemodi), Mutationen 30 (Gegenprobe plus 29, alle rot; Zeitgrenze je Lauf); dazu `klaerung-p2-aktion`, `klaerung-p5a*-worker`, `integr-2b2-fremd/-kurse/-datev/-rueckfall`, `klaerung-p2-datev` grün. App `test-klaerung-p6-app` 24, Mutationen alle rot (32 Mutanten); `klaerungsdialog-ui/-einstiege/-logik`, `klaerung-p5a-app`, `klaerung-p5b-app`, `p5b-einbau`, `regel-sammelklaerung`, `eb-loader` grün.

**Merge und volle Läufe:** App-Stand `phase1-merge` 74a0ca1 gemergt (381d8e0, ohne Konflikt), Worker e782cdf war schon enthalten. Die 5 veralteten Anker in `test-klaerungsdialog-mutanten` (M25, M27, M35, M38, M45) sind nachgezogen (c6dd087, gleiche Prüfaussage, alle rot). Der zweite volle App-Lauf wurde wegen der Fixrunde abgebrochen (380 von 409 Skripten gelaufen: rot nur Emulator-, Netz- und Umgebungsskripte wie auf der Basis, `test-bughunt-landing` braucht `KontoluxLanding` neben dem Worktree). Der gemeinsame volle Lauf folgt nach dem Merge in `phase1-merge`.
