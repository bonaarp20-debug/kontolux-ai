// regel/beleg-klaeren.js: Klärungsweg P2 (Projekt Integrationen, Konzept docs/integrationen-analyse/BO-klaerungsweg-konzept.md, Abschnitt 2 und P2; Vertrag docs/klaerung-p2-vertrag.md).
// Nutzeraktion POST /migration { aktion: 'beleg_klaeren', anfrage_id, beleg_id, update_time?, angaben, bestaetigt: true } (Speicherweg des Klärungsdialogs, Variante E).
// Der Nutzer bestätigt für einen offenen Webhook-Beleg (Mischbestellung 'gemischt', Satz offen, Satz weicht ab) die Beträge je Satz (19 und 7 %) und das Datum. Der Worker traut dem
// Browser nur diese Angaben und prüft alles selbst: Besitz (Pfad users/{geprüfte UID}), Schalter 'klaerungsdialog' (fehlt oder nicht lesbar = aus, 503), Beleg offen und klärbar
// (Einnahme, Quelle ohne Wiederverkäufer, Inland, Euro, keine USt-IdNr., Plattformdaten mit gültiger Signatur), Summe gleich Brutto auf den Cent, Rundung höchstens 1 Cent je Satz,
// Satzliste am Tag (19/7), Datum (Berliner Tag, nicht in der Zukunft), Status Regelbesteuerung am Leistungstag, Kern-Ergebnis (normalisiereEingabe plus validiereBeleg streng, keine
// Blocker), Festschreibung (neu und alt). Nichts wird geraten: fehlt etwas, bleibt der Beleg offen und nichts wird geschrieben.
// Geschrieben wird in EINEM Schreibvorgang mit updateTime-Vorbedingung: steuer (Positionen je Satz, Muster Kassenbuch und Variante B, Beleg-Steuerwahl inland_19), schema_version 2, die
// Altfelder mwst_satz ('gemischt' bei mehreren Sätzen, kassenbelegAltfelder), betrag_netto, datum (Rechnungsdatum, für den Drift-Wächter), buchungstext (Offen-Hinweis ersetzt durch den
// Vermerk 'Von dir bestätigt am ...'), ust_unklar gelöscht, legacy_hash neu; dazu im selben commit der Audit-Eintrag (Aktion beleg_klaeren, nur IDs und Zähler).
// Daten für die Rücknahme: steuer.migration.klaerung { art 'klaerungsdialog', legacy_vorher { mwst_satz, betrag_netto, datum, ust_unklar, buchungstext }, vorher_schema_version, vorher_steuer }.
// Die Gegenaktion selbst ist nicht Teil von P2 (Vertrag 6). Der Steuerkern wird nicht geändert.
import * as Steuerkern from '../steuerkern/index.js';
import {
  antwort, fehlerAntwort, grundpruefung, istObjekt, nurSchluessel, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, featureAusAntwort, jetztIso, schichtFuer, regelFehler,
  listeAlle, ANFRAGE_ID_MUSTER, FEATURE_KLAERUNGSDIALOG,
} from './gemeinsam.js';
import { schreibe, FirestoreFehler, BudgetFehler } from './firestore.js';
import { auditSchreibvorgaenge, kopfPfad } from './audit.js';
import { aktuellPfad } from './steuerprofil.js';
import { profilBereit, wirkPerioden } from './schreibweg-v2.js';
import { legacyHash } from './drift.js';
import { klaerungsGrundlage, klaerungEingabe } from './klaerung.js';
import { altFestMonate, altMonateSperren } from './klaerung-altmonat.js';
import { saetzeAm } from './mischsatz-b.js';
import { istFremdwaehrungstext } from './erstattung-korrektur.js';
import { plattformDatenDesBelegs, CODE_UNGEPRUEFT } from './plattform-signatur.js';

export const BELEG_KLAEREN_AKTION = 'beleg_klaeren';
export const KLAERUNG_ART = 'klaerungsdialog';
const DOK_ID_MUSTER = /^[A-Za-z0-9_.-]{1,200}$/;
const TAG = /^\d{4}-\d{2}-\d{2}$/;
const SCHLUESSEL = ['userId', 'aktion', 'anfrage_id', 'beleg_id', 'update_time', 'angaben', 'bestaetigt', 'modus', 'versand', 'token']; // token setzt der Router bei jedem geschützten Pfad
const ANGABEN_SCHLUESSEL = ['rechnungsdatum', 'leistungsdatum', 'positionen'];
const POSITION_SCHLUESSEL = ['satz_bp', 'brutto_cent', 'ust_cent', 'netto_cent'];
const CENT_MAX = 1000000000;
// Quellen ohne Wiederverkäufer (Digistore24, CopeCart, Ablefy: eigene Frage, BM 2.2) und ohne SumUp (Kasse)
const QUELLEN = Object.freeze(['shopify_webhook', 'mollie_webhook', 'stripe_webhook', 'paypal_webhook']);
// Offen-Gründe des Kerns, die diese Klärung auflöst (Satz fehlt, Satz mehrdeutig, Steuerfall nicht gewählt, Datum fehlt im Kern-Modus an)
const GRUENDE = Object.freeze(['satz_fehlt', 'mwst_keine_mehrdeutig', 'steuerfall_nicht_gewaehlt', 'datum_fehlt']);
const NIE_DETAILS = Object.freeze(['mahnung', 'fa_kategorie_mit_satz']);
const FORMAL = /^PF_(SCHEMA|STEUER|CENT|SUMME|BETRAG_ZU_GROSS|DATUM_FORMAT|SATZ|POSITIONEN|BELEG_ART|RICHTUNG|STEUERFALL)/;
const HINWEIS_PRAEFIXE = ['Mehrere Steuersätze in dieser Bestellung:', 'Steuersatz offen:', 'Sätze laut'];
const nichtLeer = (s) => typeof s === 'string' && s.trim().length > 0;
const ganz = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max;
const dokPfad = (uid, id) => `users/${uid}/dokumente/${id}`;
const berlinTag = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(iso));
const datumText = (t) => `${t.slice(8, 10)}.${t.slice(5, 7)}.${t.slice(0, 4)}`;
const satzText = (bp) => (bp % 100 ? String(bp / 100).replace('.', ',') : String(bp / 100));
const euro = (c) => `${(c / 100).toFixed(2).replace('.', ',')} €`;

// ---------------------------------------------------------------------------------------------
// Versand-Vorschlag (K1): bezahlter Versand mit nur einem Satz in einer Mischbestellung wird anteilig nach Warenwert (brutto) auf die Sätze der Ware verteilt (UStAE 14.5 Abs. 21).
// Nur ein Vorschlag: der Nutzer bestätigt oder ändert ihn im Dialog; der Worker schreibt nichts daraus. Cent-Rundung nach größtem Rest (Gleichstand: höherer Satz zuerst), Summe genau.
// versand: { versand_brutto_cent, ware: [{ satz_bp, brutto_cent }] } (gleiche Sätze werden zusammengefasst). Ergebnis { vorschlag: true, positionen: [{ satz_bp, brutto_cent }] } oder null (ungültig).
// ---------------------------------------------------------------------------------------------
export function versandVorschlag(eingabe) {
  const e = istObjekt(eingabe) ? eingabe : {};
  const v = e.versand_brutto_cent;
  if (!ganz(v, 0, CENT_MAX) || !Array.isArray(e.ware) || e.ware.length === 0 || e.ware.length > 10) return null;
  const jeSatz = new Map();
  for (const w of e.ware) {
    if (!istObjekt(w) || !ganz(w.satz_bp, 0, 10000) || !ganz(w.brutto_cent, 1, CENT_MAX)) return null;
    jeSatz.set(w.satz_bp, (jeSatz.get(w.satz_bp) || 0) + w.brutto_cent);
  }
  if (v === 0) return { vorschlag: true, positionen: [] };
  const summe = [...jeSatz.values()].reduce((a, b) => a + b, 0);
  const zeilen = [...jeSatz.entries()].map(([satz_bp, ware]) => ({ satz_bp, ware, anteil: Math.floor((v * ware) / summe), rest: (v * ware) % summe }));
  let uebrig = v - zeilen.reduce((a, z) => a + z.anteil, 0);
  for (const z of [...zeilen].sort((a, b) => b.rest - a.rest || b.satz_bp - a.satz_bp)) { if (uebrig <= 0) break; z.anteil += 1; uebrig -= 1; }
  return { vorschlag: true, positionen: zeilen.sort((a, b) => b.satz_bp - a.satz_bp).map((z) => ({ satz_bp: z.satz_bp, brutto_cent: z.anteil })) };
}

// ---------------------------------------------------------------------------------------------
// Eingabe (rein): Form der Anfrage. Ergebnis null oder Fehlercode (400).
// ---------------------------------------------------------------------------------------------
export function eingabeFehler(body) {
  if (body.aktion !== BELEG_KLAEREN_AKTION) return 'AKTION_UNBEKANNT';
  if (!nurSchluessel(body, SCHLUESSEL)) return 'SCHLUESSEL_UNBEKANNT';
  if (!ANFRAGE_ID_MUSTER.test(String(body.anfrage_id || ''))) return 'ANFRAGE_ID_UNGUELTIG';
  if (typeof body.beleg_id !== 'string' || !DOK_ID_MUSTER.test(body.beleg_id)) return 'BELEG_ID_UNGUELTIG';
  if (body.update_time !== undefined && (typeof body.update_time !== 'string' || body.update_time.length > 40)) return 'UPDATE_TIME_UNGUELTIG';
  const vorschau = body.modus === 'vorschau';
  if (body.modus !== undefined && !vorschau) return 'MODUS_UNGUELTIG';
  if (!vorschau && body.bestaetigt !== true) return 'BESTAETIGUNG_FEHLT';
  const a = body.angaben;
  if (!istObjekt(a) || !nurSchluessel(a, ANGABEN_SCHLUESSEL)) return 'ANGABEN_UNGUELTIG';
  if (typeof a.rechnungsdatum !== 'string' || !TAG.test(a.rechnungsdatum)) return 'ANGABEN_UNGUELTIG';
  if (a.leistungsdatum !== undefined && (typeof a.leistungsdatum !== 'string' || !TAG.test(a.leistungsdatum))) return 'ANGABEN_UNGUELTIG';
  if (!Array.isArray(a.positionen) || a.positionen.length < 1 || a.positionen.length > 3) return 'ANGABEN_UNGUELTIG';
  for (const p of a.positionen) {
    if (!istObjekt(p) || !nurSchluessel(p, POSITION_SCHLUESSEL) || !ganz(p.satz_bp, 0, 10000) || !ganz(p.brutto_cent, 1, CENT_MAX)) return 'ANGABEN_UNGUELTIG';
    for (const k of ['ust_cent', 'netto_cent']) if (p[k] !== undefined && !ganz(p[k], 0, CENT_MAX)) return 'ANGABEN_UNGUELTIG';
  }
  if (body.versand !== undefined && versandVorschlag({ versand_brutto_cent: istObjekt(body.versand) ? body.versand.brutto_cent : undefined, ware: istObjekt(body.versand) ? body.versand.ware : undefined }) === null) return 'VERSAND_UNGUELTIG';
  return null;
}

// Hinweise der Variante A und der Satz-Offen-Fälle aus dem Buchungstext nehmen (Teile durch ' · ' getrennt)
function textOhneOffenHinweis(text) {
  return String(text || '').split(' · ').filter((t) => t !== '' && !HINWEIS_PRAEFIXE.some((p) => t.startsWith(p)));
}
function vermerk(heute, positionen) {
  const teile = positionen.map((p) => `${satzText(p.satz_bp)} % (${euro(p.brutto_cent)} brutto)`);
  return `Von dir bestätigt am ${datumText(heute)}: ${teile.length > 1 ? `${teile.slice(0, -1).join(', ')} und ${teile[teile.length - 1]}` : teile[0]}`;
}
const nein = (grund, extra = {}) => ({ code: 'abgelehnt', grund, ...extra });

// ---------------------------------------------------------------------------------------------
// Entscheidung (rein, kein Netz). kontext: { profil, zeit, anfrage_id, festPerioden, kernOptionen, pdGrund, updateTimeErwartet, vorschau }
// Ergebnis: { code: 'geklaert' | 'bereits_geklaert' | 'vorschau', write?, steuer?, ... } oder { code: 'abgelehnt', grund }.
// ---------------------------------------------------------------------------------------------
export function klaerungBauen(uid, id, dok, angaben, kontext) {
  const { profil, zeit, anfrage_id: anfrageId, festPerioden = [], kernOptionen, pdGrund = null, updateTimeErwartet = null, vorschau = false } = kontext;
  if (!dok || !istObjekt(dok.daten)) return { code: 'fehlt' };
  const d = dok.daten;
  const gespeichert = istObjekt(d.steuer) ? d.steuer : null;
  if (updateTimeErwartet && updateTimeErwartet !== dok.updateTime) return nein('beleg_geaendert');
  if (d.gesperrt === true || (gespeichert && gespeichert.gesperrt === true)) return nein('beleg_gesperrt', { gesperrt: true });
  // Idempotenz: dieselbe Anfrage hat diesen Beleg geklärt und der Kern bestätigt das gespeicherte steuer als gültig
  const k = gespeichert && istObjekt(gespeichert.migration) && istObjekt(gespeichert.migration.klaerung) ? gespeichert.migration.klaerung : null;
  const g = klaerungsGrundlage(id, d, profil);
  if (d.schema_version === 2 && k && k.art === KLAERUNG_ART && nichtLeer(anfrageId) && k.anfrage_id === anfrageId && !g.code && g.quelle === 'v2' && !vorschau) return { code: 'bereits_geklaert' };
  // Klärbar: Einnahme von einer Plattform ohne Wiederverkäufer, nicht gelöscht, keine Erstattung, Euro, Inland
  if (d.typ !== 'rechnung_ausgehend') return nein('keine_einnahme');
  if (!QUELLEN.includes(d.quelle)) return nein('quelle_nicht_unterstuetzt');
  if (d.deleted === true || d.storniert === true) return nein('beleg_geloescht');
  if (d.erstattung === true || d.erstattung_status !== undefined) return nein('erstattung');
  if (istObjekt(d.fremd) || istFremdwaehrungstext(d.buchungstext) || d.ust_unklar === true) return nein('fremdwaehrung_oder_unklar');
  if (pdGrund) return nein(CODE_UNGEPRUEFT);
  const pd = istObjekt(d.plattform_daten) ? d.plattform_daten : null;
  if (pd) {
    if (pd.fall !== undefined && pd.fall !== 'inland') return nein('ausland');
    if (typeof pd.waehrung === 'string' && pd.waehrung && pd.waehrung.toUpperCase() !== 'EUR') return nein('fremdwaehrung_oder_unklar');
    if (istObjekt(pd.plattform_steuer) && pd.plattform_steuer.channel_liable === true) return nein('channel_liable');
    if (istObjekt(pd.gegenpartei) && typeof pd.gegenpartei.ust_id === 'string' && pd.gegenpartei.ust_id) return nein('firmenkunde_ust_id');
    if (istObjekt(pd.gegenpartei) && pd.gegenpartei.land_rechnung && pd.gegenpartei.land_rechnung !== 'DE') return nein('ausland');
  }
  if (g.code) return nein('kern_fehler');
  const s = g.steuer;
  if (s.steuerfall !== 'UNBEKANNT' || s.wirkungslos === true || istObjekt(s.oss)) return nein('nicht_offen');
  if (s.beleg_art !== 'rechnung' && s.beleg_art !== 'quittung') return nein('nicht_offen');
  if ((typeof s.unbekannt_grund === 'string' && !GRUENDE.includes(s.unbekannt_grund)) || NIE_DETAILS.includes(s.unbekannt_detail)) return nein('grund_nicht_klaerbar');
  const brutto = Steuerkern.euroZuCent(Number(d.betrag));
  if (!Number.isSafeInteger(brutto) || brutto <= 0 || (istObjekt(s.summe) && Number.isSafeInteger(s.summe.brutto_cent) && s.summe.brutto_cent !== brutto)) return nein('brutto_unklar');

  // Angaben des Nutzers
  const heute = berlinTag(zeit);
  const re = angaben.rechnungsdatum;
  const le = angaben.leistungsdatum || re;
  if (![re, le].every((t) => TAG.test(t) && Steuerkern.istDatum(t) && t <= heute)) return nein('datum_ungueltig');
  const liste = saetzeAm(le);
  const listeRe = saetzeAm(re);
  if (!liste || !listeRe || liste[0] !== 1900 || liste[1] !== 700 || listeRe[0] !== 1900 || listeRe[1] !== 700) return nein('satzliste_datum');
  const pos = angaben.positionen;
  if (pos.some((p) => p.satz_bp === 0)) return nein('null_prozent_nicht_unterstuetzt');
  if (new Set(pos.map((p) => p.satz_bp)).size !== pos.length) return nein('satz_doppelt');
  if (pos.some((p) => p.satz_bp !== 1900 && p.satz_bp !== 700)) return nein('satz_unzulaessig');
  if (pos.reduce((a, p) => a + p.brutto_cent, 0) !== brutto) return nein('summe_passt_nicht');
  const sortiert = [...pos].sort((a, b) => b.satz_bp - a.satz_bp);
  const kernPos = [];
  for (const p of sortiert) {
    const kern = Steuerkern.ustAusBrutto(p.brutto_cent, p.satz_bp);
    if (!Number.isSafeInteger(kern)) return nein('kern_ungueltig');
    const ust = p.ust_cent === undefined ? kern : p.ust_cent;
    if (Math.abs(ust - kern) > 1) return nein('rundung');
    if (ust > p.brutto_cent) return nein('summe_passt_nicht');
    if (p.netto_cent !== undefined && p.netto_cent !== p.brutto_cent - ust) return nein('netto_passt_nicht');
    kernPos.push({ bez: `Umsatz ${satzText(p.satz_bp)} % (von dir bestätigt)`, netto_cent: p.brutto_cent - ust, ust_cent: ust, satz_bp: p.satz_bp });
  }
  let status = null;
  try { status = Steuerkern.statusAm(profil, le).status; } catch { status = null; }
  if (status !== 'regel') return nein('status_nicht_regel');

  // Kern: Beträge, Zahlungen und Beleg-Art aus dem Beleg, Positionen und Daten vom Nutzer
  let r;
  try {
    const steuerwahl = sortiert.length === 1 && sortiert[0].satz_bp === 700 ? 'inland_7' : 'inland_19';
    const ein = { ...klaerungEingabe(id, s, steuerwahl), positionen: kernPos, rechnungsdatum: re, leistungsdatum: le };
    delete ein.betrag; delete ein.leistung;
    r = Steuerkern.normalisiereEingabe(ein, { profil, stichtag: heute });
  } catch { return nein('kern_fehler'); }
  const neu = r && r.beleg;
  const erwartet = sortiert.length === 1 && sortiert[0].satz_bp === 700 ? 'A_INLAND_7' : 'A_INLAND_19';
  if (!neu || !istObjekt(neu.steuer) || neu.steuer.steuerfall !== erwartet || (r.pflichtfeld_fehler || []).length) return nein('kern_ungueltig');
  const np = Array.isArray(neu.steuer.positionen) ? neu.steuer.positionen : [];
  if (np.length !== kernPos.length || !istObjekt(neu.steuer.summe) || neu.steuer.summe.brutto_cent !== brutto) return nein('kern_ungueltig');
  let v;
  try { v = Steuerkern.validiereBeleg(neu, { modus: 'streng', stichtag: heute }); } catch { return nein('kern_fehler'); }
  if (((v && v.blocker) || []).length) return nein('kern_ungueltig', { blocker: [...new Set(v.blocker.map((x) => x && x.code).filter((c) => typeof c === 'string'))].slice(0, 10) });

  // Plattform-Vorbelegung (nur mit gültiger Signatur gelesen): Abweichungen je Satz zur Plattform (für Vermerk und Audit-Daten, nie zum Ablehnen)
  const plattformPos = pd && istObjekt(pd.plattform_steuer) && Array.isArray(pd.plattform_steuer.positionen) ? pd.plattform_steuer.positionen.filter((p) => istObjekt(p) && Number.isSafeInteger(p.satz_bp)) : [];
  const abweichungen = [];
  if (plattformPos.length) {
    for (const p of np) {
      const q = plattformPos.find((x) => x.satz_bp === p.satz_bp);
      if (!q || q.brutto_cent !== p.brutto_cent) abweichungen.push({ satz_bp: p.satz_bp, plattform_brutto_cent: q ? q.brutto_cent : null, nutzer_brutto_cent: p.brutto_cent });
    }
    for (const q of plattformPos) if (!np.some((p) => p.satz_bp === q.satz_bp) && q.brutto_cent > 0) abweichungen.push({ satz_bp: q.satz_bp, plattform_brutto_cent: q.brutto_cent, nutzer_brutto_cent: null });
  }
  const ergebnisPos = np.map((p) => ({ satz_bp: p.satz_bp, netto_cent: p.netto_cent, ust_cent: p.ust_cent, brutto_cent: p.netto_cent + p.ust_cent }));
  if (vorschau) return { code: 'vorschau', vorschau: { steuerfall: neu.steuer.steuerfall, positionen: ergebnisPos, summe: neu.steuer.summe, rechnungsdatum: re, leistungsdatum: le, abweichungen_zur_plattform: abweichungen, quelle_vorbelegung: plattformPos.length ? 'plattform' : null } };

  // Festschreibung: nie in einen festgeschriebenen oder gerade gesperrten Zeitraum hinein ändern
  if (festPerioden.length) {
    const vorher = wirkPerioden({ steuer: s }, profil, kernOptionen);
    const nachher = wirkPerioden(neu, profil, kernOptionen);
    if ([...vorher, ...nachher].some((p) => festPerioden.includes(p))) return nein('zeitraum_festgeschrieben', { gesperrt: true });
  }

  // Schreibvorgang: steuer plus Altfelder in einem Zug
  const m = istObjekt(s.migration) ? s.migration : { flags: [], hinweise: [] };
  const vorherWert = (kf) => (d[kf] === undefined ? null : d[kf]);
  const steuerOhne = {
    ...neu.steuer,
    steuerfall_herkunft: 'nutzer',
    herkunft: { ...(istObjekt(s.herkunft) ? s.herkunft : {}), weg: g.migriert ? 'migration' : (g.quelle === 'v2' && istObjekt(d.steuer.herkunft) && nichtLeer(d.steuer.herkunft.weg) ? d.steuer.herkunft.weg : 'klaerungsdialog'), kern_version: Steuerkern.KERN_VERSION },
  };
  const alt = Steuerkern.kassenbelegAltfelder(steuerOhne);
  const buchungstext = [...textOhneOffenHinweis(d.buchungstext), vermerk(heute, ergebnisPos), ...(abweichungen.length ? ['abweichend von den Angaben der Plattform'] : [])].join(' · ');
  const neuLegacy = { mwst_satz: alt.mwst_satz, betrag_netto: alt.betrag_netto, datum: re };
  const dNeu = { ...d, ...neuLegacy };
  delete dNeu.ust_unklar;
  const klaerung = {
    art: KLAERUNG_ART, steuerwahl: steuerOhne.steuerfall, am: zeit, vorher: s.unbekannt_grund || null, anfrage_id: anfrageId || null, quelle: g.quelle, bestaetigt_von_nutzer: true,
    quelle_vorbelegung: plattformPos.length ? 'plattform' : null, abweichungen,
    legacy_vorher: { mwst_satz: vorherWert('mwst_satz'), betrag_netto: vorherWert('betrag_netto'), datum: vorherWert('datum'), ust_unklar: vorherWert('ust_unklar'), buchungstext: vorherWert('buchungstext') },
    vorher_schema_version: d.schema_version === 2 ? 2 : 1,
    ...(gespeichert ? { vorher_steuer: gespeichert } : {}),
  };
  const steuer = { ...steuerOhne, migration: { ...m, legacy_hash: legacyHash(dNeu), klaerung } };
  // Gegenprobe wie bei der Sammelklärung: Drift-Wächter 'ok' und der Kern liest genau diesen Steuerfall
  const probe = { ...dNeu, schema_version: 2, steuer, id, buchungstext };
  try {
    if (Steuerkern.driftStatus(probe) !== 'ok') return nein('drift_gegenprobe');
    const gelesen = Steuerkern.belegFuerKern(probe, profil);
    if (!gelesen || gelesen.quelle !== 'v2' || !gelesen.beleg || gelesen.beleg.steuer.steuerfall !== steuer.steuerfall) return nein('drift_gegenprobe');
  } catch { return nein('drift_gegenprobe'); }
  const felder = { steuer, schema_version: 2, ...neuLegacy, buchungstext };
  const maske = ['steuer', 'schema_version', 'mwst_satz', 'betrag_netto', 'datum', 'buchungstext', ...('ust_unklar' in d ? ['ust_unklar'] : [])];
  let write;
  try { write = schreibe.aendern(dokPfad(uid, id), felder, maske, { updateTime: dok.updateTime }); } catch { return nein('kern_fehler'); }
  return { code: 'geklaert', write, sperrDok: dok, steuerfall: steuer.steuerfall, saetze: ergebnisPos.map((p) => p.satz_bp), abweichungen: abweichungen.length };
}

// ---------------------------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------------------------
export async function regelBelegKlaeren(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const fehler = eingabeFehler(body);
  if (fehler) return fehlerAntwort(400, fehler, cors);
  const uid = body.userId;
  const id = body.beleg_id;
  const zeit = jetztIso(deps);
  const vorschau = body.modus === 'vorschau';
  try {
    const fs = await schichtFuer(deps);
    const docs = await fs.batchGet([aktuellPfad(uid), CONFIG_PFAD, kopfPfad(uid), dokPfad(uid, id)]);
    const config = configFuerKonto(configBereinigen(docs.get(CONFIG_PFAD)?.daten), uid);
    if (featureAktiv(config, FEATURE_KLAERUNGSDIALOG) !== true) return featureAusAntwort(cors); // fail-closed: fehlt, 'aus' oder nicht lesbar = 503
    const profil = docs.get(aktuellPfad(uid))?.daten;
    if (!profilBereit(profil)) return fehlerAntwort(409, 'PROFIL_NICHT_BESTAETIGT', cors);
    const dok = docs.get(dokPfad(uid, id));
    if (!dok) return fehlerAntwort(404, 'BELEG_FEHLT', cors);
    const pd = await plattformDatenDesBelegs(env, uid, id, dok.daten);
    const pdGrund = pd && !pd.ok ? pd.grund : null;
    const kontext = { profil, zeit, anfrage_id: body.anfrage_id, festPerioden: [], kernOptionen: undefined, pdGrund, updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null, vorschau };
    let e = klaerungBauen(uid, id, dok, body.angaben, kontext);
    const versand = body.versand ? versandVorschlag({ versand_brutto_cent: body.versand.brutto_cent, ware: body.versand.ware }) : null;
    if (e.code === 'geklaert') {
      const liste = await listeAlle(fs, `users/${uid}/festschreibung`);
      kontext.festPerioden = liste.dokumente.filter((x) => ['festgeschrieben', 'sperre_laeuft'].includes(x.daten && x.daten.status)).map((x) => String(x.pfad).split('/').pop());
      const altFest = await altFestMonate(fs, uid);
      if (kontext.festPerioden.length) e = klaerungBauen(uid, id, dok, body.angaben, kontext);
      if (e.code === 'geklaert' && (altFest.monate.length || altFest.unvollstaendig)) {
        const x = altMonateSperren([{ id, write: e.write, code: 'geklaert' }], [id], () => dok, altFest)[0];
        if (!x.write) e = nein('zeitraum_festgeschrieben', { gesperrt: true });
      }
    }
    if (e.code === 'fehlt') return fehlerAntwort(404, 'BELEG_FEHLT', cors);
    if (e.code === 'abgelehnt') {
      if (e.gesperrt) return fehlerAntwort(409, 'GESPERRT', cors, { grund: e.grund });
      return fehlerAntwort(409, 'KLAERUNG_ABGELEHNT', cors, { grund: e.grund, ...(e.blocker ? { blocker: e.blocker } : {}) });
    }
    if (e.code === 'bereits_geklaert') return antwort({ ok: true, code: 'bereits_geklaert', beleg_id: id }, 200, cors);
    if (e.code === 'vorschau') return antwort({ ok: true, code: 'vorschau', beleg_id: id, vorschau: e.vorschau, ...(versand ? { versand_vorschlag: versand } : {}) }, 200, cors);
    const audit = await auditSchreibvorgaenge(uid, docs.get(kopfPfad(uid)), {
      aktion: 'beleg_klaeren', ziel: body.anfrage_id, vorher: { steuer: istObjekt(dok.daten.steuer) ? dok.daten.steuer : null, mwst_satz: dok.daten.mwst_satz ?? null }, nachher: { beleg_id: id }, zeit,
      details: { weg: 'beleg_klaeren', beleg_id: id, steuerfall: e.steuerfall, saetze: e.saetze, abweichungen: e.abweichungen },
    });
    await fs.commit([e.write, ...audit.writes]);
    return antwort({ ok: true, code: 'geklaert', beleg_id: id, steuerfall: e.steuerfall, ...(versand ? { versand_vorschlag: versand } : {}) }, 200, cors);
  } catch (err) {
    if (err instanceof FirestoreFehler && (err.klasse === 'PARALLEL' || err.art === 'konflikt')) return fehlerAntwort(409, 'PARALLELER_AUFRUF', cors);
    if (err instanceof BudgetFehler) return fehlerAntwort(503, 'BUDGET_ERSCHOEPFT', cors);
    return regelFehler(err, 'beleg_klaeren', cors);
  }
}
