// regel/plattformbericht-satz.js: Vereinfachter Berichtsimport (Freigabe Jona 05.12.2026, Datenvertrag v8 docs/plattformbericht-vertrag-v8.md).
// Statt jeden Einnahme-Sammelbeleg „fehlt im Webhook“ einzeln über „Beleg klären“ zu klären, beantwortet der Nutzer beim Buchen EINE Frage (bestaetigungen.einnahme_satz):
//   DE_19 / DE_7 (regelbesteuert: „Alle mit 19 % bzw. 7 % an Kunden in Deutschland“), KU (Kleinunternehmer: ohne Umsatzsteuer, mit Warnhinweis § 14c), OFFEN („Gemischt oder weiß ich nicht“).
// Wirkung NACH dem Tages-Commit, über GENAU den Klärungsweg P5a (regelBelegKlaeren in regel/beleg-klaeren.js): gleiche Kern-Felder, gleiche Schutzprüfungen (Echtheit des Sammelbelegs,
// Einzelbelege und Netz um den Zahltag, Satzliste, Status am Leistungstag, Festschreibung neu und alt, Drift-Gegenprobe, Audit). Die Antwort ersetzt nur die Angaben des Dialogs:
//   - Positionen: ein Satz über den ganzen Betrag (19 oder 7 %), Rechnungs- und Leistungstag = Zahltag (wie der Dialog vorbelegt),
//   - land_unbekannt_bestaetigt nur bei Belegen ohne Land im Bericht (die Antwort lautet „an Kunden in Deutschland“), ku_warnung_bestaetigt nur bei KU (der Dialog zeigte die Warnung).
// Nie bestätigt werden: Einzelbelege mit gleichem Betrag (einzelbelege_ok), Doppelt-Marken, abweichende Datumsangaben. Dann bleibt der Beleg offen wie heute, mit dem Grund der Klärung.
// Belege mit einem Land ungleich Deutschland im Bericht werden nie geklärt (Grund 'ausland'); sie bleiben offen wie heute (Kern: UNBEKANNT).
// Schalter: kein eigener (der Bericht-Import selbst hängt an bericht_import und bericht_buchen, nur Testkonten); geklärt wird nur mit klaerungsdialog (fehlt = aus). Ohne ihn fehlt die Doppelt-Erkennung späterer Webhook-Belege (klaerung-bericht.js sammelbelegDoppelt), deshalb
// klärt dieser Weg dann nichts. Ein Fehler hier ändert den schon geschriebenen Import nie; der Beleg bleibt offen (wie ohne Antwort) und ist über „Beleg klären“ klärbar.
import { istObjekt, featureAktiv, sha256Hex } from './gemeinsam.js';
import { regelBelegKlaeren } from './beleg-klaeren.js';
import { EINNAHME_SATZ_WERTE, EINNAHME_SATZ_FASSUNGEN, einnahmeSatzFormFehler } from './plattformbericht-satz-form.js';

export { EINNAHME_SATZ_WERTE, EINNAHME_SATZ_FASSUNGEN, einnahmeSatzFormFehler };
const SATZ_BP = Object.freeze({ DE_19: 1900, DE_7: 700 });
const LAND_DE = Object.freeze(['DE', '-']);

/** Feste Anfrage-ID je Import, Tag und Beleg: eine Wiederholung trifft die Idempotenz der Klärung (bereits_geklaert). */
async function klaerAnfrageId(importId, belegId, wert) {
  return 'bs_' + (await sha256Hex([importId, belegId, wert].join('|'))).slice(0, 40);
}

const grundAus = async (res) => {
  let j = null; try { j = await res.json(); } catch { j = null; }
  if (res.status === 200 && j && (j.code === 'geklaert' || j.code === 'bereits_geklaert')) return { ok: true, steuerfall: typeof j.steuerfall === 'string' ? j.steuerfall : null };
  const f = j && Array.isArray(j.fehler) && istObjekt(j.fehler[0]) ? j.fehler[0] : null;
  if (res.status === 503 && f && f.code === 'FEATURE_AUS') return { ok: false, grund: 'aus' };
  const g = j && typeof j.grund === 'string' ? j.grund : (f && typeof f.grund === 'string' ? f.grund : null);
  return { ok: false, grund: g && /^[a-z0-9_]{1,60}$/.test(g) ? g : 'fehler' };
};

/**
 * Nach dem Tages-Commit: Antwort auf die Satzfrage auf die neu gebuchten Einnahme-Sammelbelege anwenden.
 * c: Kontext des Endpunkts (uid, config, deps, env, zeit), antwortWert: bestaetigungen.einnahme_satz, belege: [{ beleg_id, land, tag, summe_cent }] (nur Einnahmen dieses Aufrufs), importId.
 * Ergebnis { wert, belege: [{ beleg_id, land, ergebnis: 'geklaert' | 'offen', steuerfall? , grund? }] }. Wirft nie.
 */
export async function einnahmeSatzAnwenden({ c, antwortWert, belege, importId }) {
  const wert = antwortWert.wert;
  const satzfrage = { wert, text_version: antwortWert.text_version, am: c.zeit };
  const an = featureAktiv(c.config, 'klaerungsdialog') === true; // c.config ist schon auf das Konto bezogen (configFuerKonto)
  const aus = [];
  for (const b of belege) {
    const land = typeof b.land === 'string' ? b.land : '-';
    const basis = { beleg_id: b.beleg_id, land };
    if (!LAND_DE.includes(land)) { aus.push({ ...basis, ergebnis: 'offen', grund: 'ausland' }); continue; }
    if (wert === 'OFFEN') { aus.push({ ...basis, ergebnis: 'offen', grund: 'spaeter' }); continue; }
    if (!an) { aus.push({ ...basis, ergebnis: 'offen', grund: 'aus' }); continue; }
    const angaben = wert === 'KU' ? { rechnungsdatum: b.tag, ku_einnahme: true } : { rechnungsdatum: b.tag, positionen: [{ satz_bp: SATZ_BP[wert], brutto_cent: b.summe_cent }] };
    const body = {
      userId: c.uid, aktion: 'beleg_klaeren', anfrage_id: await klaerAnfrageId(importId, b.beleg_id, wert), beleg_id: b.beleg_id, angaben, bestaetigt: true,
      ...(land === '-' ? { land_unbekannt_bestaetigt: true } : {}), ...(wert === 'KU' ? { ku_warnung_bestaetigt: true } : {}),
    };
    try {
      // eigene Schicht mit eigenem Budget (der Import hat seins verbraucht); berichtSatzfrage nur über deps (nie aus dem Body des Browsers)
      const r = await grundAus(await regelBelegKlaeren(body, c.env, {}, { ...(c.deps || {}), budget: undefined, berichtSatzfrage: satzfrage }));
      aus.push(r.ok ? { ...basis, ergebnis: 'geklaert', steuerfall: r.steuerfall } : { ...basis, ergebnis: 'offen', grund: r.grund });
    } catch {
      aus.push({ ...basis, ergebnis: 'offen', grund: 'fehler' });
    }
  }
  return { wert, belege: aus };
}
