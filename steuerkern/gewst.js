// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// gewst.js: Meldehilfe Gewerbesteuererklärung (GewSt 1 A) für Einzelunternehmer, Kern -35 (Zweig gewst, 09.12.2026; ELSTER-Paket E9).
//
//   gewstFuer(wirkungen, profil, jahr, optionen)  Pflicht-Ampel (§ 25 Abs. 1 GewStDV), Gewerbeertrag, Messbetrag; Gewerbesteuer nur mit eingetragenem Hebesatz
//   GEWST_ZEILEN                                   Vordruckzeilen je Jahr (2026: Vordruck nicht veröffentlicht → keine Zeilen, Status nie „fertig“)
//   GEWST_WERTE                                    Beträge und Anteile aus dem Gesetz, je mit Fundstelle
//
// Rein und neu: keine bestehende Funktion ändert ihr Ergebnis. Rechtsfragen und Quellen: docs/roadmap-endspurt/24-gewst-rechtsfragen.md.
// Rechenweg (§ 7, § 8 Nr. 1, § 9, § 10a, § 11 GewStG):
//   Gewinn (EÜR, euerFuer) + Hinzurechnungen (§ 8 Nr. 1: ein Viertel der Summe a bis f, soweit sie 200.000 € übersteigt) − Kürzungen (§ 9 Nr. 1 Grundbesitz)
//   = Gewerbeertrag; − Fehlbeträge der Vorjahre (§ 10a: bis 1 Mio. € voll, darüber 60 %) = maßgebender Gewerbeertrag; auf volle 100 € abrunden,
//   − Freibetrag 24.500 € (§ 11 Abs. 1 S. 3 Nr. 1), × Steuermesszahl 3,5 % (§ 11 Abs. 2) = Steuermessbetrag.
//   Alles in Cent; der Messbetrag ist ein Vielfaches von 3,50 € (100 € × 3,5 %), also ohne Rundung exakt.
// Grundsätze (wie ust-jahr):
//   - Jede Angabe, die der Kern nicht aus Belegen kennt, kommt vom Nutzer (optionen.angaben); fehlt sie, ist sie offen (luecken[]), nie eine stille 0.
//   - Beträge aus der EÜR zu Hinzurechnungen sind nur Anhaltspunkte (anhalt_cent); übernommen wird nur, was der Nutzer selbst einträgt.
//   - Wahlrechte und der Hebesatz werden nie vorbelegt. Ohne Hebesatz gibt es nur den Messbetrag (Hebesatz = Gemeinde, § 16 GewStG).
//   - Ausgeschlossen: Kapital-/Personengesellschaften (nur Einzelunternehmen), Betriebsstätten in mehreren Gemeinden (Zerlegung §§ 28 ff. GewStG),
//     weitere Hinzurechnungen/Kürzungen außerhalb von § 8 Nr. 1 und § 9 Nr. 1 (von Hand), Freiberufler (keine Gewerbesteuer).
//   - status 'fertig' nur ohne jede Lücke UND mit amtlichen Zeilen des Jahrgangs; 2026 fehlt der Vordruck → höchstens 'vordruck_fehlt'.
// optionen: { regeln, istFeiertag, angaben: {…} (siehe ANGABEN unten), abschreibungen: Dokumente aus users/{uid}/abschreibungen (Kern -37),
//   tabelle (nur Tests: Zeilentabelle statt GEWST_ZEILEN) }
// Kern -37 (GC-P19-02, § 7 S. 1 GewStG: Gewinn nach dem EStG, also nach AfA, § 7 EStG, § 6 Abs. 2, 2a EStG): euerFuer rechnet ohne Anlagenverzeichnis.
//   Der Gewinn hier ist der Gewinn mit den Überträgen aus dem Anlagenverzeichnis (euerErgaenzung: Kz 130, 131, 135, 137). Ohne optionen.abschreibungen
//   (kein Array) fehlt diese Angabe: Lücke 'abschreibungen', kein Messbetrag und keine Pflicht-Aussage aus dem Gewinn. Offene Punkte des
//   Anlagenverzeichnisses, die den Betrag ändern können (mögliche Doppelzählung, fehlerhafte Güter, Bruttopreis fehlt), stehen „von Hand“.

import { naechsterWerktag } from './daten.js';
import { euerFuer } from './euer.js';
import { anlagenverzeichnisFuer, euerErgaenzung } from './aveuer.js';

const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const istCent = (x) => Number.isSafeInteger(x) && x >= 0;

function frieren(x) {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const k of Object.keys(x)) frieren(x[k]);
  }
  return x;
}

const GEWSTG = 'https://www.gesetze-im-internet.de/gewstg/';
const GEWSTDV = 'https://www.gesetze-im-internet.de/gewstdv_1955/__25.html';

// Beträge und Anteile aus dem Gesetz (Fundstelle je Wert; Wortlaut und Abruf: docs/roadmap-endspurt/24-gewst-rechtsfragen.md, Q-Tabelle)
export const GEWST_WERTE = frieren({
  freibetrag_cent: { wert: 2450000, quelle: `§ 11 Abs. 1 S. 3 Nr. 1 GewStG (natürliche Personen und Personengesellschaften: 24.500 Euro), ${GEWSTG}__11.html` },
  abrunden_cent: { wert: 10000, quelle: `§ 11 Abs. 1 S. 3 GewStG (Gewerbeertrag auf volle 100 Euro nach unten abrunden), ${GEWSTG}__11.html` },
  messzahl_promille: { wert: 35, quelle: `§ 11 Abs. 2 GewStG (Steuermesszahl 3,5 Prozent), ${GEWSTG}__11.html` },
  hinzurechnung_freibetrag_cent: { wert: 20000000, quelle: `§ 8 Nr. 1 GewStG (ein Viertel der Summe, soweit sie 200.000 Euro übersteigt), ${GEWSTG}__8.html` },
  verlust_sockel_cent: { wert: 100000000, quelle: `§ 10a S. 1 GewStG (Fehlbeträge bis 1 Million Euro), ${GEWSTG}__10a.html` },
  verlust_prozent_darueber: { wert: 60, quelle: `§ 10a S. 2 GewStG (darüber bis zu 60 Prozent), ${GEWSTG}__10a.html` },
  pflicht_grenze_cent: { wert: 2450000, quelle: `§ 25 Abs. 1 Nr. 1 GewStDV (Gewerbeertrag über 24.500 Euro), ${GEWSTDV}` },
  // § 16 Abs. 4 S. 2: „Er beträgt 200 Prozent, wenn die Gemeinde nicht einen höheren Hebesatz bestimmt hat“; G v. 29.6.2026 (BGBl. 2026 I Nr. 197) ersetzt „200“ durch „280“,
  // erstmals für den Erhebungszeitraum 2027 (§ 36 Abs. 5b GewStG). Wortlaut: docs/quellen/gewstg-16.md, gewstg-36.md.
  hebesatz_min_prozent: { wert: 200, quelle: `§ 16 Abs. 4 S. 2 GewStG in der bis Erhebungszeitraum 2026 anzuwendenden Fassung (200 Prozent, wenn die Gemeinde keinen höheren bestimmt), ${GEWSTG}__16.html` },
  hebesatz_min_prozent_ab_2027: { wert: 280, quelle: `§ 16 Abs. 4 S. 2 GewStG (280 Prozent), erstmals für den Erhebungszeitraum 2027 nach § 36 Abs. 5b GewStG, ${GEWSTG}__36.html` },
});

// Untergrenze des Hebesatzes für den Erhebungszeitraum (§ 16 Abs. 4 S. 2, § 36 Abs. 5b GewStG)
export function gewstHebesatzMin(jahr) {
  return Number.isSafeInteger(jahr) && jahr >= 2027 ? GEWST_WERTE.hebesatz_min_prozent_ab_2027.wert : GEWST_WERTE.hebesatz_min_prozent.wert;
}

// Hinzurechnungen § 8 Nr. 1 GewStG: Schlüssel, Buchstabe, Anteil (zaehler/nenner des Betrags, der in die Summe eingeht), EÜR-Kennzahlen als Anhaltspunkt.
// Anhaltspunkt heißt: die Kennzahl kann den Betrag enthalten, muss aber nicht (z. B. Nebenkosten in Kz 150, Zinsen zur Umsatzsteuer in Kz 234).
export const GEWST_HINZURECHNUNGEN = frieren([
  { schluessel: 'a_schulden', buchstabe: 'a', zaehler: 1, nenner: 1, euer_kz: [232, 234], quelle: `§ 8 Nr. 1 Buchst. a GewStG (Entgelte für Schulden), ${GEWSTG}__8.html` },
  { schluessel: 'b_renten', buchstabe: 'b', zaehler: 1, nenner: 1, euer_kz: [], quelle: `§ 8 Nr. 1 Buchst. b GewStG (Renten und dauernde Lasten), ${GEWSTG}__8.html` },
  { schluessel: 'c_stille', buchstabe: 'c', zaehler: 1, nenner: 1, euer_kz: [], quelle: `§ 8 Nr. 1 Buchst. c GewStG (Gewinnanteile stiller Gesellschafter), ${GEWSTG}__8.html` },
  { schluessel: 'd_beweglich', buchstabe: 'd', zaehler: 1, nenner: 5, euer_kz: [222, 144], quelle: `§ 8 Nr. 1 Buchst. d GewStG (ein Fünftel der Miet-, Pacht- und Leasingraten für bewegliche Wirtschaftsgüter), ${GEWSTG}__8.html` },
  { schluessel: 'd_elektro', buchstabe: 'd', zaehler: 1, nenner: 10, euer_kz: [], quelle: `§ 8 Nr. 1 Buchst. d GewStG (Elektro- und bestimmte Hybridfahrzeuge, Fahrräder: die Hälfte des Fünftels), ${GEWSTG}__8.html` },
  { schluessel: 'e_unbeweglich', buchstabe: 'e', zaehler: 1, nenner: 2, euer_kz: [150], quelle: `§ 8 Nr. 1 Buchst. e GewStG (die Hälfte der Miet- und Pachtzinsen für unbewegliche Wirtschaftsgüter), ${GEWSTG}__8.html` },
  { schluessel: 'f_rechte', buchstabe: 'f', zaehler: 1, nenner: 4, euer_kz: [228], quelle: `§ 8 Nr. 1 Buchst. f GewStG (ein Viertel der Aufwendungen für die zeitlich befristete Überlassung von Rechten, z. B. Lizenzen), ${GEWSTG}__8.html` },
]);

// Vordruckzeilen GewSt 1 A je Jahr. 2026: ELSTER bietet die Gewerbesteuererklärung nur für 2019 bis 2025 an (Abruf 09.12.2026,
// https://elster.de/eportal/formulare-leistungen/alleformulare/gewst); ein BMF-Vordruckmuster 2026 liegt nicht im Repo. Deshalb keine Zeilennummern:
// keine geratene Zeile. Sobald das Muster da ist, hier eintragen (Schlüssel wie posten[].schluessel → { z, bez, quelle }).
export const GEWST_ZEILEN = frieren({
  '2026': {
    jahr: 2026,
    zeilen: null,
    status: 'vordruck_fehlt',
    quelle: 'Vordruck GewSt 1 A 2026 nicht veröffentlicht (ELSTER-Formularliste „Gewerbesteuer“ zeigt 2019 bis 2025, Abruf 09.12.2026)',
  },
});

// Angaben des Nutzers (optionen.angaben). undefined = nicht beantwortet (offen).
//   einzelunternehmen: true | false      Betrieb gehört einer natürlichen Person allein (keine GmbH/UG/AG, keine GbR/OHG/KG, keine Organschaft)
//   gemeinden: 'eine' | 'mehrere'          Betriebsstätten im Jahr in genau einer Gemeinde
//   verlustvortrag_cent: Cent >= 0        vortragsfähiger Gewerbeverlust laut letztem Feststellungsbescheid (0 = keiner)
//   hinzurechnungen: { <schluessel>: Cent >= 0 }  Beträge je Buchstabe (0 = keine)
//   grundbesitz: 'nein' | 'ja'            Grundbesitz im Betriebsvermögen (dann kuerzung_grundbesitz_cent)
//   kuerzung_grundbesitz_cent: Cent >= 0  Kürzung § 9 Nr. 1 S. 1 GewStG (ab 2025: die im Jahr als Betriebsausgabe erfasste Grundsteuer), vom Nutzer
//   weitere: 'nein' | 'ja'                weitere Hinzurechnungen/Kürzungen (Beteiligungen, Spenden § 9 Nr. 5, ausländische Betriebsstätte …)
//   aufforderung: true                    Finanzamt hat zur Abgabe aufgefordert (§ 25 Abs. 1 Nr. 7 GewStDV)
//   hebesatz_prozent: ganze Zahl >= gewstHebesatzMin(jahr) (2026: 200, ab 2027: 280)   Hebesatz der Gemeinde (nur für die Schätzung)
export const GEWST_ANGABEN = frieren(['einzelunternehmen', 'gemeinden', 'verlustvortrag_cent', 'hinzurechnungen', 'grundbesitz', 'kuerzung_grundbesitz_cent', 'weitere', 'aufforderung', 'hebesatz_prozent']);

const add = (a, b) => { const c = a + b; return Number.isSafeInteger(c) ? c : null; };

function fristFuer(jahr, opt) {
  try {
    const gesetzlich = `${String(jahr + 1).padStart(4, '0')}-07-31`;
    return { gesetzlich, faellig: naechsterWerktag(gesetzlich, typeof opt.istFeiertag === 'function' ? { istFeiertag: opt.istFeiertag } : undefined), quelle: '§ 149 Abs. 2 S. 1 AO, § 108 Abs. 3 AO' };
  } catch (_) { return null; }
}

// § 10a GewStG: Abzug der Fehlbeträge vom positiven Gewerbeertrag (Cent). Bis 1 Mio. € voll, vom Rest höchstens 60 %.
export function gewstVerlustabzug(gewerbeertragCent, vortragCent) {
  if (!Number.isSafeInteger(gewerbeertragCent) || !istCent(vortragCent)) return null;
  if (gewerbeertragCent <= 0 || vortragCent === 0) return 0;
  const S = GEWST_WERTE.verlust_sockel_cent.wert;
  const voll = Math.min(gewerbeertragCent, S, vortragCent);
  const ueber = Math.max(0, gewerbeertragCent - S);
  const grenze = Math.floor((ueber * GEWST_WERTE.verlust_prozent_darueber.wert) / 100);
  return voll + Math.min(vortragCent - voll, grenze);
}

// Messbetrag aus dem maßgebenden Gewerbeertrag (nach Verlustabzug), Cent. Liefert die Zwischenschritte.
export function gewstMessbetrag(massgebendCent) {
  if (!Number.isSafeInteger(massgebendCent)) return null;
  const R = GEWST_WERTE.abrunden_cent.wert;
  const abgerundet = massgebendCent > 0 ? Math.floor(massgebendCent / R) * R : 0;
  const freibetrag = Math.min(abgerundet, GEWST_WERTE.freibetrag_cent.wert);
  const nachFreibetrag = abgerundet - freibetrag;
  const messbetrag = (nachFreibetrag * GEWST_WERTE.messzahl_promille.wert) / 1000; // Vielfaches von 350 Cent → ganzzahlig
  return { abgerundet_cent: abgerundet, freibetrag_cent: freibetrag, nach_freibetrag_cent: nachFreibetrag, messbetrag_cent: messbetrag };
}

// § 8 Nr. 1 GewStG: Summe der Anteile (genau, in 1/20 Cent), Freibetrag 200.000 €, davon ein Viertel. Cent abgerundet (nur über 200.000 € relevant).
export function gewstHinzurechnung(betraege) {
  let zwanzigstel = 0;
  for (const h of GEWST_HINZURECHNUNGEN) {
    const b = betraege[h.schluessel];
    if (!istCent(b)) return null;
    zwanzigstel += (b * 20 * h.zaehler) / h.nenner;
    if (!Number.isSafeInteger(zwanzigstel)) return null;
  }
  const summe = zwanzigstel / 20; // in Cent, ggf. mit Bruchteil
  const ueber = zwanzigstel - GEWST_WERTE.hinzurechnung_freibetrag_cent.wert * 20;
  return { summe_anteile_cent: Math.floor(summe), hinzurechnung_cent: ueber > 0 ? Math.floor(ueber / 80) : 0, ueber_freibetrag: ueber > 0 };
}

// Punkte des Anlagenverzeichnisses (aveuer.js), bei denen der abgezogene Betrag nicht sicher ist (Doppelzählung möglich, Gut nicht gerechnet, Bruttopreis fehlt,
// Abgangserlös nicht gebucht). gruppe_fehlt, elektro_fehlt, entnahmen, einlagen, anlage_sz ändern den Gewinn nicht.
const AFA_BETRAG_OFFEN = Object.freeze(['gut_fehlerhaft', 'ku_brutto_fehlt', 'chat_altbestand', 'sammelposten_uneinheitlich', 'wahl_profil_abweichend', 'kz_schon_in_euer', 'sammelposten_doppelt', 'gwg_verzeichnis', 'anlagegut_als_ausgabe', 'zugang_pruefen', 'abgang_erloes']);
export function gewstFuer(wirkungen, profil, jahr, optionen) {
  const opt = istObjekt(optionen) ? optionen : {};
  const a = istObjekt(opt.angaben) ? opt.angaben : {};
  const luecken = [];
  const von_hand = [];
  const J = String(jahr);
  const tabelle = istObjekt(opt.tabelle) ? opt.tabelle : (GEWST_ZEILEN[J] || null);
  const basis = { jahr, kern: 'gewst', regel_id: 'R-GEWST-01', tabelle, frist: Number.isSafeInteger(jahr) ? fristFuer(jahr, opt) : null };

  if (!Number.isSafeInteger(jahr) || jahr < 2000 || jahr > 2100) return frieren({ ...basis, status: 'jahr_ungueltig', luecken: [], von_hand: [] });
  if (!istObjekt(profil)) return frieren({ ...basis, status: 'profil_fehlt', luecken: [], von_hand: [] });
  // Freiberufler: kein Gewerbebetrieb (§ 2 Abs. 1 GewStG, § 18 EStG) → keine Erklärung
  if (profil.beruf_art === 'freiberuf') return frieren({ ...basis, status: 'freiberuf', pflicht: { status: 'nein', grund: 'freiberuf', quelle: `§ 2 Abs. 1 GewStG, ${GEWSTG}__2.html` }, luecken: [], von_hand: [] });
  if (profil.beruf_art !== 'gewerbe') luecken.push('beruf_art');

  // Ausschlüsse (Angaben des Nutzers)
  if (a.einzelunternehmen === false) return frieren({ ...basis, status: 'ausgeschlossen', ausschluss: 'rechtsform', luecken: [], von_hand: [] });
  if (a.gemeinden === 'mehrere') return frieren({ ...basis, status: 'ausgeschlossen', ausschluss: 'mehrere_gemeinden', luecken: [], von_hand: [] });
  if (a.einzelunternehmen !== true) luecken.push('einzelunternehmen');
  if (a.gemeinden !== 'eine') luecken.push('gemeinden');

  // Gewinn aus der EÜR (§ 7 S. 1 GewStG: Gewinn nach dem EStG)
  let euer = null;
  try { euer = euerFuer(wirkungen, profil, jahr, opt); } catch (_) { euer = null; }
  const gewinnEuer = euer && Number.isSafeInteger(euer.gewinn_cent) ? euer.gewinn_cent : null;
  const euerFertig = !!euer && euer.status === 'ergebnis';
  if (gewinnEuer === null) luecken.push('gewinn');
  else if (!euerFertig) luecken.push('euer_unvollstaendig');
  // Abschreibungen aus dem Anlagenverzeichnis (Kern -37, GC-P19-02)
  const afaBekannt = Array.isArray(opt.abschreibungen);
  let gewinn = gewinnEuer;
  let afa = null;
  if (!afaBekannt) luecken.push('abschreibungen');
  else if (gewinnEuer !== null) {
    let erg = null;
    try { erg = euerErgaenzung(euer, anlagenverzeichnisFuer(opt.abschreibungen, jahr, { profil }), { einzelunternehmen: true }); } catch (_) { erg = null; }
    if (erg && Number.isSafeInteger(erg.gewinn_cent)) {
      gewinn = erg.gewinn_cent;
      afa = gewinnEuer - erg.gewinn_cent;
      const offen = [...new Set((erg.von_hand || []).map((x) => x.grund).filter((g) => AFA_BETRAG_OFFEN.includes(g)))].sort();
      if (offen.length) von_hand.push({ schluessel: 'abschreibungen', grund: 'abschreibungen_pruefen', betrag_cent: afa, gruende: offen });
    } else { gewinn = null; luecken.push('abschreibungen'); }
  }
  const gewinnSicher = euerFertig && afaBekannt;
  const kz = (euer && euer.kennzahlen) || {};

  // Hinzurechnungen § 8 Nr. 1
  const hz = istObjekt(a.hinzurechnungen) ? a.hinzurechnungen : {};
  const posten = [];
  const betraege = {};
  for (const h of GEWST_HINZURECHNUNGEN) {
    let anhalt = null;
    for (const k of h.euer_kz) { const v = kz[String(k)]; if (Number.isSafeInteger(v) && v !== 0) anhalt = (anhalt || 0) + v; }
    const b = hz[h.schluessel];
    const beantwortet = istCent(b);
    if (beantwortet) betraege[h.schluessel] = b; else luecken.push(`hinzurechnung_${h.schluessel}`);
    posten.push({ schluessel: h.schluessel, buchstabe: h.buchstabe, anteil: `${h.zaehler}/${h.nenner}`, betrag_cent: beantwortet ? b : null, anhalt_cent: anhalt, anhalt_kz: h.euer_kz.slice(), status: beantwortet ? 'angabe' : 'offen', quelle: h.quelle });
  }
  const hinz = Object.keys(betraege).length === GEWST_HINZURECHNUNGEN.length ? gewstHinzurechnung(betraege) : null;
  // Über 200.000 €: Cent-Rundung des Viertels steht nicht im Gesetz → von Hand prüfen
  if (hinz && hinz.ueber_freibetrag) von_hand.push({ schluessel: 'hinzurechnung', grund: 'hinzurechnung_ueber_freibetrag', betrag_cent: hinz.hinzurechnung_cent });

  // Kürzung § 9 Nr. 1 (Grundbesitz)
  let kuerzung = null;
  if (a.grundbesitz === 'nein') kuerzung = 0;
  else if (a.grundbesitz === 'ja') {
    if (istCent(a.kuerzung_grundbesitz_cent)) kuerzung = a.kuerzung_grundbesitz_cent;
    else luecken.push('kuerzung_grundbesitz');
  } else luecken.push('grundbesitz');

  // Weitere Hinzurechnungen/Kürzungen: Kontolux rechnet sie nicht
  if (a.weitere === 'ja') von_hand.push({ schluessel: 'weitere', grund: 'weitere_posten', betrag_cent: null });
  else if (a.weitere !== 'nein') luecken.push('weitere');

  // Gewerbeertrag (§ 7) und maßgebender Gewerbeertrag nach § 10a
  const rechenbar = gewinn !== null && afaBekannt && hinz !== null && kuerzung !== null && a.weitere === 'nein';
  let gewerbeertrag = null;
  if (rechenbar) { const x = add(gewinn, hinz.hinzurechnung_cent); gewerbeertrag = x === null ? null : add(x, -kuerzung); }
  const vv = a.verlustvortrag_cent;
  const vvBekannt = istCent(vv);
  if (!vvBekannt) luecken.push('verlustvortrag');
  let verlustabzug = null;
  let massgebend = null;
  let fehlbetrag_neu = null;
  if (gewerbeertrag !== null) {
    if (gewerbeertrag <= 0) {
      verlustabzug = 0; massgebend = gewerbeertrag;
      fehlbetrag_neu = vvBekannt ? add(vv, -gewerbeertrag) : null;
    } else if (vvBekannt) {
      verlustabzug = gewstVerlustabzug(gewerbeertrag, vv); massgebend = gewerbeertrag - verlustabzug; fehlbetrag_neu = vv - verlustabzug;
    }
  }
  const mb = massgebend !== null ? gewstMessbetrag(massgebend) : null;

  // Pflicht (§ 25 Abs. 1 GewStDV): Nr. 7 Aufforderung, Nr. 6 festgestellter Fehlbetrag, Nr. 1 Gewerbeertrag über 24.500 €.
  // Vorsichtige Lesart: „Gewerbeertrag“ = vor Verlustabzug und vor Abrundung (docs/roadmap-endspurt/24-gewst-rechtsfragen.md P2).
  const G = GEWST_WERTE.pflicht_grenze_cent.wert;
  let pflicht;
  if (a.aufforderung === true) pflicht = { status: 'ja', grund: 'aufforderung', quelle: `§ 25 Abs. 1 Nr. 7 GewStDV, ${GEWSTDV}` };
  else if (vvBekannt && vv > 0) pflicht = { status: 'ja', grund: 'fehlbetrag_festgestellt', quelle: `§ 25 Abs. 1 Nr. 6 GewStDV, ${GEWSTDV}` };
  else if (gewerbeertrag !== null && gewinnSicher) pflicht = gewerbeertrag > G ? { status: 'ja', grund: 'ueber_grenze', quelle: `§ 25 Abs. 1 Nr. 1 GewStDV, ${GEWSTDV}` } : { status: vvBekannt ? 'nein' : 'unklar', grund: vvBekannt ? 'unter_grenze' : 'verlustvortrag_offen', quelle: `§ 25 Abs. 1 GewStDV, ${GEWSTDV}` };
  // Ohne alle Angaben: sicher „ja“, wenn schon Gewinn minus bekannte Kürzung über der Grenze liegt (Hinzurechnungen erhöhen nur); weitere Posten können kürzen
  else if (gewinn !== null && gewinnSicher && kuerzung !== null && a.weitere === 'nein' && gewinn - kuerzung > G) pflicht = { status: 'ja', grund: 'ueber_grenze', quelle: `§ 25 Abs. 1 Nr. 1 GewStDV, ${GEWSTDV}` };
  else pflicht = { status: 'unklar', grund: 'angaben_fehlen', quelle: `§ 25 Abs. 1 GewStDV, ${GEWSTDV}` };
  // Beruf unbekannt: es kann ein Freiberufler sein (dann nie Gewerbesteuer, auch § 25 Abs. 1 Nr. 7 gilt nur für gewerbesteuerpflichtige Unternehmen)
  if (profil.beruf_art !== 'gewerbe') pflicht = { status: 'unklar', grund: 'beruf_art', quelle: pflicht.quelle };

  // Gewerbesteuer nur mit eigenem Hebesatz (§ 16 GewStG; Gemeinde setzt fest). Schätzung, abgerundet auf Cent.
  const hs = a.hebesatz_prozent;
  const hebesatzMin = gewstHebesatzMin(jahr);
  const hebesatzOk = Number.isSafeInteger(hs) && hs >= hebesatzMin && hs <= 2000;
  const gewerbesteuer = mb && hebesatzOk ? { hebesatz_prozent: hs, betrag_cent: Math.floor((mb.messbetrag_cent * hs) / 100), art: 'schaetzung', quelle: `§ 16 Abs. 1 GewStG, ${GEWSTG}__16.html` } : null;
  const hebesatz_fehler = hs !== undefined && hs !== null && !hebesatzOk;

  const zeilenDa = !!tabelle && istObjekt(tabelle.zeilen);
  if (!zeilenDa) luecken.push('vordruck_fehlt');
  const nurVordruck = luecken.length === 1 && luecken[0] === 'vordruck_fehlt' && von_hand.length === 0;
  const status = luecken.length === 0 && von_hand.length === 0 ? 'fertig' : nurVordruck ? 'vordruck_fehlt' : 'luecken';

  // Zeilennummern nur aus einer amtlichen Tabelle
  const zeile = (s) => (zeilenDa && istObjekt(tabelle.zeilen[s]) ? tabelle.zeilen[s] : null);
  for (const p of posten) p.zeile = zeile(p.schluessel);

  return frieren({
    ...basis,
    status,
    pflicht,
    rechnung: {
      gewinn_cent: gewinn,
      gewinn_euer_cent: gewinnEuer,
      abschreibungen_cent: afa,
      gewinn_status: euer ? euer.gewinn_status : null,
      gewinn_zeile: zeile('gewinn'),
      hinzurechnung_summe_cent: hinz ? hinz.summe_anteile_cent : null,
      hinzurechnung_cent: hinz ? hinz.hinzurechnung_cent : null,
      kuerzung_cent: kuerzung,
      gewerbeertrag_cent: gewerbeertrag,
      verlustvortrag_cent: vvBekannt ? vv : null,
      verlustabzug_cent: verlustabzug,
      massgebend_cent: massgebend,
      fehlbetrag_verbleibend_cent: fehlbetrag_neu,
      abgerundet_cent: mb ? mb.abgerundet_cent : null,
      freibetrag_cent: mb ? mb.freibetrag_cent : null,
      nach_freibetrag_cent: mb ? mb.nach_freibetrag_cent : null,
      messbetrag_cent: mb ? mb.messbetrag_cent : null,
    },
    posten,
    gewerbesteuer,
    hebesatz_fehler,
    hebesatz_min_prozent: hebesatzMin,
    euer_ausgeschlossene: euer ? euer.ausgeschlossene.length : 0,
    luecken: [...new Set(luecken)],
    von_hand,
    werte: GEWST_WERTE,
  });
}
