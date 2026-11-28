vertrag_version: 1
sha256_inhalt: 1b753c0d12b412fdd592bdcbca513a35e9cc48889d97d903c8d756f46949c81b
stand: 2026-11-28

# Datenvertrag Bericht-Import (Stufe 3), Version 1

Verbindlich für Worker (Plan, Endpunkt `POST /plattformbericht`) und App (Parser, Oberfläche). Diese Datei liegt mit gleichem Inhalt in beiden Repos (`docs/plattformbericht-vertrag.md`). Sie enthält keinen Code. Änderungen nur mit neuer `vertrag_version` und Notiz an alle laufenden Aufträge (Z Abschnitt 2, B1, Regeln). Das ist keine Steuer- oder Rechtsberatung.

## 0. Prüfsumme, Kürzel, Kennzeichnung

**Prüfsumme.** Die Kopfzeile `sha256_inhalt` ist die SHA-256 (hex, klein, 64 Zeichen) über den Dateiinhalt **ohne diese eine Zeile** (die Zeile wird samt ihrem Zeilenumbruch entfernt, alle anderen Bytes bleiben unverändert, UTF-8, Zeilenende LF). Prüfung in beiden Repos:

```
grep -v '^sha256_inhalt: ' docs/plattformbericht-vertrag.md | shasum -a 256
```

Das Ergebnis muss dem Wert in der Kopfzeile entsprechen. Beide Kopien müssen bytegleich sein (`shasum -a 256` über die ganze Datei in beiden Repos gibt denselben Wert). Keine andere Zeile darf mit dem Text der Kopfzeile beginnen. Wer die Datei ändert, berechnet die Summe neu, setzt sie ein und hebt bei Regeländerungen `vertrag_version` an. Notizen im Abschnitt 14 (Gegenlesung) ändern nur diesen Abschnitt und die Summe; die Version bleibt dann 1. [Annahme]

**Kürzel.**
- `A:` = `/Users/jona/Desktop/integr-wt/Kontolux` (App, Zweig `integrationen`)
- `W:` = `/Users/jona/Desktop/integr-wt/KontoluxWorker` (Worker, Zweig `integrationen`, Stand nach Commit `a12bc18`)
- `D:` = `/Users/jona/Desktop/Kontolux/docs/integrationen-analyse/`
- `T 3.5` = Abschnitt 3.5 in `D:T-stufe3-design.md`; `Z Ä3` = Änderung Ä3 in `D:Z-bauplan-stufe3.md` Abschnitt 1.1; `Z B9` = Auftrag B9 in Z; `X2 Nr. 11` = `D:X2-pruefung-entscheidungen-stufe3.md`; `J2 5(d)` = `D:J2-zeitpunkt-sammelbuchung-kundendaten.md` Frage 5 Teil (d); `J3 10(d)` = `D:J3-fremdwaehrung-erstattung.md` Abschnitt 10(d); `F 1.1` = `D:F-berichts-import.md`; `Y` = `D:Y-bauplan-2b2.md`; `W-API` = `W:docs/integrationen-2b-api.md`; `W-2b2` = `W:docs/stufe2b2-worker-bericht.md`.

**Kennzeichnung je Zeile** (Spalte "Fundstelle" oder Klammer am Zeilenende):
- Fundstelle in eckigen Klammern: aus dieser Quelle übernommen oder dort selbst gelesen.
- **[Annahme]**: eigene Festlegung dieses Vertrags ohne Beleg. Wird in Abschnitt 13 geführt, wenn sie ein Risiko trägt.
- **[Paid-Annahme]**: Grenze, die der Workers-Paid-Plan lockert. Aus dem Auftrag vom 28.11.2026 (Paid-Plan aktiv: 30 Mio. CPU-ms im Monat inklusive, Subrequests bis 10.000). Nicht selbst nachgeprüft, im Browser-Gate (B20) zu verifizieren. Die Basisgrenze daneben gilt, solange nichts verifiziert ist.

Bei Unklarheit gilt in diesem Vertrag die vorsichtige Variante (nicht buchen, Zeile unter "Prüfen") und die Frage steht in Abschnitt 13 (Z Gemeinsame Regeln Nr. 9).

---

## 1. Grundbegriffe

| Begriff | Festlegung | Fundstelle |
|---|---|---|
| `plattform` | `stripe` oder `paypal` (Stufe 3). Kleinbuchstaben, `^[a-z]{3,20}$` | [T 3.2, Z 0] |
| `profil_id` | `stripe_payout_itemized` oder `paypal_aktivitaet` | [T 3.2, Z B7] |
| `profil_version` | ganze Zahl ab 1; jede Änderung an `kopf`, `arten` oder `status_*` eines Profils erhöht sie | [Z Ä3, B7] |
| `konto_ref` | Kennung des Plattformkontos, `^[a-z0-9_-]{1,32}$`. Stufe 3 kennt ein Konto je Plattform; Standardwert `standard`. Das Modell trägt schon mehrere | [T 3.5/3.6, E-T10 in Z 1.1 Schluss] [Annahme: Standardwert] |
| `tag` | Kalendertag in Europe/Berlin, `JJJJ-MM-TT` | [T 3.5, `W:worker.js:6317`] |
| `monat` | `JJJJ-MM` | [T 3.6 e] |
| Betrag | ganze Zahl in der kleinsten Einheit (1/100), mit Vorzeichen, `|x| <= 10^12` | [T 3.5] [Annahme: Obergrenze] |
| Zeitstempel in Dokumenten | Firestore-Timestamp, vom Worker gesetzt | [T 3.6] |
| Einzelaufruf | Eine Anfrage trägt Zeilen **eines** Berliner Tages (nie über eine Tag- oder Monatsgrenze). Mehr als die Grenze aus Abschnitt 11: Teilaufrufe `teil` von `teile` | [T 3.12 Übertragung, Z Ä2] |

---

## 2. Normalisierte Zeile (App an Worker, Positivliste der Felder je Zeile)

Die App liest die Datei nur im Browser und sendet je Zeile genau diese Felder. Unbekannte Felder: Fehler `SCHLUESSEL_UNBEKANNT` (kein stilles Verwerfen). [T 2 Nr. 1, W-API 6 (Muster Positivliste)]

| Feld | Typ, Regel | Pflicht | Fundstelle |
|---|---|---|---|
| `z` | Zeilenschlüssel: SHA-256 (hex klein, **32 Zeichen**) über `plattform\|konto_ref\|ref\|waehrung\|vorzeichen` (UTF-8, Trenner `\|`). `vorzeichen` = `+`, `-` oder `0` nach `netto_cent` (bei `netto_cent == 0` nach `brutto_cent`, sonst `0`) | ja | [T 3.5] [Annahme: Regel für `vorzeichen`] |
| `ref` | Transaktions-ID der Plattform (Stripe `balance_transaction_id`, PayPal Transaktionscode), `^[A-Za-z0-9_-]{1,64}$` | ja | [T 3.5] |
| `bezug_ref` | Stripe `payment_intent_id`, ersatzweise `charge_id`; PayPal `Zugehöriger Transaktionscode` / `Reference Txn ID`. Gleiche Zeichen wie `ref` | nein | [T 3.5] |
| `auszahlung_ref` | Stripe `automatic_payout_id`; PayPal: Transaktionscode der Abbuchungszeile, wenn bestimmbar. Gleiche Zeichen wie `ref` | nein | [T 3.5] |
| `art` | Klasse, einer von `verkauf`, `erstattung`, `gebuehr`, `rueckbuchung`, `rueckbuchung_zurueck`, `umrechnung`, `auszahlung`, `auszahlung_zurueck`, `sonstiges` | ja | [T 3.3 Profilfeld `arten`] |
| `art_roh` | normierter Rohwert (Kleinbuchstaben, `[a-z0-9 _./:-]`), höchstens 60 Zeichen | ja | [T 3.5] |
| `zeit_utc` | `JJJJ-MM-TTThh:mm:ssZ` | ja | [T 3.5] |
| `tag` | muss dem Berliner Kalendertag von `zeit_utc` entsprechen; der Worker rechnet nach, Abweichung ist `FORM` | ja | [T 3.5, `W:worker.js:6317`] [Annahme: Nachrechnen] |
| `brutto_cent`, `gebuehr_cent`, `netto_cent` | ganze Zahlen mit Vorzeichen. **Festlegung:** `gebuehr_cent` ist so vorzeichenbehaftet, dass `brutto_cent + gebuehr_cent == netto_cent` gilt (Stripe: `gebuehr_cent = -fee`; PayPal: `Entgelt` wie berichtet, negativ). Der Worker prüft die Gleichung, sonst `FORM` | ja | [T 3.3 Summenprobe] [Annahme: Vorzeichenfestlegung] |
| `waehrung` | ISO 4217, `^[A-Z]{3}$` | ja | [T 3.5] |
| `fremd` | `{ waehrung, betrag_cent }` des Kunden (Stripe `customer_facing_*`) | nein | [T 3.5] |
| `land` | `{ code: ^[A-Z]{2}$, quelle: 'kaeufer_paypal' \| 'karte' \| 'adresse' }` | nein | [T 3.5, J2 5(d)] |
| `artikel` | höchstens 80 Zeichen, Wertfilter (Abschnitt 4.3) angewandt | nein | [T 3.5] |
| `rechnung_nr` | höchstens 40 Zeichen | nein | [T 3.5] |
| `pruefen` | Code, warum die Zeile unter "Prüfen" steht, `^[A-Z0-9_]{1,40}$`. Bekannte Codes: `ART_UNBEKANNT`, `STATUS_UNBEKANNT`, `STATUS_FEHLT`, `ZEITZONE_UNBEKANNT`, `WAEHRUNG_STELLEN`, `FREMDWAEHRUNG`, `SUMMENPROBE_ZEILE`, `SALDO_ABWEICHUNG`, `WIEDERGUTSCHRIFT`, `UMRECHNUNG` | nein | [T 3.4 letzte Zeile, T 3.10] [Annahme: Codeliste] |
| `profil_id` | wie Abschnitt 1 | ja | [Z B1] |
| `profil_version` | wie Abschnitt 1 | ja | [Z B1] |
| `extra` | Map der übrigen Spalten (Abschnitt 4). Grenzen: höchstens **120** Schlüssel; Schlüssel höchstens **60** Zeichen; Wert höchstens **200** Zeichen; nur Text. Schlüssel = normierter Kopfname (`normKopf`, `A:kontoauszug.js:1205-1208`), bei doppeltem Namen Anhang `_2`, `_3` | nein | [Z B1] [Annahme: Anhang bei Dubletten] |
| `saldo_cent` | optional, PayPal `Guthaben`/`Balance` nach der Zeile, ganze Zahl | nein | [Z B1, T 3.3 PayPal] |

**Nicht Teil der Zeile (nie übertragen, nie gespeichert):** Spalten der Negativliste (Abschnitt 4). Der Worker lehnt eine Zeile mit einem Negativlisten-Schlüssel in `extra` nicht ab, sondern **entfernt** ihn nochmals (zweite Verteidigung) und zählt `extra_nachgefiltert` im Protokoll. [Annahme]

**Vom Worker an der gespeicherten Zeile ergänzt** (nicht in der Anfrage erlaubt): `klasse` (`gebucht`, `offen`, `gedeckt`, `fehlt_im_webhook`, `pruefen`, `ohne_buchung`), `beleg_id` (Beleg, der die Zeile bucht, oder bei `gedeckt` der deckende Beleg; sonst `null`), `herkunft`. Grund: Prüferexport mit Zuordnung zur Sammelbuchung (J2 5(d) Aufbewahrung: "Prüferexport, CSV je Zeitraum ... Zuordnung zur Sammelbuchung"). [J2 6(d) Prüferexport] [Annahme: Feldnamen]

**Doppelter Schlüssel.** Gleiches `z` in derselben Anfrage mit gleichen Beträgen: eine Zeile (Dublette, zählt im Protokoll). Gleiches `z` mit abweichenden Beträgen: **alle** betroffenen Zeilen erhalten `pruefen: 'ZEILE_MEHRDEUTIG'` und werden nicht gebucht. [Annahme, Frage Q13]

---

## 3. Klassen (Zeilenart, Betriebsart `hybrid`)

| `art` | Prüfung im Worker | Ergebnis (`klasse`) | Buchung | Fundstelle |
|---|---|---|---|---|
| `verkauf` | `deckung(ref)` (Abschnitt 8) | `gedeckt` | keine (Gebühr der Zeile siehe `gebuehr`) | [T 3.4] |
| `verkauf` | nicht gedeckt | `fehlt_im_webhook` | Einnahme-Sammelbeleg je Tag, **nur** mit `bestaetigungen.einnahme_fehlt = true`; Steuerfall immer `UNBEKANNT`, Satz offen | [T 3.4, T 3.9, E-T7 in Z 1.1 Schluss] |
| `gebuehr` oder `gebuehr_cent != 0` an einer Zeile | Steuerart bestätigt? | Gebühren-Sammelbeleg (Abschnitt 8) | nur mit bestätigter Steuerart, sonst `gebuehren_offen` | [T 3.8, Z Ä3] |
| `erstattung` | `deckung`: Webhook-Erstattung mit Bezug? | `gedeckt` | keine | [T 3.4] |
| `erstattung` | nicht gedeckt | `offen` bis `bestaetigungen.erstattung_tag = true`, dann Korrekturbeleg (Abschnitt 9) | nach Bestätigung je Tag | [T 3.4, T 3.9, Z Ä3] |
| `rueckbuchung` | wie `erstattung`, dazu Frage "bestritten" | Korrekturbeleg `rueckbuchung`; bei `bestritten: null` bleibt `s: 'offen'` | siehe Abschnitt 9 | [Z Ä11, X2 Nr. 15] |
| `rueckbuchung_zurueck` | Wiedergutschrift | **Prüfen**, `pruefen: 'WIEDERGUTSCHRIFT'` | **keine** in Version 1 (Abweichung, Abschnitt 12 Nr. 3) | [W-API 2.2, Y 3.1 Schluss] |
| `umrechnung`, jede Zeile mit `waehrung != 'EUR'` oder `fremd` | – | **Prüfen**, `pruefen: 'FREMDWAEHRUNG'` / `'UMRECHNUNG'` | keine in Version 1 (Abschnitt 12 Nr. 5) | [T 3.10 "Vor 2b"] |
| `auszahlung`, `auszahlung_zurueck` | – | `ohne_buchung` | nur Auszahlungsdatensatz (Abschnitt 10.4), keine Einnahme | [T 3.4, `A:regel/plattform-klaerung-daten.js:20-21` laut T] |
| `sonstiges`, unbekannte Art, unbekannter Status, Währung mit Nachkommastellen != 2 | – | `pruefen` | keine | [T 3.4, T 3.10] |

Die "Prüfen"-Regeln (Abschnitt 6) können eine `pruefen`-Zeile einer Klasse zuordnen; sie ändern nie `FREMDWAEHRUNG`, `WIEDERGUTSCHRIFT` oder `SUMMENPROBE_ZEILE`.

---

## 4. Negativliste (Daten, nicht Code)

Gespeichert werden alle Spalten **außer** denen der Negativliste (Z Ä5, X2 Nr. 11). Die Negativliste wirkt in der App **vor** dem Lesen: Spalten der Negativliste werden gar nicht gelesen (Z B5). Alle Namen sind normierte Kopfnamen (`normKopf`: klein, ä/ö/ü/ß ersetzt, Klammerzusätze `(…)` und `*` entfernt, Leerzeichen am Rand entfernt). Beispiel: `Absender (E-Mail-Adresse)` wird zu `absender`.

### 4.1 Feste Rollen je Profil

Quelle der Spalten: [F 1.1 PayPal-Spalten englisch und deutsch, F 1.3 Stripe-Spalten; Z B1 Punkt 1].

### 4.2 Muster für unbekannte Spalten und 4.3 Wertfilter (maschinenlesbar)

```json
{
  "negativliste_version": 1,
  "rollen": {
    "stripe_payout_itemized": {
      "exakt": ["customer_email", "customer_name"],
      "praefix_ausser_suffix": [
        { "praefix": "customer_address_", "ausser": ["_country"] },
        { "praefix": "customer_shipping_address_", "ausser": ["_country"] }
      ],
      "praefix": ["payment_metadata["]
    },
    "paypal_aktivitaet": {
      "exakt": [
        "name",
        "absender e-mail-adresse", "absender",
        "from email address", "to email address",
        "shipping address",
        "name der bank", "bankkonto",
        "tax id", "tax id type"
      ]
    }
  },
  "muster_auf_normierten_kopf": {
    "hinweis": "gilt fuer jede Spalte, die keine Rolle des Profils ist; JavaScript-Syntax, ohne Flags, auf den normierten Kopf angewandt",
    "ausser_immer": ["_country$", "^card_country$", "^card[ _]brand$"],
    "verbotene_muster": [
      { "name": "mail",        "regex": "mail" },
      { "name": "name",        "regex": "^name$|_name$", "ausser": ["^(product|produkt|item|artikel|plan|price|preis|tarif)[ _-]?(name|names|namen)$"] },
      { "name": "adresse",     "regex": "address|adresse|anschrift|strasse|street|plz|postleitzahl|postal|zip" },
      { "name": "ort",         "regex": "(^|[ _-])(ort|stadt|city)([ _-]|$)" },
      { "name": "telefon",     "regex": "telefon|phone|mobil|fax" },
      { "name": "bank",        "regex": "bank|iban|(^|[ _-])bic([ _-]|$)|kontonummer|(^|[ _-])blz([ _-]|$)" },
      { "name": "karte",       "regex": "(^|[ _-])(karte|card|kartennummer)([ _-]|$)" },
      { "name": "ip",          "regex": "(^|[ _-])ip([ _-]|$)" },
      { "name": "steuer_id",   "regex": "steuer-?id|ust-?id|tax[ _]?id" },
      { "name": "freitext",    "regex": "(^|[ _-])(notiz|note|notes|betreff|subject|nachricht|message)([ _-]|$)" },
      { "name": "metadata",    "regex": "metadata" }
    ]
  },
  "wertfilter": {
    "hinweis": "gilt fuer alle behaltenen Texte: Werte in extra und das Feld artikel; NICHT fuer ref, bezug_ref, auszahlung_ref, rechnung_nr",
    "ersatz": "[entfernt]",
    "regex_email": "[^\\s@<>\"']+@[^\\s@<>\"']+\\.[^\\s@<>\"']+",
    "regex_iban": "[A-Za-z]{2}[0-9]{2}(?:[ ]?[A-Za-z0-9]{4}){2,7}(?:[ ]?[A-Za-z0-9]{1,3})?",
    "regex_ziffern": "[0-9]{12,}",
    "regex_kartengruppen": "(?:[0-9]{4}[ -]){3}[0-9]{1,4}"
  }
}
```

Zuordnung: Z B1 (Punkte 1 bis 3: feste Rollen, Muster, Wertfilter). Die englischen Entsprechungen `zip`, `postal`, `street`, `city`, `phone`, `fax`, `notes` und die Ausnahme `^card[ _]brand$` mit Unterstrich sind **[Annahme]** (Z nennt `card brand` und deutsche Begriffe). Die Ausnahme `_country$` folgt aus "außer `*_country`" in Z B1 und gilt hier für alle Muster. Das Muster `bank` schließt auch `bank reference id` aus (vorsichtig). Beträge, Daten und Spalten, die eine Rolle des Profils sind (zum Beispiel `balance_transaction_id`), gelangen als normalisierte Felder in die Zeile und **nicht** zusätzlich in `extra`.

**Kürzung.** Ein Wert über 200 Zeichen wird auf 199 Zeichen gekürzt und mit `…` beendet; eine Zeile mit mehr als 120 Schlüsseln ist `FORM` (die App lehnt eine solche Datei vorher ab). [Z B1 Grenzen] [Annahme: Kürzung statt Ablehnung, Frage Q14]

**Wertfilter und IDs.** Ziffernfolgen ab 12 Stellen in `extra` werden auch dann ersetzt, wenn es Plattform-IDs sind. Vorsichtige Variante; der Verlust ist über die Originaldatei (Abschnitt 6.2) abgedeckt. [Annahme, Frage Q15]

---

## 5. Regelschlüssel (Prüfen-Regeln, gemerkt je Zeilenart)

`regel_id = sha256(plattform|profil_id|profil_version|art_roh|vorzeichen)[0:24]` (hex klein, 24 Zeichen; `vorzeichen` wie bei `z`, aber ohne die Brutto-Ausnahme: `+`, `-` oder `0` nach `netto_cent`). [Z B1]

Ziele: `gebuehr` | `auszahlung` | `verkauf` | `erstattung` | `umrechnung`. **Kein** Ziel "ignorieren". [Z Ä3, X2 Nr. 10 Änderung 2]

Gespeichert in `users/{uid}/plattformbericht_status/{plattform}` unter `regeln.<regel_id>`: `{ ziel, profil_id, profil_version, art_roh, vorzeichen, angelegt_am, geaendert_am }`. [Z B1 `einstellungen`]

**Prüfregeln** (im Worker bei jeder Anwendung, Funktion rein, ohne Netz): [Z Ä3, X2 Nr. 10 Änderungen 1 bis 4]
1. Eine Regel gilt nur, wenn die aus Plattform, `profil_id`, `profil_version`, `art_roh` und `vorzeichen` der Zeile berechnete `regel_id` der gespeicherten entspricht. Ändert sich `profil_version`, trifft keine Regel mehr; die App fragt neu.
2. Ziel `auszahlung` wirkt nur, wenn die Zeile das Plattformguthaben mindert (`netto_cent < 0`) **und** die Summenprobe der Tagesaufrufe grün ist (`summen_app` gleich Nachrechnung; bei PayPal zusätzlich `saldo_cent` ohne Abweichung). Sonst bleibt die Zeile unter "Prüfen" mit `pruefen: 'REGEL_AUSZAHLUNG_ABGELEHNT'`. [Annahme: Kriterium `netto_cent < 0` als Maß für "mindert das Guthaben"]
3. Ziel `gebuehr` setzt `gebuehr_cent < 0` voraus; Ziel `verkauf` setzt `brutto_cent > 0` voraus; Ziel `erstattung` setzt `brutto_cent < 0` voraus. Sonst `pruefen: 'REGEL_VORZEICHEN'`. [Annahme]
4. Ziele `verkauf` und `erstattung` brauchen trotz Regel die Bestätigung je Tag (`bestaetigungen`, Abschnitt 7.3). Ziel `gebuehr` läuft über die Gebührenbestätigung je Import (Abschnitt 7.3).
5. Ziel `umrechnung` ordnet nur die Klasse zu; gebucht wird in Version 1 nichts (Abschnitt 3).
6. Jede Anlage, Änderung und Anwendung steht im Protokoll (`regeln_angewandt[]`, Abschnitt 10.1) und in der Audit-Kette, dort nur IDs und Zähler, keine Beträge. [X2 Nr. 10 Änderung 4, Z Gemeinsame Regeln Nr. 5]
7. In jeder Vorschau erscheinen die angewandten Regeln als Block (`regeln_angewandt`) mit `anzahl`, `summe_netto_cent`, `angelegt_am` für den Knopf "Regel ändern". [X2 Nr. 10 Änderung 3]

---

## 6. Einstellungen (Aktion `einstellungen`) und Originaldatei

### 6.1 Felder in `users/{uid}/plattformbericht_status/{plattform}` (nur der Worker schreibt)

| Feld | Inhalt | Fundstelle |
|---|---|---|
| `original_archiv` | `'kontolux'` oder `'selbst'`; **keine Vorauswahl**: ohne Wert verweigert `buchen` mit `ARCHIV_FEHLT` | [Z Ä4, X2 Nr. 11] |
| `original_archiv_gewaehlt_am`, `original_archiv_hinweis_version` | Zeitpunkt (vom Worker) und Version des angezeigten Hinweistextes | [Z B1] |
| `erinnerung_mail` | Boolean, Standard `false` | [T 3.6 e, Z Ä7] |
| `erinnerung_mail_zustimmung_am` | Zeitstempel der **ersten** Zustimmung; bleibt beim erneuten Speichern stehen, wird beim Abbestellen gelöscht | [Z B9, `A:index.html:5996-6003` laut Z] |
| `erinnerung_hinweis_version` | Textversion der Einwilligung | [Z Ä7] |
| `ku_13b_hinweis_bestaetigt_am`, `ku_13b_hinweis_version` | Banner zu § 13b-Pflichten bestätigt. Gilt je Plattform | [Z Ä9, B1] [Annahme: je Plattform statt je Konto] |
| `regeln` | Map `regel_id` → Regel (Abschnitt 5) | [Z B1] |
| `konto_ref_liste` | Liste der `konto_ref`, höchstens 5, in Stufe 3 genau ein Eintrag | [T 3.6 e, E-T10] |
| `monate` | Map `JJJJ-MM` → `{ vollstaendig, markiert_am, import_ids[] }` (Aktion `monat_vollstaendig`) | [T 3.6 e] |
| `erinnerung_<JJJJ-MM>_am` | Merker gegen Doppelversand, schreibt der Mail-Lauf (B13) | [T 3.6 e] |
| `aktualisiert_am` | Zeitstempel | [Annahme] |

Das Verrechnungskonto für DATEV (`datev_plattformkonten.<plattform>`) liegt **nicht** hier, sondern in `profil/settings` (Client darf `profil/settings` schreiben, `A:firestore.rules:276-279` laut T 3.6 g); der Export prüft es bei jedem Lauf (B11). [Z Ä1, Z B11, Frage Q10] Ebenso die Gebühren-Steuerart: `profil/settings.plattform_gebuehr_steuerart.<plattform> = { wert, bestaetigt_am, vorschlag, hinweis_version }`. [T 3.6 g]

### 6.2 Originaldatei (Pflichtwahl, Z Ä4)

- Wahl `kontolux`: Die App packt die **unveränderte** Datei im Browser als ZIP und legt sie unter `users/{uid}/plattformberichte/{import_id}.zip` ab (nicht im Firestore, nicht über den Worker). Ist die Eingabe schon ein ZIP, wird sie nicht neu gepackt. [Z Ä4, Z B8]
- Storage-Regeln (`A:storage.rules`, geprüft): Anlegen erlaubt für den Eigentümer mit bestätigter E-Mail, `application/zip` (und `application/x-zip-compressed`) erlaubt, Größe **kleiner als** `10 * 1024 * 1024` = 10.485.760 Bytes; **Überschreiben nur** für `logo` und `sammelbelege/…`, also nicht für diesen Pfad; **Löschen** für alle Dateien gesperrt; Lesen nur der Eigentümer. `storage.rules` bleibt unverändert. [`A:storage.rules:6-16`]
- Gepackt 10.485.760 Bytes oder mehr: Wahl `selbst` mit Hinweis (kein Upload). [Z Ä4]
- Wahl `selbst`: Der Worker schreibt den Bestätigungszeitpunkt ins Protokoll (`original_archiv_bestaetigt_am`). [Z B9]
- Prüferzugriff: `plattformberichte` kommt in `PRUEFER_DATEI_ORDNER` (`W:worker.js:4396`, ursprünglich Z `:4378`). [Z Ä16]

### 6.3 Aktion `einstellungen`: Anfrage

Positivliste der Felder (alle optional außer `aktion`, `anfrage_id`, `plattform`; mindestens ein Änderungsfeld):

| Feld | Typ |
|---|---|
| `aktion` | `'einstellungen'` |
| `anfrage_id` | `^[A-Za-z0-9_-]{8,64}$` |
| `plattform` | Abschnitt 1 |
| `original_archiv` | `'kontolux'` \| `'selbst'`, dazu `hinweis_version` (Text, höchstens 40 Zeichen) |
| `erinnerung_mail` | Boolean, dazu `erinnerung_hinweis_version` (Text, höchstens 40 Zeichen) |
| `ku_13b_hinweis_bestaetigt` | `true`, dazu `ku_13b_hinweis_version` (Text, höchstens 40 Zeichen) |
| `regeln_setzen` | Liste (höchstens 50) von `{ regel_id, ziel, art_roh, vorzeichen, profil_id, profil_version }`; der Worker rechnet `regel_id` nach |
| `regeln_loeschen` | Liste (höchstens 50) von `regel_id` |
| `konto_ref_liste` | Liste (höchstens 5) von `konto_ref` |

**Antwort 200:** `{ "ok": true, "plattform": "stripe", "gesetzt": ["original_archiv", "erinnerung_mail"], "status": { …Felder aus 6.1 ohne `regeln`… } }`.
**Fehler:** `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`, `FORM` (Wert ungültig), `SCHLUESSEL_UNBEKANNT`, `KONFLIKT`.
**Schreibt:** `plattformbericht_status/{plattform}` (Vorbedingung `updateTime`, bei Neuanlage `exists=false`) und einen Audit-Eintrag (nur Feldnamen). Die Einwilligung setzt nur der Worker (der Client kann `plattformbericht_status` nicht schreiben). [T 3.16, Z Ä7]

---

## 7. Endpunkt `POST /plattformbericht`

### 7.1 Gemeinsames

- Authentifizierung wie die anderen `regel/`-Endpunkte: Firebase-ID-Token; der Router setzt `body.userId`, die UID kommt nie aus dem Body. [`W:regel/gemeinsam.js:30-40` Grundprüfung]
- Pflichtfelder jeder Anfrage: `aktion`, `anfrage_id` (`^[A-Za-z0-9_-]{8,64}$`, `W:regel/gemeinsam.js:8`). Antwort: `{ "ok": true, … }` oder `{ "ok": false, "fehler": [ { "code": "…" } ], …Zusatzfelder }` (`fehlerAntwort`, `W:regel/gemeinsam.js:17-19`).
- **Prüfreihenfolge** (T 3.13, wie `W:regel/kasse.js:7-9`, `:146-160`): 1. Grundprüfung (Größe, `anfrage_id`) 2. Schalter `bericht_import` (für Buchungen mit `plattform = 'paypal'` zusätzlich `bericht_import_paypal`) 3. Steuerprofil bereit (`PROFIL_FEHLT`) 4. AGB-Mindestfassung `AGB_MINDESTFASSUNG_BERICHT`, **fail-closed** (leerer Wert schaltet nichts frei) 5. Aktion bekannt, Positivliste, Formprüfung jeder Zeile 6. Festschreibung des Zeitraums (409 nur für diesen Tag) 7. Plan bilden, dann je Aufruf **ein** `:commit` 8. bei Konflikt höchstens 3 Wiederholungen (ganze Prüfung läuft neu), danach 409 `KONFLIKT`.
- Keine Beträge, Kundendaten oder Zeileninhalte in Logs und Audit. [Z Gemeinsame Regeln Nr. 5, T 3.13]
- Mit allen Schaltern aus antwortet der Worker 503 `VORUEBERGEHEND_ABGESCHALTET` mit `grund: 'FEATURE_AUS'` (`featureAusAntwort`, `W:regel/gemeinsam.js:22-24`); die Vertragsbezeichnung dafür ist `FEATURE_AUS`. [Z B9 Abnahme]

**Fehlercodes** (Vertragsnamen; HTTP-Status in Klammern):

| Code | Status | Bedeutung | Fundstelle |
|---|---|---|---|
| `FEATURE_AUS` | 503 | Schalter aus (Wire-Form `VORUEBERGEHEND_ABGESCHALTET`, `grund FEATURE_AUS`) | [Z B1] |
| `AGB_FASSUNG` | 403 | Zustimmung zur Mindestfassung fehlt (das Kassenbuch nennt den Code `AGB_FEHLT`, `W:regel/kasse.js:156`; die App behandelt beide gleich) | [Z B1, Ä8] [Annahme: Name] |
| `PROFIL_FEHLT` | 403 | Steuerprofil nicht bestätigt | [Z B1, `W:regel/kasse.js:154`] |
| `FORM` | 400 | Feldwert oder Zeile ungültig; Zusatzfeld `feld` (Name, nie der Wert) und `zeile` (Index) | [Z B1] |
| `SCHLUESSEL_UNBEKANNT` | 400 | Feld nicht in der Positivliste | [W-API 6] |
| `AKTION_UNBEKANNT` | 400 | `aktion` fehlt oder unbekannt | [W-API 6, `W:regel/kasse.js:158`] |
| `BODY_ZU_GROSS`, `BODY_UNGUELTIG`, `ANFRAGE_ID_UNGUELTIG` | 400 | Grundprüfung | [`W:regel/gemeinsam.js:32-40`] |
| `NICHT_ANGEMELDET` | 401 | kein gültiges Token | [`W:regel/gemeinsam.js:34`] |
| `PAYPAL_NUR_LESEN` | 403 | `buchen` für PayPal, aber `bericht_import_paypal` für dieses Konto aus | [Z B1, B9, Ä10] |
| `ARCHIV_FEHLT` | 409 | Wahl `kontolux` ohne `archiv_sha256` und `archiv_pfad`, oder gar keine Wahl | [Z B1, B9] |
| `FESTGESCHRIEBEN` | 409 | Der Zeitraum dieses Tages ist festgeschrieben; Zusatzfeld `zeitraum`; nichts geschrieben | [Z B1, T 3.13 Punkt 6] |
| `KONFLIKT` | 409 | Wettlauf (Tagesindex, Protokoll, Auszahlung, Status) auch nach 3 Versuchen | [T 3.13, `W:regel/kasse.js:57`] |
| `BELEG_VORHANDEN` | 409 | Die Beleg-ID ist schon belegt; nur dieser Tag bricht ab; Zusatzfeld `beleg_id` | [T 3.7, Z B1] |
| `SUMME_ABWEICHUNG` | 409 | Die Nachrechnung des Workers weicht von `summen_app` oder den bestätigten Summen ab; nichts geschrieben | [T 3.19 Nr. 5, Z B1] |
| `KU_13B_HINWEIS_FEHLT` | – | **kein HTTP-Fehler**: erscheint als `gebuehren_offen[].code` in der Antwort (Gebühren eines Kleinunternehmers nach § 13b ohne Bestätigung des Banners) | [Z Ä9, B6] |
| `IMPORT_UNBEKANNT` | 404 | `import_id` hat kein Protokoll (`nachtrag`, `zurueckziehen`) | [Annahme] |
| `AUSZAHLUNG_UNBEKANNT` | 404 | kein Auszahlungsdatensatz | [Annahme] |
| `BANK_BEREITS_ZUGEORDNET` | 409 | Auszahlung ist schon einer anderen Bankzeile zugeordnet | [Annahme] |
| `NICHT_ZURUECKZIEHBAR` | 409 | Beleg oder Tag festgeschrieben, oder Import nicht gebucht | [Annahme] |
| `SCHLUESSEL_FEHLT` | 503 | Signaturschlüssel (HMAC) nicht gesetzt; Buchung verweigert (fail-closed) | [`W:regel/plattform-signatur.js:24-26` Gegenstück, Frage Q9] |
| `BUDGET_ERSCHOEPFT`, `LESEFEHLER` | 503 | Unteranfragen-Budget oder Lesefehler; nichts geschrieben | [W-API 6] |

### 7.2 Aktion `vorschau` (schreibt nichts)

**Anfrage, Positivliste:**

| Feld | Typ, Regel | Pflicht |
|---|---|---|
| `aktion` | `'vorschau'` | ja |
| `anfrage_id` | siehe 7.1 | ja |
| `plattform`, `konto_ref` | Abschnitt 1 (`konto_ref` Standard `standard`) | `plattform` ja |
| `profil_id`, `profil_version` | Abschnitt 1 | ja |
| `datei_sha256` | SHA-256 (hex, 64 Zeichen) der **unveränderten** Datei | ja |
| `datei_groesse` | ganze Zahl, Bytes | ja |
| `tag` | Berliner Tag aller Zeilen | ja |
| `teil`, `teile` | ganze Zahlen ab 1, `teil <= teile <= 200` (Standard 1 und 1) | nein |
| `zeilen` | Liste normalisierter Zeilen (Abschnitt 2), Grenzen Abschnitt 11 | ja |
| `summen_app` | Map `"<art>\|<waehrung>"` → `{ n, brutto_cent, gebuehr_cent, netto_cent }` über die Zeilen dieses Aufrufs | ja |
| `zeitzone_datei` | `'utc'` \| `'europe_berlin'`, nur Stripe `created` ohne `_utc` (bestätigt ohne Vorauswahl) | nein |

Die Vorschau gleicht die Zeilen mit Webhook-Belegen ab (Abschnitt 8) und mit dem Tagesindex (schon gebuchte Zeilen).

**Antwort 200:**

```
{
  "ok": true,
  "import_id": "<32 hex>",
  "tag": "JJJJ-MM-TT", "teil": 1, "teile": 1,
  "zeilen": { "gesamt": n, "neu": n, "schon_gebucht": n },
  "klassen": { "<art>|<waehrung>": { "n": n, "brutto_cent": n, "gebuehr_cent": n, "netto_cent": n } },
  "deckung": { "gedeckt": n, "moeglicherweise_gedeckt": n, "fehlt_im_webhook": n, "betrag_weicht_ab": n },
  "belege_geplant": [ { "beleg_id": "… oder null, solange nicht buchbar", "bericht_art": "gebuehr|einnahme|korrektur", "steuerschluessel": "…", "land": "…", "waehrung": "EUR", "anzahl": n, "summe_cent": n, "buchbar": true|false, "grund_offen": "KU_13B_HINWEIS_FEHLT|GEBUEHR_STEUERART_FEHLT|…" } ],
  "gebuehren_offen": [ { "code": "…", "summe_cent": n } ],
  "pruefen": [ { "code": "…", "anzahl": n, "beispiele": [ { "z": "…", "tag": "…", "art_roh": "…", "netto_cent": n } ] } ],
  "regeln_angewandt": [ { "regel_id": "…", "ziel": "…", "anzahl": n, "summe_netto_cent": n, "angelegt_am": "…" } ],
  "auszahlungen": [ { "auszahlung_ref": "…", "summe_netto_cent": n } ],
  "summenprobe": { "ok": true, "abweichung_cent": 0 },
  "paket_vorschau": { "pakete": n, "bytes": n }
}
```

`beispiele` enthält höchstens 20 Zeilen je Code und nie Personendaten. Antwort höchstens 100 KB [Annahme]. **Fehler:** alle Codes aus 7.1 außer `ARCHIV_FEHLT`, `BELEG_VORHANDEN`, `PAYPAL_NUR_LESEN` (die Vorschau liest nur); `FESTGESCHRIEBEN` wird hier nicht als Fehler, sondern als `belege_geplant[].buchbar=false` mit `grund_offen: 'FESTGESCHRIEBEN'` gemeldet. [Annahme]

**Beispiel (erfunden, Stripe, 14.10.2026):**

Anfrage:

```json
{
  "aktion": "vorschau", "anfrage_id": "TEST_vorschau_0001", "plattform": "stripe", "konto_ref": "standard",
  "profil_id": "stripe_payout_itemized", "profil_version": 1,
  "datei_sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", "datei_groesse": 48213,
  "tag": "2026-10-14", "teil": 1, "teile": 1, "zeitzone_datei": "utc",
  "summen_app": {
    "verkauf|EUR": { "n": 1, "brutto_cent": 5950, "gebuehr_cent": -114, "netto_cent": 5836 },
    "erstattung|EUR": { "n": 1, "brutto_cent": -2000, "gebuehr_cent": 0, "netto_cent": -2000 }
  },
  "zeilen": [
    { "z": "3f9a1c52b7d04e68a1c93be07d5f2a84", "ref": "txn_TEST_0001", "bezug_ref": "pi_TEST_0001", "auszahlung_ref": "po_TEST_0001",
      "art": "verkauf", "art_roh": "charge", "zeit_utc": "2026-10-14T09:12:44Z", "tag": "2026-10-14",
      "brutto_cent": 5950, "gebuehr_cent": -114, "netto_cent": 5836, "waehrung": "EUR",
      "land": { "code": "DE", "quelle": "karte" }, "artikel": "TEST Kurs Einsteiger",
      "profil_id": "stripe_payout_itemized", "profil_version": 1,
      "extra": { "reporting_category": "charge", "description": "TEST Zahlung" } },
    { "z": "c04e7b19a2d85f36e1b70c9a4d28f563", "ref": "txn_TEST_0002", "bezug_ref": "pi_TEST_0001", "auszahlung_ref": "po_TEST_0001",
      "art": "erstattung", "art_roh": "refund", "zeit_utc": "2026-10-14T15:40:02Z", "tag": "2026-10-14",
      "brutto_cent": -2000, "gebuehr_cent": 0, "netto_cent": -2000, "waehrung": "EUR",
      "profil_id": "stripe_payout_itemized", "profil_version": 1,
      "extra": { "reporting_category": "refund" } }
  ]
}
```

Antwort (Gebühren-Steuerart noch nicht bestätigt, Erstattung ohne Webhook):

```json
{
  "ok": true, "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14", "teil": 1, "teile": 1,
  "zeilen": { "gesamt": 2, "neu": 2, "schon_gebucht": 0 },
  "klassen": {
    "verkauf|EUR": { "n": 1, "brutto_cent": 5950, "gebuehr_cent": -114, "netto_cent": 5836 },
    "erstattung|EUR": { "n": 1, "brutto_cent": -2000, "gebuehr_cent": 0, "netto_cent": -2000 }
  },
  "deckung": { "gedeckt": 1, "moeglicherweise_gedeckt": 0, "fehlt_im_webhook": 0, "betrag_weicht_ab": 0 },
  "belege_geplant": [
    { "beleg_id": null, "bericht_art": "gebuehr", "steuerschluessel": "gebuehr/-/transaktion/-", "land": "-", "waehrung": "EUR", "anzahl": 1, "summe_cent": 114, "buchbar": false, "grund_offen": "GEBUEHR_STEUERART_FEHLT" },
    { "beleg_id": "beleg_pb_9e27d4b0a1c85f3672b0e4d19a8c7f60", "bericht_art": "korrektur", "steuerschluessel": "korrektur/-/-/-", "land": "-", "waehrung": "EUR", "anzahl": 1, "summe_cent": 2000, "buchbar": true }
  ],
  "gebuehren_offen": [ { "code": "GEBUEHR_STEUERART_FEHLT", "summe_cent": 114 } ],
  "pruefen": [],
  "regeln_angewandt": [],
  "auszahlungen": [ { "auszahlung_ref": "po_TEST_0001", "summe_netto_cent": 3836 } ],
  "summenprobe": { "ok": true, "abweichung_cent": 0 },
  "paket_vorschau": { "pakete": 1, "bytes": 1342 }
}
```

### 7.3 Aktion `buchen` (je Aufruf **ein** Tages-Commit)

**Anfrage:** alle Felder von `vorschau` (7.2), dazu (Positivliste):

| Feld | Typ, Regel | Pflicht |
|---|---|---|
| `aktion` | `'buchen'` | ja |
| `original` | `{ modus: 'kontolux' \| 'selbst', original_sha256, archiv_sha256, archiv_pfad, archiv_groesse }`. Bei `kontolux` sind `archiv_sha256` (64 hex) und `archiv_pfad` (`users/<uid>/plattformberichte/<import_id>.zip`, der Worker prüft den Pfad auf die eigene UID und `import_id`) Pflicht, sonst `ARCHIV_FEHLT`. Ist die Eingabe ein ZIP, gilt `archiv_sha256 == original_sha256` | ja |
| `tage_erwartet` | Liste der Berliner Tage der ganzen Datei (höchstens 400), in jedem Aufruf gleich; bestimmt, wann das Protokoll `gebucht` wird | ja |
| `zeitraum` | `{ von, bis }` der Datei (Tage) | ja |
| `auszahlungen` | Liste (höchstens 50) von `{ auszahlung_ref, datum, betrag_cent, waehrung }`: Gesamtbetrag laut Datei (Stripe: Summe `net` je `automatic_payout_id`; PayPal: Betrag der Abbuchungszeile) | nein |
| `bestaetigungen` | siehe unten | nein |
| `zeilen_gesamt`, `app_version`, `kern_version` | ganze Zahl; Text höchstens 40 Zeichen | ja |

**`bestaetigungen`** (Positivliste): [T 2 Nr. 5, Z Ä3, Ä11, X2 Nr. 15]
- `gebuehr_steuerart`: `{ wert: 'RC_13B_EU' \| 'STEUERFREI_LAUT_ANBIETER' \| 'DE_UST_AUSGEWIESEN' \| 'UNKLAR', hinweis_version, gebuehr_summe_cent }` (`gebuehr_summe_cent` = Summe der Gebühren des Aufrufs als **positive** Zahl). Der Worker vergleicht `wert` mit `profil/settings.plattform_gebuehr_steuerart.<plattform>.wert` (muss gleich sein, sonst bleiben die Gebühren offen mit Code `GEBUEHR_STEUERART_ABWEICHT`) und `gebuehr_summe_cent` mit seiner Nachrechnung (sonst `SUMME_ABWEICHUNG`). Fehlt die Angabe: Gebühren offen (`gebuehren_offen`, Code `GEBUEHR_STEUERART_FEHLT`). [T 3.8]
- `einnahme_fehlt`: Boolean (Bestätigung für alle `fehlt_im_webhook`-Zeilen dieses Tages). Steuerfall bleibt `UNBEKANNT` (Frage Q16). [T 3.9, Z 1.1 Schluss]
- `erstattung_tag`: Boolean (Bestätigung für alle Erstattungen ohne Webhook dieses Tages). [Z Ä3]
- `rueckbuchungen`: Liste (höchstens 40) von `{ z, bestritten: true \| false \| null }`. `null` heißt "Weiß ich noch nicht". Keine Vorauswahl in der App. [Z Ä11, X2 Nr. 15]

**Wirkung (ein `:commit` je Tag, Vorbedingungen):** [T 3.13, Z B9]
1. Paket(e) `plattformpakete/{paket_id}` (`exists=false`), Abschnitt 10.2.
2. Tagesindex `plattformtage/{plattform}_{konto_ref}_{tag}` (Vorbedingung `updateTime`, Neuanlage `exists=false`), Abschnitt 10.3.
3. Belege `dokumente/{beleg_id}` (`exists=false`, `gesperrt: true`, `gesperrt_durch: ['plattformbericht']`), Abschnitt 8.
4. Tagesbewegung gebündelt: ein Inkrement auf `tagesdaten/{tag}` (Einnahmen) und auf `profil/settings.ausgabe_<tag>` (Ausgaben), je Beleg ein Dokument `tagesbuchungen/tb_<beleg_id>` mit `exists=false` (Wiederholung scheitert an der Vorbedingung, statt doppelt zu erhöhen). [T 3.13, Z B9 S10]
5. Auszahlungsdatensätze (Abschnitt 10.4), Protokoll (Abschnitt 10.1, `tage_gebucht` per `appendMissingElements`), Audit-Kopf (`updateTime`), Belegzähler.
6. **Belegzähler:** `users/{uid}/webhook_processed/zaehler_belege_{JJJJ-MM}` wird um die Zahl **n der neu gebuchten Belege dieses Commits** erhöht (ein Inkrement je Commit, nicht je Beleg). Monat = Monat des Buchungszeitpunkts in Berlin. Dafür wird `zaehleBeleg` um einen Mengenparameter erweitert (heute fest 1). [Z Ä15, `W:regel/integr-fundament.js:72-75`] [Annahme: Monat des Buchungszeitpunkts, Frage Q17]
7. Mindestens **1 Sekunde Abstand** zwischen zwei Tages-Commits desselben Kontos, sobald `profil/settings` betroffen ist (die App sendet die Tage nacheinander). Das gilt unabhängig vom Paid-Plan. [T 3.13, Z B9 Regeln]

Weitere Regeln:
- Schreibt der Aufruf nichts Neues (alle Zeilen schon im Index): Antwort 200 mit `ergebnis: 'nichts_zu_buchen'`. Ein zweiter Import derselben Datei bucht nichts. [Z B9 Abnahme]
- Ist das Protokoll dieses `import_id` schon `gebucht`: `ergebnis: 'nichts_zu_buchen'`, `grund: 'IMPORT_SCHON_GEBUCHT'`.
- Korrektur-/Rückbuchungszeilen je Aufruf höchstens 40 (Commit-Größe); mehr: `FORM`, die App teilt in `teil`. [Annahme]
- Der Worker rechnet den Plan aus den Zeilen selbst nach und vergleicht mit `summen_app`; Abweichung lehnt ab (`SUMME_ABWEICHUNG`). [T 3.19 Nr. 5]
- Kleinunternehmer-Sperre (reine Funktion): Steuerart `RC_13B_EU` bei Steuerstatus `ku` am Tag ohne `ku_13b_hinweis_bestaetigt_am` ergibt `gebuehren_offen` mit Code `KU_13B_HINWEIS_FEHLT`. Zusätzlich bleibt die Sperre dauerhaft an, wenn der Goldentest aus B3 rot ist (Frage Q18). [Z Ä9, B3, B6]
- Streitgebühr erbt die Steuerart der Transaktionsgebühr desselben Anbieters. [T 3.8, J1 laut T]

**Antwort 200:**

```
{
  "ok": true,
  "ergebnis": "gebucht" | "nichts_zu_buchen" | "teilweise",
  "import_id": "…", "tag": "…", "teil": 1, "teile": 1,
  "pakete": [ "pp_stripe_20261014_5c1e0a9d7b3f_1_1" ],
  "belege": [ { "beleg_id": "…", "bericht_art": "gebuehr|einnahme|korrektur", "summe_cent": n } ],
  "zeilen": { "neu": n, "schon_gebucht": n, "offen": n, "pruefen": n },
  "gebuehren_offen": [ { "code": "…", "summe_cent": n } ],
  "offene_rueckbuchungen": [ "<z>" ],
  "auszahlungen": [ { "auszahlung_ref": "…", "status": "bank_offen|differenz|fremdwaehrung", "differenz_cent": n } ],
  "protokoll": { "status": "teilweise|gebucht", "tage_gebucht": n, "tage_erwartet": n }
}
```

**Fehler:** alle Codes aus 7.1 (`FESTGESCHRIEBEN`, `KONFLIKT`, `BELEG_VORHANDEN`, `SUMME_ABWEICHUNG`, `ARCHIV_FEHLT`, `PAYPAL_NUR_LESEN`, …) für **diesen** Tag; die App setzt mit dem nächsten Tag fort, weil der Tagesindex gebuchte Zeilen kennt.

**Beispiel (erfunden):** Anfrage = Beispiel aus 7.2 mit `"aktion": "buchen"` und

```json
{
  "original": { "modus": "kontolux", "original_sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                "archiv_sha256": "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
                "archiv_pfad": "users/TESTUID0001/plattformberichte/5c1e0a9d7b3f48268e0d4a1c9b7f3e52.zip", "archiv_groesse": 9120 },
  "tage_erwartet": ["2026-10-14"], "zeitraum": { "von": "2026-10-14", "bis": "2026-10-14" },
  "auszahlungen": [ { "auszahlung_ref": "po_TEST_0001", "datum": "2026-10-16", "betrag_cent": 3836, "waehrung": "EUR" } ],
  "bestaetigungen": {
    "gebuehr_steuerart": { "wert": "RC_13B_EU", "hinweis_version": "2026-11-1", "gebuehr_summe_cent": 114 },
    "erstattung_tag": true
  },
  "zeilen_gesamt": 2, "app_version": "TEST", "kern_version": "2026.11.28-28"
}
```

Antwort:

```json
{
  "ok": true, "ergebnis": "gebucht", "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14", "teil": 1, "teile": 1,
  "pakete": ["pp_stripe_20261014_5c1e0a9d7b3f_1_1"],
  "belege": [
    { "beleg_id": "beleg_pb_b41f7a2e0c9d4368a5e1d7f20b83c6a9", "bericht_art": "gebuehr", "summe_cent": 114 },
    { "beleg_id": "beleg_pb_9e27d4b0a1c85f3672b0e4d19a8c7f60", "bericht_art": "korrektur", "summe_cent": 2000 }
  ],
  "zeilen": { "neu": 2, "schon_gebucht": 0, "offen": 0, "pruefen": 0 },
  "gebuehren_offen": [], "offene_rueckbuchungen": [],
  "auszahlungen": [ { "auszahlung_ref": "po_TEST_0001", "status": "bank_offen", "differenz_cent": 0 } ],
  "protokoll": { "status": "gebucht", "tage_gebucht": 1, "tage_erwartet": 1 }
}
```

### 7.4 Aktion `nachtrag` (einzelner Korrekturbeleg nach späterer Antwort)

Zweck: Eine Rückbuchung mit `bestritten: null` blieb im Tagesindex `s: 'offen'`; jetzt liegt die Antwort vor. Ein **eigener Commit**, nur dieser Beleg. [Z Ä11, B1, B9]

**Anfrage:** `aktion: 'nachtrag'`, `anfrage_id`, `plattform`, `konto_ref`, `import_id`, `tag`, `z` (Zeilenschlüssel der Rückbuchung), `bestritten` (`true` \| `false`; `null` ist hier nicht erlaubt), optional `bestaetigungen.erstattung_tag: true` (nicht nötig für Rückbuchungen). Weitere Felder: `SCHLUESSEL_UNBEKANNT`.

**Wirkung:** Der Worker liest die Zeile aus dem Paket (über den Tagesindex `p`), baut den Korrekturbeleg (Abschnitt 9), und schreibt in **einem** Commit: den Beleg (`exists=false`), die Tagesbewegung (`tb_<beleg_id>`, ein Inkrement), den Tagesindex (Vorbedingung `updateTime`: `s` von `offen` auf `gebucht`), das Protokoll (Vermerk in `nachtraege[]`), Audit, Zähler (+1). Das Paket bleibt unverändert.

**Antwort 200:** `{ "ok": true, "ergebnis": "gebucht", "beleg_id": "…", "z": "…", "protokoll": { "status": "…" } }`; ist die Zeile schon `gebucht`: `ergebnis: 'nichts_zu_buchen'`.
**Fehler:** `IMPORT_UNBEKANNT`, `FESTGESCHRIEBEN`, `KONFLIKT`, `BELEG_VORHANDEN`, `FORM` (`z` nicht `offen`), `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`, `PAYPAL_NUR_LESEN`.

**Beispiel (erfunden):**

```json
{ "aktion": "nachtrag", "anfrage_id": "TEST_nachtrag_0001", "plattform": "stripe", "konto_ref": "standard",
  "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-20", "z": "8d21f6a0c3b94e57d0a18f2b6c7e4953", "bestritten": false }
```

```json
{ "ok": true, "ergebnis": "gebucht", "beleg_id": "beleg_pb_2a6f9c0d4e8b41735f1a9d6c0b2e8f47", "z": "8d21f6a0c3b94e57d0a18f2b6c7e4953", "protokoll": { "status": "gebucht" } }
```

### 7.5 Aktion `auszahlung_bank`

Zweck: Eine Bankzeile einer Auszahlung zuordnen. Die App sendet erst nach Bestätigung durch den Nutzer. [T 3.11, T 3.13]

**Anfrage:** `aktion: 'auszahlung_bank'`, `anfrage_id`, `plattform`, `konto_ref`, `auszahlung_ref`, `bank`: `{ datum (Tag), betrag_cent, fingerabdruck }` (`fingerabdruck`: strenger Umsatz-Fingerabdruck der App, Text `^[A-Za-z0-9]{1,32}$`, keine IBAN im Klartext, `A:kontoauszug.js:575-584`), `zugeordnet_durch` (`'automatisch'` \| `'nutzer'`), `nutzer_bestaetigt: true` (Pflicht).

**Wirkung:** Auszahlungsdatensatz (Vorbedingung `updateTime`): `bank` gesetzt, `zugeordnet_am`, `zugeordnet_durch`; Status `bank_zugeordnet`, wenn `bank.betrag_cent == betrag_cent` und `differenz_cent == 0`, sonst `differenz` (gebucht wird dabei nichts, J2 6(d) "Differenz größer 0,00 EUR führt zu Klärung"). Fremdwährungsauszahlungen bleiben `fremdwaehrung`. Audit-Eintrag (nur IDs). [T 3.6 d, T 3.11]

**Antwort 200:** `{ "ok": true, "auszahlung_ref": "…", "status": "bank_zugeordnet" | "differenz", "differenz_cent": n }`.
**Fehler:** `AUSZAHLUNG_UNBEKANNT`, `BANK_BEREITS_ZUGEORDNET`, `KONFLIKT`, `FORM`, `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`.

**Beispiel (erfunden):**

```json
{ "aktion": "auszahlung_bank", "anfrage_id": "TEST_bank_0001", "plattform": "stripe", "konto_ref": "standard", "auszahlung_ref": "po_TEST_0001",
  "bank": { "datum": "2026-10-16", "betrag_cent": 3836, "fingerabdruck": "7a3k9x2m4q" }, "zugeordnet_durch": "nutzer", "nutzer_bestaetigt": true }
```

```json
{ "ok": true, "auszahlung_ref": "po_TEST_0001", "status": "bank_zugeordnet", "differenz_cent": 0 }
```

### 7.6 Aktion `monat_vollstaendig`

**Anfrage:** `aktion`, `anfrage_id`, `plattform`, `konto_ref`, `monat` (`JJJJ-MM`), `vollstaendig` (Boolean; `false` hebt die Markierung auf), `import_ids` (Liste, höchstens 10, jeweils 32 hex).
**Wirkung:** `plattformbericht_status/{plattform}.monate.<monat> = { vollstaendig, markiert_am, import_ids }` (Vorbedingung `updateTime`), Audit (Monat, Zahl der Importe). Sie schaltet erst die Rückrichtung (Webhook ohne Bericht) für diesen Monat frei. [T 3.4 Rückrichtung, T 3.13]
**Antwort 200:** `{ "ok": true, "monat": "2026-10", "vollstaendig": true, "markiert_am": "<ISO>" }`.
**Fehler:** `FORM`, `KONFLIKT`, `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`.

**Beispiel (erfunden):**

```json
{ "aktion": "monat_vollstaendig", "anfrage_id": "TEST_monat_0001", "plattform": "stripe", "konto_ref": "standard", "monat": "2026-10", "vollstaendig": true,
  "import_ids": ["5c1e0a9d7b3f48268e0d4a1c9b7f3e52"] }
```

```json
{ "ok": true, "monat": "2026-10", "vollstaendig": true, "markiert_am": "2026-11-05T08:00:00Z" }
```

### 7.7 Aktion `zurueckziehen`

Zweck: Fehlerhaften Import zurücknehmen, **je Tag ein Aufruf**. [T 3.13, Z B9]

**Anfrage:** `aktion`, `anfrage_id`, `plattform`, `konto_ref`, `import_id`, `tag`.
**Wirkung (ein Commit je Tag):** Jeder Bericht-Beleg des Tages erhält einen **Storno-Gegenbeleg** (ID `beleg_pbs_<sha256(uid|beleg_id|storno)[0:32]>`, `exists=false`, `storno_von: <beleg_id>`, gegengleiche Beträge, `gesperrt: true`), sofern der Zeitraum nicht festgeschrieben ist; die Tagesbewegung wird gegengebucht (`tb_<storno-beleg_id>`); die Indexeinträge der Zeilen dieses Imports werden entfernt (Vorbedingung `updateTime`); Pakete **bleiben unverändert**, der Vermerk steht im Tagesindex (`zurueckgezogen_pakete[]`) und im Protokoll (`tage_zurueckgezogen[]`); Protokollstatus `zurueckgezogen`, wenn alle Tage zurückgezogen sind. [T 3.13 "Storno-Korrekturbeleg"] [Annahme: Storno-Gegenbeleg statt Flag `storniert`, Frage Q19]
**Antwort 200:** `{ "ok": true, "import_id": "…", "tag": "…", "ergebnis": "zurueckgezogen" | "nichts_zu_tun", "storno_belege": [ "…" ], "protokoll": { "status": "…", "tage_zurueckgezogen": n } }`.
**Fehler:** `IMPORT_UNBEKANNT`, `NICHT_ZURUECKZIEHBAR` (festgeschrieben), `FESTGESCHRIEBEN`, `KONFLIKT`, `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`.

**Beispiel (erfunden):**

```json
{ "aktion": "zurueckziehen", "anfrage_id": "TEST_zurueck_0001", "plattform": "stripe", "konto_ref": "standard", "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14" }
```

```json
{ "ok": true, "import_id": "5c1e0a9d7b3f48268e0d4a1c9b7f3e52", "tag": "2026-10-14", "ergebnis": "zurueckgezogen",
  "storno_belege": ["beleg_pbs_6b0d3e9a1c7f4825a2e8d0b4c9f61e73", "beleg_pbs_0c9e4a7d2b6f4183e5a1d8c3b7f20a96"],
  "protokoll": { "status": "zurueckgezogen", "tage_zurueckgezogen": 1 } }
```

(Die Aktion `einstellungen` mit Anfrage, Antwort und Fehlern steht in Abschnitt 6.3. Beispiel: Anfrage `{ "aktion": "einstellungen", "anfrage_id": "TEST_einst_0001", "plattform": "stripe", "original_archiv": "kontolux", "hinweis_version": "2026-11-1", "erinnerung_mail": true, "erinnerung_hinweis_version": "2026-11-1" }`, Antwort `{ "ok": true, "plattform": "stripe", "gesetzt": ["original_archiv", "erinnerung_mail"], "status": { "original_archiv": "kontolux", "erinnerung_mail": true } }`.)

---

## 8. Bericht-Belege (Felder in `users/{uid}/dokumente`)

| Feld | Inhalt | Fundstelle |
|---|---|---|
| ID | `beleg_pb_<sha256(uid\|plattform\|konto_ref\|tag\|bericht_art\|steuerschluessel\|land\|waehrung\|sortierte Zeilenschlüssel)[0:32]>`; Zeilenschlüssel `z` aufsteigend, mit `,` verbunden. Korrekturbelege (ein `z` je Beleg) bilden die ID mit `bericht_art = 'korrektur'` und enthalten **nicht** die Antwort zu `bestritten`, damit `nachtrag` dieselbe ID erzeugt. Unabhängig von der Import-ID. Anlage mit `exists=false` | [T 3.7, Z Ä12] |
| `quelle` | `plattformbericht_<plattform>` (Plattformquelle ohne Kernänderung), `manuell: false`, `bezahlt: true`, `bezahlt_am: tag` | [T 3.7, T 1.2 B7] |
| `bericht_art` | `gebuehr` \| `einnahme` \| `korrektur` (`kursdifferenz` reserviert, in Version 1 nie geschrieben) | [T 3.7] [Annahme: Reservierung, Abschnitt 12 Nr. 5] |
| `bericht` | `{ import_id, paket_ids[], zeilen_anzahl, sha256 }`; bei Korrekturbelegen zusätzlich `z`. `sha256` ist die SHA-256 über die Zeilenschlüssel des Belegs | [T 3.7] [Annahme: `z` am Korrekturbeleg] |
| `bericht_sig` | HMAC wie Abschnitt 10.2 über `uid`, `beleg_id` und das kanonische JSON von `bericht` | [T 3.7] |
| `gesperrt`, `gesperrt_durch` | `true`, `['plattformbericht']` | [T 3.7, T 1.2 B14] |
| `buchungstext` | ohne Personendaten, zum Beispiel "Stripe Gebühren 14.10.2026, 37 Zahlungen" | [T 3.7, J2 5(d)] |
| `rechnungsnr` | `PB-<JJJJMMTT>-<import_id[0:6]>-<lfd>` (höchstens 36 Zeichen, DATEV-Belegfeld 1) | [T 3.7] [Annahme: Form] |
| `steuer` | über `schreibwegV2` wie Webhook-Belege; `herkunft: 'plattform'` | [T 3.7] |
| `gebuehr_steuerart` | bei `gebuehr`: `RC_13B_EU` \| `STEUERFREI_LAUT_ANBIETER` \| `DE_UST_AUSGEWIESEN` \| `UNKLAR` | [T 3.8] |
| `gebuehr_art` | bei `gebuehr`: `transaktion` \| `sonstige` \| `streit` | [T 3.8, J1 laut T] |
| `aufbewahrung_bis` | `<JJJJ des Tages + 10>-12-31` | [T 3.6 b, J2 5(d)] |

**`steuerschluessel`** (Teil der ID, damit gleiche Inhalte gleiche ID ergeben; die ID eines Gebührenbelegs hängt von der bestätigten Steuerart ab, solange sie fehlt, meldet die Vorschau `beleg_id: null`): `<bericht_art>/<gebuehr_steuerart oder '-'>/<gebuehr_art oder '-'>/<satz_bp oder '-'>`. [Annahme: Form] `land` ist bei Gebühren und Korrekturbelegen `-`.

**Abbildung Steuerart auf Kern-Eingabe** (T 3.8, T 1.2 B7):

| `gebuehr_steuerart` | Kern-Eingabe | Steuerfall |
|---|---|---|
| `RC_13B_EU` | `steuerwahl: 'reverse_charge_eu'`, Netto = Gebühr | `E_13B_EU_DL` |
| `STEUERFREI_LAUT_ANBIETER` | `steuerwahl: 'ohne_ust_ausgewiesen'` | `E_INLAND_OHNE_VORSTEUER` |
| `DE_UST_AUSGEWIESEN` | `steuerwahl: 'inland_19'` | `E_INLAND_VORSTEUER` |
| `UNKLAR` | `steuerwahl: 'weiss_nicht'` | `UNBEKANNT` (Beleg wird gebucht, steht nicht in den Summen) |

Vorschlag der App: Stripe `RC_13B_EU`, PayPal-Standardgebühr `STEUERFREI_LAUT_ANBIETER`, PayPal-Zusatzprodukte `UNKLAR`. Bestätigung erst durch den Nutzer; ohne Bestätigung nie buchen. [T 3.8, E-T8 in Z 1.1 Schluss] Keine Kernänderung. [Z Gemeinsame Regeln Nr. 3]

---

## 9. Deckungsschnittstelle `deckung(ref)` und Korrekturbeleg-Schnittstelle

### 9.1 `deckung(ref)` (Worker, ein Aufruf je Zeile oder gebündelt; der Plan liest nicht selbst, die Ergebnisse werden übergeben)

Eingabe: `{ uid, plattform, ref, bezug_ref?, betrag_cent?, waehrung?, tag? }` (Ref: bei `verkauf` die `bezug_ref` = PaymentIntent bzw. Capture-ID, bei `erstattung` die Bezugszahlung). [Z Ä12, B1]

Reihenfolge:
1. **Beleg mit `plattform_ref`:** Gleichheitsabfrage `plattform_ref == '<plattform>:<ref>'` (Form `stripe:<pi_…>`, `paypal:<capture>`, höchstens 80 Zeichen nach dem Doppelpunkt, nicht signiert), Beleg `typ = rechnung_ausgehend`, nicht gelöscht, nicht storniert. Genau ein Treffer mit gleichem Betrag in der Bruttowährung: `gedeckt`. Genau ein Treffer mit anderem Betrag: `betrag_weicht_ab`. Mehr als ein Treffer: `moeglicherweise_gedeckt`. [W-API 2.1, `W:regel/erstattung-korrektur.js:141-169` Muster]
2. **Tagesindex einer Paketzeile mit `herkunft: 'webhook'`:** Der Worker berechnet den Zeilenschlüssel wie in Abschnitt 2 und sucht ihn im Tagesindex (Abschnitt 10.3). Eintrag gefunden, dessen Paket `herkunft: 'webhook'` trägt: `gedeckt`. (Version 1 schreibt nur `herkunft: 'bericht'`; der Weg ist für F2 vorbereitet.) [Z Ä12]
3. **Altbestand ohne `plattform_ref`** (Stripe): Belege des Tages (Gleichheit `bezahlt_am == tag`, höchstens 2 Seiten) mit `buchungstext`, der `pi_…` der Zeile enthält, oder mit gleichem Betrag: `moeglicherweise_gedeckt`. PayPal-Altbestand: nur Betrag und Tag, ebenfalls `moeglicherweise_gedeckt`. Nie über E-Mail abgleichen. [T 3.13 "Webhook-Belege lesen", T 3.19 Altbestand, Frage Q3]

Ausgabe: `{ ergebnis: 'gedeckt' | 'moeglicherweise_gedeckt' | 'betrag_weicht_ab' | 'nicht_gedeckt', quelle: 'beleg' | 'tagesindex' | 'altbestand' | null, beleg_id?, paket_id?, betrag_cent? }`. `gedeckt` über Weg 1 und Weg 2 wird gleich behandelt. `moeglicherweise_gedeckt` und `betrag_weicht_ab` werden **nie** als "fehlt im Webhook" gebucht; sie erscheinen in der Vorschau und stehen unter "Prüfen". [Z Ä12, Z B1 Punkt "Deckungsschnittstelle"]

### 9.2 Korrekturbeleg-Schnittstelle (Erstattung, Rückbuchung)

Gemeinsamer Erzeuger ist `korrekturBauen` mit `originalFinden` aus `W:regel/erstattung-korrektur.js` (nicht `korrektur.js rueckzahlungEntwurf`). [Z Ä14; Stand HEAD `a12bc18`: `originalFinden` `:141`, `kontoKern` `:226`, `korrekturBauen` `:244`]

**Eingaben an `originalFinden(fs, uid, info, quelle, weitereIds)`:** `info = { art: 'erstattung' | 'rueckbuchung', ref, bezugRef, abgeleiteteIds[] }`; **`quelle` ist die Webhook-Quelle des Originals** (`stripe_webhook`, `paypal_webhook`), nicht `plattformbericht_*`, weil `istOriginalKandidat` auf gleiche Quelle prüft (`:136`, Aufrufe `:145`, `:149`). `bezugRef` ist der `plattform_ref` der Zahlung (`stripe:<pi_…>`). Ergebnis `{ id, daten }` oder `{ grund }`. [Z B9, Frage Q2]

**Eingaben an `korrekturBauen({ fs, uid, profil, docId, tag, cent, art, bezugRef, orig, erst, felder, zeit, basis, optionen, fremdErst })`** (`:244`):
- `docId` = Beleg-ID nach Abschnitt 8, `tag` = Tag der Rückzahlung, `cent` = Betrag (positiv), `art` = `'erstattung'` | `'rueckbuchung'`, `orig` = `{ id, daten }`, `erst` = Altfelder der Erstattung (`betrag`, `quelle: 'plattformbericht_<plattform>'`, `createdAt`, `buchungstext`, `name`, `absender`), `felder` = REST-kodierte Felder des Korrekturbelegs, `basis = { erstattung: true, korrektur_art, plattform_ref (der Erstattung, falls bekannt), datum: tag }`, `optionen` = Kern-Optionen des Kontos (`kontoKern`, `:226`; mit `plattform_erstattung` gelten K9 Restbetrag und K10 Kleinunternehmer), `fremdErst = null` in Version 1.
- Ergebnis `{ grund }` oder `{ zusatz, steuer, overrides, entfernen }`. Bei `{ grund }` bleibt die Zeile unter "Prüfen" mit `pruefen: 'KORREKTUR_<GRUND in Großbuchstaben>'`.
- Gründe (`erstattung_grund`): `daten_unvollstaendig`, `fremdwaehrung`, `kein_bezug`, `profil_fehlt`, `status_nicht_regel`, `nicht_gefunden`, `mehrdeutig`, `original_nicht_bezahlt`, `original_nach_erstattung`, `original_satz_unklar`, `ueber_ursprungsentgelt`, `kern_summe`, `zeitraum_festgeschrieben`, `kern_lehnt_ab`, `drift`, `lesefehler` (`W:regel/erstattung-korrektur.js:39-40`) und **`kurs_offen`** (von `korrekturBauen` zurückgegeben, `:255`, fehlt aber in der exportierten Liste `ERSTATTUNG_GRUENDE`; Fund für B9). [W-API 2.2, W-2b2 Abschnitt 3 W4]

**Felder am Korrekturbeleg:** `typ: 'rechnung_eingehend'`, `erstattung: true`, `korrektur_art`, `ursprung_id` (Beleg-ID des Originals), `plattform_ref` (der Erstattung), `datum` = Tag der Rückzahlung, `erstattung_status: 'zugeordnet'`, `schema_version: 2`, `steuer` (Korrekturbeleg des Kerns, `rueckzahlung { datum, betrag_cent }`), bei Rückbuchung `steuer.kennzeichen ∋ 'rueckbuchung'`, plus die Bericht-Felder aus Abschnitt 8. [W-API 2.2]

**Werte `korrektur_art`:** `'erstattung'` | `'rueckbuchung'`. Mehr kennt der Worker nicht (`ERSTATTUNG_ARTEN`, `:35`). `'wiedergutschrift'` aus Z B1 und `erstattung_voll`/`erstattung_teil`/`gebuehr_erstattet` aus J3 10(d) gehören **nicht** in Version 1 (Abschnitt 12 Nr. 1 und 3).

**`rueckbuchung.bestritten`:** `true` \| `false` \| `null`, am Beleg als `rueckbuchung: { bestritten }` **gespeichert** (für einen späteren Kennzahl-50-Ausbau). Die Antwort ändert heute **keine Kennzahl** und keine Zeile 51; der Kern setzt nur Kennzeichen `rueckbuchung` und Hinweis `W_RUECKBUCHUNG`. Der Buchungstext trägt zusätzlich den Hinweis aus `HINWEIS_RUECKBUCHUNG` (`:163`), solange `bestritten` nicht beantwortet ist. [Y V1, X1 Nr. 1 laut Z Ä11, X2 Nr. 15] Frage an den Nutzer ohne Vorauswahl: "Ja, er bestreitet sie" / "Nein" / "Weiß ich noch nicht". Bei "Weiß ich noch nicht" bleibt dieser Beleg unter "Prüfen" (Index `s: 'offen'`), der übrige Tag wird gebucht; später `nachtrag`. [Z Ä11]

**Kleinunternehmer:** `korrekturBauen` lässt Kleinunternehmer-Erstattungen mit der Kern-Option `plattform_erstattung` zu (Steuerfall `A_KU`, K10); ohne Option `status_nicht_regel`. Der Vertrag folgt dem Ergebnis des Erzeugers, nicht einer pauschalen Sperre (Abschnitt 12 Nr. 4). [W-2b2 W4, Y K10]

**Nie:** Korrekturbelege werden nicht verdichtet (jeder braucht seinen Bezug); die Summe der Minderungen darf das Ursprungsentgelt nicht übersteigen (`ueber_ursprungsentgelt`). [T 3.9, J3 10(d) Rechenregel Nr. 3]

---

## 10. IDs, Sammlungen und Protokoll

Alle Sammlungen unter `users/{uid}/`. Der Eigentümer liest, nur der Worker schreibt (`allow write: if false`). [T 3.16, Z B10]

### 10.1 Protokoll `plattformimporte/{import_id}`

`import_id` = erste 32 Zeichen (hex klein) von `sha256(uid|datei_sha256|profil_id|profil_version)`. [T 3.6 (a)] [Annahme: Version im Hash, damit dieselbe Datei mit neuem Profil ein eigenes Protokoll bekommt]

Felder (T 3.6 (a), Z B1): `plattform`, `konto_ref`, `profil_id`, `profil_version`, `vertrag_version` (= 1), `datei_sha256`, `dateigroesse`, `zeilen_anzahl` (je Klasse), `zeitraum { von, bis }`, `summen` (je Klasse und Währung), `abweichungen` (Codes), `bestaetigungen` (Gebühren-Steuerart, Einnahme fehlt, Rückbuchung bestritten, Regeln mit Zeitpunkt), `regeln_angewandt[]` (`{ regel_id, ziel, anzahl, summe_netto_cent }`), `zeitzone_datei`, `original_archiv` (`kontolux` \| `selbst`), `original_sha256`, `archiv_sha256`, `archiv_pfad` (`users/{uid}/plattformberichte/{import_id}.zip`), `original_archiv_bestaetigt_am` (bei `selbst`), `status` (`teilweise` \| `gebucht` \| `zurueckgezogen`), `tage_erwartet[]`, `tage_gebucht[]`, `tage_zurueckgezogen[]`, `nachtraege[]` (`{ z, am, bestritten }`), `paket_ids[]`, `beleg_ids[]`, `extra_nachgefiltert`, `app_version`, `kern_version`, `erstellt_am`, `aktualisiert_am`.

Das Protokoll wird mit dem ersten Tages-Commit angelegt (`exists=false`) und mit jedem weiteren per `updateTime` fortgeschrieben; der Status `vorschau` aus T entfällt, weil `vorschau` nichts schreibt (Abschnitt 12 Nr. 6). `status` wird `gebucht`, wenn `tage_erwartet ⊆ tage_gebucht` und keine Rückbuchung `offen` ist, sonst `teilweise`. Daneben je Import ein `audit_log`-Eintrag mit `fingerabdruck` für den vorhandenen Dublettenweg und ein Eintrag in der Audit-Kette (`W:regel/audit.js`), ohne Beträge. [T 3.6 (a), Z Gemeinsame Regeln Nr. 5]

### 10.2 Tagespaket `plattformpakete/{paket_id}` (unveränderbar, Anlage `exists=false`)

- `paket_id = pp_<plattform>_<JJJJMMTT>_<quelle12>_<aufruf_teil>_<paket_nr>`; `quelle12` = die ersten 12 Zeichen von `import_id` (bei `herkunft: 'bericht'`) bzw. der Webhook-Lauf-Kennung (`quelle_ref`, bei `herkunft: 'webhook'`); `aufruf_teil` = `teil` des Aufrufs; `paket_nr` ab 1. Zeichen `[a-z0-9_]`. [T 3.6 (b)] [Annahme: zwei Zählfelder statt einem `<teil>`]
- Felder: `plattform`, `konto_ref`, `tag`, `monat`, `import_id`, `herkunft` (`'bericht'` \| `'webhook'`), `quelle_ref` (Import-ID oder später Webhook-Lauf), `teil`, `zeilen` (**ein** Textfeld, kanonisches JSONL), `zeilen_anzahl`, `sha256`, `summen` (je Art und Währung), `beleg_ids[]`, `aufbewahrung_bis`, `sig`. [T 3.6 (b), Z B1]
- **Kanonisches JSONL:** Je Zeile ein JSON-Objekt (normalisierte Zeile plus die Worker-Felder aus Abschnitt 2), Schlüssel rekursiv aufsteigend sortiert (inklusive `extra`), ohne Leerraum, UTF-8, Standard-JSON-Maskierung, Zeilen aufsteigend nach `z` (bytegenau), jede Zeile mit `\n` beendet. `sha256` = SHA-256 (hex klein) über die UTF-8-Bytes des Feldes `zeilen`. [T 3.6 (b)] [Annahme: Einzelheiten der Kanonisierung]
- **Teilung nach Bytes:** Ein Paket enthält höchstens **700.000 Bytes** im Feld `zeilen` (UTF-8); die Zeilenzahl (höchstens 2.000 je Paket) ist nur die zweite Grenze. Grund: `extra` vergrößert die Zeilen, das Firestore-Dokument darf 1 MiB nicht überschreiten. [Z B1, T 3.6 (b); 700.000 statt 700 KB: Annahme] Auch das ist unabhängig vom Paid-Plan.
- **`sig`:** `{ v, alg: 'HS256', mac }`, `mac = base64url(HMAC-SHA256(Schlüssel v, 'kontolux.plattformbericht.v' + v + '\n' + uid + '\n' + paket_id + '\n' + sha256))` nach dem Muster `W:regel/plattform-signatur.js`. Fehlt der Schlüssel: `SCHLUESSEL_FEHLT`, es wird nichts geschrieben. [T 3.6 (b); Frage Q9]
- Ein Vermerk "zurückgezogen" steht **nicht** am Paket (es bleibt unveränderbar), sondern im Tagesindex und im Protokoll (Abschnitt 7.7).

### 10.3 Tagesindex `plattformtage/{plattform}_{konto_ref}_{tag}`

- Veränderbar nur mit Vorbedingung `updateTime`.
- Felder: `plattform`, `konto_ref`, `tag`, `pakete[]` (Liste von `{ id, herkunft, quelle_ref }`), `zeilen` (Map), `zurueckgezogen_pakete[]`, `geaendert_am`. [T 3.6 (c)]
- **`zeilen`:** Schlüssel = die ersten 16 Zeichen von `z`; Wert `{ p, s }`; `p` = Position des Pakets in `pakete[]` (Kurzverweis), `s` = `'gebucht'` oder `'offen'`. `'offen'` bedeutet: Zeile im Paket, Korrekturbeleg noch nicht gebucht (Rückbuchung ohne Antwort). [Z B1]
- **Fortsetzung:** ab **8.000** Einträgen am Tag Dokument `…_2`, `…_3` (T nennt 20.000; mit den Werten `{ p, s }` wäre die 1-MiB-Grenze gefährdet). [T 3.6 (c)] [Annahme, Frage Q20]
- Zweck: Idempotenz auf Zeilenebene (Eintrag vorhanden = Zeile schon gebucht, **gleich welcher Herkunft**), Index "Transaktions-ID → Paket" (J2 6(d)) und die Deckung über `herkunft: 'webhook'`.

### 10.4 Auszahlung `plattformauszahlungen/{plattform}_{sha256(ref)[0:24]}`

Felder: `plattform`, `konto_ref`, `ref`, `datum`, `betrag_cent`, `waehrung`, `summe_netto_bericht_cent`, `differenz_cent`, `status` (`'bank_offen'` \| `'bank_zugeordnet'` \| `'differenz'` \| `'fremdwaehrung'`), `bank { datum, betrag_cent, fingerabdruck }`, `import_ids[]`, `zugeordnet_am`, `zugeordnet_durch` (`'automatisch'` \| `'nutzer'`). `summe_netto_bericht_cent` summiert der Worker je Tages-Commit aus den **neu gebuchten** Zeilen mit dieser `auszahlung_ref` (Vorbedingung `updateTime`); `differenz_cent = betrag_cent − summe_netto_bericht_cent`. [T 3.6 (d), T 3.11] [Annahme: Lese-Ändern-Schreiben statt Inkrement, damit `differenz_cent` im selben Commit stimmt]

### 10.5 Status `plattformbericht_status/{plattform}`: siehe Abschnitt 6.1.

### 10.6 Belege in `dokumente`: siehe Abschnitt 8. **Nicht** die Sammlung `sammelbelege` verwenden (sie ist schon für Plattform-Sammelrechnungen belegt, `A:firestore.rules:557-562` laut Z B10).

### 10.7 Listen

Die fünf Sammlungen (`plattformimporte`, `plattformpakete`, `plattformtage`, `plattformauszahlungen`, `plattformbericht_status`) kommen in `ARCHIV_SAMMLUNGEN` (`W:worker.js:6549`), in die Kontolöschung und in den Datenexport (`KX_EXPORT_SAMMLUNGEN`, `A:index.html`, laut T B15); der Ordner `plattformberichte` in `PRUEFER_DATEI_ORDNER` (`W:worker.js:4396`). [T 1.2 B15, Z B9, Ä16]

---

## 11. Größengrenzen

| Grenze | Basis (verbindlich in Version 1) | Paid-Annahme (nur nach Verifikation im Gate) | Fundstelle |
|---|---|---|---|
| Datei im Browser | Auswahl höchstens 50 MB; ZIP höchstens 20 Einträge, 200 MB entpackt, je CSV 60 MB; höchstens 300.000 Zeilen je Import | unverändert (Browsergrenze) | [T 3.12] |
| Zeilen je Aufruf | höchstens **2.000** | höchstens **5.000** (entspricht dem Block der App) | [T 3.12 Übertragung] [Paid-Annahme] |
| Größe je Aufruf (JSON-Text des Bodys) | höchstens **1.500.000** Zeichen (`maxZeichen` der Grundprüfung) | höchstens **4.000.000** Zeichen | [T 3.12; `W:regel/gemeinsam.js:32` Mechanismus] [Paid-Annahme] |
| Zeilen je Paket | höchstens 2.000, zweite Grenze nach Bytes | unverändert (Firestore) | [Z B1] |
| Bytes `zeilen` je Paket | höchstens **700.000** | unverändert (Firestore-Dokumentgrenze 1 MiB) | [Z B1] [Annahme] |
| Unteranfragen (Firestore) je Aufruf | höchstens **35** (`REGEL_UNTERANFRAGEN_MAX`, `W:regel/gemeinsam.js:12`); geplant je Tag 5 bis 8 | höchstens **150** je Aufruf (Cloudflare-Grenze 10.000, bewusst weit darunter) | [T 3.13 Unteranfragen] [Paid-Annahme] |
| Korrektur-/Rückbuchungszeilen je Aufruf | höchstens 40 | unverändert (Commit-Größe) | [Annahme] |
| Schreibvorgänge je Commit | höchstens 500 (Firestore), geplant höchstens 60, Vertragsgrenze 100 | unverändert (Firestore) | [T 3.13 (Annahme laut T 7)] |
| Abstand zwischen Tages-Commits | mindestens **1 Sekunde**, sobald `profil/settings` betroffen ist | unverändert (Schreibrate je Dokument, nicht Plan) | [T 3.13, Z B9] |
| Wiederholungen bei Konflikt | 3 | unverändert | [`W:regel/kasse.js:57`] |
| `teile` je Tag | höchstens 200 | unverändert | [Annahme] |
| `tage_erwartet` | höchstens 400 | unverändert | [Annahme] |
| Antwort `vorschau` | höchstens 100 KB, `beispiele` höchstens 20 je Code | unverändert | [Annahme] |
| Archiv-ZIP | kleiner als 10.485.760 Bytes (`storage.rules`) | unverändert (Storage-Regel) | [`A:storage.rules`] |
| Index je Tagesdokument | höchstens 8.000 Einträge | unverändert (Firestore) | [Annahme] |
| Altbestand-Suche (Deckung Weg 3) | höchstens 2 Seiten | höchstens 10 Seiten | [Annahme] [Paid-Annahme] |

Paid lockert nur Subrequests und CPU-Zeit je Aufruf, nicht die Firestore-Grenzen (Dokumentgröße, Schreibrate, Commit-Größe) und nicht die Storage-Regel. Alle Werte in der Spalte "Paid-Annahme" bleiben aus, bis B20 sie gemessen hat (zum Beispiel CPU-Zeit bei 5.000 Zeilen mit SHA-256 je Zeile, Subrequests je Aufruf).

---

## 12. Abweichungen und Abgleich mit Y, T, X2, Z, W-API (Frage Q1)

| Nr. | Gegenstand | Befund | Entscheidung dieses Vertrags |
|---|---|---|---|
| 1 | **Feldnamen** `korrektur_art`, `ursprung_id`, `erstattung`, `plattform_ref`, `datum` | Stimmen mit W-API 2.2 und Y überein (Y V1 und Abschnitt 2.3 führen `korrektur_art 'rueckbuchung'`, `ursprung_id`, `rueckzahlung { datum, betrag_cent, abfluss_cent }`; im Worker `W:regel/erstattung-korrektur.js:364`, `:429`). Abweichend: J3 10(d) und T 3.9 nennen `erstattung_voll`, `erstattung_teil`, `wiedergutschrift`, `gebuehr_erstattet` | Nur `'erstattung'` und `'rueckbuchung'` (Abschnitt 9.2). Z Ä14/B9 verlangt `'wiedergutschrift'`; der Worker kennt den Wert nicht (`ERSTATTUNG_ARTEN`) |
| 2 | **Z Ä14, Zeilenangaben** | Z nennt `:140-152`, `:185-242`; im Stand `a12bc18` stehen `originalFinden :141`, `korrekturBauen :244`. `korrekturBauen` hat neue Eingaben `optionen`, `fremdErst` und den Grund `kurs_offen` (Y W4) | Fundstellen in Abschnitt 9.2 neu. Z Ä14 gilt sonst unverändert (gemeinsamer Erzeuger) |
| 3 | **Wiedergutschrift** (`rueckbuchung_zurueck`) | T 3.4, T 3.9 und Z Ä11: Korrekturbeleg `wiedergutschrift`. Y (Abschnitt 3.1 Schluss: "Jun neue Einnahme +100,00 / +19,00") und W-API: eine **neue Einnahme**, kein Korrekturbeleg; der Worker hat keinen Weg dafür | Version 1: Zeile bleibt "Prüfen" (`WIEDERGUTSCHRIFT`), keine Buchung. Frage Q21 |
| 4 | **Kleinunternehmer-Erstattung** | Z Ä14: "bleiben bis 2b-II unter Prüfen" (`status_nicht_regel`). Y K10 und W4 (Stand `a12bc18`) lassen sie mit der Kern-Option `plattform_erstattung` zu (`A_KU`) | Überholt: Vertrag folgt dem Ergebnis von `korrekturBauen` (Abschnitt 9.2). Der Goldentest B3 und die KU-Sperre für § 13b-Gebühren bleiben unverändert |
| 5 | **Fremdwährung und Kursdifferenz** | T 3.10 "Nach 2b": die App bucht einen Kursdifferenz-Sammelbeleg je Tag. Y K6: der **Kern** rechnet die Kursdifferenz an der Einnahme aus `fremd.plattform` (Euro-Gutschrift, Gebühr); ein zweiter Beleg würde doppelt zählen. W-2b2 Abschnitt 7: Erstattungen ohne Abfluss-Angabe rechnen mit dem Ursprungsanteil "bis Stufe 3 sie bucht" | Version 1: Fremdwährungszeilen und Umrechnungszeilen bleiben "Prüfen" (`FREMDWAEHRUNG`, `UMRECHNUNG`); `bericht_art 'kursdifferenz'` ist reserviert und wird **nicht** geschrieben. Ob Stufe 3 später Euro-Gutschrift/Abfluss an Webhook-Belege nachträgt: Frage Q22 |
| 6 | **Wert `status` des Protokolls** | T 3.6 (a) nennt `'vorschau'`; `vorschau` schreibt nach Z nichts | `'vorschau'` entfällt (Abschnitt 10.1) |
| 7 | **Index-Größe** | T 3.6 (c): Fortsetzung ab 20.000 Zeilen; Z B1 macht die Werte größer (`{ p, s }`) | 8.000 (Abschnitt 10.3) |
| 8 | **`paket_id`** | T 3.6 (b): `pp_<plattform>_<tag>_<import_id[0:12]>_<teil>`; Aufruf-Teil und Paketnummer sind zwei Zähler | `…_<aufruf_teil>_<paket_nr>` (Abschnitt 10.2) |
| 9 | **`import_id`** | T 3.6 (a): aus uid, Datei-SHA-256 und Profil | zusätzlich `profil_version` im Hash (Abschnitt 10.1) |
| 10 | **Unterschalter PayPal "nur lesen"** | X2 Nr. 14 schlägt `bericht_import_paypal_lesen` vor; Z Ä10/Ä17 rechnen die Vorschau für alle ausschließlich im Browser | Kein Worker-Schalter für "lesen". Im Worker gelten `bericht_import` und `bericht_import_paypal` (Buchen) |
| 11 | **Fehlercode AGB** | Z: `AGB_FASSUNG`; Kassenbuch: `AGB_FEHLT` (`W:regel/kasse.js:156`) | `AGB_FASSUNG` (Abschnitt 7.1) |
| 12 | **Rohzeile und Positivliste** | T 2 Nr. 1 und T 3.5 ("Rohzeile verlässt `leseBericht` nicht") | ersetzt durch die Negativliste (Z Ä5, X2 Nr. 11) |
| 13 | **Originaldatei** | T 3.12 und E-T4: keine Archivierung als Standard | ersetzt durch die Pflichtwahl ohne Vorauswahl (Z Ä4) |
| 14 | **Belegzähler** | T 3.13: `reserviereZaehler`; Z Ä15: `zaehleBeleg` | `zaehleBeleg` mit Mengenparameter (Abschnitt 7.3 Nr. 6) |
| 15 | **Kommentarzeile in Fixtures** | T 4 Teststrategie Nr. 2 und Z B4 | nicht Gegenstand dieses Vertrags |

Übereinstimmungen mit Y: `plattform_ref` an Einnahmen (`stripe:<pi_…>`, `paypal:<capture>`) ohne Schalter (W-API 2.1); `ursprung_id` und `korrekturBauen` als gemeinsamer Erzeuger; die Restbetragsregel K9 und das Entfallen von `kern_summe` bei glatten Teilerstattungen (Y K9) gelten damit auch für Bericht-Erstattungen, sobald die Kern-Optionen des Kontos an `korrekturBauen` gehen; `kernNimmtKorrekturAn` prüft gegen den Kern. Y Abschnitt 8.2 (Notaus `erstattung_korrektur`): Bericht-Korrekturbelege folgen demselben Schalter, weil sie `kontoKern` nutzen (`{ an: false }` ergibt keinen Korrekturbeleg, sondern "Prüfen").

---

## 13. Offene Fragen (vorsichtige Variante bis zur Antwort)

| Nr. | Frage | Wer klärt | Vorsichtige Variante in Version 1 |
|---|---|---|---|
| Q1 | Stimmen Z Ä14 und B9 mit Y überein? | beantwortet in Abschnitt 12 | Abschnitt 12 gilt |
| Q2 | Akzeptiert `korrekturBauen` eine Erstattung mit `erst.quelle = plattformbericht_stripe` gegen ein Original mit Quelle `stripe_webhook`? `herkunft.weg` wird aus `erst.quelle` gebildet (`W:regel/erstattung-korrektur.js:328`); `migrationsPlan` ist mit dieser Kombination nicht getestet | B9 (Test mit Kern im Nachbau) | Erstattung bleibt "Prüfen" (`KORREKTUR_KERN_LEHNT_AB`) |
| Q3 | Ist die PayPal-Transaktions-ID im Bericht gleich der Capture-ID im Webhook? | echte Datei (B20) | Deckung nur `moeglicherweise_gedeckt` |
| Q4 | Hat der deutsche Aktivitätsbericht `Status`, heißt die Typ-Spalte `Typ` oder `Beschreibung`? | B7, endgültig echte Datei | ohne `Status` alle Zeilen "Prüfen" (`STATUS_FEHLT`) |
| Q5 | Zeitzone der Stripe-Dashboard-CSV bei `created` | echte Datei | Frage an den Nutzer ohne Vorauswahl (`zeitzone_datei`) |
| Q6 | `CompressionStream('deflate-raw')` in allen Browsern? | B8 | Methode 0 (gespeichert), sonst Wahl `selbst` mit Hinweis |
| Q7 | Prüft der Worker die archivierte ZIP selbst (Existenz, Größe über die Storage-API)? | B9 | Angabe der App plus Prüfsumme im Protokoll |
| Q8 | Zählt der Archiv-Upload in `/check-upload-limit` (`W:worker.js:550-552` laut Z)? | B15 mit B9 | Aufruf vor dem Upload; bei Grenze Wahl `selbst` |
| Q9 | Gleicher HMAC-Schlüssel (`PLATTFORM_DATEN_HMAC_KEY`) für Pakete und Belege oder eigener Schlüssel? Fehlt der Schlüssel: Buchung verweigert (anders als bei Webhooks) | B9 | gleicher Schlüssel mit eigenem Nachrichtenpräfix; fail-closed (`SCHLUESSEL_FEHLT`) |
| Q10 | Wo liegt `datev_plattformkonten` (`profil/settings`) und liest der DATEV-Export dort? | B11 | `profil/settings`, Prüfung bei jedem Export |
| Q11 | Fassungsnummer der Paid-Start-Fassung | Jona/B2, B12 | `AGB_MINDESTFASSUNG_BERICHT = null` (fail-closed) |
| Q12 | Gilt das Sperrfenster 20.12. bis 12.01. auch für Index-Deploys? | Jona beim Go für B10 | Deploy vor dem 20.12. |
| Q13 | Gleiches `z` mit abweichenden Beträgen (PayPal: gleiche Transaktions-ID in zwei Zeilen) | B5/B7 mit echter Datei | alle betroffenen Zeilen "Prüfen" (`ZEILE_MEHRDEUTIG`) |
| Q14 | Kürzung von `extra`-Werten über 200 Zeichen: für die Aufbewahrungspflicht ausreichend? | Steuerberater (Gate) | gekürzt mit `…`; bei Wahl `selbst` Hinweis |
| Q15 | Wertfilter verliert lange Ziffern-IDs in `extra` | B5 | filtert auch IDs (Datenschutz vor Vollständigkeit; Originaldatei deckt ab) |
| Q16 | Satzwahl für "Einnahme fehlt" (E-T7): Steuerfall bleibt `UNBEKANNT`; soll der Nutzer 19/7/0 wählen können? | Jona | nur `UNBEKANNT`, kein Satz geraten |
| Q17 | Monat des Belegzählers: Buchungszeitpunkt oder Tag der Belege? | B9 mit Tarifregel | Monat des Buchungszeitpunkts |
| Q18 | Rechnet der Kern § 13b-Gebühren beim Kleinunternehmer ohne Kz 67 (Goldentest B3)? | B3 | bei Befund KU-Sperre dauerhaft an |
| Q19 | Storno als Gegenbeleg oder Flag `storniert`? Wirkung auf Kern, DATEV, Festschreibung | B9 mit Kern-Nachbau | Storno-Gegenbeleg (`beleg_pbs_…`) |
| Q20 | Größe des Tagesindex pro Dokument bei 8.000 Einträgen mit `{ p, s }`; Index-Ausnahme für `zeilen` wirkt auf Unterfelder? | B10 (Messung) | Fortsetzung ab 8.000, Messung im Gate |
| Q21 | Weg für Wiedergutschriften (neue Einnahme mit Bezug, Y) | Jona/Y-Bauer | "Prüfen", keine Buchung |
| Q22 | Trägt Stufe 3 Euro-Gutschrift/Abfluss an Webhook-Belege nach (Y Risiko 4, W-2b2 Abschnitt 7)? | Jona | nein; Fremdwährung bleibt "Prüfen" |
| Q23 | `kurs_offen` fehlt in `ERSTATTUNG_GRUENDE` (`W:regel/erstattung-korrektur.js:39-40`), wird aber zurückgegeben | B9 | Grund in der Liste ergänzen (Änderung am Worker, nicht Teil von B1) |
| Q24 | "Mindert das Guthaben" für die Regel `auszahlung`: `netto_cent < 0` oder PayPal `Balance Impact` (Debit)? | B7 mit echter Datei | `netto_cent < 0` und grüne Saldoprobe |
| Q25 | Paid-Plan: tatsächliche Grenzen (CPU je Aufruf, Subrequests), Messung bei 5.000 Zeilen | B20 | Basisgrenzen aus Abschnitt 11 |
| Q26 | Prüfer-CSV: `extra` als eine Spalte `extra_json` oder je Schlüssel eine Spalte? | B15 | eine Spalte `extra_json` |

---

## 14. Gegenlesung (Abschnitt für die Notizen von B5 und B6)

Z B1 Abnahme: Die Agenten von B5 (Parser) und B6 (Plan-Modul) lesen den Vertrag gegen und tragen ihre Notiz hier ein (nur dieser Abschnitt, Summe neu berechnen).

- B5 (Parser): ausstehend
- B6 (Plan-Modul): ausstehend

---

## 15. Feldliste der Paket-CSV (Prüferexport, B15)

Zweck: maschinell auswertbarer Export der Pakete je Zeitraum (Datenzugriff nach § 147 Abs. 6 AO, J2 5(d) Aufbewahrung, J2 6(b) Nr. 5; Z Ä16). Format: CSV nach RFC 4180, Trenner `;`, Zeilenende CRLF, UTF-8 mit BOM, Beträge als ganze Cent-Zahlen (keine Formatierung), leere Zelle für fehlende Werte. [Annahme: Format, Frage Q26]

Spalten in dieser Reihenfolge (Felder der normalisierten Zeile plus `extra` plus `paket_id`, `beleg_id`, `sha256`): [Z B1 "Feldliste für die Paket-CSV"]

`paket_id`, `beleg_id`, `sha256`, `herkunft`, `plattform`, `konto_ref`, `import_id`, `profil_id`, `profil_version`, `tag`, `zeit_utc`, `z`, `ref`, `bezug_ref`, `auszahlung_ref`, `art`, `art_roh`, `klasse`, `brutto_cent`, `gebuehr_cent`, `netto_cent`, `waehrung`, `fremd_waehrung`, `fremd_betrag_cent`, `land_code`, `land_quelle`, `artikel`, `rechnung_nr`, `pruefen`, `saldo_cent`, `extra_json`

- `sha256` = Prüfsumme des Pakets (nicht der Zeile). `beleg_id` = `beleg_id` der Paketzeile, sonst das Beleg mit `bericht.z == z` (nachgetragene Korrekturbelege), sonst leer.
- `extra_json` = `extra` als JSON-Text (Schlüssel sortiert).
- Für Zeilen mit `herkunft: 'webhook'` (später, F2) gelten dieselben Spalten.
