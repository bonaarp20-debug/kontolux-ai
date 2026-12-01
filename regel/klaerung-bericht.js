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
import { FirestoreFehler, BudgetFehler } from './firestore.js';

export const BERICHT_BELEG_ID = /^beleg_pb_[0-9a-f]{32}$/;
const TAG = /^\d{4}-\d{2}-\d{2}$/;
export const istBerichtPraefix = (id) => typeof id === 'string' && id.startsWith('beleg_pb_');
// Gründe, die als 409 GESPERRT (nicht KLAERUNG_ABGELEHNT) antworten
export const GESPERRT_GRUENDE = Object.freeze(['beleg_gesperrt', 'zeitraum_festgeschrieben']);
const nein = (grund, extra = {}) => ({ ok: false, grund, ...extra });

const verweisAbfrage = (feld, wert) => ({ from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: feld }, op: 'EQUAL', value: { stringValue: wert } } }, limit: 2 });

// Ergebnis null (kein Berichtbeleg: der normale Weg gilt) oder { ok: true, tag, plattform, land, zahlungen, importId } oder { ok: false, grund [, schluessel_fehlt] }.
export async function berichtSammelbelegPruefen({ fs, env, uid, id, daten }) {
  if (!istBerichtPraefix(id)) return null;
  try {
    if (!BERICHT_BELEG_ID.test(id) || !istObjekt(daten) || daten.gesperrt !== true) return nein('beleg_gesperrt');
    const m = /^plattformbericht_([a-z0-9_]{1,30})$/.exec(String(daten.quelle));
    const b = istObjekt(daten.bericht) ? daten.bericht : null;
    const tag = daten.bezahlt_am;
    if (!m || daten.bericht_art !== 'einnahme' || daten.typ !== 'rechnung_ausgehend' || daten.schema_version !== 2 || !b || typeof b.import_id !== 'string' || !b.import_id || typeof tag !== 'string' || !TAG.test(tag)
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
    if (!(proto.tage_gebucht || []).includes(tag)) return nein('bericht_nicht_pruefbar');
    // Zurückgezogen: Tag im Protokoll vermerkt oder Gegenbeleg vorhanden
    if ((Array.isArray(proto.tage_zurueckgezogen) ? proto.tage_zurueckgezogen : []).includes(tag) || docs.get(pfade[1])) return nein('bericht_zurueckgezogen');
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
        if (istObjekt(z) && z.beleg_id === id) zeilen.push(z);
      }
    }
    const brutto = Steuerkern.euroZuCent(Number(daten.betrag));
    if (!zeilen.length || zeilen.length !== b.zeilen_anzahl || !Number.isSafeInteger(brutto) || brutto <= 0 || zeilen.some((z) => z.klasse !== 'fehlt_im_webhook' || z.tag !== tag || !Number.isSafeInteger(z.brutto_cent))
      || zeilen.reduce((a, z) => a + z.brutto_cent, 0) !== brutto) return nein('bericht_nicht_pruefbar');
    const laender = new Set(zeilen.map((z) => (istObjekt(z.land) && typeof z.land.code === 'string' && /^[A-Z]{2}$/.test(z.land.code) ? z.land.code : '-')));
    const land = laender.size === 1 ? [...laender][0] : 'gemischt';
    // Korrekturen der App auf diesen Beleg (zwei Abfragen): das Paar bliebe im Kern stehen und der Steuerfall der Klärung passte nicht mehr zur Korrektur
    for (const feld of ['steuer.bezug.storniert_beleg_id', 'steuer.bezug.korrigiert_beleg_id']) {
      const treffer = await fs.runQuery(`users/${uid}`, verweisAbfrage(feld, id));
      if (treffer.some((t) => String(t.pfad) !== PF.beleg(uid, id))) return nein('bericht_korrektur_vorhanden');
    }
    return { ok: true, tag, plattform, land, zahlungen: zeilen.length, importId: b.import_id };
  } catch (e) {
    if (e instanceof FirestoreFehler || e instanceof BudgetFehler) throw e; // Lesefehler und Budget meldet der Aufrufer wie überall (503/409), nie als "unecht"
    return nein('bericht_nicht_pruefbar');
  }
}
