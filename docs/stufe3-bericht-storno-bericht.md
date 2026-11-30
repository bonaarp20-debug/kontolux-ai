# Stufe 3, Paket 3: Bericht-Storno, Bericht

Stand 30.11.2026. Zweig `bericht-storno` in beiden Repos (Worktrees `/Users/jona/Desktop/integr-wt3/KontoluxWorker` und `.../Kontolux`), Ausgang `integrationen` (Worker a030a19, App 0ffe5a5). **Nichts deployt, nichts gepusht, nichts getaggt, keine Produktionsaufrufe.** Kern-Version jetzt **2026.11.28-29**. Das ist keine Steuer- oder Rechtsberatung. Konzept vor dem Bau: `docs/stufe3-bericht-storno-konzept.md`.

## 1. Ergebnis in drei Sätzen

Ein zurückgezogener Plattform-Bericht-Import ändert die Gesamtauswertung jetzt wirklich: Berichtbeleg (`beleg_pb_`) und Storno-Gegenbeleg (`beleg_pbs_`) bilden im Kern ein Paar ohne jede Wirkung (Kennzahlen, EÜR, "nicht berücksichtigt"), für alle vier Steuerfälle (DE_UST_AUSGEWIESEN, RC_13B_EU, STEUERFREI_LAUT_ANBIETER, UNKLAR). Die Aktion `zurueckziehen` ist freigeschaltet, aber nur, wenn eine Gegenprobe zur Laufzeit bestätigt, dass der Kern das Paar auf null rechnet; sonst 409 mit deutscher Meldung und nichts geschrieben. Nötig war eine neue Kern-Version (-29), eine App-Regel (`beleg_pbs_` nur Worker) und, als Fund aus der Probe, ein Eingriff in den DATEV-Export.

## 2. Was geändert ist

### Kern (App-Repo, Kopie im Worker per `sync-steuerkern.mjs --ausfuehren`)
- `steuerkern/wirkung.js`: neue Funktionen `berichtStornoSpiegelt`, `berichtStornoPaare`, `berichtStornoNeutralisieren` (ein Aufruf am Anfang von `alleWirkungen`) und der Export `berichtStornoPaarIds`. **Ansatz:** nicht Spiegeln wie beim Kassen-Storno (`kassenStornoWirkungen`), sondern das Paar im Speicher als `wirkungslos` behandeln (Kopie, gespeichert wird nichts, Eingabe unverändert). Das gilt dann in jedem Steuerfall, auch UNBEKANNT und § 13b, ohne Rollen nachzubauen.
- **Voraussetzungen (fail-safe, sonst rechnet das Paar wie im Kern -28):** Storno-ID `beleg_pbs_…`, `beleg_art storno`, Grund `rueckabwicklung`, `herkunft.weg` `plattformbericht` oder `plattformbericht_<Plattform>` (Korrekturbelege aus `nachtrag`), Bezug `storniert_beleg_id` mit Präfix `beleg_pb_` auf ein vorhandenes Original gleicher Herkunft, das selbst kein Storno ist; gleicher Steuerfall, gleiche Richtung, gleiche Währung; Positionen (Netto, Steuer, Satz) und Summe genau entgegengesetzt; keine eigenen Zahlungen; Wirkdatum des Stornos = Tag des Originals; höchstens ein Storno je Original; keine doppelte Beleg-ID; keine andere lebende Korrektur auf Original oder Storno.
- `VERSION.js` -29, `MANIFEST.json`, die drei Golden-Dateien (nur die Versionsnummer ändert sich), `ABWEICHUNGEN.md` 5.44, Versionswächter der Altprüfungen um -29 ergänzt, `test-steuerkern-alle.mjs` um den neuen Test ergänzt. **Keine neue Kern-Option** (der Zweig greift nur bei `beleg_pbs_`; der Schalter bleibt der Notaus `bericht_import` des Workers).

### Worker
- `regel/plattformbericht-aktionen.js`: Sperre `bericht_storno_fehlt`, `ZURUECKZIEHEN_MELDUNG`, `STORNO_SPIEGELBAR` und die Test-Tür `deps.berichtStornoVorhanden` sind **entfernt**. Neu: `gegenprobeRueckzug` (rechnet Originale und Gegenbelege durch `Steuerkern.alleWirkungen`, ok nur bei null Wirkungen, Ausnahme gilt als nicht bestanden) und die Meldung `ZURUECKZIEHEN_NICHT_MOEGLICH_MELDUNG` ("Dieser Import lässt sich nicht automatisch zurückziehen … Es wurde nichts geändert.") im 409 `NICHT_ZURUECKZIEHBAR`, `grund kern_kann_nicht_spiegeln`. Es gibt keine Liste "spiegelbarer" Steuerfälle mehr, die man falsch annehmen könnte.
- Festschreibung: Neben dem Tag und den Zeiträumen des Gegenbelegs zählen jetzt auch die Zeiträume des Originals (`wirkPerioden`). Heute fallen beide zusammen; der Test setzt den Fall künstlich auseinander.
- Belegmenge (BI M2) unverändert: Korrekturbelege aus `nachtrag` gehören zum Tag; sie werden jetzt tatsächlich zurückgezogen statt mit 409 abgelehnt (vorher hinter der Test-Tür: `KORREKTUR`).
- `worker.js` (DATEV-Export): Berichtbeleg und Gegenbeleg eines Paars werden aus der Belegliste genommen (`Steuerkern.berichtStornoPaarIds`). **Das war nicht im Auftrag und ist ein Fund der Probe:** Der Export rechnet nicht über den Kern; nach einem Rückzug blieb die Gebühr im Stapel stehen, dazu die Warnung "Storno ohne Rückzahlung … Im Stapel steht deshalb keine Gegenbuchung, bitte beim Steuerberater klären". Ohne `beleg_pbs_` (alle heutigen Konten) bleibt die Liste unverändert.
- `package.json`: der neue DATEV-Test läuft auch im Lauf `DATEV_LESEMODUS=zeitraum`.

### App
- `firestore.rules` (und die Stufe-2-Kopie): `!document.matches('(kasse|beleg_pbs?)_.*')`. Vorher konnte der Client `beleg_pbs_…` anlegen (BI N5), und der Kern gibt dem Präfix jetzt Wirkung. Gleiches Ausdrucksbudget (nur ein Zeichen im Muster). Statischer Test angepasst, Emulatortest für `beleg_pbs_` ergänzt (lief hier nicht, kein Emulator).

## 3. Steuerfälle

| Steuerfall | Ergebnis (Test: Gesamtauswertung nach Rückzug gleich Konto ohne den Import) |
|---|---|
| DE_UST_AUSGEWIESEN | Kz 66, EÜR 183/185 entfallen; Dashboard, UStVA, EÜR wie ohne Import |
| RC_13B_EU | Kz 46/47/67 und EÜR 183 entfallen (Kern-Test auch ohne Option `rc_eingang`) |
| STEUERFREI_LAUT_ANBIETER | EÜR 183 entfällt |
| UNKLAR (UNBEKANNT) | Zwischenwert und "nicht berücksichtigt" entfallen (vorher stieg die Zahl von 1 auf 2) |
| Einnahme-Sammelbeleg | Paar hebt sich auf (Kern-Test, Ausgang 19 %) |
| Korrekturbeleg aus `nachtrag` | wird im Rückzug mitgenommen, Paar hebt sich auf; der Verkaufsbeleg des Webhooks daneben bleibt unverändert |
| alles, was die Gegenprobe nicht auf null bringt | 409, nichts geschrieben (Test: Original nachträglich verschoben, alle vier Steuerfälle) |

## 4. Tests

**Worker** (saubere Läufe, ohne Zeitverschiebung, 30.11.2026):

| Lauf | vorher (a030a19) | jetzt |
|---|---|---|
| `npm test` (node --test) | 1949 / 1949 | **1960 / 1960**, zweiter kompletter Lauf **1960 / 1960** |
| Zeitraum-Lauf (`DATEV_LESEMODUS=zeitraum`) | 149 / 149 | **153 / 153** (beide Läufe) |
| `scripts/test-skripte.mjs` | 18 ok | **18 ok, 0 fehlgeschlagen** (beide Läufe) |
| `scripts/deploy-check.mjs` | OK | **OK** ("Paritätswächter und npm test grün") |
| neue Testdateien mit `TZ=UTC`, `America/Los_Angeles`, `Pacific/Kiritimati` | | je 29 / 29 |

Rote Tests: **keine**, weder vorher noch jetzt. Zwei Versionspins (-28) in `integr-2b2-schalter.test.mjs` und `kern-20-texte.test.mjs` wurden auf -29 angehoben (neu rot durch die Versionsnummer, sonst nichts). Rückfall-Goldens (`integr-2b2-rueckfall*-golden.json`) **unverändert und grün** (die festen Uhren aus B9 greifen).

Neu (Tests zuerst, eigene rote Commits): `integr-s3-bericht-storno.test.mjs` (14 Tests: je Steuerfall Gesamtauswertung gleich ohne Import, Originalbelege byte-gleich, Gegenbelege gesperrt, Änderungsprotokoll, Korrekturbeleg aus `nachtrag`, Idempotenz, Festschreibung inkl. Original-Zeitraum und ust-Monat, `BELEG_VORHANDEN`, Gegenprobe-Ablehnung mit Meldung, Test-Tür entfernt, Gegenprobe als reine Funktion), `integr-s3-bericht-storno-tag.test.mjs` (aus dem Sperre-Test: Belegmenge, Fremdbelege, `beleg_fehlt`, übrige Wege), `integr-s3-bericht-storno-datev.test.mjs` (4 Tests, voller und Zeitraum-Lesemodus). Die alten Sperre-Tests (10) sind durch diese ersetzt, nichts abgeschwächt: der Test der inneren Rückzugslogik prüft jetzt `alleWirkungen` statt nur Kz 66 je Beleg (BI H1).

**Kern (App-Repo):** `scripts/test-steuerkern-bericht-storno.mjs`: 46 Tests, darunter 28 "kein Paar"-Fälle (je verletzte Voraussetzung Byte-Vergleich gegen den Kern -28 aus git), 1.500 Zufallsfälle ohne `beleg_pbs_` byte-gleich zu -28 (Wirkungen und Kennzahlen), Paar je Steuerfall, gemischter Tag, Korrekturbeleg, Reinheit der Eingabe. `test-steuerkern-alle.mjs`: 93 Schritte, alle OK (nach dem Versionswechsel und nach der letzten Kern-Änderung, siehe unten die Läufe). Golden-Vektoren: nur `kern_version` geändert.

**Mutationsproben (von Hand, je ein Mutant, gegen die neuen Testdateien):** Kern 20 Mutanten (Wächter je Voraussetzung, Präfixe, Weg, Summen, Satz, Währung, Zahlungen, Doppelstorno, hängende Korrektur, Neutralisierung nur eines Belegs): **alle getötet**, einer davon (Original mit Präfix `beleg_pb_` und Belegart storno) erst nach einem zusätzlichen Test. Worker 10 Mutanten (Gegenprobe immer ok / ohne Originale / ohne Gegenbelege / Ausnahme gilt als ok / Toleranz 1, Original-Zeiträume aus, Korrekturbelege aus `nachtrag` aus, Meldung aus, Festschreibung nach Tag aus, `BELEG_VORHANDEN` aus): **alle getötet**, drei erst nach zusätzlichen Tests (Tag-Festschreibung, `BELEG_VORHANDEN`, Ausnahme und Toleranz der Gegenprobe). Mutanten liefen in Kopien, nichts davon im Zweig.

**App-Repo, Lauf aller 374 `scripts/test-*.mjs` einzeln (30.11.2026):** 353 ok. Nicht ok: 22 (am Zweigende 21 nach einer Korrektur, siehe unten). Davon **neu rot durch dieses Paket: eins, `test-gkernb-rueckfall.mjs`** (Exit 2, "Kein Vorgänger für 2026.11.28-29 in PAARE": meine Versionsliste war beim Anheben falsch ersetzt); behoben, jetzt grün ("G-KERN-B Rückfall: 40000 Vergleiche, 0 Abweichungen alter Kern -26 gegen -29 ohne Optionen"). **Vorher schon rot (auf `0ffe5a5` in eigenem Worktree gegengeprüft, gleiche Exitcodes), nicht von diesem Paket:** test-bughunt-landing, -seed, -server (Zeitgrenze), test-firestore-ausdruckslimit, -datumskorrektur, -kern-vertrag, -rules, -stufe2, -worker-v2, test-fixzd-regeln, test-kasse-storage, test-n6-s8-ende-zu-ende, test-politur-a-regeln, test-storage-rules, test-tr-integration-rules-angriff, test-tr-luecken-abdeckung, test-tr-quellen-tabellen, test-tr-quellen-vorschau, test-tr3-sys-rules-app, test-tr3-sys-storage-app (Emulator, Netz oder Umgebung). **Ohne Ergebnis:** `test-tr-ustva-mutation.mjs` (Mutationslauf, im Gesamtlauf nach 300 s abgebrochen, auch im Basis-Worktree nicht fertig; von mir beendet, Arbeitsbaum danach sauber). `test-steuerkern-alle.mjs` (jetzt 94 Schritte inkl. des neuen) und `test-steuerkern-bericht-storno.mjs` (46) grün; `test-plattformbericht-rules.mjs` statisch grün (6), 17 Emulator-Tests übersprungen. Hinweis: Die Basis-Läufe liefen im Worktree mit meinem Worker als Nachbarn, ein Vergleich mit der Worker-Kopie wäre dort ohnehin nicht aussagekräftig; alle genannten Basis-Rote sind Umgebungsfehler (Emulator, Netz), keine Kern-Vergleiche.

## 5. Kundenwirkung

- **Mit dem Schalter `bericht_import` aus (Standard): keine.** Es gibt keine `beleg_pbs_`-Belege, der Kern rechnet byte-gleich zu -28 (Rückfalltests, Golden), der DATEV-Filter greift nicht.
- **Mit Schalter an:** Ein Nutzer kann einen Tag eines Imports zurückziehen. Kennzahlen, EÜR, Dashboard und DATEV-Stapel verhalten sich danach, als wäre der Tag nie importiert worden (Belege und Gegenbelege bleiben sichtbar, nichts wird gelöscht, `tage_zurueckgezogen`, Audit `bericht_zurueckziehen`). Der Rückzug wirkt im Zeitraum des Originals. Ist die Voranmeldung dafür schon abgegeben, bleibt die Berichtigung Sache des Nutzers (berichtigte Voranmeldung); einen Hinweistext dazu gibt es noch nicht (B14/B18). Festgeschriebene Tage sind geschützt.
- **Reihenfolge beim Deploy (wenn es soweit ist):** Der Kern -29 muss in App **und** Worker laufen, bevor jemand `zurueckziehen` benutzt. Ein Client mit Kern -28 (alter Stand der PWA) rechnet das Paar weiter wie bisher (Original bleibt, Storno vorläufig). Empfehlung: Worker, dann App (Standard des Sync-Skripts), danach erst den Schalter an; Service-Worker-Stempel nach dem App-Deploy.
- Die 409-Antwort trägt jetzt `grund` und `meldung`; der Datenvertrag v5 kennt beides nicht (Vertrag v6, BI N3 `grund`-Pflichtfeld des Stornos bleibt offen).

## 6. Was NICHT geprüft ist

- Kein Browser-, Emulator- oder Produktionstest. Die Firestore-Regeln (Emulator) liefen nicht: `test-plattformbericht-rules.mjs` statisch grün, die Emulatorteile (auch der neue für `beleg_pbs_`) übersprungen; `grules-ausdrucksbudget.mjs` und `grules-aequivalenz.mjs` brauchen den Emulator (ECONNREFUSED), das Ausdrucksbudget ist daher nur durch Überlegung gleich (ein Zeichen im Muster), nicht gemessen.
- Die Oberfläche (B14/B18) zeigt die neuen 409-Antworten und `meldung` nicht; nicht gebaut, nicht geprüft. Nicht geprüft, wie Belegliste, Belegdetail und Dashboard-Teile der App, die nicht über den Kern laufen (zum Beispiel eigene Summen in `index.html`), ein Paar darstellen; nur die Kern-Auswertung (`auswertungFuerJahr`, UStVA, EÜR, Dashboard-Kennzahlen) ist geprüft.
- DATEV: geprüft ist die Stapel-Zeilenliste (Betrag, Soll/Haben, Konten, Belegfeld) und die Warnung in beiden Lesemodi für vier Steuerfälle; nicht geprüft sind SKR04, Kleinunternehmer, Mischsätze, Berichtimporte mit mehreren Plattformen im selben Stapel.
- Nicht geprüft: Zahlenliste (Beleglisten je Kennzahl) und Festschreibungs-Snapshots mit einem Paar im Beleg-Bestand (der Worker rechnet sie über `alleWirkungen`, also ebenfalls mit Paar-Neutralisierung; ein Test dafür fehlt).
- Nicht geprüft: Mischfall, in dem ein Tag teils gebucht ist, ein Korrekturbeleg eines **anderen** Imports auf ein Original zeigt, das zurückgezogen wird. Heute bezieht sich ein Korrekturbeleg des Berichts nur auf Webhook-Originale (`originalFinden`), der Fall kann also nicht entstehen; der Kern lässt ein solches Paar ohnehin unberührt (Wächter "hängende Korrektur"), der Worker würde es nicht bemerken.
- Zeitzonen: nur die neuen Testdateien in drei Zonen geprüft, `npm test` nur in Europe/Berlin.

## 7. Offene Zweifel

1. **Spurlosigkeit in den Zahlenlisten.** Das Paar taucht in keiner Kennzahl und keiner Zahlenliste mehr auf. Für das Finanzamt und für GoBD reicht das nach meiner Lesart (Belege, Gegenbelege, Protokoll und Audit bleiben), aber ob der Steuerberater das Paar in einer Liste sehen will, ist eine Produktfrage.
2. **Der Kern prüft keine Signatur.** Er verlässt sich auf die App-Regel (nur der Worker legt `beleg_pb_`/`beleg_pbs_` an, hier erweitert) und `gesperrt`. Ein Client mit Schreibrechten auf gesperrte Dokumente gibt es nicht; die Regel ist aber nicht im Emulator geprüft (siehe oben). Vor dem Deploy der Regeln muss der Emulator-Lauf nachgeholt werden.
3. **Gegenprobe prüft nur den Tag.** Sie rechnet Originale und Gegenbelege des Tages. Ein Beleg eines anderen Imports, der sich auf eines der Originale bezieht, wäre nicht dabei (siehe 6).
4. **DATEV-Eingriff in `worker.js`.** Klein und im Standardfall wirkungslos, aber er sitzt in einer großen Funktion; die Tests decken vier Steuerfälle und beide Lesemodi ab, die Gegenlesung sollte ihn trotzdem ausdrücklich ansehen.
5. **Auslegung "Kern-Version nötig?"** Ja, **-29 wird nötig** und ist gebaut: die Paar-Neutralisierung ist eine Änderung der Zahlen (nur für Konten mit `beleg_pbs_`). Nach der Regel "Kern nur mit Release" ist -29 an das Release mit dem Bericht-Import gebunden (heute nicht live: Schalter aus, Secret nicht gesetzt, AGB-Mindestfassung `null`). Ob -29 vorab deployt werden darf, ist eine Entscheidung für Jona (der Rückfall zu -28 ist byte-gleich, aber die Regel gilt).
6. **Alter Auftrag BI N3 (`grund` für den Storno) und N4 (`tagesdaten.einnahmen` unter 0)** sind nicht Teil dieses Pakets und nicht bearbeitet.

## 8. Pflicht vor dem Einschalten (Ergänzung zu BI Abschnitt 6)

1. Frische Opus-Gegenlesung dieses Pakets (Kern `wirkung.js`, `plattformbericht-aktionen.js`, DATEV-Filter in `worker.js`).
2. Emulator-Lauf der Firestore-Regeln (`test-plattformbericht-rules.mjs` vollständig, `grules-*`).
3. Deploy: Worker, dann App; danach Notaus-Probe und erst dann Schalter. Service-Worker-Stempel.
4. App: Anzeige der 409-Meldung und ein Hinweis zur berichtigten Voranmeldung (B14/B18), Vertrag v6.
5. Die übrigen Pflichten aus BI Abschnitt 6 (Secret, AGB-Mindestfassung, M3, M4) bleiben unverändert.
