// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// euer.js: Einnahmenüberschussrechnung aus Wirkungen (Konzept 4.2, 4.5, R-EUER-01 bis R-EUER-35).
//   euerFuer(wirkungen, profil, jahr, optionen) -> { jahr, zeilen[], kennzahlen{}, einnahmen_cent, ausgaben_cent, gewinn_cent,
//                                                  unsicher{}, ausgeschlossene[], hinweise[], warnungen[] }
// Regelbesteuerte: Betriebseinnahmen netto (Kz 112, 103), vereinnahmte USt als eigene Einnahme (Kz 140, Zufluss), gezahlte
// Vorsteuer (Kz 185) und an das Finanzamt gezahlte USt (Kz 186) als Ausgabe; Kleinunternehmer brutto (Kz 111).
// Gespeichert wird nach Kennzahl; die Zeile ist ein Anzeigewert je Jahr (2025 und 2026 hinterlegt, sonst nur Kz, R-EUER-34).
// Keine negativen Kz 112/140 (Standard K20). Nicht abziehbare Spalten (Kz 164, 165, 162, 168) zählen nicht in den Gewinn.

import { ustAusBrutto } from './geld.js';
import { EUER_ZEILEN } from './tabellen.js';
import { profilHinweise, pruefeWirkungen } from './wirkung.js';

// Kennzahlen der Einnahmen (R-EUER-31): Kz 111 gilt für Kleinunternehmer (brutto), Kz 119 ist ein Davon-Vermerk.
export const EINNAHMEN_KZ = Object.freeze([111, 112, 103, 140, 141, 102, 106, 108]);
// Spalte "nicht abziehbar": in der Anlage EÜR nachrichtlich, nicht im Gewinn (Anleitung Z.63 bis 68)
export const NICHT_ABZIEHBAR_KZ = Object.freeze([162, 164, 165, 168]);
const NUR_VERMERK_KZ = Object.freeze([119, 159, 199]);
// TR-euer-002: Zeilen, die der Vordruck 2026 mit "−" führt (Z.73 Kz 142 Wege Wohnung/Betriebsstätte, Z.75 Kz 139 nicht abziehbare Beträge): sie
// werden von der Summe der Betriebsausgaben abgezogen (bmf-2026-09-01-anlage-euer-2026.md, Anleitung Z.1237 bis 1242, Z.1728). Kz 176 ("+") wird addiert.
const ABZUG_KZ = Object.freeze([139, 142]);

function eindeutig(liste) { return [...new Set(liste)].sort(); }

export function euerFuer(wirkungen, profil, jahr, optionen) {
  const netz = pruefeWirkungen(wirkungen);
  const ws = netz.ok;
  const J = String(jahr);
  const tabelle = EUER_ZEILEN[J] || null;
  const hinweise = [];
  if (!tabelle) hinweise.push('HN_KZ_JAHR');
  // TR3-kern-006: vorläufige Tabelle (2027, Platzhalter aus 2026, nicht amtlich): Feld vorlaeufig und Hinweiscode W_TABELLE_VORLAEUFIG
  const vorlaeufig = !!tabelle && tabelle.vorlaeufig === true;
  if (vorlaeufig) hinweise.push('W_TABELLE_VORLAEUFIG');
  const imJahr = ws.filter((w) => w.welt === 'euer' && w.periode === J);
  const sicher = imJahr.filter((w) => w.status === 'berechnet' && w.kz !== null);

  // Summen je Kennzahl (Cent). Kleinbetragsrechnungen: Vorsteuer je Satz aus der Summe der Bruttobeträge (UStAE 15.4)
  const summe = new Map();
  const belege = new Map();
  let ueberlauf = false;
  const add = (kz, betrag, id) => {
    const neu = (summe.get(kz) || 0) + betrag;
    if (!Number.isSafeInteger(neu)) { ueberlauf = true; return; } // N3
    summe.set(kz, neu);
    if (!belege.has(kz)) belege.set(kz, new Set());
    if (typeof id === 'string') belege.get(kz).add(id);
  };
  const kbVst = new Map(); // satz -> { brutto, ust, ausgabeKz }
  for (const w of sicher) {
    add(w.kz, w.betrag_cent, w.beleg_id);
    if (w.kleinbetrag === true && w.kz === 185 && Number.isSafeInteger(w.satz_bp)) {
      const e = kbVst.get(w.satz_bp) || { brutto: 0, ust: 0, kzAusgabe: null };
      e.brutto += w.brutto_cent;
      e.ust += w.betrag_cent;
      kbVst.set(w.satz_bp, e);
    }
  }
  for (const w of sicher) {
    if (w.kleinbetrag === true && w.kz !== 185 && Number.isSafeInteger(w.satz_bp) && kbVst.has(w.satz_bp)) {
      const e = kbVst.get(w.satz_bp);
      if (e.kzAusgabe === null || w.kz < e.kzAusgabe) e.kzAusgabe = w.kz;
    }
  }
  for (const [satz, e] of kbVst) {
    const agg = ustAusBrutto(e.brutto, satz);
    const diff = agg - e.ust;
    if (diff !== 0 && e.kzAusgabe !== null) {
      summe.set(185, summe.get(185) + diff);
      summe.set(e.kzAusgabe, summe.get(e.kzAusgabe) - diff);
      hinweise.push('HN_RD_SUMME');
    }
  }

  if (ueberlauf) hinweise.push('HN_SUMME_UEBERLAUF');
  const zeilen = [];
  let einnahmen = 0;
  let ausgaben = 0;
  for (const kz of [...summe.keys()].sort((a, b) => a - b)) {
    const betrag = summe.get(kz);
    if (betrag === 0) continue;
    const t = tabelle ? tabelle.zeilen.find((r) => r.kz === kz) : null;
    const beispiel = sicher.find((w) => w.kz === kz);
    const istEinnahme = EINNAHMEN_KZ.includes(kz);
    const nichtAbz = NICHT_ABZIEHBAR_KZ.includes(kz);
    zeilen.push({
      kz, zeile: t ? t.zeile : null, bez: t ? t.bez : null, betrag_cent: betrag,
      spalte: istEinnahme ? 'einnahme' : nichtAbz ? 'nicht_abziehbar' : 'ausgabe',
      regel_id: beispiel ? beispiel.regel_id : null,
      quelle: t ? t.quelle : null, konfidenz: t ? t.konfidenz : null,
      belege: [...(belege.get(kz) || [])].sort(),
    });
    if (istEinnahme) einnahmen += betrag;
    else if (ABZUG_KZ.includes(kz)) ausgaben -= betrag;
    else if (!nichtAbz && !NUR_VERMERK_KZ.includes(kz)) ausgaben += betrag;
  }

  // Unsichere Beträge (Steuerfall UNBEKANNT): Brutto, getrennt gezeigt (Entscheidung 3.3-a, R-EUER-35)
  let uEin = 0;
  let uAus = 0;
  const uBelege = new Set();
  for (const w of imJahr.filter((x) => x.unsicher === true)) {
    if (w.spalte === 'einnahme') uEin += w.betrag_cent; else uAus += w.betrag_cent;
    uBelege.add(w.beleg_id);
  }

  // Jahr einer gesperrten Zahlung (euer_zahlungen): ausdrückliches Jahr einer möglichen Zuordnung (Zehn-Tage-Fenster einer Finanzamt-Zahlung ohne Art), sonst das Zahlungsjahr
  const zahlJahr = (z) => (z && typeof z.jahr === 'string' ? z.jahr.padStart(4, '0') : (z && typeof z.datum === 'string' ? z.datum.slice(0, 4) : null));
  // Kern -37 (GC-P19-05, § 11 EStG): Belege mit gesperrten Zahlungen, aber keiner davon in diesem Jahr, fehlen in dieser EÜR nicht (Zu- und Abfluss liegt in
  // einem anderen Jahr). Sie bleiben in der Liste ausgeschlossene (die Auswertung des Jahres nennt sie wegen der Voranmeldung, Q10), machen die EÜR
  // dieses Jahres aber nicht zum Zwischenwert; im Zahlungsjahr zählen sie über euer_zahlungen (unten). Belege ganz ohne Zahlungsangabe zählen wie bisher.
  const zahlungAnderesJahr = new Set();
  const zahlungImJahr = new Set();
  const zahlungNichtImJahr = new Set(); // Einträge in ausg, deren Beleg nur in anderen Jahren gezahlt wurde
  for (const w of ws) {
    if (w.welt !== 'ust' || !Array.isArray(w.euer_zahlungen) || (w.status !== 'ausgeschlossen' && w.status !== 'unbekannt')) continue;
    for (const z of w.euer_zahlungen) {
      if (!z || typeof z.datum !== 'string' || !Number.isSafeInteger(z.betrag_cent)) continue;
      if (zahlJahr(z) === J.padStart(4, '0')) zahlungImJahr.add(String(w.beleg_id)); else zahlungAnderesJahr.add(String(w.beleg_id));
    }
  }
  // Nicht berücksichtigte Belege dieses Jahres (Stufe 4, Unbekannt): gleiche Quelle wie die Voranmeldung
  const ausg = [];
  const gesehen = new Set();
  for (const w of ws) {
    if (w.welt !== 'ust' || (w.status !== 'ausgeschlossen' && w.status !== 'unbekannt')) continue;
    if (w.nur_euer === true) continue; // TR4-kern-004: zählt nur in den Jahren seiner euer_zahlungen (unten)
    // K-F (TR5-kern-002): weitere USt-Zeiträume eines nicht berechneten Belegs (Rechnungserhalt, Teilleistung, Anzahlungszeitraum) sind kein Zu- oder
    // Abfluss (§ 11 Abs. 1, 2 EStG); die Zahlungen des Belegs zählen über euer_zahlungen (unten) im Zahlungsjahr
    if (w.nur_ust === true) continue;
    const j = typeof w.periode === 'string' ? Number(w.periode.slice(0, 4)) : null;
    if (j !== null && j !== jahr) continue;
    if (gesehen.has(w.beleg_id)) continue;
    gesehen.add(w.beleg_id);
    const eintrag = { beleg_id: w.beleg_id, status: w.status, grund: w.hinweis_detail || null };
    if (zahlungAnderesJahr.has(String(w.beleg_id)) && !zahlungImJahr.has(String(w.beleg_id))) zahlungNichtImJahr.add(eintrag); // GC-P19-05
    ausg.push(eintrag);
  }

  // EÜR-Wirkungen, die der Kern ausdrücklich nicht rechnet (zum Beispiel Rückzahlung des Lieferanten), und kaputte Wirkungen
  for (const w of ws) {
    if (w.welt !== 'euer' || w.status !== 'ausgeschlossen' || w.periode !== J || gesehen.has(w.beleg_id)) continue;
    gesehen.add(w.beleg_id);
    ausg.push({ beleg_id: w.beleg_id, status: w.status, grund: w.hinweis_detail || null });
  }
  for (const v of netz.verworfen) {
    const j = v.periode === null ? null : Number(String(v.periode).slice(0, 4));
    if (j !== null && j !== jahr) continue;
    const k = `${v.beleg_id}|v|${v.grund}`;
    if (gesehen.has(k)) continue;
    gesehen.add(k);
    ausg.push({ beleg_id: v.beleg_id, status: 'ausgeschlossen', grund: v.grund });
  }

  if (ueberlauf) ausg.push({ beleg_id: null, status: 'unbekannt', grund: 'summe_ueberlauf' });
  // BP-07 (R-EUER-37, § 11 EStG, Entscheidungen 3 und 4): Zahlungen dieses Jahres, die in keiner Kennzahl stehen (gesperrter, nicht unterstützter
  // oder im Steuerfall offener Beleg, EÜR-Seite ausdrücklich nicht gerechnet): die EÜR ist unvollständig, der Gewinn nur ein Zwischenwert und die
  // Anlage-EÜR-Liste gesperrt. Belege ohne Zahlung im Jahr berühren die EÜR nicht.
  const fehlend = new Set();
  let gEin = 0;
  let gAus = 0;
  for (const w of imJahr) {
    // unsichere Beträge (Steuerfall offen, stehen in unsicher{}) und EÜR-Wirkungen, die der Kern ausdrücklich nicht rechnet
    if (w.unsicher === true || (w.status === 'ausgeschlossen' && w.kz === null)) fehlend.add(String(w.beleg_id));
  }
  const gesehenZ = new Set();
  for (const w of ws) {
    if (w.welt !== 'ust' || !Array.isArray(w.euer_zahlungen) || (w.status !== 'ausgeschlossen' && w.status !== 'unbekannt')) continue;
    const k = String(w.beleg_id);
    if (gesehenZ.has(k)) continue;
    gesehenZ.add(k);
    for (const z of w.euer_zahlungen) {
      // jahr: ausdrückliches Jahr einer möglichen Zuordnung (Zehn-Tage-Fenster einer Finanzamt-Zahlung ohne Art), sonst das Zahlungsjahr
      const zj = z && typeof z.jahr === 'string' ? z.jahr.padStart(4, '0') : (z && typeof z.datum === 'string' ? z.datum.slice(0, 4) : null);
      if (!z || typeof z.datum !== 'string' || zj !== J.padStart(4, '0') || !Number.isSafeInteger(z.betrag_cent)) continue;
      fehlend.add(k);
      // TR4-kern-004: der Hinweis einer Finanzamt-Zahlung ohne Art (FA_ART_FEHLT) erscheint in genau den EÜR-Jahren, die er sperrt
      if (w.nur_euer === true) for (const h of w.hinweise) hinweise.push(h);
      if (z.spalte === 'einnahme') gEin += z.betrag_cent; else gAus += z.betrag_cent;
      // Leistung in einem anderen Jahr, Zahlung in diesem: der Beleg fehlt auch in dieser EÜR (nicht berücksichtigt)
      if (!gesehen.has(w.beleg_id)) { gesehen.add(w.beleg_id); ausg.push({ beleg_id: w.beleg_id, status: w.status, grund: w.hinweis_detail || null }); }
    }
  }
  for (const v of netz.verworfen) if (v.welt === 'euer' && v.periode === J) fehlend.add(String(v.beleg_id));
  if (ueberlauf) fehlend.add('summe_ueberlauf');
  const unvollstaendig = fehlend.size > 0;
  if (unvollstaendig) hinweise.push('W_EUER_UNVOLLSTAENDIG');
  for (const w of imJahr) for (const h of w.hinweise) hinweise.push(h);
  for (const h of profilHinweise(profil, jahr)) hinweise.push(h);
  const alle = eindeutig(hinweise);
  const kennzahlen = { gewinn: einnahmen - ausgaben };
  // GC-P19-05: für den Status zählen nur Belege, die in diesem Jahr Zahlungen haben oder deren Zahlungen unbekannt sind
  const ausgOffen = ausg.filter((x) => !zahlungNichtImJahr.has(x)).length;
  for (const z of zeilen) kennzahlen[String(z.kz)] = z.betrag_cent;

  return {
    jahr,
    zeilen,
    kennzahlen,
    ...(vorlaeufig ? { vorlaeufig: true } : {}),
    einnahmen_cent: einnahmen,
    ausgaben_cent: ausgaben,
    gewinn_cent: einnahmen - ausgaben,
    regel_id: 'R-EUER-31',
    // Zwischenwert, solange Belege nicht berücksichtigt sind (Prüfbefund N10)
    status: ausgOffen > 0 || unvollstaendig ? 'zwischenwert' : 'ergebnis',
    // BP-07: Gewinn "unvollstaendig", solange Zahlungen des Jahres in keiner Kennzahl stehen; dann ist auch die Liste zum Eintragen gesperrt
    gewinn_status: unvollstaendig ? 'unvollstaendig' : (ausgOffen > 0 ? 'zwischenwert' : 'ergebnis'),
    export_gesperrt: unvollstaendig,
    gesperrt: { belege: fehlend.size, einnahmen_cent: gEin, ausgaben_cent: gAus, regel_id: 'R-EUER-37' },
    unsicher: { einnahmen_cent: uEin, ausgaben_cent: uAus, belege: uBelege.size, gewinn_inkl_unsicher_cent: einnahmen - ausgaben + uEin - uAus },
    ausgeschlossene: ausg.sort((a, b) => (String(a.beleg_id) < String(b.beleg_id) ? -1 : 1)),
    hinweise: alle,
    warnungen: alle.filter((c) => c.startsWith('W_')),
  };
}

export function euerJahre(wirkungen) {
  const j = new Set();
  const { ok, verworfen } = pruefeWirkungen(wirkungen);
  for (const w of ok) if (w.welt === 'euer' && w.periode && ((w.status === 'berechnet' && w.kz !== null) || w.status === 'ausgeschlossen')) j.add(Number(w.periode));
  for (const v of verworfen) if (v.welt === 'euer' && v.periode) j.add(Number(v.periode));
  return [...j].sort((a, b) => a - b);
}

