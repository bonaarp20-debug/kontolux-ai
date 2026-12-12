// Gesamtcheck P04 M2: PARSE_ERECHNUNG kennzeichnet Gutschrift (CII TypeCode 381/261/396, UBL CreditNote/381), Fremdwährung und mehrere
// Steuersätze und füllt dann nichts Falsches vor: Gutschrift und Fremdwährung ohne Betrag/Netto/Satz, mehrere Sätze ohne Satz.
// Normale Euro-Rechnung mit einem Satz: Ergebnis unverändert (keine neuen Schlüssel).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectAndParseERechnung } from '../worker.js';

const CII = readFileSync(new URL('./pdf-sicher-fixtures/zugferd-en16931.xml', import.meta.url), 'utf8');
const lies = (xml) => detectAndParseERechnung(new TextEncoder().encode(xml), 'r.xml', 'application/xml', '');
const NORMAL = { format: 'xrechnung', betrag: 2380, betrag_netto: 2000, mwst_satz: '19', absender: 'Schreinerei Holz und Form', rechnungsnr: 'SR-2026-55', datum: '2026-11-09', richtung: 'eingehend' };

const ubl = ({ wurzel = 'Invoice', typ = '380', waehrung = 'EUR', saetze = ['19'] } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<${wurzel} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${wurzel}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>U-77</cbc:ID><cbc:IssueDate>2026-11-20</cbc:IssueDate>${wurzel === 'Invoice' ? `<cbc:InvoiceTypeCode>${typ}</cbc:InvoiceTypeCode>` : `<cbc:CreditNoteTypeCode>${typ}</cbc:CreditNoteTypeCode>`}
  <cbc:DocumentCurrencyCode>${waehrung}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>Lieferant AG</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="${waehrung}">19.00</cbc:TaxAmount>${saetze.map((s) => `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="${waehrung}">100.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="${waehrung}">1.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>${s}</cbc:Percent></cac:TaxCategory></cac:TaxSubtotal>`).join('')}</cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="${waehrung}">100.00</cbc:TaxExclusiveAmount><cbc:PayableAmount currencyID="${waehrung}">119.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
</${wurzel}>`;

test('normale Rechnung (CII und UBL, EUR, ein Satz): unverändert, ohne Kennzeichen', async () => {
  assert.deepEqual(await lies(CII), NORMAL);
  const u = await lies(ubl());
  assert.deepEqual(u, { format: 'xrechnung', betrag: 119, betrag_netto: 100, mwst_satz: '19', absender: 'Lieferant AG', rechnungsnr: 'U-77', datum: '2026-11-20', richtung: 'eingehend' });
});

test('Gutschrift: CII TypeCode 381, UBL CreditNote und UBL Invoice mit 381 → gutschrift, kein Betrag/Netto/Satz vorbefüllt', async () => {
  for (const r of [await lies(CII.replace('<ram:TypeCode>380</ram:TypeCode>', '<ram:TypeCode>381</ram:TypeCode>')), await lies(ubl({ wurzel: 'CreditNote', typ: '381' })), await lies(ubl({ typ: '381' }))]) {
    assert.equal(r.format, 'xrechnung');
    assert.equal(r.gutschrift, true, JSON.stringify(r));
    assert.equal(r.betrag, null); assert.equal(r.betrag_netto, null); assert.equal(r.mwst_satz, null);
    assert.ok(r.rechnungsnr && r.absender, 'Kopfdaten bleiben');
  }
});

test('Fremdwährung (CII InvoiceCurrencyCode, UBL DocumentCurrencyCode ≠ EUR) → waehrung, kein Betrag/Netto/Satz', async () => {
  for (const [r, w] of [[await lies(CII.replace('<ram:InvoiceCurrencyCode>EUR<', '<ram:InvoiceCurrencyCode>USD<')), 'USD'], [await lies(ubl({ waehrung: 'chf' })), 'CHF']]) {
    assert.equal(r.waehrung, w, JSON.stringify(r));
    assert.equal(r.betrag, null); assert.equal(r.betrag_netto, null); assert.equal(r.mwst_satz, null);
  }
});

test('mehrere Steuersätze (CII ApplicableTradeTax, UBL TaxSubtotal) → mehrere_saetze, Satz offen, Euro-Betrag bleibt', async () => {
  const zweiter = '<ram:ApplicableTradeTax><ram:CalculatedAmount>7.00</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>100.00</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>7.00</ram:RateApplicablePercent></ram:ApplicableTradeTax>';
  const c = await lies(CII.replace('<ram:SpecifiedTradePaymentTerms>', `${zweiter}<ram:SpecifiedTradePaymentTerms>`));
  const u = await lies(ubl({ saetze: ['19', '7'] }));
  for (const r of [c, u]) {
    assert.equal(r.mehrere_saetze, true, JSON.stringify(r));
    assert.equal(r.mwst_satz, null);
    assert.ok(r.betrag > 0);
  }
  // gleicher Satz zweimal (z. B. zwei Kategorien mit 19 %) ist kein Mischsatz
  assert.equal((await lies(ubl({ saetze: ['19', '19.00'] }))).mwst_satz, '19');
});
