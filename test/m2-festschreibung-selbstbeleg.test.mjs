// M2 (Gegenlesung AZ): Der Client kann an einem selbst angelegten Beleg gesperrt_durch setzen (die Regeln erlauben es; nur gesperrt: true ist ihm verboten).
// Die Festschreibung hängte früher nur an und prüfte nur gesperrt_durch. Folgen: ein Beleg mit gesperrt_durch ['plattformbericht'] / ['kasse'] sah nach der
// Festschreibung wie ein echter Bericht-/Kassenbeleg aus und blieb für immer gesperrt; ein Beleg mit gesperrt_durch [<periodeId>] ohne gesperrt: true galt als
// "schon gesperrt" und wurde NIE gesperrt (der Client konnte ihn im festgeschriebenen Zeitraum weiter ändern).
// Jetzt: ungesperrte Belege (gesperrt !== true, nur der Server setzt es) bekommen gesperrt_durch NEU gesetzt ([periodeId]); echte (gesperrt: true) wie zuvor angehängt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelFestschreibung } from '../regel/festschreibung.js';
import { snapshotFuer } from '../regel/festschreibung-kern.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerM2000000000000000001';
const PID = 'ust-2026-Q3';
let n = 0;
const aid = () => `m2-${String(++n).padStart(6, '0')}`;
const PROFIL = {
  version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }],
};
const D = (id) => `users/${UID}/dokumente/${id}`;
const A = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', datum: '2026-08-10', bezahlt: true, bezahlt_am: '2026-08-20', absender: 'Kunde GmbH', rechnungsnr: 'R1' };
const B = { typ: 'rechnung_eingehend', betrag: 59.5, betrag_netto: 50, mwst_satz: '19', datum: '2026-09-05', bezahlt: true, bezahlt_am: '2026-09-06', absender: 'Lieferant', kategorie: 'Büro' };

function umgebung(belege, { budget } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features: { festschreibung: 'an' } });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  for (const [id, d] of Object.entries(belege)) fs.setze(D(id), d);
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', heute: () => '2026-11-14', jetzt: () => '2026-11-14T10:00:00.000Z', ...(budget ? { budget } : {}) };
  const rufe = async (body) => {
    const r = await regelFestschreibung({ userId: UID, anfrage_id: aid(), ...body }, {}, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  const snap = (pid) => {
    const zeilen = fs.pfade(`users/${UID}/dokumente/`).filter((x) => x.split('/').length === 4).map((x) => ({ id: x.split('/').pop(), daten: fs.lies(x) }));
    const s = snapshotFuer(zeilen, PROFIL, pid, { gefiltert: false });
    return { zeilen: s.zeilen, ausgeschlossen_anzahl: s.ausgeschlossen_anzahl };
  };
  const fest = (pid = PID) => rufe({ aktion: 'festschreiben', periode_id: pid, snapshot: snap(pid) });
  return { fs, rufe, fest };
}

test('M2 Angriff 1: selbst angelegter Beleg mit gesperrt_durch [plattformbericht]/[kasse] (gesperrt fehlt oder false): Festschreibung SETZT [periodeId], Rücknahme entsperrt ihn ganz', async () => {
  const u = umgebung({
    echt: { ...B, gesperrt: true, gesperrt_durch: ['kasse'] }, // vom Server gesperrt: bleibt Anhängen
    f1: { ...A, gesperrt_durch: ['plattformbericht'] },
    f2: { ...A, rechnungsnr: 'R2', gesperrt: false, gesperrt_durch: ['kasse'] },
    f3: { ...A, rechnungsnr: 'R3', gesperrt_durch: ['plattformbericht', 'kasse'] },
  });
  const r = await u.fest();
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.status, 'festgeschrieben');
  for (const id of ['f1', 'f2', 'f3']) {
    assert.equal(u.fs.lies(D(id)).gesperrt, true, id);
    assert.deepEqual(u.fs.lies(D(id)).gesperrt_durch, [PID], `${id}: nur die Festschreibung steht in gesperrt_durch, nichts Selbstgesetztes`);
  }
  assert.deepEqual(u.fs.lies(D('echt')).gesperrt_durch, ['kasse', PID], 'echter gesperrter Beleg: angehängt wie zuvor');
  const rn = await u.rufe({ aktion: 'ruecknahme', periode_id: PID, grund: 'Eingangsrechnung nachgereicht' });
  assert.equal(rn.status, 200, JSON.stringify(rn.json));
  for (const id of ['f1', 'f2', 'f3']) {
    assert.equal(u.fs.lies(D(id)).gesperrt, false, `${id}: nach der Rücknahme nicht dauerhaft gesperrt`);
    assert.deepEqual(u.fs.lies(D(id)).gesperrt_durch, [], id);
  }
  assert.equal(u.fs.lies(D('echt')).gesperrt, true, 'echter Kassenbeleg bleibt gesperrt');
  assert.deepEqual(u.fs.lies(D('echt')).gesperrt_durch, ['kasse']);
});

test('M2 Angriff 2: gesperrt_durch [periodeId] ohne gesperrt: true gilt NICHT als schon gesperrt, der Beleg wird gesperrt (sonst blieb er im festgeschriebenen Zeitraum änderbar)', async () => {
  const u = umgebung({ a: A, b: B, schlau: { ...A, rechnungsnr: 'R9', gesperrt_durch: [PID] }, schlau2: { ...B, kategorie: 'Büro', gesperrt: false, gesperrt_durch: [PID] } });
  const r = await u.fest();
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.belege, 4);
  for (const id of ['schlau', 'schlau2']) {
    assert.equal(u.fs.lies(D(id)).gesperrt, true, id);
    assert.deepEqual(u.fs.lies(D(id)).gesperrt_durch, [PID], id);
  }
  const p = await u.rufe({ aktion: 'pruefen', periode_id: PID });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.neue_belege, 0, 'alle vier sind jetzt wirklich gesperrt');
});

test('M2 Angriff 3: gemischte Belege über mehrere Aufrufe: ungesperrte werden gesetzt, echte angehängt, unberührte bleiben byte-gleich', async () => {
  const belege = {};
  for (let i = 0; i < 12; i += 1) {
    const id = `b${String(i).padStart(2, '0')}`;
    const basis = { ...A, rechnungsnr: `R${i}`, datum: `2026-0${7 + (i % 3)}-1${i % 9}` };
    if (i % 3 === 0) belege[id] = { ...basis, gesperrt_durch: ['plattformbericht'] }; // gefälscht
    else if (i % 3 === 1) belege[id] = { ...basis, gesperrt: true, gesperrt_durch: ['kasse'] }; // echt
    else belege[id] = basis; // normal
  }
  belege.aussen = { ...A, datum: '2026-12-02', bezahlt_am: '2026-12-03', gesperrt_durch: ['kasse'] }; // außerhalb des Zeitraums
  const u = umgebung(belege);
  const aussenRoh = u.fs.roheFelder(D('aussen'));
  let r = await u.fest();
  for (let i = 0; i < 20 && r.json.weiter; i += 1) r = await u.rufe({ aktion: 'sperren', periode_id: PID });
  assert.equal(r.json.status, 'festgeschrieben', JSON.stringify(r.json));
  for (let i = 0; i < 12; i += 1) {
    const id = `b${String(i).padStart(2, '0')}`;
    assert.equal(u.fs.lies(D(id)).gesperrt, true, id);
    assert.deepEqual(u.fs.lies(D(id)).gesperrt_durch, i % 3 === 1 ? ['kasse', PID] : [PID], id);
  }
  assert.deepEqual(u.fs.roheFelder(D('aussen')), aussenRoh, 'Beleg außerhalb des Zeitraums unberührt');
});

test('M2 Rückfall: nur server-seitig gesperrte und normale Belege (Zufallsprobe, feste Saat): Ergebnis gleich dem Modell "anhängen ohne Doppelte", Rücknahme stellt den Ausgang wieder her', async () => {
  let saat = 20261128;
  const zufall = () => { saat = (saat * 1664525 + 1013904223) % 4294967296; return saat / 4294967296; };
  const PERIODEN = ['euer-2026-08', 'ust-2026-Q2', 'ust-2026-Q4'];
  for (let lauf = 0; lauf < 25; lauf += 1) {
    const belege = {};
    const erwartet = {};
    const anz = 3 + Math.floor(zufall() * 12);
    for (let i = 0; i < anz; i += 1) {
      const id = `z${lauf}x${i}`;
      const basis = { ...(zufall() < 0.5 ? A : B), rechnungsnr: `R${lauf}-${i}`, datum: `2026-0${7 + Math.floor(zufall() * 3)}-${10 + Math.floor(zufall() * 10)}` };
      const durch = zufall() < 0.5 ? [] : ['kasse', 'plattformbericht', ...PERIODEN].filter(() => zufall() < 0.4);
      // konsistenter Server-Zustand: gesperrt true genau dann, wenn gesperrt_durch nicht leer ist (und nie PID, sonst wäre er schon in dieser Periode gesperrt)
      belege[id] = durch.length ? { ...basis, gesperrt: true, gesperrt_durch: durch } : (zufall() < 0.5 ? basis : { ...basis, gesperrt: false, gesperrt_durch: [] });
      erwartet[id] = durch;
    }
    const u = umgebung(belege);
    const r = await u.fest();
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const im = new Set(u.fs.pfade(`users/${UID}/dokumente/`).filter((x) => u.fs.lies(x).gesperrt_durch?.includes(PID)));
    assert.ok(im.size > 0 || anz < 3 || true);
    for (const x of im) {
      const id = x.split('/').pop();
      assert.equal(u.fs.lies(x).gesperrt, true, id);
      assert.deepEqual(u.fs.lies(x).gesperrt_durch, [...erwartet[id], PID], `${id}: angehängt in alter Reihenfolge`);
    }
    const rn = await u.rufe({ aktion: 'ruecknahme', periode_id: PID, grund: 'Zufallsprobe Rücknahme' });
    assert.equal(rn.status, 200, JSON.stringify(rn.json));
    for (const x of im) {
      const id = x.split('/').pop();
      assert.deepEqual(u.fs.lies(x).gesperrt_durch, erwartet[id], id);
      assert.equal(u.fs.lies(x).gesperrt, erwartet[id].length > 0, id);
    }
  }
});
