// regel/plattformbericht-zeilen-form.js: Klärungsweg P5b: Formprüfung der Aktionen zeile_vorschau, zeile_entscheiden und zeilen_ausnehmen (Vertrag v7, docs/plattformbericht-vertrag-v7.md).
// REINE FUNKTIONEN: kein Netz, kein Firestore, keine Uhr. Positivliste je Aktion und je Entscheidung, rekursiv: jedes unbekannte Feld ist SCHLUESSEL_UNBEKANNT, nie ein stilles Verwerfen.
// Fehler haben die Form { code, feld? }: feld ist ein Name, nie ein Wert. Eingehängt von regel/plattformbericht-form.js (nur bei eingeschaltetem Schalter bericht_zeilen_entscheiden;
// sonst kennt der Endpunkt die Aktionen nicht, Rückfall wie v6).

export const FEATURE_ZEILEN = 'bericht_zeilen_entscheiden';
export const AKTIONEN_ZEILEN = Object.freeze(['zeile_vorschau', 'zeile_entscheiden', 'zeilen_ausnehmen', 'zeile_zuruecknehmen']); // zeile_zuruecknehmen: PHASE2-L2 Punkt 3, nur mit Schalter p5b_einzelruecknahme (plattformbericht-form.js)
export const FEATURE_EINZELRUECKNAHME = 'p5b_einzelruecknahme';
// PHASE2-L2 Punkt 4 (CK L8, Schalter p5b_tip, fehlt = aus): Trinkgeld (PayPal-Spalte tip) gehört zum Entgelt (UStAE 10.1 Abs. 5 S. 1); Vorschlag „als Umsatz“ mit Bestätigung.
// 'enthalten': der Betrag steht schon in der Spalte Brutto; 'zusaetzlich': Kontolux zählt ihn zur Einnahme der Zeile dazu. Andere Zusatzspalten: Weg von Hand (zusatz_geklaert).
export const FEATURE_TIP = 'p5b_tip';
export const TIP_ARTEN = Object.freeze(['enthalten', 'zusaetzlich']);
// Einzeln rücknehmbar sind nur Entscheidungen, die selbst keinen Beleg angelegt haben (die Zeile wird wieder „Prüfen“); alle anderen: Tag zurückziehen und neu importieren
export const EINZELN_RUECKNEHMBAR = Object.freeze(['nicht_buchen', 'schon_erfasst']);
export const ENTSCHEIDUNGS_ARTEN = Object.freeze(['schon_erfasst', 'nicht_buchen', 'buchen_als', 'fehlt_buchen', 'objekt_ref_angeben', 'variante_waehlen', 'zusatz_geklaert']);
export const ZIELE = Object.freeze(['verkauf', 'gebuehr', 'erstattung']);
export const NICHT_BUCHEN_GRUENDE = Object.freeze(['nicht_betrieblich', 'fremde_zeile', 'datei_fehlerhaft', 'sonstiges']);
// Codes der Zeilen, die die App nie sendet (Vertrag v6 Abschnitt 2a, lokal_pruefen)
export const LOKAL_CODES = Object.freeze(['ZEITZONE_UNBEKANNT', 'ZEIT_UNLESBAR', 'DATUM_UNLESBAR', 'REF_UNGUELTIG', 'BETRAG_UNLESBAR', 'WAEHRUNG_UNLESBAR', 'SPALTENZAHL', 'SUMMENPROBE_ZEILE', 'ZUSATZBETRAG_UNGEPRUEFT']);
// Hier ist "nicht betrieblich" kein zulässiger Grund: Es geht um eine Gebühr oder Steuer, die der Nutzer selbst buchen muss
export const LOKAL_OHNE_NICHT_BETRIEBLICH = Object.freeze(['SUMMENPROBE_ZEILE', 'ZUSATZBETRAG_UNGEPRUEFT']);
export const BELEGE_JE_ENTSCHEIDUNG_MAX = 5;
export const AUSNEHMEN_MAX = 40;
export const GRUND_TEXT_MIN = 5;
export const GRUND_TEXT_MAX = 300;

const FELDER_ZEILEN = Object.freeze({
  zeile_vorschau: ['plattform', 'konto_ref', 'import_id', 'tag', 'z', 'entscheidung', 'bestaetigungen'],
  zeile_entscheiden: ['plattform', 'konto_ref', 'import_id', 'tag', 'z', 'entscheidung', 'bestaetigungen'],
  zeilen_ausnehmen: ['plattform', 'konto_ref', 'import_id', 'tag', 'zeilen'],
  zeile_zuruecknehmen: ['plattform', 'konto_ref', 'import_id', 'tag', 'z', 'bestaetigt'],
});
const PFLICHT_ZEILEN = Object.freeze({
  zeile_vorschau: ['plattform', 'import_id', 'tag', 'z'],
  zeile_entscheiden: ['plattform', 'import_id', 'tag', 'z', 'entscheidung'],
  zeilen_ausnehmen: ['plattform', 'import_id', 'tag', 'zeilen'],
  zeile_zuruecknehmen: ['plattform', 'import_id', 'tag', 'z', 'bestaetigt'],
});
export const FELDER_ZEILEN_AKTIONEN = FELDER_ZEILEN;
export const PFLICHT_ZEILEN_AKTIONEN = PFLICHT_ZEILEN;

const ENTSCHEIDUNG_FELDER = Object.freeze({
  schon_erfasst: ['art', 'beleg_ids', 'betrag_abweichung_bestaetigt', 'variante_sha', 'bestaetigt'], // variante_sha: Nachlesung BS Muss A (Pflicht bei ZEILE_MEHRDEUTIG, prüft der Worker)
  nicht_buchen: ['art', 'grund', 'grund_text', 'einnahme_ausnehmen_bestaetigt', 'gebuehr_ausnehmen_bestaetigt', 'bestaetigt'],
  buchen_als: ['art', 'ziel', 'deckung_bestaetigt', 'bestaetigt'],
  fehlt_buchen: ['art', 'bestaetigt'],
  objekt_ref_angeben: ['art', 'objekt_ref', 'deckung_bestaetigt', 'bestaetigt'], // deckung_bestaetigt: Nachlesung BS Soll E
  variante_waehlen: ['art', 'variante_sha', 'bestaetigt'],
  zusatz_geklaert: ['art', 'spalten', 'tip_als_umsatz', 'bestaetigt'], // tip_als_umsatz: PHASE2-L2 Punkt 4 (nur Schalter p5b_tip, nur Spalte tip)
});
export const ENTSCHEIDUNG_SCHLUESSEL = Object.freeze([...new Set(Object.values(ENTSCHEIDUNG_FELDER).flat())]);

const HEX32 = /^[0-9a-f]{32}$/;
const REF = /^[A-Za-z0-9_-]{1,64}$/;
const BELEG_ID = /^[A-Za-z0-9_-]{8,80}$/;
const istObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const ganz = (n) => Number.isSafeInteger(n);
const steuerzeichen = /[\u0000-\u001f\u007f]/;
const textOk = (t) => typeof t === 'string' && [...t.trim()].length >= GRUND_TEXT_MIN && [...t.trim()].length <= GRUND_TEXT_MAX && !steuerzeichen.test(t);
const fe = (code, feld) => ({ code, ...(feld === undefined ? {} : { feld }) });
const nurSchluessel = (obj, erlaubt) => Object.keys(obj).find((k) => !erlaubt.includes(k));
const feldName = (k) => (typeof k === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(k) ? k : '?');

/** Entscheidung prüfen. streng (zeile_entscheiden): bestaetigt muss true sein. Ergebnis null oder { code, feld }. */
export function entscheidungPruefen(e, { streng }) {
  if (!istObj(e)) return fe('FORM', 'entscheidung');
  if (typeof e.art !== 'string' || !Object.hasOwn(ENTSCHEIDUNG_FELDER, e.art)) return fe('FORM', 'art');
  const fremd = nurSchluessel(e, ENTSCHEIDUNG_SCHLUESSEL);
  if (fremd !== undefined) return fe('SCHLUESSEL_UNBEKANNT', feldName(fremd));
  const falsche = nurSchluessel(e, ENTSCHEIDUNG_FELDER[e.art]);
  if (falsche !== undefined) return fe('FORM', feldName(falsche)); // bekannter Schlüssel, aber nicht für diese Art
  if (e.bestaetigt !== undefined && typeof e.bestaetigt !== 'boolean') return fe('FORM', 'bestaetigt');
  if (streng && e.bestaetigt !== true) return fe('FORM', 'bestaetigt');
  switch (e.art) {
    case 'schon_erfasst': {
      if (!Array.isArray(e.beleg_ids) || e.beleg_ids.length < 1 || e.beleg_ids.length > BELEGE_JE_ENTSCHEIDUNG_MAX) return fe('FORM', 'beleg_ids');
      if (e.beleg_ids.some((x) => typeof x !== 'string' || !BELEG_ID.test(x)) || new Set(e.beleg_ids).size !== e.beleg_ids.length) return fe('FORM', 'beleg_ids');
      if (e.betrag_abweichung_bestaetigt !== undefined && typeof e.betrag_abweichung_bestaetigt !== 'boolean') return fe('FORM', 'betrag_abweichung_bestaetigt');
      if (e.variante_sha !== undefined && (typeof e.variante_sha !== 'string' || !HEX32.test(e.variante_sha))) return fe('FORM', 'variante_sha');
      break;
    }
    case 'nicht_buchen': {
      if (!NICHT_BUCHEN_GRUENDE.includes(e.grund)) return fe('FORM', 'grund');
      if (e.grund === 'sonstiges' && !textOk(e.grund_text)) return fe('FORM', 'grund_text');
      if (e.grund !== 'sonstiges' && e.grund_text !== undefined && !textOk(e.grund_text)) return fe('FORM', 'grund_text');
      if (e.einnahme_ausnehmen_bestaetigt !== undefined && typeof e.einnahme_ausnehmen_bestaetigt !== 'boolean') return fe('FORM', 'einnahme_ausnehmen_bestaetigt');
      if (e.gebuehr_ausnehmen_bestaetigt !== undefined && typeof e.gebuehr_ausnehmen_bestaetigt !== 'boolean') return fe('FORM', 'gebuehr_ausnehmen_bestaetigt');
      break;
    }
    case 'buchen_als': {
      if (!ZIELE.includes(e.ziel)) return fe('FORM', 'ziel');
      if (e.deckung_bestaetigt !== undefined && typeof e.deckung_bestaetigt !== 'boolean') return fe('FORM', 'deckung_bestaetigt');
      break;
    }
    case 'objekt_ref_angeben': if (typeof e.objekt_ref !== 'string' || !REF.test(e.objekt_ref)) return fe('FORM', 'objekt_ref'); if (e.deckung_bestaetigt !== undefined && typeof e.deckung_bestaetigt !== 'boolean') return fe('FORM', 'deckung_bestaetigt'); break;
    case 'variante_waehlen': if (typeof e.variante_sha !== 'string' || !HEX32.test(e.variante_sha)) return fe('FORM', 'variante_sha'); break;
    case 'zusatz_geklaert': {
      if (e.tip_als_umsatz !== undefined && !TIP_ARTEN.includes(e.tip_als_umsatz)) return fe('FORM', 'tip_als_umsatz'); // PHASE2-L2 Punkt 4
      if (!Array.isArray(e.spalten) || e.spalten.length < 1 || e.spalten.length > 5 || e.spalten.some((x) => typeof x !== 'string' || x.length < 1 || x.length > 60) || new Set(e.spalten).size !== e.spalten.length) return fe('FORM', 'spalten');
      break;
    }
    default: break;
  }
  return null;
}

/** Normalform für den Vergleich (Idempotenz) und das Protokoll: sortierte Listen, nur Felder der Art, ohne bestaetigt-Flags. */
export function entscheidungNormal(e) {
  const o = { art: e.art };
  if (e.art === 'schon_erfasst') { o.beleg_ids = [...e.beleg_ids].sort(); if (typeof e.variante_sha === 'string') o.variante_sha = e.variante_sha; }
  if (e.art === 'nicht_buchen') { o.grund = e.grund; if (typeof e.grund_text === 'string') o.grund_text = e.grund_text.trim(); }
  if (e.art === 'buchen_als') { o.ziel = e.ziel; if (e.deckung_bestaetigt === true) o.deckung_bestaetigt = true; }
  if (e.art === 'objekt_ref_angeben') { o.objekt_ref = e.objekt_ref; if (e.deckung_bestaetigt === true) o.deckung_bestaetigt = true; }
  if (e.art === 'variante_waehlen') o.variante_sha = e.variante_sha;
  if (e.art === 'zusatz_geklaert') { o.spalten = [...e.spalten].sort(); if (typeof e.tip_als_umsatz === 'string') o.tip_als_umsatz = e.tip_als_umsatz; }
  return o;
}

function ausnehmenPruefen(liste) {
  if (!Array.isArray(liste) || liste.length < 1 || liste.length > AUSNEHMEN_MAX) return fe('FORM', 'zeilen');
  for (const x of liste) {
    if (!istObj(x)) return fe('FORM', 'zeilen');
    const fremd = nurSchluessel(x, ['zeile_nr', 'code', 'grund', 'grund_text', 'bestaetigt']);
    if (fremd !== undefined) return fe('SCHLUESSEL_UNBEKANNT', 'zeilen');
    if (!ganz(x.zeile_nr) || x.zeile_nr < 1 || x.zeile_nr > 10 ** 7) return fe('FORM', 'zeile_nr');
    if (!LOKAL_CODES.includes(x.code)) return fe('FORM', 'code');
    if (!NICHT_BUCHEN_GRUENDE.includes(x.grund)) return fe('FORM', 'grund');
    if (x.grund === 'nicht_betrieblich' && LOKAL_OHNE_NICHT_BETRIEBLICH.includes(x.code)) return fe('FORM', 'grund');
    if (x.grund === 'sonstiges' ? !textOk(x.grund_text) : (x.grund_text !== undefined && !textOk(x.grund_text))) return fe('FORM', 'grund_text');
    if (x.bestaetigt !== true) return fe('FORM', 'bestaetigt');
  }
  return null;
}

/**
 * Prüfung der Felder der drei Aktionen (nach der gemeinsamen Prüfung von Schlüsseln, anfrage_id, Pflichtfeldern, plattform, konto_ref in plattformbericht-form.js).
 * h: Hilfen aus der Formdatei { HEX32, istTag, bestaetigungenPruefen }. Ergebnis null oder Fehler { code, feld? }.
 */
export function zeilenAnfragePruefen(aktion, a, h) {
  if (typeof a.import_id !== 'string' || !h.HEX32.test(a.import_id)) return fe('FORM', 'import_id');
  if (!h.istTag(a.tag)) return fe('FORM', 'tag');
  if (aktion === 'zeilen_ausnehmen') return ausnehmenPruefen(a.zeilen);
  if (typeof a.z !== 'string' || !h.HEX32.test(a.z)) return fe('FORM', 'z');
  if (aktion === 'zeile_zuruecknehmen') return a.bestaetigt === true ? null : fe('FORM', 'bestaetigt'); // PHASE2-L2 Punkt 3
  if (a.entscheidung !== undefined) { const f = entscheidungPruefen(a.entscheidung, { streng: aktion === 'zeile_entscheiden' }); if (f) return f; }
  if (a.bestaetigungen !== undefined) { const b = h.bestaetigungenPruefen(a.bestaetigungen); if (b) return b; }
  if (a.bestaetigungen !== null && typeof a.bestaetigungen === 'object' && a.bestaetigungen.einnahme_satz !== undefined) return fe('FORM', 'bestaetigungen'); // Vertrag v8: Satzfrage nur bei buchen (hier würde sie protokolliert, aber nie angewandt)
  return null;
}
