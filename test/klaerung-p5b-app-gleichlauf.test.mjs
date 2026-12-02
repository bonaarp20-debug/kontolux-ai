// Klärungsweg P5b: Gleichlauf App und Worker. Die ECHTE App-Logik (../Kontolux/regel/bericht-import-zeilen-logik.js, nur wenn das App-Repo daneben liegt) baut die Anfragen,
// der ECHTE Worker nimmt sie an: keine Form- oder Schlüsselfehler, die Antworten deutet die App-Logik. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, importIdOrakel } from './integr-s3-b9-helfer.mjs';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'Kontolux', 'regel', 'bericht-import-zeilen-logik.js');
const da = existsSync(APP);
const LG = da ? await import(pathToFileURL(APP).href) : null;
const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an' } };
const IMP = importIdOrakel({});
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); const daten = await r.json(); return { ok: r.status >= 200 && r.status < 300, status: r.status, daten }; };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001' };
const BASIS = (z) => ({ plattform: 'stripe', kontoRef: 'standard', importId: IMP, tag: TAG, z });
const mitToken = (b) => ({ ...b, userId: UID, token: 'TESTTOKEN' });

async function importMit(zeilen) {
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const r = await post(fs, anfrage('buchen', zeilen)); assert.equal(r.status, 200, JSON.stringify(r.daten));
  return fs;
}

test('App-Anfragen: Vorschau, Entscheiden (mit Bestätigungen aus bestaetigungenBauen), Ausnehmen werden vom Worker angenommen; die App deutet die Antworten', { skip: !da && 'App-Repo nicht vorhanden' }, async () => {
  const gebuehr = zeile({ ref: 'txn_TEST_0201', brutto: -500, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_fee', pruefen: 'ART_UNBEKANNT' });
  const einnahme = zeile({ ref: 'txn_TEST_0202', brutto: 2000, gebuehr: -60, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT' });
  const rueck = zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', pruefen: 'OBJEKT_REF_FEHLT' });
  const fs = await importMit([gebuehr, einnahme, rueck]);
  const steuerart = { wert: 'UNKLAR', hinweis_version: '2026-11-1' };
  // 1. Vorschau ohne Entscheidung: erlaubt kommt vom Worker
  const v0 = LG.deuteAntwort(await post(fs, mitToken(LG.vorschauAnfrage(BASIS(gebuehr.z)))));
  assert.equal(v0.art, 'ok'); const a0 = LG.vorschauAnsicht(v0.daten);
  assert.deepEqual(a0.erlaubt.slice().sort(), ['buchen_als', 'nicht_buchen', 'schon_erfasst']); assert.equal(a0.code, 'ART_UNBEKANNT');
  // 2. Entscheidung bauen, Vorschau mit Entscheidung, Bestätigungen aus der Vorschau, Entscheiden
  const bauen = (art, e) => { const r = LG.entscheidungBauen(art, e); assert.equal(r.ok, true, JSON.stringify(r)); return r.entscheidung; };
  for (const [z, ent] of [[gebuehr.z, bauen('buchen_als', { ziel: 'gebuehr' })], [einnahme.z, bauen('buchen_als', { ziel: 'verkauf' })]]) {
    const v1 = LG.deuteAntwort(await post(fs, mitToken(LG.vorschauAnfrage({ ...BASIS(z), entscheidung: ent }))));
    assert.equal(v1.art, 'ok', JSON.stringify(v1)); const w = LG.vorschauAnsicht(v1.daten).wirkung;
    const best = LG.bestaetigungenBauen({ wirkung: w, steuerart, entscheidung: { ...ent, bestaetigt: true } });
    const e = LG.deuteAntwort(await post(fs, mitToken(LG.entscheidenAnfrage({ ...BASIS(z), entscheidung: { ...ent, bestaetigt: true }, bestaetigungen: best }))));
    assert.equal(e.art, 'ok', JSON.stringify(e)); assert.equal(LG.ergebnisArt(e.daten), 'gebucht');
  }
  // 3. dieselbe Entscheidung noch einmal: App deutet „schon“; eine andere: Fehlertext ohne Codename
  const nochmal = LG.deuteAntwort(await post(fs, mitToken(LG.entscheidenAnfrage({ ...BASIS(gebuehr.z), entscheidung: { ...bauen('buchen_als', { ziel: 'gebuehr' }), bestaetigt: true }, bestaetigungen: { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: 500 } } }))));
  assert.equal(LG.ergebnisArt(nochmal.daten), 'schon');
  const anders = LG.deuteAntwort(await post(fs, mitToken(LG.entscheidenAnfrage({ ...BASIS(gebuehr.z), entscheidung: { ...bauen('nicht_buchen', { grund: 'fremde_zeile' }), bestaetigt: true } }))));
  assert.deepEqual([anders.art, anders.code], ['fehler', 'ZEILE_SCHON_ENTSCHIEDEN']); assert.match(anders.text, /Tag im Import zurück/);
  // 4. Rückzahlung ohne Kennung: Kennung nachtragen
  const r4 = LG.deuteAntwort(await post(fs, mitToken(LG.entscheidenAnfrage({ ...BASIS(rueck.z), entscheidung: { ...bauen('objekt_ref_angeben', { objekt_ref: 're_TEST_0009' }), bestaetigt: true }, bestaetigungen: { erstattung_tag: true } }))));
  assert.equal(r4.art, 'ok', JSON.stringify(r4));
  // 5. Ausnehmen
  const ausn = LG.lokalAusnehmenAnfrage({ plattform: 'stripe', importId: IMP, tag: TAG, bestaetigt: true, zeilen: [{ zeile_nr: 5, code: 'SUMMENPROBE_ZEILE', grund: 'datei_fehlerhaft' }] });
  assert.equal(ausn.ok, true);
  const r5 = LG.deuteAntwort(await post(fs, mitToken(ausn.anfrage)));
  assert.equal(r5.art, 'ok', JSON.stringify(r5)); assert.equal(r5.daten.ergebnis, 'vermerkt');
});

test('App-Anfragen für jede Entscheidungsart bestehen die Formprüfung des Workers (kein FORM, kein SCHLUESSEL_UNBEKANNT außer der erwarteten Prüfung der Zeile)', { skip: !da && 'App-Repo nicht vorhanden' }, async () => {
  const z = zeile({ ref: 'txn_TEST_0201', brutto: -500, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_fee', pruefen: 'ART_UNBEKANNT' });
  const fs = await importMit([z]);
  const eingaben = {
    schon_erfasst: { beleg_ids: ['beleg_manuell_0001'] }, nicht_buchen: { grund: 'sonstiges', grund_text: 'ein längerer Grund', einnahme_ausnehmen_bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true }, buchen_als: { ziel: 'erstattung' }, fehlt_buchen: {},
    objekt_ref_angeben: { objekt_ref: 're_X1' }, variante_waehlen: { variante_sha: 'a'.repeat(32) }, zusatz_geklaert: { spalten: ['tip'] },
  };
  for (const art of LG.ARTEN) {
    const r = LG.entscheidungBauen(art, { ...eingaben[art], bestaetigt: true }); assert.equal(r.ok, true, art);
    const res = await post(fs, mitToken(LG.entscheidenAnfrage({ ...BASIS(z.z), entscheidung: r.entscheidung })));
    const code = res.daten.fehler && res.daten.fehler[0] && res.daten.fehler[0].code;
    assert.ok(!['FORM', 'SCHLUESSEL_UNBEKANNT', 'AKTION_UNBEKANNT'].includes(code), `${art}: ${JSON.stringify(res.daten)}`);
    const v = await post(fs, mitToken(LG.vorschauAnfrage({ ...BASIS(z.z), entscheidung: r.entscheidung })));
    const vc = v.daten.fehler && v.daten.fehler[0] && v.daten.fehler[0].code;
    assert.ok(!['FORM', 'SCHLUESSEL_UNBEKANNT', 'AKTION_UNBEKANNT'].includes(vc), `Vorschau ${art}: ${JSON.stringify(v.daten)}`);
  }
});
