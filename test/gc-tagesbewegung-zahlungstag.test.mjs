// Gesamtcheck P04 M1: Ein bezahlter Beleg aus Formular (BELEG_MANUELL) und Upload (BELEG_SPEICHERN) bucht die Tagesbewegung auf das
// eingegebene Zahlungsdatum (bezahlt_am), wie der Plattformweg seit Stufe 2a (i); ohne Angabe weiter heute.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

const UID = 'nutzerTZ00000000000000001';
const TOK = 'tok-tz';
const users = { [TOK]: { uid: UID, email: 'tz@example.invalid', emailVerified: true } };
const STORAGE = `https://firebasestorage.googleapis.com/v0/b/kontolux-ai.firebasestorage.app/o/users%2F${UID}%2Fbelege%2Fx.pdf?alt=media&token=t`;
const heute = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
const vorTagen = (n) => { const d = new Date(`${heute}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
let ip = 10;

async function rufe(body) {
  const env = await erzeugeTestEnv();
  const dienste = mockExterneDienste({ users });
  const innen = globalThis.fetch;
  const commits = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.endsWith('documents:commit') && init.body) commits.push(JSON.parse(init.body));
    return innen(input, init);
  };
  try {
    const r = await anfrage(env, { path: '/document', headers: { Authorization: `Bearer ${TOK}` }, ip: `198.51.100.${(ip++ % 200) + 20}`, body });
    const json = await r.json();
    const tagesbuchung = commits.flatMap((c) => c.writes || []).find((w) => /\/tagesbuchungen\//.test(w.update?.name || ''));
    return { status: r.status, json, tag: tagesbuchung?.update.fields.datum.stringValue };
  } finally { globalThis.fetch = innen; dienste.restore(); }
}

for (const [weg, basis] of [
  ['BELEG_MANUELL', { Nachricht: 'BELEG_MANUELL', betrag: '59.50', absender: 'Lieferant', mwst_satz: '19', typ: 'rechnung_eingehend', bezahlt: true }],
  ['BELEG_SPEICHERN', { Nachricht: 'BELEG_SPEICHERN', storageUrl: STORAGE, name: 'r.pdf', type: 'application/pdf', size: 2048, betrag: '59.50', absender: 'Lieferant', mwst_satz: '19', typ: 'rechnung_eingehend', bezahlt: true }],
]) {
  test(`${weg}: bezahlt_am in der Vergangenheit → Tagesbewegung am Zahlungstag; ohne bezahlt_am heute`, async () => {
    const tag = vorTagen(12);
    const mit = await rufe({ ...basis, datum: tag, bezahlt_am: tag });
    assert.equal(mit.status, 200, JSON.stringify(mit.json));
    assert.equal(mit.tag, tag);
    const ohne = await rufe({ ...basis, datum: heute });
    assert.equal(ohne.status, 200, JSON.stringify(ohne.json));
    assert.equal(ohne.tag, heute);
    const einnahme = await rufe({ ...basis, typ: 'rechnung_ausgehend', datum: tag, bezahlt_am: tag });
    assert.equal(einnahme.tag, tag);
  });
}
