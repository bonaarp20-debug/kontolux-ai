# Phase 1 Merge-Bericht (1.12.2026)

Zweig `phase1-merge` (von `integrationen`) in beiden Repos, Worktrees unter `/Users/jona/Desktop/worktrees/merge-wt/` (Kontolux und KontoluxWorker als Nachbarn). Nicht deployt, nicht gepusht, keine Produktionsaufrufe. Merge-Commits mit `--no-ff`.

## Reihenfolge und Konflikte

| # | Zweig | Worker | App | Konflikte und Lösung |
|---|---|---|---|---|
| 1 | klaerung-p2-aktion (enthält klaerung-p1-datum, mischsatz-b, mischsatz-a) | sauber | sauber | keine |
| 2 | bericht-storno (Kern -29) | Konflikt `package.json` | Konflikt `scripts/test-2b2-app-rueckfall.mjs` | package.json: Testliste des zweiten DATEV-Laufs vereinigt (Stand Schritt 1 plus `integr-s3-bericht-storno-datev`). Marken-Regex: um `Bericht-Storno|berichtPaar|BERICHT_FEST_TEXT` ergänzt, bisherige Marken (u. a. `Mischsatz A`) behalten. |
| 3 | profil-v6 (enthält berichtsprofile-5) | Konflikt `regel/plattformbericht-form.js` | sauber | In der Feldliste FELDER nahm Storno bei `zurueckziehen` das Feld `grund` hinzu, v6 bei `einstellungen` die Felder `ungeprueft_hinweis_bestaetigt` und `ungeprueft_hinweis_version`. Beide Änderungen übernommen (Vereinigung, nichts weggelassen). |
| 4 | ui-bericht-import (4a, nur App) | Zweig existiert dort nicht | Konflikt Marken-Regex | Regex um `KX-BERICHT|plattformimporte` ergänzt. loader.js und index.html liefen ohne Konflikt zusammen. |
| 5 | ui-integrationskarte (4b) | sauber | Konflikt Marken-Regex | Regex um `Paket 4b|KX-4B` ergänzt. `Mischsatz A` war schon drin. |

Endstand Marken-Regex: `integration-ablefy-wiederholung|Mischsatz A|KX-AQ|kxBelegSperre|gesperrt\(|klaerlisteKurs|kx-lizenz-kurse|Bericht-Storno|berichtPaar|BERICHT_FEST_TEXT|KX-BERICHT|plattformimporte|Paket 4b|KX-4B`.

Nicht in Konflikt (obwohl in der Erwartung genannt): `regel/loader.js` (4b ändert ihn nicht; FEATURES, STANDARD_AUS und FEATURES_AGB_BERICHT stehen nur durch 4a, alle fünf Bericht-Namen sind STANDARD_AUS, fehlender Name = aus, geprüft durch Lesen und durch die Lader-Tests), Vertragsdateien (nur v6 trägt `docs/plattformbericht-vertrag.md`; Worker- und App-Kopie byte-gleich, vertrag_version 6; Storno-Vorschlag und `klaerung-p2-vertrag.md` liegen unverändert als eigene Dokumente im Worker-Repo, in der App nicht vorhanden), Kern-Version (nur bericht-storno hebt auf `2026.11.28-29`; App und Worker gleich, Paritätswächter grün).

## Zusätzliche Anpassungen (Testbestand, kein Schutz entfernt)

1. Worker `test/integr-v6-fix.test.mjs` (S3): erwartete 409 `NICHT_ZURUECKZIEHBAR` / `bericht_storno_fehlt`. Diese Sperre hat bericht-storno bewusst entfernt; ein Protokoll ohne Belege wird nun mit 200 `zurueckgezogen` beantwortet. Erwartung angepasst; die Absicht des Tests (die Aktion wird auch bei Schalter aus und ohne Opt-in erreicht, nicht FORM/plattform, nicht UNGEPRUEFT_NICHT_BESTAETIGT) bleibt. Die übrigen Prüfungen des Tests (ohne Protokoll gesperrt, fremde Plattform gesperrt) sind unverändert.
2. App `scripts/test-jahresprognose.mjs`: prüfte einen Textbaustein in index.html, den Mischsatz A um `'gemischt'` erweitert hat. Das Skript war schon auf den Zweigen mischsatz-a und klaerung-p2-aktion rot (dort selbst geprüft), nicht erst durch den Merge. Erwartung auf die neue Liste angepasst.
3. Neu: Worker `test/phase1-merge-zusammenspiel.test.mjs` (in der DATEV-Liste des zweiten Laufs): Kern-Version -29; Mischsatz-B-Beleg mit Kz 81 (2000/380) und Kz 86 (1000/70) getrennt; im selben Konto Berichtsimport (Stripe, zwei Tage) und Mischsatz-B-Beleg: nach dem Rückzug fehlt nur das Berichtspaar, die zwei DATEV-Zeilen des B-Belegs (8400 und 8300 bzw. SKR04) bleiben gleich, keine Warnung zu PBS oder Storno. Beide Lesemodi, zwei Steuerarten. Keine Mutationsprobe dazu gemacht.

## Zahlen

Worker `npm test` (erster Lauf plus zweiter Lauf DATEV_LESEMODUS=zeitraum plus `scripts/test-skripte.mjs`):

| Stand | erster Lauf | zweiter Lauf | Testskripte |
|---|---|---|---|
| integrationen (vorher) | 1949 ok, 0 rot | 149 ok | 18 ok |
| nach Schritt 1 | 2142 ok | 158 ok | 18 ok |
| nach Schritt 2 | 2182 ok | 167 ok | 18 ok |
| nach Schritt 3 (vor Anpassung 1) | 2218 ok, 1 rot (integr-v6-fix S3) | 167 ok | 18 ok |
| nach Schritt 3 mit Anpassung | 2219 ok | 167 ok | 18 ok |
| nach Schritt 5 (Endstand ohne Zusammenspieltest) | 2244 ok, 0 rot | 167 ok | 18 ok |

Danach den Zusammenspieltest ergänzt; er lief einzeln in beiden Lesemodi (je 3 ok). Ein erneuter voller Lauf nach dieser Ergänzung wurde NICHT gemacht (Arbeitsregel: volle Läufe einmal am Ende; die Ergänzung ändert nur Testdateien und package.json). `deploy-check` (`scripts/deploy-check.mjs`): OK. `test-integrationen-lokal.mjs`: 86 bestanden, 0 fehlgeschlagen.

App, alle `scripts/test-*.mjs` und `pruefe-*.mjs` einzeln (6 parallel, 600 s Grenze):

| Stand | Skripte | grün | rot |
|---|---|---|---|
| integrationen (vorher) | 378 | 353 | 25 |
| Merge-Stand (Lauf vor Anpassung 2) | 389 | 363 | 26 (die 25 vorherigen plus test-jahresprognose) |
| Merge-Stand nach Anpassung 2 | 389 | 364 (jahresprognose einzeln neu geprüft, nicht im vollen Lauf) | 25 |

Die 25 roten sind in beiden Ständen dieselben Skripte mit demselben Exit-Code (Vergleich der Listen). Ursachen, soweit geprüft:
- Emulator nötig (im normalen Lauf ohne Emulator rot, mit Emulator siehe unten): test-firestore-ausdruckslimit, -datumskorrektur, -kern-vertrag, -rules, -stufe2, -worker-v2, test-fixzd-regeln, test-politur-a-regeln, test-kasse-storage, test-storage-rules, test-tr-integration-rules-angriff, test-tr3-sys-rules-app, test-tr3-sys-storage-app.
- Umgebung: pruefe-xrechnung-kosit (KoSIT-Validator nicht installiert), test-bughunt-landing (Ordner KontoluxLanding fehlt neben der App im merge-wt), test-bughunt-seed (Verbindung 127.0.0.1:8085 verweigert), test-bughunt-server und test-tr-ustva-mutation (Zeitgrenze 600 s bei paralleler Last, nicht einzeln neu gemessen).
- Inhaltlich rot schon auf integrationen: test-n6-s8-ende-zu-ende (einzeln erneut rot), test-tr-luecken-abdeckung, test-tr-quellen-tabellen, test-tr-quellen-vorschau (Quellen/Tabellen-Stand 2027 wartet laut Ausgabe auf Vordrucke).
- Nur unter paralleler Last rot, einzeln grün (Exit 0, zweimal bestätigt): test-2b2-app-a5-zuordnen, -aq-korrektur, -av-korrektur.
- Kern-Paritätswächter (`pruefe-kern-paritaet.mjs`, `pruefe-kern-reinheit.mjs`), `test-csp.mjs`, `test-2b2-app-rueckfall.mjs`, `test-2b2-app-a1-loader.mjs`: grün.

Emulator-Läufe (lokal, Projekt kontolux-regeltest, `firebase emulators:exec`): Firestore: test-firestore-rules, -worker-v2, -kern-vertrag, -ausdruckslimit, -datumskorrektur, test-fixzd-regeln, test-politur-a-regeln, test-tr-integration-rules-angriff, test-tr3-sys-rules-app, test-plattformbericht-rules grün. test-firestore-stufe2: drei Tests rot (`ReferenceError: kxArchivRechnungsnrSicher is not defined` im aus index.html herausgelösten Quelltext); auf dem Stand integrationen im Emulator gleich rot, also nicht vom Merge. Storage: test-storage-rules, test-kasse-storage, test-tr3-sys-storage-app, test-plattformbericht-storage grün. Die weiteren Regel-Skripte (test-eb-rules, test-ec-rules, test-kasse-rules, test-tr5-sys-rules-app, test-regel-r2-agb-rules) liefen im normalen Lauf grün (Exit 0), mit Emulator nicht erneut.

## Zusammenspiel

- Schalter aus = Rückfall: Die Rückfall-Goldens (`test/integr-2b2-rueckfall-golden.json`, `integr-2b2-rueckfall-formen-golden.json`, `datev-mischsatz-golden.json`) wurden durch den Merge nicht verändert und die zugehörigen Tests sind grün (Worker); App `test-2b2-app-rueckfall.mjs` grün. Ein eigener Byte-Vergleich Antwort für Antwort gegen integrationen wurde nicht gebaut; es gilt der Beweis über die unveränderten Goldens.
- Kern -29: Worker und App gleich; Steuerkern-Goldens ändern sich nur in der Versionszeile (Änderung kommt aus bericht-storno).
- Loader-Namen: Bericht-Namen im Lader (bericht_lesen, bericht_import, bericht_import_paypal, bericht_import_ungeprueft, bericht_erinnerung) gegen Worker `FEATURES_BERICHT` durch Lesen verglichen (bericht_lesen nur in der App), STANDARD_AUS enthält alle fünf. Worker-Schalter `mischsatz`, `mischsatz_b`, `klaerungsdialog` kennt der Lader nicht (nur Worker, 4b liest den Block `mischsatz` aus `/webhook-settings`).

## Verdrahtung, die fehlt (bewusst nicht Teil, gehört zu B15)

`kxBerichtErinnerungPopup()` (liefert `{ ergebnis, text }`) und `kxVoranmeldungBerichtigenText(antwort)` stehen in `index.html` (4b) und sind an `globalThis` gehängt, werden aber nirgends aufgerufen (per Suche in index.html, regel/, scripts/ bestätigt). 4a zeigt den Text nach dem Zurückziehen und die Erinnerung noch nicht an.

## Nicht geprüft

- Opus-Gegenlesung des Merge (steht laut Tagesabschluss aus).
- Keine Browser-/Simulator-Sicht auf die Oberfläche; keine Prüfung der Module-Skripte in index.html auf Syntax (nur die zwei klassischen Inline-Skripte per Parser, beide ok).
- Kein Deploy-Drehbuch, keine Prüfung gegen echte Firestore-Regeln der Produktion (B10 Leseregeln vor App-Fassung 4a bleibt Auflage).
- Mutationsproben: keine neuen.
- Klärung (P2) mit Kern -29 im DATEV-Export einzeln: durch die vorhandenen Tests klaerung-p1-datev und klaerung-p2-datev (grün in beiden Lesemodi), kein eigener kombinierter Test mit Storno.
- test-bughunt-server und test-tr-ustva-mutation nicht einzeln mit längerer Zeitgrenze wiederholt.

## Offene Zweifel

- Die Nachbarbedingung (Kontolux neben KontoluxWorker) ist nur im merge-wt gegeben; node_modules sind dort per Symlink auf die Hauptordner gelegt (nicht committet, ignoriert).
- Der Test-Fix in integr-v6-fix.test.mjs ändert eine Erwartung. Ob ein Rückzug ohne Belege fachlich 200 sein soll, ist die Entscheidung von bericht-storno (dort getestet), hier nur übernommen.
- Flaky unter Parallellast: a5/aq/av (siehe oben); ein künftiger Lauf sollte sie einzeln wiederholen.
