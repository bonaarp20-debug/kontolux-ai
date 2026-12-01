# Bericht-Storno: Regelvorschlag Szenario B (zurückgenommen, passt nicht ins Ausdrucks-Limit)

Stand 30.11.2026. Ziel: Der Client soll keinen Beleg anlegen oder ändern können, dessen `steuer.bezug.storniert_beleg_id` oder `korrigiert_beleg_id` auf `beleg_pbs?_…` zeigt (sonst löst eine Korrektur **nach** dem Rückzug das Paar rückwirkend auf, auch in festgeschriebenen Zeiträumen). Der Worker schreibt als Admin und wäre nicht betroffen.

**Ergebnis der Messung:** Die Regel funktioniert (Emulator, 25/25 mit den Tests unten, beide Fassungen), **kostet aber Ausdrücke, die das Konto nicht hat**: `grules-ausdrucksbudget.mjs` anlegen ohne Beleg Reserve 2 auf **0** (erste Fassung mit eigener Funktion: -1, Test rot), Zahlung ändern 6 auf 4; `test-firestore-ausdruckslimit.mjs` rot ("maximum of 1000 expressions", create @ L444) und `test-firestore-kern-vertrag.mjs` rot (23 Limit-Treffer im Lauf). Darum ist die Änderung im Zweig **nicht** enthalten (`firestore.rules` und `scripts/firestore.stufe2.rules` unverändert gegenüber `integrationen`).

**Voraussetzung, um sie einzuführen:** zuerst Ausdrücke im create-/update-Pfad einsparen (zum Beispiel doppelte `steuerOk`/`steuerFeldOk`-Aufrufe, `dokTexteKurz`, `betragStrengOk`-Paare), dann die Zeilen unten (inline, nicht als Funktion) und die Tests; `grules-ausdrucksbudget` muss die echten App-Wege mit Reserve ≥ 0 melden und `test-firestore-ausdruckslimit`/`-kern-vertrag` grün bleiben. Alternativen ohne Regeländerung: eine Prüfung im Worker beim Schreiben von Korrekturbelegen (der App-Weg schreibt aber direkt in Firestore), oder die Sperre im Kern (der Wächter "hängende Korrektur" lässt ein so aufgelöstes Paar bereits stehen, bildet es aber nicht rückwirkend zurück). Bis dahin bleiben als Schutz: App-Sperre (korrekturMoeglich, Guards), Gegenprobe (`korrektur_vorhanden`) und der Kern-Wächter.

## Regel-Diff (gemessen, zurückgenommen)

```diff
diff --git a/firestore.rules b/firestore.rules
index 0a4f1f3..2b5f28a 100644
--- a/firestore.rules
+++ b/firestore.rules
@@ -215,14 +215,18 @@ service cloud.firestore {
     }
     // Dokument ohne 'steuer' ist immer ok; mit 'steuer' muss schema_version 2 sein und die Struktur passen.
     // Gegenprüfung M6: 'gesperrt' (am Dokument und in 'steuer') und 'steuer.wirkungslos' setzt der Client nie.
+    // Bericht-Storno (Szenario B): Der Bezug (steuer.bezug.storniert_beleg_id, korrigiert_beleg_id) zeigt nie auf einen Berichtbeleg (beleg_pb_, beleg_pbs_): eine Korrektur der App löste das Paar aus Beleg und
+    // Storno-Gegenbeleg im Kern rückwirkend auf, auch in festgeschriebenen Zeiträumen. Zurückgenommen wird ein Import nur vom Worker (Aktion zurueckziehen, schreibt als Admin).
     function steuerFeldOk(daten) {
       return (!('steuer' in daten) || (daten.get('schema_version', null) == 2 && steuerOk(daten.steuer)
+          && !(daten.steuer.get('bezug', {}).get('storniert_beleg_id', '').matches('beleg_pbs?_.*') || daten.steuer.get('bezug', {}).get('korrigiert_beleg_id', '').matches('beleg_pbs?_.*'))
           && daten.steuer.get('gesperrt', false) == false && daten.steuer.get('wirkungslos', false) == false))
         && daten.get('gesperrt', false) == false;
     }
     // STUFE 2: wie steuerFeldOk, ohne die Prüfung von 'gesperrt' am Dokument (im Update-Pfad durch steuerFeldOkBeiUpdate gesichert)
     function steuerFeldOkImUpdate(daten) {
       return !('steuer' in daten) || (daten.get('schema_version', null) == 2 && steuerOk(daten.steuer)
+          && !(daten.steuer.get('bezug', {}).get('storniert_beleg_id', '').matches('beleg_pbs?_.*') || daten.steuer.get('bezug', {}).get('korrigiert_beleg_id', '').matches('beleg_pbs?_.*'))
           && daten.steuer.get('gesperrt', false) == false && daten.steuer.get('wirkungslos', false) == false);
     }
     // Bei Updates nur prüfen, wenn der Write 'steuer' oder 'schema_version' ändert (Altdokumente ohne v2 bleiben änderbar).
```

## Emulator-Test (zurückgenommen; in `scripts/test-plattformbericht-rules.mjs`, vor dem Test "nach den Pruefungen unveraendert")

```diff
diff --git a/scripts/test-plattformbericht-rules.mjs b/scripts/test-plattformbericht-rules.mjs
index c860470..0337636 100644
--- a/scripts/test-plattformbericht-rules.mjs
+++ b/scripts/test-plattformbericht-rules.mjs
@@ -201,6 +201,28 @@ for (const [stufe, text] of [['firestore.rules', RULES], ['Stufe-2-Kopie', STUFE
     assert.equal(await schreibe(pf('u1', `dokumente/beleg_pb_WORKER${LAUF}`), 'owner', roh), 200, 'Worker legt beleg_pb_ an (keine Selbstblockade)');
   });
 
+  // Fixrunde 2 (Szenario B): Ein Client legt keinen Beleg an und ändert keinen, dessen steuer.bezug auf einen Berichtbeleg (beleg_pb_, beleg_pbs_) zeigt: eine Korrektur der App würde das Paar aus Berichtbeleg und
+  // Storno-Gegenbeleg im Kern rückwirkend auflösen, auch in einem festgeschriebenen Zeitraum. Der Worker schreibt als Admin und ist nicht betroffen.
+  test(`${stufe}: Szenario B: Client-Beleg mit steuer.bezug auf beleg_pb_ oder beleg_pbs_ (storniert_beleg_id, korrigiert_beleg_id) wird abgewiesen, normaler Bezug und Worker nicht`, { skip: SKIP }, async () => {
+    const steuer = (bezug) => ({ richtung: 'eingang', beleg_art: 'storno', steuerfall: 'E_INLAND_VORSTEUER', steuerfall_herkunft: 'nutzer', positionen: [{ bez: 'T', netto_cent: -10000, satz_bp: 1900, ust_cent: -1900 }], summe: { netto_cent: -10000, ust_cent: -1900, brutto_cent: -11900 }, waehrung: 'EUR',
+      rechnungsdatum: '2026-03-10', leistung: { von: '2026-03-10', bis: '2026-03-10' }, rechnung_erhalt_am: null, zahlungen: [], version: 1, ...(bezug === undefined ? {} : { bezug }) });
+    const dok = (bezug) => ({ absender: 'T', betrag: 119, schema_version: 2, steuer: steuer(bezug) });
+    const id = (n) => pf('u1', `dokumente/korr_${n}${LAUF}`);
+    for (const [n, bezug] of [['a', { storniert_beleg_id: 'beleg_pb_ABC' }], ['b', { korrigiert_beleg_id: 'beleg_pb_ABC' }], ['c', { storniert_beleg_id: 'beleg_pbs_ABC' }], ['d', { korrigiert_beleg_id: 'beleg_pbs_ABC' }]]) {
+      assert.equal(await schreibe(id(n), 'u1', dok(bezug)), 403, `create ${JSON.stringify(bezug)}`);
+    }
+    assert.equal(await schreibe(id('e'), 'u1', dok({ storniert_beleg_id: 'beleg_normal_1' })), 200, 'normaler Bezug');
+    assert.equal(await schreibe(id('f'), 'u1', dok({ korrigiert_beleg_id: 'beleg_pbx_1' })), 200, 'beleg_pbx ist kein Berichtpräfix');
+    assert.equal(await schreibe(id('g'), 'u1', dok(undefined)), 200, 'ohne Bezug');
+    assert.equal(await schreibe(id('h'), 'u1', dok('kein Objekt')), 403, 'Bezug kein Objekt: abgewiesen (fail-closed, der Kern schreibt immer ein Objekt)');
+    assert.equal(await schreibe(id('i'), 'u1', dok({})), 200, 'leeres Bezug-Objekt (Kern-Standard)');
+    // Änderung eines bestehenden Belegs: der Bezug darf nicht auf einen Berichtbeleg zeigen
+    assert.equal(await schreibe(id('g'), 'u1', { steuer: steuer({ storniert_beleg_id: 'beleg_pb_ABC' }) }, ['steuer']), 403, 'update auf Bezug beleg_pb_');
+    assert.equal(await schreibe(id('g'), 'u1', { steuer: steuer({ korrigiert_beleg_id: 'beleg_pbs_ABC' }) }, ['steuer']), 403, 'update auf Bezug beleg_pbs_');
+    assert.equal(await schreibe(id('g'), 'u1', { steuer: steuer({ storniert_beleg_id: 'beleg_normal_2' }) }, ['steuer']), 200, 'update auf normalen Bezug');
+    assert.equal(await schreibe(id('w'), 'owner', dok({ storniert_beleg_id: 'beleg_pb_ABC' })), 200, 'Worker (Admin) ist nicht betroffen');
+  });
+
   test(`${stufe}: nach den Pruefungen unveraendert (Worker-Dokumente haben den Client-Zugriff nicht veraendert)`, { skip: SKIP }, async () => {
     assert.equal(await lesen(pf('u1', `dokumente/beleg_pb_TEST${LAUF}`), 'u1'), 200);
   });
```
