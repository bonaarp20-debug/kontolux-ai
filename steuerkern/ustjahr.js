// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// ustjahr.js: Meldehilfe Umsatzsteuer-Jahreserklärung (Hauptvordruck USt 2 A), Kern -33 (Zweig ust-jahr, 08.12.2026).
//
//   ustJahrFuer(wirkungen, profil, jahr, optionen)  Zeilen zum Abschreiben, Abgleich mit den Voranmeldungen, Vorauszahlungssoll, Abschlusszahlung
//   UST_JAHR_ZEILEN                                  Zeilen des Jahrgangs mit Fundstelle (nur 2026; andere Jahre: tabelle null, keine Zeilen)
//
// Rein und neu: keine bestehende Funktion ändert ihr Ergebnis. Rechenweg (docs/roadmap-endspurt/22-ust-jahr-rechtsfragen.md):
//   - Jeder Voranmeldungszeitraum des Jahres wird mit ustvaFuer gerechnet (gleiche Wirkungen, gleiche Kern-Optionen wie die Voranmeldung). Die
//     Bemessungsgrundlagen des Jahres sind die Summen der genauen Cent-Werte der Zeiträume, eingetragen in vollen Euro (RUNDUNG_BASIS, wie USt 1 A);
//     die Steuer auf Zeile 24 bis 29 rechnet sich aus der Jahres-Bemessungsgrundlage (RUNDUNG_BASIS.steuer_quelle). § 13b-Steuer und Vorsteuer sind
//     Cent-Summen der Zeiträume.
//   - Unentgeltliche Wertabgaben (Kern-Option wertabgabe, steuerfall A_WERTABGABE) stehen in der Voranmeldung in Kz 81/86; im Jahresvordruck haben sie
//     eigene Zeilen (25/26 bzw. 28/29 je nach § 3 Abs. 1b oder Abs. 9a). Die Art kommt aus optionen.belege (Dokumentfeld wertabgabe.art); fehlt sie,
//     ist die Aufteilung „von Hand“.
//   - Was der Kern nicht oder nicht eindeutig einer Zeile zuordnet, steht in von_hand[] (Zeile, Grund, Betrag als Anhaltspunkt), nie als stille 0.
//   - Vorauszahlungssoll (Zeile 125) aus den festgeschriebenen Voranmeldungen (optionen.fest, Feld snapshot_ust: Kz 83 und Kz 39) plus einer im Profil
//     stehenden, aber nicht abgezogenen Sondervorauszahlung. Fehlt ein Pflicht-Zeitraum, gibt es kein Soll und keine Abschlusszahlung.
//   - Pflicht (§ 18 Abs. 3, § 19 Abs. 1 S. 2 UStG): Regelbesteuerung in mindestens einem Monat; Kleinunternehmer nur mit § 13b-Steuer (§ 18 Abs. 4a)
//     oder Aufforderung des Finanzamts (optionen.aufforderung === true, Angabe des Nutzers).
//   - Wahlrechte (Verzicht § 19 Abs. 3 in Zeile 18, Soll/Ist in Zeile 21, Verrechnung Zeile 22, ergänzende Angaben Zeile 23) werden nie vorbelegt.
// Frist (frist): sieben Monate nach Ablauf des Jahres (§ 149 Abs. 2 S. 1 AO), nächster Werktag (§ 108 Abs. 3 AO; optionen.istFeiertag wie frist10Tag).
// optionen: { regeln, istFeiertag, zeitraum_optionen: { 'JJJJ-MM'|'JJJJ-Qn': {eingaben, wechsel} }, fest: { 'ust-<periode>': doc }, belege: [Kern-Belege], aufforderung }

import { basisInEuro, ustAusNetto } from './geld.js';
import { periodenEnde, periodenStart, ustPeriodeFuer, formatDatum, naechsterWerktag } from './daten.js';
import { statusAm, voranmeldungAm, kz70Datum, versteuerungAm, kz39Offen } from './steuerprofil.js';
import { ustvaFuer, ustvaPerioden } from './ustva.js';
import { RUNDUNG_BASIS, SATZ_REGEL_BP, SATZ_ERMAESSIGT_BP } from './tabellen.js';
import { pruefeWirkungen, regelAn } from './wirkung.js';

const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const istDatumText = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const pad = (n, l) => String(n).padStart(l || 2, '0');

function frieren(x) {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const k of Object.keys(x)) frieren(x[k]);
  }
  return x;
}

// ---------------------------------------------------------------------------------------------
// Zeilen USt 2 A 2026. Fundstelle: ELSTER-Hilfe „Anleitung zur Umsatzsteuererklärung 2026“ (amtliche ELSTER-Seite, Abruf 11.11.2026),
// docs/quellen/elster-hilfe-ust-erklaerung-2026.md, Datei-Zeile der Überschrift „Zeile n“. Kennzahlen: Der BMF-Vordruck USt 2 A 2026 (29.12.2025)
// liegt nicht im Repo (Abruf 08.12.2026: HTTP 503); darum kz: null. Die Zeilennummern sind die Zeilen des Formulars in Mein ELSTER.
// ---------------------------------------------------------------------------------------------
const F_HILFE = 'docs/quellen/elster-hilfe-ust-erklaerung-2026.md';
const zl = (z, datei, bez, extra) => ({ z, kz: null, bez, quelle: `ELSTER-Hilfe Umsatzsteuererklärung 2026, Zeile ${z} (${F_HILFE}, Datei-Zeile ${datei})`, ...(extra || {}) });

const ZEILEN_2026 = [
  zl(18, 62, 'Datum des Wechsels von der Kleinunternehmer-Regelung zur Regelbesteuerung', { art: 'datum' }),
  zl(21, 74, 'Besteuerung nach vereinbarten oder vereinnahmten Entgelten', { art: 'wahl' }),
  zl(22, 82, 'Verrechnung des Erstattungsbetrags erwünscht / Abtretung', { art: 'wahl' }),
  zl(23, 86, 'Ergänzende Angaben zur Steuererklärung', { art: 'wahl' }),
  zl(24, 104, 'Steuerpflichtige Lieferungen und sonstige Leistungen zum allgemeinen Steuersatz', { art: 'bemessung', satz_bp: SATZ_REGEL_BP }),
  zl(25, 117, 'Unentgeltliche Wertabgaben nach § 3 Abs. 1b UStG zum allgemeinen Steuersatz', { art: 'bemessung', satz_bp: SATZ_REGEL_BP }),
  zl(26, 123, 'Unentgeltliche Wertabgaben nach § 3 Abs. 9a UStG zum allgemeinen Steuersatz', { art: 'bemessung', satz_bp: SATZ_REGEL_BP }),
  zl(27, 129, 'Steuerpflichtige Lieferungen und sonstige Leistungen zum ermäßigten Steuersatz', { art: 'bemessung', satz_bp: SATZ_ERMAESSIGT_BP }),
  zl(28, 142, 'Unentgeltliche Wertabgaben nach § 3 Abs. 1b UStG zum ermäßigten Steuersatz', { art: 'bemessung', satz_bp: SATZ_ERMAESSIGT_BP }),
  zl(29, 148, 'Unentgeltliche Wertabgaben nach § 3 Abs. 9a UStG zum ermäßigten Steuersatz', { art: 'bemessung', satz_bp: SATZ_ERMAESSIGT_BP }),
  zl(30, 154, 'Lieferungen und sonstige Leistungen zum Steuersatz von 0 % (§ 12 Abs. 3 UStG)', { art: 'bemessung', satz_bp: 0 }),
  zl(39, 263, 'Nachsteuer auf Anzahlungen aus der Kleinunternehmerzeit eines Vorjahres', { art: 'steuer' }),
  zl(42, 274, 'Steuerfreie innergemeinschaftliche Lieferungen an Abnehmer mit USt-IdNr.', { art: 'bemessung' }),
  zl(45, 287, 'Steuerfreie Ausfuhrlieferungen', { art: 'bemessung' }),
  zl(53, 343, 'Steuerfreie Umsätze als Kleinunternehmer (§ 19 Abs. 1 UStG)', { art: 'bemessung' }),
  zl(71, 487, 'Sonstige Leistungen eines im übrigen Gemeinschaftsgebiet ansässigen Unternehmers (§ 13b Abs. 1 UStG)', { art: 'bemessung_steuer' }),
  zl(73, 517, 'Andere Leistungen, für die du die Steuer als Leistungsempfänger schuldest (§ 13b Abs. 2 UStG, u. a. Leistungen von Unternehmern aus dem Drittland)', { art: 'bemessung_steuer' }),
  zl(80, 698, 'Nicht steuerbare sonstige Leistungen im übrigen Gemeinschaftsgebiet (Leistungsempfänger schuldet die Steuer)', { art: 'bemessung' }),
  zl(81, 702, 'Übrige nicht steuerbare Umsätze (Leistungsort nicht im Inland)', { art: 'bemessung' }),
  zl(84, 719, 'Minderung der Bemessungsgrundlage wegen Uneinbringlichkeit (zusätzlich zu den Zeilen 24 bis 33)', { art: 'bemessung' }),
  zl(85, 732, 'Vorsteuer aus Rechnungen anderer Unternehmer', { art: 'steuer' }),
  zl(89, 763, 'Vorsteuer aus Leistungen nach § 13b UStG', { art: 'steuer' }),
  zl(94, 790, 'Minderung der Vorsteuer wegen Uneinbringlichkeit (zusätzlich, in Zeile 85 enthalten)', { art: 'steuer' }),
  zl(121, 861, 'Beträge nach dem Wechsel von der Regelbesteuerung zur Kleinunternehmer-Regelung', { art: 'steuer' }),
  zl(125, 872, 'Vorauszahlungssoll (Summe der angemeldeten Vorauszahlungen und Überschüsse einschließlich Sondervorauszahlung)', { art: 'steuer' }),
  zl(126, 877, 'Abschlusszahlung / Erstattung', { art: 'steuer' }),
];

// Zeilen, die Kontolux nie rechnet (Kontolux erfasst diese Sachverhalte nicht). Stehen immer in der Ansicht, mit Grund-Code.
const NICHT_ERFASST_2026 = [
  { z: '31, 32', grund: 'wertabgabe_0' }, { z: '33', grund: 'andere_saetze' }, { z: '34 bis 36', grund: 'land_forst' }, { z: '37', grund: 'reise_25' },
  { z: '38', grund: 'differenz_25a' }, { z: '40', grund: 'nachsteuer_2020' }, { z: '43, 44', grund: 'neue_fahrzeuge' }, { z: '46 bis 49', grund: 'steuerfrei_mit_vst' },
  { z: '51, 52, 54', grund: 'steuerfrei_ohne_vst' }, { z: '55 bis 61', grund: 'ig_erwerb' }, { z: '63', grund: 'auslagerung' }, { z: '65 bis 69', grund: 'dreieck' },
  { z: '72', grund: 'grunderwerb_13b' }, { z: '75', grund: 'option_9' }, { z: '76', grund: 'leistender_13b' }, { z: '77, 78', grund: 'eu_privat_bis_10000' },
  { z: '79', grund: 'geschaeftsveraeusserung' }, { z: '82', grund: 'eu_ku' }, { z: '83', grund: 'luftverkehr' }, { z: '86 bis 88', grund: 'vst_erwerb_einfuhr_lager' },
  { z: '90 bis 92', grund: 'vst_sonder' }, { z: '96 bis 107', grund: 'berichtigung_15a' },
];

export const UST_JAHR_ZEILEN = frieren({
  '2026': {
    jahr: 2026,
    zeilen: ZEILEN_2026,
    nicht_erfasst: NICHT_ERFASST_2026,
    quelle: `ELSTER-Hilfe „Anleitung zur Umsatzsteuererklärung 2026“, https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ust_ufa_50_2026 (${F_HILFE})`,
    abruf: '2026-11-11',
    kennzahlen: 'fehlen: BMF-Vordruck USt 2 A 2026 (29.12.2025) nicht im Repo',
    format: { bemessungsgrundlage: 'volle Euro ohne Cent (Zeile 24, Datei-Zeile 107)', negative_betraege: 'mit Minuszeichen (Datei-Zeile 52)' },
    gueltig_von: '2026-01-01',
    gueltig_bis: '2026-12-31',
    konfidenz: 'A',
  },
});

function tabelleFuer(jahr) {
  const t = UST_JAHR_ZEILEN[String(jahr)];
  return t && Array.isArray(t.zeilen) ? t : null;
}

function zeileAus(tabelle, z, extra) {
  const e = tabelle ? tabelle.zeilen.find((r) => r.z === z) : null;
  return { z, kz: e ? e.kz : null, bez: e ? e.bez : null, quelle: e ? e.quelle : null, art: e ? e.art : null, ...extra };
}

const add = (a, b) => { const c = a + b; return Number.isSafeInteger(c) ? c : null; };

// Voranmeldungszeiträume des Jahres nach dem Profil (Monat oder Quartal je Monatsende); pflicht = Regelbesteuerung am Ende des Zeitraums.
function zeitraeumeDesJahres(profil, jahr, ws, optionen) {
  const J = pad(jahr, 4);
  const nachP = new Map();
  for (let m = 1; m <= 12; m++) {
    const ende = periodenEnde(`${J}-${pad(m)}`);
    const va = voranmeldungAm(profil, ende);
    const p = ustPeriodeFuer(ende, va.zeitraum === 'monat' ? 'monat' : 'quartal');
    const st = statusAm(profil, periodenEnde(p)).status;
    const alt = nachP.get(p);
    nachP.set(p, { periode: p, pflicht: st === 'regel' || (alt ? alt.pflicht : false), ku: st === 'ku', unbestaetigt: !va.zeitraum || (alt ? alt.unbestaetigt : false) });
  }
  // Zeiträume mit Wirkungen, die nicht zum Profil passen (Wechsel Monat/Quartal), kommen dazu: der Kern rechnet sie, also zählen sie
  let mitW = [];
  try { mitW = ustvaPerioden(ws, profil, jahr, { ...nurRegeln(optionen), mitAusgeschlossenen: true }); } catch (_) { mitW = []; }
  for (const p of mitW) {
    if (Number(p.slice(0, 4)) !== jahr || nachP.has(p)) continue;
    nachP.set(p, { periode: p, pflicht: statusAm(profil, periodenEnde(p)).status === 'regel', ku: statusAm(profil, periodenEnde(p)).status === 'ku', unbestaetigt: false, nur_wirkungen: true });
  }
  return [...nachP.values()].sort((a, b) => (periodenStart(a.periode) < periodenStart(b.periode) ? -1 : periodenStart(a.periode) > periodenStart(b.periode) ? 1 : (a.periode < b.periode ? -1 : 1)));
}
const nurRegeln = (o) => (istObjekt(o) && istObjekt(o.regeln) ? { regeln: o.regeln } : {});

function betragAus(zeilen, kz) {
  if (!Array.isArray(zeilen)) return null;
  const z = zeilen.find((r) => istObjekt(r) && String(r.kz) === kz);
  if (!z) return 0; // Zeilen mit 0 dürfen im Snapshot fehlen (Vertrag W0)
  return Number.isSafeInteger(z.betrag_cent) ? z.betrag_cent : null;
}

// Festschreibung eines Zeitraums lesen: { kz83, kz39, kz64, kz65, kz69, abgegeben, geaendert } oder null (nicht festgeschrieben/kaputt)
function angemeldet(fest, periode) {
  const d = istObjekt(fest) ? fest[`ust-${periode}`] : null;
  if (!istObjekt(d) || d.status !== 'festgeschrieben' || !Array.isArray(d.snapshot_ust)) return null;
  const s = d.snapshot_ust;
  const kz83 = betragAus(s, '83');
  const kz39 = betragAus(s, '39');
  if (kz83 === null || kz39 === null) return null;
  return {
    kz83_cent: kz83, kz39_cent: kz39,
    abgegeben: istObjekt(d.abgegeben) && istDatumText(d.abgegeben.datum) ? d.abgegeben.datum : null,
    geaendert: istObjekt(d.pruefung) && d.pruefung.belege_geaendert === true,
  };
}

const kzWert = (u, kz) => (u && istObjekt(u.kennzahlen) && Number.isSafeInteger(u.kennzahlen[kz]) ? u.kennzahlen[kz] : 0);

export function ustJahrFuer(wirkungen, profil, jahr, optionen) {
  const opt = istObjekt(optionen) ? optionen : {};
  const leer = (status, extra) => ({ jahr, status, tabelle: null, pflicht: null, zeilen: [], von_hand: [], nicht_erfasst: [], hinweise: [], ...extra });
  if (!Number.isSafeInteger(jahr) || jahr < 2000 || jahr > 2100) return leer('jahr_ungueltig');
  if (!istObjekt(profil) || !Array.isArray(profil.status_verlauf) || !profil.status_verlauf.length) return leer('profil_fehlt');
  const J = pad(jahr, 4);
  const tabelle = tabelleFuer(jahr);
  const hinweise = [];
  if (!tabelle) hinweise.push('UST_JAHR_VORDRUCK_FEHLT');
  const mod = RUNDUNG_BASIS.modus;
  const ausGerundet = RUNDUNG_BASIS.steuer_quelle === 'gerundete_basis';
  const ws = pruefeWirkungen(wirkungen).ok;

  // --- Status im Jahr (Monatsende), Pflicht ---
  let regelMonate = 0;
  let kuMonate = 0;
  let unbekannt = 0;
  for (let m = 1; m <= 12; m++) {
    const st = statusAm(profil, periodenEnde(`${J}-${pad(m)}`)).status;
    if (st === 'regel') regelMonate++; else if (st === 'ku') kuMonate++; else unbekannt++;
  }
  const imJahr = (w) => typeof w.periode === 'string' && w.periode.slice(0, 4) === J;
  const rcImJahr = ws.some((w) => w.welt === 'ust' && imJahr(w) && w.status === 'berechnet' && w.rolle === 'rc_umsatz');
  let pflicht;
  if (regelMonate > 0) pflicht = { art: 'regel' };
  else if (unbekannt === 12 || (unbekannt > 0 && kuMonate === 0)) pflicht = { art: 'unbekannt' };
  else if (rcImJahr) pflicht = { art: 'ku_13b' };
  else if (opt.aufforderung === true) pflicht = { art: 'ku_aufforderung' };
  else pflicht = { art: 'ku_keine' };
  if (unbekannt > 0 && pflicht.art !== 'unbekannt') hinweise.push('UST_JAHR_STATUS_LUECKE');
  if (pflicht.art === 'ku_keine' || pflicht.art === 'unbekannt') {
    return leer(pflicht.art === 'unbekannt' ? 'profil_fehlt' : 'keine_pflicht', { tabelle: tabelle ? { jahr: tabelle.jahr, quelle: tabelle.quelle } : null, pflicht, hinweise });
  }

  // --- Zeiträume rechnen ---
  const zr = zeitraeumeDesJahres(profil, jahr, ws, opt);
  const zo = istObjekt(opt.zeitraum_optionen) ? opt.zeitraum_optionen : {};
  const ust = [];
  for (const z of zr) {
    const eigene = istObjekt(zo[z.periode]) ? zo[z.periode] : {};
    let u = null;
    try { u = ustvaFuer(ws, profil, z.periode, { ...eigene, ...nurRegeln(opt) }); } catch (_) { u = null; }
    ust.push({ ...z, u });
  }

  // --- Summen der Zeiträume je Kennzahl der Voranmeldung ---
  const summe = (kz) => { let s = 0; for (const x of ust) { s = add(s, kzWert(x.u, kz)); if (s === null) return null; } return s; };
  const ueberlauf = [];
  const S = {};
  for (const kz of ['81', '86', '87', '41', '43', '21', '45', '48', '46', '47', '84', '85', '67', '66', '50', '37', '64', '65', '69', '39', 'Z48']) {
    const s = summe(kz);
    if (s === null) { ueberlauf.push(kz); S[kz] = 0; } else S[kz] = s;
  }

  // --- Ausgeschlossene Belege und Zwischenwerte der Zeiträume ---
  const ausg = new Map();
  for (const x of ust) {
    if (!x.u) { ausg.set(`_fehler_${x.periode}`, { beleg_id: null, periode: x.periode, grund: 'zeitraum_nicht_gerechnet' }); continue; }
    for (const a of x.u.ausgeschlossene || []) { const k = `${a.beleg_id}|${a.grund}`; if (!ausg.has(k)) ausg.set(k, { beleg_id: a.beleg_id, periode: x.periode, grund: a.grund || null, status: a.status }); }
    for (const h of x.u.hinweise || []) if (!hinweise.includes(h)) hinweise.push(h);
  }
  if (ueberlauf.length) ausg.set('_ueberlauf', { beleg_id: null, periode: null, grund: 'summe_ueberlauf' });

  const vonHand = [];
  // --- Unentgeltliche Wertabgaben aus Kz 81/86 herauslösen ---
  const artVon = new Map();
  for (const b of Array.isArray(opt.belege) ? opt.belege : []) if (istObjekt(b) && typeof b.id === 'string' && istObjekt(b.wertabgabe) && typeof b.wertabgabe.art === 'string') artVon.set(b.id, b.wertabgabe.art);
  const wa = { 25: { b: 0, l: [] }, 26: { b: 0, l: [] }, 28: { b: 0, l: [] }, 29: { b: 0, l: [] } };
  const waOhneArt = { b: 0, l: [] };
  const zrSet = new Set(zr.map((x) => x.periode));
  for (const w of ws) {
    if (w.welt !== 'ust' || w.status !== 'berechnet' || w.steuerfall !== 'A_WERTABGABE' || w.rolle !== 'umsatz' || (w.kz !== 81 && w.kz !== 86) || !zrSet.has(w.periode)) continue;
    const art = artVon.get(w.beleg_id);
    const regelSatz = w.kz === 81;
    const ziel = art === 'sache' ? (regelSatz ? 25 : 28) : (art === 'nutzung' || art === 'leistung') ? (regelSatz ? 26 : 29) : null;
    if (ziel === null) { waOhneArt.b += w.netto_cent; if (!waOhneArt.l.includes(w.beleg_id)) waOhneArt.l.push(w.beleg_id); continue; }
    wa[ziel].b += w.netto_cent;
    if (!wa[ziel].l.includes(w.beleg_id)) wa[ziel].l.push(w.beleg_id);
  }
  if (waOhneArt.l.length) vonHand.push({ z: '25, 26, 28, 29', grund: 'wertabgabe_art_fehlt', betrag_cent: waOhneArt.b, belege: waOhneArt.l.sort() });

  // --- Zeilen ---
  const zeilen = [];
  const steuerAus = (basisCent, satz) => {
    const euro = basisInEuro(basisCent, mod);
    return { basis_cent: basisCent, basis_euro: euro, steuer_cent: ausGerundet ? ustAusNetto(euro * 100, satz) : ustAusNetto(basisCent, satz), steuer_genau_cent: ustAusNetto(basisCent, satz), steuer_elster_cent: ustAusNetto(euro * 100, satz) };
  };
  const bemZeile = (z, basisCent, satz, extra) => zeileAus(tabelle, z, { ...(satz ? steuerAus(basisCent, satz) : { basis_cent: basisCent, basis_euro: basisInEuro(basisCent, mod) }), ...(extra || {}) });
  const b24 = S['81'] - wa[25].b - wa[26].b;
  const b27 = S['86'] - wa[28].b - wa[29].b;
  // Ohne Wertabgabe mit Art gilt: Zeile 24 = Summe Kz 81 (enthält ggf. Wertabgaben ohne Art, die stehen in von_hand)
  const regelJahr = pflicht.art === 'regel';
  if (regelJahr || b24 !== 0) zeilen.push(bemZeile(24, b24, SATZ_REGEL_BP)); // Kleinunternehmer (§ 18 Abs. 4a) ohne steuerpflichtige Umsätze: keine Zeile 24/27
  for (const z of [25, 26]) if (wa[z].l.length) zeilen.push(bemZeile(z, wa[z].b, SATZ_REGEL_BP, { belege: wa[z].l.sort() }));
  if (regelJahr || b27 !== 0) zeilen.push(bemZeile(27, b27, SATZ_ERMAESSIGT_BP));
  for (const z of [28, 29]) if (wa[z].l.length) zeilen.push(bemZeile(z, wa[z].b, SATZ_ERMAESSIGT_BP, { belege: wa[z].l.sort() }));
  if (S['87'] !== 0) zeilen.push(bemZeile(30, S['87'], 0));

  // Kz 65 (Zeile 39 nur bei bestätigtem Kz-65-Vorschlag aus der Kleinunternehmerzeit, Variante B); andere Eingaben in Kz 65 sind nicht eindeutig (Zeile 39 oder 40)
  let z39 = 0;
  let k65Rest = 0;
  for (const x of ust) {
    if (!x.u) continue;
    const k65 = kzWert(x.u, '65');
    const ausVorschlag = x.u.kz65_variante === 'B' && istObjekt(x.u.kz65_vorschlag) && x.u.kz65_vorschlag.variante_b && k65 === x.u.kz65_vorschlag.variante_b.kz65_cent;
    if (ausVorschlag) z39 += k65; else k65Rest += k65;
    if (x.u.kz65_vorschlag && x.u.kz65_vorschlag.belege && x.u.kz65_vorschlag.belege.length && x.u.kz65_variante !== 'B' && x.u.kz65_variante !== 'A') vonHand.push({ z: '24, 27, 39', grund: 'kz65_variante_offen', periode: x.periode, betrag_cent: x.u.kz65_vorschlag.variante_b.kz65_cent });
  }
  if (z39 !== 0) zeilen.push(zeileAus(tabelle, 39, { betrag_cent: z39 }));
  if (k65Rest !== 0) vonHand.push({ z: '39, 40', grund: 'kz65_eingabe', betrag_cent: k65Rest });
  if (S['64'] !== 0) vonHand.push({ z: '96 bis 107', grund: 'kz64_berichtigung_15a', betrag_cent: S['64'] });
  if (S['69'] !== 0) vonHand.push({ z: null, grund: 'kz69_14c', betrag_cent: S['69'] });

  if (S['41'] !== 0 || ust.some((x) => x.u && x.u.kennzahlen && x.u.kennzahlen['41'] !== undefined)) zeilen.push(bemZeile(42, S['41'], null));
  if (S['43'] !== 0 || ust.some((x) => x.u && x.u.kennzahlen && x.u.kennzahlen['43'] !== undefined)) zeilen.push(bemZeile(45, S['43'], null));
  // Kz 48 der Voranmeldung (steuerfreie Umsätze § 4 Nr. 8 bis 29 und Kleinunternehmer-Umsätze im Wechselzeitraum): Zeile hängt an der Befreiung (51, 52, 53 oder 54)
  if (S['48'] !== 0) vonHand.push({ z: '51 bis 54', grund: 'kz48_steuerfrei', betrag_cent: S['48'] });
  const hatRc = S['46'] !== 0 || S['47'] !== 0 || S['84'] !== 0 || S['85'] !== 0;
  if (S['46'] !== 0 || S['47'] !== 0) { const z = bemZeile(71, S['46'], null, { steuer_cent: S['47'] }); zeilen.push(z); }
  if (S['84'] !== 0 || S['85'] !== 0) { const z = bemZeile(73, S['84'], null, { steuer_cent: S['85'] }); zeilen.push(z); }
  if (S['21'] !== 0 || ust.some((x) => x.u && x.u.kennzahlen && x.u.kennzahlen['21'] !== undefined)) zeilen.push(bemZeile(80, S['21'], null));
  if (S['45'] !== 0 || ust.some((x) => x.u && x.u.kennzahlen && x.u.kennzahlen['45'] !== undefined)) zeilen.push(bemZeile(81, S['45'], null));
  if (S['50'] !== 0) zeilen.push(bemZeile(84, S['50'], null, { hinweis: 'zusaetzlich' })); // Vorzeichen wie Kz 50 der Voranmeldung (Quelle nennt keins, K4)
  if (regelJahr) zeilen.push(zeileAus(tabelle, 85, { betrag_cent: S['66'] }));
  else if (S['66'] !== 0) vonHand.push({ z: '85', grund: 'vorsteuer_ku', betrag_cent: S['66'] });
  if (S['67'] !== 0) zeilen.push(zeileAus(tabelle, 89, { betrag_cent: S['67'] }));
  if (S['37'] !== 0) zeilen.push(zeileAus(tabelle, 94, { betrag_cent: S['37'], hinweis: 'zusaetzlich' })); // wie Kz 37 der Voranmeldung

  // --- Wechsel ---
  if (kuMonate > 0 && regelMonate > 0) vonHand.push({ z: '53', grund: 'wechsel_ku_umsaetze' });
  if (pflicht.art !== 'regel') vonHand.push({ z: '53', grund: 'ku_umsaetze' });
  const vjEnde = `${pad(jahr - 1, 4)}-12-31`;
  if (statusAm(profil, `${J}-01-31`).status === 'ku' && statusAm(profil, vjEnde).status === 'regel') vonHand.push({ z: '121', grund: 'wechsel_regel_zu_ku' });
  const k70 = kz70Datum(profil, jahr);
  let zeile18 = null;
  if (k70 && k70.grund === 'option_19_3') zeile18 = { wahlrecht: true, grund: k70.grund }; // Verzicht § 19 Abs. 3: Eintrag ist die Erklärung selbst, nie vorbelegt
  else if (k70 && istDatumText(k70.datum)) zeile18 = { datum: k70.datum, grund: k70.grund };
  if (zeile18 && zeile18.datum) zeilen.unshift(zeileAus(tabelle, 18, { datum: zeile18.datum, grund: zeile18.grund }));

  // Besteuerungsart im Jahr (Zeile 21 ist eine Angabe des Nutzers; der Kern nennt nur, was im Profil steht)
  const arten = new Set();
  if (regelJahr) for (let m = 1; m <= 12; m++) { const d = periodenEnde(`${J}-${pad(m)}`); if (statusAm(profil, d).status === 'regel') arten.add(versteuerungAm(profil, d).art); }
  const besteuerung = arten.size === 1 ? [...arten][0] : arten.size > 1 ? 'wechsel' : null;
  if (besteuerung === 'wechsel') hinweise.push('UST_JAHR_SOLL_IST_WECHSEL');

  // --- Summen (Kontrollwerte; ELSTER rechnet sie im Formular) ---
  let ustSumme = 0;
  for (const z of zeilen) if ((z.art === 'bemessung') && Number.isSafeInteger(z.steuer_cent)) ustSumme += z.steuer_cent;
  ustSumme += S['47'] + S['85'] + z39;
  const vorsteuer = (regelJahr ? S['66'] : 0) + S['67'];
  const verbleibend = ustSumme - vorsteuer;

  // --- Abgleich mit den Voranmeldungen ---
  // Neu gerechnet: Summe Z.48 der Zeiträume (vor Abzug der Sondervorauszahlung). Vergleichbar wird sie ohne die Werte, die hier „von Hand“ stehen.
  const vergleich = S['Z48'] + S['64'] - k65Rest - S['69'] + (regelJahr ? 0 : S['66']);
  const rundung = verbleibend - vergleich;
  const perioden = [];
  const fehlend = [];
  const ohneAbgabe = [];
  const geaendert = [];
  let s83 = 0;
  let s39 = 0;
  for (const x of ust) {
    const a = angemeldet(opt.fest, x.periode);
    const neu = x.u && x.u.kz83 && Number.isSafeInteger(x.u.kz83.betrag_cent) ? x.u.kz83.betrag_cent : null;
    const wichtig = x.pflicht || (x.u && (kzWert(x.u, '47') !== 0 || kzWert(x.u, '85') !== 0));
    if (!a) { if (wichtig) fehlend.push(x.periode); perioden.push({ periode: x.periode, pflicht: wichtig, kz83_neu_cent: neu, angemeldet: null }); continue; }
    s83 += a.kz83_cent;
    s39 += a.kz39_cent;
    if (!a.abgegeben) ohneAbgabe.push(x.periode);
    if (a.geaendert) geaendert.push(x.periode);
    perioden.push({ periode: x.periode, pflicht: wichtig, kz83_neu_cent: neu, angemeldet: a, abweichung_cent: neu === null ? null : neu - a.kz83_cent });
  }
  // Sondervorauszahlung: in Kz 39 abgezogen (Summe der Festschreibungen) oder im Profil, aber in keinem Zeitraum abgezogen (kz39Offen)
  let svz = { cent: s39, quelle: s39 !== 0 ? 'kz39' : 'keine' };
  if (s39 === 0) {
    let o = null;
    try { o = kz39Offen(profil, jahr, { verzicht: regelAn(opt, 'kz39_verzicht') }); } catch (_) { o = null; }
    if (o && Number.isSafeInteger(o.svz_cent)) { svz = { cent: o.svz_cent, quelle: 'profil_nicht_abgezogen' }; hinweise.push('UST_JAHR_SVZ_NICHT_ABGEZOGEN'); }
    else {
      const va = voranmeldungAm(profil, `${J}-12-31`);
      if (va.dauerfrist === true && va.zeitraum === 'monat' && !Number.isSafeInteger(va.sondervorauszahlung_cent)) { svz = { cent: null, quelle: 'profil_fehlt' }; }
    }
  }
  const sollStatus = fehlend.length ? 'unvollstaendig' : svz.cent === null ? 'svz_fehlt' : perioden.some((p) => p.angemeldet) ? 'ok' : 'keine_voranmeldungen';
  const soll = sollStatus === 'ok' || sollStatus === 'keine_voranmeldungen' ? s83 + svz.cent : null;
  if (sollStatus === 'ok' || sollStatus === 'keine_voranmeldungen') zeilen.push(zeileAus(tabelle, 125, { betrag_cent: soll }));
  else vonHand.push({ z: '125', grund: sollStatus === 'svz_fehlt' ? 'svz_fehlt' : 'voranmeldung_fehlt', perioden: fehlend.slice() });

  const ausgeschlossene = [...ausg.values()];
  const widerspruch = (hinweise.includes('W_KERN_OPTIONEN_WIDERSPRUCH'));
  const luecken = ausgeschlossene.length > 0 || widerspruch;
  // Abschlusszahlung nur, wenn alle Werte vorliegen und nichts „von Hand“ in die Steuer eingeht
  const steuerVonHand = vonHand.filter((v) => v.grund !== 'wechsel_ku_umsaetze' && v.grund !== 'ku_umsaetze' && v.grund !== 'kz48_steuerfrei');
  let abschluss = null;
  if (soll !== null && !luecken && !steuerVonHand.length) {
    abschluss = verbleibend - soll;
    zeilen.push(zeileAus(tabelle, 126, { betrag_cent: abschluss }));
  } else vonHand.push({ z: '126', grund: soll === null ? 'soll_fehlt' : luecken ? 'luecken' : 'von_hand_offen' });

  let frist = null;
  try {
    const gesetzlich = formatDatum(jahr + 1, 7, 31);
    frist = { gesetzlich, faellig: naechsterWerktag(gesetzlich, typeof opt.istFeiertag === 'function' ? { istFeiertag: opt.istFeiertag } : undefined) };
  } catch (_) { frist = null; }
  const sortZ = (z) => (Number.isSafeInteger(z.z) ? z.z : 999);
  zeilen.sort((a, b) => sortZ(a) - sortZ(b));
  // „vollständig“ nur ohne Lücken und ohne jede Zeile „von Hand“ (kein „fertig“ bei Lücken)
  const status = !tabelle ? 'vordruck_fehlt' : (luecken || vonHand.length) ? 'unvollstaendig' : 'vollstaendig';
  return {
    jahr,
    status,
    tabelle: tabelle ? { jahr: tabelle.jahr, quelle: tabelle.quelle, abruf: tabelle.abruf, kennzahlen: tabelle.kennzahlen, format: tabelle.format } : null,
    pflicht,
    monate: { regel: regelMonate, ku: kuMonate, unbekannt },
    zeile18: zeile18,
    besteuerung,
    zeilen: tabelle ? zeilen : [],
    von_hand: vonHand,
    nicht_erfasst: tabelle ? tabelle.nicht_erfasst.map((x) => ({ ...x })) : [],
    summen: { umsatzsteuer_cent: ustSumme, vorsteuer_cent: vorsteuer, verbleibend_cent: verbleibend },
    abgleich: { summe_voranmeldungen_neu_cent: vergleich, rundung_cent: rundung, perioden, fehlend, ohne_abgabe: ohneAbgabe, geaendert },
    vorauszahlungssoll: { status: sollStatus, betrag_cent: soll, kz83_summe_cent: s83, svz },
    abschluss_cent: abschluss,
    ausgeschlossene,
    hat_rc: hatRc,
    frist,
    rundung: { modus: mod, steuer_quelle: RUNDUNG_BASIS.steuer_quelle },
    hinweise: [...new Set(hinweise)].sort(),
  };
}
