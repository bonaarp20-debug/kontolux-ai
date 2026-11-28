// Stufe 2b-II (Worker), W1: Kurstabelle ust_kurse (BMF-Monatskurse). Parser, Link von der Portalseite, EZB-Gegenprobe, Ablage config/ust_kurse_<JJJJ>, Alarm, Tageslauf,
// Endpunkt POST /ust-kurs. Das CSV-Format ist nach der Beschreibung in J3 (ISO-8859-1, Semikolon, Dezimalkomma, "1,1202 USD", Fußnotenmarken im Kopf) NACHGEBAUT: die echte Datei
// war im Entwicklungslauf nicht abrufbar (Gate B2: gegen die echte CSV prüfen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  FEATURE, LIZENZ, QUELLE_TEXT, BMF_WAEHRUNGEN, bmfCsvLesen, csvLinkAusSeite, ezbMonatsmittel, abweichungBp, ustKurseTagesLauf, kursLesen, regelUstKurs, fuenfterWerktag, ustKursPfad,
} from '../regel/ust-kurse.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const KOPF = 'Land;Währung;Januar[1];Februar[2];März[3];April[4];Mai[5];Juni[6];Juli[7];August[8];September[9];Oktober[10];November[11];Dezember[12]';
const zeile = (land, w, werte) => `${land};1 Euro;${werte.map((x) => (x === null ? '' : `${x.replace('.', ',')} ${w}`)).join(';')}`;
// USD wie J3 (Jan bis Okt), GBP mit fünf Nachkommastellen, JPY, RUB ausgesetzt
const USD = ['1.1738', '1.1824', '1.1558', '1.1706', '1.1673', '1.1518', '1.1417', '1.1593', '1.1513', '1.1202', null, null];
const GBP = ['0.86828', '0.87100', '0.86500', '0.86000', '0.85700', '0.85300', '0.85100', '0.86700', '0.86400', '0.86828', null, null];
const JPY = ['182.10', '183.20', '181.90', '180.50', '179.80', '178.20', '177.60', '176.90', '175.40', '172.30', null, null];
function csvText(extra = [], { usd = USD, kopf = KOPF, bis = 10 } = {}) {
  const kappe = (liste) => liste.map((x, i) => (i < bis ? x : null));
  const sonst = ['AUD', 'BRL', 'CNY', 'DKK', 'HKD', 'INR', 'IDR', 'ISK', 'ILS', 'CAD', 'KRW', 'MYR', 'MXN', 'NZD', 'NOK', 'PHP', 'PLN', 'RON', 'SEK', 'CHF', 'SGD', 'ZAR', 'THB', 'CZK', 'TRY', 'HUF']
    .map((w, i) => zeile(`Land${i}`, w, Array.from({ length: 12 }, (_, m) => (m < bis ? `${(1 + i / 10 + m / 100).toFixed(4)}` : null))));
  return ['Umsatzsteuer-Umrechnungskurse 2026', '', kopf, zeile('USA', 'USD', kappe(usd)), zeile('UK', 'GBP', kappe(GBP)), zeile('Japan', 'JPY', kappe(JPY)), 'Russland;1 Euro;ausgesetzt;ausgesetzt;ausgesetzt;;;;;;;;;', ...sonst, ...extra, '', '[1] Fußnote Januar: Kurse am ersten Werktag des Folgemonats'].join('\r\n');
}
const latin1 = (t) => Buffer.from(t, 'latin1');
const SEITE = (v = 13) => `<html><body><a href="/Content/DE/Datensaetze/uu-kurse-2025-csv.csv?__blob=publicationFile&amp;v=2">2025</a>
<a href="/Content/DE/Datensaetze/uu-kurse-2026-csv.csv?__blob=publicationFile&amp;v=${v}" title="CSV">2026 CSV</a></body></html>`;

// EZB-Mehrwährungs-Abfrage: Monatsmittel soll zum BMF-Wert passen (Standard) oder abweichen
function ezbCsv(monat, werte) {
  const kopf = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE';
  const zeilen = [];
  for (const [w, kurs] of Object.entries(werte)) for (const tag of ['01', '02', '03']) zeilen.push(`EXR.D.${w}.EUR.SP00.A,D,${w},EUR,SP00,A,${monat}-${tag},${kurs}`);
  return [kopf, ...zeilen].join('\n');
}
const bmfMonate = bmfCsvLesen(csvText(), 2026).monate;
const ezbAlle = (monat, faktor = 1, ohne = []) => ezbCsv(monat, Object.fromEntries(Object.entries(bmfMonate[monat] || {}).filter(([w]) => !ohne.includes(w)).map(([w, k]) => [w, Number(k) * faktor])));

function umgebung({ config = { kern_max: 'an', features: { ust_kurse: 'an' } }, heute = '2026-11-03', bmf, ezb, csv = csvText(), seite = SEITE() } = {}) {
  const fs = fakeFirestore();
  if (config) fs.setze('config/features', config);
  const alarme = [];
  const aufrufe = [];
  const bmfFetch = bmf || (async (url) => {
    aufrufe.push(String(url));
    if (String(url).includes('umsatzsteuer-umrechnungskurse.html')) return new Response(seite, { status: 200 });
    if (String(url).includes('uu-kurse-2026-csv.csv')) return new Response(latin1(csv), { status: 200 });
    return new Response('nicht da', { status: 404 });
  });
  const ezbFetch = ezb || (async (url) => { aufrufe.push(String(url)); const m = /startPeriod=(\d{4}-\d{2})/.exec(String(url)); return new Response(ezbAlle(m ? m[1] : '2026-10'), { status: 200 }); });
  const kvM = new Map();
  const kv = { async get(k) { return kvM.has(k) ? kvM.get(k) : null; }, async put(k, v) { kvM.set(k, v); } };
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', heute: () => heute, jetzt: () => `${heute}T03:00:00.000Z`, bmfFetch, ezbFetch, kv, alarm: async (code, details) => { alarme.push({ code, details }); } };
  return { fs, deps, alarme, aufrufe, kvM };
}

test('W1 Parser: Kopf mit Fußnotenmarken, Dezimalkomma wird Punkt, Kurs bleibt Text (nie gerundet), GBP mit fünf Stellen, leere Monate fehlen, RUB ausgesetzt', () => {
  const r = bmfCsvLesen(csvText(), 2026);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.monate['2026-10'].USD, '1.1202');
  assert.equal(r.monate['2026-09'].USD, '1.1513');
  assert.equal(r.monate['2026-10'].GBP, '0.86828');
  assert.equal(r.monate['2026-03'].JPY, '181.90');
  assert.equal(r.monate['2026-11'], undefined, 'November ist leer');
  assert.equal(r.monate['2026-10'].RUB, undefined);
  assert.ok(r.waehrungen.length >= 29);
  assert.ok(r.ausgesetzt.includes('RUB'));
});

test('W1 Parser: ISO-8859-1 (März mit ä) und fremde Kopfzeile = Fehler, nie raten', () => {
  assert.equal(bmfCsvLesen(csvText().replace('März[3]', 'Mrz[3]'), 2026).ok, false);
  assert.equal(bmfCsvLesen(csvText([], { kopf: 'Land;Währung;1;2;3;4;5;6;7;8;9;10;11;12' }), 2026).ok, false);
  assert.equal(bmfCsvLesen('', 2026).ok, false);
  assert.equal(bmfCsvLesen('<html>nicht da</html>', 2026).ok, false);
});

test('W1 Parser: Zelle mit Ziffern in falschem Format macht die Datei ungültig (Format geändert), Text ohne Ziffern wird ignoriert', () => {
  const kaputt = csvText().replace('1,1202 USD', '1.1202 USD'); // Punkt statt Komma
  const r = bmfCsvLesen(kaputt, 2026);
  assert.equal(r.ok, false);
  assert.match(r.fehler, /ZELLE/);
  assert.equal(bmfCsvLesen(csvText().replace('1,1202 USD', '1,1202 EUR'), 2026).ok, false, 'Währung der Zeile wechselt');
  assert.equal(bmfCsvLesen(csvText().replace('1,1202 USD', '0,0000 USD'), 2026).ok, false, 'Kurs 0');
  // zu wenige Währungen
  const klein = [KOPF, zeile('USA', 'USD', USD)].join('\n');
  assert.equal(bmfCsvLesen(klein, 2026).ok, false);
});

test('W1 Link: der Versionsparameter wird jedes Mal von der Portalseite gelesen, nur Host bundesfinanzministerium.de, &amp; wird aufgelöst', () => {
  const l = csvLinkAusSeite(SEITE(14), 2026);
  assert.equal(l.url, 'https://www.bundesfinanzministerium.de/Content/DE/Datensaetze/uu-kurse-2026-csv.csv?__blob=publicationFile&v=14');
  assert.equal(l.version_param, '14');
  assert.equal(csvLinkAusSeite(SEITE(), 2027), null);
  assert.equal(csvLinkAusSeite('<a href="https://boese.example/uu-kurse-2026-csv.csv?v=1">x</a>', 2026), null);
  assert.equal(csvLinkAusSeite('<a href="//boese.example/uu-kurse-2026-csv.csv?v=1">x</a>', 2026), null);
});

test('W1 EZB-Gegenprobe: Monatsmittel je Währung aus der Mehrwährungs-CSV, Abweichung in Basispunkten', () => {
  const m = ezbMonatsmittel(ezbCsv('2026-10', { USD: 1.12, GBP: 0.87 }));
  assert.equal(Object.keys(m).sort().join(), 'GBP,USD');
  assert.ok(Math.abs(m.USD - 1.12) < 1e-9);
  assert.equal(abweichungBp('1.1202', 1.1202), 0);
  assert.equal(Math.round(abweichungBp('1.1258', 1.1202)), 50);
  assert.ok(abweichungBp('1.2000', 1.1202) > 50);
  assert.deepEqual(ezbMonatsmittel('Fehler'), {});
});

test('W1 fünfter Werktag: Montag bis Freitag ohne Feiertage', () => {
  assert.equal(fuenfterWerktag(2026, 11), '2026-11-06'); // 1.11. ist Sonntag: Mo 2, Di 3, Mi 4, Do 5, Fr 6
  assert.equal(fuenfterWerktag(2026, 10), '2026-10-07'); // 1.10. ist Donnerstag: Do 1, Fr 2, Mo 5, Di 6, Mi 7
});

test('W1 Tageslauf: Feature aus = nichts abgerufen, nichts geschrieben', async () => {
  const u = umgebung({ config: { kern_max: 'an', features: {} } });
  const r = await ustKurseTagesLauf(u.deps);
  assert.equal(r.aus, true);
  assert.equal(u.aufrufe.length, 0);
  assert.equal(u.fs.lies(ustKursPfad(2026)), null);
});

test('W1 Tageslauf: Januar bis Oktober 2026 werden mit Quelle, Hash und Lizenz abgelegt, Kurs als Text; November (leer) fehlt; ein zweiter Lauf schreibt nichts mehr', async () => {
  const u = umgebung();
  const r = await ustKurseTagesLauf(u.deps);
  assert.equal(r.fehler, undefined, JSON.stringify(r));
  const d = u.fs.lies(ustKursPfad(2026));
  assert.equal(d.jahr, 2026);
  assert.equal(d.lizenz, LIZENZ);
  assert.equal(d.quelle_text, QUELLE_TEXT);
  assert.deepEqual(Object.keys(d.monate).sort(), ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
  const okt = d.monate['2026-10'];
  assert.equal(okt.kurse.USD, '1.1202');
  assert.equal(okt.kurse.GBP, '0.86828');
  assert.equal(typeof okt.kurse.USD, 'string');
  assert.equal(okt.sha256, createHash('sha256').update(latin1(csvText())).digest('hex'));
  assert.equal(okt.version_param, '13');
  assert.match(okt.url, /uu-kurse-2026-csv\.csv\?__blob=publicationFile&v=13$/);
  assert.equal(okt.abruf, '2026-11-03T03:00:00.000Z');
  assert.equal(okt.pruefung.ezb_max_abweichung_bp, 0);
  assert.deepEqual(d.ausgesetzt, ['RUB']);
  assert.equal(u.alarme.length, 0);
  const n = u.aufrufe.length;
  const r2 = await ustKurseTagesLauf(u.deps);
  assert.deepEqual(r2.neu, []);
  assert.equal(u.aufrufe.length, n, 'nichts mehr zu holen: kein Abruf');
});

test('W1 EZB-Gegenprobe über 0,5 %: Monat wird nicht übernommen, Alarm, Rest des Jahres bleibt', async () => {
  const u = umgebung({ ezb: async (url) => { const m = /startPeriod=(\d{4}-\d{2})/.exec(String(url))[1]; return new Response(ezbAlle(m, m === '2026-10' ? 1.02 : 1), { status: 200 }); } });
  await ustKurseTagesLauf(u.deps);
  const d = u.fs.lies(ustKursPfad(2026));
  assert.equal(d.monate['2026-10'], undefined);
  assert.ok(d.monate['2026-09']);
  const a = u.alarme.find((x) => x.code === 'ezb_abweichung');
  assert.ok(a, JSON.stringify(u.alarme));
  assert.equal(a.details.monat, '2026-10');
});

test('W1 EZB nicht erreichbar: nichts übernommen (nie ungeprüft), Alarm erst nicht, nächster Lauf versucht es erneut', async () => {
  const u = umgebung({ ezb: async () => new Response('x', { status: 503 }) });
  const r = await ustKurseTagesLauf(u.deps);
  assert.equal(u.fs.lies(ustKursPfad(2026)), null);
  assert.deepEqual(r.neu, []);
  assert.ok(r.uebersprungen.includes('2026-10'));
});

test('W1 gespeicherter Monat wird nie überschrieben: eine abweichende Neuabfrage löst nur einen Alarm aus', async () => {
  const u = umgebung();
  await ustKurseTagesLauf(u.deps);
  const vorher = JSON.stringify(u.fs.lies(ustKursPfad(2026)));
  // neue CSV mit geändertem Oktoberwert, Dezember-Lauf (November ist dann fällig und fehlt noch)
  u.deps.bmfFetch = async (url) => (String(url).includes('.html') ? new Response(SEITE(15), { status: 200 }) : new Response(latin1(csvText([], { usd: [...USD.slice(0, 9), '1.1999', null, null] })), { status: 200 }));
  await ustKurseTagesLauf({ ...u.deps, heute: () => '2026-12-02', jetzt: () => '2026-12-02T03:00:00.000Z' });
  const nachher = u.fs.lies(ustKursPfad(2026));
  assert.equal(nachher.monate['2026-10'].kurse.USD, '1.1202');
  assert.equal(JSON.stringify(nachher), vorher);
  assert.ok(u.alarme.some((x) => x.code === 'kurs_geaendert' && x.details.monat === '2026-10' && x.details.waehrung === 'USD'));
});

test('W1 fehlt der Vormonat am fünften Werktag noch: Alarm (einmal je Tag); vorher kein Alarm', async () => {
  const bisSeptember = csvText([], { bis: 9 });
  const bmf = async (url) => (String(url).includes('.html') ? new Response(SEITE(), { status: 200 }) : new Response(latin1(bisSeptember), { status: 200 }));
  const u = umgebung({ heute: '2026-11-06', bmf });
  await ustKurseTagesLauf(u.deps);
  const d = u.fs.lies(ustKursPfad(2026));
  assert.ok(d.monate['2026-09'] && !d.monate['2026-10'], JSON.stringify(Object.keys(d?.monate || {})));
  assert.ok(u.alarme.some((x) => x.code === 'kurs_fehlt_5_werktag' && x.details.monat === '2026-10'), JSON.stringify(u.alarme));
  const anzahl = u.alarme.length;
  await ustKurseTagesLauf(u.deps);
  assert.equal(u.alarme.length, anzahl, 'am selben Tag kein zweiter Alarm');
  const v = umgebung({ heute: '2026-11-04', bmf });
  await ustKurseTagesLauf(v.deps);
  assert.ok(!v.alarme.some((x) => x.code === 'kurs_fehlt_5_werktag'));
});

test('W1 BMF-Seite ohne Link oder CSV-Format geändert: Alarm, nichts geschrieben', async () => {
  const a = umgebung({ seite: '<html>kein Link</html>' });
  await ustKurseTagesLauf(a.deps);
  assert.ok(a.alarme.some((x) => x.code === 'link_fehlt'));
  assert.equal(a.fs.lies(ustKursPfad(2026)), null);
  const b = umgebung({ csv: csvText().replace('Oktober[10]', 'Zehnter[10]') });
  await ustKurseTagesLauf(b.deps);
  assert.ok(b.alarme.some((x) => x.code === 'format_geaendert'));
  assert.equal(b.fs.lies(ustKursPfad(2026)), null);
  const c = umgebung({ bmf: async () => { throw new Error('Netz'); } });
  const rc = await ustKurseTagesLauf(c.deps);
  assert.equal(rc.fehler, 'abruf');
});

test('W1 kursLesen und Endpunkt: Kurs, Quelle, Lizenz, Beleginfo; ausgesetzte und unbekannte Währung; Monat fehlt mit Schätzung (Vormonat)', async () => {
  const u = umgebung();
  await ustKurseTagesLauf(u.deps);
  const k = await kursLesen(u.deps, '2026-10', 'USD');
  assert.equal(k.kurs, '1.1202');
  assert.equal(k.beleg.version_param, '13');
  assert.equal(await kursLesen(u.deps, '2026-11', 'USD'), null);
  const rufe = async (body) => { const r = await regelUstKurs({ userId: 'nutzerUK0000000000000001', ...body }, {}, {}, u.deps); return { status: r.status, json: await r.json() }; };
  let r = await rufe({ monat: '2026-10', waehrung: 'USD' });
  assert.equal(r.status, 200);
  assert.equal(r.json.kurs, '1.1202');
  assert.equal(r.json.quelle, 'BMF');
  assert.equal(r.json.lizenz, LIZENZ);
  assert.equal(r.json.quelle_text, QUELLE_TEXT);
  r = await rufe({ monat: '2026-11', waehrung: 'USD' });
  assert.equal(r.status, 404);
  assert.equal(r.json.fehler[0].code, 'KURS_NICHT_VERFUEGBAR');
  assert.deepEqual(r.json.schaetzung, { monat: '2026-10', kurs: '1.1202', nur_schaetzung: true });
  r = await rufe({ monat: '2026-10', waehrung: 'RUB' });
  assert.equal(r.status, 404);
  assert.equal(r.json.fehler[0].code, 'WAEHRUNG_AUSGESETZT');
  assert.equal((await rufe({ monat: '2026-10', waehrung: 'XXX' })).json.fehler[0].code, 'WAEHRUNG_UNGUELTIG');
  assert.equal((await rufe({ monat: '2026-13', waehrung: 'USD' })).json.fehler[0].code, 'MONAT_UNGUELTIG');
  assert.equal((await rufe({ monat: '2026-10', waehrung: 'USD', extra: 1 })).json.fehler[0].code, 'SCHLUESSEL_UNBEKANNT');
  assert.equal((await regelUstKurs({ monat: '2026-10', waehrung: 'USD' }, {}, {}, u.deps)).status, 401);
});

test('W1 Endpunkt: Feature ust_kurse aus = 503 FEATURE_AUS; KV-Zwischenspeicher bedient wiederholte Anfragen ohne Firestore', async () => {
  const aus = umgebung({ config: { kern_max: 'an', features: {} } });
  const r = await regelUstKurs({ userId: 'nutzerUK0000000000000001', monat: '2026-10', waehrung: 'USD' }, {}, {}, aus.deps);
  assert.equal(r.status, 503);
  assert.equal((await r.json()).fehler[0].grund, 'FEATURE_AUS');
  const u = umgebung();
  await ustKurseTagesLauf(u.deps);
  const body = { userId: 'nutzerUK0000000000000001', monat: '2026-10', waehrung: 'USD' };
  await regelUstKurs(body, {}, {}, u.deps);
  assert.ok([...u.kvM.keys()].includes('ustkurs:v1:2026-10:USD'));
  const vorher = u.fs.log.anfragen;
  const r2 = await regelUstKurs(body, {}, {}, u.deps);
  assert.equal((await r2.json()).kurs, '1.1202');
  assert.equal(u.fs.log.anfragen - vorher, 1, 'nur die Feature-Prüfung (config/features), der Kurs kommt aus dem KV');
});

// Gegenlesung AR N1: eine Währung, die in der EZB-Antwort fehlt, wird nie ungeprüft gespeichert (Parserfehler genau dieser Währung bliebe sonst unentdeckt)
test('N1 EZB-Antwort ohne eine Währung der BMF-Liste: der ganze Monat wird nicht übernommen, Alarm ezb_luecke, nächster Lauf versucht es erneut; mit vollständiger Antwort werden nur geprüfte Währungen gespeichert', async () => {
  const kurseOkt = Object.keys(bmfMonate['2026-10']);
  const fehlt = ['TRY', 'ZAR'].find((w) => kurseOkt.includes(w));
  assert.ok(fehlt, 'Testdaten enthalten TRY oder ZAR');
  const u = umgebung({ ezb: async (url) => { const m = /startPeriod=(\d{4}-\d{2})/.exec(String(url))[1]; return new Response(ezbAlle(m, 1, m === '2026-10' ? [fehlt] : []), { status: 200 }); } });
  const r = await ustKurseTagesLauf(u.deps);
  const d = u.fs.lies(ustKursPfad(2026));
  assert.equal(d.monate['2026-10'], undefined, 'Oktober nicht gespeichert');
  assert.ok(d.monate['2026-09'], 'ein vollständig geprüfter Monat wird gespeichert');
  assert.ok(r.uebersprungen.includes('2026-10'));
  const a = u.alarme.find((x) => x.code === 'ezb_luecke');
  assert.ok(a, JSON.stringify(u.alarme));
  assert.equal(a.details.monat, '2026-10');
  assert.equal(a.details.waehrung, fehlt);
  // vollständig: alle gespeicherten Währungen sind geprüft (stehen in pruefung.ezb_werte)
  const v = umgebung();
  await ustKurseTagesLauf(v.deps);
  const okt = v.fs.lies(ustKursPfad(2026)).monate['2026-10'];
  for (const w of Object.keys(okt.kurse)) assert.ok(okt.pruefung.ezb_werte[w] !== undefined, `${w} geprüft`);
});

test('N10 /ust-kurs: auch die dritte Schätzungsstufe (drei Monate zurück) findet ihren Kurs (Unteranfragen-Budget reicht für Config, Monat und drei Vormonate)', async () => {
  const u = umgebung();
  u.fs.setze('config/ust_kurse_2026', { jahr: 2026, lizenz: LIZENZ, quelle_text: QUELLE_TEXT, ausgesetzt: ['RUB'], monate: { '2026-07': { kurse: { USD: '1.1417' }, gz: null, datum_schreiben: null, url: 'u', version_param: '13', abruf: 'a', sha256: 's' } } });
  const r = await regelUstKurs({ userId: 'nutzerUK0000000000000001', monat: '2026-10', waehrung: 'USD' }, {}, {}, u.deps);
  assert.equal(r.status, 404);
  assert.deepEqual((await r.json()).schaetzung, { monat: '2026-07', kurs: '1.1417', nur_schaetzung: true });
});
