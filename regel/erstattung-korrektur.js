// regel/erstattung-korrektur.js: Integrationen Stufe 2b-I (Worker-Teil, Design docs/integrationen-analyse/S-stufe2b-design.md, Schritte S0 bis S3).
//
// 1. Erstattungen und Rückbuchungen der Plattformen als Korrekturbeleg (S2 Original finden, S3 Korrekturbeleg schreiben), hinter dem Schalter
//    erstattung_korrektur (config/features, fehlt oder nicht lesbar = aus; Zustimmung zur AGB-Fassung B; hängt am Kern). Aufrufer: writeBelegAsAdmin (worker.js)
//    mit belegData.erstattungInfo { art: 'erstattung'|'rueckbuchung', ref, bezugRef, abgeleiteteIds[] } (nur Erstattungen, typ 'rechnung_eingehend').
//    Ergebnis: zusätzliche Felder im SELBEN PATCH wie die Altfelder. Die Altfelder bleiben, wie der Worker sie heute schreibt (Beleg-Archiv, Kontoauszug-Abgleich
//    und Altansichten ändern sich nicht). Neu, nur mit Schalter:
//      erstattung: true, korrektur_art, plattform_ref (der Erstattung), datum (= Tag der Rückzahlung, damit rechnungsdatum und Drift-Wächter stimmen),
//      erstattung_status 'zugeordnet' | 'ohne_bezug' (+ erstattung_grund), ursprung_id (Beleg-ID des Originals)
//    und bei sicherem Original zusätzlich steuer (Korrekturbeleg v2 aus dem Kern, Steuerkern.migrationsPlan, dieselbe Form wie nach der Umstellung) samt
//    schema_version 2 und, falls die Rückzahlung in einen festgeschriebenen Zeitraum wirkt, nach_festschreibung.
//    Sicher heißt: Original (typ rechnung_ausgehend, gleiche Quelle, nicht gelöscht, nicht storniert, bezahlt, nicht später als die Erstattung) eindeutig gefunden,
//    Satz 19 oder 7 am Original, Status 'regel' am Tag des Originals und der Rückzahlung (Kleinunternehmer erst 2b-II, Entscheidung E2), keine Fremdwährung
//    (2b-II), und die Summe der Erstattungen bleibt unter dem Ursprungsentgelt. Alles andere: Markierung 'ohne_bezug' mit Grund, KEIN steuer, der Beleg bleibt
//    wie heute (die App führt den Nutzer später durch einen Zuordnungsdialog, S5). Webhooks lehnen nie ab: jeder Fehler hier ergibt die Markierung
//    'lesefehler' bzw. ohne Schalter nichts.
//    Rückbuchungen (Chargebacks): derselbe Weg mit korrektur_art 'rueckbuchung' und Kennzeichen 'rueckbuchung' (Ausgang des Streits offen, E3: kein Zeile 51).
//
// 2. Sofortsperre Fremdwährung (S0, Schalter fremdwaehrung_sperre): Einnahmen in Fremdwährung gelten als offen (ust_unklar), auch beim Kleinunternehmer;
//    die Sammelklärung (regel/klaerung.js) nimmt Belege mit Fremdwährungshinweis und markierte Erstattungen nicht an (klaerungSperren).
//
// Quellen der Zuordnung (S2, Reihenfolge, höchstens 3 Unteranfragen für das Original): 1. aus dem Dedup-Schlüssel des Originals abgeleitete Beleg-IDs
// (Mollie, Shopify, Digistore24 und CopeCart über die transaction_id), 2. plattform_daten.bezug.beleg_id (Feature plattform, schon mit Signatur geprüft),
// 3. Abfrage plattform_ref == bezugRef (Stripe, PayPal, Ablefy, Digistore24, CopeCart). Mehr als ein Treffer = mehrdeutig, nichts geraten.
// plattform_ref ist nicht signiert (Entscheidung E8): ein Client kann das Feld nur an eigenen Belegen setzen, die Prüfungen begrenzen den Schaden auf das eigene Konto.
import * as Steuerkern from '../steuerkern/index.js';
import { erzeugeSchicht, kodiereFelder, dekodiereFelder } from './firestore.js';
import { legacyHash, steuerGueltig } from './drift.js';
import {
  istObjekt, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, agbZustimmungAb, AGB_FASSUNG_RELEASE_B, listeAlle,
  FEATURE_ERSTATTUNG_KORREKTUR, FEATURE_FREMDWAEHRUNG_SPERRE, FEATURES_AGB_ERSTATTUNG,
} from './gemeinsam.js';
import { profilBereit, wirkPerioden } from './schreibweg-v2.js';

export const ERSTATTUNG_ARTEN = Object.freeze(['erstattung', 'rueckbuchung']);
// Quellen der Plattform-Webhooks (gleich DATEV_WEBHOOK_QUELLEN in worker.js)
export const PLATTFORM_QUELLEN = Object.freeze(['stripe_webhook', 'mollie_webhook', 'digistore24_webhook', 'copecart_webhook', 'paypal_webhook', 'sumup_webhook', 'ablefy_webhook', 'shopify_webhook']);
// Gründe der Markierung 'ohne_bezug' (Wert erstattung_grund)
export const ERSTATTUNG_GRUENDE = Object.freeze(['daten_unvollstaendig', 'fremdwaehrung', 'kein_bezug', 'profil_fehlt', 'status_nicht_regel', 'nicht_gefunden', 'mehrdeutig',
  'original_nicht_bezahlt', 'original_nach_erstattung', 'original_satz_unklar', 'ueber_ursprungsentgelt', 'kern_lehnt_ab', 'drift', 'lesefehler']);

const TAG = /^\d{4}-\d{2}-\d{2}$/;
const istTag = (x) => typeof x === 'string' && TAG.test(x) && Steuerkern.istDatum(x);
const eur = (x) => { const c = Steuerkern.euroZuCent(typeof x === 'number' ? x : Number(x)); return Number.isSafeInteger(c) ? c : null; };

// Gleiche Erkennung wie istFremdwaehrungsText in worker.js (Text aus fremdwaehrungAnwenden; ein Test vergleicht beide)
export function istFremdwaehrungstext(text) {
  const t = String(text || '');
  return t.includes('Fremdwährung:') && t.includes('nicht in Euro umgerechnet');
}

// ---------------------------------------------------------------------------------------------
// Schalter (config/features, fail-closed). mitAgb: zusätzlich Zustimmung zur Fassung ab AGB_FASSUNG_RELEASE_B (eine Unteranfrage)
// ---------------------------------------------------------------------------------------------
export async function featureAnFuerKonto({ token, fetchFn, uid, name, mitAgb = false }) {
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    const d = await fs.get(CONFIG_PFAD);
    if (featureAktiv(configFuerKonto(configBereinigen(d ? d.daten : null), uid), name) !== true) return false;
    if (!mitAgb) return true;
    return (await agbZustimmungAb(uid, AGB_FASSUNG_RELEASE_B, { token, fetchFn })) === true;
  } catch { return false; }
}
export const erstattungKorrekturAn = (a) => featureAnFuerKonto({ ...a, name: FEATURE_ERSTATTUNG_KORREKTUR, mitAgb: FEATURES_AGB_ERSTATTUNG.includes(FEATURE_ERSTATTUNG_KORREKTUR) });
export const fremdwaehrungSperreAn = (a) => featureAnFuerKonto({ ...a, name: FEATURE_FREMDWAEHRUNG_SPERRE, mitAgb: false });

// ---------------------------------------------------------------------------------------------
// S0: Fremdwährung als offen kennzeichnen. Rein; ändert belegData nur bei Einnahmen mit dem Fremdwährungshinweis im Buchungstext.
// ust_unklar liest der Kern als UNBEKANNT (ust_unklar_datev, steuerkern/beleg.js), auch beim Kleinunternehmer (dort sonst A_KU mit dem Fremdbetrag als Euro, Fund F1).
// Beim Kleinunternehmer fällt dazu die Kategorie (Einnahmen steuerfrei) weg: der Beleg zählt in keiner Summe, bis die Umrechnung kommt (2b-II).
// ---------------------------------------------------------------------------------------------
export function fremdwaehrungSperren(belegData) {
  if (!istObjekt(belegData) || belegData.typ !== 'rechnung_ausgehend' || !istFremdwaehrungstext(belegData.buchungstext)) return false;
  belegData.ust_unklar = true;
  belegData.mwst_satz = 'keine';
  delete belegData.kategorie;
  delete belegData.sachkonto;
  return true;
}

// Sperren der Sammelklärung aus config/features: { fremdwaehrung, erstattung } oder null, wenn beides aus ist (dann bleibt alles wie heute).
export function klaerungSperren(config, uid) {
  const c = configFuerKonto(config, uid);
  const f = featureAktiv(c, FEATURE_FREMDWAEHRUNG_SPERRE) === true;
  const e = featureAktiv(c, FEATURE_ERSTATTUNG_KORREKTUR) === true;
  return f || e ? { fremdwaehrung: f, erstattung: e } : null;
}
// Code der Sperre für einen Beleg (Altfelder), sonst null. fremdwaehrung: jeder Plattformbeleg mit dem Hinweis (Einnahme wie Erstattung: der Fremdbetrag
// würde als Euro in Umsatzsteuer oder Vorsteuer laufen). erstattung: von diesem Weg markierte Erstattung ohne Korrekturbeleg (nur über den Zuordnungsdialog, S5).
export function klaerungSperrCode(d, sperren) {
  if (!istObjekt(sperren) || !istObjekt(d)) return null;
  if (sperren.fremdwaehrung && PLATTFORM_QUELLEN.includes(d.quelle) && istFremdwaehrungstext(d.buchungstext)) return 'fremdwaehrung';
  if (sperren.erstattung && d.erstattung === true && !istObjekt(d.steuer)) return 'erstattung';
  return null;
}

// S4 (DATEV): ist der Steuerteil ein Korrekturbeleg aus einer zugeordneten Plattform-Erstattung (Worker-Webhook oder Umstellung)? Solche Belege tragen das Altfeld
// bezahlt: true (die Erstattung ist als Geldabfluss gebucht) und gehören trotzdem in den Korrekturweg B-1 (Gegenbuchung mit dem Satz aus dem Beleg).
export function istPlattformErstattungKorrektur(steuer) {
  return istObjekt(steuer) && steuer.beleg_art === 'gutschrift_erteilt' && istObjekt(steuer.migration) && Array.isArray(steuer.migration.flags) && steuer.migration.flags.includes('plattform_erstattung');
}

// ---------------------------------------------------------------------------------------------
// S2 + S3
// ---------------------------------------------------------------------------------------------
const dokPfad = (uid, id) => `users/${uid}/dokumente/${id}`;
const nichtGeloescht = (d) => d.deleted !== true && d.storniert !== true;
const abfrage = (feld, wert, limit) => ({ from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: feld }, op: 'EQUAL', value: { stringValue: wert } } }, limit });
const tagVon = (d) => (istTag(d.bezahlt_am) ? d.bezahlt_am : (istTag(d.datum) ? d.datum : Steuerkern.tagVonZeit(d.createdAt)));
const wegVon = (quelle) => String(quelle || 'unbekannt').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40) || 'unbekannt';

// Ist das Dokument ein mögliches Original (Identität, noch ohne Betrags- und Satzprüfung)?
function istOriginalKandidat(daten, quelle) {
  return istObjekt(daten) && daten.typ === 'rechnung_ausgehend' && daten.quelle === quelle && nichtGeloescht(daten);
}

// Original suchen: { id, daten } | { grund }. Nie raten: bei mehr als einem Treffer 'mehrdeutig'.
export async function originalFinden(fs, uid, info, quelle, weitereIds = []) {
  const ids = [...new Set([...(Array.isArray(info.abgeleiteteIds) ? info.abgeleiteteIds : []), ...weitereIds])].filter((x) => typeof x === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(x)).slice(0, 3);
  for (const id of ids) {
    const d = await fs.get(dokPfad(uid, id));
    if (d && istOriginalKandidat(d.daten, quelle)) return { id, daten: d.daten };
  }
  if (typeof info.bezugRef !== 'string' || !info.bezugRef) return { grund: 'nicht_gefunden' };
  const treffer = (await fs.runQuery(`users/${uid}`, abfrage('plattform_ref', info.bezugRef, 5)))
    .filter((t) => String(t.pfad).startsWith(`users/${uid}/dokumente/`) && istOriginalKandidat(t.daten, quelle));
  if (treffer.length > 1) return { grund: 'mehrdeutig' };
  if (treffer.length === 1) return { id: String(treffer[0].pfad).split('/').pop(), daten: treffer[0].daten };
  return { grund: 'nicht_gefunden' };
}

// Bereits zugeordnete Erstattungen zu diesem Original (Summe in Cent). Eine Unteranfrage.
async function bisherErstattet(fs, uid, origId, selbstId) {
  const l = await fs.runQuery(`users/${uid}`, abfrage('ursprung_id', origId, 100));
  let summe = 0;
  for (const t of l) {
    const id = String(t.pfad).split('/').pop();
    if (id === selbstId || !String(t.pfad).startsWith(`users/${uid}/dokumente/`) || t.daten.typ !== 'rechnung_eingehend' || !nichtGeloescht(t.daten)) continue;
    const c = eur(t.daten.betrag);
    if (c !== null) summe += c;
  }
  return summe;
}

// Hauptfunktion. belegData: wie an writeBelegAsAdmin übergeben (mit erstattungInfo); felder: bisherige REST-Felder des Belegs (für den Fingerabdruck);
// Ergebnis null (kein Schalter, keine Erstattung) oder { fields (REST), status, grund?, nach_festschreibung?: [...] }.
export async function erstattungKorrekturFelder({ uid, token, fetchFn, belegData, felder, docId, zeit }) {
  const info = belegData && belegData.erstattungInfo;
  if (!istObjekt(info) || !ERSTATTUNG_ARTEN.includes(info.art) || belegData.typ !== 'rechnung_eingehend') return null;
  if (!(await erstattungKorrekturAn({ token, fetchFn, uid }))) return null;

  const tag = istTag(belegData.bezahlt_am) ? belegData.bezahlt_am : null;
  const basis = {
    erstattung: true, korrektur_art: info.art,
    ...(typeof info.ref === 'string' && info.ref ? { plattform_ref: info.ref } : {}),
    ...(tag ? { datum: tag } : {}),
  };
  const ohne = (grund) => ({ fields: kodiereFelder({ ...basis, erstattung_status: 'ohne_bezug', erstattung_grund: grund }), status: 'ohne_bezug', grund });
  try {
    const cent = eur(belegData.betrag);
    if (!tag || cent === null || cent <= 0) return ohne('daten_unvollstaendig');
    if (istFremdwaehrungstext(belegData.buchungstext)) return ohne('fremdwaehrung');
    const quelle = String(belegData.quelle || '');
    const hatBezug = (typeof info.bezugRef === 'string' && info.bezugRef) || (Array.isArray(info.abgeleiteteIds) && info.abgeleiteteIds.length)
      || (istObjekt(belegData.plattform_daten) && istObjekt(belegData.plattform_daten.bezug) && belegData.plattform_daten.bezug.beleg_id);
    if (!hatBezug) return ohne('kein_bezug');

    const fs = erzeugeSchicht({ token, fetchFn, budget: 12 });
    const pd = istObjekt(belegData.plattform_daten) && istObjekt(belegData.plattform_daten.bezug) ? belegData.plattform_daten.bezug.beleg_id : null;
    const profilDok = await fs.get(`users/${uid}/steuerprofil/aktuell`);
    const profil = profilDok && istObjekt(profilDok.daten) && Array.isArray(profilDok.daten.status_verlauf) ? profilDok.daten : null;
    if (!profilBereit(profil)) return ohne('profil_fehlt');
    if (Steuerkern.statusAm(profil, tag).status !== 'regel') return ohne('status_nicht_regel');

    const o = await originalFinden(fs, uid, info, quelle, pd ? [pd] : []);
    if (o.grund) return ohne(o.grund);
    const od = o.daten;
    if (od.bezahlt !== true) return ohne('original_nicht_bezahlt');
    const origTag = tagVon(od);
    if (!istTag(origTag) || origTag > tag) return ohne('original_nach_erstattung');
    const satz = String(od.mwst_satz === undefined || od.mwst_satz === null ? '' : od.mwst_satz).trim();
    if ((satz !== '19' && satz !== '7') || istFremdwaehrungstext(od.buchungstext)) return ohne('original_satz_unklar');
    if (Steuerkern.statusAm(profil, origTag).status !== 'regel') return ohne('status_nicht_regel');
    const origCent = eur(od.betrag);
    if (origCent === null || origCent <= 0) return ohne('original_satz_unklar');
    if (cent + await bisherErstattet(fs, uid, o.id, docId) > origCent) return ohne('ueber_ursprungsentgelt');

    // Korrekturbeleg über den Kern (wie die Umstellung): Erstattung mit ursprung_id gegen das Original; Altfelder des Originals unverändert
    const erstDoc = {
      id: docId, typ: 'rechnung_eingehend', betrag: belegData.betrag, quelle, mwst_satz: 'keine', erstattung: true, ursprung_id: o.id, datum: tag,
      createdAt: zeit, bezahlt: true, bezahlt_am: tag, buchungstext: belegData.buchungstext || '', name: belegData.name || '', absender: belegData.absender || '',
    };
    const plan = Steuerkern.migrationsPlan([erstDoc, { ...od, id: o.id }], profil, { kern_version: Steuerkern.KERN_VERSION });
    const e = plan && plan.plan && plan.plan.eintraege ? plan.plan.eintraege[0] : null;
    const s = e && e.aktion === 'schreiben' && e.schreibe ? e.schreibe.steuer : null;
    if (!istObjekt(s) || s.beleg_art !== 'gutschrift_erteilt' || !istObjekt(s.bezug) || s.bezug.korrigiert_beleg_id !== o.id
      || !istObjekt(s.rueckzahlung) || s.rueckzahlung.betrag_cent !== cent || s.rueckzahlung.datum !== tag || !['A_INLAND_19', 'A_INLAND_7'].includes(s.steuerfall)) return ohne('kern_lehnt_ab');

    const zusatz = { ...basis, erstattung_status: 'zugeordnet', ursprung_id: o.id };
    const felderOhneSteuer = { ...(istObjekt(felder) ? felder : {}), ...kodiereFelder(zusatz) };
    const steuer = {
      ...s,
      steuerfall_herkunft: 'migration', // wie erstattungsBeleg im Kern: der Satz stammt vom Original, nicht aus der Integrationseinstellung (Drift-Wächter: nur das Rechnungsdatum zählt)
      herkunft: { ...(istObjekt(s.herkunft) ? s.herkunft : {}), weg: wegVon(quelle), kern_version: Steuerkern.KERN_VERSION },
      bezug: { ...s.bezug, ...(typeof info.bezugRef === 'string' && info.bezugRef ? { plattform_ref: info.bezugRef } : {}) },
      ...(info.art === 'rueckbuchung' ? { kennzeichen: [...(Array.isArray(s.kennzeichen) ? s.kennzeichen : []), 'rueckbuchung'] } : {}),
      migration: { ...(istObjekt(s.migration) ? s.migration : { flags: [], hinweise: [] }), legacy_hash: legacyHash(dekodiereFelder(felderOhneSteuer)) },
    };
    // Gegenprobe: der Drift-Wächter des Kerns muss das gespeicherte steuer zu diesen Altfeldern bestätigen, sonst nicht schreiben
    const probe = { ...dekodiereFelder(felderOhneSteuer), steuer, schema_version: 2 };
    let gueltig = false;
    try { gueltig = steuerGueltig(probe, docId, profil).gueltig === true; } catch { gueltig = false; }
    if (!gueltig) return ohne('drift');

    // Festgeschriebene Zeiträume: kein stilles Umbuchen (die Erstattung ist neu und wirkt im Zeitraum der Rückzahlung); Vermerk wie bei neuen Belegen
    let nachFest = [];
    try {
      const liste = await listeAlle(fs, `users/${uid}/festschreibung`);
      const fest = liste.dokumente.filter((d) => ['festgeschrieben', 'sperre_laeuft'].includes(d.daten && d.daten.status)).map((d) => String(d.pfad).split('/').pop());
      if (fest.length) nachFest = wirkPerioden({ id: docId, schema_version: 2, steuer }, profil).filter((p) => fest.includes(p));
    } catch { nachFest = []; }
    return {
      fields: { ...kodiereFelder(zusatz), ...kodiereFelder({ steuer, schema_version: 2, ...(nachFest.length ? { nach_festschreibung: { perioden: nachFest, erkannt_am: zeit } } : {}) }) },
      status: 'zugeordnet', ursprung_id: o.id, nach_festschreibung: nachFest,
    };
  } catch {
    return ohne('lesefehler');
  }
}
