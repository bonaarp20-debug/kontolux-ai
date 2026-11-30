# Phase 1, Paket 5b: Datenvertrag Version 6 und Durchsetzung der Prüfstufe für die fünf ungeprüften Berichtsprofile

Stand 30.11.2026. Zweig `profil-v6` (aus `berichtsprofile-5`), Worktrees `/Users/jona/Desktop/integr-wt5/KontoluxWorker` (dieser Bericht, Worker) und `/Users/jona/Desktop/integr-wt5/Kontolux` (App). Nichts deployt, nichts gepusht, kein Tag, keine Produktionsaufrufe, kein Netz. Kern (`steuerkern/`), `wrangler.toml`, `firestore.rules` unverändert. Das ist keine Steuer- oder Rechtsberatung.

## 1. Kurzfassung

- **Vertrag Version 6** ist geschrieben (`docs/plattformbericht-vertrag.md`, Kopf `vertrag_version: 6`, neue Prüfsumme, neuer Abschnitt 4.9 mit JSON-Datenblock, Abschnitt 19 "Änderungen Version 5 nach 6", neue offene Fragen O28 und O29) und liegt **bytegleich** in beiden Repos (Test). Rückwärtskompatibel: jede gültige v5-Anfrage für Stripe und PayPal bleibt gültig und liefert dieselbe Antwort.
- **Die fünf Profile (Shopify, Mollie, SumUp, Digistore24, CopeCart) sind im Worker nur hinter einem eigenen Schalter erreichbar**: `bericht_import_ungeprueft`, Standard aus (fehlender Name = aus). Ohne ihn gilt Version 5: `FORM`, `feld: plattform`, nichts gelesen, nichts geschrieben (der Sperrtest aus Paket 5 bleibt unverändert grün).
- **Prüfstufe ist erzwungen, nicht nur gemeldet.** Der Worker hält Prüfstufe und Kopfherkunft je Profil als Daten; `vorschau` und `buchen` müssen `pruefstufe` und `kopf_quelle` wiederholen, jede Abweichung ist `FORM`.
- **Opt-in:** Auch mit Schalter nimmt der Worker jede Aktion außer `einstellungen` für eine der fünf Plattformen nur an, wenn der Nutzer den Hinweis bestätigt hat (`einstellungen` mit `ungeprueft_hinweis_bestaetigt: true`, Muster wie `ku_13b_hinweis_bestaetigt`). Sonst 403 `UNGEPRUEFT_NICHT_BESTAETIGT` mit deutscher `meldung`.
- **Kennzeichnung "zu prüfen":** Jeder Beleg aus einem solchen Import trägt in der signierten Map `bericht` `pruefstufe: 'ungeprueft'` und `zu_pruefen: true`; Protokoll und Antworten tragen Prüfstufe und Kopfherkunft; Hinweis `PROFIL_UNGEPRUEFT`. Stripe und PayPal: nichts davon (Differenzlauf byte-gleich).
- **Steuerspalten:** Die Prüfspalten der fünf Profile sind im Plan erfasst (Shopify `vat`, `gst`; SumUp `tip amount`, `vat amount`), gleich den Daten des Vertrags (Test). Wert ungleich 0, negativ, winzig oder unlesbar ergibt `ZUSATZBETRAG` unter "Prüfen", kein Beleg.
- **Sitzland der Anbieter bleibt unbelegt** (nicht erfunden): `RC_13B_EU` ergibt für die fünf `ANBIETER_LAND_FEHLT`, die Gebühr wird nicht gebucht.
- **App (nur Logik und Daten):** `plattformbericht-v6.js` (Tabelle, `anfrageKopf`, `kennzeichnung`), Parser reicht Prüfstufe auch in Rückfragen und Ablehnungen durch; `docs/stufe3-profil-v6-ui-anforderungen.md` für Paket 4.

## 2. Was geändert ist

### Worker (Commits `3275790` Tests rot, `3d30199` Code grün)

| Datei | Änderung |
|---|---|
| `docs/plattformbericht-vertrag.md` | Version 6 (Kopf, Einleitung, Abschnitt 1 mit `plattform`, `profil_id`, `pruefstufe`, `kopf_quelle`; 4.9 neu; 6.1, 6.3, 7.1 Fehlercodes, 7.2, 8, 10.1; 13.1 O28/O29; Abschnitt 19) |
| `regel/plattformbericht-profile-v6-daten.js` (neu) | Daten 4.9: fünf Profile mit Anzeigename, Profilversion, Prüfstufe, Kopfherkunft, Positivliste; Fassungen des Hinweises |
| `regel/plattformbericht-form.js` | `anfrageFormPruefen(body, opts)`: mit `opts.ungeprueft` kennt die Form die fünf, sonst unverändert; `pruefstufe`/`kopf_quelle` prüfen; Positivliste der fünf nur mit Freigabe; `einstellungen`-Felder `ungeprueft_hinweis_bestaetigt`, `ungeprueft_hinweis_version` |
| `regel/plattformbericht.js` | Schalter, Opt-in-Prüfung vor jeder weiteren Arbeit, Kennzeichnung im Beleg (in der Signatur), Antwortfelder |
| `regel/plattformbericht-plan.js` | Namen, Profil-Tabelle, Prüfspalten der fünf, `ANBIETER_LAND_FEHLT`, Hinweis `PROFIL_UNGEPRUEFT`, `PLAN_VERTRAG_VERSION` 6 |
| `regel/plattformbericht-aktionen.js` | Opt-in speichern (Server-Zeit, Fassung, Audit nur Feldname); `aktuelleProfilVersion` (Regeln für die fünf) |
| `regel/plattformbericht-daten.js` | `PLATTFORM_NAMEN` um die fünf; Protokollfelder nur bei den fünf (`vertrag_version` 6) |
| `regel/gemeinsam.js`, `regel/admin-features.js` | Schalter `bericht_import_ungeprueft` in `FEATURES_BERICHT` und `KERN_ABHAENGIG` (Kommentar) |
| Tests | `test/integr-v6-profile.test.mjs` (neu, 22 Tests); angepasst: `integr-s3-plan-v4` (Version 6), `integr-s3-plan-mutanten` (M51 auf 6), `integr-s3-b9-schalter` (vierter Name) |

### App (Commits `b1a7b93` Tests rot, `020b13e` Code grün, `5a34c5a` Test nachgeschärft)

| Datei | Änderung |
|---|---|
| `docs/plattformbericht-vertrag.md` | Kopie der Worker-Datei (bytegleich, Test) |
| `plattformbericht-v6.js` (neu) | `PROFILE_V6_TABELLE`, `anfrageKopf`, `kennzeichnung`, Fassung des Hinweises |
| `plattformbericht.js` | Rückfragen und Ablehnungen eines der fünf Profile tragen `plattform`, `profil_id`, `profil_ungeprueft`, `profil_pruefstufe`, `profil_kopf_quelle`, `ungeprueft_hinweis` (Stripe und PayPal: nichts Neues, `if (profil.pruefstufe)`) |
| `docs/stufe3-profil-v6-ui-anforderungen.md` (neu) | Anforderungen für Paket 4 |
| Tests | `scripts/test-plattformbericht-v6.mjs` (neu, 9 Tests); angepasst: `test-plattformbericht-negativliste.mjs`, `test-plattformbericht-positivliste.mjs` (Version 6) |

## 3. Entscheidungen im Rahmen des Auftrags (bitte lesen)

1. **Gleichlauf:** Der Datenblock 4.9 ist ein **eigener** JSON-Block; der Block 4.2 (Positivliste Version 5, `zusatz_version 1`) bleibt unverändert, weil die bestehenden Gleichlauftests ihn gegen die Standardlisten halten und eine Änderung `zusatz_version` und alle gemerkten Regeln berührt hätte. Die fünf Einträge sind damit Vertragsbestandteil, aber nicht Teil der Standardliste. Worker (`profile-v6-daten`) und App (`PROFILE_5`, `POSITIVLISTE_5_PROFILE`) werden je gegen den Block verglichen, die Vertragsdateien bytegleich.
2. **Muster der Plattformkennung** von `^[a-z]{3,20}$` auf `^[a-z][a-z0-9]{2,19}$` (wegen `digistore24`). Kein Code prüfte das alte Muster (nur Vertragstext); die Archiv-Metadaten der App erlauben Ziffern schon.
3. **Opt-in als gespeicherte Bestätigung je Plattform** (nicht je Anfrage): wie `ku_13b_hinweis_bestaetigt`. Gilt für alle Aktionen außer `einstellungen`, auch `nachtrag`, `auszahlung_bank`, `monat_vollstaendig`, `zurueckziehen`. **Kein Widerruf** in dieser Version.
4. **Buchen mit Opt-in ist erlaubt**, nicht nur Vorschau (Auftrag: "nur mit ausdrücklichem Opt-in ... angenommen"). Ob für `kopf_quelle` `dritt` und `vermutet` (SumUp, Digistore24) trotzdem nur die Vorschau gelten soll, ist **offen (Frage O29)**; die Oberfläche soll beides tragen.
5. **Stripe und PayPal gelten im Worker als `geprueft`** (ihre Schalter sind die Freigabe), obwohl die App sie weiter als `ungeprueft: true` (ohne `pruefstufe`) markiert. Das ist **absichtlich nicht angeglichen**, weil es das v5-Verhalten ändern würde (Auftrag). Offen als **O28** (Entscheidung vor dem ersten Deploy: Opt-in auch für sie?).
6. **Protokoll `vertrag_version`:** 5 für Stripe/PayPal (unverändert), 6 nur für die fünf. Grund: byte-gleiche Rückfallprotokolle. `PLAN_VERTRAG_VERSION` steht auf 6 (schreibt nichts).
7. **Kennzeichnung steht in `bericht` (signiert)**, nicht als Top-Level-Feld des Belegs: Die Firestore-Regeln der App werden nicht angefasst, das Feld ist nicht vom Client schreibbar, und die Signatur deckt es ab.
8. **Anbieterland nicht erfunden** (siehe Kurzfassung). Das schränkt die Steuerart `RC_13B_EU` für die fünf ein; die Alternativen (`STEUERFREI_LAUT_ANBIETER`, `DE_UST_AUSGEWIESEN`, `UNKLAR`) bleiben möglich und werden vom Nutzer bestätigt wie bisher.

## 4. Tests

### Neu und angepasst

- Worker `test/integr-v6-profile.test.mjs`, 22 Tests: Vertragsdatei (Version, Prüfsumme, Abschnitte), Datenblock gleich Worker-Daten, Block 4.2 unverändert, App-Gleichlauf (bytegleich, `PROFILE_5` und Positivlisten gegen Tabelle), Prüfspalten-Tabelle des Plans gleich Daten (alle sieben Profile), Schalter, Form (Freigabe, Prüfstufe/Kopfherkunft Pflicht und Wiederholung, Stripe/PayPal v5, Zusatzspalten, `einstellungen`), Endpunkt (Schalter aus, kein Opt-in für alle sechs Aktionen, Fassung/Zeitpunkt/Plattform der Bestätigung, Speichern und Audit, Vorschau- und Buchungsantwort, Belegkennzeichnung, Protokoll, Stripe unverändert, `ANBIETER_LAND_FEHLT`), Steuerspalten (Plan und Endpunkt), Regeln und Profilversion, `aktuelleProfilVersion`.
- App `scripts/test-plattformbericht-v6.mjs`, 9 Tests.
- Angepasste bestehende Prüfungen (Version 5 auf 6 beziehungsweise vierter Schaltername): Worker 3 Tests (davon 2 im Roten Stand rot), App 2 Dateien. **Nichts abgeschwächt.**

### Vorher rot (Tests zuerst) gegen neu rot

| Stand | Ergebnis |
|---|---|
| Worker `3275790` (Platzhalterdatei statt Code) | `integr-v6-profile`: 21 Tests damals, **20 rot, 1 grün** (der eine grüne vergleicht die Prüfspalten für nur zwei Profile und war mit leeren Daten trivial); angepasste `PLAN_VERTRAG_VERSION`- und Schalter-Tests: 2 rot (gemessen an `integr-s3-plan-v4` und `integr-s3-b9-schalter`; `integr-s3-plan-mutanten` nicht einzeln gemessen) |
| App `b1a7b93` (Platzhalter) | `test-plattformbericht-v6`: 9 Tests, **7 rot, 2 grün** (beide trivial: Standardlisten, Gleichlauf ohne Vertragsänderung); `negativliste` 28 grün und 1 rot, `positivliste` 26 grün und 1 rot (Versionsprüfung) |
| Beide Repos, grüne Commits | alle grün (Zahlen unten); **neu rot durch die Änderung: keine** |
| Vorher rot (bestehend, vor Paket 5b) | keine; Ausgangslauf Worker 1952/1952, 149/149, 18 ok (eigener Lauf am Stand `d1209e6`), App alle Dateien Exit 0 |

### Läufe (Stand `3d30199` Worker, `5a34c5a` App; Systemzeit Europe/Berlin, 30.11.2026)

| Lauf | Ergebnis |
|---|---|
| Worker `npm test`, Lauf 1 (vor dem 22. Test, mit 21) | 1973 von 1973 grün, Zeitraum-Lauf 149 von 149, `test-skripte` 18 ok |
| Worker `npm test`, **zweiter kompletter Lauf** | **1974 von 1974 grün** (1952 + 22 neue), Zeitraum 149 von 149, `scripts/test-skripte.mjs` 18 ok, 0 fehlgeschlagen, 0 übersprungen |
| `scripts/test-skripte.mjs` einzeln | 18 ok |
| `node scripts/deploy-check.mjs` | "deploy-check OK: Paritätswächter und npm test grün." |
| `node test-integrationen-lokal.mjs` | 86 bestanden, 0 fehlgeschlagen |
| Rückfalltests der Stripe-/PayPal-Importe | `integr-2b2-rueckfall`, `integr-2b2-rueckfall-formen` (Golden unverändert), `integr-s3-b9-buchen`, `integr-s3-plan-*` grün (im Gesamtlauf) |
| **Differenzlauf Stripe/PayPal** (Skript, nicht eingecheckt) | Gleiche 7 Szenarien (Stripe Vorschau, Buchen mit RC und Kleinbetrag, PayPal Buchen, PayPal `ZUSATZBETRAG`, PayPal RC mit Anbieterland, Stripe `einstellungen`) gegen den Endpunkt vor (`d1209e6`) und nach den Änderungen: Antwort und **alle** Firestore-Dokumente byte-gleich |
| App `test-plattformbericht-*` | b7 26, be 15, betrag 15, fixtures 43, hash 6, lesen 65, negativliste 29, positivliste 27, profile5 25, **v6 9**, zeit 16, zip 53 (alle grün); indexes 6 grün; rules 6 grün, 17 übersprungen; storage 1 grün, 4 übersprungen (laut Ausgabe: kein Storage-Emulator erreichbar, nur statisch geprüft, wie im Ausgangsstand); dazu `test-2b2-app-av-korrektur` 16, `test-zuv-g5` 13 grün |
| Gleichlaufwächter | Worker: `integr-s3-b9-form` (Blöcke 4.2/4.3 gleich Daten), `integr-s3-plan-v4` (Plan-Version gleich Vertragskopf), neu `integr-v6-profile` (Block 4.9, App-Kopie bytegleich, Prüfsumme); App: `positivliste`, `negativliste` (Vertragsversion, Prüfsumme, Blöcke), neu `v6`. Alle grün |

### Mutationsdenken

- **Worker, 33 Mutanten von Hand** (Skript, nicht eingecheckt) gegen `integr-v6-profile`, `integr-s3-b9-schalter`, `integr-s3-plan-v4`: Prüfstufe/Kopfherkunft/Profilversion nicht verglichen, Freigabe immer an, Stripe darf `ungeprueft` oder `kopf_quelle` senden, Zusatzliste ohne Freigabe, Opt-in `false` oder für Stripe erlaubt, Fassung nicht aus der Liste, Opt-in-Prüfung aus oder ohne Zeitpunkt oder mit falschem Statusdokument, Kennzeichnung im Beleg ganz oder teilweise weg, Antwort ohne Prüfstufe, Protokoll immer v5 oder ohne Prüfstufe, Prüfspalten der fünf im Plan fehlen, `ANBIETER_LAND_FEHLT` weg, Hinweis weg, Namen weg, `vat` oder `tip amount` aus den Daten, SumUp-Kopfherkunft oder Mollie-Stufe verändert, Opt-in nicht gespeichert, Schalter nicht in `FEATURES_BERICHT`, Plan-Version 5. **32 getötet** (im Endlauf bestätigt), einer ist äquivalent. Zuerst überlebten zwei: Profilversion nicht verglichen (danach Test ergänzt und erneut gelaufen: getötet) und der Regelweg mit der Profilversion des Stripe-Profils (**äquivalenter Mutant**: beide Versionen sind 1; der Test `aktuelleProfilVersion` hält die Funktion fest, die Verwendung ist nicht unterscheidbar, solange alle Versionen 1 sind).
- **App, 13 Mutanten** gegen `v6` und `profile5`: `anfrageKopf` ohne Felder, Stripe mit Prüfstufe geduldet (zuerst überlebt, Test ergänzt), Fassung, Opt-in nie nötig, Marke in Ablehnungen weg oder auch für Stripe, Tabelle und Positivliste verändert, `ungeprueft` immer falsch: **alle getötet**.
- Der bestehende Plan-Mutationstest (`integr-s3-plan-mutanten`) läuft im Gesamtlauf grün.

## 5. Kundenwirkung

**Heute keine**: Alles hängt an `bericht_import_ungeprueft` (Standard aus); die App-Oberfläche ist nicht gebaut, die Parser-Dateien und der Schalter sind in der App nicht eingebunden (`sw.js`, Lader). Nichts deployt.

Bei späterem Einschalten für ein Konto: Dieses Konto kann Berichte der fünf Plattformen importieren, wenn es den Hinweis bestätigt hat. Jede Buchung ist dann als "zu prüfen" gekennzeichnet; Zeilen mit Steuer oder Trinkgeld bleiben unter "Prüfen"; die Gebühr nach § 13b ist für diese Plattformen nicht buchbar. Stripe- und PayPal-Konten merken nichts (Differenzlauf).

## 6. Was NICHT geprüft ist

- Kein Browser, keine Oberfläche, kein Aufruf des Workers aus der App, kein echtes Firestore, kein Deploy, keine Berichtsdatei einer der fünf Plattformen (alle Prüfwerte erfunden). Die Profile sind weiter nur aus Dokumentation gebaut (Bericht Paket 5, Abschnitt 8).
- **Die Texte** (Opt-in, Meldungen, UI-Vorschläge) sind nicht juristisch gelesen; die Datenschutzerklärung und der AVV-Anhang nennen die fünf Anbieter nicht (B18).
- Die Einbindung in die App (Lader `regel/loader.js`, `sw.js`, Paritätstest `test-eb-loader.mjs`, Ausnahmeliste `test-zuv-g5.mjs` AZ M3) ist **nicht** angefasst; dort kennt die App weder `bericht_import` noch die Parser-Dateien (am 30.11.2026 geprüft).
- Keine Prüfung in anderen Zeitzonen als Europe/Berlin; keine Lastprüfung; keine Prüfung gleichzeitiger Bestätigung und Import (der Worker liest die Bestätigung je Aufruf neu, ein Wettlauf ist nicht getestet).
- Der Opus-Review vor einer Kundenwirkung (Regel von Jona: jede Kundenwirkung braucht frischen Opus-Review vor Deploy) ist **nicht** erfolgt und für dieses Paket noch nötig, bevor der Schalter für ein Konto an geht.
- `test-eb-loader`, `rollout-vorpruefung` und die übrigen App-Tests außerhalb der `plattformbericht`-Gruppe habe ich nicht neu gelaufen (Dateien nicht berührt außer `plattformbericht.js`).
- Äquivalenter Mutant (Profilversion der Regeln) nicht unterscheidbar, solange alle Profilversionen 1 sind.

## 7. Offene Zweifel

1. **O28 (Stripe/PayPal-Prüfstufe)**: Die App sagt "ungeprüft", der Worker "geprüft". Ein Konto mit Stripe bekommt heute kein Opt-in verlangt. Wenn das nicht gewollt ist, ist das eine Entscheidung vor dem ersten Deploy und ändert das v5-Verhalten.
2. **O29 (Buchen bei `dritt`/`vermutet`)**: SumUp-Köpfe stammen aus einer Suchmaschinen-Zusammenfassung, Digistore24-Köpfe sind erfunden. Der Worker erlaubt Buchen mit Opt-in; sicherer wäre nur Vorschau, bis eine echte Datei vorliegt. Die Köpfe schützen dort nur durch Ablehnung unpassender Dateien (`KEIN_BERICHT`), nicht durch Richtigkeit.
3. **Kein Widerruf des Opt-ins** und keine Pflicht zur erneuten Bestätigung bei neuer Fassung (alte Fassungen bleiben gültig, solange sie in der Liste stehen). Beides ist bewusst einfach gehalten.
4. **Schalter später aus:** Danach lehnt der Worker alle Aktionen für die fünf mit `FORM`/`plattform` ab, auch `nachtrag` und `zurueckziehen` für schon gebuchte Importe. Fail-closed, aber die gebuchten Belege bleiben.
5. **Die Kennzeichnung "zu prüfen" hat keine Wirkung auf Steuer oder Export**; sie ist nur ein Merker. Ob Prüfer-CSV und DATEV-Export sie zeigen sollen, ist offen (nicht gebaut, nicht angefasst).
6. **`kopf_quelle` ist eine Behauptung des Profilbaus** (Paket 5), keine Prüfung durch den Worker; er hält sie nur als Daten und lässt den Client sie wiederholen.
7. **Wiederverkäufer (Digistore24, CopeCart):** Der Beleg ist die Gutschrift der Plattform; ein Import des Berichts neben der Gutschrift kann doppelt erfassen. Die Oberfläche muss das erklären (UI-Dokument), der Worker prüft es nicht.
8. **Mollie:** alle Erstattungen und Rückbuchungen stehen unter `OBJEKT_REF_FEHLT` (keine Zahlungsverknüpfung in der Datei); Shopify-`ref` aus Zeit, Typ, Bestellung, Beträgen: gleiche Zeilen werden zu einer Dublette (Bericht Paket 5, Abschnitt 9).


## 10. Fixrunde nach der Opus-Gegenlesung (30.11.2026)

Commits Worker `ef`-Reihe: Tests rot, dann Code `631ce74`; App: Tests rot, dann Code (siehe `git log`). Nichts deployt, nichts gepusht. Der Vertrag (Abschnitte 4.9, 7.1, 19) trägt die Fixrunde und liegt weiter bytegleich in beiden Repos.

**Muss**
- **M1 Doppelerfassung.** Ursache bestätigt: alle fünf Profile hatten `bezug: []`, Weg 1 der Deckung griff nie, der Altbestand-Weg schloss Belege mit `plattform_ref` aus. Behoben: Mollie `bezug_ref` = Zahlungs-ID `tr_…` (nur Zahlungszeilen; gleich dem Webhook-Ref `mollie:<payment.id>`, gegen `worker.js` gelesen). Für alle fünf: Rückfall im Worker: Gibt es am Tag einen Beleg derselben Plattform mit `plattform_ref` (nicht aus `plattformbericht_*`) oder ist der Webhook verbunden (`webhook_secrets/{plattform}.enabled`), ist die Zeile `moeglicherweise_gedeckt` (Prüfen), nie ein zweiter Einnahmebeleg. Für Shopify (numerische `payload.id` gegen Bestellnummer), Digistore24 (`order_id`, im Bericht unbelegt), CopeCart (`order_id` des Webhooks gegen die Spalte `order id`: ein Abgleich über `bezug` wäre möglich, ist aber ohne echte Datei nicht belegt, daher nur der Rückfall) und SumUp (`transaction_id`/`transaction_code`) ist das das Sicherste ohne echte Datei. **Folge:** Bei verbundenem Webhook stehen alle Zeilen der fünf Profile unter Prüfen; das ist gewollt vorsichtig. Test je Plattform (Webhook-Beleg vorhanden, Berichtszeile gleich: kein zweiter Beleg), dazu Gegenproben (Kontrolle bucht, fremde Plattform und eigene Bericht-Belege zählen nicht, Stripe/PayPal unverändert).
- **M2 Wiederverkäufer.** Datenfeld `wiederverkaeufer` im Worker und im Vertrag; Regeln mit Ziel `verkauf`/`erstattung` für Digistore24 und CopeCart sind `FORM` (`regeln_setzen`). Zusammen mit O29 werden dort nie Belege gebildet. Defensive Plan-Prüfung (Regeln, die schon gespeichert wären): nicht gebaut, solange `buchen` für diese Profile gesperrt ist.
- **M3 Fremddateien (App).** Probe bestätigt und behoben: Das Digistore24-Profil hat Ausschlussspalten (`fee`, `net`, `gross`, `type`, `tax`, `vat`, `commission` u. a.); eine Datei mit einer davon wird nicht als Digistore24 gelesen (`KEIN_BERICHT`). Die Probe (Transaction ID, Date, Product, Customer Email, Amount, Currency, Fee, Net) ergibt jetzt `KEIN_BERICHT`; Gegenprobe für CopeCart, SumUp, Shopify, Mollie ohne Treffer. **`mind` wurde nicht erhöht:** Das Digistore24-Profil hat nur vier erfundene Rollenspalten (`mind 5` zählt `amount` doppelt); jedes höhere `mind` machte es unlesbar. **Der Satz "Kopf passt nicht: KEIN_BERICHT, nie falsch gelesen" gilt damit nur eingeschränkt:** Eine fremde Datei mit genau den Spalten Transaction ID, Date, Currency, Amount (und beliebigen weiteren, die nicht in der Ausschlussliste stehen) wird weiter als Digistore24 gelesen. Das Risiko trägt `nur_vorschau` (kein Buchen) und die Kennzeichnung `vermutet`; es ist kein Beleg gegen Fehllesung.

**Soll**
- **S1:** Gleiche Zeilen mit selbst gebildeter `ref` (Shopify, Mollie ohne ID) werden nicht mehr entdoppelt, sondern alle `ZEILE_MEHRDEUTIG`; echte IDs (Mollie `tr_`) bleiben Dubletten. Folge: ein erneut hochgeladener, überlappender Shopify-Export zeigt gleiche Zeilen als mehrdeutig statt still als Dublette (Prüfen statt Verlust).
- **S2 Mollie-Quelle:** Doku selbst erneut gelesen (https://docs.mollie.com/docs/settlement-report, 30.11.2026): Die Beispielzeile "Withheld fees" hat die ID `re_xxxxxxxxx`, Payment method leer, Amount -2.88, Settlement amount -2.09; die Seite sagt **nicht**, dass der Export abweichen könne (Satz gestrichen); sie nennt Köpfe niederländisch für NL. Profil angepasst: Gebührenart ohne ID entfällt (eine Zeile ohne ID ist `ART_UNBEKANNT`), die Doku-Gebührenzeile fällt über die Summenprobe nach `lokal_pruefen` und blockiert den Tag; Einstufung `teils_offiziell` (Worker, App, Vertrag, UI-Doku). Die Platzhalter-Daten (`yyyy-mm-dd hh-mm-ss`) bleiben unbelegt.
- **S3:** `nachtrag` und `zurueckziehen` mit vorhandenem Protokoll derselben Plattform hängen weder am Schalter noch am Opt-in (Test: Schalter aus/an, mit/ohne Opt-in, ohne Protokoll und fremdes Protokoll bleiben gesperrt). `bericht_import` selbst bleibt Voraussetzung.
- **S4:** UI-Doku ehrlich: "zu prüfen" bleibt dauerhaft, kein Weg zu "geprüft".

**Entscheidungen**
- **O29 umgesetzt:** `buchen` ist für SumUp, Digistore24 und CopeCart 403 `NUR_VORSCHAU` (Worker erzwingt, Test); Shopify und Mollie buchen weiter mit Opt-in. Reihenfolge: Opt-in vor `NUR_VORSCHAU`.
- **O28 festgehalten:** Stripe/PayPal bekommen **kein** Opt-in. **Feste Bedingung:** Browser-Gate B20 mit echter Datei vor dem Einschalten von `bericht_import` und `bericht_import_paypal`; danach wird die App-Marke `ungeprueft` für beide entfernt (jetzt nicht geändert).

**Nits:** Storno-Gegenbelege erben `pruefstufe`/`zu_pruefen` des Originals (Test über die Test-Tür). UI-Doku nennt das Lader-Risiko (fehlender Name = an) und das Drehbuch (Name ausdrücklich auf `aus`, Lader `STANDARD_AUS`).

**Mutationsproben der Fixrunde (von Hand):** Worker 18 Mutanten, 17 getötet, 1 äquivalent (korrekturFrei-Suche auch für `vorschau`: `vorschau` hat kein `import_id`); App 12 Mutanten, 11 getötet, 1 äquivalent (`some` statt `every` bei der Mischgruppe, die es nicht gibt).

**Nicht geprüft (zusätzlich):** Die Deckung gegen echte Webhook-Belege (nur Nachbildung), der CopeCart-Abgleich über `order id`, das tatsächliche Aussehen der Mollie- und Shopify-Zeilen, die Dublettenrate echter Dateien (S1 kann bei überlappenden Exporten zu vielen Mehrdeutigkeiten führen).

**Läufe der Fixrunde** (Worker `631ce74`, App-Code-Commit der Fixrunde; Europe/Berlin): Worker `npm test` zweimal komplett: **1986 von 1986 grün** (1974 plus 12 neue in `integr-v6-fix`), Zeitraum-Lauf 149 von 149, `test-skripte` 18 ok; `deploy-check` OK; `test-integrationen-lokal` 86 bestanden; Differenzlauf Stripe/PayPal (7 Szenarien) weiter byte-gleich. App zweimal: alle 18 Testdateien Exit 0; `v6-fix` 10 (neu), `v6` 9, `profile5` 25 (4 Erwartungen an die Fixrunde angepasst: Mollie-Gebühr ohne ID, Dublette Shopify, Quelle Mollie, Gebührenart), übrige unverändert (`b7` 26, `be` 15, `lesen` 65, `fixtures` 43, `negativliste` 29, `positivliste` 27, `zip` 53, `zeit` 16, `hash` 6, `betrag` 15).
**Vorher rot (Fixrunde, Tests zuerst):** Worker `integr-v6-fix`: 9 von 12 rot (3 grün: Kontrolle, Stripe-Rückfall, Stripe unverändert); App `v6-fix`: 9 von 10 rot (grün: die Summenprobe der Doku-Gebührenzeile, die schon vorher griff); angepasste `profile5`-Erwartungen rot bis zum Code. Neu rot durch die Änderung: keine.
