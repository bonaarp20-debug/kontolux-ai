# Korrektur M2 (Gegenlesung AZ): selbst gesetztes `gesperrt_durch` bei Festschreibung und Kasse

Stand 28.11.2026, Worker-Zweig `integrationen`. Nichts deployt, nichts gepusht oder getaggt. `steuerkern/`, `wrangler.toml`, `firestore.rules`, `config/features` und der Datenvertrag sind unverändert. Das ist keine Steuer- oder Rechtsberatung.

## 1. Befund

AZ M2: Die Firestore-Regeln lassen den Client an selbst angelegten (ungesperrten) Belegen fast alle Felder schreiben, auch `gesperrt_durch`, `quelle`, `bericht`, `bericht_sig`. Verboten sind nur `gesperrt: true` und IDs mit Präfix `kasse_`. Die Festschreibung (`regel/festschreibung.js`, `sperrBloecke`) hängte `gesperrt_durch` nur an (`appendMissingElements`), und `istEchterKassenbeleg` (`regel/kasse.js`) prüfte keine ID.

Im Test (vor der Änderung rot) zeigten sich zwei Angriffe:

1. **Selbstfälschung und Selbstblockade (AZ M2).** Beleg mit `gesperrt_durch: ['plattformbericht']` oder `['kasse']`, `gesperrt` fehlt oder `false`. Nach der Festschreibung stand dort `['plattformbericht', 'ust-2026-Q3']` mit `gesperrt: true`. Der Beleg sah wie ein echter Bericht- oder Kassenbeleg aus, und die Rücknahme ließ ihn dauerhaft gesperrt (`gesperrt_durch: ['plattformbericht']`).
2. **Neu gefunden beim Test: Beleg wird nie gesperrt.** Beleg mit `gesperrt_durch: [<periodeId>]` und ohne `gesperrt: true`. `sperrtSchon` prüfte nur `gesperrt_durch.includes(periodeId)`. Der Beleg galt als schon gesperrt, kam nicht in die Sperrliste und blieb im festgeschriebenen Zeitraum für den Client änderbar. Das ist die ernstere Richtung (GoBD-Sperre umgehbar), im selben Code und mit derselben Ursache.

Rot (vor der Änderung): `M2 Angriff 1` (`actual ['plattformbericht','ust-2026-Q3']`, erwartet `['ust-2026-Q3']`), `M2 Angriff 2` (`gesperrt` `undefined`, erwartet `true`), `M2 Angriff 3` (wie 1, über mehrere Aufrufe). Der Kassentest (Abschnitt 3) lieferte `200` statt `409`.

## 2. Änderung

**`regel/festschreibung.js`**
- Einziges Merkmal "echt gesperrt" ist `gesperrt === true` (nur der Server setzt es; Hilfe `belegIstServerGesperrt`).
- `sperrtSchon` zählt einen Beleg nur dann als schon gesperrt, wenn er server-gesperrt ist **und** die Periode in `gesperrt_durch` steht. Damit entfällt Angriff 2.
- Beim Aufbau der Sperrliste (`festschreiben`, `sperre_nachholen`) trägt ein nicht server-gesperrter Beleg den Eintrag `id|updateTime|u` (sonst unverändert `id|updateTime`). Der Eintrag liegt nur vorübergehend im Festschreibungsdokument (`sperre.offen`).
- `sperrBloecke` schreibt für `|u`-Einträge `gesperrt: true` und `gesperrt_durch: [periodeId]` (**neu gesetzt**, Maske beider Felder, gleiche `updateTime`-Vorbedingung wie zuvor). Alle anderen Einträge laufen unverändert als Anhängen per Transform.
- Alte, schon gespeicherte `offen`-Einträge (ohne `|u`, laufende Festschreibung beim Deploy) verhalten sich wie vorher (Anhängen, sichere Richtung). Ein `updateTime` ist ein Zeitstempel und nie `u`, die Kennung ist eindeutig.
- Die Rücknahme (`entsperrBloecke`) ist unverändert: Sie entfernt die Periode, `gesperrt` folgt `rest.length > 0`. Ein selbst angelegter Beleg wird so nach der Rücknahme wieder frei.

**`regel/kasse.js`**: `istEchterKassenbeleg(x, id)` verlangt zusätzlich die ID `kasse_...`. Die vier Aufrufstellen (Ähnlichkeitsprüfung, Retouren zu einem Verkauf, Verkaufsbeleg und Retourenbeleg beim Retouren-Storno) übergeben die ID. Echte Kassenbelege tragen immer diese ID (`kassenBelegId`, Retoure `_rNNN`, Storno), und die Regeln lassen den Client keine solche ID anlegen. Alle 370 Kassentests blieben ohne Änderung grün, also gibt es keine Verhaltensänderung für echte Kassenbelege. Zusätzlicher Nutzen: Belege, die eine frühere Festschreibung schon zu "gesperrt mit `kasse`" gemacht hat (Altbestand), zählen jetzt nicht mehr als Kassenbeleg.

**`regel/beleg-echtheit.js` (neu)**: `belegIstServerGesperrt`, `idHatKassenPraefix`, `BERICHT_BELEG_PRAEFIX`, `berichtBelegPruefen` (Schnittstelle für B9/B15).

## 3. Tests

- `test/m2-festschreibung-selbstbeleg.test.mjs` (4): Angriff 1, Angriff 2, Angriff 3 (gemischte Belege, mehrere Aufrufe, Beleg außerhalb des Zeitraums byte-gleich), Rückfall-Zufallsprobe (25 Konten, feste Saat, nur server-gesperrte und normale Belege: Ergebnis gleich dem alten Modell "angehängt in alter Reihenfolge", Rücknahme stellt den Ausgang her).
- `test/m2-beleg-echtheit.test.mjs` (3): Hilfsfunktionen, auch fail-closed ohne Signaturprüfer.
- `test/kasse.test.mjs` (1): Dokument mit `quelle kasse`, `gesperrt true`, `gesperrt_durch ['kasse', ...]` ohne `kasse_`-ID löst die Ähnlichkeitsprüfung aus, mit `kasse_`-ID nicht.
- Angepasst: `test/regel-festschreibung.test.mjs` (Konflikttest): Der Haken erkannte den Sperr-Commit am Feld `updateTransforms`. Ungesperrte Belege werden jetzt per Maske geschrieben, der Haken erkennt beide Formen. Das Prüfziel (409 `BELEG_GEAENDERT`) ist unverändert.

## 4. Rückfall gegen den Stand bee6c57

Eigene Probe (nicht im Repo, Scratchpad `m2-vs-bee.mjs` und `m2-vs-vor.mjs`): zufällige Belegbestände (je 1 bis 25 Belege, server-gesperrt mit zufälligen Perioden oder normal), je acht Aufrufe (festschreiben in drei Zeiträumen, pruefen, ruecknahme, erneut festschreiben, ruecknahme, abbrechen), alter und neuer Code gegen denselben Fake-Firestore.

- 240 Läufe, 3.149 Belege (vier Saaten zu je 60 Läufen): alle Belegdokumente nach jedem Lauf **byte-gleich** zu `bee6c57`. Gegen den Stand unmittelbar vor M2 (`e6a9c11`) zusätzlich alle Dokumente außer der Audit-Kette sowie Zahl und Art der Audit-Einträge gleich.
- Die Audit-Hashkette weicht ab (Bestandteil des Hashes ist die vorübergehende `sperre.offen` mit dem Zusatz `|u` für nicht gesperrte Belege). Gegen `bee6c57` weichen außerdem `kern_version` und die davon abhängigen Felder der Festschreibung ab: Das ist der Kern -28 gegen -26, nicht M2.
- Die Probe schlägt an, sobald Belege mit selbst gesetztem `gesperrt_durch` im Bestand sind (60 von 60 Läufen ungleich), ist also nicht wirkungslos.

## 5. Läufe (saubere `git archive HEAD`-Kopie)

| Lauf | Ergebnis |
|---|---|
| `node --test test/*.test.mjs` | 1.743 Tests, 1.743 grün, 0 rot |
| Zeitraum-Lauf (`DATEV_LESEMODUS=zeitraum`, sieben DATEV-Testdateien) | 149/149 |
| `scripts/test-skripte.mjs` | 18 ok, 0 fehlgeschlagen, 0 übersprungen |
| `node test-integrationen-lokal.mjs` | 86 bestanden, 0 fehlgeschlagen |
| `TZ=UTC node test-integrationen-lokal.mjs` | 86 bestanden, 0 fehlgeschlagen |
| `scripts/deploy-check.mjs` im echten Arbeitsbaum (`../Kontolux` = App-Arbeitsbaum `integrationen`) | Exit 0: Paritätswächter byte-gleich, `npm test` grün |

Hinweis: In der Scratchpad-Kopie findet `deploy-check` über `../Kontolux` einen anderen App-Stand (Kern -26) und meldet die Kopie als veraltet (13 Meldungen). Das ist vor und nach M2 gleich und kommt nicht von diesen Änderungen.

## 6. Hinweise für B9 und B15

- **Echter Bericht-Beleg** nie allein an `quelle`, `gesperrt_durch` oder ID erkennen. `berichtBelegPruefen({ id, daten, protokollBelegIds, sigPruefen })` verlangt der Reihe nach: Präfix `beleg_pb_`, ID in `plattformimporte.beleg_ids` (oder Paket `beleg_ids`), `gesperrt === true` mit `plattformbericht` in `gesperrt_durch`, `bericht_sig` vorhanden, `sigPruefen` liefert `true`. Ohne `sigPruefen` liefert die Funktion nie "echt" (`SIG_PRUEFUNG_FEHLT`), eine werfende oder falsche Prüfung gibt `SIG_UNGUELTIG`.
- **Mit B9 zu tun:** `sigPruefen` bauen (HMAC über `uid`, `beleg_id` und das kanonische JSON von `bericht`, Vertrag Abschnitt 10.2), `protokollBelegIds` aus dem Protokoll laden und die Funktion an allen Stellen aufrufen, die einen Beleg als Bericht-Beleg behandeln (Storno, Tagesbuchung, Rückbuchung). In B15 (Prüferexport) und im Konsistenzwächter Belege mit `quelle: plattformbericht_*`, die nicht echt sind, melden.
- **M1 (Präfix-Schutz `beleg_pb_` in den Regeln)** ist Voraussetzung für "ID `beleg_pb_` stammt vom Worker". Diese Korrektur ändert die Regeln nicht (Auftrag). Ohne M1 beweist das Präfix allein nichts, deshalb die Kette aus Protokoll und Signatur.
- **Nicht angefasst:** `steuerkern/drift.js:200` und `regel/datev-kasse.js:56` (`istKasseTagesbeleg`) prüfen ebenfalls Felder ohne ID. Der Kern darf in diesem Auftrag nicht geändert werden. Bei einem späteren Kern-Wechsel dieselbe ID-Prüfung ergänzen.
- Selbst angelegte Belege, die vor dieser Korrektur schon festgeschrieben und dabei angehängt wurden (`gesperrt_durch: ['plattformbericht', 'ust-...']`), bleiben im Bestand. Beim nächsten Entsperren verlieren sie nur die Periode. Eine Bereinigung wäre eine eigene Wartungsaufgabe (nicht Teil von M2).
