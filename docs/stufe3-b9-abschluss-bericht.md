# Stufe 3, B9 Abschluss: Sperre von `zurueckziehen`, Korrekturbelege im Rückzug, tagesunabhängige Rückfalltests

Stand 29.11.2026, Zweig `integrationen` im Worker-Worktree. Ausgangsstand 641c0f7. Nichts deployt, gepusht oder getaggt, keine Produktionsaufrufe. `steuerkern/`, `wrangler.toml`, `firestore.rules`, `config/features` und der Datenvertrag (v5) sind unverändert. Das ist keine Steuer- oder Rechtsberatung.

## 1. Was geändert ist

Geänderter Code: nur `regel/plattformbericht-aktionen.js` (+16 Zeilen). Der Rest sind Tests.

### Punkt 1: `zurueckziehen` ist für alle Steuerfälle gesperrt

- Die Aktion antwortet sofort mit **409 `NICHT_ZURUECKZIEHBAR`**, `grund: 'bericht_storno_fehlt'` und dem Zusatzfeld `meldung` (deutsch): "Ein Import lässt sich noch nicht zurückziehen: Der Rückzug würde die Umsatzsteuer- und EÜR-Werte nicht aufheben und wäre deshalb falsch. Er wird erst mit dem Bericht-Storno freigeschaltet. Es wurde nichts geändert." Die Konstante heißt `ZURUECKZIEHEN_MELDUNG`.
- Die Sperre steht **ganz am Anfang** der Aktion: vor Kontext-Lesung, vor Prüfung von Import, Tag, Festschreibung, Beleg. Es wird nichts gelesen und nichts geschrieben, es gibt keinen Commit. Sie gilt also auch für unbekannte Importe, nicht gebuchte und festgeschriebene Tage (diese bekommen jetzt nicht mehr 404 oder `nicht_gebucht`, sondern die Sperre). Das ist gewollt: Ein Rückzug ist nirgends möglich.
- Die Prüfreihenfolge davor bleibt wie sie war (Schalter, Profil, AGB, Formprüfung, Kern an, Signaturschlüssel); die Sperre kommt erst, wenn die Aktion erreicht ist.
- **Test-Tür:** Die innere Logik (Storno-Gegenbelege, Gegenbuchung, Index, Auszahlung) bleibt im Code erhalten, damit der spätere Kern-Zweig "Bericht-Storno" darauf aufbauen kann. Sie ist nur erreichbar, wenn `deps.berichtStornoVorhanden === true` ist. `deps` baut der Worker im Code (`worker.js`, `regelAbhaengigkeiten`), es kommt nie aus der Anfrage. Genau `true` ist Pflicht (`'true'`, `1`, `{}` öffnen nichts, getestet). Mit dem Kern-Zweig wird die Sperre samt Tür entfernt. Dort muss dann auch `STORNO_SPIEGELBAR` und der Test auf `auswertungFuerJahr` neu bewertet werden (BI 1.4, Punkt 3).
- Der Befund selbst (BI H1: Gegenbeleg hebt die Gesamtauswertung auch bei DE_UST_AUSGEWIESEN und UNBEKANNT nicht auf) ist **nicht behoben**, nur der Weg dorthin ist zu. Behoben wird er erst mit dem Kern-Zweig (separates Paket, nicht gebaut).

### Punkt 2: Korrekturbelege im Rückzug (BI M2)

Maßgabe der Opus-Lesung BI: `zurueckziehen` übersah Korrekturbelege aus `nachtrag`, weil die Belege nur aus `paket.beleg_ids` kamen. BI schlägt vor: "Belege des Tages aus `protokoll.beleg_ids` ∩ Tag ∩ Import nehmen, dazu ein Test." Umgesetzt:

- Zu den Belegen aus den Paketen kommen alle Belege aus `protokoll.beleg_ids`, die nicht schon dabei sind und für die gilt: `bezahlt_am == Tag`, `bericht.import_id == Import`, `bericht_art != 'storno'`.
- Ist ein im Protokoll genannter Beleg nicht lesbar oder fehlt, lässt er sich keinem Tag zuordnen. Sichere Wahl: 409 `NICHT_ZURUECKZIEHBAR`, `grund: 'beleg_fehlt'`, nichts geschrieben (kann bei einem Mehrtage-Import wegen eines gelöschten Belegs eines anderen Tages blockieren; in der Praxis ohnehin unerreichbar, solange die Sperre gilt).
- Wirkung: Ein Tag mit Korrekturbeleg aus `nachtrag` wird nicht mehr still "zurückgezogen" (vorher 200, der Korrekturbeleg und seine Tagesbuchung blieben aktiv, ein erneuter Import ergab 409 `BELEG_VORHANDEN`), sondern gibt 409 `kern_kann_nicht_spiegeln` mit `steuerfaelle: ['KORREKTUR']`.
- **Das gilt heute nur hinter der Test-Tür**, weil die Sperre den Weg ohnehin schließt. Es ist die Vorarbeit für den Kern-Zweig, damit der Fehler dort nicht wiederkehrt.
- **Auslegung (nicht sicher):** Der Auftrag sagt "Korrekturbelege in die Auswertung/Gesamtlogik einbeziehen". Ich habe das als BI M2 gelesen (Belegmenge im Rückzug), weil BI nur dort davon spricht. Die Gesamtauswertung des Kerns (`auswertungFuerJahr`) habe ich nicht angefasst (Kern tabu). Falls etwas anderes gemeint war, ist das offen.

### Punkt 3: Rückfalltests tagesunabhängig

- Ursache (belegt): `legacy_hash` (v2) enthält den Berliner Tag von `createdAt` (`steuerkern/drift.js`, `norm('createdAt')` = `tagVonZeit`). Die Golden-Dateien wurden am 28.11.2026 aufgenommen, die Tests waren damit nur an diesem Tag grün. Die vorhandene Maske `HEUTE` und die Maske für `createdAt` ersetzen den Hash nicht.
- Fix: neue Datei `test/integr-2b2-feste-uhr.mjs` (`mitFesterUhr`): `new Date()` ohne Argument und `Date.now()` liefern während des Szenario-Laufs den **28.11.2026 12:00 UTC** (Berlin 13:00, derselbe Kalendertag), danach wird `Date` zurückgesetzt. Beide Tests (`integr-2b2-rueckfall`, `integr-2b2-rueckfall-formen`) rufen die Szenarien damit auf.
- **Golden nicht neu erzeugt, und das ist der Beleg:** Die feste Uhr steht auf den Aufnahmetag, die bestehenden Golden-Dateien (aus bee6c57 bzw. dem Formen-Golden) bleiben **unverändert und byte-gleich**; die Tests sind damit grün. Das Verhalten ändert sich nicht, es wird nur die Zeit festgehalten. Ein neues Golden hätte den Vergleich mit bee6c57 abgeschwächt (die Hashes wären dann nicht mehr die aus dem Stand vor dem Umbau).
- Proben: mit der Uhr auf den 29.11. werden beide Tests rot (zeigt: Tag ist die einzige Abhängigkeit und der Test erkennt eine Abweichung); mit `TZ=UTC` und `TZ=America/Los_Angeles` grün.

## 2. Tests

Tests zuerst: Commit 2 (rot, 8 von 9 neuen Tests rot, 1 grün als Wächter), Commit 3 (Code, grün).

Neue Datei `test/integr-s3-b9-zurueck-sperre.test.mjs` (10 Tests): Sperre je Steuerfall (DE_UST_AUSGEWIESEN, RC_13B_EU, STEUERFREI_LAUT_ANBIETER, UNKLAR: Status, Code, `grund`, Meldung mit "Rückzug", "Bericht-Storno", "noch nicht", Dokumentenabbild vor und nach identisch, 0 Commits, kein `beleg_pbs_`), Sperre bei unbekanntem Import, festgeschriebenem Tag, Tür nur mit echtem `true`, andere Wege unverändert (buchen, nachtrag, auszahlung_bank, monat_vollstaendig, einstellungen), M2 (Korrekturbeleg aus `nachtrag`), Fremdbelege (anderer Tag, anderer Import) zählen nicht, fehlender Beleg gibt `beleg_fehlt`.
Angepasst: `test/integr-s3-b9-aktionen.test.mjs` (die vier Tests der inneren Rückzugslogik laufen mit der Test-Tür; sonst unverändert, nichts abgeschwächt).

**Mutationsproben** (von Hand, je ein Mutant gegen die zwei Testdateien): Sperre entfernt (7 Tests rot), Tür mit Wahrheitswert statt `=== true` (1 rot), Tag-Filter bei M2 entfernt (1 rot), Import-Filter entfernt (1 rot), M2-Block aus (1 rot), Meldung ohne Hinweis auf den Bericht-Storno (4 rot), fehlender Beleg wird übergangen (zuerst **überlebt**, danach Test `beleg_fehlt` ergänzt, jetzt rot). Alle sieben getötet.

### Vollständige Läufe

Auf sauberer `git archive HEAD`-Kopie (Commit nach den drei Änderungen) mit Nachbar `Kontolux` (App-Worktree, 0ffe5a5, per `git archive`), **ohne Zeitverschiebung**, 29.11.2026 18:02 bis 18:10 MEZ:

| Lauf | Ergebnis |
|---|---|
| `npm test` (node --test) | **1949 Tests, 1949 grün** (vorher 1939: +10 neue Tests) |
| `npm test`, Zeitraum-Lauf (`DATEV_LESEMODUS=zeitraum`) | 149 von 149 grün |
| `npm test`, `scripts/test-skripte.mjs` | 18 ok, 0 fehlgeschlagen, 0 übersprungen |
| `npm test`, zweiter kompletter Lauf | 1949 von 1949, 149 von 149, 18 ok |
| `scripts/test-skripte.mjs` einzeln | 18 ok |
| `node test-integrationen-lokal.mjs`, auch mit `TZ=UTC` | je 86 bestanden, 0 fehlgeschlagen |
| `node scripts/deploy-check.mjs` | "deploy-check OK: Paritätswächter und npm test grün." |

**Rote Tests:** keine. Die zwei Rückfalltests, die vorher an jedem Tag außer dem 28.11. rot waren (BI M1, auch am Stand vor B9), sind jetzt grün; sie waren die einzigen vorher roten Tests.

## 3. Was NICHT geprüft ist

- Kein Browser-, Emulator- oder Produktionstest; kein Test gegen echtes Firestore.
- Nicht geprüft, ob die App (B12/B14) die neue 409-Antwort (`grund: bericht_storno_fehlt`, Feld `meldung`) anzeigt. Der Datenvertrag v5 kennt diesen `grund` nicht (er steht dort für `NICHT_ZURUECKZIEHBAR` nur als "[Annahme]"). Eintrag in den Vertrag (v6) und Text in der App-Oberfläche stehen aus.
- Die Wirkung von M2 auf die Gesamtauswertung ist nicht geprüft (hinter der Sperre unerreichbar). Der Kern-Zweig selbst ist nicht gebaut.
- Die weiteren BI-Punkte (M3, M4, N1 bis N7) sind nicht Teil dieses Pakets und nicht bearbeitet. BI N1 verlangt je einen Test für `istWiderruf` mit Fremdfeld, Drift-Wächter und `bezahlt_am`; nicht gebaut.
- Gesamtlauf nur mit Systemzeitzone Europe/Berlin und für die Rückfalltests zusätzlich mit UTC und Los Angeles; `npm test` komplett nicht in anderen Zeitzonen.

## 4. Offene Zweifel

1. **Reihenfolge der Sperre:** Sie kommt vor `IMPORT_UNBEKANNT` und vor `FESTGESCHRIEBEN`. Das ist die sicherste Variante (nichts lesen), ändert aber, welchen Fehler ein Aufrufer für einen unbekannten Import bekommt. Die App sollte `bericht_storno_fehlt` als Erstes behandeln.
2. **Test-Tür in `deps`:** Eine Test-Hilfe im Produktionscode. Sie ist nur im Code setzbar; wer sie sieht, könnte sie versehentlich in `regelAbhaengigkeiten` einschalten. Die Alternative (innere Logik entfernen und im Kern-Paket neu bauen) verwarf ich, weil BI sie als Grundlage nennt. Beim Kern-Zweig wieder entfernen.
3. **Auslegung Punkt 2** (siehe oben): Falls "Korrekturbelege in die Auswertung" mehr meint als die Belegmenge im Rückzug, ist das nicht erledigt.
4. **Feste Uhr:** Die Tests prüfen weiterhin den Stand bee6c57 für den 28.11.2026. Sollte sich später etwas ändern, das von der echten Uhr abhängt (zum Beispiel Fristen im Worker-Schreibweg), würde die feste Uhr es verdecken; heute ist im Worker-Schreibweg dafür nichts bekannt (nicht systematisch gesucht).
