vertrag_version: 8
basis_version: 7
sha256_inhalt: afecc7280ec5596139e97d927d229995e11106a15bfa6125ad3b6d814cabc70b
stand: 2026-12-05

# Datenvertrag Bericht-Import, Ergänzung Version 8 (Satzfrage beim Buchen)

Verbindlich für Worker (`POST /plattformbericht`, Aktionen `vorschau` und `buchen`) und App (Bericht-Import, Buchen-Dialog). Diese Datei liegt mit gleichem Inhalt in beiden Repos (`docs/plattformbericht-vertrag-v8.md`). Sie ist **additiv** zu Version 6 (`docs/plattformbericht-vertrag.md`) und Version 7 (`docs/plattformbericht-vertrag-v7.md`); beide bleiben unverändert und gelten weiter. Sie enthält keinen Code. Freigabe des Plans: Jona, 05.12.2026. Das ist eine Rechenhilfe, keine Steuer- oder Rechtsberatung.

## 1. Anlass

Einnahmen aus einem Bericht ohne Webhook-Gegenstück (Klasse `fehlt_im_webhook`) bucht der Plan als Sammelbeleg je Tag, Land und Import mit `steuerwahl: 'weiss_nicht'`, Steuerfall `UNBEKANNT` (Version 6, Abschnitt 8; T E-T7). Jeder Tagesbeleg musste danach einzeln über „Beleg klären“ (Klärungsweg P5a, `docs/klaerung-p2-vertrag.md` Abschnitt 17) geklärt werden. Version 8 fragt **einmal beim Buchen** und wendet die Antwort über **denselben** Klärungsweg an.

## 2. Anfrage `buchen`: neues optionales Feld `bestaetigungen.einnahme_satz`

| Feld | Typ | Regel |
|---|---|---|
| `einnahme_satz.wert` | Text | `DE_19`, `DE_7` (Regelbesteuerung: „Alle mit 19 % / 7 % an Kunden in Deutschland“), `KU` (Kleinunternehmer: „Als Kleinunternehmer-Einnahmen ohne Umsatzsteuer buchen“, mit dem Warnhinweis § 14c), `OFFEN` („Gemischt oder weiß ich nicht (später klären)“ bzw. „Später klären“) |
| `einnahme_satz.text_version` | Text | Fassung des gezeigten Fragetextes, nur aus fester Liste im Worker (heute `bericht-satz-v1`). Neue Fassung: zuerst den Worker erweitern, dann die App |

Weitere Schlüssel, unbekannte Werte oder Fassungen: `400 FORM` (`feld: 'bestaetigungen'`), nichts geschrieben. In `zeile_vorschau` und `zeile_entscheiden` (Version 7) ist das Feld nicht erlaubt: `400 FORM` (`feld: 'bestaetigungen'`), weil es dort nie angewandt würde. Ohne das Feld (ältere App) gilt Version 7 unverändert: Antwort, Protokoll, Belege und Beleg-IDs sind byte-gleich.

Die App sendet das Feld nur für Teile, deren Vorschau einen Einnahme-Sammelbeleg plant, und nur mit dem Wert zum Steuerstatus des Tages (`regel`: `DE_19`, `DE_7`, `OFFEN`; `ku`: `KU`, `OFFEN`). Nichts ist vorausgewählt; ohne Antwort ist „Jetzt buchen“ gesperrt.

## 3. Wirkung (Worker)

1. Der Tages-Commit (Plan, Pakete, Index, Belege, Protokoll, Audit) ist **unverändert**: Der Sammelbeleg entsteht wie bisher mit `UNBEKANNT`, gleiche Beleg-ID (`steuerschluessel` `einnahme/-/-/-`), gleiche Signatur.
2. **Nach** dem Commit ruft der Worker für jeden in diesem Aufruf neu geschriebenen Einnahme-Sammelbeleg die Aktion `beleg_klaeren` intern auf (`regelBelegKlaeren`, gleicher Code wie der Dialog), mit:
   - `DE_19` / `DE_7`: `angaben { rechnungsdatum: <Tag>, positionen: [{ satz_bp: 1900 | 700, brutto_cent: <Summe des Belegs> }] }` (Leistungstag = Rechnungstag = Zahltag, wie der Dialog vorbelegt),
   - `KU`: `angaben { rechnungsdatum: <Tag>, ku_einnahme: true }` und `ku_warnung_bestaetigt: true` (die App zeigte den Warnhinweis § 14c wortgleich mit `KU_WARNUNG_BERICHT`),
   - `land_unbekannt_bestaetigt: true` nur bei Belegen ohne Land im Bericht (`land: '-'`): Die Antwort lautet „an Kunden in Deutschland“,
   - feste `anfrage_id` `bs_<sha256(import_id|beleg_id|wert)[0:40]>` (eine Wiederholung trifft die Idempotenz der Klärung).
   Nie bestätigt werden: `einzelbelege_ok` (Belege mit gleichem Betrag um den Zahltag), Doppelt-Marken, abweichende Daten, abweichende Beträge. Greift eine dieser Prüfungen, bleibt der Beleg offen.
3. Alle Schutzprüfungen der Klärung gelten unverändert: Echtheit des Sammelbelegs (Protokoll, Signatur, Pakete), Tag nicht zurückgezogen, keine Korrektur auf den Beleg, Einzelbelege zu den Zahlungen (Kennung: nie klärbar; nur Tag und Betrag: offen), Satzliste am Tag (19/7), Status am Leistungstag (Regel bzw. Kleinunternehmer), Festschreibung neu und alt, Kern streng ohne Blocker, Drift-Gegenprobe, Audit (Aktion `beleg_klaeren`, Details `bericht_satzfrage: <wert>`). Nach der Klärung trägt der Beleg wie beim Dialog `bericht_zahlungsrefs` und `bericht_zahlungsnetz` (Doppelt-Erkennung späterer Webhook-Belege).
4. **Land laut Bericht ungleich Deutschland** (eigener Sammelbeleg, weil das Land Teil des Gruppenschlüssels ist): nie geklärt, nie mit deutschem Satz; Ergebnis `offen`, Grund `ausland`. OSS- und Auslandsfälle bleiben beim bisherigen Weg (Anleitung „Zahlungen aus dem Ausland“ im Dialog).
5. **Schalter:** kein eigener. Geklärt wird nur mit `klaerungsdialog` für das Konto (Kontenliste beachtet). Ohne ihn liefe die Doppelt-Erkennung späterer Webhook-Belege nicht (`sammelbelegDoppelt` hängt am selben Schalter); dann Grund `aus`, der Beleg bleibt offen.
6. `OFFEN`: nichts wird geklärt, Grund `spaeter`.
7. Ein Fehler in Schritt 2 ändert den geschriebenen Import nie; der Beleg bleibt offen wie ohne Antwort und ist über „Beleg klären“ klärbar.

**Speicherung der Antwort:** an jedem geklärten Beleg in `steuer.migration.klaerung.bericht_satzfrage { wert, text_version, am }` (zusätzlich zu den Feldern der Klärung, u. a. `bericht_sammelbeleg`, `land_unbekannt_bestaetigt`, `ku_einnahme`); im Protokoll `bestaetigungen.einnahme_satz { wert, text_version, am }` (letzte Antwort des Imports). Die App merkt sich die Antwort zusätzlich in `profil/settings.plattform_einnahme_satz.<plattform> { wert, bestaetigt_am, hinweis_version }`, nur als Vorschlag für den Knopf „Wie zuletzt“ (nicht maßgeblich).

**Korrigieren:** „Klärung zurücknehmen“ (`beleg_klaerung_zuruecknehmen`, unverändert, auch ohne Schalter) stellt den offenen Beleg her; danach neu klären. Oder den Tag zurückziehen (`zurueckziehen`, unverändert; der Gegenbeleg hebt den geklärten Beleg auf).

## 4. Antworten

- `buchen`, nur wenn `einnahme_satz` gesendet wurde: zusätzliches Feld `einnahme_satz { wert, belege: [{ beleg_id, land, ergebnis: 'geklaert', steuerfall } | { beleg_id, land, ergebnis: 'offen', grund }] }`. Gründe: `ausland`, `spaeter`, `aus`, `fehler` und jeder Grund der Klärung (z. B. `bericht_einzelbelege_moeglich`, `bericht_einzelbelege_vorhanden`, `status_kleinunternehmer`, `status_nicht_kleinunternehmer`, `zeitraum_festgeschrieben`, `satzliste_datum`).
- `vorschau`: zusätzliches Feld `steuerstatus` (`regel` | `ku`, Status am Tag laut Steuerprofil). Ältere Apps lesen es nicht.

## 5. App

- Fragt nur, wenn `klaerungsdialog` für das Konto an ist und die Vorschau Einnahme-Sammelbelege mit Land `DE` oder ohne Land plant. Ohne den Schalter: keine Frage, kein Verweis auf „Beleg klären“, Erklärung mit anderem Weg (Verkäufe einzeln im Beleg-Formular, Tag zurückziehen).
- Belege mit anderem Land: Erklärung ohne Frage, Weg über „Wie geht es weiter?“ am Beleg (mit Schalter) bzw. Beleg-Formular und Zurückziehen (ohne).
- Ausblick unter der Frage: was danach sofort zählt bzw. offen bleibt und wie man es klärt; Ergebnis je Tag: geklärte und offene Tagesbelege mit Grund und Weg.
- „Wie zuletzt“ übernimmt die letzte Antwort derselben Fassung erst auf Klick (nie vorausgewählt).
- Steuerart der Gebühren in einfacheren Worten, Fassung `bericht-steuerart-v2` (rechtliche Aussage wie `bericht-steuerart-v1`), „Wie zuletzt“ wie bisher. Der Dialog „Entscheidung je Zeile“ (Version 7) behält `bericht-steuerart-v1`.
- Originaldatei „Wie zuletzt“: aus `plattformbericht_status/<plattform>` (`original_archiv`, `original_archiv_hinweis_version`); angeboten nur bei gleicher Fassung des Textes (eine Zusage „ich bewahre 10 Jahre auf“ gilt nur für ihren Wortlaut) und wenn die Wahl diesmal möglich ist; war es Kontolux und geht das diesmal nicht, steht ein Hinweis da, nie still „selbst“.

## 6. Kleinunternehmer (Prüfung)

Die Webhook-Einnahme eines Kleinunternehmers wird ohne Rückfrage `A_KU`, wenn der Integrationssatz `keine` ist, Inland laut signierten Plattformdaten, Euro (Worker `steuerkernEingabeAusBeleg`, P1b). Der Bericht kennt weder den Steuerausweis auf der Rechnung noch (oft) das Land. Der Klärungsweg verlangt deshalb für Bericht-Sammelbelege ausdrücklich die Bestätigung des Warnhinweises § 14c und bei fehlendem Land die Bestätigung „Deutschland“. Version 8 fragt beides in **einer** Bestätigung (keine Satzfrage); ohne sie (`OFFEN`) bleibt der Beleg offen. Ein Buchen ganz ohne Rückfrage ist durch den vorhandenen Code nicht gedeckt.

## 7. Gleichlauf und Prüfsumme

Werte (`DE_19`, `DE_7`, `KU`, `OFFEN`), Fassung (`bericht-satz-v1`), Feldname `einnahme_satz` und Warnhinweis sind in App und Worker gleich (Tests `scripts/test-bericht-satz-app.mjs` der App, `test/bericht-satz-worker.test.mjs` des Workers). Prüfsumme wie Version 6, Abschnitt 0 (`sha256_inhalt` über die Datei ohne diese Zeile).

## 8. Deploy

Worker vor der App. Mit dem neuen Worker und alter App bleibt alles wie in Version 7 (Feld fehlt). Keine Änderung an Firestore-Regeln (`profil/settings` schreibt der Eigentümer schon heute).
