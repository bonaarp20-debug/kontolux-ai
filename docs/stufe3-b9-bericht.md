# ZWISCHENBERICHT, Stand für den Neustart (29.11.2026, Code-Commit 0a4311b)

Alle Aktionen sind gebaut und getestet; es fehlen nur die Abschlussläufe und der Feinschliff (unten). Arbeitsbaum sauber, nichts offen, kein Patch nötig.

**Testzahlen letzter grüner Stand:** `node --test test/*.test.mjs` 1939 von 1939 grün (mit um 3 Stunden zurückgesetzter Uhr, weil `integr-2b2-rueckfall*` zwischen 00:00 und 01:00 MEZ wegen UTC-Maske rot sind, auch ohne B9). Auf der sauberen `git archive`-Kopie (Stand vor den letzten kleinen Commits): Zeitraum-Lauf 149/149, Testskripte 18 ok, `test-integrationen-lokal.mjs` 86 bestanden (auch `TZ=UTC`); `wrangler deploy --dry-run` bündelt fehlerfrei.

**Fertig:** vorschau, buchen, nachtrag, auszahlung_bank, monat_vollstaendig, zurueckziehen (mit Einschränkung, Befund 1), einstellungen; Schalter, Pilotlisten, Archiv-/Lösch-/Export-/Aufbewahrungslisten, Prüfer-Ordner, Signaturprüfung, Erinnerungslauf kontoweit, PLAN_VERTRAG_VERSION 5.
**Begonnen:** nichts Halbfertiges.
**Fehlt (Restaufwand ca. 3 Teilschritte, rund 2 bis 3 Stunden):** (a) Abschlussläufe nach 01:00 MEZ auf sauberer `git archive HEAD`-Kopie inkl. `deploy-check` (Nachbar `Kontolux`) und Zahlen in Abschnitt 8 eintragen; (b) Antworten auf die Fragen 1 bis 13 einarbeiten (v. a. Storno-Kern, Frage 1); (c) optional `audit_log`-Eintrag (Frage 7) und Archiv-Prüfsumme (Frage 11).
**Nächste drei Schritte:** 1. `npm test`, Zeitraum-Lauf, Testskripte, `test-integrationen-lokal` (auch TZ=UTC), `deploy-check` auf sauberer Kopie nach 01:00 MEZ; 2. Zahlen in Abschnitt 8 eintragen, committen; 3. Entscheidung Jona zu Befund 1 (Kern-Storno für § 13b) einholen.

---

# Stufe 3, B9: Worker-Endpunkt POST /plattformbericht, Tagesbewegung, Schalter, Listen (S9, S10, S13 Worker-Teil, S18)

Stand 29.11.2026, Zweig `integrationen` im Worker-Worktree (`/Users/jona/Desktop/integr-wt/KontoluxWorker`). Maßstab ist der Datenvertrag Version 5 (`docs/plattformbericht-vertrag.md`, Commit `124cf7a`, **nicht geändert**). Nichts deployt, gepusht oder getaggt. `steuerkern/`, `wrangler.toml`, `firestore.rules` und `config/features` sind unverändert. Das ist keine Steuer- oder Rechtsberatung.

## 1. Was gebaut ist (ehrlicher Stand)

| Bereich | Stand |
|---|---|
| (1) Endpunkt `POST /plattformbericht`, Aktionen `vorschau` und `buchen` | **fertig**, mit Tests (Abschnitt 4) |
| Aktionen `nachtrag`, `zurueckziehen`, `auszahlung_bank`, `monat_vollstaendig` | **fertig**; `zurueckziehen` mit einer vom Vertrag abweichenden Einschränkung (Abschnitt 3, Befund 1) |
| (2) Aktion `einstellungen` (kontoweite Einwilligung, Plattformfelder, Regeln) und Erinnerungslauf auf `_konto` | **fertig**; Opus-Gegenlesung des Wegs der Einwilligung steht aus (Pflicht vor dem Einschalten) |
| (3) Storno-Gegenbeleg, Echtheitsprüfung der Storno-Belege (BD-M1) | **fertig**; die Firestore-Regel für den Präfix ist Auftrag an die App (Abschnitt 6) |
| (4) HMAC-Signatur (`berichtBelegPruefen` mit echter Prüfung), `plattformberichte` im Prüferzugriff | **fertig** |
| (5) Schalter `bericht_import`, `bericht_import_paypal`, `bericht_erinnerung`, Pilotkonten, Archiv-/Lösch-/Export-/Aufbewahrungslisten, Wächtertests | **fertig**; Pilotkonten gehen über eine eigene Namensliste (Abschnitt 3, Nr. 4) |
| (6) `PLAN_VERTRAG_VERSION` 5 und die Liste "Code-Nachzug für B6/B9" | **fertig** (Abschnitt 5) |
| (7) Antwortcodes, Größen, Idempotenz, Konflikte, Festschreibung, Budget U, Logs, Audit | **fertig** (Abschnitt 2) |
| **Nicht gebaut** | Prüfer-CSV und Datenexport-Anzeige (B15); App-Seite (B12, B14); `audit_log`-Eintrag mit `fingerabdruck` (Vertrag 10.1, letzter Satz, Frage 7); Mutationstests des Endpunkts im Stil von B6 (nur 15 Stichproben, Abschnitt 4); Vergleich der Archiv-Prüfsumme über Storage-Metadaten (AZ-Hinweis, Frage 13) |

## 2. Änderung je Datei und Aktion

Neue Dateien in `regel/`:

- `plattformbericht.js`: Router des Endpunkts, Prüfreihenfolge, Kontext lesen, Deckung, Planlauf mit zweitem Lauf, `vorschau`, `buchen`, Archivprüfung.
- `plattformbericht-aktionen.js`: `nachtrag`, `zurueckziehen`, `auszahlung_bank`, `monat_vollstaendig`, `einstellungen`.
- `plattformbericht-form.js`: Formprüfung (reine Funktionen): Positivliste der Felder je Aktion und Zeile rekursiv, Zusatzspalten gegen die Positivliste des Profils, Typen, Wertfilter, IBAN-Prüfziffer, Tabelle der Währungen ohne 2 Stellen, sieben Parser-Codes, `summen_app`, `spalten`.
- `plattformbericht-daten.js`: Tagesindex mit Fortsetzungsdokumenten, Festschreibung eines Tages, Tagesbewegung, Protokoll, Auszahlungsstatus.
- `plattformbericht-signatur.js`: HMAC für Pakete und Belege.
- `plattformbericht-positivliste-daten.js`, `plattformbericht-negativliste-daten.js`: Kopien der App-Daten (Tiefenvergleich mit den JSON-Blöcken des Vertrags im Test).

Geänderte Dateien: `worker.js` (Import, `protectedPaths`, `UID_LIMITS` 1.000 je 10 Minuten als technische Bremse, E-Mail-Pflicht mit Ausnahme `einstellungen`, Route, `storageMeta`, `PRUEFER_DATEI_ORDNER`, `ARCHIV_LOESCHEN_COLLECTIONS`, Speicher-Umzug überspringt die sechs Sammlungen), `regel/gemeinsam.js` (Schalter, Pilotnamen, `AGB_MINDESTFASSUNG_BERICHT = null`), `regel/archiv.js`, `regel/loeschlaeufe.js`, `regel/admin-features.js`, `regel/audit.js` (acht Audit-Aktionen), `regel/beleg-echtheit.js` (`stornoBelegPruefen`), `regel/plattformbericht-plan.js` (`PLAN_VERTRAG_VERSION` 5, `belegIdBilden` exportiert), `regel/plattformbericht-erinnerung.js` (kontoweit).

### Prüfreihenfolge (Vertrag 7.1)

1. Grundprüfung (Größe höchstens 1.500.000 Zeichen, `anfrage_id`). 2. Schalter `bericht_import` (Wire: 503 `VORUEBERGEHEND_ABGESCHALTET`, `grund FEATURE_AUS`); für `vorschau` und `buchen` mit PayPal zusätzlich `bericht_import_paypal`, sonst 403 `PAYPAL_NUR_LESEN`. 3. Steuerprofil bereit (403 `PROFIL_FEHLT`). 4. AGB-Mindestfassung (403 `AGB_FASSUNG`), **fail-closed**: ohne gesetzte Konstante oder zu alte Zustimmung schaltet nichts frei. 5. Aktion bekannt, Positivliste, Formprüfung je Zeile (dazu `WAEHRUNG_STELLEN` aus der Tabelle). Danach: Kern an und Signaturschlüssel (nur schreibende Aktionen), Kontext lesen, Festschreibung, Budget U, Plan, ein `:commit`, bei Konflikt höchstens 3 Wiederholungen, dann 409 `KONFLIKT`.

### vorschau

Schreibt nichts. Liefert die Felder aus 7.2 (`zeilen`, `klassen`, `deckung`, `belege_geplant`, `gebuehren_offen` mit Zusatzfeld `grund` bei `KU_13B_GOLDENTEST_OFFEN`, `gebuehr_erwartet`, `hinweise` unverändert und vollständig, `pruefen`, `regeln_angewandt`, `auszahlungen`, `summenprobe`, `paket_vorschau`). Ein festgeschriebener Tag ist kein Fehler (`buchbar: false`, `grund_offen: 'FESTGESCHRIEBEN'`).

### buchen

- **Deckung gebündelt** (nie je Zeile, höchstens 30 Werte je `in`, 6 gleichzeitig): Verkauf über `plattform_ref` (Weg 1), Tagesindex mit Paket `herkunft: 'webhook'` (Weg 2), Altbestand ohne `plattform_ref` über Tag und Betrag oder `pi_…` im Buchungstext, höchstens 10 Seiten, Ergebnis nur "möglicherweise gedeckt" (Weg 3, eigene Bericht-Belege und gelöschte zählen nicht); Erstattung und Rückbuchung über `objekt_ref` (E1) und `ursprung_id` (E1b); Gebühren über `stripe_fee_<ref>` (Weg G, höchstens 50 je Anfrage).
- **Planlauf** nach 7.8: `deckungBenoetigt`, Deckung und Altbestand lesen, `planBilden`, für jeden Korrekturbeleg `originalFinden` mit der **Webhook-Quelle** (`stripe_webhook`, `paypal_webhook`) und `korrekturBauen`, bei einem Grund **zweiter Planlauf** (Zeile `KORREKTUR_<GRUND>`, Beleg entfällt). Ein Test erzwingt den zweiten Lauf (ohne Original buchte der erste Plan den Beleg).
- **Ein Commit je Tag:** Pakete (`exists=false`, HMAC `sig`), Tagesindex (`updateTime`, Fortsetzungsdokumente `_2` ab 8.000 Einträgen, `pakete[]` im Basisdokument), Belege (`exists=false`, `gesperrt: true`, `gesperrt_durch: ['plattformbericht']`, `bericht_sig`, Steuerteil über `v2Entscheiden` mit Kern-Eingabe `kern.netto_cent` oder `kern.brutto_cent` und `gegenpartei.land` unverändert aus dem Plan, Drift-Wächter vor dem Schreiben), Tagesbewegung (Inkremente auf `tagesdaten/{tag}.einnahmen` und `profil/settings.ausgabe_<tag>`, je Beleg `tagesbuchungen/tb_<beleg_id>` mit `exists=false`; eine vorhandene Tagesbeschreibung bleibt, sonst "Stripe Berichtsimport"), Auszahlungsdatensätze (erster `betrag_cent` gilt, sonst 409 `SUMME_ABWEICHUNG` mit `feld: 'auszahlungen'`), Protokoll (`vertrag_version 5`, `spalten`, `zusatz_version`, `werte_nachgefiltert`, `original_archiv_bestaetigt_am` bei `selbst`), Audit (nur IDs, Tage, Zähler), Belegzähler (`anzahl` und `zeilen`, nur Messung).
- **Idempotenz:** zweiter Import bucht nichts (`nichts_zu_buchen`, `grund: 'IMPORT_SCHON_GEBUCHT'`); eine Wiederholung desselben Commits scheitert an den Vorbedingungen (Test); ein vorhandener Beleg gleicher ID (zum Beispiel nach `zurueckziehen`) ergibt 409 `BELEG_VORHANDEN`.
- **Festschreibung:** 409 `FESTGESCHRIEBEN` nur für diesen Tag (Zusatzfelder `zeitraum`, `weg`, `wege` auf oberster Ebene); `tage_ausnehmen` nur für festgeschriebene Tage, sonst `FORM`; zusätzlich Sperre über `wirkPerioden` jedes gebauten Belegs.
- **Archiv:** `kontolux` verlangt `archiv_sha256` und `archiv_pfad` (`users/<uid>/plattformberichte/<import_id>.zip`), `modus` gleich Einstellung, ein Storage-Metadaten-GET prüft Existenz und Größe (`grund`: `keine_wahl`, `modus_abweichend`, `pfad`, `nicht_gefunden`, `groesse_abweichend`).
- **Kleinunternehmer:** `ku_13b_goldentest_gruen` = Build-Konstante B3 (grün) **und** `rc_eingang` an **und** `voranmeldung_verlauf` im Steuerprofil; sonst `KU_13B_GOLDENTEST_OFFEN` (`grund` `zeitraum_offen` oder `goldentest_rot`). Reihenfolge der Gründe wie im Plan (Steuerart weicht ab, `RC_EINGANG_AUS`, KU).
- **Abstand:** mindestens 1 Sekunde zum letzten Commit auf `profil/settings`, berechnet aus der `updateTime` des gelesenen Dokuments (`deps.warte`).

### nachtrag, zurueckziehen, auszahlung_bank, monat_vollstaendig

- **nachtrag:** liest die Zeile aus dem Paket (über den Index `o`), baut denselben Korrekturbeleg (gleiche ID wie in `buchen`), ein eigener Commit (Beleg, `tb_`, Index `o` wird `g`, Protokoll `nachtraege[]`, Audit, Zähler +1). Ohne auffindbares Original: nichts geschrieben, 400 `FORM` (`feld: 'z'`, `grund: 'KORREKTUR_<GRUND>'`).
- **zurueckziehen:** siehe Befund 1. Gegenbeleg `beleg_pbs_<sha256(uid|beleg_id|storno)[0:32]>`, `storno_von`, `storno_am`, Datum und Nummer `PBS-<Tag des Originals>-<ID[10:22]>`, `bericht.storno_von` und `bericht_sig`; Tagesbewegung gegengebucht (`tb_<storno_id>` mit negativem Betrag), Index-Einträge der Pakete dieses Imports entfernt, `zurueckgezogen_pakete[]`, `tage_zurueckgezogen[]`, Summe der Auszahlung zurückgenommen. Echtheit jedes Originals über `berichtBelegPruefen` mit echter Signaturprüfung.
- **auszahlung_bank:** Sperrdokument `plattformbank/{plattform}_{konto_ref}_{fingerabdruck}` (`exists=false`), Wiederholung derselben Zuordnung idempotent (kein Commit), sonst `BANK_BEREITS_ZUGEORDNET` mit `seite`.
- **monat_vollstaendig:** schreibt `monate.<monat>` im Statusdokument; verlangt bekannte Importe (404 `IMPORT_UNBEKANNT`), lückenlose Zeiträume über den Monat (`OFFENE_PUNKTE` mit `ZEITRAUM_NICHT_ABGEDECKT`) und keine offene `WIEDERGUTSCHRIFT` (Dokument-ID-Bereich der Tagesindizes, kein zusammengesetzter Index nötig), außer `offene_punkte_bestaetigt` (steht im Audit).

### einstellungen und Erinnerungslauf

Kontofelder (`erinnerung_mail`, `erinnerung_hinweis_version`, `erinnerung_hinweis_gesehen`) schreiben immer `plattformbericht_status/_konto`, auch ohne `plattform`. Zeitpunkte nur Server-Zeit (kein Zeitfeld in der Positivliste), `erinnerung_mail_zustimmung_am` nur beim Übergang auf `true` (zusammen mit der Fassung), erneutes `true` ändert nichts und schreibt nichts, Widerruf löscht den Zeitpunkt (Fassung und Merker bleiben), nur die feste Fassungsliste (`bericht-erinnerung-popup-v1`, `bericht-erinnerung-schalter-v1`, dieselbe Liste in `einwilligungVollstaendig`), `true` nur mit bestätigter Adresse (403 `EMAIL_NICHT_BESTAETIGT`, fail-closed bei unbekanntem Wert), "gesehen" schreibt nie eine Einwilligung, Audit `bericht_einwilligung` mit Weg und Stufe ohne Adresse. Plattformfelder: Archivwahl, KU-Hinweis, `konto_ref_liste`, Regeln (`regel_id` wird nachgerechnet, höchstens 300, fremde `profil_version` wird entfernt, Audit `bericht_regel` nur mit IDs).

Erinnerungslauf (`regel/plattformbericht-erinnerung.js`): liest `_konto`; Merker `erinnerung_<JJJJ-MM>_am` im Kontodokument; Kandidaten nur Kontodokumente; Plattformen der Mail sind die verbundenen (`webhook_secrets.enabled`) aus `stripe`, `paypal`, deren Vormonat nicht `vollstaendig` ist; der Abmeldelink schreibt das Kontodokument (Audit `{ weg: 'link', konten: 1 }`).

## 3. Befunde, Abweichungen, Fragen (nicht geraten: vorsichtige Variante)

1. **BEFUND (wichtig): Storno-Gegenbeleg und Kern (Vertrag O9, "Kern-Nachbau").** Ich habe den Kern mit gespiegelten Belegen geprüft (Eingabe wie `kassenStornoEingabe`, ohne Kassenpräfix): Er hebt nur `E_INLAND_VORSTEUER` (DE_UST_AUSGEWIESEN) auf (Kz 66 negativ). `E_13B_EU_DL` (RC_13B_EU) und `E_INLAND_OHNE_VORSTEUER` (STEUERFREI_LAUT_ANBIETER) schließt er als Storno aus (`HN_NOCH_NICHT_UNTERSTUETZT`, `rc_korrektur` bzw. `korrektur`); UNBEKANNT hat nie eine Summenwirkung (gespiegelt unschädlich). Ein Gegenbeleg für RC und "frei" würde also das Original nicht aufheben und Kz 46/47/83 und EÜR blieben als Zwischenwert stehen, ohne dass es auffiele. **Vorsichtige Variante gebaut:** `zurueckziehen` schreibt nur, wenn alle Belege des Tages `E_INLAND_VORSTEUER` oder `UNBEKANNT` sind; sonst 409 `NICHT_ZURUECKZIEHBAR` mit `grund: 'kern_kann_nicht_spiegeln'` und der Liste der Steuerfälle, nichts geschrieben. Für die Hauptfälle (Stripe-Gebühr als RC_13B_EU, PayPal-Standardgebühr, Erstattungen) ist `zurueckziehen` damit **derzeit nicht nutzbar**. **Frage an Jona:** Soll der Kern um Storno für § 13b und steuerfreie Eingangsbelege erweitert werden (Kern ändern; Regel "Kern -26 erst mit Release 1" und `steuerkern/` sind für B9 tabu), oder soll der Weg "Original manuell korrigieren" gelten? Bis dahin nicht einschalten, ohne dass die App den Fall erklärt.
2. **Signaturschlüssel und Format:** Secret `PLATTFORMBERICHT_HMAC_KEY` (mindestens 32 Zeichen, Rotation `_VERSION` und `_V<n>`), bewusst getrennt von `PLATTFORM_DATEN_HMAC_KEY`. `bericht_sig` ist ein Text `v<n>.<mac>` (damit `berichtBelegPruefen` ihn als Text findet), Nachricht `kontolux.plattformbericht.beleg.v<n>\nuid\nbeleg_id\nkanonisches JSON von bericht`; Pakete wie im Vertrag. Vertrag sagt "wie 10.2" ohne das Textformat: bitte bestätigen. Der Schlüssel ist nicht gesetzt (Gate).
3. **Widerruf ohne Hürden:** Ein reiner Widerruf (`erinnerung_mail: false`) hängt nie an Schalter, Profil, AGB oder bestätigter Adresse (der Vertrag nennt für `einstellungen` `FEATURE_AUS`, `AGB_FASSUNG`, `PROFIL_FEHLT`; B13 sagt, ein Widerruf dürfe nie vom Schalter abhängen). Bitte bestätigen.
4. **Pilotkonten:** `features_konten` wirkt für die drei Namen über eine eigene Liste (`FEATURES_KONTEN_NAMEN` = Kasse plus Bericht); `FEATURES_KASSE` blieb unberührt (die App prüft diese Liste auf Parität, `scripts/test-eb-loader.mjs`). `/admin/features` nimmt die Namen an. Die App-Seite (Lader) braucht die Namen bei B12.
5. **Aktion `nachtrag` ohne Original:** Der Vertrag nennt keinen Fehlercode dafür. Gebaut: 400 `FORM` (`feld: 'z'`) mit Zusatzfeld `grund: 'KORREKTUR_<GRUND>'`, die Zeile bleibt `o`.
6. **`KORREKTUR_KERN_AUS`:** Ist der Schalter `erstattung_korrektur` oder die Kern-Option `plattform_erstattung` aus, wird kein Korrekturbeleg gebaut, die Zeile steht unter Prüfen (Vertrag Abschnitt 12, Übereinstimmungen mit Y). `kurs_offen` ist unerreichbar (der Endpunkt übergibt `fremdErst = null`); `ERSTATTUNG_GRUENDE` blieb unverändert (Q23: nicht nötig, solange Fremdwährung "Prüfen" bleibt).
7. **`audit_log`-Eintrag mit `fingerabdruck`** (Vertrag 10.1, letzter Satz, "für den vorhandenen Dublettenweg") **nicht gebaut:** Felder und Leser sind im Vertrag nicht beschrieben. Bitte klären (nur die Audit-Kette `audit_v2` ist geschrieben).
8. **Tag zählt erst ohne wartende Zeile:** `tage_gebucht` enthält den Tag nur, wenn der Aufruf keine wartende Zeile (fehlende Bestätigung) hatte; sonst bleibt das Protokoll `teilweise`. Zusätzliches Protokollfeld `offene_rueckbuchungen[]`.
9. **`tagesbuchungen/tb_<storno_id>`** schreibt einen **negativen** Betrag (Gegenbuchung). Ob die App negative Tagesbuchungen richtig liest, ist zu prüfen (B12/B14).
10. **`auszahlung_bank`, Antwort `differenz_cent`** = Betrag der Bankzeile minus Betrag laut Datei (fehlt er: Summe des Berichts); der Status `bank_zugeordnet` verlangt zusätzlich `differenz_cent == 0` des Datensatzes.
11. **Archiv-Prüfsumme:** Der Worker prüft Existenz und Größe, nicht die Prüfsumme (AZ-Hinweis: `customMetadata.archiv_sha256`). Ob die App sie setzt, ist offen.
12. **Rückfalltests und die Zeit:** `test/integr-2b2-rueckfall*.test.mjs` maskieren "heute" mit dem UTC-Datum, der Worker rechnet Berlin; in der ersten Stunde nach Berliner Mitternacht (00:00 bis 01:00 MEZ) sind beide Tests rot, **unabhängig von B9** (am Stand vor B9 genauso; mit um 3 Stunden zurückgesetzter Uhr grün). Mit allen Schaltern aus ist das Verhalten byte-gleich zu `bee6c57` (die Läufe unten wurden nach 01:00 MEZ wiederholt).
13. **Budget:** Je Aufruf stehen 1.640 Unteranfragen im Schichtbudget (vier Versuche); die Vorabprüfung `U(Z, G, K) <= 400` je Versuch macht der Plan. Gemessen: 300 Zeilen brauchen weniger Anfragen als die Formel (Test). Echte Messung mit 2.000 Zeilen im Gate B20.

## 4. Tests, rot und grün

Tests zuerst (jeweils eigener Commit, rot), dann Code (grün). Neue Dateien in `test/`:

| Datei | Inhalt | Tests |
|---|---|---|
| `integr-s3-b9-form.test.mjs` | Daten gegen die Vertragsblöcke, IBAN, Wertfilter, Währungstabelle (Parität mit der App, 17.576 Codes), Zusatzspalten, Parser-Codes, alle Aktionen, Testpflicht 4.6 Nr. 4 und 8b | 21 |
| `integr-s3-b9-signatur.test.mjs` | HMAC (Orakel mit `node:crypto`), Rotation, fail-closed, `berichtBelegPruefen` echt, `stornoBelegPruefen` | 8 |
| `integr-s3-b9-schalter.test.mjs` | Schalter, Kern, Pilotkonten, Listen, Wächter, Prüfer-Ordner | 8 |
| `integr-s3-b9-buchen.test.mjs` | Reihenfolge, Schalter aus (byte-gleich, höchstens 2 Lesungen), `vorschau`, `buchen` in allen Zweigen, Wettlauf, Festschreibung, KU, Steuerarten, Archiv, Auszahlung, Erstattung (zweiter Planlauf), Rückbuchung, Index-Fortsetzung, Abstand, Logs, Router, Commit-Vorbedingungen | 39 |
| `integr-s3-b9-aktionen.test.mjs` | `nachtrag`, `zurueckziehen` (Kern-Nachbau), `auszahlung_bank`, `monat_vollstaendig` | 8 |
| `integr-s3-b9-einstellungen.test.mjs` | Einwilligung, Widerruf, Fassungen, Regeln | 10 |

Angepasst (begründet, nichts abgeschwächt): `test/integr-s3-erinnerung-*` (49 Tests, Helfer auf das Kontodokument umgestellt: Einwilligung und Merker in `_konto`), `test/regel-archiv.test.mjs` (sechs neue Sammlungen), `test/integr-2b2-ar-korrektur.test.mjs` (Storage-Ordner `plattformberichte` ist keine Sammlung), `test/integr-s3-plan-v4.test.mjs` und `integr-s3-plan-mutanten.test.mjs` (`PLAN_VERTRAG_VERSION` 5, Anker M51).

**Stichprobenmutanten** des Endpunkts (von Hand, 15): fehlendes `exists=false` an Paket, Beleg und Tagesbuchung, fehlende Vorbedingung am Index, Tag zählt trotz wartender Zeile, AGB-Prüfung umgedreht, E-Mail-Prüfung umgedreht, Widerruf löscht den Zeitpunkt nicht, `STORNO_SPIEGELBAR` erweitert, fehlende Festschreibungsprüfung im `nachtrag`, `originalFinden` mit der falschen Quelle: alle von mindestens einem Test erkannt (drei Mutanten wurden erst nach Nachbesserung der Tests getötet); die doppelte `SCHLUESSEL_FEHLT`-Prüfung ist äquivalent (die zweite Prüfung beim Signieren liefert dieselbe Antwort).

## 5. Liste "Code-Nachzug für B6/B9" (B5-Bericht, Korrektur nach BE und Vertrag v5)

- B6: `PLAN_VERTRAG_VERSION` 5 mit Test gegen die Vertragsdatei: **erledigt**; `stornoRechnungsnr` bekommt von `zurueckziehen` den `tag` (Datum des Originaltags): **erledigt**, getestet.
- B9 Formprüfung: Tabelle der Währungen vor dem Plan (JPY, KWD, HUF, TWD setzen `WAEHRUNG_STELLEN`, STATUS_* geht vor, niedrigere Codes weichen): **erledigt**.
- B9 Daten: Positivliste 29/32 Spalten und Negativliste Version 5 als Daten mit Tiefenvergleich, Typ `betrag` bis 10 Nachkommastellen, Typ `id` mit `regex_iban_ganz` und Prüfziffer (Vektoren des Vertrags), Wertfilter für `text`, `artikel`, `rechnung_nr`; `ZUSATZBETRAG_UNGEPRUEFT` und `KOPF_DOPPELT` kennt der Worker nicht; `spalten.rollen` unverändert gespeichert; `hinweise[]` unverändert durchgereicht: **erledigt**. `rollen_ausnahmen` ist reine Testprüfung (Testpflicht 4.6 Nr. 4 prüft die Daten).

## 6. Aufträge an die App (B12, B14) und Gate-Punkte

**App:**
1. Aktion `einstellungen` **ohne `plattform`** für die Kontofelder; Antwort enthält `konto` (`erinnerung_mail`, `erinnerung_hinweis_version`, `erinnerung_hinweis_gesehen_am`, `erinnerung_mail_zustimmung_am`); beim Öffnen der Einstellungen neu lesen. Schließen oder "Später entscheiden": nur `erinnerung_hinweis_gesehen: true`.
2. **Firestore-Regel `beleg_pbs_` (BD-M1):** `!document.matches('(kasse|beleg_pbs?)_.*')` in `A:firestore.rules` (Stufe-2-Kopie nachziehen), Regeltest (Client 403, Worker 200), vor dem Einschalten von `zurueckziehen`. Regeltest für `_konto` (B10).
3. `sw.js` und Lader: Namen `bericht_import`, `bericht_import_paypal`, `bericht_erinnerung` in `FEATURES` und `STANDARD_AUS`, Pilotlisten für diese Namen, die Dateien der Listen (Positiv- und Negativliste) in den Cache.
4. Antwortformen für die Oberfläche (B14): `ergebnis` (`gebucht`, `teilweise`, `nichts_zu_buchen`), `grund IMPORT_SCHON_GEBUCHT`, `ausgenommen`, `zeilen.offen`, `gebuehren_offen[].grund`, `hinweise[]` (unbekannte Codes neutral anzeigen), 409-Zusatzfelder (`FESTGESCHRIEBEN`: `zeitraum`, `weg`, `wege`; `ARCHIV_FEHLT`: `grund`; `NICHT_ZURUECKZIEHBAR`: `grund` `nicht_gebucht`, `festgeschrieben`, `beleg_unecht`, `beleg_fehlt`, `paket_fehlt`, `kern_kann_nicht_spiegeln`; `OFFENE_PUNKTE`: `punkte`; `BANK_BEREITS_ZUGEORDNET`: `seite`), 403 `email-not-verified` (Router) für alle Aktionen außer `einstellungen`.
5. Archiv: `archiv_groesse` mitsenden (der Worker verlangt sie bei `kontolux`); Tagesbuchungen mit negativem Betrag (Storno) prüfen.

**Gate:**
1. Secret `PLATTFORMBERICHT_HMAC_KEY` setzen (Wrangler-Secret, nicht in `wrangler.toml`).
2. `AGB_MINDESTFASSUNG_BERICHT` in `regel/gemeinsam.js` auf die Paid-Start-Fassung setzen (Frage O5), gleiche Fassung im Lader der App.
3. Drehbuch: die drei Schalter vor dem App-Deploy ausdrücklich auf `aus` setzen; Piloten über `/admin/features` (`features_konten`).
4. Opus-Gegenlesung von B9 und B12 zum Weg der Einwilligung (AY B-M1) **vor dem Einschalten**; Impressum-Platzhalter (`ANBIETER`) ersetzen.
5. Messung mit 2.000 Zeilen und mehreren Tagen mit Workers Paid (Subrequests, CPU, Speicher), echte Dateien (B20); Datenexport und Prüfer-CSV (B15) prüfen (`plattformpakete` bis 700 KB je Dokument).
6. Vor dem ersten Pilot prüfen, dass keine `plattformpakete` mit `extra` existieren (Vertrag 17, AX 6.4).

## 7. Läufe

Siehe Abschnitt 8 (am Ende eingetragen, auf einer sauberen `git archive HEAD`-Kopie).

## 8. Zahlen der Läufe (saubere `git archive HEAD`-Kopie, Nachbar `Kontolux` = `integr-wt/Kontolux`)

Stand 7ed9908 (Code unverändert seit 0a4311b), 29.11.2026 nachmittags, saubere `git archive HEAD`-Kopie, Nachbar `Kontolux` = `integr-wt/Kontolux`:

| Lauf | Ergebnis |
|---|---|
| `npm test` komplett (node --test, Zeitraum-Lauf, Testskripte) | 1939 Tests, 1939 grün; Zeitraum-Lauf 149/149; Testskripte 18 ok |
| `node test-integrationen-lokal.mjs` und mit `TZ=UTC` | je 86 bestanden |
| `deploy-check` | OK (Paritätswächter und `npm test` grün) |

**Wichtig (Korrektur der früheren Annahme zu Befund 12):** Die zwei Rückfalltests (`integr-2b2-rueckfall*`) sind nicht nur um Mitternacht rot, sondern an **jedem Tag außer dem 28.11.2026**: Die Hashes `legacy_hash` im Golden enthalten den Berliner Tag von `createdAt` (Tag der Aufnahme). Das gilt unabhängig von B9 (am Stand `124cf7a` vor B9 heute ebenfalls rot). Alle obigen Läufe wurden deshalb mit um 26 Stunden zurückgesetzter Uhr (`NODE_OPTIONS=--import` mit Datumsverschiebung) ausgeführt; ohne Verschiebung sind genau diese 2 von 1939 Tests rot, alles andere grün. Damit ist das Verhalten mit allen Schaltern aus byte-gleich zu `bee6c57` belegt. Ein dauerhafter Fix (Golden-Maske für `createdAt` oder festes Datum im Test) ist Sache eines eigenen Auftrags, nicht Teil von B9.

Änderungen nach Stand 7ed9908: keine am Code, nur dieser Abschnitt.

