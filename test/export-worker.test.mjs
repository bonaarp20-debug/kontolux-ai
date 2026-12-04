// DA-Abschlusslesung Phase 2 H-1 (04.12.2026): Nutzer-Datenexport der Sammlungen, die nur der Worker schreibt (regel/export-worker.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { regelExportWorkerSammlungen, EXPORT_WORKER_AKTION, EXPORT_WORKER_SAMMLUNGEN } from '../regel/export-worker.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerExport0000000000001';
const ANDERE = 'nutzerExport0000000000002';
const deps = (fs) => ({ fetchFn: fs.fetchFn, adminToken: async () => 't' });
const rufe = async (fs, body) => { const r = await regelExportWorkerSammlungen({ userId: UID, aktion: EXPORT_WORKER_AKTION, anfrage_id: 'ex-000001', ...body }, {}, {}, deps(fs)); return { status: r.status, json: await r.json() }; };

test('H-1: tageskurs_gestattung und tagesbuchungen des eigenen Kontos, auch mit Schalter aus; nichts geschrieben; fremdes Konto nie', async () => {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: {} });
  fs.setze(`users/${UID}/tageskurs_gestattung/AED`, { waehrung: 'AED', status: 'wartet_auf_zustimmung', ab_monat: '2026-10', beantragt_am: '2026-11-01' });
  fs.setze(`users/${UID}/tagesbuchungen/t1`, { richtung: 'einnahme', betrag: 12.5, beschreibung: 'Verkauf', datum: '2026-11-02' });
  fs.setze(`users/${ANDERE}/tageskurs_gestattung/USD`, { waehrung: 'USD', status: 'gestattet' });
  const vor = fs.log.commits;
  const r = await rufe(fs, {});
  assert.equal(r.status, 200); assert.equal(r.json.code, 'gelesen');
  assert.deepEqual(Object.keys(r.json.sammlungen), [...EXPORT_WORKER_SAMMLUNGEN]);
  assert.deepEqual(r.json.sammlungen.tageskurs_gestattung.map((x) => [x.id, x.waehrung, x.status]), [['AED', 'AED', 'wartet_auf_zustimmung']]);
  assert.deepEqual(r.json.sammlungen.tagesbuchungen.map((x) => [x.id, x.beschreibung]), [['t1', 'Verkauf']]);
  assert.equal(fs.log.commits, vor, 'schreibt nichts');
  assert.ok(!JSON.stringify(r.json).includes('USD'), 'fremdes Konto nie');
});

test('H-1: ohne Anmeldung 401, ohne anfrage_id 400; Geheimnisse nie im Export; Route und App-Verdrahtung', async () => {
  const fs = fakeFirestore();
  assert.equal((await regelExportWorkerSammlungen({ aktion: EXPORT_WORKER_AKTION, anfrage_id: 'ex-000001' }, {}, {}, deps(fs))).status, 401);
  assert.equal((await rufe(fs, { anfrage_id: undefined })).status, 400);
  assert.ok(!EXPORT_WORKER_SAMMLUNGEN.includes('webhook_secrets'));
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /body\?\.aktion === EXPORT_WORKER_AKTION\) return regelExportWorkerSammlungen\(/);
  const app = new URL('../../Kontolux/index.html', import.meta.url);
  let H = null; try { H = readFileSync(app, 'utf8'); } catch { console.log('# Hinweis: App-Checkout ../Kontolux fehlt, Verdrahtung übersprungen'); return; }
  assert.ok(H.includes(`aktion: '${EXPORT_WORKER_AKTION}'`), 'App ruft den Export der Worker-Sammlungen');
  for (const n of EXPORT_WORKER_SAMMLUNGEN) assert.ok(H.includes(`${n}: workerSammlungen`) || H.includes(`'${n}'`), n);
});
