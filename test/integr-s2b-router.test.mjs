// Vierte Korrekturrunde H-1/M-1/M-2: neue Nutzerrouten über den ECHTEN Router (worker.fetch, mit dem body.token, das der Router bei jedem geschützten Pfad setzt),
// gleichzeitige Ablefy-Zustellung (Reservierung der Summe), Steuerteil UNBEKANNT an einer Erstattung. In-Memory-Firestore mit updateTime-Vorbedingungen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { steuerGueltig } from '../regel/drift.js';
import { zuruecksetzen, config, post, settings, belege, w, S, docs, USER, featureSetzen, worker, env, ctx } from './integr-s1-helfer.mjs';

const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const PROFIL = { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' };
const P = (id) => `users/${USER}/dokumente/${id}`;
let n = 0;
async function migration(body) {
  const res = await worker.fetch(new Request('https://worker.test/migration', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer test-id-token', 'CF-Connecting-IP': '203.0.113.' + (1 + Math.floor(Math.random() * 200)) }, body: JSON.stringify(body) }), env, ctx);
  let b = null; try { b = await res.json(); } catch { /* leer */ }
  return { status: res.status, body: b };
}
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-03-10', quelle: 'stripe_webhook', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'stripe:pi_1' };
const ERST = { typ: 'rechnung_eingehend', betrag: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', datum: '2026-05-12', quelle: 'stripe_webhook', absender: 'Stripe-Kunde', createdAt: '2026-05-12T09:00:00.000Z',
  erstattung: true, korrektur_art: 'erstattung', plattform_ref: 'stripe:re_1', erstattung_status: 'ohne_bezug', erstattung_grund: 'mehrdeutig', buchungstext: 're_1 / pi_1', name: 'Stripe-Rückerstattung' };
const bereit = () => { zuruecksetzen(); featureSetzen(['erstattung_korrektur'], 'an', 'an'); setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' }); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL); };
const aufruf = (extra = {}) => ({ aktion: 'erstattung_zuordnen', anfrage_id: `rt-${String(++n).padStart(6, '0')}`, erstattung_id: 'e1', ursprung_id: 'o1', ...extra });

test('H-1: erstattung_zuordnen über den echten Router (mit body.token): 200 zugeordnet, Korrekturbeleg geschrieben', async () => {
  bereit(); setze(P('o1'), ORIG); setze(P('e1'), ERST);
  const r = await migration(aufruf());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.code, 'zugeordnet');
  const e = dekodiereFelder(docs.get(P('e1')));
  assert.equal(e.steuer.bezug.korrigiert_beleg_id, 'o1');
  assert.equal(steuerGueltig(e, 'e1', PROFIL).gueltig, true);
});

test('H-1: über den Router bei Schalter aus 503 (nicht 400), unbekannter Schlüssel weiter 400', async () => {
  zuruecksetzen(); setze(P('o1'), ORIG); setze(P('e1'), ERST);
  assert.equal((await migration(aufruf())).status, 503);
  bereit(); setze(P('o1'), ORIG); setze(P('e1'), ERST);
  assert.equal((await migration(aufruf({ fremd: 1 }))).status, 400);
});

test('H-1: die übrigen Nutzerrouten laufen über den Router ohne Schlüsselfehler: klaerung_beleg, trennen_jetzt, url_erneuern, Satz ändern', async () => {
  zuruecksetzen(); featureSetzen(['integrationen_verwalten', 'beleg_formular'], 'an', 'schatten'); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL);
  const k = await migration({ aktion: 'klaerung_beleg', anfrage_id: 'rt-klaer-01', beleg_ids: ['x1'], antwort: { steuerwahl: 'inland_19' } });
  assert.equal(k.status, 200, JSON.stringify(k.body)); // N-B: konkreter Erfolg (beleg_formular an), nicht nur "nicht 400"
  assert.equal(k.body.je_beleg[0].code, 'fehlt');
  assert.equal((await settings({ action: 'url_erneuern', plattform: 'ablefy' })).status, 200);
  const sv = await settings({ action: 'save', plattform: 'ablefy', mwstSetting: '7', verkaufsmodell: 'eigener_name' });
  assert.equal(sv.status, 200, JSON.stringify(sv.body));
  assert.equal(w(docs.get(`users/${USER}/webhook_secrets/ablefy`), 'mwst_setting'), '7');
  assert.equal((await settings({ action: 'trennen_jetzt', plattform: 'ablefy' })).status, 200);
});

test('M-2: ein Steuerteil UNBEKANNT an der Erstattung (Umstellung/Kern-Modus an) ist keine Zuordnung: wird ersetzt; ein echter Korrekturbeleg bleibt BEREITS_ZUGEORDNET', async () => {
  bereit(); setze(P('o1'), ORIG);
  setze(P('o2'), { ...ORIG, plattform_ref: 'stripe:pi_2' });
  setze(P('e1'), { ...ERST, schema_version: 2, steuer: { richtung: 'eingang', beleg_art: 'rechnung', steuerfall: 'UNBEKANNT', unbekannt_grund: 'steuerfall_nicht_gewaehlt', unbekannt_detail: 'erstattung_ohne_bezug', migration: { flags: [], hinweise: [] } } });
  const r = await migration(aufruf());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.code, 'zugeordnet');
  const e = dekodiereFelder(docs.get(P('e1')));
  assert.equal(e.steuer.beleg_art, 'gutschrift_erteilt');
  assert.equal(e.steuer.steuerfall, 'A_INLAND_19');
  assert.equal((await migration(aufruf())).body.code, 'bereits_zugeordnet');
  const r2 = await migration(aufruf({ ursprung_id: 'o2' }));
  assert.equal(r2.status, 409);
  assert.equal(r2.body.fehler[0].code, 'BEREITS_ZUGEORDNET');
});

// ── M-1 Ablefy: gleichzeitige Zustellung ──────────────────────────────────────────────────────────────
const J = { 'Content-Type': 'application/json' };
const ev = (extra) => ({ order_id: 'O', created_at: '25.06.2026 14:54', revenue: '40.00', currency: 'EUR', product: { name: 'Kurs' }, ...extra });
const sende = (p) => post('ablefy', JSON.stringify(ev(p)), J);
const abfluss = () => Math.round(belege('ablefy_webhook').filter((b) => w(b, 'typ') === 'rechnung_eingehend').reduce((a, b) => a + (w(b, 'betrag') || 0), 0) * 100) / 100;
// wie Ablefy: bei 503 später erneut zustellen (höchstens 3 Wiederholungen)
async function zustellen(p) { let r; for (let i = 0; i < 4; i++) { r = await sende(p); if (r.status !== 503) return r; } return r; }

test('M-1 Ablefy P4: zwei Teilerstattungen gebucht, die letzte (40) und das Sammelereignis (120) gleichzeitig: Summe 120, nicht 160; die unterlegene Zustellung bekommt 503 und bucht bei Wiederholung nichts mehr', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende({ event: 'refund.successful', id: 'a', success_date: '2026-07-01T10:00Z' }); await sende({ event: 'refund.successful', id: 'b', success_date: '2026-07-02T10:00Z' });
  const l = [{ event: 'refund.successful', id: 'c', success_date: '2026-07-03T10:00Z' }, { event: 'order.installment.refunded', revenue: '120.00', success_date: '2026-07-03T10:00Z' }];
  const erst = await Promise.all(l.map((p) => sende(p)));
  assert.ok(erst.some((r) => r.status === 503), 'eine der gleichzeitigen Zustellungen wird zur Wiederholung zurückgestellt: ' + erst.map((r) => r.status));
  for (let i = 0; i < l.length; i++) if (erst[i].status === 503) assert.ok([200, 503].includes((await zustellen(l[i])).status));
  assert.equal(abfluss(), 120);
});

test('M-1 Ablefy P5: Sammelereignis (120) und erste Teilerstattung (40) gleichzeitig: Summe 120', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const l = [{ event: 'order.installment.refunded', revenue: '120.00', success_date: '2026-07-10T10:00Z' }, { event: 'refund.successful', id: 'a', success_date: '2026-07-01T10:00Z' }];
  const erst = await Promise.all(l.map((p) => sende(p)));
  assert.ok(erst.some((r) => r.status === 503), 'N-B: eine der gleichzeitigen Zustellungen wird zur Wiederholung zurückgestellt: ' + erst.map((r) => r.status));
  for (let i = 0; i < l.length; i++) if (erst[i].status === 503) await zustellen(l[i]);
  assert.equal(abfluss(), 120);
});

test('N-1 Ablefy: scheitert das Reservieren der Summe (Firestore-Fehler), antwortet der Handler 503 und bucht keinen Beleg; nach der Wiederholung ist die Summe da', async () => {
  zuruecksetzen(); const { api } = await import('./integr-s1-helfer.mjs'); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  api.fsCommitFehler = (wr) => (wr.some((x) => String(x.update?.name).includes('ablefy_summe_')) ? new Response('{}', { status: 500 }) : null);
  const r = await sende({ event: 'refund.successful', id: 'a', success_date: '2026-07-01T10:00Z' });
  api.fsCommitFehler = null;
  assert.equal(r.status, 503);
  assert.equal(belege('ablefy_webhook').length, 0);
  assert.equal((await sende({ event: 'refund.successful', id: 'a', success_date: '2026-07-01T10:00Z' })).status, 200);
  assert.equal(abfluss(), 40);
  assert.equal((await sende({ event: 'order.installment.refunded', revenue: '40.00', success_date: '2026-07-02T10:00Z' })).status, 200);
  assert.equal(abfluss(), 40, 'Sammelereignis über die schon gebuchte Summe bucht nichts nach');
});

// ── Fünfte Korrekturrunde (AE M-A, N-B, N-E): Reservierung je Ereignis idempotent, Rücknahmepfade ─────────────────────────────────────────────
const summeCent = () => { for (const [p, f] of docs) if (p.includes('ablefy_summe_')) return Number(f.cent?.integerValue); return null; };
const E1 = { event: 'refund.successful', id: 'a', success_date: '2026-07-01T10:00Z' };
// Abbruch nach der Reservierung nachgestellt: das Schreiben des Belegs scheitert und die Rücknahme der Summe scheitert ebenfalls (Reservierung bleibt ohne Beleg stehen)
async function abbruchNachReservierung(p) {
  const { api } = await import('./integr-s1-helfer.mjs');
  api.fsFehler = (url, method) => (method === 'PATCH' && url.includes('/dokumente/') ? new Response('{}', { status: 503 }) : null);
  api.fsCommitFehler = (wr) => (wr.some((x) => String(x.update?.name).includes('ablefy_summe_') && (x.updateTransforms || []).some((t) => Number(t.increment?.integerValue) < 0)) ? new Response('{}', { status: 500 }) : null);
  try { return await sende(p); } finally { api.fsFehler = null; api.fsCommitFehler = null; }
}

test('M-A (Probe P-C aus AE): Reservierung ohne Beleg bleibt stehen, die Wiederholung reserviert nicht noch einmal, das spätere Sammelereignis bucht den vollen Rest: 120, nicht 80', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await abbruchNachReservierung(E1);
  assert.equal(belege('ablefy_webhook').length, 0, 'kein Beleg nach dem Abbruch');
  assert.equal((await sende(E1)).status, 200); // Wiederholung
  assert.equal(abfluss(), 40);
  const nachWiederholung = summeCent();
  assert.equal((await sende({ event: 'order.installment.refunded', revenue: '120.00', success_date: '2026-07-05T10:00Z' })).status, 200);
  assert.equal(abfluss(), 120, 'das Sammelereignis bucht den vollen Rest');
  assert.equal(nachWiederholung, 4000, 'Wiederholung hat nicht doppelt reserviert');
});

test('N-B (Probe P-A aus AE): scheitert das Schreiben des Belegs, wird die Reservierung zurückgenommen (Summe 0); die Wiederholung bucht genau einmal', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const { api } = await import('./integr-s1-helfer.mjs');
  api.fsFehler = (url, method) => (method === 'PATCH' && url.includes('/dokumente/') ? new Response('{}', { status: 503 }) : null);
  const r1 = await sende(E1);
  api.fsFehler = null;
  assert.notEqual(r1.status, 200);
  assert.equal(summeCent(), 0, 'Rücknahme hat die Reservierung entfernt');
  assert.equal(abfluss(), 0);
  assert.equal((await sende(E1)).status, 200);
  assert.equal(abfluss(), 40);
  assert.equal(summeCent(), 4000);
});

test('N-B (Probe P-B aus AE): Beleg gebucht, aber nicht als verarbeitet markiert: die Wiederholung (Beleg schon da) lässt die Summe richtig (40, nicht 0 und nicht 80)', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const { api } = await import('./integr-s1-helfer.mjs');
  let n2 = 0;
  api.fsFehler = (url, method) => (method === 'PATCH' && url.includes('/webhook_processed/') && !url.includes('ablefy_') && n2++ === 0 ? new Response('{}', { status: 500 }) : null);
  await sende(E1);
  api.fsFehler = null;
  assert.equal(abfluss(), 40);
  assert.equal((await sende(E1)).status, 200);
  assert.equal(abfluss(), 40, 'Beleg nur einmal');
  assert.equal(summeCent(), 4000);
  assert.equal((await sende({ event: 'order.installment.refunded', revenue: '120.00', success_date: '2026-07-05T10:00Z' })).status, 200);
  assert.equal(abfluss(), 120);
});

test('N-E: ein gleichzeitiges Ereignis, das den erhöhten Stand einer später zurückgenommenen Reservierung gelesen hat, wird nicht still verworfen (503 statt 200 ignoriert)', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const { api } = await import('./integr-s1-helfer.mjs');
  // Ereignis A (Sammel 40) bucht; B (Einzel 40) liest den Stand nach A's Reservierung (cent 4000, gesamt 4000) und würde als ueber_gesamterstattung verworfen.
  // A's Beleg scheitert und die Reservierung wird zurückgenommen: B darf deshalb nicht mit 200 verworfen werden.
  let b = null; let schonGelaufen = false;
  // das Schreiben von A's Beleg läuft in den Hook: dort läuft B (liest den Stand mit A's Reservierung), danach scheitert A's Schreiben (Isolat-Abbruch) und A nimmt zurück
  api.vorPatch = async (pfad) => { if (pfad.includes('/dokumente/') && !schonGelaufen) { schonGelaufen = true; b = await sende({ event: 'refund.successful', id: 'b', success_date: '2026-07-02T10:00Z' }); throw new Error('Abbruch'); } };
  const a = await sende({ event: 'order.installment.refunded', revenue: '40.00', success_date: '2026-07-01T10:00Z' });
  api.vorPatch = null;
  assert.notEqual(a.status, 200);
  assert.equal(b.status, 503, 'B wird zur Wiederholung zurückgestellt, nicht verworfen: ' + b.status);
  assert.equal((await sende({ event: 'refund.successful', id: 'b', success_date: '2026-07-02T10:00Z' })).status, 200);
  assert.equal(abfluss(), 40);
});

// ── N-C: Firestore-Konflikte in allen echten Formen (400 FAILED_PRECONDITION, 409 ABORTED, 409 ALREADY_EXISTS) ──────────────────────────────────
for (const [http, status] of [[400, 'FAILED_PRECONDITION'], [409, 'ABORTED'], [409, 'ALREADY_EXISTS']]) {
  test(`N-C: Konflikt ${http} ${status} beim Schreiben: erstattung_zuordnen meldet 409 PARALLELER_AUFRUF, der Ablefy-Handler 503 (Wiederholung)`, async () => {
    const { api } = await import('./integr-s1-helfer.mjs');
    bereit(); setze(P('o1'), ORIG); setze(P('e1'), ERST);
    api.fsCommitFehler = (wr) => (wr.some((x) => String(x.update?.name).includes('/dokumente/e1')) ? new Response(JSON.stringify({ error: { status } }), { status: http }) : null);
    const r = await migration(aufruf());
    api.fsCommitFehler = null;
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.fehler[0].code, 'PARALLELER_AUFRUF');
    zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
    api.fsCommitFehler = (wr) => (wr.some((x) => String(x.update?.name).includes('ablefy_summe_')) ? new Response(JSON.stringify({ error: { status } }), { status: http }) : null);
    const a = await sende(E1);
    api.fsCommitFehler = null;
    assert.equal(a.status, 503);
    assert.equal(belege('ablefy_webhook').length, 0);
  });
}

test('N-C: der Mock antwortet bei verletzter updateTime-Vorbedingung wie Firestore mit 400 FAILED_PRECONDITION', async () => {
  bereit(); setze(P('o1'), ORIG); setze(P('e1'), ERST);
  const { api } = await import('./integr-s1-helfer.mjs');
  const gesehen = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (u, i) => { const r = await orig(u, i); if (String(u).endsWith(':commit') && r.status >= 400) gesehen.push([r.status, (await r.clone().json()).error?.status]); return r; };
  try {
    api.vorPatch = null;
    const r1 = await Promise.all([migration(aufruf()), migration(aufruf({ anfrage_id: 'rt-par-000002' }))]);
    assert.ok(r1.some((x) => x.status === 200));
  } finally { globalThis.fetch = orig; }
  assert.ok(gesehen.length > 0, 'ein Konflikt trat auf');
  for (const g of gesehen) assert.deepEqual(g, [400, 'FAILED_PRECONDITION']);
});

// ── N-A: die alte Einstufung bleibt im Protokoll nachvollziehbar ───────────────────────────────────────────────────────────────────────
test('N-A: erstattung_zuordnen ersetzt auch eine gewählte Einstufung (nicht nur UNBEKANNT); das Audit trägt vorher_hash und den alten Steuerfall', async () => {
  bereit(); setze(P('o1'), ORIG);
  setze(P('e1'), { ...ERST, schema_version: 2, steuer: { richtung: 'eingang', beleg_art: 'rechnung', steuerfall: 'E_INLAND_19', migration: { flags: [], hinweise: [] } } });
  const r = await migration(aufruf());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(dekodiereFelder(docs.get(P('e1'))).steuer.steuerfall, 'A_INLAND_19');
  const audit = [...docs.entries()].filter(([k]) => k.startsWith(`users/${USER}/audit_v2/e`)).map(([, f]) => dekodiereFelder(f)).find((x) => x.aktion === 'erstattung_zuordnen');
  assert.ok(audit);
  assert.match(audit.vorher_hash, /^[0-9a-f]{64}$/);
  assert.equal(audit.details.vorher_steuerfall, 'E_INLAND_19');
  assert.equal(audit.details.vorher_beleg_art, 'rechnung');
  const nullHash = (await import('../regel/audit.js')).hashVon;
  assert.notEqual(audit.vorher_hash, await nullHash(null), 'nicht mehr der Hash von "nichts"');
});
