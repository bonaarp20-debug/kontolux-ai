// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// aveuer.js: Meldehilfe Anlage AVEÜR (Anlageverzeichnis) und Ergänzung der Anlage EÜR um Abschreibungen, Kern -34 (Zweig euer-av, Paket E7, 08.12.2026).
//
//   anlagegutAusAbschreibung(dok, opt)              Dokument users/{uid}/abschreibungen/{id} -> Anlagegut in Cent (mit Fehlerliste), null bei Storno
//   anlagenverzeichnisFuer(dokumente, jahr, opt)     Zeilen der Anlage AVEÜR je Gruppe, Liste je Wirtschaftsgut, Überträge in die Anlage EÜR, von_hand[]
//   euerErgaenzung(euer, verzeichnis, opt)           Zeilen, die in der Liste der Anlage EÜR (euerFuer) fehlen (Kz 130, 131, 135, 137), Gewinn mit Anlagen,
//                                                    Punkte „von Hand“ (Zeilen 107/108, Anlage SZ, Doppelzählung), Stand
//   AVEUER_ZEILEN                                     Zeilen und Kennzahlen des Vordrucks (nur 2026; andere Jahre: keine Zeilen, Stand vordruck_fehlt)
//
// Rein und neu: keine bestehende Funktion ändert ihr Ergebnis (euerFuer rechnet weiter ohne das Anlagenverzeichnis). Rechenweg und Quellen:
// docs/roadmap-endspurt/23-euer-av-rechtsfragen.md. Kurz:
//   - Lineare AfA (§ 7 Abs. 1 S. 1 EStG) monatsgenau: im Anschaffungsjahr ab dem Anschaffungsmonat (S. 4), im Abgangsjahr bis einschließlich zum
//     Abgangsmonat (wie die App, afaBetragFuerMonat; R 7.4 Abs. 8 EStR). Cent über kumulierte Rundung: Summe aller Jahre = Anschaffungskosten genau.
//     Nutzungsdauer 1 Jahr (Computerhardware/Software): ganzer Betrag im Anschaffungsjahr (Anleitung Anlage EÜR 2026, Zeilen 32 bis 34).
//   - Sammelposten je Bildungsjahr (§ 6 Abs. 2a S. 2, 3 EStG): ein Fünftel je Jahr (kumuliert gerundet auf den Posten), Abgang mindert ihn nicht.
//   - GWG (Sofortabzug) stehen nicht in der AVEÜR (Anleitung: „In der Anlage AVEÜR erfolgt keine Eintragung der GWG“).
//   - Gruppe: Software -> immaterielle Wirtschaftsgüter (wie Kz 131 der App); sonst die vom Nutzer gewählte Gruppe (aveuer_gruppe: kfz, buero, andere).
//     Ohne Wahl: kein Raten, die Werte des Guts stehen „von Hand“; die Summen Zeile 63 und die Überträge sind trotzdem bekannt.
//   - Sonder-AfA (§ 7g), degressive AfA (§ 7 Abs. 2), E-Fahrzeug-AfA (§ 7 Abs. 2a), Grundstücke, Gebäude, Arbeitszimmer, Finanzanlagen, Umlaufvermögen:
//     Kontolux erfasst sie nicht (Liste nicht_erfasst).

import { EUER_ZEILEN } from './tabellen.js';
import { mulDivRund } from './geld.js';
import { istDatum } from './daten.js';
import { istKleinunternehmerAm } from './steuerprofil.js';

const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const istDatumText = (d) => typeof d === 'string' && istDatum(d);
// Euro-Betrag des Dokuments (Zahl mit höchstens zwei Nachkommastellen) -> Cent über den Dezimaltext, ohne Gleitkomma-Rundung; sonst null
function euroZuCent(w) {
  if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) return null;
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(w));
  if (!m) return null;
  const c = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
  return Number.isSafeInteger(c) ? c : null;
}

function frieren(x) {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const k of Object.keys(x)) frieren(x[k]);
  }
  return x;
}

// ---------------------------------------------------------------------------------------------
// Zeilen der Anlage AVEÜR 2026. Fundstelle: BMF 01.09.2026 (Vordruck 2026AnlAVEÜR811-814), Zuordnung Zeile -> Kz aus den PDF-Koordinaten:
// docs/quellen/bmf-2026-09-01-anlage-aveuer-2026-zeilen.md Teil A (Test G1 vergleicht jede Zeile). feld: ahk (Summe AHK der zu Beginn vorhandenen
// Wirtschaftsgüter), beginn, zugang, sonder, afa, abgang, ende, bildung, aufloesung, elektro (1 = Ja, 2 = Nein), summe_*. gruppe: Schlüssel unten.
// abgebildet: Kontolux kann die Zeile aus dem Anlagenverzeichnis füllen (sonst Liste nicht_erfasst).
// ---------------------------------------------------------------------------------------------
const F_AV = 'docs/quellen/bmf-2026-09-01-anlage-aveuer-2026-zeilen.md';
const GRUPPEN_2026 = [
  ['grund_boden', 'Grund und Boden', 4, [['ahk', 100], ['beginn', 101], ['zugang', 102], ['abgang', 105], ['ende', 106]]],
  ['gebaeude', 'Gebäude', 9, [['ahk', 110], ['beginn', 111], ['zugang', 112], ['sonder', 113], ['afa', 114], ['abgang', 115], ['ende', 116]]],
  ['grund_andere', 'Andere (z. B. grundstücksgleiche Rechte)', 16, [['ahk', 120], ['beginn', 121], ['zugang', 122], ['afa', 124], ['abgang', 125], ['ende', 126]]],
  ['summe_grund', 'Summe AfA aller Grundstücke/grundstücksgleichen Rechte', 22, [['summe_afa', 190]]],
  ['az_boden', 'Häusliches Arbeitszimmer, Anteil Grund und Boden', 23, [['ahk', 200], ['beginn', 201], ['zugang', 202], ['abgang', 205], ['ende', 206]]],
  ['az_gebaeude', 'Häusliches Arbeitszimmer, Gebäudeteil', 28, [['ahk', 210], ['beginn', 211], ['zugang', 212], ['afa', 214], ['abgang', 215], ['ende', 216]]],
  ['immateriell', 'Immaterielle Wirtschaftsgüter', 34, [['ahk', 320], ['beginn', 321], ['zugang', 322], ['afa', 324], ['abgang', 325], ['ende', 326]]],
  ['kfz', 'Bewegliche Wirtschaftsgüter: Kfz', 40, [['ahk', 400], ['beginn', 401], ['zugang', 402], ['sonder', 403], ['afa', 404], ['abgang', 405], ['ende', 406], ['elektro', 407]]],
  ['buero', 'Bewegliche Wirtschaftsgüter: Büroausstattung', 48, [['ahk', 410], ['beginn', 411], ['zugang', 412], ['sonder', 413], ['afa', 414], ['abgang', 415], ['ende', 416]]],
  ['andere', 'Bewegliche Wirtschaftsgüter: Andere', 55, [['ahk', 420], ['beginn', 421], ['zugang', 422], ['sonder', 423], ['afa', 424], ['abgang', 425], ['ende', 426]]],
  ['summe_beweglich', 'Summen aller beweglichen Wirtschaftsgüter', 62, [['summe_sonder', 480], ['summe_afa', 490]]],
  ['sp_0', 'Sammelposten aus dem Jahr', 64, [['bildung', 432], ['aufloesung', 434], ['ende', 436]]],
  ['sp_1', 'Sammelposten aus dem Vorjahr', 67, [['ahk', 440], ['beginn', 441], ['aufloesung', 444], ['ende', 446]]],
  ['sp_2', 'Sammelposten aus dem Jahr vor zwei Jahren', 71, [['ahk', 450], ['beginn', 451], ['aufloesung', 454], ['ende', 456]]],
  ['sp_3', 'Sammelposten aus dem Jahr vor drei Jahren', 75, [['ahk', 460], ['beginn', 461], ['aufloesung', 464], ['ende', 466]]],
  ['sp_4', 'Sammelposten aus dem Jahr vor vier Jahren', 79, [['ahk', 470], ['beginn', 471], ['aufloesung', 474]]],
  ['summe_sp', 'Summe Auflösungsbeträge', 82, [['summe_aufloesung', 499]]],
  ['fin_teil', 'Finanzanlagen: Anteile (Teileinkünfteverfahren, § 8b KStG)', 83, [['ahk', 500], ['beginn', 501], ['zugang', 502], ['abgang', 505], ['ende', 506]]],
  ['fin_andere', 'Finanzanlagen: Andere', 88, [['ahk', 510], ['beginn', 511], ['zugang', 512], ['abgang', 515], ['ende', 516]]],
  ['umlauf', 'Umlaufvermögen i. S. d. § 4 Abs. 3 S. 4 EStG', 93, [['ahk', 600], ['zugang', 602], ['abgang', 605], ['ende', 606]]],
];
const FELD_TEXT = Object.freeze({
  ahk: 'Summe Anschaffungs-/Herstellungskosten/Einlagewerte', beginn: 'Summe Buchwerte zu Beginn des Gewinnermittlungszeitraums', zugang: 'Summe Zugänge',
  sonder: 'Summe Sonderabschreibungen', afa: 'Summe AfA', abgang: 'Summe Abgänge (zu erfassen in Zeile 39 der Anlage EÜR)', ende: 'Summe Buchwerte am Ende des Gewinnermittlungszeitraums',
  elektro: 'Mindestens ein Elektro- oder extern aufladbares Hybridelektrofahrzeug vorhanden (1 = Ja, 2 = Nein)', bildung: 'Bildung', aufloesung: 'Auflösungsbetrag',
  summe_afa: 'Summe AfA', summe_sonder: 'Summe Sonderabschreibungen nach § 7g Abs. 5 und 6 EStG', summe_aufloesung: 'Summe Auflösungsbeträge (Übertrag in Zeile 38 der Anlage EÜR)',
});
// Sammelposten in der Zeile 79 bis 81 (vier Jahre zurück) haben im Vordruck keine Ende-Zeile: der Posten ist mit dem fünften Fünftel aufgelöst.
const ABGEBILDET = Object.freeze(['immateriell', 'kfz', 'buero', 'andere', 'summe_beweglich', 'sp_0', 'sp_1', 'sp_2', 'sp_3', 'sp_4', 'summe_sp']);

function zeilen2026() {
  const out = [];
  for (const [gruppe, titel, start, felder] of GRUPPEN_2026) {
    felder.forEach(([feld, kz], i) => {
      out.push({ zeile: start + i, kz, gruppe, gruppe_titel: titel, feld, bez: FELD_TEXT[feld], abgebildet: ABGEBILDET.includes(gruppe) && feld !== 'sonder' && feld !== 'summe_sonder', quelle: `Anlage AVEÜR 2026, Zeile ${start + i}, Kz ${kz} (${F_AV}, Teil A)` });
    });
  }
  return out;
}

export const AVEUER_ZEILEN = frieren({
  '2026': {
    jahr: 2026,
    zeilen: zeilen2026(),
    quelle: `BMF 01.09.2026, GZ IV C 6 - S 2142/00024/010/001, Anlage AVEÜR 2026 (Vordruck August 2026), Zeile -> Kz aus den PDF-Koordinaten (${F_AV})`,
    konfidenz: 'A',
  },
});

// Gruppen, die der Nutzer für ein bewegliches Wirtschaftsgut wählt (Dokumentfeld aveuer_gruppe)
export const AVEUER_GRUPPEN_WAHL = Object.freeze(['kfz', 'buero', 'andere']);
const GWG_GRENZE_CENT = 80000; // § 6 Abs. 2 S. 1 EStG (wie tabellen.js GRENZEN.GWG_NETTO)
const SP_UNTEN_CENT = 25000; // § 6 Abs. 2a S. 1 EStG
const SP_OBEN_CENT = 100000;

// ---------------------------------------------------------------------------------------------
// Ein Dokument der Sammlung abschreibungen (App: saveAfaEintrag, Chat: AUSGABE_UPDATE mit Kategorie „Abschreibung (AfA)“) -> Anlagegut.
// Beträge in den Dokumenten sind Euro mit Nachkommastellen (anschaffungswert). Methode wie die App (index.html afaMethodeEintrag/erlaubteAfaMethoden):
// afa_methode gilt, wenn sie für den Betrag erlaubt ist; Altbestand ohne Angabe bis 800 EUR: gwg true -> sofort, gwg false -> afa, Nutzungsdauer <= 1 -> sofort.
// Ergebnis null bei storniert (Fehlerfassung, zählt nirgends), sonst { id, bezeichnung, datum, ahk_cent, grenze_cent, brutto_cent, basis, brutto_fehlt,
// nd_jahre, methode, art, gruppe, elektro, abgang_am, from_chat, fehler[] }. fehler: datum, betrag, brutto, nutzungsdauer, abgang (das Gut wird dann nicht
// gerechnet, sondern „von Hand“ genannt).
// Kern -37 (GC-P19-01, § 9b Abs. 1 EStG, R 9b Abs. 2 EStR, § 6 Abs. 2 S. 1, Abs. 2a S. 1 EStG): anschaffungswert ist der Nettopreis; an ihm hängen die
// Grenzen (GWG 800 EUR, Sammelposten über 250 bis 1.000 EUR: „vermindert um einen darin enthaltenen Vorsteuerbetrag“, grenze_cent). Abgeschrieben werden
// die Anschaffungskosten (ahk_cent): bei Regelbesteuerung netto, bei Kleinunternehmern (Status am Anschaffungstag, Steuerprofil; ohne Profilstatus die
// Angabe ku_bei_anschaffung am Dokument) brutto, denn die nicht abziehbare Vorsteuer gehört zu den Anschaffungskosten. Den Bruttopreis speichert die App
// seit -37 (anschaffungswert_brutto). Fehlt er bei einem Kleinunternehmer (Altbestand vor -37, Chat), rechnet der Kern mit dem gespeicherten Wert
// weiter (basis 'netto_altwert', brutto_fehlt true) und nennt das Gut „von Hand“ (ku_brutto_fehlt); er rechnet nie still um.
// ---------------------------------------------------------------------------------------------
function erlaubteMethoden(cent) {
  const m = [];
  if (cent > 0 && cent <= GWG_GRENZE_CENT) m.push('sofort');
  if (cent > SP_UNTEN_CENT && cent <= SP_OBEN_CENT) m.push('sammelposten');
  m.push('afa');
  return m;
}
const euroFeld = (x) => (typeof x === 'string' && /^\d+(\.\d{1,2})?$/.test(x.trim()) ? Number(x.trim()) : x);
export function anlagegutAusAbschreibung(dok, opt) {
  if (!istObjekt(dok) || dok.storniert === true) return null;
  const o = istObjekt(opt) ? opt : {};
  const fehler = [];
  const datum = typeof dok.anschaffungsdatum === 'string' ? dok.anschaffungsdatum.slice(0, 10) : null;
  if (!istDatumText(datum)) fehler.push('datum');
  // Dokumente speichern anschaffungswert als Zahl (App: parseFloat, Chat: parseFloat); Text wie "1200.50" wird wie die App als Zahl gelesen
  const netto = euroZuCent(euroFeld(dok.anschaffungswert));
  if (netto === null) fehler.push('betrag');
  // Status am Anschaffungstag: Steuerprofil, sonst die Angabe am Dokument (App: Status beim Speichern); unbekannt -> wie bisher netto
  let ku = istDatumText(datum) && istObjekt(o.profil) ? istKleinunternehmerAm(o.profil, datum) : null;
  if (ku === null && typeof dok.ku_bei_anschaffung === 'boolean') ku = dok.ku_bei_anschaffung;
  const bruttoDa = dok.anschaffungswert_brutto !== undefined && dok.anschaffungswert_brutto !== null && dok.anschaffungswert_brutto !== '';
  const brutto = bruttoDa ? euroZuCent(euroFeld(dok.anschaffungswert_brutto)) : null;
  if (bruttoDa && ku === true && (brutto === null || (netto !== null && brutto < netto))) fehler.push('brutto');
  let ahk = netto;
  let basis = 'netto';
  let bruttoFehlt = false;
  if (ku === true && netto !== null) {
    if (brutto !== null && brutto >= netto) { ahk = brutto; basis = 'brutto'; } else if (!bruttoDa) { basis = 'netto_altwert'; bruttoFehlt = true; }
  }
  let methode = 'afa';
  if (netto !== null) {
    const erl = erlaubteMethoden(netto);
    if (typeof dok.afa_methode === 'string' && erl.includes(dok.afa_methode)) methode = dok.afa_methode;
    else if (netto <= GWG_GRENZE_CENT) {
      const nd0 = Number(dok.nutzungsdauer_jahre) || 1;
      if (dok.gwg === true) methode = 'sofort';
      else if (dok.gwg === false) methode = 'afa';
      else if (nd0 <= 1) methode = 'sofort';
    }
  }
  const ndRoh = dok.nutzungsdauer_jahre === undefined || dok.nutzungsdauer_jahre === null ? null : Number(dok.nutzungsdauer_jahre);
  const nd = Number.isSafeInteger(ndRoh) && ndRoh >= 1 && ndRoh <= 100 ? ndRoh : null;
  if (methode === 'afa' && nd === null) fehler.push('nutzungsdauer');
  let abgang = null;
  if (dok.abgang_am !== undefined && dok.abgang_am !== null && dok.abgang_am !== '') {
    const a = typeof dok.abgang_am === 'string' ? dok.abgang_am.slice(0, 10) : null;
    if (!istDatumText(a) || (istDatumText(datum) && a < datum)) fehler.push('abgang'); else abgang = a;
  }
  const art = dok.art === 'software' ? 'software' : 'beweglich';
  const gruppe = art === 'software' ? 'immateriell' : (AVEUER_GRUPPEN_WAHL.includes(dok.aveuer_gruppe) ? dok.aveuer_gruppe : null);
  const elektro = gruppe === 'kfz' && typeof dok.aveuer_elektro === 'boolean' ? dok.aveuer_elektro : null;
  const bez = typeof dok.bezeichnung === 'string' && dok.bezeichnung.trim() ? dok.bezeichnung.trim().slice(0, 120) : (typeof dok.beschreibung === 'string' ? dok.beschreibung.trim().slice(0, 120) : '');
  return { id: typeof dok.id === 'string' ? dok.id : null, bezeichnung: bez, datum: istDatumText(datum) ? datum : null, ahk_cent: ahk, grenze_cent: netto, brutto_cent: brutto, basis, brutto_fehlt: bruttoFehlt, nd_jahre: nd, methode, art, gruppe, elektro, abgang_am: abgang, from_chat: dok.from_chat === true, fehler };
}

// Monatsindex (Jahr * 12 + Monat 0..11)
const monat = (d) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
// Kumulierte AfA nach k Monaten (lineare AfA über m Monate, Cent kumuliert gerundet; Summe über alle Monate = A)
function kum(a, k, m) {
  if (k <= 0) return 0;
  if (k >= m) return a;
  return mulDivRund(a, k, m); // kaufmännisch (geld.js)
}

// Werte eines AfA-Guts im Jahr J. Ergebnis null, wenn es im Jahr nicht (mehr) zum Betrieb gehört.
function afaWerteImJahr(g, J) {
  const s = monat(g.datum);
  const jA = J * 12;
  const jE = J * 12 + 11;
  if (s > jE) return null;
  const a = g.abgang_am ? monat(g.abgang_am) : null;
  if (a !== null && a < jA) return null;
  const A = g.ahk_cent;
  // ND 1 Jahr: ganzer Betrag im Anschaffungsjahr (Anleitung Anlage EÜR 2026, Zeilen 32 bis 34); sonst 12 * ND Monate ab dem Anschaffungsmonat
  const ein = g.nd_jahre === 1;
  const m = ein ? 1 : g.nd_jahre * 12;
  const bis = (monatsEnde) => (ein ? (monatsEnde >= s ? 1 : 0) : Math.max(0, monatsEnde - s + 1));
  const vorher = s < jA ? kum(A, ein ? (jA - 1 >= s ? 1 : 0) : jA - s, m) : 0;
  const ende = a !== null && a <= jE ? a : jE;
  const nachher = kum(A, bis(ende), m);
  const afa = nachher - vorher;
  const beginn = s < jA ? A - vorher : 0;
  const zugang = s >= jA ? A : 0;
  const abgang = a !== null && a <= jE ? A - nachher : 0;
  return { ahk: s < jA ? A : 0, beginn, zugang, afa, abgang, ende: beginn + zugang - afa - abgang, abgang_im_jahr: a !== null && a <= jE };
}

const NICHT_ERFASST = Object.freeze([
  { zeilen: '4 bis 33', grund: 'grundstuecke' },
  { zeilen: '12, 43, 51, 58, 62', grund: 'sonder_afa' },
  { zeilen: '83 bis 96', grund: 'finanzanlagen_umlauf' },
  { zeilen: '13, 44, 52, 59', grund: 'degressiv' },
]);

// ---------------------------------------------------------------------------------------------
// Anlageverzeichnis eines Jahres. dokumente: Liste der Dokumente aus abschreibungen ({ id, ...felder }). opt: { profil } (gwg_wahl je Jahr, nur Abgleich).
// ---------------------------------------------------------------------------------------------
export function anlagenverzeichnisFuer(dokumente, jahr, opt) {
  const o = istObjekt(opt) ? opt : {};
  const J = Number(jahr);
  const tabelle = AVEUER_ZEILEN[String(jahr)] || null;
  const leer = { jahr: J, tabelle: tabelle ? { quelle: tabelle.quelle, konfidenz: tabelle.konfidenz } : null, status: 'jahr_ungueltig', zeilen: [], gueter: [], sammelposten: [], gwg: [], uebertraege: { 130: 0, 131: 0, 135: 0, 137: 0 }, von_hand: [], nicht_erfasst: NICHT_ERFASST.slice() };
  if (!Number.isSafeInteger(J) || J < 2000 || J > 2100) return leer;
  const von_hand = [];
  const gueter = [];
  const gwg = [];
  const zugaenge = []; // Käufe des Jahres (Abschreibung und Sammelposten): für die Prüfung „Beleg schon in der EÜR-Liste?“ (euerErgaenzung)
  const abgaenge = []; // Abgänge des Jahres (alle Methoden): Erlös oder Entnahme gehört in Zeile 19 (Kz 102) der Anlage EÜR
  const gruppen = {};
  const neueGruppe = () => ({ ahk: 0, beginn: 0, zugang: 0, afa: 0, abgang: 0, ende: 0, gueter: [] });
  for (const k of ['immateriell', 'kfz', 'buero', 'andere', 'ohne_gruppe']) gruppen[k] = neueGruppe();
  const pools = new Map(); // Bildungsjahr -> { summe, gueter[] }
  const spJahreMethoden = new Map(); // Jahr -> Set der Methoden der Güter 250-1000 EUR (§ 6 Abs. 2a S. 5)
  let kfzDa = false;
  let elektroJa = false;
  let elektroOffen = false;
  for (const dok of Array.isArray(dokumente) ? dokumente : []) {
    const g = anlagegutAusAbschreibung(dok, { profil: o.profil });
    if (!g) continue;
    if (g.fehler.length) {
      // Im Jahr betroffen? Ohne gültiges Datum nicht entscheidbar: immer nennen
      if (!g.datum || Number(g.datum.slice(0, 4)) <= J) von_hand.push({ grund: 'gut_fehlerhaft', gut_id: g.id, bezeichnung: g.bezeichnung, fehler: g.fehler.slice() });
      continue;
    }
    const jAnsch = Number(g.datum.slice(0, 4));
    if (g.abgang_am && Number(g.abgang_am.slice(0, 4)) === J) abgaenge.push({ gut_id: g.id, bezeichnung: g.bezeichnung, abgang_am: g.abgang_am, methode: g.methode });
    if (jAnsch === J && g.methode !== 'sofort') zugaenge.push({ gut_id: g.id, bezeichnung: g.bezeichnung, ahk_cent: g.ahk_cent, methode: g.methode, from_chat: g.from_chat });
    // Kern -37 (GC-P19-01): Kleinunternehmer ohne Bruttopreis (Altbestand, Chat): gerechnet mit dem gespeicherten Wert, Bruttopreis von Hand nachtragen
    if (g.brutto_fehlt && jAnsch <= J && (g.methode === 'sofort' ? jAnsch === J : g.methode === 'sammelposten' ? jAnsch >= J - 4 : !(g.abgang_am && Number(g.abgang_am.slice(0, 4)) < J))) {
      von_hand.push({ grund: 'ku_brutto_fehlt', gut_id: g.id, bezeichnung: g.bezeichnung, betrag_cent: g.ahk_cent });
    }
    if (g.grenze_cent > SP_UNTEN_CENT && g.grenze_cent <= SP_OBEN_CENT) {
      if (!spJahreMethoden.has(jAnsch)) spJahreMethoden.set(jAnsch, new Set());
      spJahreMethoden.get(jAnsch).add(g.methode);
    }
    if (g.methode === 'sofort') {
      if (jAnsch === J) gwg.push({ gut_id: g.id, bezeichnung: g.bezeichnung, datum: g.datum, ahk_cent: g.ahk_cent });
      continue;
    }
    if (g.methode === 'sammelposten') {
      if (!pools.has(jAnsch)) pools.set(jAnsch, { summe: 0, gueter: [] });
      const p = pools.get(jAnsch);
      p.summe += g.ahk_cent;
      p.gueter.push({ gut_id: g.id, bezeichnung: g.bezeichnung, datum: g.datum, ahk_cent: g.ahk_cent, abgang_am: g.abgang_am });
      continue;
    }
    const w = afaWerteImJahr(g, J);
    if (!w) continue;
    const key = g.gruppe || 'ohne_gruppe';
    const gr = gruppen[key];
    for (const f of ['ahk', 'beginn', 'zugang', 'afa', 'abgang', 'ende']) gr[f] += w[f];
    gr.gueter.push(g.id);
    gueter.push({ gut_id: g.id, bezeichnung: g.bezeichnung, datum: g.datum, ahk_cent: g.ahk_cent, nd_jahre: g.nd_jahre, gruppe: g.gruppe, abgang_am: g.abgang_am, ...w });
    if (key === 'ohne_gruppe') von_hand.push({ grund: 'gruppe_fehlt', gut_id: g.id, bezeichnung: g.bezeichnung, afa_cent: w.afa, ende_cent: w.ende });
    if (key === 'kfz') { kfzDa = true; if (g.elektro === true) elektroJa = true; else if (g.elektro === null) elektroOffen = true; }
    // Altbestand aus dem Chat (from_chat true): im Anschaffungsjahr hat der Altpfad den Betrag als Tagesausgabe gebucht
    if (g.from_chat && jAnsch === J) von_hand.push({ grund: 'chat_altbestand', gut_id: g.id, bezeichnung: g.bezeichnung, afa_cent: w.afa });
  }
  // Einheitlichkeit des Sammelpostens (§ 6 Abs. 2a S. 5 EStG) und Abgleich mit der Wahl im Steuerprofil (gwg_wahl je Jahr)
  for (const [y, set] of spJahreMethoden) {
    if (y > J || y < J - 4) continue;
    if (set.has('sammelposten') && set.size > 1) von_hand.push({ grund: 'sammelposten_uneinheitlich', jahr: y });
    const wahl = istObjekt(o.profil) && istObjekt(o.profil.gwg_wahl) ? o.profil.gwg_wahl[String(y)] : undefined;
    if (wahl !== undefined && ((wahl === 'sammelposten') !== set.has('sammelposten'))) von_hand.push({ grund: 'wahl_profil_abweichend', jahr: y, wahl_profil: wahl });
  }
  // Sammelposten der Jahre J-4 bis J
  const sammelposten = [];
  let aufl = 0;
  for (let k = 0; k <= 4; k++) {
    const y = J - k;
    const p = pools.get(y);
    if (!p || p.summe === 0) continue;
    const S = p.summe;
    const beginn = k === 0 ? 0 : S - kum(S, k, 5);
    const a = kum(S, k + 1, 5) - kum(S, k, 5);
    aufl += a;
    sammelposten.push({ k, bildungsjahr: y, ahk: S, beginn, bildung: k === 0 ? S : 0, aufloesung: a, ende: S - kum(S, k + 1, 5), gueter: p.gueter });
  }
  if (kfzDa && elektroOffen && !elektroJa) von_hand.push({ grund: 'elektro_fehlt', zeile: tabelle ? 47 : null, kz: tabelle ? 407 : null });

  const bew = ['kfz', 'buero', 'andere', 'ohne_gruppe'].reduce((s, k) => s + gruppen[k].afa, 0);
  const restbw = ['immateriell', 'kfz', 'buero', 'andere', 'ohne_gruppe'].reduce((s, k) => s + gruppen[k].abgang, 0);
  const uebertraege = { 130: bew, 131: gruppen.immateriell.afa, 135: restbw, 137: aufl };

  // Zeilen zum Eintragen: nur Gruppen mit Wirtschaftsgütern; jede Zeile der Gruppe mit ihrem Wert (auch 0, ausdrücklich gerechnet)
  const zeilen = [];
  const zeile = (gruppe, feld, betrag, extra) => {
    const t = tabelle ? tabelle.zeilen.find((r) => r.gruppe === gruppe && r.feld === feld) : null;
    zeilen.push({ zeile: t ? t.zeile : null, kz: t ? t.kz : null, gruppe, feld, bez: FELD_TEXT[feld], betrag_cent: betrag, ...(extra || {}) });
  };
  for (const k of ['immateriell', 'kfz', 'buero', 'andere']) {
    const gr = gruppen[k];
    if (!gr.gueter.length) continue;
    for (const f of ['ahk', 'beginn', 'zugang', 'afa', 'abgang', 'ende']) zeile(k, f, gr[f]);
    if (k === 'kfz' && !elektroOffen) zeile('kfz', 'elektro', null, { wert: elektroJa ? 1 : 2 });
    else if (k === 'kfz' && elektroJa) zeile('kfz', 'elektro', null, { wert: 1 });
  }
  const bewegliche = ['kfz', 'buero', 'andere', 'ohne_gruppe'].some((k) => gruppen[k].gueter.length);
  if (bewegliche) zeile('summe_beweglich', 'summe_afa', bew);
  for (const sp of sammelposten) {
    const g = `sp_${sp.k}`;
    if (sp.k === 0) { zeile(g, 'bildung', sp.bildung, { bildungsjahr: sp.bildungsjahr }); zeile(g, 'aufloesung', sp.aufloesung, { bildungsjahr: sp.bildungsjahr }); zeile(g, 'ende', sp.ende, { bildungsjahr: sp.bildungsjahr }); continue; }
    zeile(g, 'ahk', sp.ahk, { bildungsjahr: sp.bildungsjahr });
    zeile(g, 'beginn', sp.beginn, { bildungsjahr: sp.bildungsjahr });
    zeile(g, 'aufloesung', sp.aufloesung, { bildungsjahr: sp.bildungsjahr });
    if (sp.k < 4) zeile(g, 'ende', sp.ende, { bildungsjahr: sp.bildungsjahr });
  }
  if (sammelposten.length) zeile('summe_sp', 'summe_aufloesung', aufl);

  const hatInhalt = gueter.length > 0 || sammelposten.length > 0;
  const status = !tabelle ? 'vordruck_fehlt' : (von_hand.length ? 'luecken' : (hatInhalt ? 'vollstaendig' : 'leer'));
  return {
    jahr: J,
    tabelle: tabelle ? { quelle: tabelle.quelle, konfidenz: tabelle.konfidenz } : null,
    status,
    zeilen,
    gruppen: Object.fromEntries(Object.entries(gruppen).map(([k, v]) => [k, { ...v, gueter: v.gueter.slice() }])),
    gueter,
    sammelposten,
    gwg,
    zugaenge,
    abgaenge,
    uebertraege,
    von_hand,
    nicht_erfasst: NICHT_ERFASST.slice(),
    regel_id: 'R-EUER-09',
  };
}

// ---------------------------------------------------------------------------------------------
// Ergänzung der Anlage EÜR (Ergebnis von euerFuer desselben Jahres) um die Überträge aus dem Anlageverzeichnis.
// opt: { privat: { entnahmen_cent, einlagen_cent } | null (Summen der Privatvorgänge, nur Anhaltspunkt), einzelunternehmen: true|false|undefined }
// Ergebnis { jahr, status: 'vollstaendig'|'luecken'|'gesperrt'|'ungueltig', zeilen[] (fehlende Zeilen der Anlage EÜR), ausgaben_cent, gewinn_cent,
//   gewinn_vorher_cent, von_hand[], hinweise[] }. Nichts wird still verrechnet: Wo Belege und Anlageverzeichnis denselben Kauf enthalten könnten, steht
//   der Punkt „von Hand“.
// ---------------------------------------------------------------------------------------------
const ANLAGE_SZ_GRENZE_CENT = 205000; // BMF 01.09.2026 S. 1 und Anleitung Zeilen 56/57: übrige Schuldzinsen über 2.050 EUR -> Anlage SZ (Einzelunternehmen)
export function euerErgaenzung(euer, verzeichnis, opt) {
  const o = istObjekt(opt) ? opt : {};
  if (!istObjekt(euer) || !Number.isSafeInteger(euer.jahr) || !istObjekt(verzeichnis) || verzeichnis.jahr !== euer.jahr) {
    return { jahr: istObjekt(euer) ? euer.jahr : null, status: 'ungueltig', zeilen: [], von_hand: [], hinweise: [], ausgaben_cent: null, gewinn_cent: null, gewinn_vorher_cent: null };
  }
  const J = euer.jahr;
  const kz = istObjekt(euer.kennzahlen) ? euer.kennzahlen : {};
  const hatKz = (k) => Number.isSafeInteger(kz[String(k)]) && kz[String(k)] !== 0;
  const tab = EUER_ZEILEN[String(J)] || null;
  const zeileVon = (k) => { const t = tab ? tab.zeilen.find((r) => r.kz === k) : null; return t ? t.zeile : null; };
  const bezVon = (k) => { const t = tab ? tab.zeilen.find((r) => r.kz === k) : null; return t ? t.bez : null; };
  const zeilen = [];
  const von_hand = [];
  const hinweise = [];
  let plus = 0;
  const u = verzeichnis.uebertraege || {};
  for (const k of [131, 130, 135]) {
    const v = Number.isSafeInteger(u[k]) ? u[k] : 0;
    if (hatKz(k)) { von_hand.push({ grund: 'kz_schon_in_euer', kz: k, zeile: zeileVon(k), betrag_cent: v, euer_cent: kz[String(k)] }); continue; }
    if (v !== 0) { zeilen.push({ kz: k, zeile: zeileVon(k), bez: bezVon(k), betrag_cent: v, herkunft: 'anlagenverzeichnis' }); plus += v; }
  }
  const sp = Number.isSafeInteger(u[137]) ? u[137] : 0;
  if (sp !== 0 && hatKz(137)) von_hand.push({ grund: 'sammelposten_doppelt', kz: 137, zeile: zeileVon(137), betrag_cent: sp, euer_cent: kz['137'] });
  else if (sp !== 0) { zeilen.push({ kz: 137, zeile: zeileVon(137), bez: bezVon(137), betrag_cent: sp, herkunft: 'anlagenverzeichnis' }); plus += sp; }
  else if (hatKz(137)) von_hand.push({ grund: 'sammelposten_aus_belegen', kz: 137, zeile: zeileVon(137), euer_cent: kz['137'] });
  // GWG aus dem Anlagenverzeichnis: ob der Kauf schon als Beleg in Zeile 37 (Kz 132) steht, weiß Kontolux nicht
  const gwgSumme = (verzeichnis.gwg || []).reduce((s, g) => s + (Number.isSafeInteger(g.ahk_cent) ? g.ahk_cent : 0), 0);
  if (gwgSumme !== 0) von_hand.push({ grund: 'gwg_verzeichnis', kz: 132, zeile: zeileVon(132), betrag_cent: gwgSumme, anzahl: verzeichnis.gwg.length });
  // Käufe über 800 EUR, die der Kern als laufende Ausgabe rechnet (W_ANLAGEGUT_PRUEFEN): stehen sie auch im Anlagenverzeichnis, zählen sie doppelt
  const eh = Array.isArray(euer.hinweise) ? euer.hinweise : [];
  if (eh.includes('W_ANLAGEGUT_PRUEFEN') && (verzeichnis.gueter || []).length) von_hand.push({ grund: 'anlagegut_als_ausgabe' });
  // Käufe des Jahres im Verzeichnis (Abschreibung, Sammelposten): Kontolux verknüpft Beleg und Wirtschaftsgut nicht. Steht derselbe Kauf in der
  // EÜR-Liste als laufende Ausgabe, GWG (Kz 132) oder Sammelposten aus Belegen (Kz 137), zählt er doppelt. Nie still: Prüfpunkt je Jahr.
  // Chat-Altbestand hat seinen eigenen Punkt (chat_altbestand) und wird hier nicht noch einmal genannt.
  const chatIds = new Set((verzeichnis.von_hand || []).filter((x) => x.grund === 'chat_altbestand').map((x) => x.gut_id));
  const zug = (verzeichnis.zugaenge || []).filter((g) => !(g.from_chat && chatIds.has(g.gut_id)));
  if (zug.length) von_hand.push({ grund: 'zugang_pruefen', anzahl: zug.length, betrag_cent: zug.reduce((s, g) => s + (Number.isSafeInteger(g.ahk_cent) ? g.ahk_cent : 0), 0), namen: zug.map((g) => g.bezeichnung).filter(Boolean).join(', ').slice(0, 300) });
  // Abgänge des Jahres: Verkaufserlös bzw. bei Entnahme der Teilwert ist Betriebseinnahme in Zeile 19 (Kz 102); Kontolux bucht ihn nicht
  const abg = verzeichnis.abgaenge || [];
  if (abg.length) von_hand.push({ grund: 'abgang_erloes', kz: 102, zeile: zeileVon(102), anzahl: abg.length, namen: abg.map((g) => g.bezeichnung).filter(Boolean).join(', ').slice(0, 300) });
  // Anlagegut-Belege, deren Abschreibung der Kern nicht rechnet: die EÜR ist dadurch unvollständig (Sperre der EÜR bleibt)
  if (eh.includes('W_ANLAGEGUT_AFA_NICHT_BERECHNET')) hinweise.push('beleg_afa_nicht_berechnet');
  if (eh.includes('W_ANLAGEGUT_WAHL_FEHLT')) hinweise.push('beleg_wahl_fehlt');
  // Übrige Schuldzinsen (Zeile 57, Kz 234) über 2.050 EUR: Anlage SZ (Einzelunternehmen)
  if (Number.isSafeInteger(kz['234']) && kz['234'] > ANLAGE_SZ_GRENZE_CENT && o.einzelunternehmen !== false) von_hand.push({ grund: 'anlage_sz', kz: 234, zeile: zeileVon(234), betrag_cent: kz['234'] });
  // Entnahmen und Einlagen (Zeilen 107/108, Kz 122/123): bei Einzelunternehmen immer einzutragen (Anleitung „unabhängig vom Vorliegen von Schuldzinsen“)
  if (o.einzelunternehmen !== false) {
    const pv = istObjekt(o.privat) ? o.privat : null;
    von_hand.push({ grund: 'entnahmen', kz: 122, zeile: J === 2026 ? 107 : null, betrag_cent: pv && Number.isSafeInteger(pv.entnahmen_cent) ? pv.entnahmen_cent : null });
    von_hand.push({ grund: 'einlagen', kz: 123, zeile: J === 2026 ? 108 : null, betrag_cent: pv && Number.isSafeInteger(pv.einlagen_cent) ? pv.einlagen_cent : null });
  }
  for (const v of verzeichnis.von_hand || []) von_hand.push({ ...v, aus: 'aveuer' });
  if (verzeichnis.status === 'vordruck_fehlt') hinweise.push('aveuer_vordruck_fehlt');
  if (!tab || tab.vorlaeufig === true) hinweise.push('euer_vordruck_vorlaeufig');
  const ausgaben = Number.isSafeInteger(euer.ausgaben_cent) ? euer.ausgaben_cent + plus : null;
  const gewinn = Number.isSafeInteger(euer.gewinn_cent) ? euer.gewinn_cent - plus : null;
  const gesperrt = euer.export_gesperrt === true;
  const status = gesperrt ? 'gesperrt' : (von_hand.length || euer.status !== 'ergebnis' || hinweise.length ? 'luecken' : 'vollstaendig');
  zeilen.sort((a, b) => (a.zeile ?? 9999) - (b.zeile ?? 9999));
  return { jahr: J, status, zeilen, ausgaben_cent: ausgaben, gewinn_cent: gewinn, gewinn_vorher_cent: Number.isSafeInteger(euer.gewinn_cent) ? euer.gewinn_cent : null, gewinn_status: euer.gewinn_status || null, von_hand, hinweise };
}
