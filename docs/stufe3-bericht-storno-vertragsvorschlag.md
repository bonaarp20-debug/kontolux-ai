# Bericht-Storno: Vorschlag für Änderungen am Datenvertrag (zur Abstimmung mit dem Zweig profil-v6)

Stand 30.11.2026. **Vorschlag, keine Vertragsänderung auf diesem Zweig.** `docs/plattformbericht-vertrag.md` (v5) bleibt unverändert; der Zweig `profil-v6` mit Vertrag v6 ist noch nicht gemergt. Die Felder unten sind im Worker (Zweig `bericht-storno`) schon umgesetzt, additiv und für alte Clients unschädlich (optional beziehungsweise zusätzliche Antwortfelder).

## 1. Anfrage `zurueckziehen` (Abschnitt 7.7)

| Feld | Neu | Regel |
|---|---|---|
| `grund` | optional | Text, nach Trim 5 bis 300 Zeichen, keine Steuerzeichen (U+0000 bis U+001F, U+007F). Fehler: 400 `FORM`, `feld: "grund"`. Wirkung: steht als `storno_grund` (getrimmt) an jedem Gegenbeleg `beleg_pbs_`. Nicht im Audit, nicht in Logs. |

Empfehlung für v6: `grund` zur **Pflicht** machen (BI N3, Muster Kassen-Storno). Heute optional, damit die vorhandene App (v5) nicht bricht. Die Signatur `bericht_sig` deckt weiter nur `bericht` ab; `storno_grund` ist ein Zusatzfeld des gesperrten Gegenbelegs.

## 2. Antwort 200 `zurueckgezogen`

| Feld | Neu | Bedeutung |
|---|---|---|
| `hinweis` | nur wenn zutreffend | `"voranmeldung_berichtigen"`: Mindestens ein betroffener Umsatzsteuer-Zeitraum ist schon vorbei (Ende vor dem heutigen Tag) und nicht festgeschrieben. Das Paar nimmt die Wirkung im Zeitraum des Originals zurück; eine bereits abgegebene Voranmeldung wäre dann zu berichtigen. |
| `zeitraeume` | zusammen mit `hinweis` | Liste der Zeitraum-IDs (`ust-JJJJ-Qn` oder `ust-JJJJ-MM`), sortiert. Nur Umsatzsteuer, nie `euer-`. |

Ohne betroffenen vergangenen Zeitraum fehlen beide Felder. Textvorschlag für die App (kein Fertigtext im Worker, Paket 4): "Für diesen Zeitraum kann die Umsatzsteuer-Voranmeldung schon abgegeben sein. Prüfe sie und berichtige sie gegebenenfalls." Keine Rechtsberatung, kein Hinweis auf Fristen.

## 3. Antwort 409 `NICHT_ZURUECKZIEHBAR` (Abschnitt 6 und 7.7, Fehlertabelle)

Bisher steht nur "[Annahme]: Beleg oder Tag festgeschrieben, oder Import nicht gebucht". Vorgeschlagen, vollständig zu führen:

| `grund` | Zusatzfelder | Ursache |
|---|---|---|
| `nicht_gebucht` | | Tag nicht gebucht oder ausgenommen |
| `festgeschrieben` | `zeitraum`, `weg: "entsperren"` | Der Tag, ein Zeitraum des Gegenbelegs **oder ein Zeitraum des Originals** ist festgeschrieben |
| `paket_fehlt`, `beleg_fehlt`, `beleg_unecht` | | Daten des Imports unvollständig oder verändert (Signatur) |
| `kern_kann_nicht_spiegeln` | `meldung`, `steuerfaelle[]`, `belege` | Der Kern rechnet das Paar nicht auf null (Gegenprobe). `steuerfaelle` nennt **nur die nicht auflösbaren** Steuerfälle (Kern-Namen, `KORREKTUR` für Korrekturbelege), `belege` deren Zahl. Nichts geschrieben. |
| `korrektur_vorhanden` | `meldung`, `belege` | Eine andere Korrektur oder ein Storno (zum Beispiel aus der App) zeigt auf einen Beleg des Imports (`steuer.bezug.storniert_beleg_id` oder `korrigiert_beleg_id`). Nichts geschrieben. |

`meldung`: deutscher Text für den Nutzer, die App zeigt ihn unverändert. Die frühere Sperre `bericht_storno_fehlt` (nur B9-Zwischenstand, nie ausgeliefert) entfällt.

## 4. Abgrenzungen, die der Vertrag nennen sollte

- **Fremdwährung:** Ein Berichtbeleg mit Fremdwährungsangaben wird nicht über den Kern aufgehoben; die Gegenprobe ordnet ihn als nicht auflösbar ein. Er ist **nie zurückziehbar** (409 `kern_kann_nicht_spiegeln`). Heute buchen Berichtimporte nur Euro-Belege.
- **Tag-Definition:** Der Worker setzt `wirkdatum` des Gegenbelegs auf `tag` der Aktion. Der Kern verlangt, dass `wirkdatum` dem Tag des Originals entspricht (`leistung.bis`, sonst `rechnungsdatum`, sonst `wirkdatum`). Bei allen vom Worker angelegten Belegen sind beide gleich (Gebühren und Einnahmen: Leistungstag = Tag; Korrekturbelege: Wirkdatum = Tag). Weicht ein Original ab, lehnt die Gegenprobe ab (409 `kern_kann_nicht_spiegeln`), es wird nichts geschrieben.
- **OSS-Schwelle:** `Steuerkern.ossSchwelle` (`auswertung.js`) liest die Belege roh, nicht die um das Paar bereinigte Liste. Ein zurückgezogener Berichtbeleg zählt dort weiter mit, **falls** er ein OSS-Beleg (`steuer.oss`) wäre. Berichtbelege tragen kein `steuer.oss` (Gebühren, Einnahme-Sammelbeleg ohne Original); der Vorbehalt ist deshalb theoretisch, aber nicht ausgeschlossen, solange der Bericht-Import keine OSS-Zuordnung bekommt.
- **Berichtbelege in der App:** nicht korrigierbar, nicht stornierbar, nicht löschbar; das Zurücknehmen geht nur über `zurueckziehen`. Auf Regel-Ebene (Firestore) gibt es dafür keine Sperre gegen neue Korrekturbelege mit Bezug auf `beleg_pb_…`; die Gegenprobe (`korrektur_vorhanden`) und der Kern (hängende Korrektur lässt ein Paar stehen) fangen das ab, aber eine Korrektur **nach** dem Rückzug (App-Altstand, anderer Client) löst das Paar rückwirkend auf, auch in einem festgeschriebenen Zeitraum. Offen für v6: serverseitige Sperre oder Prüfung beim Anlegen von Korrekturbelegen mit Bezug auf Berichtbelege.
