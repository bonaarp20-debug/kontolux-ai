// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// gruppe.js: Prüfung einer Klärungsgruppe (aufgeteilte Rechnung, Feld klaerung_gruppe { id, gesamt_cent, teile } am Dokument; Phase 2, Paket K2.1, E-K3-4 c).
// Schutzschicht (c) aus BR (4): Der Kern prüft die Gruppe selbst. Fehlt ein Teil oder weicht die Summe der Teile von gesamt_cent ab, gelten die vorhandenen Teile als
// UNBEKANNT mit diesem Grund (wirkung.js alleWirkungen, Hinweise HN_GRUPPE_UNVOLLSTAENDIG / HN_GRUPPE_SUMME_ABWEICHEND). Ohne klaerung_gruppe: keine Wirkung.
//
// gruppePruefen(belege)
//   belege: alle Kern-Belege des Kontos ({ id, steuer, klaerung_gruppe, ... }). Ein Beleg gehört zur Gruppe, wenn klaerung_gruppe.id gleich ist.
//   Ergebnis: Objekt je Gruppen-ID { ok, grund: null | 'gruppe_unvollstaendig' | 'gruppe_summe_abweichend', belege: [vorhandene IDs, sortiert] }.
//   Kein Array oder keine Gruppe: {}.
//   - vorhanden = Beleg mit Steuerteil, nicht wirkungslos (storniert), nicht PRIVAT, nicht gelöscht (deleted).
//   - teile = Vereinigung der teile-Listen aller Mitglieder (mindestens ein Mitglied muss sie tragen). Jede ID aus teile muss genau einmal vorhanden sein, und
//     jedes Mitglied muss in teile stehen; sonst gruppe_unvollstaendig.
//   - gesamt_cent muss bei allen Mitgliedern gleich und > 0 sein (fehlt es bei einem, gilt das als Abweichung, CS H-1), und die Summe der Brutto der vorhandenen Teile (steuer.summe.brutto_cent,
//     sonst Summe der Positionen) muss es auf den Cent treffen; sonst gruppe_summe_abweichend.

const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const istCent = (x) => Number.isSafeInteger(x);
const nichtLeer = (s) => typeof s === 'string' && s.trim() !== '';

function bruttoVon(s) {
  if (!istObjekt(s)) return null;
  if (istObjekt(s.summe) && istCent(s.summe.brutto_cent)) return s.summe.brutto_cent;
  if (!Array.isArray(s.positionen) || !s.positionen.length) return null;
  let b = 0;
  for (const p of s.positionen) {
    if (!istObjekt(p) || !istCent(p.netto_cent) || !istCent(p.ust_cent)) return null;
    b += p.netto_cent + p.ust_cent;
  }
  return b;
}

const vorhanden = (b) => istObjekt(b.steuer) && b.steuer.wirkungslos !== true && b.steuer.steuerfall !== 'PRIVAT' && b.deleted !== true;

export function gruppePruefen(belege) {
  const out = {};
  if (!Array.isArray(belege)) return out;
  const je = new Map();
  for (const b of belege) {
    if (!istObjekt(b) || !istObjekt(b.klaerung_gruppe) || !nichtLeer(b.klaerung_gruppe.id) || !nichtLeer(b.id)) continue;
    const g = b.klaerung_gruppe.id;
    if (!je.has(g)) je.set(g, []);
    je.get(g).push(b);
  }
  for (const [g, mitglieder] of je) {
    const da = mitglieder.filter(vorhanden);
    const ids = [...new Set(da.map((b) => b.id))].sort();
    const teile = new Set();
    let mitTeilen = false;
    for (const b of mitglieder) {
      if (!Array.isArray(b.klaerung_gruppe.teile)) continue;
      mitTeilen = true;
      for (const t of b.klaerung_gruppe.teile) if (nichtLeer(t)) teile.add(t);
    }
    let grund = null;
    if (!mitTeilen || ids.length !== da.length || da.length !== teile.size || mitglieder.some((b) => !teile.has(b.id))) grund = 'gruppe_unvollstaendig';
    else {
      const gesamt = new Set(mitglieder.map((b) => b.klaerung_gruppe.gesamt_cent));
      const gs = gesamt.size === 1 ? [...gesamt][0] : null;
      let summe = 0;
      for (const b of da) { const x = bruttoVon(b.steuer); if (x === null) { summe = null; break; } summe += x; }
      if (!istCent(gs) || gs <= 0 || summe === null || summe !== gs) grund = 'gruppe_summe_abweichend';
    }
    out[g] = { ok: grund === null, grund, belege: ids };
  }
  return out;
}
