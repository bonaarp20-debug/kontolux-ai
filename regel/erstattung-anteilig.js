// regel/erstattung-anteilig.js: Phase 2, Paket W8 (P4 Worker; BO 2.9, BP 3.6). Erstattungen zu Bestellungen mit mehreren Steuersätzen.
// Teil ohne Kern: Vorbelegung der Aufteilung je Satz aus einer Shopify-Erstattung (refund_line_items und Versand-Erstattung). Nur ein Vorschlag für den Dialog (K5: mit Bestätigung),
// nie gebucht. Gilt NUR, wenn die Summe der Zeilen auf den Cent dem erstatteten Betrag entspricht (Transaktionen kind 'refund', status 'success', Euro); sonst null (nie raten).
// Die Buchung je Satz (Steuerkern korrekturVorschlag, letzte Erstattung schließt auf den Cent) kommt mit Z2. Reine Funktion, wirft nie.
import { istObjekt } from './gemeinsam.js';
import { zuCent } from './plattform.js';

const SAETZE = [1900, 700];
const arr = (x) => (Array.isArray(x) ? x : []);
const bpAusRate = (r) => { const n = Number(r); return Number.isFinite(n) ? Math.round(n * 10000) : null; };

function zeileSatz(r) {
  const tl = arr(r.line_item && r.line_item.tax_lines).filter(istObjekt);
  if (!tl.length) return null;
  const bp = tl.reduce((a, t) => a + (bpAusRate(t.rate) ?? NaN), 0);
  return SAETZE.includes(bp) ? bp : null;
}
// Versand: Satz aus Steuer und Betrag (Shopify nennt ihn an der Anpassung nicht); eindeutig nur, wenn genau ein Satz auf 1 Cent passt
function versandSatz(netto, steuer) {
  const t = SAETZE.filter((s) => Math.abs(Math.round((netto * s) / 10000) - steuer) <= 1);
  return t.length === 1 ? t[0] : null;
}

export function shopifyErstattungVorbelegung(refund) {
  try {
    if (!istObjekt(refund) || !Array.isArray(refund.refund_line_items)) return null;
    const tx = arr(refund.transactions).filter(istObjekt).filter((t) => t.kind === 'refund');
    if (!tx.length || tx.some((t) => t.status !== 'success' || String(t.currency || '').toUpperCase() !== 'EUR')) return null;
    const erstattet = tx.reduce((a, t) => a + (zuCent(t.amount) ?? NaN), 0);
    if (!Number.isSafeInteger(erstattet) || erstattet <= 0) return null;
    const je = new Map();
    const dazu = (satz, cent) => je.set(satz, (je.get(satz) || 0) + cent);
    for (const r of refund.refund_line_items) {
      if (!istObjekt(r)) return null;
      const satz = zeileSatz(r);
      const netto = zuCent(r.subtotal); const steuer = zuCent(r.total_tax);
      if (satz === null || !Number.isSafeInteger(netto) || !Number.isSafeInteger(steuer) || netto < 0 || steuer < 0) return null;
      dazu(satz, netto + steuer);
    }
    for (const a of arr(refund.order_adjustments).filter(istObjekt)) {
      if (a.kind !== 'shipping_refund') return null; // andere Anpassungen (Differenz, Gebühr): Aufteilung unbekannt
      const netto = Math.abs(zuCent(a.amount) ?? NaN); const steuer = Math.abs(zuCent(a.tax_amount) ?? 0);
      const satz = Number.isSafeInteger(netto) ? versandSatz(netto, steuer) : null;
      if (satz === null) return null;
      dazu(satz, netto + steuer);
    }
    const positionen = [...je.entries()].filter(([, c]) => c > 0).sort((a, b) => b[0] - a[0]).map(([satz_bp, brutto_cent]) => ({ satz_bp, brutto_cent }));
    if (positionen.length < 2) return null;
    const summe = positionen.reduce((a, p) => a + p.brutto_cent, 0);
    if (summe !== erstattet) return null;
    return { quelle: 'shopify', verteilung: 'positionen', positionen, summe_cent: summe };
  } catch { return null; }
}
