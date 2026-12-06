// regel/datev-ku-status.js: A2 (Endspurt 06.12.2026, Fund KU-1). Kleinunternehmer-Status je Beleg im DATEV-Export.
// Bisher galt das Profilfeld profil/settings.kleinunternehmer (heutiger Stand) für den ganzen Stapel: nach einem Wechsel KU <-> Regel standen die Belege der anderen
// Zeit auf dem falschen Erlöskonto (8200 statt 8192 bzw. 8192 statt 8400) und mit falschem Steuerschlüssel.
// Neu: Status am maßgeblichen Tag des Belegs aus dem bestätigten Steuerprofil (Kern Steuerkern.statusAm, wie die Kern-Wirkungen). Maßgeblicher Tag wie im Kern:
// Leistungstag (steuer.leistung.bis, sonst Altfeld leistungsdatum), sonst Rechnungsdatum (datum), sonst Zahltag (bezahlt_am), sonst Belegdatum des Stapels.
// Rückfall auf das alte Profilfeld: ohne bestätigtes Steuerprofil oder wenn das Profil für den Tag keinen Status kennt (vor dem ersten Eintrag, ungültig).
// Offene Rechtsfrage (StB, Plan 03 A2): Ist-Versteuerung, Zahlung nach dem Wechsel für eine Leistung davor. Bis zur Antwort gilt der Leistungstag (wie im Kern).
import * as Steuerkern from '../steuerkern/index.js';
import { profilBereit } from './schreibweg-v2.js';

const istTag = (v) => typeof v === 'string' && Steuerkern.istDatum(v);

function tagAusDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// beleg: { steuer?, leistungsdatum?, datum?, bezahlt_am? } (dekodiert); belegDatum: Date des Stapels (Rückfall)
export function datevStatusTag(beleg, belegDatum = null) {
  const b = beleg && typeof beleg === 'object' ? beleg : {};
  const lb = b.steuer && typeof b.steuer === 'object' && b.steuer.leistung && typeof b.steuer.leistung === 'object' ? b.steuer.leistung.bis : null;
  for (const v of [lb, b.leistungsdatum, b.datum, b.bezahlt_am]) if (istTag(v)) return v;
  return tagAusDate(belegDatum);
}

// steuerprofil: dekodiertes users/{uid}/steuerprofil/aktuell oder null; kuFeld: boolean aus profil/settings (isKleinunternehmer)
export function datevKuStatus(steuerprofil, kuFeld) {
  const profil = profilBereit(steuerprofil) ? steuerprofil : null;
  const kuAm = (tag) => {
    if (!profil || !istTag(tag)) return !!kuFeld;
    let s = null;
    try { s = Steuerkern.statusAm(profil, tag).status; } catch { s = null; }
    return s === 'ku' ? true : s === 'regel' ? false : !!kuFeld;
  };
  // Statuswechsel mit Wirkung im Exportjahr (Tag, ab dem der neue Status gilt), für das Exportprotokoll
  const wechselImJahr = (jahr) => {
    if (!profil) return [];
    const j = String(jahr);
    const verlauf = profil.status_verlauf.filter((e) => e && istTag(e.gueltig_ab) && (e.status === 'ku' || e.status === 'regel'))
      .slice().sort((a, b) => (a.gueltig_ab < b.gueltig_ab ? -1 : a.gueltig_ab > b.gueltig_ab ? 1 : 0));
    const out = [];
    for (let i = 1; i < verlauf.length; i++) {
      if (verlauf[i].status !== verlauf[i - 1].status && verlauf[i].gueltig_ab.slice(0, 4) === j) out.push({ tag: verlauf[i].gueltig_ab, status: verlauf[i].status });
    }
    return out;
  };
  return { kuAm, wechselImJahr, ausProfil: !!profil };
}
