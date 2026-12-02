// regel/klaerung-bericht.js: Klärungsweg P5a (Projekt Integrationen, Konzept BO Abschnitt 2.8 und 2.10, Vertrag docs/klaerung-p2-vertrag.md Abschnitt 17).
// Prüft, ob ein gesperrter Beleg wirklich ein ECHTER Bericht-Sammelbeleg „fehlt im Webhook“ ist, den die Aktion beleg_klaeren (und ihre Rücknahme) ausnahmsweise anfassen darf.
// Die Sperre selbst bleibt: gesperrt: true und gesperrt_durch ['plattformbericht'] schreibt weder die Klärung noch die Rücknahme an; nur der Worker schreibt (Firestore-Regeln unverändert).
// Ein Beleg gilt nur dann als klärbar, wenn ALLES stimmt (fail-closed; jede Abweichung = nicht klärbar mit eigenem Grund, nichts geschrieben):
//   - ID beleg_pb_<32 hex>, bericht_art 'einnahme', Typ rechnung_ausgehend, Quelle plattformbericht_<plattform>, schema_version 2, gesperrt === true,
//   - gesperrt_durch genau ['plattformbericht'] (jeder weitere Eintrag ist eine Festschreibung: 'zeitraum_festgeschrieben'),
//   - echt im Sinn von berichtBelegPruefen (Protokoll des Imports nennt den Beleg, bericht_sig stimmt),
//   - der Tag des Belegs ist im Protokoll gebucht und NICHT zurückgezogen, und es gibt keinen Storno-Gegenbeleg (beleg_pbs_) dazu (sonst fiele das Paar aus Original und Gegenbeleg auseinander),
//   - keine Korrektur der App zeigt auf den Beleg (storniert_beleg_id, korrigiert_beleg_id): der Kern ließe sonst ein Paar stehen (Gegenprobe gegenprobeRueckzug, M1),
//   - die Tagespakete des Imports liegen vor, ihre Prüfsumme und Signatur stimmen, und die Zeilen des Belegs ergeben genau Betrag und Zahl der Zahlungen des Belegs.
// Aus den Paketzeilen kommt das Land der Zahlungen (ein Beleg hat genau einen Land-Schlüssel: Code oder '-' = im Bericht nicht angegeben).
import * as Steuerkern from '../steuerkern/index.js';
import { istObjekt, sha256Hex } from './gemeinsam.js';
import { PF } from './plattformbericht-daten.js';
import { stornoBelegId } from './plattformbericht-plan.js';
import { berichtBelegPruefen, BERICHT_SPERRE } from './beleg-echtheit.js';
import { belegSigPruefen, paketPruefen, schluesselFuer } from './plattformbericht-signatur.js';
import { FirestoreFehler, BudgetFehler, erzeugeSchicht } from './firestore.js';
import { featureAnFuerKonto } from './erstattung-korrektur.js';

export const BERICHT_BELEG_ID = /^beleg_pb_[0-9a-f]{32}$/;
const TAG = /^\d{4}-\d{2}-\d{2}$/;
export const istBerichtPraefix = (id) => typeof id === 'string' && id.startsWith('beleg_pb_');
// Gründe, die als 409 GESPERRT (nicht KLAERUNG_ABGELEHNT) antworten
export const PLATTFORM_REF_MUSTER = /^[a-z0-9]{3,20}:[A-Za-z0-9_.\-]{1,80}$/; // wie plattformRefGueltig in worker.js
export const REFS_MAX = 5000; // harte Grenze der Zahlungsverweise je Sammelbeleg (Dokumentgröße): darüber 'bericht_zu_viele_zahlungen'. Die Suche nach Einzelbelegen braucht dank Tagesabfrage nur eine Unteranfrage, unabhängig von der Zahl.
export const EINZEL_MAX = 1500; // Webhook-Belege von drei Tagen, mehr liest die Prüfung nicht: darüber 'bericht_zu_viele_belege'
export const DOPPELT_HINWEIS = 'Möglicherweise doppelt: Diese Zahlung steht schon in einem von dir geklärten Sammelbeleg aus deinem Plattform-Bericht. Der Beleg zählt nicht in der Umsatzsteuer-Voranmeldung, bis du ihn behandelst.';
export const DOPPELT_NETZ_HINWEIS = 'Möglicherweise doppelt: Eine Zahlung mit gleichem Betrag am selben Tag steht schon in einem von dir geklärten Sammelbeleg aus einem Plattform-Bericht. Ob es dieselbe Zahlung ist, kann Kontolux nicht erkennen. Der Beleg zählt nicht in der Umsatzsteuer-Voranmeldung, bis du ihn behandelst.';
export const DOPPELT_FEHLER_HINWEIS = 'Prüfung auf Doppelzählung nicht möglich, bitte klären: Kontolux konnte nicht prüfen, ob diese Zahlung schon in einem Sammelbeleg aus einem Plattform-Bericht steht. Der Beleg zählt nicht in der Umsatzsteuer-Voranmeldung, bis du ihn geklärt oder gelöscht hast.';
export const GESPERRT_GRUENDE = Object.freeze(['beleg_gesperrt', 'zeitraum_festgeschrieben']);
const nein = (grund, extra = {}) => ({ ok: false, grund, ...extra });

const verweisAbfrage = (feld, wert) => ({ from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: feld }, op: 'EQUAL', value: { stringValue: wert } } }, limit: 2 });

const refTeil = (x) => String(x).replace(/[^A-Za-z0-9_.\-]/g, '').slice(0, 80);
const tagPlus = (tag, n) => { const d = new Date(`${tag}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Webhook-Einzelbelege (Einnahmen, nicht gelöscht, nicht storniert, keine Berichtbelege) um den Zahltag (drei Tage, eine Abfrage): Treffer über die Referenz (plattform_ref oder plattform_ref_alt, endgültig)
// oder nur über Tag und Betrag (Netz, mit Bestätigung des Nutzers zu umgehen). Ergebnis { ref, netz }; wirft bei Lesefehlern, 'zu viele' als { zuViele: true }.
async function einzelbelegeZu(fs, uid, id, refs, cents, tag) {
  const z = await fs.runQuery(`users/${uid}`, { from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: 'bezahlt_am' }, op: 'IN', value: { arrayValue: { values: [-1, 0, 1].map((n) => ({ stringValue: tagPlus(tag, n) })) } } } }, limit: EINZEL_MAX });
  if (z.length >= EINZEL_MAX) return { zuViele: true };
  const refSet = new Set(refs); const centSet = new Set(cents);
  let ref = 0; let netz = 0;
  for (const t of z) {
    const d = t && istObjekt(t.daten) ? t.daten : null;
    if (!d || String(t.pfad) === PF.beleg(uid, id) || d.typ !== 'rechnung_ausgehend' || d.deleted === true || d.storniert === true || String(d.quelle || '').startsWith('plattformbericht_') || d.erstattung === true) continue;
    if (refSet.has(d.plattform_ref) || refSet.has(d.plattform_ref_alt)) ref += 1;
    else if (!istObjekt(d.fremd) && Number.isFinite(Number(d.betrag)) && centSet.has(Steuerkern.euroZuCent(Number(d.betrag)))) netz += 1;
  }
  return { ref, netz };
}

// Ist der Sammelbeleg ein geklärter, noch wirksamer Beleg (geklärt, nicht gelöscht, kein Gegenbeleg)? fs: Schicht mit get. Wirft bei Lesefehlern (Aufrufer entscheidet).
export async function sammelbelegAktiv(fs, uid, sid) {
  const stornoId = await stornoBelegId({ uid, beleg_id: sid });
  if (!stornoId) return false;
  const d = await fs.get(PF.beleg(uid, sid));
  const dd = d && istObjekt(d.daten) ? d.daten : null;
  if (!dd || dd.deleted === true || dd.storniert === true || !istObjekt(dd.steuer) || dd.steuer.steuerfall === 'UNBEKANNT') return false;
  const m = istObjekt(dd.steuer.migration) && istObjekt(dd.steuer.migration.klaerung) ? dd.steuer.migration.klaerung : null;
  if (!m || m.art !== 'klaerungsdialog' || m.bericht_sammelbeleg !== true) return false;
  return !(await fs.get(PF.beleg(uid, stornoId)));
}

// Konfiguration (Schalter klaerungsdialog) je Konto 30 Sekunden zwischenspeichern: sonst liest jeder ausgehende Webhook sie neu, auch bei ausgeschaltetem Schalter.
const KONFIG_MS = 30000;
const konfigCache = new Map();
export function konfigCacheLeeren() { konfigCache.clear(); }
async function schalterAn({ token, fetchFn, uid }) {
  const z = konfigCache.get(uid);
  if (z && Date.now() - z.zeit < KONFIG_MS) return z.wert;
  const wert = await featureAnFuerKonto({ token, fetchFn, uid, name: 'klaerungsdialog', mitAgb: false, beiFehler: () => { try { console.warn('klaerungsdialog_konfig_fehler ' + JSON.stringify({ folge: 'Doppelt-Prüfung ausgelassen' })); } catch { /* nichts */ } } });
  konfigCache.set(uid, { zeit: Date.now(), wert });
  return wert;
}
// Schalter klaerungsdialog für den Webhook-Schreibweg (zwischengespeichert, wirft nie; nicht lesbar = aus)
export async function klaerungsdialogAn({ token, fetchFn, uid }) { try { return (await schalterAn({ token, fetchFn, uid })) === true; } catch { return false; } }
// Webhook-Seite (writeBelegAsAdmin): gehört die Zahlung zu einem geklärten, wirksamen Sammelbeleg? Dann { sammelbeleg_id, art: 'ref' | 'netz' }, sonst null; bei einem Abfragefehler oder Budgetfehler { fehler: true }
// (der Aufrufer schreibt den Beleg dann offen mit Hinweis, statt ihn normal zu zählen). Referenz: plattform_ref und die zweite Referenz (Shopify-Bestellnummer); Netz: Zahltag und Betrag. Ohne Schalter null.
export async function sammelbelegDoppelt({ token, fetchFn, uid, plattformRef, plattformRefAlt, bezahltAm, betragCent, budget = 12, fs: schichtVorhanden = null }) {
  let schritt = 'schalter';
  try {
    if (!schichtVorhanden && !(await schalterAn({ token, fetchFn, uid }))) return null; // mit vorhandener Schicht (Klärung) ist der Schalter schon geprüft
    const fs = schichtVorhanden || erzeugeSchicht({ token, fetchFn, budget });
    const anfragen = [];
    for (const r of [plattformRef, plattformRefAlt]) if (typeof r === 'string' && PLATTFORM_REF_MUSTER.test(r) && !anfragen.some((a) => a[1] === r)) anfragen.push(['bericht_zahlungsrefs', r, 'ref']);
    if (typeof bezahltAm === 'string' && TAG.test(bezahltAm) && Number.isSafeInteger(betragCent) && betragCent > 0) anfragen.push(['bericht_zahlungsnetz', `${bezahltAm}|${betragCent}`, 'netz']);
    for (const [feld, wert, art] of anfragen) {
      schritt = feld;
      const z = await fs.runQuery(`users/${uid}`, { from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: feld }, op: 'ARRAY_CONTAINS', value: { stringValue: wert } } }, limit: 3 });
      for (const t of z) {
        const sid = String(t.pfad || '').split('/').pop();
        if (!BERICHT_BELEG_ID.test(sid)) continue;
        if (await sammelbelegAktiv(fs, uid, sid)) return { sammelbeleg_id: sid, art };
      }
    }
    return null;
  } catch (e) {
    try { console.warn('sammelbeleg_doppelt_fehler ' + JSON.stringify({ schritt, art: e instanceof BudgetFehler ? 'budget' : 'lesefehler' })); } catch { /* nichts */ }
    return { fehler: true };
  }
}

// Ergebnis null (kein Berichtbeleg: der normale Weg gilt) oder { ok: true, art, tag, plattform, land, zahlungen, importId, refs } oder { ok: false, grund [, schluessel_fehlt] }.
// einzelbelege: true prüft zusätzlich (nur Einnahmen, nur vor einer neuen Klärung), ob schon Einzelbelege zu den Zahlungen vorliegen.
export async function berichtSammelbelegPruefen({ fs, env, uid, id, daten, einzelbelege = false, einzelbelegeOk = false, vorschau = false, refsMax = REFS_MAX }) {
  if (!istBerichtPraefix(id)) return null;
  try {
    if (!BERICHT_BELEG_ID.test(id) || !istObjekt(daten) || daten.gesperrt !== true) return nein('beleg_gesperrt');
    const m = /^plattformbericht_([a-z0-9_]{1,30})$/.exec(String(daten.quelle));
    const b = istObjekt(daten.bericht) ? daten.bericht : null;
    const tag = daten.bezahlt_am;
    const art = daten.bericht_art;
    const artOk = (art === 'einnahme' && daten.typ === 'rechnung_ausgehend') || (art === 'gebuehr' && daten.typ === 'rechnung_eingehend');
    if (!m || !artOk || daten.schema_version !== 2 || !b || typeof b.import_id !== 'string' || !b.import_id || typeof tag !== 'string' || !TAG.test(tag)
      || !Array.isArray(b.paket_ids) || b.paket_ids.length < 1 || b.paket_ids.length > 20 || b.paket_ids.some((p) => typeof p !== 'string' || !p)) return nein('beleg_gesperrt');
    const plattform = m[1];
    if (!Array.isArray(daten.gesperrt_durch) || daten.gesperrt_durch.length !== 1 || daten.gesperrt_durch[0] !== BERICHT_SPERRE) return nein('zeitraum_festgeschrieben');
    const stornoId = await stornoBelegId({ uid, beleg_id: id });
    if (!stornoId) return nein('bericht_nicht_pruefbar');
    const pfade = [PF.protokoll(uid, b.import_id), PF.beleg(uid, stornoId), ...b.paket_ids.map((p) => PF.paket(uid, p))];
    const docs = await fs.batchGet(pfade);
    const proto = docs.get(pfade[0]) && istObjekt(docs.get(pfade[0]).daten) ? docs.get(pfade[0]).daten : null;
    if (!proto || proto.plattform !== plattform || !Array.isArray(proto.beleg_ids)) return nein('bericht_nicht_pruefbar');
    // Echtheit: Protokoll nennt den Beleg, Signatur über bericht stimmt
    const echt = await berichtBelegPruefen({ id, daten, protokollBelegIds: proto.beleg_ids, sigPruefen: ({ id: i, daten: d }) => belegSigPruefen(env, uid, { id: i, daten: d }) });
    if (!echt.echt) {
      const v = /^v([1-9]\d{0,2})\./.exec(String(daten.bericht_sig));
      if (echt.grund === 'SIG_UNGUELTIG' && v && !schluesselFuer(env, Number(v[1]))) return nein('bericht_nicht_pruefbar', { schluessel_fehlt: true });
      return nein('bericht_nicht_pruefbar');
    }
    // Zurückgezogen: Gegenbeleg vorhanden oder Tag im Protokoll vermerkt (der Rückzug nimmt den Tag aus tage_gebucht, deshalb zuerst prüfen)
    if ((Array.isArray(proto.tage_zurueckgezogen) ? proto.tage_zurueckgezogen : []).includes(tag) || docs.get(pfade[1])) return nein('bericht_zurueckgezogen');
    // B15 Reste: ein Tag mit mehreren Teilen zählt erst nach dem letzten Teil als gebucht; der Beleg eines schon gebuchten Teils ist trotzdem echt und klärbar
    const teileTag = istObjekt(proto.teile_gebucht) && Array.isArray(proto.teile_gebucht[tag]) ? proto.teile_gebucht[tag] : [];
    if (!(proto.tage_gebucht || []).includes(tag) && !teileTag.length) return nein('bericht_nicht_pruefbar');
    // Pakete: Prüfsumme und Signatur, dann die Zeilen dieses Belegs
    const zeilen = [];
    for (let i = 0; i < b.paket_ids.length; i++) {
      const pd = docs.get(pfade[2 + i]);
      const p = pd && istObjekt(pd.daten) ? pd.daten : null;
      if (!p || typeof p.zeilen !== 'string' || typeof p.sha256 !== 'string' || p.import_id !== b.import_id) return nein('bericht_nicht_pruefbar');
      if ((await sha256Hex(p.zeilen)) !== p.sha256) return nein('bericht_nicht_pruefbar');
      const sig = await paketPruefen(env, uid, b.paket_ids[i], p.sha256, p.sig);
      if (!sig.ok) return nein('bericht_nicht_pruefbar', { schluessel_fehlt: sig.grund === 'schluessel_fehlt' });
      for (const t of p.zeilen.split('\n').filter(Boolean)) {
        let z; try { z = JSON.parse(t); } catch { return nein('bericht_nicht_pruefbar'); }
        if (istObjekt(z) && (art === 'einnahme' ? z.beleg_id === id : z.gebuehr_beleg_id === id)) zeilen.push(z);
      }
    }
    const brutto = Steuerkern.euroZuCent(Number(daten.betrag));
    // Einnahme: Summe der Bruttobeträge der Zeilen; Gebühr: Summe der Gebührenbeträge (Zeile art gebuehr: minus netto, sonst minus Gebühr), wie der Plan sie bildet
    const betragVon = (z) => (art === 'einnahme' ? z.brutto_cent : (z.art === 'gebuehr' ? 0 - z.netto_cent : 0 - z.gebuehr_cent));
    if (!zeilen.length || zeilen.length !== b.zeilen_anzahl || !Number.isSafeInteger(brutto) || brutto <= 0 || zeilen.some((z) => (art === 'einnahme' && z.klasse !== 'fehlt_im_webhook') || z.tag !== tag || !Number.isSafeInteger(betragVon(z))) || zeilen.reduce((a, z) => a + betragVon(z), 0) !== brutto) return nein('bericht_nicht_pruefbar');
    // Korrekturen der App auf diesen Beleg (zwei Abfragen): das Paar bliebe im Kern stehen und der Steuerfall der Klärung passte nicht mehr zur Korrektur. Gilt für Einnahmen UND Gebühren (M1):
    // sonst bekäme das Original Vorsteuer, ein Storno mit anderem Steuerfall glich nichts aus.
    for (const feld of ['steuer.bezug.storniert_beleg_id', 'steuer.bezug.korrigiert_beleg_id']) {
      const treffer = await fs.runQuery(`users/${uid}`, verweisAbfrage(feld, id));
      if (treffer.some((t) => String(t.pfad) !== PF.beleg(uid, id))) return nein('bericht_korrektur_vorhanden');
    }
    if (art === 'gebuehr') return { ok: true, art, tag, plattform, land: 'DE', zahlungen: zeilen.length, importId: b.import_id, refs: [], netz: [] };
    const refs = [...new Set(zeilen.flatMap((z) => [z.bezug_ref, z.ref]).filter((x) => typeof x === 'string' && x).map((x) => `${plattform}:${refTeil(x)}`).filter((x) => PLATTFORM_REF_MUSTER.test(x)))].sort();
    if (refs.length > refsMax) return nein('bericht_zu_viele_zahlungen');
    const cents = [...new Set(zeilen.map((z) => z.brutto_cent))].sort((a, b2) => a - b2);
    const laender = new Set(zeilen.map((z) => (istObjekt(z.land) && typeof z.land.code === 'string' && /^[A-Z]{2}$/.test(z.land.code) ? z.land.code : '-')));
    const land = laender.size === 1 ? [...laender][0] : 'gemischt';
    // Teil 2: schon vorhandene Einzelbelege zu diesen Zahlungen (nur vor einer neuen Klärung; ein schon geklärter Beleg prüft das nicht mehr, damit eine Wiederholung bereits_geklaert bleibt)
    const schonGeklaert = istObjekt(daten.steuer) && istObjekt(daten.steuer.migration) && istObjekt(daten.steuer.migration.klaerung) && daten.steuer.migration.klaerung.art === 'klaerungsdialog';
    let netzBestaetigt = false; let netzNoetig = false;
    if (einzelbelege && !schonGeklaert) {
      const e = await einzelbelegeZu(fs, uid, id, refs, cents, tag);
      if (e.zuViele) return nein('bericht_zu_viele_belege');
      if (e.ref > 0) return nein('bericht_einzelbelege_vorhanden', { anzahl: e.ref });
      if (e.netz > 0) { if (einzelbelegeOk === true) netzBestaetigt = true; else if (vorschau) netzNoetig = true; else return nein('bericht_einzelbelege_moeglich', { anzahl: e.netz }); }
    }
    return { ok: true, art, tag, plattform, land, zahlungen: zeilen.length, importId: b.import_id, refs, netz: cents.map((c) => `${tag}|${c}`), netzBestaetigt, netzNoetig };
  } catch (e) {
    if (e instanceof FirestoreFehler || e instanceof BudgetFehler) throw e; // Lesefehler und Budget meldet der Aufrufer wie überall (503/409), nie als "unecht"
    return nein('bericht_nicht_pruefbar');
  }
}
