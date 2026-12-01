# Klärungsweg P5b: Bericht, Entscheidung je Zeile (Konzept, Vertrag v7)

Stand 01.12.2026. Zweig `klaerung-p5b` in beiden Repos, aufgebaut auf `phase1-merge` (Worker `1f77a53`, App `1c92d83`). Worktrees `/Users/jona/Desktop/worktrees/p5b-wt/KontoluxWorker` und `.../Kontolux`. Nichts deployt, nichts gepusht, keine Produktionsaufrufe. Der Steuerkern bleibt unverändert. Das ist eine Rechenhilfe, keine Steuer- oder Rechtsberatung; der Nutzer verantwortet die bestätigten Angaben.

Kennzeichnung: **[gelesen]** im Code oder Vertrag gelesen, **[Entscheidung]** hier festgelegt, **[Ausweg]** kein Weg zur Buchung, aber ein benannter Weg in der App, **[nicht geprüft]**.

## 1. Ausgangslage (Inventur, gelesen)

Eine Zeile unter „Prüfen“ wird nie gebucht (Vertrag v6 Abschnitt 3). Im Tagesindex steht sie als `p` (`f`, `w`), das **Tagespaket** mit der vollständigen Zeile bleibt unveränderbar, ein späterer Aufruf plant `p`, `f`, `w` erneut. Heute gibt es genau zwei Hebel: eine **Regel** für `ART_UNBEKANNT` (gilt für alle Zeilen einer Zeilenart, nur Ziele gebuehr, auszahlung, verkauf, erstattung, umrechnung, ohne_wirkung) und die Tagesbestätigungen. Für alle anderen Gründe heißt der Text heute „bitte von Hand buchen“, ohne dass die App die Zeile danach als erledigt markieren kann. Folge: Die Zeile bleibt für immer „offen“, `monat_vollstaendig` und der Import-Status zeigen sie weiter, und wer sie von Hand gebucht hat, hat keine Verbindung zwischen Zeile und Beleg (Gefahr der Doppelzählung beim nächsten Import, wenn der Deckungsweg nicht greift).

Wo die Gründe entstehen [gelesen]:

| Code | entsteht in | Zeile im Paket? | Heute |
|---|---|---|---|
| `ART_UNBEKANNT` | Parser und Plan (`art == 'sonstiges'`) | ja, `p` | nur Regel je Zeilenart |
| `ZUSATZBETRAG` | Plan (`zusatzBetrag`, PayPal-Spalten `campaign fee`, `credit transactional fee`, `installment fee`, `sales tax`, `tip` ungleich 0) | ja, `p` | nichts |
| `ZEILE_MEHRDEUTIG` | Parser und Plan (gleiches `z`, abweichende Werte) | ja, alle Varianten, ein Indexeintrag `p` | nichts |
| `MOEGLICHERWEISE_GEDECKT`, `BETRAG_WEICHT_AB`, `DECKUNG_FEHLT` | Plan aus der Deckung (Webhook, Altbestand, Version 6: Webhook verbunden) | ja, `p` | nichts |
| `OBJEKT_REF_FEHLT` | Parser (Profilart `erstattung`/`rueckbuchung`) und Plan (Regelzeile) | ja, `p` | nichts |
| `FREMDWAEHRUNG`, `UMRECHNUNG`, `WAEHRUNG_STELLEN` | Parser und Plan; EUR-Zeile mit `fremd`: Gebührenteil gebucht, Rest `f` | ja, `p` oder `f` | nichts |
| `SUMMENPROBE_ZEILE` und alle Codes der Liste `lokal_pruefen` (`ZEIT_UNLESBAR`, `DATUM_UNLESBAR`, `REF_UNGUELTIG`, `BETRAG_UNLESBAR`, `WAEHRUNG_UNLESBAR`, `SPALTENZAHL`, `ZEITZONE_UNBEKANNT`, `ZUSATZBETRAG_UNGEPRUEFT`) | **nur in der App**; die Zeile wird nie gesendet und **blockiert ihren Berliner Tag** (Vertrag v6 Abschnitt 2a) | **nein** | Tag/Datei lässt sich nicht buchen |
| `STATUS_*`, `SALDO_ABWEICHUNG`, `GEBUEHR_MIT_STEUER`, `GEBUEHR_RUECKGABE`, `WIEDERGUTSCHRIFT`, `AUSZAHLUNG_MIT_GEBUEHR`, `OHNE_SALDOWIRKUNG`, `REGEL_*`, `KORREKTUR_*`, `ZEITRAUM_FESTGESCHRIEBEN` | Parser/Plan, feste Codes | ja | nichts |

## 2. Leitgedanke

1. **Eine Zeile, eine Entscheidung, ein Commit.** Neue Aktion `zeile_entscheiden` nach dem Muster von `nachtrag`: Der Worker liest die Zeile aus dem Tagespaket (nicht aus der Anfrage, der Browser sagt nur, **was** entschieden wird), prüft sie neu und schreibt in einem `:commit` Paket, Index, Belege, Tagesbewegung, Protokoll, Audit, Zähler.
2. **Kein zweiter Buchungsweg.** Die Buchung läuft durch dieselbe Plan- und Beleglogik wie `buchen` (`planBilden`, `standardBeleg`, `korrekturErmitteln`, `belegFertig`): gleiche Beleg-IDs, gleiche Signatur, gleiche Sperre, gleicher Kern, gleiche Paar-Neutralisierung beim Rückzug. Die Entscheidung ersetzt nur **eine Eingabe des Plans** (Regel, Deckungsergebnis, Objektkennung, Zusatzbetrag geklärt) oder setzt die Zeile auf „erledigt ohne Buchung“.
3. **Nie still, nie rückwärts.** Jede Entscheidung braucht eine Pflichtbestätigung (`bestaetigt: true`), die der Nutzer aktiv gewählt hat (keine Vorauswahl), und steht im Protokoll (`entscheidungen`, nur Kennungen, Codes, Zeitpunkt; keine Beträge) und in der Audit-Kette. Der Index kennt danach `g`; eine zweite Entscheidung für dieselbe Zeile ist `nichts_zu_buchen` (gleich) oder `ZEILE_SCHON_ENTSCHIEDEN` (anders).
4. **Der Kern wird nicht geändert.** Was der Kern nicht rechnet (Abschnitt 6), bleibt ein benannter Ausweg.

## 3. Entscheidungen je Zeile (Wirkung, Pflichtangaben, Rücknahme)

Die Entscheidung heißt `entscheidung.art`. Die Tabelle sagt, wo sie erlaubt ist. **Der Worker** entscheidet, was erlaubt ist (Antwort `erlaubt` der Aktion `zeile_vorschau`), die App zeigt nur an.

| `art` | erlaubt bei | Pflichtangaben | Wirkung | Rücknahme |
|---|---|---|---|---|
| `schon_erfasst` („doppelt, schon gebucht“) | jeder offenen Zeile außer `ZEITRAUM_FESTGESCHRIEBEN` | `beleg_ids` (1 bis 5 eigene Belege), `bestaetigt` | Index `g`, neues Paket mit der Zeile (`klasse: gedeckt`, `beleg_id` = erster Beleg, `entscheidung: schon_erfasst`), **kein Beleg, keine Tagesbewegung**, auch kein Gebührenbeleg: die Zeile gilt als vollständig erfasst. Betrag der Belege (Brutto) muss zur Zeile passen (Summe der Belege gleich Betrag der Zeile, sonst `BELEG_BETRAG_ABWEICHUNG`, mit `betrag_abweichung_bestaetigt` trotzdem möglich). Ein Beleg darf nur **einer** Zeile je Import zugeordnet werden (`BELEG_SCHON_ZUGEORDNET`). | Tag zurückziehen (siehe 3.2) |
| `nicht_buchen` („ignorieren mit Begründung“) | jeder offenen Zeile außer `ZEITRAUM_FESTGESCHRIEBEN` | `grund` (`nicht_betrieblich`, `fremde_zeile`, `datei_fehlerhaft`, `sonstiges` mit `grund_text` 5 bis 300 Zeichen), `bestaetigt`; bei Zeile mit positivem Betrag zusätzlich `einnahme_ausnehmen_bestaetigt` | Index `g`, Paket (`klasse: ohne_buchung`, `entscheidung: nicht_buchen`), kein Beleg. Die Zeile bleibt im Prüferexport sichtbar. Der Auszahlungsabgleich zeigt weiter die Differenz (die Zeile ist ehrlich „nicht gebucht“). | Tag zurückziehen |
| `buchen_als` („als Einnahme/Gebühr/Erstattung buchen“) | `ART_UNBEKANNT` | `ziel` (`verkauf`, `gebuehr`, `erstattung`), `bestaetigt`, dazu die Bestätigungen wie bei `buchen` (`einnahme_fehlt`, `gebuehr_steuerart`, `erstattung_tag`) | wie eine Regel **nur für diese Zeile**: gleiche Prüfungen (`REGEL_VORZEICHEN`, `OBJEKT_REF_FEHLT`, Deckung), gleiche Belege (Einnahme-Sammelbeleg Steuerfall `UNBEKANNT`, Gebührenbeleg, Korrekturbeleg). Es wird **keine** Regel gespeichert. Findet die Deckung eine mögliche Doppelzählung, bleibt die Zeile offen; der Nutzer kann dann mit `deckung_bestaetigt` („steht noch in keinem meiner Belege“) für diese eine Zeile weitermachen (sonst gäbe es für Einnahmen mit ähnlichem Webhook-Beleg keinen Weg). | Tag zurückziehen |
| `fehlt_buchen` („fehlt, buchen“) | `MOEGLICHERWEISE_GEDECKT`, `BETRAG_WEICHT_AB`, `DECKUNG_FEHLT` | `bestaetigt`, Bestätigungen wie `buchen` | Der Worker rechnet die Deckung **neu**. Ist die Zahlung inzwischen gedeckt, wird sie `g` ohne Beleg (Antwort `inzwischen_gedeckt`). Sonst gilt die Zeile als „nicht gedeckt“ und läuft wie `fehlt_im_webhook` (Einnahme-Sammelbeleg) bzw. Korrekturbeleg. | Tag zurückziehen |
| `objekt_ref_angeben` | `OBJEKT_REF_FEHLT` | `objekt_ref` (aus dem Bericht des Anbieters, `^[A-Za-z0-9_-]{1,64}$`), `bestaetigt` | Die Zeile wird mit dieser Kennung neu geplant (Vermerk „von dir eingetragen“). Findet der Worker das Original nicht, bleibt die Zeile offen mit `KORREKTUR_*` und es wird nichts geschrieben. | Tag zurückziehen |
| `variante_waehlen` | `ZEILE_MEHRDEUTIG` | `variante_sha` (eine der angezeigten Varianten), `bestaetigt` | Nur die gewählte Variante wird weiter geplant (wie eine eindeutige Zeile, ihre Art entscheidet), die anderen Varianten stehen als „verworfen“ im Protokoll. Mehrere **echte** Zahlungen mit gleicher Kennung: `schon_erfasst` mit den Belegen aller echten Zahlungen (Summe der Beträge aller Varianten). | Tag zurückziehen |
| `zusatz_geklaert` | `ZUSATZBETRAG` | `spalten` (genau die Spalten mit Wert ungleich 0, so wie die Zeile sie trägt), `bestaetigt` | Die Zeile wird wie eine Zeile ohne Zusatzbetrag gebucht (Brutto, Gebühr). **Der Zusatzbetrag selbst wird nicht gebucht**; die Bestätigung sagt: „Der Betrag ist schon in Brutto oder Gebühr enthalten, oder ich habe ihn selbst gebucht.“ | Tag zurückziehen |

Alle übrigen Gründe (`FREMDWAEHRUNG`, `UMRECHNUNG`, `WAEHRUNG_STELLEN`, `STATUS_*`, `SALDO_ABWEICHUNG`, `GEBUEHR_MIT_STEUER`, `GEBUEHR_RUECKGABE`, `WIEDERGUTSCHRIFT`, `AUSZAHLUNG_MIT_GEBUEHR`, `OHNE_SALDOWIRKUNG`, `REGEL_*`, `KORREKTUR_*`) erlauben genau `schon_erfasst` und `nicht_buchen`. Das ist **kein** „ignorieren“ des Geldes: `schon_erfasst` verlangt die Belege, `nicht_buchen` eine Begründung und, bei positivem Betrag, eine zweite Bestätigung.

### 3.1 Pflichtbestätigungen (Wortlaut-Prinzipien)

- Jede Bestätigung benennt, was passiert und wo es zählt („Die Zeile wird danach nicht mehr in deiner Umsatzsteuer und EÜR berücksichtigt“; „Der Einnahme-Beleg zählt erst, wenn du seine Steuer geklärt hast“).
- `buchen_als verkauf` und `fehlt_buchen` bei Einnahmen: Der Sammelbeleg entsteht wie heute mit Steuerfall `UNBEKANNT` und zählt erst nach der Klärung (P5a, Sätze je Beleg). Das sagt die App vorher.
- Positiver Betrag bei `nicht_buchen`: eigener Satz „Diese Zahlung ist eine Einnahme auf dem Plattformkonto. Ohne Buchung taucht sie in keiner Rechnung auf.“
- Keine Satzteile „du musst“, „sicher“, „dein Steuerberater“, „korrekt“.

### 3.2 Rücknahme

- **Aus dem Bericht heraus:** Der bestehende Rückzug je Tag (`zurueckziehen`) nimmt **alles** des Tages mit: Belege per Storno-Gegenbeleg (Paar, Kern -29), Indexeinträge (alle Zustände) werden entfernt. Danach lässt sich der Tag neu importieren, die Zeile steht wieder unter „Prüfen“ und kann neu entschieden werden. Dass Belege dieser Aktion im Rückzug mitkommen, ist Teil der Tests (Protokoll `beleg_ids` und Paket `beleg_ids`).
- **Einzelrücknahme einer einzelnen Zeile** (nur den einen Beleg stornieren, die übrigen Zeilen des Tages behalten): **[Ausweg]** als eigenes Paket, siehe Abschnitt 8 (1,5 PT, braucht eine Gegenprobe des Kerns je Beleg wie `zurueckziehen`). Bis dahin: Tag zurückziehen und neu importieren (die App sagt es, mit Zahl der Zeilen des Tages).
- Entscheidungen ohne Beleg (`schon_erfasst`, `nicht_buchen`): Sie lassen sich über den Tagesrückzug zurücknehmen; eine Einzelrücknahme wäre mit 0,5 PT billig, aber sie braucht denselben Zustandsübergang `g` nach `p` im Index (heute unbekannt, `zurueckziehen` entfernt Einträge) und wird mit dem Paket der Einzelrücknahme gebaut.

### 3.3 Idempotenz und Wettlauf

- Der Index entscheidet: Zeile `g` oder `o` und im Protokoll **dieselbe** Entscheidung (Art und Parameter, ohne `am`) ergibt `200 nichts_zu_buchen` mit `grund: 'SCHON_ENTSCHIEDEN'`; **andere** Entscheidung `409 ZEILE_SCHON_ENTSCHIEDEN`; `g` ohne Entscheidung im Protokoll (normal gebucht) `409 ZEILE_NICHT_OFFEN`.
- Der Commit trägt die Vorbedingungen der Bausteine (Index und Protokoll `updateTime`, Belege `exists=false`, `tb_<beleg_id>` `exists=false`); bei Konflikt läuft die ganze Prüfung neu (3 Versuche, wie `buchen`).
- Beleg-IDs sind deterministisch aus `uid|plattform|konto_ref|tag|art|schluessel|land|waehrung|z`; derselbe Beleg kann nie zweimal entstehen (`BELEG_VORHANDEN`).

## 4. Vertrag v7 (additiv zu v6)

Eigene Datei `docs/plattformbericht-vertrag-v7.md` (in **beiden** Repos byte-gleich, mit `vertrag_version: 7`, `basis_version: 6`, `sha256_inhalt`, Prüftest). Die Datei `plattformbericht-vertrag.md` (v6) bleibt **unverändert** (ihre Prüfsumme und die B15-Arbeit hängen daran); Version 7 ändert nichts an `vorschau`, `buchen`, `nachtrag`, `zurueckziehen`. Neu:

| Aktion | Schalter | Zweck |
|---|---|---|
| `zeile_vorschau` | `bericht_zeilen_entscheiden` | liest die Zeile, nennt `erlaubt`, bei gegebener `entscheidung` die geplante Wirkung (`belege_geplant`, `gebuehren_offen`, `bleibt_offen`), schreibt nichts |
| `zeile_entscheiden` | `bericht_zeilen_entscheiden` | schreibt die Entscheidung (ein Commit) |
| `zeilen_ausnehmen` | `bericht_zeilen_entscheiden` | vermerkt Zeilen, die die App nie senden konnte (`lokal_pruefen`, `SUMMENPROBE_ZEILE`), als bewusst ausgenommen (Protokoll, Audit; Abschnitt 5) |

Schalter fehlt oder aus: Der Worker verhält sich **byte-gleich zu v6**: die drei Aktionen sind dann `AKTION_UNBEKANNT` (400), Protokolle, Pakete und Belege tragen keine neuen Felder (Rückfalltest). Prüfreihenfolge wie 7.1, Schritt „Schalter“ zählt `bericht_zeilen_entscheiden` **zusätzlich** zu `bericht_import`.

Fehlercodes (neu): `ZEILE_UNBEKANNT` (404), `ZEILE_NICHT_OFFEN`, `ZEILE_SCHON_ENTSCHIEDEN`, `ENTSCHEIDUNG_NICHT_ERLAUBT` (mit `erlaubt` und `pruefen_code`), `BELEG_UNBEKANNT`, `BELEG_SCHON_ZUGEORDNET`, `BELEG_BETRAG_ABWEICHUNG` (mit `soll_cent`, `ist_cent`), `BESTAETIGUNG_FEHLT` (mit `gebuehren_offen`), `ZEILE_BLEIBT_OFFEN` (mit `pruefen_code`, nichts geschrieben), `PAKET_UNECHT` (alle 409), dazu die Codes aus v6 (`FORM`, `SCHLUESSEL_UNBEKANNT`, `FESTGESCHRIEBEN`, `KONFLIKT`, `IMPORT_UNBEKANNT`, `SCHLUESSEL_FEHLT`, `SUMME_ABWEICHUNG`, `BELEG_VORHANDEN`, `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`).

**Gleichlauf App und Worker:** Beide Repos tragen dieselben Konstanten (Entscheidungsarten, Gründe, erlaubte Codes je Art, Fehlercodes) und prüfen sie gegeneinander: Der Worker-Test liest die App-Datei `regel/bericht-import-zeilen-logik.js`, falls das App-Repo daneben liegt (wie `test-datev-rundreise-lokal`), der App-Test liest den Worker-Vertrag; zusätzlich Prüfsumme der Vertragsdatei in beiden. Die App kennt **keine** eigene Regel „was erlaubt ist“, sie nimmt `erlaubt` aus `zeile_vorschau` und prüft nur Form und Pflichtfelder vor dem Senden.

## 5. Zeilen, die nie ankommen (`lokal_pruefen`, `SUMMENPROBE_ZEILE`)

Diese Zeilen entstehen nur in der App und stehen in keinem Paket. Ihre Wirkung: Der Berliner Tag (oder die ganze Datei, wenn der Tag nicht bestimmbar ist) wird nicht gebucht. **Entscheidung:** Die App bietet je Zeile zwei Wege, keinen dritten:

1. **Datei korrigieren oder neu laden** (Anleitung, kostenlos). Gilt immer.
2. **Zeile bewusst ausnehmen** mit Begründung (`datei_fehlerhaft`, `nicht_betrieblich`, `fremde_zeile`, `sonstiges` mit Text) und Pflichtbestätigung: „Diese Zeile wird nicht gebucht. Der Betrag laut Datei steht im Protokoll nicht; die Auszahlung zeigt eine Differenz in Höhe der Zeile, bis du sie selbst gebucht hast.“ Danach sendet die App den Tag **ohne** diese Zeile (`summen_app` über die gesendeten Zeilen, wie heute) und meldet die Ausnahme mit der Aktion `zeilen_ausnehmen` an den Worker. Der Worker kann die Zeile nicht prüfen (er hat sie nie gesehen); er speichert nur `{ tag, zeile_nr, code, grund, am }` (höchstens 40 je Aufruf, keine Beträge, keine Kennungen) in `zeilen_ausgenommen[]` des Protokolls (Prüferexport) und in der Audit-Kette. Nur für `SUMMENPROBE_ZEILE` und `ZUSATZBETRAG_UNGEPRUEFT` ist der Grund `nicht_betrieblich` ohne Zusatztext ausgeschlossen (dort geht es um eine Gebühr oder Steuer, die der Nutzer selbst buchen muss).

Korrigierte Beträge in der App einzugeben und zu senden ist **[Ausweg, bewusst nicht gebaut]**: Die Zeile stünde in Paket und Beleg mit anderen Beträgen als in der Originaldatei, die der Prüfer vergleicht (GoBD). Weg stattdessen: von Hand als Beleg buchen (Anleitung in der App mit den Werten aus der Datei).

## 6. Fälle, die der Kern nicht rechnet (benannter Ausweg, kein Kern-Eingriff)

| Fall | Heute | Ausweg in P5b | Phase 2 |
|---|---|---|---|
| Ausland (EU-Kunde, Drittland, Reverse Charge, § 4) | Einnahme-Sammelbeleg `UNBEKANNT` | `buchen_als verkauf`/`fehlt_buchen` erzeugt den Sammelbeleg; **die Steuer entscheidet erst die Klärung (P5a)**, die Länder außerhalb DE stehen dort mit Anleitung | P7 (Kern: ig. Lieferung, Ausfuhr, § 14c Kz 69): 8 bis 15 PT |
| Kz 69 (Steuer nach § 14c bei Kleinunternehmer) | nicht berechnet | Zeile `nicht_buchen`/`schon_erfasst` ist kein Weg; **Ausweg:** den Beleg im Beleg-Formular von Hand erfassen (Hinweis „diesen Fall rechnet Kontolux noch nicht“), danach `schon_erfasst` | P7 |
| Fremdwährung ohne Kurs (`FREMDWAEHRUNG`, `UMRECHNUNG`, `WAEHRUNG_STELLEN`) | Prüfen | von Hand mit Kurs buchen (Beleg-Formular, Fremdwährung), danach `schon_erfasst`; **Gebührenanteil einer EUR-Zeile mit `fremd` ist schon gebucht** (Index `f`) | P6 (Fremdwährung mit Mischsatz) + Kursnachtrag: 2 bis 3 PT |
| Zusatzbetrag, der **zusätzlich** zu Brutto und Gebühr kommt (Trinkgeld, Steuer) | Prüfen | Zusatzbetrag von Hand buchen, dann `zusatz_geklaert` für die Zeile | Zusatzbetrag als eigene Position: braucht die Steuerberater-Antwort zu O20 und eine Kern-Entscheidung |
| Gebührenrückgabe (`GEBUEHR_RUECKGABE`) | Prüfen (Kern nimmt keine negative § 13b-Position) | Gutschrift von Hand erfassen, dann `schon_erfasst` | § 17-Berichtigung im Kern (Q28) |
| `GEBUEHR_MIT_STEUER`, `SALDO_ABWEICHUNG`, `STATUS_*` | Prüfen | `schon_erfasst` oder `nicht_buchen` mit Begründung | – |

## 7. Umfang, Schnitt und was dieses Paket baut

Gebaut wird der **sichere Kern** (Umfang entspricht dem Auftrag „zuerst `ART_UNBEKANNT`, `SUMMENPROBE_ZEILE`, `ZEILE_MEHRDEUTIG`, `ZUSATZBETRAG`“, dazu die kostenlosen Mitnahmen derselben Mechanik):

| Baustein | Stand |
|---|---|
| Worker: Aktionen `zeile_vorschau`, `zeile_entscheiden`, `zeilen_ausnehmen`, Entscheidungen `schon_erfasst`, `nicht_buchen`, `buchen_als`, `fehlt_buchen`, `objekt_ref_angeben`, `variante_waehlen`, `zusatz_geklaert` | gebaut, getestet |
| Vertrag v7 beide Repos, Prüfsumme | gebaut |
| App (neue Dateien `regel/bericht-import-zeilen-logik.js`, `-texte.js`, `-ui.js`): Zeilen aus Index und Paketen lesen, Entscheidungsauswahl aus `erlaubt`, Pflichtbestätigungen, Anfrage-Bau, Deutung der Antworten, Anleitungen für Ausweg-Fälle, Dialog „Zeile entscheiden“ und „Zeile ausnehmen“ | gebaut und in jsdom getestet; **nicht eingehängt** (Abschnitt 9) |
| Einzelrücknahme einer Zeile | **[Ausweg]** 1,5 PT, siehe 3.2 |
| UI-Einbau in `bericht-import-ui.js`/`index.html` nach dem Merge von B15 | **[Ausweg]** 1 bis 1,5 PT (Abschnitt 9), Browser-Gate inkl. Handy-Breite 0,5 PT |
| Zusatzbetrag als eigene Position, Fremdwährung mit Kurs, Ausland/§ 4/Kz 69 | P6/P7, Abschnitt 6 |

Der Gesamtaufwand P5b liegt damit (Worker 3 PT, App 1,5 PT, Einbau/Gate 1,5 bis 2 PT, Einzelrücknahme 1,5 PT) bei **7,5 bis 8 PT**, am oberen Rand der Schätzung 5 bis 8 PT. Dieses Paket enthält den Teil, der ohne B15 fertig werden kann (etwa 4,5 PT).

## 8. Zusammenspiel (geprüft, nicht angenommen)

- **Kern:** Belege entstehen über dieselben Pfade wie bei `buchen`; Kz 81/86, EÜR und DATEV bleiben die des jeweiligen Belegtyps (Einnahme `UNBEKANNT` bis zur Klärung, Gebühr nach Steuerart, Korrektur). Tests prüfen Gesamtauswertung vor/nach.
- **Bericht-Storno (Paar, Kern -29):** Belege tragen `bericht` mit `import_id`, `paket_ids`; `zurueckziehen` des Tages findet sie über das Paket. Test: Entscheidung, dann Tag zurückziehen, Gesamtauswertung gleich der ohne Import.
- **P5a (Sammelbeleg klären):** Ein Einnahme-Beleg aus `buchen_als verkauf` ist ein gewöhnlicher Sammelbeleg und lässt sich klären; Test.
- **Webhook-Doppelzählung:** `fehlt_buchen` bucht nur, wenn die Deckung **jetzt** nicht gedeckt ist; der Beleg trägt keine `plattform_ref` (wie Sammelbelege heute).
- **Auszahlungsabgleich:** Die Summe je Auszahlung wird nur bei **erstmaligem** Eintrag gezählt (Plan `prior === null`), eine Entscheidung ändert sie nicht.
- **Festschreibung:** wie `buchen` (`FESTGESCHRIEBEN` 409, nichts geschrieben).

## 9. Einhängestellen in B15-Dateien (nicht geändert, hier nur beschrieben)

B15 baut in `regel/bericht-import-*.js` und `index.html`. P5b liefert in **neuen** Dateien (App-Repo) eine Schnittstelle, die B15 nur aufruft:

- `regel/bericht-import-zeilen-logik.js` (rein, kein DOM, kein Netz): `offeneZeilen({ importId, index, pakete })` (Zeilen `p`, `f`, `w` aus Tagesindex und Tagespaketen, beide vom Besitzer lesbar), `gruppen`, `wegText`, `zeileText`, `entscheidungBauen`, `vorschauAnfrage`, `entscheidenAnfrage`, `bestaetigungenBauen`, `lokalAusnehmenAnfrage`, `lokalWege`, `deuteAntwort`, `vorschauAnsicht`, `ergebnisArt`.
- `regel/bericht-import-zeilen-texte.js`: alle Texte.
- `regel/bericht-import-zeilen-ui.js`: `zeilenDialogZeigen(ctx, { plattform, konto_ref?, import_id, tag, z, opener?, steuerart? })` und `ausnehmenDialogZeigen(ctx, { plattform, konto_ref?, import_id, tag, zeilen: [{ zeile_nr, code }], opener? })`; `ctx.worker.post(pfad, body)`, `ctx.regel.aktiv('bericht_zeilen_entscheiden')`, optional `ctx.belegWaehlen({ betrag_cent, tag }) -> Promise<string[]|null>`.

Einhängen nach dem Merge von B15 (je ein bis drei Zeilen, **nicht gebaut**, Aufwand 1 bis 1,5 PT mit Browser-Gate):
1. `regel/bericht-import-ui.js` (Liste „Importe“ und Darstellung der Prüfen-Gruppen): für einen gebuchten Import die Tagesindizes und Pakete lesen (wie `betragAusPaket`/`paketKandidaten` in `bericht-import-buchen.js`), `offeneZeilen` und `gruppen` anzeigen, je Zeile ein Knopf „Entscheiden“, der `zeilenDialogZeigen` ruft (nur bei `features.bericht_zeilen_entscheiden`). `steuerart` ist die schon vorhandene Funktion `steuerartLesen(ctx, plattform)` aus `bericht-import-buchen.js`.
2. `regel/bericht-import-ui.js`, Abschnitt `lokalGruppen`: je Gruppe der Knopf „Zeile ausnehmen“ (`ausnehmenDialogZeigen`), danach sendet B15 den Tag ohne diese Zeilen (heute blockiert `lokal_pruefen` den Tag; die Ausnahme muss `buchenAnfragen` für diesen Tag freigeben, das ist die einzige Änderung an B15-Logik und gehört in B15).
3. `index.html`: Skript-Tag, Schalter-Auslese `bericht_zeilen_entscheiden`, `ctx.belegWaehlen` als Auswahl aus dem Belegarchiv (ohne sie zeigt der Dialog ein Textfeld für Belegnummern; das ist ein Notbehelf, die Auswahl ist der Weg für Laien).
4. `buchenFolge` (B15): nach dem letzten Tag bei `zeilen.pruefen > 0` den Hinweis „n Zeilen warten auf deine Entscheidung“ mit Sprung in die Liste.

## 10. Texte (Prinzipien)

Du-Form, Rechenhilfe, keine Beratung. Nie „du musst“, „sicher“, „korrekt“, „dein Steuerberater“. Ehrlich: Was passiert (gebucht, nicht gebucht, wartet), wo es zählt, was offen bleibt, was der nächste Schritt ist. Jede Sperre nennt einen Ausweg. Fälle, die Kontolux nicht rechnet, sagen es: „Diesen Fall rechnet Kontolux noch nicht.“

## 11. Tests (Plan)

Rot zuerst (eigener Commit), Mutationsproben (Entscheidung ohne `bestaetigt`, falsche Zeile, Rückfall ohne Schalter, Beleg doppelt, Betrag 1 Cent daneben, falscher Index, Signatur des Pakets, Festschreibung), Rückfall (ohne Schalter byte-gleich zu `phase1-merge`: neue Aktionen `AKTION_UNBEKANNT`, vorhandene Tests unverändert grün), Zusammenspiel (Kz 81/86, EÜR, DATEV, Bericht-Storno-Paar, P5a), Idempotenz (zweiter Aufruf, andere Entscheidung), Wettlauf (`updateTime`), Vertrag in beiden Repos byte-gleich.
