# Worker-API Stufe 2b-I: Erstattungen als Korrekturbeleg, Sperre Fremdwährung (für den App-Bauer, 28.11.2026)

Alles hier ist im Worker fertig und hinter zwei Schaltern in `config/features` (fehlt oder nicht lesbar = aus). Es gibt **keine neue Route**; neu sind Felder an Belegen unter `users/{uid}/dokumente/{id}`, Antwort-Codes der Sammelklärung und zwei Schalter. Bericht: `docs/stufe2b1-worker-bericht.md`.

## 1. Schalter

| Name | Wirkung | AGB | Kern |
|---|---|---|---|
| `erstattung_korrektur` | Plattform-Erstattungen werden (mit sicherem Original) Korrekturbeleg v2, sonst markiert; DATEV bucht sie mit dem Satz aus dem Beleg; Sammelklärung lehnt markierte Erstattungen ab (Code `erstattung`) | ja: nur mit Zustimmung ab Fassung `2026-11-15-1` (`AGB_FASSUNG_RELEASE_B`, Nachweis `users/{uid}/agb_zustimmung`) | ja: `kern_max 'aus'` schaltet ihn aus |
| `fremdwaehrung_sperre` | Plattform-Einnahmen in Fremdwährung sind offen (`ust_unklar`), auch beim Kleinunternehmer; Sammelklärung lehnt Belege mit Fremdwährungshinweis ab (Code `fremdwaehrung`) | nein | nein |

Für die App (`regel/loader.js`):
- Beide Namen in `FEATURES` aufnehmen (`bereitschaft: true` für `erstattung_korrektur`, `false` genügt für `fremdwaehrung_sperre`) und in `STANDARD_AUS` setzen. In der App gilt ein fehlender Name sonst als an, im Worker als aus. Das Drehbuch setzt beide Namen vor dem App-Deploy ausdrücklich auf `aus`.
- `erstattung_korrektur` in die AGB-Bindung der App aufnehmen (Mindestfassung wie Release B). Der Worker führt den Namen nicht in `FEATURES_AGB_RELEASE_B` (`regel/gemeinsam.js`), damit der Paritätstest dieser Liste gegen den Lader nicht bricht. Der Worker hat dafür `FEATURES_AGB_ERSTATTUNG`. Soll die App-Liste und die Worker-Liste gleich bleiben, den Namen dort in beide Listen setzen und den Paritätstest anpassen.
- Funktionsanzahl: App-Lader 27 plus 2 = 29, Grenze im Dokument `config/features` 40.
- **Reihenfolge (Entscheidung nach der Gegenlesung, vierte Korrekturrunde):** Worker deployen (Schalter aus), App deployen (kennt die Codes), Kern-Release 2b-II (Restbetragsregel, K9), **erst dann** `erstattung_korrektur` an. Bis dahin bleibt der Schalter aus: Teilerstattungen, die zusammen die volle Summe ergeben (50 + 50 auf 100 €), bleiben sonst als `kern_summe` ohne Klärungsweg. `fremdwaehrung_sperre` hängt davon nicht ab.

## 2. Neue Felder an Belegen (oberste Ebene des Dokuments)

### 2.1 `plattform_ref` an jeder neuen Einnahme (immer, ohne Schalter)

String `<plattform>:<ID>`, höchstens 80 Zeichen nach dem Doppelpunkt: `stripe:<pi_…>`, `paypal:<capture>`, `mollie:<tr_…>`, `shopify:<order-id>`, `digistore24:<order_id>`, `copecart:<order_id>`, `ablefy:<order_id>`, `sumup:<transaction_id>`. Nicht signiert (Entscheidung E8): die App darf das Feld zur Anzeige und als Kandidatenfilter nutzen, nicht als Beweis. Nicht gesetzt an der Stripe-Gegenbuchung einer gescheiterten Erstattung und an der Ablefy-Aufhebung einer Rückbuchung. Ältere Belege haben das Feld nicht.

### 2.2 Erstattungen und Rückbuchungen (nur mit `erstattung_korrektur`)

Altfelder wie bisher (`typ 'rechnung_eingehend'`, `betrag`, `bezahlt: true`, `bezahlt_am`, `mwst_satz 'keine'`, `name`, `buchungstext`, keine Kategorie). Zusätzlich an **jeder** Plattform-Erstattung und Rückbuchung:

| Feld | Inhalt |
|---|---|
| `erstattung` | `true` (der Kern erkennt damit eine Plattform-Erstattung, `steuerkern/migration.js`) |
| `korrektur_art` | `'erstattung'` oder `'rueckbuchung'` (Chargeback) |
| `plattform_ref` | Verweis der Erstattung selbst, z. B. `stripe:re_…`, `mollie:chb_…`, `shopify:refund_<id>` (kann fehlen) |
| `datum` | Tag der Rückzahlung (`JJJJ-MM-TT`, gleich `bezahlt_am`) |
| `erstattung_status` | `'zugeordnet'` (Korrekturbeleg geschrieben) oder `'ohne_bezug'` |
| `erstattung_grund` | nur bei `ohne_bezug`: einer der Codes unten |

Nur bei `erstattung_status 'zugeordnet'` zusätzlich:

| Feld | Inhalt |
|---|---|
| `ursprung_id` | Beleg-ID des Originals (Einnahme, `rechnung_ausgehend`) |
| `schema_version` | `2` |
| `steuer` | Korrekturbeleg des Kerns: `beleg_art 'gutschrift_erteilt'`, `korrektur_grund 'rueckabwicklung'`, `bezug { korrigiert_beleg_id: <ursprung_id>, plattform_ref: <Verweis der Zahlung> }`, `rueckzahlung { datum, betrag_cent }`, `wirkdatum` (= `datum`), `steuerfall 'A_INLAND_19'` oder `'A_INLAND_7'`, `positionen` und `summe` mit negativen Cent (Kern-Konvention), `kennzeichen` (bei Rückbuchung mit `'rueckbuchung'`), `herkunft.weg` = Quelle (z. B. `stripe_webhook`), `migration.flags ['plattform_erstattung']`, `migration.hinweise ['PLATTFORM_ERSTATTUNG_ZUGEORDNET']`, `migration.legacy_hash` |

Ohne Bezug (`ohne_bezug`) fehlen `steuer`, `schema_version` und `ursprung_id`. Der Beleg bleibt für den Kern ein Altbeleg (UNBEKANNT, `erstattung_ohne_bezug`); die App führt den Nutzer zur Zuordnung (S5, App-Teil noch zu bauen; Worker-Aktion siehe Abschnitt 6).

Gründe (`erstattung_grund`), Text je Code in der App:

| Code | Bedeutung |
|---|---|
| `daten_unvollstaendig` | Betrag oder Zahlungstag der Erstattung unlesbar |
| `fremdwaehrung` | Erstattung in Fremdwährung (kommt mit 2b-II) |
| `kein_bezug` | Die Plattform nennt keine Ursprungszahlung (SumUp immer, Stripe nur mit Charge) |
| `profil_fehlt` | Steuerprofil nicht bestätigt |
| `status_nicht_regel` | Kleinunternehmer am Tag der Erstattung oder des Originals (kommt mit 2b-II) |
| `nicht_gefunden` | Zur Zahlung gibt es keinen Beleg (nicht gebucht, gelöscht, älter als Stufe 2b-I ohne Verweis) |
| `mehrdeutig` | Mehrere Belege passen (Ablefy-Raten, Abos) |
| `original_nicht_bezahlt` | Das Original ist nicht als bezahlt gebucht |
| `original_nach_erstattung` | Das Original ist später bezahlt als die Erstattung |
| `original_satz_unklar` | Das Original hat nicht Satz 19 oder 7 (offen, Fremdwährung, steuerfrei) |
| `ueber_ursprungsentgelt` | Die Summe der Erstattungen würde das Ursprungsentgelt übersteigen |
| `kern_lehnt_ab` | Der Kern konnte keinen Korrekturbeleg bilden |
| `kern_summe` | Der Kern würde diesen Teil (oder einen früheren) ausschließen, weil Netto und USt der Teilerstattungen zusammen das Original übersteigen (Rundung bei Teilerstattungen bis zur vollen Summe). Wird nicht als Korrekturbeleg geschrieben; Klärung mit dem Nutzer, saubere Regel im Kern folgt mit 2b-II |
| `zeitraum_festgeschrieben` | Der Zeitraum der Rückzahlung ist festgeschrieben; nichts wird geändert. Nach Entsperren über `erstattung_zuordnen` |
| `drift` | Das gespeicherte `steuer` passte nicht zu den Altfeldern (Sicherheitsprobe) |
| `lesefehler` | Fehler beim Lesen (Firestore); die Erstattung ist wie bisher gebucht |

Kandidaten für den Zuordnungsdialog (App): Einnahmen derselben Quelle, `bezahlt`, nicht gelöscht, Betrag mindestens Erstattung abzüglich bereits zugeordneter (`ursprung_id`), Zahlungstag nicht nach `datum`, bevorzugt gleicher Verweis oder `plattform_daten.bezug`. Der Kern bietet `Steuerkern.kontextKandidatPasst` (gleiche Quelle, gleicher Betrag, nur als Vorschlag, eine Teilerstattung ist nie betragsgleich).

### 2.3 Einnahmen in Fremdwährung (nur mit `fremdwaehrung_sperre`)

Zusätzlich zu den Feldern von Stufe 1 (Hinweis "Fremdwährung: 50,00 USD, nicht in Euro umgerechnet, bitte prüfen." im `buchungstext`, `(USD)` im Namen):
- `ust_unklar: true` (Boolean), `mwst_satz 'keine'`, **keine** `kategorie`, kein `sachkonto`, auch beim Kleinunternehmer.
- Der Kern macht daraus UNBEKANNT mit Grund `steuerfall_nicht_gewaehlt`, Detail `ust_unklar_datev` (der Name nennt DATEV, ist aber hier nur ein Kennzeichen; in der App nicht anzeigen). Erkennen in der App am Buchungstext (`Fremdwährung:` und `nicht in Euro umgerechnet`), wie der DATEV-Export es tut.
- Bereits geschriebene Belege (vor dem Einschalten) ändert der Worker nicht.

## 3. Antworten der Sammelklärung (`POST /migration`, Aktionen `klaerung_beleg` und `klaerung`)

Neue Codes je Beleg in `ergebnis` und `je_beleg[].code` (HTTP 200, nichts geschrieben), nur wenn der jeweilige Schalter an ist:

| Code | Wann | Was die App zeigt |
|---|---|---|
| `fremdwaehrung` | Plattformbeleg mit Fremdwährungshinweis (Einnahme oder Erstattung), `fremdwaehrung_sperre` an | Einzelfall "Fremdwährung: wird umgerechnet, sobald der amtliche Monatskurs vorliegt", nie in einer Gruppe mit "19 %" anbieten (Fund F3) |
| `erstattung` | Beleg mit `erstattung: true` und ohne `steuer`, `erstattung_korrektur` an | Einzelfall "Erstattung zuordnen", nie in der Gruppe "Plattformgebühren" (Fund F2) |

Alle anderen Codes und das Verhalten bei beiden Schaltern aus sind unverändert.

## 4. DATEV-Export (`POST /datev-export`)

Nur mit `erstattung_korrektur` (und AGB, Kern an), sonst wie bisher:
- Zugeordnete Erstattungen laufen über den Korrekturweg B-1: Gegenbuchung zum Original (Konto, Kunde, Text vom Original) mit Datum und Betrag der Rückzahlung, Satz aus dem Beleg, Textmarke `[Storno]`, Richtung umgekehrt.
- Erstattungen ohne Steuerteil oder ohne buchbares Original: Ausgabe ohne Steuerschlüssel, Marke `[Erstattung ohne Bezug]`, **kein geratener Satz** mehr.
- Kleinunternehmer unverändert.
- `X-Datev-Warning` neu: "N Erstattung(en) ohne Bezug zu einem Verkauf stehen ohne Steuerschlüssel im Stapel (Buchungstext mit [Erstattung ohne Bezug], Satz nicht geraten): <Belegnummern>. …" und "Kontolux weist Erstattungen in der EÜR als Betriebsausgabe (Kz 183) aus, im Stapel als Erlösschmälerung. Der Gewinn ist gleich."

## 5. Was die App tun muss (S5, nicht im Worker)

1. Lader und Drehbuch wie in Abschnitt 1.
2. Sammelklärung: Belege mit `erstattung === true` (Einzelfall) und mit Fremdwährungshinweis (Einzelfall) nicht gruppieren; Codes aus Abschnitt 3 anzeigen.
3. Dialog "Erstattung zuordnen" für `erstattung_status 'ohne_bezug'` (Kandidaten wie in 2.2, Vorschau der Zahlenänderung, Bestätigung (j/n), Hinweis "Die Erstattung mindert deine Umsatzsteuer im Monat der Rückzahlung, nicht im Monat des Verkaufs."). Die Worker-Aktion dazu (`erstattung_zuordnen`) ist fertig (Abschnitt 6); sie baut `steuer` mit `Steuerkern.migrationsPlan` und schreibt nur `steuer`, `schema_version`, `ursprung_id` (Muster `klaerung_beleg`).
4. Belegarchiv: Änderungen der Steuerfelder (Betrag, Satz, Kategorie, Datum) an Belegen mit `steuer.migration.flags` ∋ `plattform_erstattung` sperren oder über den Beleg-Dialog führen. Ändert der Altpfad ein Altfeld, passt `legacy_hash` nicht mehr und der Kern bildet den Beleg neu (wieder UNBEKANNT).
5. Anzeige: `erstattung_status`, `erstattung_grund`, am Korrekturbeleg "Rückzahlung vom [Datum], mindert die Umsatzsteuer im Zeitraum der Rückzahlung" und Verweis auf das Original (`ursprung_id`).
6. Alte USt-Schätzung (`berechneUstSchaetzwert`) zieht Erstattungen schon ab: sie darf nicht mit der Kern-Minderung addiert werden.

## 6. Worker-Aktion `erstattung_zuordnen` (Zuordnungsdialog der App)

`POST /migration` (Firebase-ID-Token im Header, E-Mail bestätigt, Ratenlimit der Route: 120 je 10 Minuten). Nur mit Schalter `erstattung_korrektur` (AGB und Kern an), sonst 503 `VORUEBERGEHEND_ABGESCHALTET` / `FEATURE_AUS`.

Body: `{ "aktion": "erstattung_zuordnen", "anfrage_id": "<8 bis 64 Zeichen [A-Za-z0-9_-]>", "erstattung_id": "<Beleg-ID der Erstattung ohne Bezug>", "ursprung_id": "<Beleg-ID der gewählten Einnahme>", "altfall_bestaetigt": true (optional, nur für Altfälle, siehe unten) }`. Die Nutzer-ID kommt aus dem Token. Beide Belege müssen im eigenen Konto liegen (ein fremder oder nicht vorhandener Beleg ergibt 404).

Wirkung: baut den Korrekturbeleg wie bei einer Webhook-Erstattung (Abschnitt 2.2) und schreibt nur `steuer`, `schema_version 2`, `ursprung_id`, `erstattung_status 'zugeordnet'` (und die Markierungsfelder `erstattung`, `korrektur_art`, `plattform_ref`, `datum`); `erstattung_grund` wird gelöscht. Die Altfelder bleiben. Im selben commit ein Audit-Eintrag (Aktion `erstattung_zuordnen`, nur IDs). Voraussetzungen, die der Worker selbst prüft: Erstattung vom Plattform-Weg mit `erstattung: true`, gleiche Quelle (Plattform) wie das Original, keine Fremdwährung an Erstattung oder Original, Original bezahlt, nicht gelöscht, Satz 19 oder 7, Status Regelbesteuerung, Summe der Erstattungen höchstens Ursprungsentgelt (brutto und über den Kern), Zeitraum der Rückzahlung nicht festgeschrieben.

| Status | Body | Bedeutung |
|---|---|---|
| 200 | `{ "ok": true, "code": "zugeordnet", "erstattung_id", "ursprung_id" }` | Korrekturbeleg geschrieben |
| 200 | `{ "ok": true, "code": "bereits_zugeordnet", … }` | Wiederholung derselben Zuordnung, nichts geschrieben |
| 400 | `{ "ok": false, "fehler": [{ "code": "AKTION_UNBEKANNT" \| "SCHLUESSEL_UNBEKANNT" \| "ANFRAGE_ID_UNGUELTIG" \| "BELEG_ID_UNGUELTIG" \| "BELEG_IDS_GLEICH" \| "BODY_UNGUELTIG" }] }` | Eingabe |
| 401 | `NICHT_ANGEMELDET` | kein Token |
| 404 | `ERSTATTUNG_FEHLT` oder `URSPRUNG_FEHLT` | Beleg nicht im eigenen Konto |
| 409 | `KEINE_ERSTATTUNG` | Beleg ist keine markierte Plattform-Erstattung |
| 409 | `BEREITS_ZUGEORDNET` | die Erstattung gehört schon zu einem anderen Original |
| 409 | `DUPLIKAT_ERSTATTUNG`, Feld `grund: 'duplikat_erstattung'` | (Korrektur AV) dieselbe Erstattung (gleiche `plattform_ref`, gleiche Art) ist schon einem Verkauf zugeordnet, auch einem anderen; sonst würde die Umsatzsteuer doppelt gemindert. Bei Stripe und Mollie genügt die Referenz (`re_...` ist die einzelne Erstattung), bei den anderen Plattformen zusätzlich gleicher Betrag und gleicher Zahltag (die Referenz kann dort die Zahlung bezeichnen). Der Beleg bleibt unberührt; die App zeigt "mögliches Duplikat, nicht noch einmal zuordnen". Beim Webhook wird ein solcher Beleg als `ohne_bezug` mit `erstattung_grund 'duplikat_erstattung'` markiert. |
| 409 | `PROFIL_NICHT_BESTAETIGT` | Steuerprofil nicht bestätigt |
| 409 | `ZUORDNUNG_ABGELEHNT`, Feld `grund` auf oberster Ebene | `original_ungueltig` (andere Plattform, gelöscht, keine Einnahme), `fremdwaehrung`, `daten_unvollstaendig`, `status_nicht_regel`, `original_nicht_bezahlt`, `original_nach_erstattung`, `original_satz_unklar`, `ueber_ursprungsentgelt`, `kern_summe`, `kern_lehnt_ab`, `drift` |
| 409 | `GESPERRT`, `grund 'zeitraum_festgeschrieben'`, `periode_id` (z. B. `ust-2026-Q2`, `euer-2026-05`; ust vor euer) | Zeitraum der Rückzahlung (oder, bei Neuzuordnung, der bisherigen Wirkung) festgeschrieben, nichts geschrieben (erst entsperren) |
| 409 | `PARALLELER_AUFRUF` / `KONFLIKT` | gleichzeitige Änderung, erneut lesen und wiederholen |
| 503 | `VORUEBERGEHEND_ABGESCHALTET` (`FEATURE_AUS`), `BUDGET_ERSCHOEPFT`, `LESEFEHLER` | Schalter aus oder Lesefehler |

**Neuzuordnung bei Drift (Korrektur AT, App-Auftrag 1):** Ein Beleg mit `erstattung_status 'zugeordnet'` (oder echtem Korrekturbeleg), bei dem der Drift-Wächter `driftStatus 'veraltet'` meldet (ein Altfeld wurde nach der Zuordnung geändert, `legacy_hash` passt nicht mehr), gilt nicht mehr als zugeordnet: die neue Zuordnung wird angenommen (auch zum selben Verkauf, `steuer` wird neu gebaut), unter der `updateTime`-Vorbedingung und mit Audit (`details.drift: true`, die alte Einstufung steht im `vorher_hash`). Ohne Drift bleibt es bei `BEREITS_ZUGEORDNET`. Festgeschriebene Zeiträume der bisherigen und der neuen Wirkung sperren wie sonst (`GESPERRT`).

**Altfälle ohne Kennzeichen (Korrektur AT, App-Auftrag 3, S6):** Ein Beleg, der wie eine Plattform-Erstattung aussieht, aber `erstattung: true` nicht trägt, ist nur mit `altfall_bestaetigt: true` im Body zuordenbar (die App sendet es erst nach ausdrücklicher Bestätigung des Nutzers je Beleg, nie automatisch). Erkennung über die Textregel des Kerns (Plattform-Quelle, Eingang, Satz `keine`, Text mit Erstattung/Refund/Rückzahlung); Belege mit Rückbuchungs-Text (Chargeback, Dispute), mit bereits vorhandener Markierung (`erstattung_status`, `korrektur_art`), gelöscht oder storniert sind keine Altfälle in diesem Sinn (`KEINE_ERSTATTUNG`, bei Rückbuchung `ZUORDNUNG_ABGELEHNT` mit `grund 'altfall_rueckbuchung'`). Zusätzlich zu den Feldern oben schreibt der Worker `erstattung: true`, `korrektur_art 'erstattung'` und `datum`; das Audit trägt `details.altfall: true`. Ungültiger Wert (kein Boolean): 400 `ALTFALL_BESTAETIGUNG_UNGUELTIG`.

App-Hinweise: Kandidatenliste wie in 2.2. Nach 200 den Beleg neu lesen. Bei `ZUORDNUNG_ABGELEHNT` den Grund als Text zeigen (Liste in 2.2 und hier). Beim Grund `kern_summe` sagen: "Mit den schon zugeordneten Teilen übersteigt diese Erstattung rechnerisch das ursprüngliche Entgelt (Rundung). Bitte beim Steuerberater klären."

## 7. Nachträge nach der Gegenlesung

- **Fremdwährung (Sperre) bei Erstattungen:** Mit `fremdwaehrung_sperre` tragen auch Plattform-Erstattungen mit Fremdwährungshinweis `ust_unklar: true` (der Kern rechnet sie nicht als Euro-Abfluss).
- **Hinweistext am Beleg (M3):** Der Worker hängt an den Buchungstext "Einnahme in <Währung>: nicht in Euro umgerechnet. Der Beleg zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist." bzw. "Erstattung in <Währung>: nicht in Euro umgerechnet. Sie zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist." Das ist die ehrliche Erklärung zu "Steuerfall nicht gewählt". Gewünschter App-Text im Belegarchiv und in der Sammelklärung (statt "Steuerfall nicht gewählt", erkannt am Buchungstext, ohne DATEV zu nennen): "Dieser Beleg ist in <Währung>. Kontolux rechnet ihn in Euro um, sobald der amtliche Monatskurs vorliegt. Bis dahin zählt er nicht in Gewinn, Umsatz und Umsatzsteuer; deine Auswertung ist deshalb ein Zwischenwert." Bei Kleinunternehmern zusätzlich: "Die Grenzbeobachtung ist bis dahin unvollständig."
- **Rückbuchungen:** Der Buchungstext trägt zusätzlich "Streit offen: bitte nach Abschluss prüfen." (nur mit Schalter). Die App kann `korrektur_art 'rueckbuchung'` für einen eigenen Hinweis nutzen.
- **Festgeschriebener Zeitraum:** Markierung `ohne_bezug` mit Grund `zeitraum_festgeschrieben` statt Buchung (kein Feld `nach_festschreibung` mehr).
- **DATEV (Notaus):** Vom Webhook-Weg geschriebene Korrekturbelege werden auch bei ausgeschaltetem Schalter über B-1 gebucht (kein geratener Satz). Alle anderen Belege verhalten sich bei Schalter aus wie bisher.

## 8. App-Textvorschlag für `erstattung_grund 'kern_summe'` (nur Text, für spätere Nutzung)

> **Erstattung noch nicht zugeordnet.** Mit den schon verbuchten Teil-Erstattungen erreicht diese Erstattung rechnerisch genau oder knapp das ursprüngliche Entgelt. Wegen der Rundung auf Cent kann Kontolux sie derzeit nicht automatisch als Korrektur der Umsatzsteuer verbuchen. Sie bleibt als Betrag erfasst, zählt aber noch nicht in Voranmeldung und Gewinnermittlung. Das ist ein Zwischenstand: Mit einer späteren Version wird sie automatisch zugeordnet. Bis dahin kannst du die Umsatzsteuer-Minderung bei Bedarf mit deinem Steuerberater klären.

## 9. Nachträge vierte Korrekturrunde

- `erstattung_zuordnen` nimmt das vom Router gesetzte Feld `token` an (wie `klaerung_beleg`); ein Steuerteil an der Erstattung, der kein Korrekturbeleg ist, zählt nicht als Zuordnung und wird ersetzt: meist UNBEKANNT (Umstellung, Kern-Modus an), aber auch eine vom Nutzer gewählte Einstufung (fünfte Korrekturrunde N-A: bewusst, die Zuordnung zum Verkauf ist die richtigere Behandlung; die alte Einstufung steht im Audit unter `vorher_hash` und `details.vorher_steuerfall`/`vorher_beleg_art`). `BEREITS_ZUGEORDNET` gilt nur bei `erstattung_status 'zugeordnet'` oder einem echten Korrekturbeleg. Erstattungen, die nur über den Text als Erstattung erkannt sind (Altfälle ohne Feld `erstattung: true`), nimmt die Aktion nicht an (`KEINE_ERSTATTUNG`): das ist S6.
- Ablefy: Bei gleichzeitigen Ereignissen derselben Bestellung kann der Webhook 503 antworten; Ablefy wiederholt dann die Zustellung.

## 10. Nachträge fünfte Korrekturrunde

- **Wiederholung bei Fehlern ist Voraussetzung (N-D).** Der Ablefy-Webhook antwortet bei gleichzeitigen Ereignissen derselben Bestellung (Abschnitt 9), bei Firestore-Fehlern und bei einer noch nicht bestätigten Reservierung eines anderen Ereignisses mit 503. Das setzt voraus, dass der Kunde bei Ablefy die **Wiederholung bei Fehlern (erneut auslösen)** eingeschaltet hat. Ohne sie geht die zurückgestellte Zustellung verloren: bei einer Teilerstattung fehlt der Betrag, bei einem Sammelereignis (Gesamtsumme) fehlt der Rest, bis weitere Ereignisse folgen. Das gilt auch für die älteren 503-Wege (Zahlungsmarker). Die Anleitung `KontoluxLanding/integrationen/ablefy.html` und die Ablefy-Karte der App (`index.html`) müssen das nennen (Gate-Punkt, beide Dateien liegen außerhalb des Worker-Worktrees).
  - **App-Textvorschlag für die Ablefy-Karte (Klartext, unter den Webhook-Einstellungen):** "Wichtig: Schalte in Ablefy bei diesem Webhook die Wiederholung bei Fehlern ein. Antwortet Kontolux kurz mit einem Fehler (zum Beispiel, wenn zwei Meldungen zur selben Bestellung gleichzeitig ankommen), schickt Ablefy die Meldung dann noch einmal, und nichts geht verloren. Ohne diese Einstellung können einzelne Rückerstattungen in deinen Belegen fehlen."
  - Kurzfassung für die Anleitung: "Webhook: Bei Fehlern erneut zustellen = an."
- **Reservierung je Ereignis (M-A).** Im Summendokument `ablefy_summe_<hash>` steht je Ereignis das Feld `e_<hash(eventKey)>` = reservierte Cent (im selben Commit wie die Summe) und bis zum Schreiben des Belegs das Feld `o_<hash>` = Zeitpunkt (offen, gilt 2 Minuten). Nach einem Abbruch reserviert die Wiederholung desselben Ereignisses nicht noch einmal, sondern bucht mit dem reservierten Betrag. Die Reservierung liegt unmittelbar vor dem Schreiben des Belegs (nach PDF-Download und Steuerfall). Es gibt keine Rücknahme der Reservierung (sechste Korrekturrunde, AF M-B): Ob der Beleg nach einem Fehler existiert, ist nicht sicher zu wissen. Bei einem Fehler bleibt die Reservierung stehen, die Wiederholung nutzt sie über `e_`; bei `duplicate` wird nur bestätigt.
- **Verwerfen ist vorläufig, solange ein anderes Ereignis offen ist (N-E).** Hat ein anderes Ereignis seine Reservierung noch nicht bestätigt, antwortet der Handler statt 200 "ignoriert" mit 503. Auch das setzt die Wiederholung bei Ablefy voraus.
- **Grenzen (korrigiert in der siebten Korrekturrunde, AG M-C):** Wird ein Ereignis nach einem Fehler beim Schreiben des Belegs nie wiederholt (Wiederholung bei Ablefy aus oder alle Versuche verbraucht), bleibt dessen Reservierung ohne Beleg stehen (sie läuft nicht von selbst ab, weil ohne Belegprüfung nicht sicher ist, dass kein Beleg existiert). Folgen:
  - **Erstattungen:** Ein späteres Sammelereignis bucht entsprechend weniger, und ein späteres Einzelereignis kann verworfen werden (Unterbuchung, kein Doppelbuchen der Erstattungssumme).
  - **Rückbuchungen:** Die Aufhebung (`chargeback.canceled`) bucht die Gegenbuchung nur in Höhe der Rückbuchungen, zu denen ein Beleg existiert. Dafür steht je Reservierung das Feld `b_<hash>` (Beleg-ID) im Summendokument; die Aufhebung liest für jede noch nicht bestätigte Reservierung diesen Beleg (ein Lesezugriff, im Regelfall keiner). Fehlt der Beleg, wird die Rückbuchung nicht angerechnet (Protokoll: "Rückbuchung ohne Beleg nicht angerechnet, bitte prüfen"); ist die Reservierung noch keine 2 Minuten alt, antwortet der Handler 503 (der Beleg kann gerade geschrieben werden). Ohne diese Prüfung hätte die Gegenbuchung die Einnahme doppelt gebucht (Probe R9). Bleibt die Rückbuchung unbelegt, ist sie unterbucht (Einnahme zu hoch um deren Betrag), nie doppelt.
  - **Restfall:** Wird eine nicht belegte Rückbuchung nach der Aufhebung (nach 2 Minuten, Aufhebung 200 verworfen) doch noch wiederholt, bucht sie ohne die Gegenbuchung; Ablefy stellt die Aufhebung nach einer 200-Antwort nicht erneut zu. Sehr selten (Wiederholung nach mehr als 2 Minuten, nachdem die Aufhebung schon kam) und im Protokoll als "bitte prüfen" sichtbar.
  - Im Protokoll steht bei jedem Belegfehler mit stehender Reservierung "Ablefy-Reservierung ohne bestätigten Beleg" (ohne Personenbezug); damit ist die Grenze auszählbar.

---

# Nachtrag Stufe 2b-II (Worker, 28.11.2026): Fremdwährung, Kurstabelle, Erstattungen in Fremdwährung, Kleinunternehmer, Restbetragsregel

Alles hinter Schaltern in `config/features` (fehlt oder nicht lesbar = aus). Bericht: `docs/stufe2b2-worker-bericht.md`. Kern der Kopie: `2026.11.28-28`. **Mit beiden neuen Schaltern aus ist jede Ausgabe des Workers byte-gleich zum Stand `bee6c57`** (Rückfalltest `test/integr-2b2-rueckfall.test.mjs`). Einschränkung: `erstattung_korrektur` schaltet jetzt auch die Kern-Option `plattform_erstattung` ein (Restbetragsregel K9, Kleinunternehmer K10, Rückbuchungs-Hinweis K11): dort ändern sich die Fälle 50 + 50 auf 100, Kleinunternehmer-Erstattungen und Rückbuchungen (siehe 12.3).

## 11. Schalter

| Name | Wirkung | AGB | Kern |
|---|---|---|---|
| `fremdwaehrung` | schreibt das Feld `fremd` an Einnahmen in Fremdwährung, trägt den BMF-Kurs nach (sofort und im Tageslauf), Erstattungen in Fremdwährung als Korrekturbeleg, DATEV mit Kursdifferenz. Kern-Option `fremdwaehrung` | ja (wie `erstattung_korrektur`: Zustimmung ab Fassung `2026-11-15-1`, `FEATURES_AGB_2B2`, vorläufig bis zur AGB-Prüfung O8/J1) | ja (`kern_max 'aus'` schaltet ihn aus) |
| `ust_kurse` | Kurstabelle `config/ust_kurse_<JJJJ>` füllen (Cron), Endpunkt `POST /ust-kurs` | nein | nein |

Für die App (`regel/loader.js`, A1): beide Namen in `FEATURES` und `STANDARD_AUS`; `fremdwaehrung` und `erstattung_korrektur` in die AGB-Liste (Release B). Der Worker bindet beide Kern-Optionen an die Zustimmung zur Fassung B (`FEATURES_AGB_2B2`, `kernOptionenFuerKonto`), genau wie die Kern-Liste `KERN_FEATURES_AGB.B`. Sonst weicht die Festschreibung mit `KERN_OPTIONEN_ABWEICHUNG` ab. Funktionsanzahl im Lader: 27 plus `erstattung_korrektur`, `fremdwaehrung_sperre`, `fremdwaehrung`, `ust_kurse` = 31, Grenze im Dokument 40.

**Einschalt-Reihenfolge (Bauplan 8.1):** Worker deployen (alle neuen Schalter aus), App deployen, `ust_kurse` an (Tabelle füllt sich ohne Wirkung), `erstattung_korrektur` für ein Testkonto, Gate, alle; dann `fremdwaehrung` für ein Testkonto, Gate, alle. `fremdwaehrung_sperre` kann an bleiben (vorläufige Belege tragen sie ohnehin).

## 12. Neue Felder und Antworten

### 12.1 Feld `fremd` an Einnahmen in Fremdwährung (nur mit `fremdwaehrung`)

Oberste Ebene des Dokuments, nicht in `steuer`. Datenvertrag Bauplan Y 2.1:

| Feld | Inhalt |
|---|---|
| `version` | `1` |
| `waehrung` | `USD`, `GBP`, `JPY` … (nie `EUR`) |
| `betrag_cent` | Kundenbetrag in 1/100 der Währungseinheit (JPY 10.000 = 1.000.000). `null` bei Währungen mit drei Nachkommastellen (`status 'nicht_unterstuetzt'`) |
| `art` | `'brutto'` (immer; bei Digistore24/CopeCart: Verkäuferanteil mit USt in der Währung, wie die Handler ihn schon bilden) |
| `satz_bp` | `1900`, `700` oder `0` (Kleinunternehmer) aus der Integrationseinstellung. Ohne gewählten Satz: **kein** Feld `fremd`, der Beleg bleibt offen wie heute |
| `kurs` | **immer Text** (`'1.1202'`) oder `null`. Eine Zahl würde der Kern still verwerfen |
| `kurs_quelle` | `'bmf_monat'`. (`'ezb_periodenende_oss'` und `status 'oss_ezb'` sind im Datenvertrag vorgesehen, aber **nicht gebaut**: kein Aufrufer setzt sie; Kunden im Ausland bekommen nie ein `fremd`, siehe Bericht AR M1) |
| `kurs_monat`, `kurs_bezug`, `kurs_beleg { gz, datum_schreiben, url, version_param, abruf, sha256 }`, `euro_cent` | vom Nachtrag; `euro_cent` nur Anzeige, der Kern rechnet nach |
| `status` | `vorlaeufig_kurs_fehlt` · `endgueltig` · `nicht_unterstuetzt` · `mischsatz` · `klaerung_managed_markets` · `oss_ezb` |
| `plattform` | `{ euro_brutto_cent, euro_netto_cent, gebuehr_euro_cent, kurs_text, quelle_feld }`, alles optional. `euro_brutto_cent` = Gutschrift vor gesondert ausgewiesener Gebühr |

Nach dem Nachtrag (`status 'endgueltig'`) tragen die **Altfelder** den Euro-Betrag (Träger der Zahl für alle Aufrufer von `belegFuerKern`): `betrag` = BMF-Euro, `betrag_netto`, `mwst_satz`, `kategorie`, `sachkonto`; `ust_unklar` ist gelöscht; der Buchungstext ohne die Fremdwährungs-Hinweise, mit "Umgerechnet aus 59,50 USD zum Monatskurs des Bundesfinanzministeriums für Oktober 2026 (1 EUR = 1,1202 USD)". Vorher (`vorlaeufig_kurs_fehlt` und die anderen Status außer `endgueltig`): Sofortsperre wie in 2b-I (`ust_unklar`, Hinweistext, Altfeld `betrag` = Fremdbetrag als Zahl, **nicht** als Euro lesen). Erkennung in der App: `fremd.status`, nicht der Text.

Die App darf Altfelder eines Belegs mit `fremd.status 'endgueltig'` nicht ändern (Betrag, Satz, Kategorie): der Kern schließt den Beleg sonst mit `W_FREMD_BETRAG_ABWEICHEND` aus.

**Shopify (Korrektur AR M1/M2, AT M3/N5):** Der rechnende Shopify-Zweig läuft nur mit der Worker-Variable `SHOPIFY_FREMD_FREIGABE = 'an'` (Standard aus, nicht in `wrangler.toml`, nicht in `config/features`) und nur mit Option `fremdwaehrung` des Kontos. Kein `fremd` und kein neuer Fremdwährungstext entstehen bei `channel_liable` (an `tax_lines[]` von Bestellung, Positionen oder Versand) und bei einem Gateway, das nicht in der Positivliste (`shopify_payments`, `paypal`, `manual`) steht und nicht als Managed Markets erkannt ist (z. B. Klarna, Geschenkkarte, fehlend): dort gilt das heutige Verhalten (Shop in EUR: Euro-Betrag des Shops; Shop in Fremdwährung: Stufe-1-Sperre ohne `fremd`). `klaerung_managed_markets` entsteht nur bei erkanntem Global-e/Managed Markets. Der V5-Zweig (Shop in EUR, Kunde zahlt in Fremdwährung) gilt nur mit Feature `plattform` (Feld `plattform_daten`) und `plattform_daten.fall 'inland'`; Kunden im Ausland, ohne Land, Wiederverkäufer und Konten ohne `plattform` behalten den heutigen Weg.

### 12.2 Erstattung in Fremdwährung (nur mit `fremdwaehrung` und `erstattung_korrektur`)

- Original mit `fremd.status 'endgueltig'` und derselben Währung: Korrekturbeleg wie in 2.2, zusätzlich `steuer.rueckzahlung = { datum, betrag_cent, abfluss_cent }`. `betrag_cent` = Ursprungsanteil (Ursprungskurs, `fremdAnteilEuroCent`, der Teil, der den Fremdbetrag aufbraucht, nimmt den Rest). `abfluss_cent` = tatsächlicher Abfluss laut Plattform (Stripe: `balance_transaction` der Erstattung, nur mit API-Schlüssel; PayPal: `seller_payable_breakdown`; Mollie: `settlementAmount` der Erstattung); fehlt er: gleich `betrag_cent`, im Buchungstext "Abfluss in Euro nicht gemeldet".
- Altfelder der Erstattung: `betrag` = **Abfluss** (nicht der Ursprungsanteil), `betrag_netto` gleich, `ust_unklar` gelöscht, Hinweise aus dem Buchungstext, dafür "Erstattung 29,75 USD zum Kurs des Verkaufs (2026-10): Minderung 26,56 EUR, abgeflossen 26,00 EUR". `legacy_hash` über diese Altfelder.
- Feld `fremd` an der Erstattung: `{ version 1, waehrung, betrag_cent (Währung), art 'brutto', kurs, kurs_regel 'ursprungskurs', kurs_monat, euro_cent, plattform { euro_brutto_cent: Abfluss } }`.
- Neuer Grund `erstattung_grund 'kurs_offen'`: Das Original hat noch keinen Kurs. Der Beleg trägt dann `fremd` (Betrag in der Währung) und `erstattung_bezug { ref, beleg_ids }`; der Kursnachtrag im Tageslauf baut den Korrekturbeleg, sobald das Original endgültig ist (der Grund wird dabei gelöscht). Ist er dann nicht baubar, wechselt der Grund (`ueber_ursprungsentgelt` usw.).
- Erstattung in Euro zu einem Verkauf in Fremdwährung und umgekehrt: `erstattung_grund 'fremdwaehrung'`. Original ohne `fremd`: wie in 2b-I.
- `erstattung_zuordnen` (Abschnitt 6) gilt mit denselben Regeln (Fremdwährung aus dem Feld `fremd` der Erstattung, Kleinunternehmer, Restbetrag); neuer Ablehnungsgrund `kurs_offen` (409 `ZUORDNUNG_ABGELEHNT`).

### 12.3 Kern-Optionen des Kontos in der Erstattung (AL M1)

Der Worker übergibt dem Kern jetzt die Kern-Optionen des Kontos (`kernOptionenFuerKontoLaden`) statt `{}`:
- **Restbetragsregel (K9):** 50 + 50 auf 100,00 und 33,33 + 33,33 + 33,34 sind Korrekturbelege; der letzte Teil nimmt Netto und USt als Rest, die Summe der Minderungen ist das Original auf den Cent. Der Grund `kern_summe` bleibt als Sicherung, tritt aber bei glatten Teilerstattungen nicht mehr auf. Bei mehr als dem Original: `ueber_ursprungsentgelt`. Das gespeicherte `steuer` jedes Teils bleibt die Einzelrechnung; der Rest entsteht in der Kern-Wirkung.
- **Kleinunternehmer (K10):** Original und Rückzahlung im Status `ku`: Korrekturbeleg mit `steuerfall 'A_KU'` (kein USt-Teil, EÜR Kz 183, Vermerke `ku_umsatz_minderung` bzw. `ku_umsatz_ueberhang`). Der Grund `status_nicht_regel` bleibt bei einem Statuswechsel zwischen Verkauf und Rückzahlung.
- **Rückbuchung (K11):** Kennzeichen `rueckbuchung` am Korrekturbeleg, der Kern hängt `W_RUECKBUCHUNG` an; keine Zeile 51.

### 12.4 Klärliste und Festschreibung

- `users/{uid}/klaerliste_kurs/{belegId}` `{ beleg_id, grund 'zeitraum_festgeschrieben', perioden, waehrung, kurs_monat, euro_cent, erkannt_am }`: Der Kursnachtrag hat einen Beleg **nicht** geändert, weil ein UStVA- oder EÜR-Zeitraum festgeschrieben ist (V7). Die App zeigt die Liste (A5, Regel und Leseweg: Bericht AR M5). Der Eintrag entsteht einmal (`erkannt_am` bleibt); solange die Zeiträume festgeschrieben sind, gilt der Beleg als zurückgestellt und hält die Arbeitsliste nicht auf. Nach dem Entsperren trägt der Lauf den Beleg nach und löscht den Eintrag im selben commit. Die Sammlung steht in Archiv, Kontolöschung, Export und Aufbewahrung.
- `POST /festschreibung` `festschreiben`: Antwort `UNVOLLSTAENDIG_NICHT_BESTAETIGT` und Protokolleintrag `festschreibung_start` tragen `vorlaeufige_kurs_belege` (Zahl, nur wenn > 0): Belege in Fremdwährung ohne Kurs im Zeitraum. Sie sind Zwischenstand (zählen nirgends), die Festschreibung sperren sie nicht.
- Sammelklärung: Belege mit `fremd.status` ungleich `endgueltig` klärt sie **immer** nicht (Code `fremdwaehrung`), unabhängig von allen Schaltern (auch nach Notaus; Korrektur AR N4, AT N6). Belege nur mit Fremdwährungs-**Hinweistext** (ohne Feld `fremd`) klärt sie nicht, solange `fremdwaehrung` an ist; mit ausgeschaltetem Schalter ändert sich für sie nichts (ohne `fremd` ist kein Beleg betroffen).
- Protokoll `audit_v2`: Aktion `kurs_nachtrag` (details nur Zähler, Monate und bis zu fünf IDs, keine Beträge).

## 13. Neue Route `POST /ust-kurs` (Firebase-ID-Token, bestätigte E-Mail, Ratenlimit 60 je 10 Minuten)

Body `{ "monat": "2026-10", "waehrung": "USD" }`. Nur mit Schalter `ust_kurse` (sonst 503 `VORUEBERGEHEND_ABGESCHALTET` / `FEATURE_AUS`).

| Status | Antwort |
|---|---|
| 200 | `{ ok: true, kurs: '1.1202', monat, waehrung, quelle: 'BMF', lizenz: 'DL-DE-BY-2.0', quelle_text, beleg { gz, datum_schreiben, url, version_param, abruf, sha256 } }` |
| 404 | `KURS_NICHT_VERFUEGBAR` (Monat noch nicht veröffentlicht); wenn ein früherer Monat vorliegt, zusätzlich `schaetzung { monat, kurs, nur_schaetzung: true }` (nur zur Anzeige, nie in einer Summe) |
| 404 | `WAEHRUNG_AUSGESETZT` (RUB) |
| 400 | `SCHLUESSEL_UNBEKANNT`, `MONAT_UNGUELTIG`, `WAEHRUNG_UNGUELTIG` |
| 401/403 | kein Token / E-Mail nicht bestätigt |

Die Lizenzzeile "Umrechnungskurse: Bundesministerium der Finanzen, Datenlizenz Deutschland – Namensnennung – Version 2.0" gehört in Hilfe oder Impressum und an den Beleg (`quelle_text`).

## 14. Cron und Betrieb

- Cron `0 3 * * *` (bestehend, `wrangler.toml` unverändert): nach den Löschläufen (1) Kurstabelle (Feature `ust_kurse`): fehlende Monate Januar bis Vormonat von der BMF-Portalseite holen (Link mit Versionsparameter jedes Mal neu gelesen), CSV (ISO-8859-1) streng prüfen, gegen das EZB-Monatsmittel prüfen (über 0,5 %: nicht übernehmen, Alarm; EZB nicht erreichbar: nichts übernehmen), ablegen (nie überschreiben, Abweichung nur Alarm); am fünften Werktag ohne Vormonat Alarm. (2) Kursnachtrag für Konten aus der KV-Liste `kursoffen:v1:<uid>` (Einstieg `kursNachtragCron`: Token und eine Lesung `config/features`, ohne Schalter nichts weiter). Je Lauf höchstens 30 Konten, höchstens 2.000 (geschätzte) Unteranfragen über alle Konten, je Konto 200 (inklusive geschätzter Kosten der Schreibwege: 3 je neu gebildetem `steuer`, das ist die harte Grenze der Schreibweg-Schicht) und 50 Belege je Konto und Lauf, auch bei Kern-Modus `an` (Korrektur AT M1); die Liste der vorläufigen Belege wird seitenweise (100 je Abfrage, nach ID sortiert) im selben Lauf durchgegangen, die Klärliste nur für die Belege der Seite gelesen (`batchGet`, nie die ganze Sammlung). Reicht das Budget nicht, endet das Konto mit einem Cursor (Belege-ID im Merker) statt mit einem Fehler. **Rotation (Korrektur AT M2):** Die Konten sind nach Namen sortiert, der Lauf beginnt hinter dem zuletzt bearbeiteten Konto (KV-Wert `kursoffen-fortschritt:v1`); fehlt er, gilt ersatzweise das Tagesfenster `[(Tag*30) mod N, +30)`. So kommt auch unter Budgetdruck jedes Konto nach höchstens N durch Konten je Lauf Läufen dran. Konten mit ausgeschaltetem Nachtrag (keine AGB-Zustimmung, keine Option) zählen mit ihrem echten Verbrauch und verlieren den Merker nach 14 Tagen (nur, wenn im selben Lauf mindestens ein anderes Konto nicht aus war; ein Notaus für alle löscht nichts). Die Prüfung der schon endgültigen Belege auf geänderten Kursmonat läuft seitenweise mit eigenem Cursor (`end_cursor` im Merker); `geprueft_monat` wird erst gesetzt, wenn sie bis zum Ende gelesen hat.
- Alarmweg (O5): Log `ust_kurse_alarm` und Admin-Protokoll (`ust_kurse_<code>`, nur Monat, Währung, Zahl), keine Mail. Codes: `link_fehlt`, `format_geaendert`, `ezb_abweichung`, `ezb_luecke` (eine Währung der BMF-Liste fehlt in der EZB-Antwort: Monat nicht übernommen), `kurs_geaendert`, `kurs_fehlt_5_werktag`.
- Notaus: `fremdwaehrung` aus stoppt Nachtrag, Feld `fremd` und Erstattungen in Fremdwährung; schon nachgetragene Belege bleiben in Euro. Die Kern-Optionen werden dann ausgeschaltet: **die Kursdifferenz fehlt in EÜR und DATEV** (Gewinn um die Differenz zu hoch), die Umsatzsteuer bleibt richtig (Altfelder in Euro). Beim Wiedereinschalten rechnet der Kern wieder mit. `erstattung_korrektur` aus: der letzte Teil einer glatten Teilerstattung wird wieder `kern_summe`, Kleinunternehmer-Erstattungen `status_nicht_regel`; DATEV bucht Korrekturbelege des Webhook-Wegs weiter über B-1 (Kontolux und DATEV laufen dann bei Restbeträgen um 1 Cent auseinander).

## 15. DATEV (Stufe 2b-II)

- Einnahme in Fremdwährung mit `fremd.status 'endgueltig'`: wie eine Euro-Einnahme (Altfelder). Mit `fremd.status` `vorlaeufig_kurs_fehlt`, `mischsatz`, `klaerung_managed_markets`, `nicht_unterstuetzt`, `oss_ezb`: **nicht im Stapel**, Warnung "N Plattformbeleg(e) in Fremdwährung ohne endgültigen Kurs stehen NICHT im Stapel".
- Kursdifferenz (nur mit der Kern-Option `fremdwaehrung` des Kontos): eigene Zeile am Zahlungstag, ohne Schlüssel, gegen das Bankkonto der Einnahme; Aufwand (Haben) bei negativer, Ertrag (Soll) bei positiver Differenz. **Konten (O6 offen, Sekundärquelle steuerschroeder.de, Rechtsstand 30.06.2026): SKR03 2150 (Aufwand) / 2660 (Ertrag), SKR04 6880 / 4840.** Ob für realisierte Differenzen das Paar "nicht § 256a HGB" (2151/2661, 6881/4847) gehört, ist an einer Stelle änderbar (`KURSDIFFERENZ_KONTEN`, `regel/datev-export-regeln.js`) und die Warnung nennt die Konten. Ohne Euro-Gutschrift der Plattform (oder Netto ohne Gebührenangabe) keine Zeile, Warnung "ohne Euro-Betrag der Plattform".
- Erstattung in Fremdwährung: B-1 mit `rueckzahlung.betrag_cent`, dazu Kursdifferenz-Zeile in Höhe der Differenz zu `abfluss_cent`.
- Teilerstattungen bis zum vollen Betrag: Warnung zur 1-Cent-Abweichung (DATEV rechnet die USt je Zeile), keine Zusatzbuchung.


## 13. Notaus für den Altfall-Weg (Korrektur BC, 28.11.2026)

Schalter `erstattung_altfall` in `config/features` (`"an"` / `"aus"`; **fehlt der Name, ist er `aus` oder ist die Konfig nicht lesbar, gilt er als aus**). Er wirkt nur auf `POST /migration` mit `aktion: "erstattung_zuordnen"`, wenn `altfall_bestaetigt: true` gesendet wird **und** der Beleg kein Kennzeichen `erstattung: true` trägt (Altfall, Abschnitt 6).

- **Schalter aus:** Antwort **503** `{ "ok": false, "fehler": [{ "code": "VORUEBERGEHEND_ABGESCHALTET", "grund": "FEATURE_AUS" }] }` (dieselbe wie bei ausgeschaltetem `erstattung_korrektur`). Nichts wird geschrieben, es gibt keinen Audit-Eintrag. Die App behandelt das wie einen ausgeschalteten Weg und wiederholt nicht.
- **Schalter an:** wie bisher (Erkennung, Rückbuchung abgelehnt, Duplikatprüfung, Audit mit `altfall: true`).
- **Unverändert, unabhängig vom Schalter:** Belege mit Kennzeichen (auch mit `altfall_bestaetigt`), Altfälle ohne Bestätigung (`KEINE_ERSTATTUNG`), Wiederholung eines schon zugeordneten Falls (`bereits_zugeordnet`, der Beleg trägt dann das Kennzeichen).
- **Zusammenspiel:** Der Altfall-Weg braucht zusätzlich `erstattung_korrektur` (mit AGB, Kern an). Der Worker-Schalter ist unabhängig vom App-Schalter `ALTFAELLE_ZUORDENBAR`; beide müssen für den Weg offen sein.
- **Einschalt-Reihenfolge (Worker-Schalter und App-Schalter getrennt):** (1) Worker deployen, `erstattung_altfall` fehlt = aus. (2) App deployen mit `ALTFAELLE_ZUORDENBAR = false`. (3) `erstattung_altfall` im Worker auf `an` (ohne Wirkung für Nutzer, solange die App den Weg nicht anbietet). (4) App mit `ALTFAELLE_ZUORDENBAR = true` deployen (nach Gegenlesung des App-Teils). **Notaus ohne Deploy:** `erstattung_altfall` auf `aus`; die App-Seite bleibt dabei unberührt und zeigt den Weg höchstens, bis die 503 kommt.
- **Audit (BB-M1):** Hat der Nutzer einen Duplikatverdacht mit `duplikat_bestaetigt: true` übergangen, stehen in `details` des Audit-Eintrags `duplikat_bestaetigt: true` und `duplikat_einstufung` (`gleiche_ref` oder `ohne_ref`). Ohne Verdacht fehlen beide Felder.
