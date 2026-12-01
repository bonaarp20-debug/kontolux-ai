// Stufe 3, Paket 3: Hilfsbaustein für die Tests (kein Test). Alles erfunden.
import * as Steuerkern from '../steuerkern/index.js';
import { legacyHash } from '../regel/drift.js';
import { TAG } from './integr-s3-b9-helfer.mjs';

// Korrektur der App auf ein Dokument (wie "Korrigieren → Storno"): v2-Beleg mit gültigem Hash, Bezug storniert_beleg_id bzw. korrigiert_beleg_id
export function appKorrektur(orig, id, { art = 'storno', bezug = 'storniert_beleg_id', geloescht = false } = {}) {
  const os = orig.steuer;
  const positionen = os.positionen.map((p) => ({ bez: p.bez, netto_cent: 0 - p.netto_cent, satz_bp: p.satz_bp, ust_cent: 0 - p.ust_cent, ...(p.kategorie ? { kategorie: p.kategorie } : {}) }));
  const netto = positionen.reduce((a, p) => a + p.netto_cent, 0); const ust = positionen.reduce((a, p) => a + p.ust_cent, 0);
  const steuer = { richtung: os.richtung, beleg_art: art, steuerfall: os.steuerfall, steuerfall_herkunft: 'abgeleitet', positionen, summe: { netto_cent: netto, ust_cent: ust, brutto_cent: netto + ust }, waehrung: 'EUR', rechnungsdatum: null, leistung: null, leistung_flags: [], rechnung_erhalt_am: null,
    zahlungen: [], gegenpartei: null, bezug: { [bezug]: orig.id }, kennzeichen: [], ausschluss: null, sperrgrund: null, unbekannt_grund: null, kleinbetrag: false, version: 1, herkunft: { weg: 'korrektur_dialog', erfasst_am: '2026-11-28', erfasst_von: 'nutzer', kern_version: Steuerkern.KERN_VERSION },
    wirkdatum: TAG, korrektur_grund: 'rueckabwicklung', ...(os.kategorie ? { kategorie: os.kategorie } : {}) };
  const lf = Steuerkern.legacyFelder({ schema_version: 2, id, steuer });
  const kat = steuer.kategorie ?? null;
  const legacy = { typ: lf.typ, betrag: lf.betrag, betrag_netto: lf.betrag_netto, mwst_satz: lf.mwst_satz, datum: lf.datum, bezahlt: lf.bezahlt, bezahlt_am: lf.bezahlt_am, ...(kat ? { kategorie: kat } : {}), quelle: 'korrektur_dialog', createdAt: '2026-11-28T10:00:00.000Z' };
  steuer.migration = { flags: [], hinweise: [], legacy_hash: legacyHash(legacy) };
  return { quelle: 'korrektur_dialog', typ: lf.typ, betrag: lf.betrag, betrag_netto: lf.betrag_netto, mwst_satz: lf.mwst_satz, datum: lf.datum, bezahlt: lf.bezahlt, bezahlt_am: lf.bezahlt_am, ...(kat ? { kategorie: kat } : {}), createdAt: '2026-11-28T10:00:00.000Z', schema_version: 2, steuer, ...(geloescht ? { deleted: true } : {}) };
}

