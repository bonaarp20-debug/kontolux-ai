# Stufe 3, Paket 3: Bericht-Storno (Konzept vor dem Bau)

Stand 30.11.2026, Zweig `bericht-storno` (Worker und App, je ein eigener Worktree unter `integr-wt3`), Ausgang `integrationen` (Worker a030a19, App 0ffe5a5). Nichts deployt, nichts gepusht. Keine Steuer- oder Rechtsberatung.

## 1. Problem (belegt, eigene Probe 30.11.)

`zurueckziehen` schreibt Gegenbelege (`beleg_pbs_`), aber die Gesamtauswertung (`Steuerkern.auswertungFuerJahr`) bleibt falsch:

| Fall | vor dem Rückzug | nach dem Rückzug (Test-Tür an) |
|---|---|---|
| DE_UST_AUSGEWIESEN (Gebühr 11,90) | Vorsteuer 1,90, Ausgaben 11,90 | **unverändert**; der Gegenbeleg läuft in R-KOR-13 (vorläufig, ohne Wirkung) |
| UNKLAR (UNBEKANNT) | 1 nicht berücksichtigt | **2** nicht berücksichtigt (Storno wegen `korrektur_original_nicht_gerechnet` ausgeschlossen) |
| RC_13B_EU, STEUERFREI_LAUT_ANBIETER | Kz 46/47/67, EÜR 183 | Worker sperrt (409), Kern kann es nicht |

Ursache: Für den Präfix `beleg_pb_` gibt es im Kern keinen Zweig wie `kassenStornoWirkungen` (`steuerkern/wirkung.js`, KERN-26) für `kasse_`. Alle Korrekturen laufen sonst über R-KOR-01/05/13 (Rückzahlungslogik, § 17 UStG).

## 2. Ansatz: Paar-Neutralisierung im Kern (Kern 2026.11.28-29)

Der Kassen-Storno spiegelt die Wirkungen des Originals mit umgekehrtem Vorzeichen. Das ist für Berichtbelege zu fein: Es müssten alle Rollen (`vorsteuer`, `rc_umsatz`, `rc_vorsteuer`, EÜR 183/185, UNBEKANNT-Zwischenwerte) einzeln gespiegelt werden, und der Storno eines UNBEKANNT-Belegs wäre nie "gerechnet". Der Rückzug ist aber kein § 17-Fall, sondern die Berichtigung eines **Erfassungsfehlers**: Original und Storno sollen zusammen **keine** Wirkung haben, im Zeitraum des Originals.

Darum, am Anfang von `alleWirkungen` (vor allen anderen Schritten):

- Ein Paar (Original `beleg_pb_…`, Storno `beleg_pbs_…`) wird **neutralisiert**: beide werden im Speicher als `wirkungslos` behandelt (Kopie, nichts wird gespeichert; derselbe Mechanismus wie bei stornierten Altbelegen, `steuer.wirkungslos`). Sie erzeugen in keiner Kennzahl, keiner Zeile und keinem "nicht berücksichtigt" mehr etwas.
- Alle Steuerfälle sind damit gleich behandelt (gerechnet, ausgeschlossen oder UNBEKANNT), ohne Rollen nachzubauen.
- **Strenge Voraussetzungen, sonst bleibt alles wie heute (fail-safe):**
  Storno: ID `beleg_pbs_…`, `beleg_art storno`, Grund `rueckabwicklung`, `herkunft.weg plattformbericht`, Bezug `storniert_beleg_id` mit Präfix `beleg_pb_`, nicht wirkungslos.
  Original: gleiche ID gefunden, `herkunft.weg plattformbericht` oder `plattformbericht_<Plattform>` (Korrekturbelege aus nachtrag), selbst kein Storno, nicht wirkungslos.
  Spiegelung: gleicher Steuerfall und gleiche Richtung, gleich viele Positionen, je Position Netto, Steuer und Satz genau entgegengesetzt, Summe entgegengesetzt, Währung gleich.
  Wirkdatum des Stornos = Tag des Originals (`leistung.bis`, sonst `rechnungsdatum`).
  Höchstens ein Storno je Original, keine doppelte Beleg-ID.
  Keine andere lebende Korrektur auf dasselbe Original (sonst bliebe sie hängen).
- Nichts davon greift ohne `beleg_pbs_`-Belege: das Verhalten ohne Berichte ist unverändert (Rückfalltest gegen Kern -28 aus git).

## 3. Abgrenzung

- **Kern:** nur `steuerkern/wirkung.js` (eine neue Funktion, ein Aufruf in `alleWirkungen`), `VERSION.js` (-29), `MANIFEST.json`, Golden-Versionsstempel, Worker-Kopie per `sync-steuerkern.mjs`. Keine neue Kern-Option (der Zweig greift nur bei `beleg_pbs_`; der Schalter bleibt der Worker-Notaus `bericht_import`).
- **Worker (`regel/plattformbericht-aktionen.js`):** Sperre `bericht_storno_fehlt` und Test-Tür `deps.berichtStornoVorhanden` entfallen. `STORNO_SPIEGELBAR` (Annahme der Fälle) entfällt. An ihre Stelle tritt eine **Gegenprobe zur Laufzeit**: Original und Storno der Tages-Belege werden durch `Steuerkern.alleWirkungen` gerechnet; nur wenn **keine einzige** Wirkung übrig bleibt, wird geschrieben. Sonst 409 `NICHT_ZURUECKZIEHBAR`, `grund kern_kann_nicht_spiegeln` (nichts geändert). Das gilt für jeden Steuerfall, auch für künftige.
- **Festschreibung:** Der Storno heute prüft nur die Zeiträume seines eigenen Wirkdatums. Weil das Paar die Wirkung des **Originals** aufhebt (bei RC kann die Entstehung der Steuer nach § 13b in den Folgemonat fallen), prüft der Worker zusätzlich die Zeiträume des Originals (`wirkPerioden`). Ein festgeschriebener Zeitraum sperrt wie bisher (409 `festgeschrieben`).
- **DATEV-Export (Nachtrag nach dem Bau, Fund aus der Probe):** Der Export rechnet nicht über den Kern, sondern mit eigener Korrekturlogik. Ohne Eingriff bliebe die Gebühr im Stapel und es erschiene die Warnung "Storno ohne Rückzahlung". Darum nimmt `worker.js` (Datev-Export) Berichtbeleg und Gegenbeleg eines Paars aus der Belegliste (`Steuerkern.berichtStornoPaarIds`, dieselbe Paarbildung wie der Kern). Ohne `beleg_pbs_` bleibt die Liste unverändert.
- **App-Regeln:** `firestore.rules` verbietet dem Client nur `beleg_pb_`, nicht `beleg_pbs_` (BI N5). Da der Kern dem Präfix jetzt eine Wirkung gibt, wird die Regel auf `beleg_pbs?_` erweitert (gleiches Budget).
- **Nicht Teil:** Oberfläche (B14/B18), Vertrag v6 (Feld `grund`, BI N3), Deploy, Kassenbuch, UStVA-Fristen (berichtigte Voranmeldung ist Sache des Nutzers, kein Hinweis im Kern).

## 4. Fälle

| Steuerfall | Kern (Paar) | Worker |
|---|---|---|
| DE_UST_AUSGEWIESEN (E_INLAND_VORSTEUER) | Kz 66 und EÜR 183/185 entfallen | frei, wenn Gegenprobe leer |
| RC_13B_EU (E_13B_EU_DL) | Kz 46/47/67 und EÜR 183 entfallen (nur mit Option `rc_eingang`; ohne sie war das Original schon "ausgeschlossen", das Paar entfällt ebenso) | frei, wenn Gegenprobe leer |
| STEUERFREI_LAUT_ANBIETER (E_INLAND_OHNE_VORSTEUER) | EÜR 183 entfällt | frei, wenn Gegenprobe leer |
| UNKLAR (UNBEKANNT) | Zwischenwert und "nicht berücksichtigt" entfallen | frei, wenn Gegenprobe leer |
| Einnahme-Sammelbeleg, Korrekturbeleg aus `nachtrag` | gleiche Regel (jedes Original mit Spiegel-Storno) | wird mitgenommen (BI M2), Gegenprobe entscheidet |
| alles, was die Gegenprobe nicht leer bekommt | bleibt wie heute | 409 mit klarer Meldung, nichts geschrieben |

## 5. Risiken

1. **Kern -29 muss in App und Worker zugleich laufen.** Ein Client mit Kern -28 rechnet ein Paar weiter wie bisher (Original bleibt, Storno vorläufig). Darum: erst App mit Kern -29 ausrollen, dann den Worker mit `zurueckziehen`; Deploy-Reihenfolge im Bericht.
2. **Rückwirkende Änderung eines Zeitraums.** Das Paar nimmt die Wirkung im Zeitraum des Originals zurück (wie der Kassen-Storno). Ist die Voranmeldung schon abgegeben, ist eine berichtigte Voranmeldung nötig. Festschreibung schützt, ein Hinweistext dazu gehört in die Oberfläche (nicht in diesem Paket).
3. **Echtheit.** Der Kern prüft keine Signatur. Er verlässt sich darauf, dass nur der Worker `beleg_pbs_` anlegt (App-Regel, oben) und dass die Dokumente gesperrt sind.
4. **Spurlos in den Zahlenlisten.** Das Paar taucht in Kennzahlen und Zahlenlisten nicht mehr auf. Nachvollziehbar bleibt es über Beleg, Gegenbeleg (`storno_von`, `storno_am`), Protokoll `tage_zurueckgezogen` und das Änderungsprotokoll `bericht_zurueckziehen`.
5. **Größere Eingriffe wären nötig,** wenn die Gegenprobe oder der Rückfalltest zeigt, dass andere Pfade (OSS-Vorbereitung, Anlagegut, `geschenkePruefen`) die Belege vor dem Paar sehen. Deshalb sitzt die Neutralisierung ganz am Anfang. Zeigt ein Test das Gegenteil, wird nur der sichere Teil gebaut und gemeldet.
