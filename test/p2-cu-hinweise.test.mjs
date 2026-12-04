// Gegenlesung CU, Hinweise mit eigenem Test (H-3, H-9). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { korrekturBauen } from '../regel/erstattung-korrektur.js';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
function orig(extra) {
  const r = K.normalisiereEingabe({ weg: 'rechnung_v2', richtung: 'ausgang', beleg_art: 'rechnung', positionen: [{ bez: 'Ware', netto_cent: 3782, satz_bp: 1900 }], steuerwahl: 'inland_19', rechnungsdatum: '2026-10-15',
    leistung: { von: '2026-10-15', bis: '2026-10-15' }, gegenpartei: { name: 'Global-e' }, zahlungen: [{ datum: '2026-10-15', betrag_cent: 4500, art: 'zahlung', kanal: 'plattform' }] }, { profil: PROFIL, stichtag: '2026-11-15' });
  const legacy = { typ: 'rechnung_ausgehend', betrag: 45, betrag_netto: 37.82, mwst_satz: '19', bezahlt: true, bezahlt_am: '2026-10-15', datum: '2026-10-15', quelle: 'shopify_webhook', rechnungsnr: '#1', createdAt: '2026-10-15T09:00:00.000Z', ...extra };
  return { id: 'o1', daten: { ...legacy, schema_version: 2, steuer: { ...r.beleg.steuer, migration: { flags: [], hinweise: [], legacy_hash: K.legacyHash(legacy) } } } };
}

test('CU H-3: Erstattung zu einer Global-e-Bestellung mit geändertem Betrag (ja, ausland_ware) wird nicht automatisch zugeordnet (original_satz_unklar)', async () => {
  const lauf = (o) => korrekturBauen({ fs: { runQuery: async () => [], batchGet: async () => new Map(), list: async () => ({ dokumente: [] }) }, uid: 'u', profil: PROFIL, docId: 'e1', tag: '2026-10-20', cent: 1000, art: 'erstattung', orig: o, erst: {}, felder: {}, zeit: '2026-10-20T10:00:00.000Z' }).catch((e) => ({ fehler: String(e) }));
  const ohne = await lauf(orig({}));
  assert.notEqual(ohne.grund, 'original_satz_unklar', 'Gegenprobe: ohne Global-e kein original_satz_unklar ' + JSON.stringify(ohne).slice(0, 200));
  for (const status of ['ja', 'ausland_ware']) assert.equal((await lauf(orig({ global_e: { status, betrag_cent: 4500 } }))).grund, 'original_satz_unklar', status);
  // Weg: von Hand (erstattung_zuordnen) geht es, die Obergrenze ist der gebuchte Betrag
  const hand = await korrekturBauen({ fs: { runQuery: async () => [], batchGet: async () => new Map(), list: async () => ({ dokumente: [] }) }, uid: 'u', profil: PROFIL, docId: 'e1', tag: '2026-10-20', cent: 1000, art: 'erstattung', orig: orig({ global_e: { status: 'ja', betrag_cent: 4500 } }), erst: {}, felder: {}, zeit: '2026-10-20T10:00:00.000Z', vonHand: true }).catch((e) => ({ fehler: String(e) }));
  assert.deepEqual(hand.grund, ohne.grund, 'von Hand wie ohne Global-e');
});
