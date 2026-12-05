// Kern-Modus 'an' nur für Testkonten (Secret WEBHOOK_TESTKONTEN): globaler Wert aus wrangler.toml ('warnung') gilt für alle anderen Konten unverändert.
// Die UID kommt immer aus dem geprüften Token (body.userId wird vom Worker überschrieben) bzw. aus der geprüften Webhook-URL, nie aus dem Anfragekörper.
// Drehbuch Abschnitt 18: manuelle Erfassung darf 409/400 bekommen, Webhooks nie. Läuft ohne Netz (fetch gemockt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kodiereFelder } from '../regel/firestore.js';
import { kernEnvFuerKonto, envModus, effektiverKernModus } from '../regel/kern-modus.js';
import { mischsatzBBereit, FEATURE_MISCHSATZ_B } from '../regel/mischsatz-b.js';
import { steuerkernModus, steuerkernProfilLaden, writeBelegAsAdmin } from '../worker.js';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

const UID = 'uidtesta1234567';
const ANDERE = 'uidandere765432';
const users = { 'tok-a': { uid: UID, email: 'a@example.invalid', emailVerified: true }, 'tok-b': { uid: ANDERE, email: 'b@example.invalid', emailVerified: true } };
const PROFIL = {
  version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }],
};
const CONFIG = { kern_max: 'an', features: {} };

test('kernEnvFuerKonto: nur gelistete Testkonten sehen "an"; alle anderen bekommen dasselbe env-Objekt (byte-gleich)', () => {
  const env = { STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: ` ${UID} ,uidzwei99999999`, X: 1 };
  const t = kernEnvFuerKonto(env, UID);
  assert.equal(envModus(t), 'an');
  assert.equal(t.X, 1, 'übrige Bindungen bleiben lesbar');
  assert.equal(t.WEBHOOK_TESTKONTEN, env.WEBHOOK_TESTKONTEN);
  assert.equal(envModus(kernEnvFuerKonto(env, 'uidzwei99999999')), 'an');
  for (const uid of [ANDERE, '', null, undefined, UID.slice(0, -1), UID + 'x', `${UID},${ANDERE}`]) {
    assert.equal(kernEnvFuerKonto(env, uid), env, `kein Testkonto: ${uid}`);
  }
  for (const roh of [undefined, '', '  ', ',', 42]) assert.equal(kernEnvFuerKonto({ STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: roh }, UID).STEUERKERN_MODUS, 'warnung');
  // Globales 'aus' bleibt für alle aus (env als Notaus); kern_max der Konfiguration gilt weiter (strengere Einstellung gewinnt)
  assert.equal(envModus(kernEnvFuerKonto({ WEBHOOK_TESTKONTEN: UID }, UID)), 'aus');
  assert.equal(envModus(kernEnvFuerKonto({ STEUERKERN_MODUS: 'aus', WEBHOOK_TESTKONTEN: UID }, UID)), 'aus');
  assert.equal(effektiverKernModus(t, { kern_max: 'aus' }), 'aus');
  assert.equal(effektiverKernModus(t, { kern_max: 'an' }), 'an');
});

test('steuerkernModus(env, uid): Testkonto "an", andere Konten und Aufruf ohne uid behalten den globalen Wert', () => {
  const env = { STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: UID };
  assert.equal(steuerkernModus(env, UID), 'an');
  assert.equal(steuerkernModus(env, ANDERE), 'warnung');
  assert.equal(steuerkernModus(env), 'warnung');
  assert.equal(steuerkernModus({ STEUERKERN_MODUS: 'warnung' }, UID), 'warnung');
});

function firestoreMock({ config = CONFIG, profil = PROFIL, fest = [] } = {}) {
  const patches = [];
  const dienste = mockExterneDienste({ users });
  const basis = globalThis.fetch;
  const doc = (pfad, daten) => ({ name: `projects/kontolux-ai/databases/(default)/documents/${pfad}`, fields: kodiereFelder(daten), updateTime: '2026-11-14T00:00:00Z' });
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.endsWith(':batchGet')) {
      const namen = JSON.parse(init.body).documents;
      return new Response(JSON.stringify(namen.map((n) => {
        if (n.endsWith('/config/features') && config) return { found: doc('config/features', config) };
        const m = n.match(/users\/([^/]+)\/steuerprofil\/aktuell$/);
        if (m && profil) return { found: doc(`users/${m[1]}/steuerprofil/aktuell`, profil) };
        return { missing: n };
      })), { status: 200 });
    }
    if (/\/festschreibung\?pageSize=/.test(url)) return new Response(JSON.stringify({ documents: fest.map(([id, d]) => doc(`users/${UID}/festschreibung/${id}`, d)) }), { status: 200 });
    if (/\/steuerprofil\/aktuell$/.test(url) && (!init.method || init.method === 'GET')) return profil ? new Response(JSON.stringify(doc('x', profil)), { status: 200 }) : new Response('{}', { status: 404 });
    if (url.startsWith('https://firestore.googleapis.com/') && init.method === 'PATCH' && /\/dokumente\//.test(url)) patches.push({ url, body: JSON.parse(init.body) });
    return basis(input, init);
  };
  return { patches, restore: () => { globalThis.fetch = basis; dienste.restore(); } };
}
let ip = 10;
async function manuell(envWerte, body = {}, { token = 'tok-a', mock = {} } = {}) {
  const m = firestoreMock(mock);
  try {
    const env = await erzeugeTestEnv(envWerte);
    const r = await anfrage(env, { path: '/document', headers: { Authorization: `Bearer ${token}` }, ip: `198.51.100.${ip++}`, body: { Nachricht: 'BELEG_MANUELL', betrag: '119.00', absender: 'Muster GmbH', mwst_satz: '19', datum: '2026-11-02', typ: 'rechnung_eingehend', ...body } });
    return { status: r.status, json: await r.json().catch(() => ({})), patches: m.patches };
  } finally { m.restore(); }
}
const felderOhneZeit = (p) => { const { createdAt, ...rest } = p.body.fields; return JSON.stringify(rest); };

test('BELEG_MANUELL: Testkonto bei globalem "warnung" schreibt steuer (Modus an); formaler Fehler 400, festgeschriebener Monat 409', async () => {
  const r = await manuell({ STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: UID });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.patches[0].body.fields.steuer.mapValue.fields.steuerfall.stringValue, 'E_INLAND_VORSTEUER');
  assert.deepEqual(r.patches[0].body.fields.schema_version, { integerValue: '2' });
  const formal = await manuell({ STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: UID }, { betrag: '20000000' });
  assert.equal(formal.status, 400);
  assert.equal(formal.patches.length, 0);
  const fest = await manuell({ STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: UID }, { datum: '2026-08-02', bezahlt: true, bezahlt_am: '2026-08-05' }, { mock: { fest: [['euer-2026-08', { status: 'festgeschrieben' }]] } });
  assert.equal(fest.status, 409);
  assert.equal(fest.patches.length, 0);
});

test('Rückfall: Nicht-Testkonten schreiben byte-gleich wie ohne Secret, auch wenn der Anfragekörper eine Testkonto-UID nennt', async () => {
  const basis = await manuell({ STEUERKERN_MODUS: 'warnung' }, {}, { token: 'tok-b' });
  assert.equal(basis.patches[0].body.fields.steuer, undefined);
  for (const body of [{}, { userId: UID }, { uid: UID, user_id: UID }]) {
    const r = await manuell({ STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: UID }, body, { token: 'tok-b' });
    assert.equal(r.status, basis.status);
    assert.equal(r.patches.length, 1);
    assert.equal(r.patches[0].body.fields.steuer, undefined, JSON.stringify(body));
    assert.equal(felderOhneZeit(r.patches[0]), felderOhneZeit(basis.patches[0]), JSON.stringify(body));
    assert.ok(r.patches[0].url.includes(`users/${ANDERE}/`));
  }
  // Formaler Fehler bleibt für Nicht-Testkonten im Warnmodus ohne Ablehnung wie bisher
  const w = await manuell({ STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: UID }, { betrag: '20000000' }, { token: 'tok-b' });
  const w0 = await manuell({ STEUERKERN_MODUS: 'warnung' }, { betrag: '20000000' }, { token: 'tok-b' });
  assert.equal(w.status, w0.status);
});

test('Webhook (writeBelegAsAdmin, UID aus der geprüften URL): Testkonto bekommt steuer und wird nie abgelehnt (festgeschriebener Monat, Satz unbekannt); anderes Konto ohne steuer', async () => {
  const m = firestoreMock({ fest: [['euer-2026-11', { status: 'festgeschrieben' }]] });
  try {
    const env = await erzeugeTestEnv({ STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: UID });
    const beleg = (k, extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 59.5, absender: 'Erika', mwst_satz: '19', quelle: 'stripe_webhook', bezahlt: true, bezahlt_am: '2026-11-03', dedupKey: k, ...extra });
    const t = await writeBelegAsAdmin(UID, beleg('evt_t1'), env, 'tok');
    assert.equal(t.success, true);
    const kaputt = await writeBelegAsAdmin(UID, beleg('evt_t2', { mwst_satz: 'keine' }), env, 'tok');
    assert.equal(kaputt.success, true, 'Webhook nie ablehnen');
    const a = await writeBelegAsAdmin(ANDERE, beleg('evt_a1'), env, 'tok');
    assert.equal(a.success, true);
    const p = (uid) => m.patches.filter((x) => x.url.includes(`users/${uid}/dokumente/beleg_webhook_`) && x.url.includes('currentDocument.exists=false'));
    assert.equal(p(UID).length, 2);
    assert.ok(p(UID).every((x) => x.body.fields.steuer), 'Testkonto: steuer im selben PATCH');
    assert.equal(p(UID)[1].body.fields.steuer.mapValue.fields.steuerfall.stringValue, 'UNBEKANNT', 'Mangel wird UNBEKANNT statt Ablehnung');
    assert.ok(p(UID)[0].body.fields.nach_festschreibung, 'Zahlung im festgeschriebenen Monat: gespeichert und gekennzeichnet (manuell wäre 409)');
    assert.equal(p(ANDERE).length, 1);
    assert.equal(p(ANDERE)[0].body.fields.steuer, undefined, 'anderes Konto: wie warnung');
  } finally { m.restore(); }
});

test('steuerkernProfilLaden und mischsatzBBereit sehen die Konto-Sicht', async () => {
  const m = firestoreMock({ config: { kern_max: 'an', features: { [FEATURE_MISCHSATZ_B]: 'an' } } });
  try {
    const env = { STEUERKERN_MODUS: 'warnung', WEBHOOK_TESTKONTEN: UID };
    const fetchFn = (...a) => globalThis.fetch(...a);
    assert.equal(await mischsatzBBereit({ env, token: 't', fetchFn, uid: UID }), true);
    assert.equal(await mischsatzBBereit({ env, token: 't', fetchFn, uid: ANDERE }), false);
    assert.ok(await steuerkernProfilLaden({ STEUERKERN_MODUS: 'aus', WEBHOOK_TESTKONTEN: UID }, UID, 't') === null, 'global aus bleibt aus');
  } finally { m.restore(); }
});
