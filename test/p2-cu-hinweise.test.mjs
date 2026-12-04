// Gegenlesung CU, Hinweise mit eigenem Test (H-3, H-9). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { korrekturBauen } from '../regel/erstattung-korrektur.js';

test('CU H-3: Erstattung zu einer Global-e-Bestellung mit geändertem Betrag (ja, ausland_ware) wird nicht automatisch zugeordnet (original_satz_unklar)', async () => {
  for (const status of ['ja', 'ausland_ware']) {
    const orig = { id: 'o1', daten: { typ: 'rechnung_ausgehend', betrag: 45, mwst_satz: '19', bezahlt: true, bezahlt_am: '2026-10-15', global_e: { status, betrag_cent: 4500 } } };
    const r = await korrekturBauen({ fs: null, uid: 'u', profil: {}, docId: 'e1', tag: '2026-10-20', cent: 5000, art: 'erstattung', orig, erst: {}, felder: {}, zeit: '2026-10-20T10:00:00.000Z' });
    assert.equal(r.grund, 'original_satz_unklar', status);
  }
});
