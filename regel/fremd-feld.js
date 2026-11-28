// regel/fremd-feld.js: Integrationen Stufe 2b-II, W2 (Bauplan Y Abschnitt 4.1 und Datenvertrag 2.1). Das Feld fremd an Einnahmen in Fremdwährung (oberste Ebene des Dokuments,
// nicht in steuer): Währung, Kundenbetrag, Satz, Kurs-Platzhalter, Status und die Euro-Angaben der Plattform. Reine Funktionen, kein Netz außer stripeBalanceTransaktionLaden.
//
// Ablauf: fremdwaehrungAnwenden (worker.js, Stufe 1) merkt sich Währung und Kundenbetrag in belegData.fremdInfo (nur Daten, wird nie geschrieben, solange der Schalter
// fremdwaehrung aus ist). Die Handler ergänzen die Euro-Angaben der Plattform (fremdPlattformVormerken). writeBelegAsAdmin bildet daraus mit fremdFeldBauen das Feld fremd
// (Status vorlaeufig_kurs_fehlt) und trägt direkt nach dem Schreiben den Kurs nach (regel/kurs-nachtrag.js), wenn der Monat in der Tabelle steht.
//
// fremd.kurs ist IMMER ein Text (Dezimaltext mit Punkt): der Kern verwirft das ganze Feld still, wenn der Kurs eine Zahl ist (AL N3). Dieses Modul schreibt nie eine Zahl.
import { istObjekt } from './gemeinsam.js';
import { BMF_WAEHRUNGEN } from './ust-kurse.js';

export const FREMD_VERSION = 1;
export const SATZ_BP_AUS_SETTING = Object.freeze({ '19': 1900, '7': 700, keine: 0 });
export const STATUS = Object.freeze(['vorlaeufig_kurs_fehlt', 'endgueltig', 'nicht_unterstuetzt', 'mischsatz', 'klaerung_managed_markets', 'oss_ezb']);
const WAEHRUNG = /^[A-Z]{3}$/;
const istCent = (x) => Number.isSafeInteger(x) && x >= 0;
const positiv = (x) => Number.isSafeInteger(x) && x > 0;

// Kategorie des Satzes wie resolveMwstKategorie in worker.js (Einnahmen)
export function kategorieFuerSatz(satzBp) {
  if (satzBp === 1900) return { mwst_satz: '19', kategorie: 'Einnahmen 19%' };
  if (satzBp === 700) return { mwst_satz: '7', kategorie: 'Einnahmen 7%' };
  if (satzBp === 0) return { mwst_satz: 'keine', kategorie: 'Einnahmen steuerfrei' };
  return null;
}

// ---------------------------------------------------------------------------------------------
// Vormerken (von fremdwaehrungAnwenden aufgerufen)
// ---------------------------------------------------------------------------------------------
// betrag: Zahl in Einheiten der Währung (so steht belegData.betrag). stellen: Nachkommastellen der Währung (JPY 0, USD 2, KWD 3).
// Kundenbetrag in 1/100 der Währungseinheit (Kern-Konvention): JPY 10.000 ergibt 1.000.000. Währungen mit drei Stellen: null (nicht unterstützt).
export function kundenbetragCent(betrag, stellen) {
  const b = Number(betrag);
  if (!Number.isFinite(b) || b <= 0 || stellen > 2) return null;
  const c = Math.round(b * 100);
  return Number.isSafeInteger(c) && c > 0 ? c : null;
}
export function fremdInfoVormerken(belegData, code, stellen, mwstSetting) {
  if (!istObjekt(belegData) || !WAEHRUNG.test(String(code))) return null;
  belegData.fremdInfo = { waehrung: code, betrag_cent: kundenbetragCent(belegData.betrag, stellen), mwst_setting: typeof mwstSetting === 'string' ? mwstSetting : null };
  return belegData.fremdInfo;
}

// ---------------------------------------------------------------------------------------------
// Euro-Angaben der Plattform (fremd.plattform): nur gültige positive Cent-Beträge in EUR, alles optional
// ---------------------------------------------------------------------------------------------
const eurCent = (wert, waehrung) => {
  if (String(waehrung || '').toUpperCase() !== 'EUR') return null; // AR N6: fehlende Währungsangabe zählt nie als Euro
  const n = typeof wert === 'string' ? Number(wert.replace(',', '.')) : Number(wert);
  if (!Number.isFinite(n) || n < 0) return null;
  const c = Math.round(n * 100);
  return Number.isSafeInteger(c) ? c : null;
};
const kursText = (x) => {
  const t = typeof x === 'number' ? String(x) : (typeof x === 'string' ? x.trim().replace(',', '.') : '');
  return /^\d{1,6}(\.\d{1,8})?$/.test(t) && Number(t) > 0 ? t : null;
};
const bereinigt = (p) => { const o = {}; for (const [k, v] of Object.entries(p)) if (v !== null && v !== undefined) o[k] = v; return Object.keys(o).length ? o : null; };

// payload je Plattform:
//   stripe:   { balance_transaction } (Objekt der Stripe-API, nur mit API-Schlüssel des Nutzers: amount in EUR = Brutto, fee, exchange_rate, currency)
//   paypal:   { resource } (Capture; seller_receivable_breakdown mit gross_amount, paypal_fee_in_receivable_currency, receivable_amount, exchange_rate)
//   mollie:   { payment } (settlementAmount in EUR, wenn Mollie umgerechnet hat)
//   shopify:  { payload } (total_price_set.shop_money = Euro-Betrag des Shops, Umrechnungsgebühr darin enthalten: keine getrennte Gebühr)
//   digistore24, copecart, ablefy: nicht belegt, keine Euro-Angabe
// Ergebnis { euro_brutto_cent?, euro_netto_cent?, gebuehr_euro_cent?, kurs_text?, quelle_feld } oder null.
export function plattformAngaben(plattform, payload) {
  const p = istObjekt(payload) ? payload : {};
  if (plattform === 'stripe') {
    const bt = istObjekt(p.balance_transaction) ? p.balance_transaction : null;
    if (!bt || String(bt.currency || '').toLowerCase() !== 'eur') return null;
    const brutto = Number.isSafeInteger(bt.amount) && bt.amount > 0 ? bt.amount : null;
    const fee = Number.isSafeInteger(bt.fee) && bt.fee >= 0 ? bt.fee : null;
    return bereinigt({ euro_brutto_cent: brutto, gebuehr_euro_cent: fee, kurs_text: kursText(bt.exchange_rate), quelle_feld: 'balance_transaction' });
  }
  if (plattform === 'paypal') {
    const r = istObjekt(p.resource) ? p.resource : {};
    const b = istObjekt(r.seller_receivable_breakdown) ? r.seller_receivable_breakdown : null;
    if (!b) return null;
    const gross = istObjekt(b.gross_amount) ? eurCent(b.gross_amount.value, b.gross_amount.currency_code) : null;
    const gutschrift = istObjekt(b.receivable_amount) ? eurCent(b.receivable_amount.value, b.receivable_amount.currency_code) : null;
    const fee = istObjekt(b.paypal_fee_in_receivable_currency) ? eurCent(b.paypal_fee_in_receivable_currency.value, b.paypal_fee_in_receivable_currency.currency_code) : null;
    const kurs = istObjekt(b.exchange_rate) ? kursText(b.exchange_rate.value) : null;
    // gross_amount (in EUR) ist die Gutschrift vor Gebühr; sonst receivable_amount (netto) mit der Gebühr in Euro
    if (positiv(gross)) return bereinigt({ euro_brutto_cent: gross, gebuehr_euro_cent: istCent(fee) ? fee : null, kurs_text: kurs, quelle_feld: 'seller_receivable_breakdown' });
    if (positiv(gutschrift) && istCent(fee)) return bereinigt({ euro_netto_cent: gutschrift, gebuehr_euro_cent: fee, kurs_text: kurs, quelle_feld: 'seller_receivable_breakdown' });
    return null;
  }
  if (plattform === 'mollie') {
    const pay = istObjekt(p.payment) ? p.payment : {};
    const s = istObjekt(pay.settlementAmount) ? eurCent(pay.settlementAmount.value, pay.settlementAmount.currency) : null;
    return positiv(s) ? { euro_brutto_cent: s, quelle_feld: 'settlementAmount' } : null;
  }
  if (plattform === 'shopify') {
    const set = istObjekt(p.payload) && istObjekt(p.payload.total_price_set) ? p.payload.total_price_set : null;
    const m = set && istObjekt(set.shop_money) ? eurCent(set.shop_money.amount, set.shop_money.currency_code) : null;
    return positiv(m) ? { euro_brutto_cent: m, quelle_feld: 'total_price_set.shop_money' } : null;
  }
  return null;
}

// Ergänzt belegData.fremdInfo um die Euro-Angaben der Plattform. extra: { managed_markets, oss, channel_liable } (Shopify, Entscheidung V5)
export function fremdPlattformVormerken(belegData, plattform, payload, extra = {}) {
  if (!istObjekt(belegData) || !istObjekt(belegData.fremdInfo)) return;
  const pl = plattformAngaben(plattform, payload);
  if (pl) belegData.fremdInfo.plattform = pl;
  if (extra.managed_markets === true) belegData.fremdInfo.managed_markets = true;
  if (extra.oss === true) belegData.fremdInfo.oss = true;
  if (extra.channel_liable === true) belegData.fremdInfo.channel_liable = true;
}

// Shopify (V5): Kundenwährung und Betrag aus presentment. Erkennt nur das, was die Payload sicher hergibt: total_price_set.presentment_money mit Betrag und Währung. Ist die Shopwährung
// schon die Kundenwährung (oder fehlt presentment_money), null: dann gilt das heutige Verhalten. Ergebnis { waehrung, betrag }.
export function shopifyPresentment(payload, shopWaehrungCode) {
  const p = istObjekt(payload) ? payload : {};
  const set = istObjekt(p.total_price_set) ? p.total_price_set : null;
  const pm = set && istObjekt(set.presentment_money) ? set.presentment_money : null;
  if (!pm) return null;
  const w = String(pm.currency_code || p.presentment_currency || '').toUpperCase();
  const betrag = Number(typeof pm.amount === 'string' ? pm.amount.replace(',', '.') : pm.amount);
  if (!WAEHRUNG.test(w) || w === 'EUR' || !Number.isFinite(betrag) || betrag <= 0) return null;
  if (shopWaehrungCode && String(shopWaehrungCode).toUpperCase() === w) return null;
  return { waehrung: w, betrag };
}
// Managed Markets (Global-e als Verkäufer, O2): nur über die Kennungen erkennen, die Shopify dafür dokumentiert; im Zweifel nicht erkannt (dann gilt der normale Weg).
// Gateway-Name oder source_name enthält "global-e" / "global_e" / "managed markets".
export function istManagedMarkets(payload) {
  const p = istObjekt(payload) ? payload : {};
  const text = [p.source_name, ...(Array.isArray(p.payment_gateway_names) ? p.payment_gateway_names : []), p.gateway, p.app_id && String(p.app_id) === '1944529' ? 'global-e' : ''].map((x) => String(x || '').toLowerCase()).join(' ');
  return /global[-_ ]?e|managed[-_ ]?markets/.test(text);
}

// Korrektur nach Gegenlesung AR (M2): Der Shopify-Zweig der Fremdwährung rechnet erst, wenn O1 (Feld presentment_money im Webhook) und O2 (Erkennung Managed Markets/Global-e)
// an echten Payloads bestätigt sind. Bis dahin sperrt der Worker: kein BMF-Weg für Shopify (V5 bleibt beim heutigen Verhalten, ein Shop in Fremdwährung bleibt gesperrt wie in Stufe 1).
// Die Freigabe ist eine Umgebungsvariable des Workers (SHOPIFY_FREMD_FREIGABE = 'an'), nicht in wrangler.toml und nicht in config/features; fehlt sie, gilt die Sperre.
export function shopifyFremdFreigegeben(env) { return !!env && env.SHOPIFY_FREMD_FREIGABE === 'an'; }

// channel_liable steht bei Shopify an den Steuerzeilen (tax_lines[] der Bestellung, der Positionen und der Versandzeilen), nicht auf Bestellebene.
// true = mindestens eine Zeile mit channel_liable true (der Marktplatz/Global-e haftet), false = alle vorhandenen Angaben false, null = keine Angabe. Das alte Bestellfeld zählt weiter mit.
export function shopifyChannelLiable(payload) {
  const p = istObjekt(payload) ? payload : {};
  const zeilen = [];
  const sammle = (a) => { if (Array.isArray(a)) for (const z of a) if (istObjekt(z)) zeilen.push(z); };
  sammle(p.tax_lines);
  if (Array.isArray(p.line_items)) for (const li of p.line_items) if (istObjekt(li)) sammle(li.tax_lines);
  if (Array.isArray(p.shipping_lines)) for (const sl of p.shipping_lines) if (istObjekt(sl)) sammle(sl.tax_lines);
  const werte = zeilen.map((z) => z.channel_liable).filter((x) => typeof x === 'boolean');
  if (p.channel_liable === true || werte.includes(true)) return true;
  return werte.length ? false : null;
}

// Positivliste (M2): nur diese Gateways gelten als normale Zahlung an den Händler. Alles andere (auch ein fehlender Eintrag) ist im Zweifel Klärung statt Rechnen (Bauplan O2).
export const SHOPIFY_GATEWAYS_BEKANNT = Object.freeze(['shopify_payments', 'paypal', 'manual']);
export function shopifyGatewayUnbekannt(payload) {
  const p = istObjekt(payload) ? payload : {};
  const namen = Array.isArray(p.payment_gateway_names) ? p.payment_gateway_names.map((x) => String(x || '').trim().toLowerCase().replace(/\s+/g, '_')).filter(Boolean) : [];
  return namen.length === 0 || !namen.every((n) => SHOPIFY_GATEWAYS_BEKANNT.includes(n));
}

// ---------------------------------------------------------------------------------------------
// Feld fremd (Datenvertrag Y 2.1)
// ---------------------------------------------------------------------------------------------
// belegData: mit fremdInfo (Währung, Kundenbetrag, Satz-Einstellung, Plattform-Angaben). Ergebnis das Feld fremd oder null (kein Feld: Satz offen, Auslandskunde, Wiederverkäufer-Klärung).
export function fremdFeldBauen(belegData) {
  const info = istObjekt(belegData) ? belegData.fremdInfo : null;
  if (!istObjekt(info) || belegData.typ !== 'rechnung_ausgehend' || !WAEHRUNG.test(String(info.waehrung)) || info.waehrung === 'EUR') return null;
  const pd = istObjekt(belegData.plattform_daten) ? belegData.plattform_daten : null;
  const ps = pd && istObjekt(pd.plattform_steuer) ? pd.plattform_steuer : null;
  const satz = Object.hasOwn(SATZ_BP_AUS_SETTING, String(info.mwst_setting)) ? SATZ_BP_AUS_SETTING[String(info.mwst_setting)] : null;
  if (info.channel_liable === true || (ps && ps.channel_liable === true)) return null; // Trinkgeld/channel_liable: bleibt in der Klärung (nicht Teil von 2b-II)
  const auslandskunde = pd && pd.fall === 'auslandskunde';
  let status = 'vorlaeufig_kurs_fehlt';
  let quelle = 'bmf_monat';
  if (auslandskunde) {
    if (info.oss === true) { status = 'oss_ezb'; quelle = 'ezb_periodenende_oss'; } else return null; // Auslandskunde: nie ein Satz aus der Einstellung, bleibt UNBEKANNT wie heute
  } else if (satz === null) return null; // ohne gewählten Satz bleibt der Beleg offen wie heute
  if (!auslandskunde && info.managed_markets === true) status = 'klaerung_managed_markets';
  else if (!auslandskunde && ps && Array.isArray(ps.saetze) && new Set(ps.saetze).size > 1) status = 'mischsatz';
  else if (!istCent(info.betrag_cent) || info.betrag_cent <= 0 || !BMF_WAEHRUNGEN.includes(info.waehrung)) status = status === 'oss_ezb' ? status : 'nicht_unterstuetzt';
  const f = {
    version: FREMD_VERSION, waehrung: info.waehrung, betrag_cent: istCent(info.betrag_cent) && info.betrag_cent > 0 ? info.betrag_cent : null, art: 'brutto',
    ...(satz !== null ? { satz_bp: satz } : {}), kurs: null, kurs_quelle: quelle, status,
  };
  if (istObjekt(info.plattform)) f.plattform = { ...info.plattform };
  return f;
}

// Stripe: balance_transaction der Zahlung (chargeId) oder der Erstattung (balanceId, txn_...) über den (optionalen) API-Schlüssel des Nutzers. Fehler = null, ohne Schlüssel kein Abruf.
export async function stripeBalanceTransaktionLaden({ chargeId = null, balanceId = null, schluessel, fetchFn }) {
  if (!schluessel) return null;
  try {
    if (typeof balanceId === 'string' && /^txn_[A-Za-z0-9_]+$/.test(balanceId)) {
      const res = await (fetchFn || fetch)(`https://api.stripe.com/v1/balance_transactions/${balanceId}`, { headers: { Authorization: `Bearer ${schluessel}` } });
      if (!res.ok) return null;
      const b = await res.json();
      return istObjekt(b) ? b : null;
    }
    if (typeof chargeId !== 'string' || !/^(ch|py)_[A-Za-z0-9_]+$/.test(chargeId)) return null;
    const res = await (fetchFn || fetch)(`https://api.stripe.com/v1/charges/${chargeId}?expand[]=balance_transaction`, { headers: { Authorization: `Bearer ${schluessel}` } });
    if (!res.ok) return null;
    const c = await res.json();
    return istObjekt(c) && istObjekt(c.balance_transaction) ? c.balance_transaction : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------------------------
// Erstattungen in Fremdwährung (W4): tatsächlich abgeflossener Euro-Betrag laut Plattform (positiv, ganze Cent) oder null
//   stripe:  { balance_transaction } der Erstattung (amount negativ in EUR)
//   paypal:  { resource } der Erstattung: seller_payable_breakdown.gross_amount in EUR
//   mollie:  { refund } bzw. Rückbuchung: settlementAmount in EUR (negativ)
// Nachgebaut nach der Dokumentation, echte Daten fehlen (O9): ohne gültige Angabe null, der Kern rechnet dann mit dem Ursprungsanteil.
// ---------------------------------------------------------------------------------------------
export function abflussAngaben(plattform, payload) {
  const p = istObjekt(payload) ? payload : {};
  const absCent = (wert, waehrung) => { const c = eurCent(typeof wert === 'string' ? wert : Number(wert) , waehrung); return positiv(c) ? c : null; };
  if (plattform === 'stripe') {
    const bt = istObjekt(p.balance_transaction) ? p.balance_transaction : null;
    if (!bt || String(bt.currency || '').toLowerCase() !== 'eur' || !Number.isSafeInteger(bt.amount) || bt.amount === 0) return null;
    return Math.abs(bt.amount);
  }
  if (plattform === 'paypal') {
    const b = istObjekt(p.resource) && istObjekt(p.resource.seller_payable_breakdown) ? p.resource.seller_payable_breakdown : null;
    const g = b && istObjekt(b.gross_amount) ? b.gross_amount : null;
    return g ? absCent(String(g.value).replace('-', ''), g.currency_code) : null;
  }
  if (plattform === 'mollie') {
    const x = istObjekt(p.refund) ? p.refund : {};
    const sa = istObjekt(x.settlementAmount) ? x.settlementAmount : null;
    return sa ? absCent(String(sa.value).replace('-', ''), sa.currency) : null;
  }
  return null;
}
export function fremdAbflussVormerken(belegData, plattform, payload) {
  if (!istObjekt(belegData) || !istObjekt(belegData.fremdInfo)) return;
  const a = abflussAngaben(plattform, payload);
  if (a !== null) belegData.fremdInfo.abfluss_euro_cent = a;
}
