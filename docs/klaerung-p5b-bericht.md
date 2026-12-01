# Klärungsweg P5b: Bericht, Entscheidung je Zeile (Bericht)

Stand 01.12.2026. Zweig `klaerung-p5b` in beiden Repos, aufgebaut auf `phase1-merge` (Worker `1f77a53`, App `1c92d83`). Worktrees `/Users/jona/Desktop/worktrees/p5b-wt/KontoluxWorker` und `.../Kontolux`. Nichts deployt, nichts gepusht, keine Produktionsaufrufe. Der Steuerkern ist in beiden Repos unverändert. Alles hinter dem neuen Schalter `bericht_zeilen_entscheiden` (Standard aus). Konzept: `docs/klaerung-p5b-konzept.md`, Vertrag: `docs/plattformbericht-vertrag-v7.md` (beide Repos). Das ist eine Rechenhilfe, keine Steuer- oder Rechtsberatung.

Kennzeichnung: **[Test]** getestet, **[gelesen]** nur gelesen, **[nicht geprüft]**.

## 1. Ergebnis in Kürze

- **Umfang:** Der sichere Kern ist gebaut und getestet (Worker vollständig, App Logik, Texte und Dialog). **Nicht gebaut:** der Einbau in die B15-Dateien (nach dem Merge von B15), die Einzelrücknahme einer Zeile, Zusatzbetrag als eigene Position, Fremdwährung mit Kurs, Ausland/§ 4/Kz 69 (Ausweg-Pakete, Abschnitt 6). Der Aufwand für P5b liegt insgesamt bei etwa 7,5 bis 8 PT (oberer Rand der Schätzung); dieses Paket enthält den Teil, der ohne B15 fertig wird (etwa 4,5 PT).
- **Jede Zeile unter „Prüfen“ hat einen Weg** (Konzept Abschnitt 3 und 6): entweder eine Entscheidung mit Buchung bzw. Erledigung, oder einen benannten Weg von Hand mit Rückweg (die Zeile danach als „schon gebucht“ markieren). Zeilen, die die App nie sendet (`SUMMENPROBE_ZEILE` und die übrigen `lokal_pruefen`-Codes), haben zwei Wege: Datei neu laden oder die Zeile bewusst ausnehmen.

## 2. Was gebaut wurde

**Worker (Repo KontoluxWorker)**
- `regel/plattformbericht-zeilen.js` (neu): Aktionen `zeile_vorschau`, `zeile_entscheiden`, `zeilen_ausnehmen`. Die Zeile liest der Worker aus dem signierten Tagespaket (Prüfsumme und Signatur werden geprüft, sonst `PAKET_UNECHT`), plant sie mit denselben Bausteinen wie `buchen` (`planBilden`, `standardBeleg`, `korrekturErmitteln`, `belegFertig`) und schreibt in **einem** Commit Paket, Index, Belege, Tagesbewegung, Protokoll, Audit, Zähler.
- `regel/plattformbericht-zeilen-form.js` (neu): Positivliste und Formprüfung.
- Geändert (kleine, bei Schalter aus wirkungslose Haken): `plattformbericht-plan.js` (Entscheidung je Zeile: `erfasst`/`nicht_gebucht`, Zusatzbetrag geklärt, Vermerk an der Paketzeile), `plattformbericht.js` (Route, Schalter, Hilfsregel nur für die eine Zeile, Deckung nur für die eine Zeile überschreiben), `plattformbericht-form.js`, `plattformbericht-daten.js` (Protokoll trägt `entscheidungen` und `zeilen_ausgenommen` weiter), `audit.js` (zwei Audit-Aktionen).
- Entscheidungen: `schon_erfasst`, `nicht_buchen`, `buchen_als` (mit `deckung_bestaetigt`), `fehlt_buchen`, `objekt_ref_angeben`, `variante_waehlen`, `zusatz_geklaert`. Welche je Prüfen-Code erlaubt sind, bestimmt der Worker (Vertrag Abschnitt 4).
- Vertrag v7 als eigene, additive Datei (v6 unverändert, eigene Prüfsumme), in beiden Repos byte-gleich.

**App (Repo Kontolux), neue Dateien**
- `regel/bericht-import-zeilen-logik.js` (rein), `-texte.js`, `-ui.js` (Dialog „Zeile entscheiden“ und „Zeile ausnehmen“), `docs/plattformbericht-vertrag-v7.md`, `docs/klaerung-p5b-konzept.md`. B15-Dateien und `index.html` sind **nicht angefasst**; die Einhängestellen stehen in Konzept Abschnitt 9 (ein bis drei Zeilen je Stelle).

## 3. Tests

Tests zuerst, eigener Commit (`288f711`, 21 von 23 Tests rot; zwei bestanden schon, weil sie den Rückfall prüfen).

| Prüfung | Ergebnis |
|---|---|
| Worker `npm test` (zweiter Lauf, nach allen Änderungen): Hauptlauf | 2459 von 2459 grün [Test] |
| darin der zweite Lauf der DATEV-Dateien mit `DATEV_LESEMODUS=zeitraum` | 176 von 176 grün [Test] |
| `scripts/test-skripte.mjs` (Teil von `npm test`) | 18 ok, 0 fehlgeschlagen [Test] |
| Neue Worker-Tests | `klaerung-p5b-worker` 26, `klaerung-p5b-mutanten` 31 (Gegenprobe + 30 Mutanten, alle rot), `klaerung-p5b-datev` 2 (beide Lesemodi), `klaerung-p5b-vertrag` 5, `klaerung-p5b-app-gleichlauf` 2 (echte App-Logik gegen echten Worker) |
| App `scripts/test-klaerung-p5b-app.mjs` | 17 von 17 grün (Logik, Texte, Gleichlauf, jsdom-Dialog) [Test] |
| App-Mutanten (`scripts/test-klaerung-p5b-mutanten.mjs`) | erster voller Lauf: 23 von 25 rot; die zwei grünen (B08, B13) bekamen je einen Test, Wiederholung nur dieser zwei plus der zwei später ergänzten (B24, B25): alle rot. Ein zweiter voller Lauf wurde wegen der Maschinenlast abgebrochen, **nicht** komplett wiederholt |
| App relevante Skripte (Bericht-Import, Klärungsdialog, P5a, Plattformbericht-Profile, Regeln, Bericht-Storno, 38 Dateien) | alle Exit 0 [Test] |
| `scripts/deploy-check.mjs` | „deploy-check OK: Paritätswächter und npm test grün“ (Exit 0) [Test] |

**Rote Tests:** vorher rot (Baseline `phase1-merge`) habe ich **nicht** gesondert gemessen; in meinen Läufen war nichts vorher rot. **Neu rot durch meine Änderung** war genau ein bestehender Test: der Mutanten-Anker M62 in `test/integr-s3-plan-mutanten.test.mjs` (die Zeile, an der er ansetzt, trägt jetzt den Zusatz für `zusatz_geklaert`); der Anker wurde nachgezogen, danach 104 von 104 grün. Zwei Mutanten sind als gleichwertig begründet (Kopf von `klaerung-p5b-mutanten.test.mjs`).

Mutationsdenken: Die Mutanten decken Prüfsumme/Signatur des Pakets, erlaubte Arten, Pflichtbestätigungen, zweite Bestätigung bei Einnahmen, Belegzuordnung, Betragsprüfung, Idempotenz, Festschreibung (Test), Variante, Zusatzspalten, Deckungsüberschreibung, Hilfsregel nicht als Regel geführt, Archivprüfung, Schalter, Protokoll behält Entscheidungen, Ausnehmen-Regeln.

**Zusammenspiel** [Test]: Kz 66 aus einer per Entscheidung gebuchten Gebühr mit ausgewiesener Umsatzsteuer (80 Cent); Rückzug des Tages nimmt die Belege der Entscheidung mit (Storno-Paar, Gesamtauswertung gleich der ohne Import); DATEV zeigt die Gebühr, nach Rückzug wieder nicht, ohne Warnung zu PBS/Storno; Rückfall: Schalter an ändert den Import nicht (Zustand byte-gleich zu Schalter aus, Protokoll ohne neue Felder), Schalter aus: Aktionen unbekannt. Eine Entscheidung auf einen Einnahme-Sammelbeleg lässt sich mit dem bestehenden P5a-Weg klären: **[nicht eigens getestet]**, der Beleg ist ein gewöhnlicher `beleg_pb_`-Sammelbeleg (Test prüft Sperre, Echtheit, Paket); Kz 81/86 für diesen Fall nicht neu gemessen.

## 4. Kundenwirkung (Texte, du-Form)

Einleitung im Dialog: „Kontolux hat diese Zeile aus deinem Bericht nicht gebucht, weil sie nicht eindeutig ist. Du entscheidest, wie es weitergeht. Kontolux rechnet, was du angibst. Das ist eine Rechenhilfe, keine Steuer- oder Rechtsberatung, und du bist für deine Angaben verantwortlich.“ Die Auswahl zeigt die vom Worker erlaubten Arten (keine vorausgewählt): „Die Zahlung ist schon gebucht“, „Nicht buchen, mit Begründung“, „Als Einnahme, Gebühr oder Erstattung buchen“, „Die Zahlung fehlt bei mir, jetzt buchen“, „Die Kennung der Rückzahlung eintragen“, „Die echte Zeile auswählen“, „Den Zusatzbetrag habe ich selbst geklärt“. Jede Wahl zeigt „Was dann passiert“ und verlangt einen ungesetzten Haken, zum Beispiel „Ich möchte diese Zeile nicht buchen. Sie zählt danach weder in der Umsatzsteuer noch in der EÜR.“ Bei einer Einnahme zusätzlich: „Ich weiß, dass diese Zahlung eine Einnahme auf dem Plattformkonto ist. Ohne Buchung taucht sie in keiner Rechnung von Kontolux auf.“ Hinweis zu Einnahme-Belegen: „Der Einnahme-Beleg zählt in der Umsatzsteuer erst, wenn du seine Steuer geklärt hast.“ Fälle, die der Kern nicht rechnet: „Diesen Fall rechnet Kontolux noch nicht: …“ mit Schritt und Rückweg. Nach der Buchung: „Du kannst eine Entscheidung zurücknehmen, indem du den Tag im Import zurückziehst und neu importierst. Das gilt für alle Zeilen dieses Tages.“ Wortregeln-Test (kein „du musst“, „sicher“, „korrekt“, „geprüft“, „Steuerberater“, keine Sie-Form, kein Codename) bestanden. **Die Texte sind Vorschläge und brauchen die Lesung durch Laien/Juristen (B18).**

## 5. Zusammenspiel und Verträge

Vertrag v7 additiv; Rückfall ohne Schalter byte-gleich [Test]. Gleichlauf App/Worker: gleiche Konstanten (Test in beiden Repos, wenn beide nebeneinander liegen), gleiche Vertragsdatei mit Prüfsumme, echte App-Anfragen werden vom echten Worker angenommen und die Antworten gedeutet [Test].

## 6. Was NICHT gebaut ist (benannter Ausweg, Aufwand)

| Punkt | Ausweg heute | Aufwand |
|---|---|---|
| Einbau in B15-Dateien und `index.html` (Knopf „Entscheiden“ je Zeile, „Zeile ausnehmen“, Belegauswahl `ctx.belegWaehlen`, Freigabe des Tages in `buchenAnfragen` nach Ausnahme), Browser-Gate inkl. Handy | Merge nach B15; bis dahin nur über die Schnittstelle der neuen Dateien | 1 bis 1,5 PT |
| Einzelrücknahme einer einzelnen Entscheidung | Tag zurückziehen und neu importieren (App sagt es) | 1,5 PT |
| Zusatzbetrag, der **zusätzlich** gilt, als eigene Position | von Hand buchen, dann `zusatz_geklaert`; braucht Antwort zu O20 | Kern-Entscheidung, 2 bis 3 PT |
| Fremdwährung mit Kurs (P6), Ausland, § 4, Kz 69 (P7) | von Hand mit Kurs/Beleg-Formular, danach `schon_erfasst` | 2 bis 3 PT / 8 bis 15 PT |
| Korrigierte Beträge einer `SUMMENPROBE_ZEILE` eingeben | bewusst nicht gebaut (Originaldatei und Buchung würden auseinanderlaufen); Weg von Hand mit den Werten der Datei | – |

## 7. Offene Zweifel mit Ausweg

1. **Dialog nie im echten Browser gesehen** (nur jsdom, keine Handy-Breite): Browser-Gate nach dem Einbau (Ausweg: im Gate prüfen, 0,5 PT).
2. **Belegauswahl:** Ohne `ctx.belegWaehlen` fragt der Dialog nach Belegnummern, die Laien nicht kennen. Ausweg: Auswahl aus dem Belegarchiv im Einbau.
3. **Gebühr ohne gespeicherte Steuerart:** Der Dialog sagt „Lege sie zuerst im Import fest“ und bucht nicht (kein stilles Raten).
4. **Deutsche PayPal-Variante / gesperrte Profile (BI M3):** Der Worker kennt die Variante nicht, `buchen_als` könnte sie wie eine Regel umgehen, wenn jemand die API direkt aufruft. In der App-Fläche entstehen für diese Variante keine Pakete (sie wird nicht gebucht), die Entscheidung kann also nur über die API ansetzen und wirkt nur auf eigene Daten. **[nicht geprüft]** gegen ein echtes Paket der Variante.
5. **Protokoll-Zähler:** `zeilen_anzahl` und `summen` im Protokoll zählen eine erneut geplante Zeile ein zweites Mal (wie bei einer Regel-Neuplanung heute); sie sind Audit, nicht Steuerwerte. Ausweg: bei Bedarf in einem späteren Paket bereinigen.
6. **Zeit:** Die Last der Maschine war hoch; der volle zweite Lauf der App-Mutanten wurde nicht abgewartet (siehe Abschnitt 3).
7. **Nicht geprüft:** echte Berichtsdateien, Firestore-Regeln gegen das Lesen von Tagesindex und Paketen durch die App im Einbau (bestehende Regeln erlauben dem Besitzer das Lesen [gelesen], ein Regeltest für den neuen Weg fehlt), Produktion, Kz 81/86 nach Klärung eines per Entscheidung entstandenen Einnahme-Belegs.
