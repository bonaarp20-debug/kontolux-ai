// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// korrektur-anteilig.js: allgemeine Rest- und Korrekturfunktion für Belege mit mehreren Steuersätzen (Phase 2, Paket K2.2, P4-Kern).
// Vorbild: kasse.js kassenRetoureRest / kassenRetoureEingabe (gleiche Rundungsregel), hier für jedes Original mit Positionen (Plattform-Bestellung 19 + 7).
// Reine Rechenfunktionen ohne Wirkung auf Kennzahlen: Der Worker baut daraus den Korrekturbeleg (Positionen negativ), der Kern rechnet ihn wie jede
// Korrektur (wirkung.js korrekturWirkungen; Minderung im Zeitraum der Rückzahlung, § 17 Abs. 1 UStG, Q:ustg-17.md).
//
// korrekturRest(originalSteuer, fruehere)
//   originalSteuer: steuer des Originalbelegs (positionen mit satz_bp, netto_cent >= 0, ust_cent >= 0).
//   fruehere: Liste der steuer-Teile der früheren, nicht stornierten Korrekturen zu diesem Original (Positionen negativ), fehlt = [].
//   Ergebnis: [{ satz_bp, netto_cent, ust_cent, brutto_cent }] je Satz in der Reihenfolge des ersten Auftretens im Original. Nie unter 0, nie über das
//   Original. Mindern frühere Korrekturen schon mehr als das Original (Datenfehler), ist jeder Rest 0. null bei ungültiger Eingabe (Form, positive
//   Beträge in fruehere, Satz, den das Original nicht hat).
//
// korrekturVorschlag(originalSteuer, brutto, { verteilung: 'brutto_anteil' | 'positionen', positionen, fruehere })
//   brutto: zu korrigierender Bruttobetrag in Cent (> 0), höchstens der Rest. 'brutto_anteil': nach dem Bruttoanteil je Satz am Rest (größter Rest, teile());
//   'positionen': nach gewählten Positionen des Originals (positionen: [{ index, brutto_cent }], Summe = brutto, je Satz höchstens der Rest).
//   fruehere (Zusatz zur Schnittstelle P0): wie bei korrekturRest.
//   Steuer je Satz aus dem Brutto (ustAusBrutto), begrenzt auf den Rest: Steuer <= Steuer-Rest und Netto <= Netto-Rest. Schließt ein Teil den Satz ab
//   (Brutto = Rest), sind Netto und Steuer genau der Rest: die Summe aller Korrekturen eines Satzes ist das Original auf den Cent.
//   Ergebnis: { teile: [{ satz_bp, netto_cent, ust_cent, brutto_cent }] (Beträge positiv, nur Sätze mit Betrag), rest_danach: wie korrekturRest,
//   schliesst_ab: true, wenn danach nichts mehr offen ist } oder null bei ungültiger Eingabe oder Betrag über dem Rest.

import { istCent, ustAusBrutto, teile as verteile } from './geld.js';

const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const satzOk = (x) => x === null || (Number.isSafeInteger(x) && x >= 0 && x <= 10000);
const schluessel = (x) => (x === null || x === undefined ? 'null' : String(x));

function satzGruppen(os) {
  if (!istObjekt(os) || !Array.isArray(os.positionen) || !os.positionen.length) return null;
  const g = new Map();
  for (const p of os.positionen) {
    if (!istObjekt(p) || !istCent(p.netto_cent) || !istCent(p.ust_cent) || p.netto_cent < 0 || p.ust_cent < 0) return null;
    const satz = p.satz_bp === undefined ? null : p.satz_bp;
    if (!satzOk(satz)) return null;
    const k = schluessel(satz);
    const e = g.get(k) || { satz_bp: satz, n: 0, u: 0, fn: 0, fu: 0 };
    e.n += p.netto_cent;
    e.u += p.ust_cent;
    g.set(k, e);
  }
  return g;
}

function restAus(g, fruehere) {
  const liste = fruehere === undefined || fruehere === null ? [] : fruehere;
  if (!Array.isArray(liste)) return null;
  for (const f of liste) {
    if (!istObjekt(f) || !Array.isArray(f.positionen)) return null;
    for (const p of f.positionen) {
      if (!istObjekt(p) || !istCent(p.netto_cent) || !istCent(p.ust_cent) || p.netto_cent > 0 || p.ust_cent > 0) return null;
      const e = g.get(schluessel(p.satz_bp === undefined ? null : p.satz_bp));
      if (!e) return null;
      e.fn -= p.netto_cent;
      e.fu -= p.ust_cent;
    }
  }
  let ueberzogen = false;
  for (const e of g.values()) if (e.fn > e.n || e.fu > e.u) ueberzogen = true;
  return [...g.values()].map((e) => {
    const rn = ueberzogen ? 0 : e.n - e.fn;
    const ru = ueberzogen ? 0 : e.u - e.fu;
    return { satz_bp: e.satz_bp, netto_cent: rn, ust_cent: ru, brutto_cent: rn + ru };
  });
}

export function korrekturRest(originalSteuer, fruehere) {
  const g = satzGruppen(originalSteuer);
  return g ? restAus(g, fruehere) : null;
}

export function korrekturVorschlag(originalSteuer, brutto, optionen) {
  const o = istObjekt(optionen) ? optionen : {};
  if (!istCent(brutto) || brutto <= 0) return null;
  const rest = korrekturRest(originalSteuer, o.fruehere);
  if (!rest) return null;
  const R = rest.reduce((a, r) => a + r.brutto_cent, 0);
  if (brutto > R) return null;
  let je;
  if (o.verteilung === 'brutto_anteil') {
    je = brutto === R ? rest.map((r) => r.brutto_cent) : verteile(brutto, rest.map((r) => r.brutto_cent));
  } else if (o.verteilung === 'positionen') {
    const pos = originalSteuer.positionen;
    if (!Array.isArray(o.positionen) || !o.positionen.length) return null;
    je = rest.map(() => 0);
    let summe = 0;
    for (const w of o.positionen) {
      if (!istObjekt(w) || !Number.isSafeInteger(w.index) || w.index < 0 || w.index >= pos.length || !istCent(w.brutto_cent) || w.brutto_cent <= 0) return null;
      const k = schluessel(pos[w.index].satz_bp === undefined ? null : pos[w.index].satz_bp);
      const i = rest.findIndex((r) => schluessel(r.satz_bp) === k);
      je[i] += w.brutto_cent;
      summe += w.brutto_cent;
    }
    if (summe !== brutto) return null;
  } else return null;
  const teileOut = [];
  const danach = [];
  for (let i = 0; i < rest.length; i++) {
    const r = rest[i];
    const b = je[i];
    if (b > r.brutto_cent) return null; // nie über den Rest eines Satzes
    let ust = 0;
    if (b > 0) {
      const roh = r.satz_bp === null || r.satz_bp === 0 ? 0 : ustAusBrutto(b, r.satz_bp);
      // Rundung gegen Original und frühere Korrekturen (wie kassenRetoureEingabe): Steuer <= Steuer-Rest, Netto <= Netto-Rest; b = Rest ergibt genau den Rest
      ust = Math.min(Math.max(roh, b - r.netto_cent), r.ust_cent);
      teileOut.push({ satz_bp: r.satz_bp, netto_cent: b - ust, ust_cent: ust, brutto_cent: b });
    }
    danach.push({ satz_bp: r.satz_bp, netto_cent: r.netto_cent - (b - ust), ust_cent: r.ust_cent - ust, brutto_cent: r.brutto_cent - b });
  }
  return { teile: teileOut, rest_danach: danach, schliesst_ab: danach.every((d) => d.brutto_cent === 0) };
}
