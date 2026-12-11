// regel/elster-dateien.js (ELSTER-Fundament, Paket E2): Protokoll der erzeugten ELSTER-Dateien, users/{uid}/elster_dateien/{id}.
// Kontolux übermittelt nichts an das Finanzamt: die Datei entsteht im Browser (App regel/elster-rahmen.js), der Nutzer lädt sie selbst hoch. Der Worker
// führt nur das Protokoll (welche Datei, wann, Prüfsumme, Zeitraum, Formularjahr, Korrektur) als Nachweis (§ 87c-Gedanke „Testprotokoll/Programmstand“,
// Rechtsfragen docs/roadmap-endspurt/09-elster-e2-rechtsfragen.md). Schreiben nur hier (Dienstkonto), Firestore-Regeln unverändert: ohne Client-Regel gilt
// Default-Deny (der Client liest über aktion elster_dateien_liste und den Datenexport, regel/export-worker.js).
// Aktionen (POST /migration, Router in worker.js, UID aus dem geprüften Token):
//   elster_datei_eintragen { anfrage_id, art, zeitraum, formularjahr, korrektur, datei_sha256, dateiname, groesse, kern_version, modul_version, format_stand,
//                            werte, stnr_pseudonym }  -> { ok, id } (Wiederholung: idempotent: true; dieselbe Datei schon protokolliert: schon_vorhanden: true)
//   elster_datei_abgegeben { anfrage_id, id, abgegeben_am 'JJJJ-MM-TT' } -> { ok, id } (einmalig; gleiches Datum noch einmal: idempotent)
//   elster_dateien_liste   { anfrage_id, art?, zeitraum? } -> { ok, dateien: [...] } (nur lesen, auch bei Schalter aus: eigene Daten bleiben sichtbar)
// Schalter elster_dateien (fehlt = aus: 503) mit eigener Kontenliste config/features.features_konten.elster_dateien (fail-closed, auch ohne Eintrag in
// FEATURES_KONTEN_NAMEN). Datenschutz: NIE Steuernummer, Name oder eigene USt-IdNr. Jeder Text in der Anfrage, der wie eine Steuernummer aussieht, wird mit
// STNR_VERBOTEN abgelehnt; die Nummer steht nur als gesalzener Hash (stnr_pseudonym, Salz liegt nur in profil/elster, das der Worker nie liest). Kein Log mit
// Inhalten. Dokument unveränderlich bis auf abgegeben_am (einmal). Aufbewahrung zehn Jahre ab Ende des Erzeugungsjahres (konservativ, Rechtsfrage R5).
// E3 (06.12.2026): ZM- und OSS-Dateien brauchen zusätzlich ihren Schalter (ART_FEATURES, eigene Kontenliste fail-closed); werte nur aus der festen Liste WERTE_FELDER.
// Unteranfragen: config (1), Dokument (1), commit (1) = 3; Liste: config 0, Seiten bis 20.
import {
  antwort, fehlerAntwort, featureAusAntwort, grundpruefung, istObjekt, nurSchluessel, CONFIG_PFAD, configBereinigen, featureAktiv,
  jetztIso, schichtFuer, regelFehler, listeAlle,
} from './gemeinsam.js';
import { kontoAufListe } from './konten-hash.js';
import { schreibe, vorbedingungAus } from './firestore.js';

export const ELSTER_DATEIEN_SAMMLUNG = 'elster_dateien';
export const FEATURE = 'elster_dateien';
export const AKTION_EINTRAGEN = 'elster_datei_eintragen';
export const AKTION_ABGEGEBEN = 'elster_datei_abgegeben';
export const AKTION_LISTE = 'elster_dateien_liste';
export const AKTIONEN = Object.freeze([AKTION_EINTRAGEN, AKTION_ABGEGEBEN, AKTION_LISTE]);
export const MAX_ZEICHEN = 30000;
export const WERTE_MAX_ZEICHEN = 20000;
export const LISTE_MAX = 500;
export const DATEI_MAX_BYTES = 5 * 1024 * 1024;
// ELSTER E3 (06.12.2026): eigener Schalter je Dateiart (fehlt = aus, eigene Kontenliste fail-closed), zusätzlich zu elster_dateien. Nur App-Schalter; hier wirken sie als
// zweite Sicherung, damit eine ZM- oder OSS-Datei nie protokolliert wird, wenn die Funktion für das Konto aus ist.
// UStVA-Datei (11.12.2026, Zweig elster-ustva): ustva braucht elster_ustva_datei.
export const ART_FEATURES = Object.freeze({ zm: 'elster_zm_datei', oss: 'elster_oss_datei', kasse: 'elster_kasse_datei', ustva: 'elster_ustva_datei' }); // E8 (11.12.2026): kasse; UStVA-Datei: ustva
// Feste Liste erlaubter Felder in werte je Dateiart (Gegenlesung E2: „nur Kennzahl -> Cent“). Gleich App regel/elster-werte.js WERTE_FELDER (Paritätstest
// test/elster-e3-dateien.test.mjs). kasse seit E8; ustva seit 11.12.2026 (nur Kennzahl -> volle Euro bzw. Cent, berichtigt 0/1).
export const WERTE_FELDER = Object.freeze({
  zm: /^(zeilen|summe_cent|summe_euro|land_[A-Z]{2}_euro)$/,
  oss: /^(zeilen|zahlbetrag_cent|summe_bemessung_cent|summe_steuer_cent|land_[A-Z]{2}_(steuer|berichtigung)_cent)$/,
  kasse: /^(systeme|systeme_aktiv)$/, // E8: nur Anzahlen der Systeme (gesamt, ohne Außerbetriebnahme)
  ustva: /^(berichtigt|kz(21|35|41|42|43|44|45|46|48|49|50|60|73|76|77|81|84|86|87|89|90|91|93|94|95)_euro|kz(36|37|39|47|59|61|62|63|64|65|66|67|69|74|80|83|85|96|98)_cent)$/,
});

export const ARTEN = Object.freeze({
  ustva: Object.freeze({ endung: 'xml', zeitraum: /^\d{4}-(0[1-9]|1[0-2]|Q[1-4])$/ }),
  zm: Object.freeze({ endung: 'csv', zeitraum: /^\d{4}-(0[1-9]|1[0-2]|Q[1-4])$/ }),
  oss: Object.freeze({ endung: 'csv', zeitraum: /^\d{4}-Q[1-4]$/ }),
  kasse: Object.freeze({ endung: 'xml', zeitraum: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/ }),
});
// Gleich App regel/elster-rahmen.js STNR_MUSTER (Steuernummer am Stück 10 bis 13 Ziffern oder in Bescheid-Schreibweise; USt-IdNr. mit Buchstaben davor zählt nicht)
export const STNR_MUSTER = /(?<![A-Za-z0-9])(\d{10,13})(?!\d)|(?<!\d)(\d{2,3}[ /]\d{3,4}[ /]\d{4,5}|\d{5}[ /]\d{5}|\d{3}[ /]\d{5}|\d{2,3}[ /]\d{3}[ /]\d{4}[ /]\d)(?!\d)/;
const SCHLUESSEL_EINTRAGEN = ['userId', 'token', 'anfrage_id', 'aktion', 'art', 'zeitraum', 'formularjahr', 'korrektur', 'datei_sha256', 'dateiname', 'groesse',
  'kern_version', 'modul_version', 'format_stand', 'werte', 'stnr_pseudonym'];
const SCHLUESSEL_ABGEGEBEN = ['userId', 'token', 'anfrage_id', 'aktion', 'id', 'abgegeben_am'];
const SCHLUESSEL_LISTE = ['userId', 'token', 'anfrage_id', 'aktion', 'art', 'zeitraum'];
const HEX64 = /^[0-9a-f]{64}$/;
const ID_MUSTER = /^(ustva|zm|oss|kasse)_[0-9Q-]{6,10}_[0-9a-f]{16}$/;
const VERSION = /^[0-9A-Za-z._-]{1,40}$/;
const WERT_TEXT = /^[A-Za-z0-9 .,+*_:-]{0,40}$/;
const WERT_SCHLUESSEL = /^[A-Za-z0-9_]{1,40}$/;

export const dateiPfad = (uid, id) => `users/${uid}/elster_dateien/${id}`; // Pfad ausgeschrieben, damit der Wächter M5 (test/integr-2b2-ar-korrektur.test.mjs) die Sammlung sieht
export const idFuer = (art, zeitraum, sha) => `${art}_${zeitraum}_${sha.slice(0, 16)}`;

export function heuteBerlin(jetzt) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(jetzt);
}
// Jahreswechsel (11.12.2026): Jahr nach Berliner Datum statt aus dem UTC-Zeitstempel. Eine Datei vom 01.01.2027 00:30 Berlin (erzeugt_am 2026-12-31T23:30Z)
// bekam sonst 2036-12-31 statt 2037-12-31, ein Jahr zu kurz (test-jahreswechsel-2027.mjs). Nicht lesbare Angabe: wie bisher die ersten vier Zeichen.
export function aufbewahrungBis(erzeugtAmIso) {
  const d = new Date(String(erzeugtAmIso));
  const jahr = Number.isNaN(d.getTime()) ? Number(String(erzeugtAmIso).slice(0, 4)) : Number(heuteBerlin(d).slice(0, 4));
  return `${jahr + 10}-12-31`;
}

// Schalter mit eigener, fail-closed Kontenliste (wirkt auch, solange gemeinsam.js den Namen noch nicht in FEATURES_KONTEN_NAMEN führt)
export function elsterAktivFuerKonto(rohConfig, uid, feature = FEATURE) {
  const cfg = configBereinigen(rohConfig);
  if (!featureAktiv(cfg, feature)) return false;
  const k = istObjekt(rohConfig) && istObjekt(rohConfig.features_konten) ? rohConfig.features_konten : null;
  if (k && Object.hasOwn(k, feature)) return kontoAufListe(k[feature], uid);
  if (istObjekt(rohConfig) && rohConfig.features_konten !== undefined && !istObjekt(rohConfig.features_konten)) return false; // kaputte Liste = niemand
  return true;
}

// Rekursive Prüfung der werte: nur kleine Objekte/Listen, ganze Zahlen, kurze Texte aus einem engen Zeichenvorrat; keine Steuernummer.
export function werteFehler(werte) {
  if (!istObjekt(werte)) return 'WERTE_UNGUELTIG';
  let text;
  try { text = JSON.stringify(werte); } catch { return 'WERTE_UNGUELTIG'; }
  if (text.length > WERTE_MAX_ZEICHEN) return 'WERTE_ZU_GROSS';
  const pruefe = (v, tiefe) => {
    if (tiefe > 4) return 'WERTE_UNGUELTIG';
    if (v === null || typeof v === 'boolean') return null;
    if (typeof v === 'number') return Number.isSafeInteger(v) ? null : 'WERTE_UNGUELTIG';
    if (typeof v === 'string') { if (STNR_MUSTER.test(v)) return 'STNR_VERBOTEN'; return WERT_TEXT.test(v) ? null : 'WERTE_UNGUELTIG'; }
    if (Array.isArray(v)) { if (v.length > 1500) return 'WERTE_UNGUELTIG'; for (const x of v) { const f = pruefe(x, tiefe + 1); if (f) return f; } return null; }
    if (istObjekt(v)) {
      const e = Object.entries(v);
      if (e.length > 100) return 'WERTE_UNGUELTIG';
      for (const [k, x] of e) {
        if (STNR_MUSTER.test(k)) return 'STNR_VERBOTEN';
        if (!WERT_SCHLUESSEL.test(k)) return 'WERTE_UNGUELTIG';
        const f = pruefe(x, tiefe + 1); if (f) return f;
      }
      return null;
    }
    return 'WERTE_UNGUELTIG';
  };
  return pruefe(werte, 0);
}

// Rein. Eingabefehler eines Eintrags (nach Grundprüfung).
export function eintragFehler(b) {
  if (!nurSchluessel(b, SCHLUESSEL_EINTRAGEN)) return 'SCHLUESSEL_UNBEKANNT';
  // jede Text-Angabe außerhalb der werte auf Steuernummer prüfen (Wächter, bevor die Form geprüft wird)
  for (const k of ['zeitraum', 'dateiname', 'kern_version', 'modul_version', 'format_stand']) if (typeof b[k] === 'string' && STNR_MUSTER.test(b[k])) return 'STNR_VERBOTEN';
  const a = ARTEN[b.art];
  if (!Object.hasOwn(ARTEN, b.art)) return 'ART_UNGUELTIG';
  if (typeof b.zeitraum !== 'string' || !a.zeitraum.test(b.zeitraum)) return 'ZEITRAUM_UNGUELTIG';
  if (!Number.isSafeInteger(b.formularjahr) || b.formularjahr < 2021 || b.formularjahr > 2100) return 'FORMULARJAHR_UNGUELTIG';
  if (typeof b.korrektur !== 'boolean') return 'KORREKTUR_UNGUELTIG';
  if (typeof b.datei_sha256 !== 'string' || !HEX64.test(b.datei_sha256)) return 'PRUEFSUMME_UNGUELTIG';
  const erwartet = `kontolux-${b.art}-${b.zeitraum}-${b.datei_sha256.slice(0, 8)}`;
  if (typeof b.dateiname !== 'string' || (b.dateiname !== `${erwartet}.${a.endung}` && b.dateiname !== `${erwartet}-berichtigt.${a.endung}`)) return 'DATEINAME_UNGUELTIG';
  if (!Number.isSafeInteger(b.groesse) || b.groesse < 1 || b.groesse > DATEI_MAX_BYTES) return 'GROESSE_UNGUELTIG';
  if (!(b.kern_version === null || b.kern_version === undefined || (typeof b.kern_version === 'string' && VERSION.test(b.kern_version)))) return 'VERSION_UNGUELTIG';
  if (typeof b.modul_version !== 'string' || !VERSION.test(b.modul_version)) return 'VERSION_UNGUELTIG';
  if (typeof b.format_stand !== 'string' || !VERSION.test(b.format_stand)) return 'VERSION_UNGUELTIG';
  if (typeof b.stnr_pseudonym !== 'string' || !HEX64.test(b.stnr_pseudonym)) return 'PSEUDONYM_UNGUELTIG';
  const wf = werteFehler(b.werte === undefined ? {} : b.werte);
  if (wf) return wf;
  return Object.hasOwn(WERTE_FELDER, b.art) ? werteListeFehler(b.art, b.werte === undefined ? {} : b.werte) : null;
}

// E3: werte einer Dateiart mit fester Liste: flach, nur erlaubte Felder, nur ganze Zahlen
export function werteListeFehler(art, werte) {
  const muster = WERTE_FELDER[art];
  if (!muster || !istObjekt(werte)) return 'WERTE_UNGUELTIG';
  for (const [k, v] of Object.entries(werte)) {
    if (!muster.test(k)) return 'WERTE_FELD_UNERLAUBT';
    if (!Number.isSafeInteger(v)) return 'WERTE_UNGUELTIG';
  }
  return null;
}

async function konfigAktiv(fs, uid, art) {
  const cfg = await fs.get(CONFIG_PFAD);
  const roh = cfg ? cfg.daten : null;
  if (!elsterAktivFuerKonto(roh, uid)) return false;
  return Object.hasOwn(ART_FEATURES, art) ? elsterAktivFuerKonto(roh, uid, ART_FEATURES[art]) : true;
}

async function eintragen(body, fs, uid, zeit, cors) {
  if (!(await konfigAktiv(fs, uid, typeof body.art === 'string' ? body.art : null))) return featureAusAntwort(cors);
  const fehler = eintragFehler(body);
  if (fehler) return fehlerAntwort(400, fehler, cors);
  const id = idFuer(body.art, body.zeitraum, body.datei_sha256);
  const pfad = dateiPfad(uid, id);
  const alt = await fs.get(pfad);
  if (alt && istObjekt(alt.daten)) {
    if (alt.daten.datei_sha256 !== body.datei_sha256) return fehlerAntwort(409, 'KONFLIKT', cors);
    if (alt.daten.anfrage_id === body.anfrage_id) return antwort({ ok: true, id, idempotent: true }, 200, cors);
    return antwort({ ok: true, id, schon_vorhanden: true }, 200, cors);
  }
  const neu = {
    art: body.art, zeitraum: body.zeitraum, formularjahr: body.formularjahr, korrektur: body.korrektur,
    datei_sha256: body.datei_sha256, dateiname: body.dateiname, groesse: body.groesse,
    kern_version: typeof body.kern_version === 'string' ? body.kern_version : null, modul_version: body.modul_version, format_stand: body.format_stand,
    werte: body.werte === undefined ? {} : body.werte, stnr_pseudonym: body.stnr_pseudonym,
    erzeugt_am: zeit, anfrage_id: body.anfrage_id, abgegeben_am: null, abgegeben_eingetragen_am: null,
    aufbewahrung_bis: aufbewahrungBis(zeit), schema: 1,
  };
  await fs.commit([schreibe.anlegen(pfad, neu)]);
  return antwort({ ok: true, id }, 200, cors);
}

async function abgegeben(body, fs, uid, zeit, heute, cors) {
  if (!(await konfigAktiv(fs, uid))) return featureAusAntwort(cors);
  if (!nurSchluessel(body, SCHLUESSEL_ABGEGEBEN)) return fehlerAntwort(400, 'SCHLUESSEL_UNBEKANNT', cors);
  if (typeof body.id !== 'string' || !ID_MUSTER.test(body.id)) return fehlerAntwort(400, 'ID_UNGUELTIG', cors);
  if (typeof body.abgegeben_am !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.abgegeben_am) || body.abgegeben_am > heute) return fehlerAntwort(400, 'ABGABEDATUM_UNGUELTIG', cors);
  const pfad = dateiPfad(uid, body.id);
  const dok = await fs.get(pfad);
  if (!dok || !istObjekt(dok.daten)) return fehlerAntwort(404, 'NICHT_GEFUNDEN', cors);
  const erzeugtTag = heuteBerlin(new Date(dok.daten.erzeugt_am));
  if (body.abgegeben_am < erzeugtTag) return fehlerAntwort(400, 'ABGABEDATUM_UNGUELTIG', cors);
  if (dok.daten.abgegeben_am) {
    if (dok.daten.abgegeben_am === body.abgegeben_am) return antwort({ ok: true, id: body.id, idempotent: true }, 200, cors);
    return fehlerAntwort(409, 'SCHON_ABGEGEBEN', cors);
  }
  await fs.commit([schreibe.aendern(pfad, { abgegeben_am: body.abgegeben_am, abgegeben_eingetragen_am: zeit }, ['abgegeben_am', 'abgegeben_eingetragen_am'], vorbedingungAus(dok))]);
  return antwort({ ok: true, id: body.id }, 200, cors);
}

async function liste(body, fs, uid, cors) {
  if (!nurSchluessel(body, SCHLUESSEL_LISTE)) return fehlerAntwort(400, 'SCHLUESSEL_UNBEKANNT', cors);
  if (body.art !== undefined && !Object.hasOwn(ARTEN, body.art)) return fehlerAntwort(400, 'ART_UNGUELTIG', cors);
  if (body.zeitraum !== undefined && !(typeof body.zeitraum === 'string' && /^\d{4}-[0-9Q-]{2,5}$/.test(body.zeitraum))) return fehlerAntwort(400, 'ZEITRAUM_UNGUELTIG', cors);
  const l = await listeAlle(fs, `users/${uid}/elster_dateien`);
  const dateien = l.dokumente
    .map((d) => ({ id: String(d.pfad).split('/').pop(), ...(istObjekt(d.daten) ? d.daten : {}) }))
    .filter((d) => (body.art === undefined || d.art === body.art) && (body.zeitraum === undefined || d.zeitraum === body.zeitraum))
    .sort((a, b) => (String(b.erzeugt_am) > String(a.erzeugt_am) ? 1 : String(b.erzeugt_am) < String(a.erzeugt_am) ? -1 : 0))
    .slice(0, LISTE_MAX)
    .map(({ anfrage_id, ...rest }) => rest); // anfrage_id ist ein technischer Wert
  return antwort({ ok: true, dateien }, 200, cors);
}

export async function regelElsterDateien(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true, maxZeichen: MAX_ZEICHEN });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  if (!AKTIONEN.includes(body.aktion)) return fehlerAntwort(400, 'AKTION_UNBEKANNT', cors);
  const uid = body.userId;
  const zeit = jetztIso(deps);
  const heute = typeof deps.heute === 'function' ? deps.heute() : heuteBerlin(new Date(zeit));
  try {
    const fs = await schichtFuer(deps);
    if (body.aktion === AKTION_EINTRAGEN) return await eintragen(body, fs, uid, zeit, cors);
    if (body.aktion === AKTION_ABGEGEBEN) return await abgegeben(body, fs, uid, zeit, heute, cors);
    return await liste(body, fs, uid, cors);
  } catch (e) {
    return regelFehler(e, ELSTER_DATEIEN_SAMMLUNG, cors);
  }
}
