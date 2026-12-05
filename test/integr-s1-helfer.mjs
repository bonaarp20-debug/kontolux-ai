// Gemeinsame Test-Attrappen für die Integrations-Fehlerbehebung Stufe 1 (integr-s1-*.test.mjs).
// In-Memory-Firestore (GET/PATCH mit updateMask und currentDocument.exists, DELETE, Auflisten), nachgebaute Plattform-APIs
// (PayPal-Prüf-API, SumUp, Mollie, Storage, Ablefy-PDF-Hosts) und KV mit list(). Kein Netz, keine echten Daten, keine Secrets.
import crypto from 'node:crypto';
import { anfragePruefen, antwort400, feldSchluessel } from './firestore-feldpfad-wache.mjs';

export const USER = 'testuser123';
export const URL_SECRET = 'urlsecret_integrationstest_abc';
export const docs = new Map();
export const FS = 'https://firestore.googleapis.com/v1/projects/kontolux-ai/databases/(default)/documents';
export const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
export const S = (v) => ({ stringValue: v });

// Steuerbare Plattform-Zustände
export const api = {
  paypalGesehen: [],        // Bodies (Text) der Aufrufe an verify-webhook-signature
  paypalAntwort: 'SUCCESS',
  sumupTransaktionen: [],   // items der history-API
  sumupKeyGueltig: true,
  sumupAnfragen: [],
  mollie: new Map(),        // id → Zahlung (v2/payments)
  pdfAntworten: new Map(),  // URL → () => Response
  pdfAbrufe: [],            // abgerufene URLs
  storageUploads: 0,
  runQueryAnzahl: 0,        // Aufrufe der Sammlungsgruppen-Abfrage webhook_secrets
  fsFehler: null,           // (url, method) → Response | null (Fehler einspielen)
  commits: [],              // Stufe 2a: alle :commit-Aufrufe (writes)
  fsCommitFehler: null,     // (writes) => Response | null (Fehler beim commit einspielen)
  vorPatch: null,           // async (pfad) – Hook, um Gleichzeitigkeit nachzustellen
  queries: [],              // Stufe 2b-I: Bodies der Abfragen unter users/{uid}
  mollieEmbedded: new Map(), // Stufe 2b-I: Zahlungs-ID -> { refunds: [...], chargebacks: [...] }
};

// Fünfte Korrekturrunde N-C: bei verletzter updateTime-Vorbedingung antwortet der Mock wie das echte Firestore mit HTTP 400 FAILED_PRECONDITION (nicht 409)
// Stufe 2b-I (vierte Korrekturrunde): updateTime je Dokument (Zähler), damit Vorbedingungen auf updateTime prüfbar sind
const versionen = new Map();
const ut = (pfad) => `2026-11-28T10:00:${String(versionen.get(pfad) || 0).padStart(2, '0')}.000000Z`;
const bump = (pfad) => versionen.set(pfad, (versionen.get(pfad) || 0) + 1);

const holeKind = (pfad) => [...docs.keys()].filter((k) => k.startsWith(pfad + '/') && k.split('/').length === pfad.split('/').length + 1);

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init.method || 'GET').toUpperCase();
  { const fp = anfragePruefen(url, init); if (fp) return antwort400(fp); } // ungültiger Feldpfad: 400 wie Firestore (Schlussfixrunde)
  if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) return json(200, { users: [{ localId: USER, email: 't@example.com', emailVerified: true }] });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'test-token', expires_in: 3600 });
  // PayPal
  if (url === 'https://api-m.paypal.com/v1/oauth2/token') return json(200, { access_token: 'pp-token' });
  if (url === 'https://api-m.paypal.com/v1/notifications/verify-webhook-signature') {
    api.paypalGesehen.push(String(init.body));
    return json(200, { verification_status: api.paypalAntwort });
  }
  // Mollie
  if (url.startsWith('https://api.mollie.com/v2/payments/')) {
    const [id, unter] = url.slice('https://api.mollie.com/v2/payments/'.length).split('/').map(decodeURIComponent);
    if (unter) return json(200, { _embedded: { [unter]: api.mollieEmbedded.get(id)?.[unter] || [] } });
    return api.mollie.has(id) ? json(200, api.mollie.get(id)) : json(404, { title: 'Not Found' });
  }
  // SumUp
  if (url.startsWith('https://api.sumup.com/')) {
    if (!api.sumupKeyGueltig) return json(401, { title: 'Unauthorized' });
    if (url.startsWith('https://api.sumup.com/v0.1/me')) return json(200, { merchant_profile: { merchant_code: 'MTEST123' } });
    if (url.includes('/v2.1/merchants/MTEST123/transactions/history')) {
      api.sumupAnfragen.push(url);
      const q = new URL(url).searchParams;
      const seit = q.get('oldest_time');
      const limit = Number(q.get('limit') || 100);
      const offset = Number(q.get('offset') || 0);
      const alle = api.sumupTransaktionen.filter((t) => !seit || t.timestamp >= seit).sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1));
      const seite = alle.slice(offset, offset + limit);
      const links = offset + limit < alle.length ? [{ rel: 'next', href: `/v2.1/merchants/MTEST123/transactions/history?order=ascending&limit=${limit}&oldest_time=${encodeURIComponent(seit)}&offset=${offset + limit}` }] : [];
      return json(200, { items: seite, links });
    }
  }
  // PDF-Hosts (Ablefy und Fremde) und Storage
  if (api.pdfAntworten.has(url)) {
    api.pdfAbrufe.push(url);
    const res = api.pdfAntworten.get(url)(init);
    // Weiterleitungen wie fetch(): bei redirect 'manual' (oder 'error') bleibt die 3xx-Antwort stehen, sonst wird gefolgt
    if ([301, 302, 303, 307, 308].includes(res.status) && init.redirect !== 'manual' && res.headers.get('location')) return globalThis.fetch(new URL(res.headers.get('location'), url).href, init);
    return res;
  }
  if (url.startsWith('https://storage.googleapis.com/upload/')) { api.storageUploads++; return json(200, {}); }
  // Firestore
  if (url.startsWith(FS + ':commit')) {
    // Stufe 2a: Schreibvorgänge anwenden (update mit Maske, currentDocument.exists, increment-Transform), damit Zähler prüfbar sind
    const wr = JSON.parse(init.body || '{}').writes || [];
    if (api.fsCommitFehler) { const f = api.fsCommitFehler(wr); if (f) return f; }
    api.commits.push(wr);
    const vorher = new Map([...docs]);
    for (const x of wr) {
      if (x.delete) { docs.delete(x.delete.slice('projects/kontolux-ai/databases/(default)/documents/'.length)); continue; } // Korrektur AR M3: delete-Schreibvorgang
      if (!x.update) continue;
      const pfad = x.update.name.slice('projects/kontolux-ai/databases/(default)/documents/'.length);
      if (x.currentDocument?.updateTime && (!docs.has(pfad) || ut(pfad) !== x.currentDocument.updateTime)) { docs.clear(); for (const [k, v] of vorher) docs.set(k, v); return json(400, { error: { status: 'FAILED_PRECONDITION' } }); }
      if (x.currentDocument?.exists === true && !docs.has(pfad)) { docs.clear(); for (const [k, v] of vorher) docs.set(k, v); return json(404, { error: { status: 'NOT_FOUND' } }); }
      if (x.currentDocument?.exists === false && docs.has(pfad)) { docs.clear(); for (const [k, v] of vorher) docs.set(k, v); return json(409, { error: { status: 'ALREADY_EXISTS' } }); }
      const neu = { ...(docs.get(pfad) || {}) };
      const maske = x.updateMask?.fieldPaths?.map(feldSchluessel);
      const transforms = (x.updateTransforms || []).map((t) => ({ ...t, fieldPath: feldSchluessel(t.fieldPath) }));
      for (const [k, v] of Object.entries(x.update.fields || {})) if (!maske || maske.includes(k)) neu[k] = v;
      for (const k of maske || []) if (!(k in (x.update.fields || {})) && !transforms.some((t) => t.fieldPath === k)) delete neu[k]; // Maskenfeld ohne Wert löscht das Feld (wie Firestore)
      for (const t of transforms) if (t.increment) neu[t.fieldPath] = { integerValue: String((Number(neu[t.fieldPath]?.integerValue || 0)) + Number(t.increment.integerValue ?? t.increment.doubleValue)) };
      docs.set(pfad, neu); bump(pfad);
    }
    return json(200, { commitTime: new Date().toISOString(), writeResults: wr.map(() => ({})) });
  }
  if (url === FS + ':batchGet') {
    const liste = JSON.parse(init.body || '{}').documents || [];
    return json(200, liste.map((n) => { const pfad = n.slice('projects/kontolux-ai/databases/(default)/documents/'.length); return docs.has(pfad) ? { found: { name: n, fields: docs.get(pfad), updateTime: ut(pfad) }, readTime: new Date().toISOString() } : { missing: n, readTime: new Date().toISOString() }; }));
  }
  if (url === FS + ':runQuery') {
    // Sammlungsgruppen-Abfrage webhook_secrets (SumUp-Abgleich): nach Namen sortiert, startAt/limit, nur Namen
    const sq = JSON.parse(init.body || '{}').structuredQuery || {};
    if (sq.from?.[0]?.collectionId === 'webhook_secrets' && sq.from[0].allDescendants) {
      api.runQueryAnzahl++;
      const nach = sq.startAt?.values?.[0]?.referenceValue || null;
      const namen = [...docs.keys()].filter((k) => /^users\/[^/]+\/webhook_secrets\/[^/]+$/.test(k)).map((k) => `projects/kontolux-ai/databases/(default)/documents/${k}`).sort().filter((n) => !nach || n > nach).slice(0, sq.limit || 300);
      return json(200, namen.map((name) => ({ document: { name } })));
    }
    return json(200, []);
  }
  if (url.startsWith(FS + ':runQuery')) return json(200, []);
  // Stufe 2b-I: Abfrage unter users/{uid} (collectionId dokumente) mit EQUAL-Filter auf ein (verschachteltes) Feld, damit die Suche nach dem Original prüfbar ist
  if (url.startsWith(FS + '/users/') && url.endsWith(':runQuery') && method === 'POST') {
    if (api.fsFehler) { const fe = api.fsFehler(url, method); if (fe) return fe; }
    api.queries.push(String(init.body));
    const eltern = decodeURIComponent(url.slice(FS.length + 1, -':runQuery'.length));
    const sq = JSON.parse(init.body || '{}').structuredQuery || {};
    const f = sq.where?.fieldFilter;
    if (sq.from?.[0]?.collectionId !== 'dokumente' || !f || (f.op !== 'EQUAL' && f.op !== 'ARRAY_CONTAINS')) return json(200, [{ readTime: new Date().toISOString() }]);
    const feld = f.field.fieldPath.split('.');
    const wert = f.value.stringValue;
    // Korrektur AR (M3): orderBy __name__ aufsteigend und startAt (Cursor) wie Firestore
    const nachNamen = (sq.orderBy || []).some((o) => o.field?.fieldPath === '__name__');
    const nach = sq.startAt?.values?.[0]?.referenceValue || null;
    const treffer = [...docs.entries()].filter(([pfad]) => pfad.startsWith(eltern + '/dokumente/')).sort(([a], [b]) => (nachNamen ? (a < b ? -1 : a > b ? 1 : 0) : 0)).filter(([pfad]) => !nach || `projects/kontolux-ai/databases/(default)/documents/${pfad}` > nach).filter(([, fl]) => {
      let x = fl;
      for (let i = 0; i < feld.length; i++) { x = i === 0 ? x[feld[i]] : x?.mapValue?.fields?.[feld[i]]; if (!x) return false; }
      if (f.op === 'ARRAY_CONTAINS') return (x.arrayValue?.values || []).some((v) => v.stringValue === wert); // P5a Teil 2: array-contains auf bericht_zahlungsrefs
      return x.stringValue === wert;
    }).slice(0, sq.limit || 100);
    return json(200, treffer.length ? treffer.map(([pfad, fl]) => ({ document: { name: `projects/kontolux-ai/databases/(default)/documents/${pfad}`, fields: fl, updateTime: ut(pfad) } })) : [{ readTime: new Date().toISOString() }]);
  }
  if (url.startsWith(FS + '/')) {
    if (api.fsFehler) { const f = api.fsFehler(url, method); if (f) return f; }
    const [pfadRoh, query = ''] = url.slice(FS.length + 1).split('?');
    const pfad = decodeURIComponent(pfadRoh);
    const qs = new URLSearchParams(query);
    if (method === 'GET') {
      if (pfad.split('/').length % 2 === 1) return json(200, { documents: holeKind(pfad).map((k) => ({ name: `projects/kontolux-ai/databases/(default)/documents/${k}`, fields: docs.get(k) })) });
      return docs.has(pfad) ? json(200, { name: pfad, fields: docs.get(pfad), updateTime: ut(pfad) }) : json(404, { error: 'not found' });
    }
    if (method === 'DELETE') { docs.delete(pfad); return json(200, {}); }
    if (method === 'PATCH') {
      if (api.vorPatch) await api.vorPatch(pfad);
      const body = JSON.parse(init.body || '{}');
      if (qs.get('currentDocument.exists') === 'false' && docs.has(pfad)) return json(409, { error: 'exists' });
      if (qs.get('currentDocument.exists') === 'true' && !docs.has(pfad)) return json(404, { error: 'not found' });
      const mask = qs.getAll('updateMask.fieldPaths').map(feldSchluessel);
      const neu = mask.length ? { ...(docs.get(pfad) || {}) } : {};
      for (const [k, v] of Object.entries(body.fields || {})) if (!mask.length || mask.includes(k)) neu[k] = v;
      for (const k of mask) if (!(k in (body.fields || {}))) delete neu[k]; // Maskenfeld ohne Wert löscht das Feld (wie Firestore)
      docs.set(pfad, neu); bump(pfad);
      return json(200, { name: pfad, fields: neu });
    }
  }
  throw new Error('Unerwarteter fetch im Test: ' + method + ' ' + url);
};

export const TEST_TOKEN_KEY = 'test-token-encryption-key-0123456789';
const aesKey = () => crypto.createHash('sha256').update(TEST_TOKEN_KEY).digest();
export function verschluesselSync(klartext) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', aesKey(), iv);
  const ct = Buffer.concat([c.update(klartext, 'utf8'), c.final(), c.getAuthTag()]);
  return { ct: ct.toString('base64'), iv: iv.toString('base64') };
}
export function geheimnisLesen(doc, feld) {
  const ct = Buffer.from(w(doc, `${feld}_ct`), 'base64');
  const iv = Buffer.from(w(doc, `${feld}_iv`), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', aesKey(), iv);
  d.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]).toString('utf8');
}

export const kvMap = new Map();
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
export const env = {
  FIREBASE_ADMIN_CLIENT_EMAIL: 'test@example.iam.gserviceaccount.com',
  TOKEN_ENCRYPTION_KEY: TEST_TOKEN_KEY,
  FIREBASE_ADMIN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  PROFIL_KV: {
    get: async (k) => kvMap.get(k) ?? null,
    put: async (k, v) => { kvMap.set(k, String(v)); },
    delete: async (k) => { kvMap.delete(k); },
    list: async ({ prefix = '' } = {}) => ({ keys: [...kvMap.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  },
  ABO_KV: { get: async () => null, put: async () => {} },
  PDF_RESULTS: { get: async () => null, put: async () => {} },
};
export const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
export const worker = (await import('../worker.js')).default;

export const w = (f, k) => f?.[k]?.stringValue ?? f?.[k]?.doubleValue ?? f?.[k]?.booleanValue;
export function config(plattform, felder = {}, mwst = '19', uid = USER) {
  const ENC = verschluesselSync(URL_SECRET);
  const out = {};
  const SECRET_FELDER = ['client_secret', 'passphrase', 'webhook_secret', 'api_key', 'stripe_signing_secret'];
  for (const [k, v] of Object.entries(felder)) {
    if (SECRET_FELDER.includes(k) && v && v.stringValue !== undefined) {
      const e = verschluesselSync(v.stringValue);
      out[`${k}_ct`] = S(e.ct); out[`${k}_iv`] = S(e.iv);
    } else out[k] = v;
  }
  docs.set(`users/${uid}/webhook_secrets/${plattform}`, { url_secret_ct: S(ENC.ct), url_secret_iv: S(ENC.iv), enabled: { booleanValue: true }, ...(mwst ? { mwst_setting: S(mwst) } : {}), ...out });
  pauseSchalterAn(plattform);
}
// Plattform-Pause (05.12.2026): PayPal, CopeCart und Ablefy buchen nur mit Schalter integration_<plattform> 'an'. Die bestehenden Tests prüfen das Buchen,
// deshalb setzt config() den Schalter (ergänzt ein vorhandenes config/features). Die Pause selbst prüft test/plattform-pause.test.mjs.
export const PAUSE_SCHALTER = Object.freeze({ paypal: 'integration_paypal', copecart: 'integration_copecart', ablefy: 'integration_ablefy' });
export function pauseSchalterAn(plattform) {
  const name = PAUSE_SCHALTER[plattform];
  if (!name) return;
  const alt = docs.get('config/features') || { kern_max: S('aus'), version: { integerValue: '1' }, schema: { integerValue: '1' } };
  const felder = { ...(alt.features?.mapValue?.fields || {}), [name]: S('an') };
  docs.set('config/features', { ...alt, features: { mapValue: { fields: felder } } });
}
export async function post(plattform, body, headers = {}, secret = URL_SECRET) {
  const res = await worker.fetch(new Request(`https://worker.test/webhook/${plattform}/${USER}/${secret}`, { method: 'POST', headers: { 'CF-Connecting-IP': '198.51.100.' + (1 + Math.floor(Math.random() * 250)), ...headers }, body }), env, ctx); // wechselnde IP: die Bremse je IP soll die Tests nicht stören
  return { status: res.status, text: await res.text(), interneHeader: res.headers.has('X-Kontolux-Empfang') };
}
export async function settings(body) {
  const res = await worker.fetch(new Request('https://worker.test/webhook-settings', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer test-id-token', 'CF-Connecting-IP': '203.0.113.' + (1 + Math.floor(Math.random() * 200)) }, body: JSON.stringify(body) }), env, ctx);
  let b = null; try { b = await res.json(); } catch { /* leer */ }
  return { status: res.status, body: b };
}
export const belege = (quelle) => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && f.quelle?.stringValue === quelle).map(([, f]) => f);
export const empfang = (plattform) => w(docs.get(`users/${USER}/webhook_secrets/${plattform}`), 'letzter_empfang_art');
export const zuruecksetzen = () => { docs.clear(); versionen.clear(); kvMap.clear(); api.paypalGesehen.length = 0; api.runQueryAnzahl = 0; api.mollie.clear(); api.sumupTransaktionen.length = 0; api.sumupAnfragen.length = 0; api.pdfAntworten.clear(); api.pdfAbrufe.length = 0; api.storageUploads = 0; api.fsFehler = null; api.commits.length = 0; api.fsCommitFehler = null; api.vorPatch = null; api.queries.length = 0; api.mollieEmbedded.clear(); api.sumupKeyGueltig = true; api.paypalAntwort = 'SUCCESS'; };

export function stripeSigniert(body, secret, t = Math.floor(Date.now() / 1000)) {
  return { 'Stripe-Signature': `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}` };
}
export function shopifySigniert(topic, obj, secret, id = crypto.randomUUID()) {
  const body = JSON.stringify(obj);
  return { body, headers: { 'Content-Type': 'application/json', 'X-Shopify-Topic': topic, 'X-Shopify-Webhook-Id': id, 'X-Shopify-Hmac-Sha256': crypto.createHmac('sha256', secret).update(body).digest('base64') } };
}

// config/features mit den genannten Funktionen auf 'an' (Notausschalter-Dokument, wie es der Worker liest)
export function featureSetzen(namen, wert = 'an', kernMax = 'aus') {
  const felder = {};
  for (const n of Object.values(PAUSE_SCHALTER)) felder[n] = S('an'); // Plattform-Pause: bestehende Tests buchen weiter (ausdrücklich genannte Namen gehen vor)
  for (const n of namen) felder[n] = S(wert);
  docs.set('config/features', { kern_max: S(kernMax), features: { mapValue: { fields: felder } }, version: { integerValue: '1' }, schema: { integerValue: '1' } });
}
