vertrag_version: 7
basis_version: 6
sha256_inhalt: 4d3243fd8b26dd7f80d271ad1b6f5b47f5b6ce222c5f266bc5f2fa71fc85f661
stand: 2026-12-02

# Datenvertrag Bericht-Import, Ergänzung Version 7 (Entscheidung je Zeile)

Verbindlich für Worker (`POST /plattformbericht`) und App (Bericht-Import). Diese Datei liegt mit gleichem Inhalt in beiden Repos (`docs/plattformbericht-vertrag-v7.md`). Sie ist **additiv** zu Version 6 (`docs/plattformbericht-vertrag.md`, unverändert, eigene Prüfsumme): Alle Aktionen, Felder, Codes und Antworten aus Version 6 gelten weiter. Sie enthält keinen Code. Das ist eine Rechenhilfe, keine Steuer- oder Rechtsberatung; der Nutzer verantwortet seine Entscheidungen. Konzept und Begründung: `docs/klaerung-p5b-konzept.md`.

## 1. Geltung und Rückfall

- Neue Aktionen: `zeile_vorschau`, `zeile_entscheiden`, `zeilen_ausnehmen`. Alle drei hängen am Worker-Schalter `bericht_zeilen_entscheiden` (`config/features`, Standard aus; fehlt der Name oder ist das Dokument nicht lesbar, gilt „aus“).
- **Schalter aus:** Der Endpunkt kennt die Aktionen nicht. Antwort 400 `AKTION_UNBEKANNT` wie für jede unbekannte Aktion; es wird nichts gelesen außer der Konfiguration, nichts geschrieben. Plan, Protokoll, Pakete, Belege, Audit und alle Antworten der Aktionen aus Version 6 sind dann **byte-gleich** zu Version 6 (Rückfalltest).
- **Schalter an:** `bericht_import` (und für PayPal `bericht_import_paypal` bei Zeilen von PayPal, für die Profile aus 4.9 das Opt-in) gelten **zusätzlich**; fehlt eines, antwortet der Endpunkt wie in Version 6 (503 `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`, `UNGEPRUEFT_NICHT_BESTAETIGT`). `zeile_entscheiden` für ein Profil mit `nur_vorschau` ist 403 `NUR_VORSCHAU`.
- Schon geschriebene Entscheidungen, Pakete und Belege bleiben nach dem Abschalten gültig und lesbar (der Kern liest sie unabhängig vom Schalter); der Rückzug eines Tages (`zurueckziehen`) nimmt sie mit.

## 2. Prüfreihenfolge

Wie Version 6, Abschnitt 7.1: Grundprüfung, Schalter `bericht_import`, Steuerprofil, AGB-Mindestfassung (fail-closed), Aktion bekannt und Positivliste (jetzt auch mit `bericht_zeilen_entscheiden`), Formprüfung. `zeile_vorschau` schreibt nie (wie `vorschau`, ohne Kern-Modus und Schlüssel); `zeile_entscheiden` und `zeilen_ausnehmen` verlangen zusätzlich den Kern-Modus „an“ (sonst 503 `VORUEBERGEHEND_ABGESCHALTET`, `grund: KERN_AUS`) und `zeile_entscheiden` den Signaturschlüssel (503 `SCHLUESSEL_FEHLT`). Ein `:commit` je Aufruf, bei Konflikt höchstens 3 Wiederholungen der ganzen Prüfung, danach 409 `KONFLIKT`.

## 3. Anfragefelder (Positivliste, rekursiv; jedes unbekannte Feld ist `SCHLUESSEL_UNBEKANNT`)

| Aktion | Felder | Pflicht |
|---|---|---|
| `zeile_vorschau` | `plattform`, `konto_ref`, `import_id` (32 hex), `tag`, `z` (32 hex), `entscheidung`, `bestaetigungen` | `plattform`, `import_id`, `tag`, `z` |
| `zeile_entscheiden` | wie `zeile_vorschau` | zusätzlich `entscheidung` |
| `zeilen_ausnehmen` | `plattform`, `konto_ref`, `import_id`, `tag`, `zeilen` | alle außer `konto_ref` |

`entscheidung` hat je Art genau diese Felder (andere Felder der Liste für eine Art sind `FORM`, nicht in der Liste `SCHLUESSEL_UNBEKANNT`); `bestaetigt` muss bei `zeile_entscheiden` `true` sein (der Nutzer hat aktiv bestätigt, keine Vorauswahl), bei `zeile_vorschau` darf es fehlen:

| `art` | Felder | Regel |
|---|---|---|
| `schon_erfasst` | `beleg_ids`, `betrag_abweichung_bestaetigt`, `bestaetigt` | `beleg_ids`: 1 bis 5 verschiedene Kennungen `^[A-Za-z0-9_-]{8,80}$` |
| `nicht_buchen` | `grund`, `grund_text`, `einnahme_ausnehmen_bestaetigt`, `gebuehr_ausnehmen_bestaetigt`, `bestaetigt` | `grund`: `nicht_betrieblich`, `fremde_zeile`, `datei_fehlerhaft`, `sonstiges`; bei `sonstiges` ist `grund_text` Pflicht (5 bis 300 Zeichen, keine Steuerzeichen) |
| `buchen_als` | `ziel`, `deckung_bestaetigt`, `bestaetigt` | `ziel`: `verkauf`, `gebuehr`, `erstattung`; `deckung_bestaetigt` (Wahrheitswert, nur wenn der Nutzer es gesetzt hat): wie `fehlt_buchen` für diese eine Zeile |
| `fehlt_buchen` | `bestaetigt` | – |
| `objekt_ref_angeben` | `objekt_ref`, `bestaetigt` | `^[A-Za-z0-9_-]{1,64}$` |
| `variante_waehlen` | `variante_sha`, `bestaetigt` | 32 hex: erste 32 Zeichen von SHA-256 über die gespeicherte Paketzeile (UTF-8, ohne Zeilenende) |
| `zusatz_geklaert` | `spalten`, `bestaetigt` | 1 bis 5 verschiedene Spaltennamen |

`bestaetigungen` hat die Felder aus Version 6, Abschnitt 7.3 (`gebuehr_steuerart`, `einnahme_fehlt`, `erstattung_tag`, `rueckbuchungen`) und dieselbe Bedeutung: Eine Entscheidung, die eine Einnahme, Erstattung oder Gebühr bucht, braucht dieselben Bestätigungen wie `buchen` (`gebuehr_summe_cent` bezieht sich auf die Gebühren dieser einen Zeile). Fehlen sie, wartet die Zeile (409 `BESTAETIGUNG_FEHLT`), es wird nichts geschrieben.

## 4. Entscheidungen: erlaubt bei, Wirkung

Der Worker bestimmt anhand der **gespeicherten** Zeile, welche Entscheidungen erlaubt sind (`erlaubt` in der Antwort von `zeile_vorschau`). Die Zeile liest er aus dem Tagespaket, auf das der Tagesindex zeigt (Zustand `p`, `f`, `w`); Paket-Prüfsumme und Signatur werden geprüft (sonst 409 `PAKET_UNECHT`). Der Prüfen-Code ist der in der Paketzeile gespeicherte.

| Prüfen-Code | erlaubt |
|---|---|
| `ART_UNBEKANNT` | `schon_erfasst`, `nicht_buchen`, `buchen_als` |
| `MOEGLICHERWEISE_GEDECKT`, `DECKUNG_FEHLT` | `schon_erfasst`, `nicht_buchen`, `fehlt_buchen` |
| `BETRAG_WEICHT_AB` | `schon_erfasst`, `nicht_buchen` (Es gibt schon einen Beleg mit anderem Betrag; ein zweiter Beleg wäre eine Doppelbuchung) |
| `OBJEKT_REF_FEHLT` | `schon_erfasst`, `nicht_buchen`, `objekt_ref_angeben` |
| `ZEILE_MEHRDEUTIG` | `schon_erfasst`, `nicht_buchen`, `variante_waehlen` |
| `ZUSATZBETRAG` | `schon_erfasst`, `nicht_buchen`, `zusatz_geklaert` |
| `ZEITRAUM_FESTGESCHRIEBEN` | keine |
| alle übrigen Codes (`FREMDWAEHRUNG`, `UMRECHNUNG`, `WAEHRUNG_STELLEN`, `STATUS_*`, `SALDO_ABWEICHUNG`, `GEBUEHR_MIT_STEUER`, `GEBUEHR_RUECKGABE`, `WIEDERGUTSCHRIFT`, `AUSZAHLUNG_MIT_GEBUEHR`, `OHNE_SALDOWIRKUNG`, `REGEL_*`, `KORREKTUR_*`) | `schon_erfasst`, `nicht_buchen` |

Wirkung je Art (ein Commit, Bausteine und Beleg-IDs wie `buchen`, Version 6 Abschnitte 7.3 und 8):

- **`schon_erfasst`:** Jeder genannte Beleg muss (bei Zeilen mit einheitlichem Vorzeichen) die passende Richtung haben: Zeile mit negativem Brutto (Erstattung, Gebühr) auf einen Beleg `rechnung_eingehend`, mit positivem Brutto auf `rechnung_ausgehend`, sonst 409 `BELEG_RICHTUNG` (Zusatzfeld `beleg_id`); außerdem muss jeder Beleg in den Belegen des Kontos stehen, nicht gelöscht, nicht storniert und kein Berichtbeleg (`beleg_pb_…`, `beleg_pbs_…`) sein (409 `BELEG_UNBEKANNT`), und darf in diesem Import keiner anderen Zeile zugeordnet sein (409 `BELEG_SCHON_ZUGEORDNET`). Bei Zeilen in EUR muss Σ Betrag der Belege (Cent, Beträge ohne Vorzeichen) gleich Σ |`brutto_cent`| der Zeile (bei `ZEILE_MEHRDEUTIG` aller Varianten) sein, sonst 409 `BELEG_BETRAG_ABWEICHUNG` (`soll_cent`, `ist_cent`), außer `betrag_abweichung_bestaetigt: true`. Kein Einnahme- oder Korrekturbeleg und keine Tagesbewegung für den Betrag der Zeile; die Gebühr einer Verkaufs-, Erstattungs- oder Rückbuchungszeile in EUR bucht der Worker wie bei automatischer Deckung (Gebührenbeleg, Bestätigung `gebuehr_steuerart` wie bei `buchen`, sonst 409 `BESTAETIGUNG_FEHLT`), außer bei Index `f` (Gebühr schon gebucht); Nachtrag 02.12.2026, Abschnitt 13. Index `g`, neues Paket mit der Zeile (`klasse: 'gedeckt'`, `beleg_id` = erster Beleg, `entscheidung: 'schon_erfasst'`, `entscheidung_belege`).
- **`nicht_buchen`:** Kein Beleg. Index `g`, Paket mit `klasse: 'ohne_buchung'`, `entscheidung: 'nicht_buchen'`. Hat die Zeile (eine Variante) `brutto_cent > 0` oder `netto_cent > 0` (außer `auszahlung`, `auszahlung_zurueck`, `umrechnung`), ist `einnahme_ausnehmen_bestaetigt: true` Pflicht (sonst 400 `FORM`, `feld: einnahme_ausnehmen_bestaetigt`). Hat die Zeile (eine Variante) einen Gebührenanteil (`gebuehr_cent != 0`), ist `art == 'gebuehr'` oder `netto_cent < 0` (außer `auszahlung`, `auszahlung_zurueck`, `umrechnung`), ist zusätzlich `gebuehr_ausnehmen_bestaetigt: true` Pflicht (sonst 400 `FORM`, `feld: gebuehr_ausnehmen_bestaetigt`): Eine nicht gebuchte Gebühr fehlt als Betriebsausgabe und Vorsteuer.
- **`buchen_als`:** Der Plan behandelt die Zeile, als gälte für ihre Zeilenart (Regelschlüssel aus Version 6, Abschnitt 5) eine Regel mit diesem Ziel; es wird **keine** Regel gespeichert und keine in `regeln_angewandt` des Protokolls geführt. Prüfungen und Belege wie bei der Regel (Vorzeichen: sonst bleibt die Zeile offen, 409 `ZEILE_BLEIBT_OFFEN`, `pruefen_code: REGEL_VORZEICHEN`). Findet die Deckung (Version 6, Abschnitt 9.1) eine mögliche Doppelzählung (`MOEGLICHERWEISE_GEDECKT`; bei `BETRAG_WEICHT_AB` immer, auch mit `deckung_bestaetigt`), bleibt die Zeile ebenfalls offen (`pruefen_code` ist dann dieser Code). Mit `deckung_bestaetigt: true` gilt die Zahlung für diese eine Zeile als „nicht gedeckt“ wie bei `fehlt_buchen`; ist sie inzwischen sicher gedeckt, wird sie nicht doppelt gebucht.
- **`fehlt_buchen`:** Der Worker rechnet die Deckung **neu**. Ist die Zahlung jetzt gedeckt, wird die Zeile `g` ohne Einnahmebeleg (Antwort `grund: INZWISCHEN_GEDECKT`; ein Gebührenanteil wird wie bei `buchen` gebucht). Sonst gilt die Zeile als „nicht gedeckt“ (nur diese Zeile), und der Einnahme-Sammelbeleg (Steuerfall `UNBEKANNT`) bzw. Korrekturbeleg entsteht wie bei `buchen`.
- **`objekt_ref_angeben`:** Die Zeile wird mit dieser Kennung neu geplant (die Paketzeile bleibt unverändert, die neue trägt sie). Findet sich kein Original, bleibt die Zeile offen (409 `ZEILE_BLEIBT_OFFEN`, `pruefen_code: KORREKTUR_*`).
- **`variante_waehlen`:** Nur die gewählte Variante wird weiter geplant (Art und Prüfen-Regeln wie bei einer eindeutigen Zeile). Die anderen Varianten stehen als `verworfen` (Liste der `variante_sha`) im Protokoll. Eine unbekannte `variante_sha` ist 409 `ENTSCHEIDUNG_NICHT_ERLAUBT`.
- **`zusatz_geklaert`:** `spalten` muss genau die Zusatzspalten nennen, deren Wert ungleich 0 oder nicht lesbar ist (`zusatz_spalten` der Vorschau), sonst 409 `ENTSCHEIDUNG_NICHT_ERLAUBT`. Die Zeile wird wie ohne Zusatzbetrag geplant (Brutto, Gebühr); **der Zusatzbetrag selbst wird nicht gebucht**.

Danach gilt, wie bei `buchen`: Festgeschriebener Zeitraum 409 `FESTGESCHRIEBEN` (nichts geschrieben), Deckung, Altbestand `stripe_fee_<ref>`, Gebührenbestätigung und KU-Sperren aus Version 6, Abschnitt 7.3. Bleibt die Zeile nach der Entscheidung unter „Prüfen“ (`klasse: pruefen`), wird **nichts** geschrieben (409 `ZEILE_BLEIBT_OFFEN`).

## 5. Aktion `zeile_vorschau`

Schreibt nichts. Antwort 200:

```
{ "ok": true, "import_id": "…", "tag": "…", "z": "…", "index": "p" | "f" | "w" | "g",
  "pruefen_code": "…" | null, "erlaubt": [ "schon_erfasst", … ],
  "zeile": { "art", "art_roh", "zeit_utc", "brutto_cent", "gebuehr_cent", "netto_cent", "waehrung", "objekt_ref"?, "bezug_ref"? },
  "varianten": [ { "variante_sha", …wie zeile } ]   // nur bei mehreren Zeilen mit gleichem z (ZEILE_MEHRDEUTIG)
  "zusatz_spalten": [ "sales tax" ],                 // nur bei Zusatzbeträgen ungleich 0
  "entscheidung_vorhanden": null | { "art", … },     // Index g: die gespeicherte Entscheidung (ohne Zeitpunkt)
  "wirkung": { "ergebnis": "bucht" | "erledigt" | "wartet" | "bleibt_offen", "grund"?, "pruefen_code"?, "gebuehren_offen"?, "belege_geplant": [ { "bericht_art", "steuerschluessel", "summe_cent", "anzahl", "buchbar", "grund_offen" } ] } } // nur mit entscheidung
```
`index: "g"` (die Zeile ist erledigt): `erlaubt: []`. Ist eine Entscheidung gegeben, aber nicht erlaubt oder unzulässig (Abschnitt 9), antwortet die Aktion mit demselben Fehler wie `zeile_entscheiden`.

## 6. Aktion `zeile_entscheiden`

Ein `:commit` mit den Bausteinen von `buchen`: Paket (`exists=false`, neue `paket_id` mit `paket_zaehler_start`), Tagesindex (Zeile `p`/`f`/`w` wird `g`, `updateTime`), Belege (`exists=false`, gesperrt, signiert), Tagesbewegung, Protokoll (`entscheidungen`, `updateTime`), Audit (`bericht_zeile_entscheidung`, nur IDs, Zähler, Art; keine Beträge, kein Freitext), Belegzähler. Die Summe der Auszahlung (`summe_netto_bericht_cent`) ändert sich nicht (die Zeile war schon im Index).

Antwort 200: `{ "ok": true, "ergebnis": "gebucht" | "erledigt" | "nichts_zu_buchen", "grund"?: "SCHON_ENTSCHIEDEN" | "INZWISCHEN_GEDECKT", "import_id", "tag", "z", "entscheidung": "<art>", "belege": [ { "beleg_id", "bericht_art", "summe_cent" } ], "pakete": [ … ], "protokoll": { "status" } }`. `gebucht`: mindestens ein Beleg; `erledigt`: Zeile `g` ohne Beleg.

**Idempotenz:** Ist die Zeile `g` und das Protokoll trägt für sie dieselbe Entscheidung (Art und Angaben, ohne Zeitpunkt), ist die Antwort `nichts_zu_buchen` mit `grund: SCHON_ENTSCHIEDEN`; eine andere Entscheidung 409 `ZEILE_SCHON_ENTSCHIEDEN`; eine ohne Entscheidung normal gebuchte Zeile oder eine offene Rückbuchung (`o`) 409 `ZEILE_NICHT_OFFEN`. Ein zweiter Aufruf schreibt nie einen zweiten Beleg (deterministische Beleg-ID, `exists=false`).

## 7. Aktion `zeilen_ausnehmen`

Für Zeilen, die die App nie senden konnte (`lokal_pruefen`, Version 6 Abschnitt 2a) und die der Nutzer bewusst nicht bucht. `zeilen`: 1 bis 40 Einträge `{ zeile_nr (1 bis 10 000 000), code, grund, grund_text?, bestaetigt: true }` mit `code` aus `ZEITZONE_UNBEKANNT`, `ZEIT_UNLESBAR`, `DATUM_UNLESBAR`, `REF_UNGUELTIG`, `BETRAG_UNLESBAR`, `WAEHRUNG_UNLESBAR`, `SPALTENZAHL`, `SUMMENPROBE_ZEILE`, `ZUSATZBETRAG_UNGEPRUEFT` und `grund` wie bei `nicht_buchen`; für `SUMMENPROBE_ZEILE` und `ZUSATZBETRAG_UNGEPRUEFT` ist `nicht_betrieblich` ausgeschlossen. Der Worker hat die Zeile nie gesehen und kann sie nicht prüfen: Er vermerkt nur `{ tag, zeile_nr, code, grund, grund_text?, am }` in `zeilen_ausgenommen[]` des Protokolls (höchstens 400) und in der Audit-Kette (`bericht_zeilen_ausgenommen`: Import, Tag, Zahl, Codes). `tag` muss zu `tage_erwartet` des Imports gehören (sonst 400 `FORM`, `feld: tag`). Schon vermerkte Einträge (gleicher Tag, gleiche Zeilennummer, gleicher Code) werden nicht doppelt geschrieben: Antwort `nichts_zu_buchen`. Antwort 200: `{ "ok": true, "ergebnis": "vermerkt", "import_id", "tag", "anzahl" }`. Das Protokoll muss existieren (404 `IMPORT_UNBEKANNT`): Die App sendet den Tag zuerst ohne die ausgenommenen Zeilen (`summen_app` über die gesendeten Zeilen, wie in Version 6) und meldet die Ausnahme danach.

## 8. Protokoll (Ergänzung zu Version 6, Abschnitt 10.1)

Nur wenn vorhanden, sonst kein Feld: `entscheidungen` (Map von den ersten 16 Zeichen von `z` auf `{ art, am, beleg_ids?, grund?, grund_text?, ziel?, deckung_bestaetigt?, objekt_ref?, variante_sha?, spalten?, verworfen?, einnahme_ausgenommen?, betrag_abweichung_bestaetigt? }`, höchstens 1000; darüber 409 `ENTSCHEIDUNGEN_GRENZE`) und `zeilen_ausgenommen` (Liste, Abschnitt 7). Beide bleiben bei jedem späteren Aufruf erhalten. Pakete tragen an einer entschiedenen Zeile zusätzlich `entscheidung` (die Art) und bei `schon_erfasst` `entscheidung_belege`.

## 9. Fehlercodes (neu, jeweils nichts geschrieben)

| Code | Status | Bedeutung |
|---|---|---|
| `ZEILE_UNBEKANNT` | 404 | `z` steht nicht im Tagesindex dieses Imports (oder nicht im Paket des Tages) |
| `ZEILE_NICHT_OFFEN` | 409 | Zeile ist `g` ohne Entscheidung oder `o` (offene Rückbuchung: `nachtrag`) |
| `ZEILE_SCHON_ENTSCHIEDEN` | 409 | andere Entscheidung als die gespeicherte |
| `ENTSCHEIDUNG_NICHT_ERLAUBT` | 409 | Art nicht erlaubt (Zusatzfelder `erlaubt`, `pruefen_code`, optional `grund`, `zusatz_spalten`) |
| `BELEG_UNBEKANNT` | 409 | Zusatzfeld `beleg_id` |
| `BELEG_SCHON_ZUGEORDNET` | 409 | Zusatzfeld `beleg_id` |
| `BELEG_RICHTUNG` | 409 | Zusatzfeld `beleg_id` |
| `BELEG_BETRAG_ABWEICHUNG` | 409 | Zusatzfelder `soll_cent`, `ist_cent` |
| `BESTAETIGUNG_FEHLT` | 409 | Zusatzfelder `grund` (`BESTAETIGUNG_FEHLT`, `GEBUEHR_STEUERART_FEHLT`, `GEBUEHR_STEUERART_ABWEICHT`, `RC_EINGANG_AUS`, …), `gebuehren_offen` |
| `ZEILE_BLEIBT_OFFEN` | 409 | Zusatzfeld `pruefen_code` |
| `PAKET_UNECHT` | 409 | Paket fehlt, Prüfsumme oder Signatur falsch (Zusatzfeld `grund`) |
| `ENTSCHEIDUNGEN_GRENZE` | 409 | Grenzen aus Abschnitt 7 und 8 |

Dazu gelten alle Codes aus Version 6, Abschnitt 7.1 (`FORM`, `SCHLUESSEL_UNBEKANNT`, `IMPORT_UNBEKANNT`, `FESTGESCHRIEBEN`, `KONFLIKT`, `BELEG_VORHANDEN`, `SUMME_ABWEICHUNG`, `SCHLUESSEL_FEHLT`, `NUR_VORSCHAU`, `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`, `UNGEPRUEFT_NICHT_BESTAETIGT`, `PAYPAL_NUR_LESEN` wie dort).

## 10. Gleichlauf App und Worker, Prüfsumme

- Beide Repos tragen diese Datei byte-gleich; `sha256_inhalt` ist der SHA-256 (hex klein) über den Text der Datei **ohne** die Zeile `sha256_inhalt: …` (Zeilen mit `\n` verbunden). Ein Test je Repo prüft die Summe, der App-Test vergleicht zusätzlich mit der Datei im Nachbar-Repo, falls vorhanden.
- Die App-Konstanten (`regel/bericht-import-zeilen-logik.js`: Arten, Gründe, Codes, Fehlercodes, erlaubte Arten je Code) werden gegen die Worker-Konstanten (`regel/plattformbericht-zeilen-form.js`, `regel/plattformbericht-zeilen.js`) geprüft, wo beide Repos nebeneinander liegen.
- Die App entscheidet nie selbst, was erlaubt ist: Sie nimmt `erlaubt` aus `zeile_vorschau`. Sie sendet höchstens die Felder aus Abschnitt 3.

## 11. Beispiel (erfunden)

```json
{ "aktion": "zeile_entscheiden", "anfrage_id": "TEST_p5b_0001", "plattform": "stripe", "konto_ref": "standard",
  "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14", "z": "8d21f6a0c3b94e57d0a18f2b6c7e4953",
  "entscheidung": { "art": "buchen_als", "ziel": "gebuehr", "bestaetigt": true },
  "bestaetigungen": { "gebuehr_steuerart": { "wert": "DE_UST_AUSGEWIESEN", "hinweis_version": "2026-11-1", "gebuehr_summe_cent": 500 } } }
```

```json
{ "ok": true, "ergebnis": "gebucht", "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14", "z": "8d21f6a0c3b94e57d0a18f2b6c7e4953", "entscheidung": "buchen_als",
  "belege": [ { "beleg_id": "beleg_pb_b41f7a2e0c9d4368a5e1d7f20b83c6a9", "bericht_art": "gebuehr", "summe_cent": 500 } ],
  "pakete": [ "pp_stripe_20261014_5c1e0a9d7b3f_1_2" ], "protokoll": { "status": "gebucht" } }
```

## 12. Nicht Teil von Version 7 (benannter Ausweg, siehe Konzept Abschnitte 6 und 8)

Einzelrücknahme einer einzelnen Entscheidung (Ausweg: Tag zurückziehen und neu importieren), Zusatzbetrag als eigene Position, Fremdwährung mit Kurs, Zahlungen aus dem Ausland, § 4 und Steuer nach § 14c (Kz 69): Der Kern rechnet diese Fälle nicht; die App nennt den Weg von Hand und markiert die Zeile danach mit `schon_erfasst`.

## 13. Nachtrag 02.12.2026 (Gegenlesung BQ, ohne Versionswechsel; die App sendet dieselben Anfragen)

1. **`schon_erfasst` bucht die Gebühr** der Zeile (Abschnitt 5): sonst fehlten Betriebsausgabe und Vorsteuer bzw. die § 13b-Werte, die die automatische Deckung bucht.
2. **`schon_erfasst`, ein Beleg je Zeile über alle Importe und Tage:** Der Worker legt im Commit je Beleg den Merker `users/{uid}/plattformbericht_status/zuordnung_<beleg_id>` an (`exists=false`; Felder `beleg_id`, `import_id`, `plattform`, `tag`, `z16`, `am`). Liegt er schon vor: 409 `BELEG_SCHON_ZUGEORDNET`. Ein Beleg mit `plattform_ref` (Webhook) ist nur einer Zeile mit dieser Kennung (`bezug_ref`, `objekt_ref` oder `ref`) zuordenbar, sonst 409 `BELEG_SCHON_ZUGEORDNET` mit `grund: plattform_ref`. `zurueckziehen` löscht die Merker der Entscheidungen dieses Imports an diesem Tag. Die bisherige Prüfung nur gegen das Protokoll desselben Imports entfällt.
3. **`objekt_ref_angeben`:** Form der Kennung je Plattform (Stripe: Erstattung `re_…`/`pyr_…`, Rückbuchung `dp_…`/`du_…`; PayPal: 17 Zeichen `[0-9A-Z]`), sonst 409 `ENTSCHEIDUNG_NICHT_ERLAUBT` mit `grund: kennung_form`. Jede nicht zurückgezogene Erstattung zum selben Original (`ursprung_id`) gilt dann als möglicherweise gedeckt, gleich an welchem Tag und mit welchem Betrag (409 `ZEILE_BLEIBT_OFFEN`, `pruefen_code: MOEGLICHERWEISE_GEDECKT`; Weg `schon_erfasst`).
4. Eine Entscheidung je Zeile ändert `teile_gebucht` und `tage_gebucht` nicht (sie ist kein Teil des Tages).
5. `nicht_buchen` auf Index `f` verlangt `gebuehr_ausnehmen_bestaetigt` nicht (die Gebühr ist gebucht).
6. Der PayPal-Notaus (`bericht_import_paypal` aus: 403 `PAYPAL_NUR_LESEN`) gilt auch für `zeilen_ausnehmen`.

## 14. Nachtrag 02.12.2026 (Nachlesung BS, ohne Versionswechsel; alle neuen Felder sind optional, ohne sie bleibt jede Anfrage gültig)

1. **`schon_erfasst` bei `ZEILE_MEHRDEUTIG`:** neues Feld `variante_sha` (32 Hex-Zeichen, wie bei `variante_waehlen`). Bei einer mehrdeutigen Zeile ist es Pflicht, sonst 409 `ENTSCHEIDUNG_NICHT_ERLAUBT` mit `grund: variante_fehlt`; eine unbekannte Variante gibt `grund: variante_unbekannt`. Nur die gewählte Variante zählt: Gebühr (Abschnitt 13 Nr. 1), Richtung, Kennungen und Betragsprüfung (`soll_cent` = |`brutto_cent`| dieser Variante; die Angabe „aller Varianten“ in Abschnitt 4 gilt nicht mehr). Die übrigen Varianten stehen wie bei `variante_waehlen` in `verworfen`. Das Protokoll trägt `variante_sha`.
2. **Kennung des Belegs bei `schon_erfasst` (Abschnitt 13 Nr. 2):** Neben `plattform_ref` zählt die zweite Kennung des Belegs `plattform_ref_alt` (Shopify: Bestellnummer); verglichen wird ohne Zeichen außerhalb von `[A-Za-z0-9_.:-]` (also „#1001“ gleich „1001“). Ein Korrekturbeleg (`rechnung_eingehend`, `erstattung: true`) mit fremder Kennung ist einer Erstattungs- oder Rückbuchungszeile zuordenbar, wenn sein Original (`ursprung_id`) ein nicht gelöschter, nicht stornierter Beleg `rechnung_ausgehend` mit `plattform_ref` = `<plattform>:<bezug_ref der Zeile>` ist. Sonst bleibt es bei 409 `BELEG_SCHON_ZUGEORDNET`, `grund: plattform_ref`.
3. **`BELEG_SCHON_ZUGEORDNET` über den Merker** trägt zusätzlich `halter_tag` und `halter_plattform` (Tag und Anbieter der Zeile, die den Beleg hält).
4. **`objekt_ref_angeben`:** Form der Kennung auch für Mollie (Erstattung `re_…`, Rückbuchung `chb_…`). Neues Feld `deckung_bestaetigt` (Boolean). Findet der Worker zur Kennung des Nutzers keinen Korrekturbeleg, aber eine andere nicht zurückgezogene Erstattung zum selben Original, antwortet er 409 `ZEILE_BLEIBT_OFFEN` mit `grund: erstattung_vorhanden` und `vorhanden` (höchstens 5 Einträge `{ tag, betrag_cent }`, sortiert); die Vorschau nennt dasselbe in `wirkung` (`ergebnis: bleibt_offen`, `grund`, `vorhanden`). Mit `deckung_bestaetigt: true` („eine weitere Erstattung, nicht die gefundene“) gilt nur dieser Fund als nicht gedeckt; eine Deckung über die Kennung selbst hebt das Feld nie auf. Gehört der Korrekturbeleg mit der Kennung des Nutzers zu einem anderen Verkauf (`ursprung_id` nicht das Original der Zeile), deckt er die Zeile nicht: 409 `ZEILE_BLEIBT_OFFEN` mit `grund: kennung_andere_zahlung`. Kennungen aus dem Bericht selbst sind davon nicht berührt.
5. **Webhook nach einer Bericht-Korrektur:** Trifft ein Webhook-Korrekturbeleg ein, und zum selben Original gibt es eine Bericht-Korrektur (`quelle plattformbericht_*`) mit anderer Kennung und gleichem Betrag, ordnet der Webhook ihn nicht selbst zu (`erstattung_status: ohne_bezug`, `erstattung_grund: moegliches_duplikat`). Der Nutzer entscheidet über „Erstattung zuordnen“ (Rückfrage `MOEGLICHES_DUPLIKAT`, mit `duplikat_bestaetigt` buchbar).
6. **`buchen`, neues Feld `lokal_nicht_gelesen`** (nur mit `bericht_zeilen_entscheiden`; ohne den Schalter 400 `SCHLUESSEL_UNBEKANNT` wie in Version 6): `{ anzahl (0 bis 10 000 000), zeilen: [{ zeile_nr (1 bis 10 000 000), code aus den lokalen Codes von Abschnitt 7 }] }`, höchstens 400 Einträge und nicht mehr als `anzahl`, sonst 400 `FORM` (`feld: lokal_nicht_gelesen`). Keine Zeileninhalte. Das Protokoll übernimmt den ersten Wert als `zeilen_nicht_gelesen` und behält ihn bei jedem späteren Aufruf. Die App zeigt die Zahl unter „Frühere Importe“.
7. **Kein Belegzähler** (Version 6, Abschnitt 7.3 Nr. 6): auch die Webhooks zählen nicht mehr; das Feld `belegzaehler` der Antwort des Integrationsstatus entfällt.
8. **Nachtrag 02.12.2026 (Fixrunde BV, Muss B′): Beleg ohne zweite Kennung bei Profilen der Version 6.** Passt die Kennung des Belegs nicht und fehlt `plattform_ref_alt` (Webhook ohne Schalter `klaerungsdialog`, Altbeleg), gilt bei einem Profil der Version 6 genau **ein** gewählter Beleg trotzdem als Beleg der Zeile, wenn `plattform_ref` mit `<plattform>:` beginnt, die Richtung passt und der Betrag in Euro auf den Cent gleich der Summe der Zeile ist (keine Überstimmung durch `betrag_abweichung_bestaetigt`). Eine abweichende `plattform_ref_alt`, ein abweichender Betrag, eine andere Plattform oder mehrere Belege bleiben 409 `BELEG_SCHON_ZUGEORDNET` mit `grund: plattform_ref`. Die Einmaligkeit sichert der Merker (Abschnitt 13 Nr. 3). **Schlussfixrunde 03.12.2026 (Gegenlesung CD-1):** Die Ausnahme gilt nur bei `plattform` `shopify` und einem Beleg mit `quelle` `shopify_webhook`, nie für Korrekturbelege (`erstattung: true`; für sie gilt allein Nr. 2, Abgleich mit dem Original). Bei Mollie und allen anderen Plattformen gehört ein Webhook-Beleg über seine Kennung zu genau einer Zahlung: ohne passende Kennung bleibt es 409 `BELEG_SCHON_ZUGEORDNET`, `grund: plattform_ref`.

## 15. Nachtrag 04.12.2026 (PHASE2-L2 Punkt 3, ohne Versionswechsel): Aktion `zeile_zuruecknehmen`

- Nur mit Schalter `p5b_einzelruecknahme` (zusätzlich `bericht_zeilen_entscheiden` und `bericht_buchen`; fehlt = aus: `AKTION_UNBEKANNT` wie bisher).
- Felder: `plattform`, `konto_ref`, `import_id`, `tag`, `z`, `bestaetigt` (Pflicht `true`, sonst 400 `FORM`).
- Nimmt **eine** Entscheidung zurück, die selbst keinen Beleg angelegt hat: `nicht_buchen` und `schon_erfasst`. Die Zeile wird mit derselben Plan- und Buchungslogik ohne die Entscheidung neu geplant (Index wieder `p`), der Eintrag in `entscheidungen` des Protokolls entfällt, Zuordnungs-Merker von `schon_erfasst` werden im selben Commit gelöscht. Der Beleg des Nutzers bleibt unverändert.
- Antwort 200 `{ ok, ergebnis: 'zurueckgenommen', import_id, tag, z, entscheidung, pruefen_code }`.
- Fehler: 409 `KEINE_ENTSCHEIDUNG` (Zeile nicht entschieden), 409 `RUECKNAHME_NUR_TAG` (andere Art oder die Zeile hat einen Bericht-Beleg; Weg: Tag zurückziehen und neu importieren, Zusatzfeld `art`).

## 16. Nachtrag 04.12.2026 (PHASE2-L2 Punkt 4, ohne Versionswechsel): Trinkgeld als Umsatz

- `zusatz_geklaert` kennt das optionale Feld `tip_als_umsatz` (`enthalten` | `zusaetzlich`). Nur mit Schalter `p5b_tip`, nur wenn die einzige Zusatzspalte ungleich 0 `tip` ist und die Zeile ein Verkauf mit positivem Trinkgeld ist; sonst 409 `ENTSCHEIDUNG_NICHT_ERLAUBT` mit `grund: 'tip_nicht_moeglich'`. Ungültiger Wert: 400 `FORM` (`feld: 'tip_als_umsatz'`).
- `enthalten`: gebucht wie bisher (das Trinkgeld steht schon im Brutto). `zusaetzlich`: Brutto und Netto der Zeile werden um das Trinkgeld erhöht (Einnahme der Zeile). Das Protokoll trägt `tip_als_umsatz` und `tip_cent`.
- Grundlage: UStAE 10.1 Abs. 5 S. 1 (Stand 13.11.2026). `sales tax` und die Gebührenspalten bleiben beim Weg von Hand.
