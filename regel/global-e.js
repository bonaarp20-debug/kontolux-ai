// regel/global-e.js: Phase 2, Global-e (CR-global-e-zweitpruefung.md, Variante K; Entscheidung Jona 04.12.2026). Schalter global_e (fehlt = aus, nur global wie erstattung_altfall).
// Läuft eine Shopify-Bestellung über Global-e, ist Global-e der Käufer, nicht der Endkunde. Kontolux bucht dann nichts automatisch: der Beleg bleibt offen (ust_unklar) mit eigenem Hinweis,
// Marke global_e { status 'verdacht', quelle, betrag_shop_cent, ust_unklar_vorher? } am Dokument (nie im Steuerteil). Ausweg: Aktion global_e_entscheiden (regel/beleg-klaeren.js):
// „Kein Global-e“ (normaler Weg) oder „Ja, Global-e“ (vorsichtig in Deutschland versteuert). Erkennung: regel/fremd-feld.js istManagedMarkets (Kennungen laut Shopify, im Zweifel nicht erkannt).
import { istObjekt } from './gemeinsam.js';

export const FEATURE_GLOBAL_E = 'global_e';
export const GLOBAL_E_HINWEIS = 'Diese Bestellung lief vermutlich über Global-e. Dann ist Global-e dein Käufer, nicht der Endkunde. Bitte bestätige „Kein Global-e“ oder „Ja, Global-e“.';
export const GLOBAL_E_JA_TEXT = 'Von dir bestätigt: Verkauf an Global-e, in Deutschland versteuert. Ob steuerfrei geht, hängt von deinem Vertrag mit Global-e ab (wer Käufer ist, wer versendet, bei EU die USt-IdNr. von Global-e) und braucht einen Nachweis (Ausfuhr oder Lieferung in die EU); dann änderst du den Beleg.';
// Phase 2 W9 (Schalter ausland_ware an): der Handweg „dann änderst du den Beleg“ wird zum Weg in Kontolux (beleg_klaeren mit ausland_ware an einem Beleg mit Marke verdacht)
export const GLOBAL_E_JA_TEXT_W9 = 'Von dir bestätigt: Verkauf an Global-e, in Deutschland versteuert. Ob steuerfrei geht, hängt von deinem Vertrag mit Global-e ab (wer Käufer ist, wer versendet, bei EU die USt-IdNr. von Global-e) und braucht einen Nachweis (Ausfuhr oder Lieferung in die EU); dann die Entscheidung zurücknehmen und den Beleg als „Ware ins Ausland“ klären.';

const cent = (x) => { const n = Math.round(Number(x) * 100); return Number.isSafeInteger(n) ? n : null; };
// CU M-1: In Fremdwährung (Shopwährung nicht EUR, Fremdwährungstext oder vorgemerktes fremdInfo) ist betrag kein Euro-Betrag: kein betrag_shop_cent, Marke fremdwaehrung;
// „Ja, Global-e“ verlangt dann den Euro-Betrag vom Nutzer (regel/beleg-klaeren.js globalEBauen).
const FREMD_TEXT = (t) => { const x = String(t || ''); return x.includes('Fremdwährung:') && x.includes('nicht in Euro umgerechnet'); };
export function globalEFremd(belegData, waehrung = null) {
  return (typeof waehrung === 'string' && waehrung !== '' && waehrung.toUpperCase() !== 'EUR') || FREMD_TEXT(belegData.buchungstext) || istObjekt(belegData.fremdInfo) || istObjekt(belegData.fremd);
}
export function globalEAnwenden(belegData, { waehrung = null } = {}) {
  if (!istObjekt(belegData)) return;
  const vorher = belegData.ust_unklar === true;
  const fremd = globalEFremd(belegData, waehrung);
  belegData.globalE = { status: 'verdacht', quelle: 'shopify', ...(fremd ? { fremdwaehrung: true } : { betrag_shop_cent: cent(belegData.betrag) }), ...(vorher ? { ust_unklar_vorher: true } : {}) };
  belegData.ust_unklar = true;
  belegData.buchungstext = [belegData.buchungstext, GLOBAL_E_HINWEIS].filter(Boolean).join(' · ');
}
// Buchungstext ohne den Global-e-Hinweis (Teile durch ' · ' getrennt)
export function ohneGlobalEHinweis(text) {
  return String(text || '').split(' · ').filter((t) => t !== '' && t !== GLOBAL_E_HINWEIS).join(' · ');
}
