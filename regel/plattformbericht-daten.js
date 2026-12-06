// regel/plattformbericht-daten.js: Stufe 3, B9: gemeinsame Bausteine der Aktionen von POST /plattformbericht (Pfade, Tagesindex mit Fortsetzungsdokumenten, Festschreibung eines Tages,
// Tagesbewegung, Protokoll, Auszahlungen). Alle Funktionen sind rein oder lesen nur über die übergebene Firestore-Schicht; sie schreiben nie selbst (die Aktionen sammeln Schreibvorgänge
// und senden EINEN :commit). Wahrheit: Datenvertrag Version 5, Abschnitte 7.3, 10.1 bis 10.4. Keine Beträge in Logs und Audit.
import { schreibe, vorbedingungAus, kodiereFelder, vollerName, zeitstempel } from './firestore.js';
import { listeAlle, istObjekt } from './gemeinsam.js';
import { ersteFestePeriode } from './erstattung-korrektur.js';
import { PROFILE_UNGEPRUEFT as PROFILE_V6, PROFIL_UNGEPRUEFT_NACH_ID as PROFIL_V6_NACH_ID } from './plattformbericht-profile-etsy-daten.js'; // Zweig etsy (Vertrag v9): v6-Profile + Etsy

export const INDEX_MAX_JE_DOKUMENT = 8000; // Vertrag 10.3: ab 8.000 Einträgen am Tag ein Fortsetzungsdokument (_2, _3, ...)
export const COMMIT_SCHREIBVORGAENGE_MAX = 100; // Vertrag 11: Vertragsgrenze je Commit
export const PLATTFORM_NAMEN = Object.freeze({ stripe: 'Stripe', paypal: 'PayPal', ...Object.fromEntries(Object.entries(PROFILE_V6).map(([p, d]) => [p, d.anzeige])) }); // Version 6: plus die fünf Profile aus den Daten (Abschnitt 4.9)
const SPERRENDE = ['festgeschrieben', 'sperre_laeuft'];
const FORTSETZUNG_ERSTE_LESUNG = 5; // Basisdokument plus _2 bis _5 in der ersten Lesung

export const PF = {
  config: 'config/features',
  profil: (uid) => `users/${uid}/steuerprofil/aktuell`,
  settings: (uid) => `users/${uid}/profil/settings`,
  status: (uid, plattform) => `users/${uid}/plattformbericht_status/${plattform}`,
  konto: (uid) => `users/${uid}/plattformbericht_status/_konto`,
  // P5b, Gegenlesung BQ Muss 3: Merker „dieser Beleg deckt eine Berichtszeile“ (je Beleg höchstens eine Zeile, über Importe und Tage). Liegt bei den Einstellungen des Bericht-Imports
  // (Eigentümer liest, nur der Worker schreibt, geht mit Kontolöschung und Archiv wie plattformbericht_status); keine Buchungsunterlage.
  zuordnung: (uid, belegId) => `users/${uid}/plattformbericht_status/zuordnung_${belegId}`,
  protokoll: (uid, id) => `users/${uid}/plattformimporte/${id}`,
  paket: (uid, id) => `users/${uid}/plattformpakete/${id}`,
  index: (uid, plattform, konto_ref, tag, n = 1) => `users/${uid}/plattformtage/${plattform}_${konto_ref}_${tag}${n > 1 ? `_${n}` : ''}`,
  beleg: (uid, id) => `users/${uid}/dokumente/${id}`,
  tagesdaten: (uid, tag) => `users/${uid}/tagesdaten/${tag}`,
  tagesbuchung: (uid, belegId) => `users/${uid}/tagesbuchungen/tb_${belegId}`,
  auszahlung: (uid, plattform, hash24) => `users/${uid}/plattformauszahlungen/${plattform}_${hash24}`,
  bank: (uid, plattform, konto_ref, fingerabdruck) => `users/${uid}/plattformbank/${plattform}_${konto_ref}_${fingerabdruck}`,
  festschreibungen: (uid) => `users/${uid}/festschreibung`,
};

// ── Tagesindex (Vertrag 10.3) mit Fortsetzungsdokumenten ───────────────────────────────────────────────────────────────────────────────────────
// Liest das Basisdokument und _2 bis _5 in EINER Anfrage (batchGet); steht das letzte vor, folgen weitere Fünferblöcke. Ergebnis:
// { dokumente: [{ n, pfad, daten, updateTime }], zeilen (z16 -> 'p:s', zusammengeführt), ort (z16 -> n), pakete (Liste des Basisdokuments), pakete_anzahl, zurueckgezogen_pakete }.
export function indexPfade(uid, plattform, konto_ref, tag, von = 1, bis = FORTSETZUNG_ERSTE_LESUNG) {
  const l = []; for (let n = von; n <= bis; n++) l.push(PF.index(uid, plattform, konto_ref, tag, n)); return l;
}
export function indexZusammen(uid, plattform, konto_ref, tag, docs) {
  const dokumente = [];
  for (let n = 1; ; n++) {
    const pfad = PF.index(uid, plattform, konto_ref, tag, n);
    if (!docs.has(pfad)) break;
    const d = docs.get(pfad);
    if (!d && n > 1) break;
    dokumente.push({ n, pfad, daten: d && istObjekt(d.daten) ? d.daten : null, updateTime: d ? d.updateTime : null, vorhanden: Boolean(d) });
  }
  const zeilen = {}; const ort = {};
  for (const d of dokumente) {
    const z = d.daten && istObjekt(d.daten.zeilen) ? d.daten.zeilen : {};
    for (const [k, v] of Object.entries(z)) if (!(k in zeilen)) { zeilen[k] = v; ort[k] = d.n; }
  }
  const basis = dokumente[0] && dokumente[0].daten ? dokumente[0].daten : {};
  const pakete = Array.isArray(basis.pakete) ? basis.pakete.filter(istObjekt) : [];
  return { dokumente, zeilen, ort, pakete, pakete_anzahl: pakete.length, zurueckgezogen_pakete: Array.isArray(basis.zurueckgezogen_pakete) ? basis.zurueckgezogen_pakete : [] };
}
export async function indexLesen(fs, uid, plattform, konto_ref, tag, vorab = null) {
  const docs = vorab || await fs.batchGet(indexPfade(uid, plattform, konto_ref, tag));
  let bis = FORTSETZUNG_ERSTE_LESUNG;
  while (docs.get(PF.index(uid, plattform, konto_ref, tag, bis))) {
    const mehr = await fs.batchGet(indexPfade(uid, plattform, konto_ref, tag, bis + 1, bis + FORTSETZUNG_ERSTE_LESUNG));
    for (const [k, v] of mehr) docs.set(k, v);
    bis += FORTSETZUNG_ERSTE_LESUNG;
    if (bis > 200) break; // 200 Dokumente = 1,6 Mio. Einträge an einem Tag: nie
  }
  return indexZusammen(uid, plattform, konto_ref, tag, docs);
}
/**
 * Schreibvorgänge für den Index nach einem Aufruf. neueEintraege: z16 -> 'p:s' (Plan, auch erneut geplante Zeilen), neuePakete: anzuhängende Paketeinträge, entfernen: z16 (zurueckziehen),
 * zurueckgezogenPakete: IDs. Bestehende Einträge bleiben in ihrem Dokument, neue kommen ins letzte Dokument mit Platz, sonst entsteht das nächste. Vorbedingung updateTime (Neuanlage exists=false).
 */
export function indexSchreiben({ ix, uid, plattform, konto_ref, tag, neueEintraege = {}, neuePakete = [], entfernen = [], zurueckgezogenPakete = [], zeit }) {
  const kopie = ix.dokumente.map((d) => ({ ...d, zeilen: { ...(d.daten && istObjekt(d.daten.zeilen) ? d.daten.zeilen : {}) }, geaendert: false }));
  if (!kopie.length) kopie.push({ n: 1, pfad: PF.index(uid, plattform, konto_ref, tag, 1), daten: null, updateTime: null, vorhanden: false, zeilen: {}, geaendert: true });
  const dok = (n) => kopie.find((d) => d.n === n);
  for (const k of entfernen) { const n = ix.ort[k]; if (n && dok(n) && k in dok(n).zeilen) { delete dok(n).zeilen[k]; dok(n).geaendert = true; } }
  for (const [k, v] of Object.entries(neueEintraege)) {
    let n = ix.ort[k];
    if (!n) {
      let ziel = [...kopie].reverse().find((d) => Object.keys(d.zeilen).length < INDEX_MAX_JE_DOKUMENT);
      if (!ziel) { ziel = { n: kopie.length + 1, pfad: PF.index(uid, plattform, konto_ref, tag, kopie.length + 1), daten: null, updateTime: null, vorhanden: false, zeilen: {}, geaendert: true }; kopie.push(ziel); }
      n = ziel.n;
    }
    const d = dok(n); d.zeilen[k] = v; d.geaendert = true;
  }
  const basis = kopie[0];
  const pakete = [...ix.pakete, ...neuePakete];
  const zg = [...new Set([...ix.zurueckgezogen_pakete, ...zurueckgezogenPakete])];
  if (neuePakete.length || zurueckgezogenPakete.length) basis.geaendert = true;
  const writes = [];
  for (const d of kopie) {
    if (!d.geaendert) continue;
    const fest = { plattform, konto_ref, tag, zeilen: d.zeilen, geaendert_am: zeitstempel(zeit) };
    const daten = d.n === 1 ? { ...fest, pakete, zurueckgezogen_pakete: zg } : fest;
    writes.push(schreibe.setzen(d.pfad, daten, vorbedingungAus(d.vorhanden ? { updateTime: d.updateTime } : null)));
  }
  return writes;
}

// ── Festschreibung eines Tages (Vertrag 7.3 "Festgeschriebener Tag") ────────────────────────────────────────────────────────────────────────
const quartal = (monat) => Math.ceil(monat / 3);
// Liegt der Tag im Zeitraum dieser Festschreibung? (ust-JJJJ-Qn, ust-JJJJ-MM, euer-JJJJ-MM; kasse-Tage sind keine Berichtszeiträume)
export function periodeEnthaeltTag(id, tag) {
  let m = /^ust-(\d{4})-Q([1-4])$/.exec(id);
  if (m) return tag.slice(0, 4) === m[1] && quartal(Number(tag.slice(5, 7))) === Number(m[2]);
  m = /^(?:ust|euer)-(\d{4})-(0[1-9]|1[0-2])$/.exec(id);
  return Boolean(m) && tag.slice(0, 7) === `${m[1]}-${m[2]}`;
}
export async function festPeriodenLesen(fs, uid) {
  const l = await listeAlle(fs, PF.festschreibungen(uid));
  return l.dokumente.filter((d) => SPERRENDE.includes(d.daten && d.daten.status)).map((d) => String(d.pfad).split('/').pop());
}
export function festschreibungFuerTag(festPerioden, tag) {
  const treffer = festPerioden.filter((id) => periodeEnthaeltTag(id, tag));
  return { festgeschrieben: treffer.length > 0, zeitraum: treffer.length ? ersteFestePeriode(treffer) : null };
}

// ── Tagesbewegung (Vertrag 7.3 Nr. 4, S10) ────────────────────────────────────────────────────────────────────────────────────────────────
// Wie buchTagesBewegung (worker.js): ein Inkrement auf tagesdaten/{tag}.einnahmen bzw. profil/settings.ausgabe_<tag> (Feldnamen unverändert, wie im Altweg), dazu je Beleg ein Dokument
// tagesbuchungen/tb_<beleg_id> mit exists=false (eine Wiederholung scheitert an der Vorbedingung, statt doppelt zu erhöhen). Beträge in Euro (Gleitkomma wie der Altweg).
// Feldnamen mit Datum (ausgabe_2026-10-12) sind keine einfachen Firestore-Feldpfade: ohne Backticks lehnt Firestore den ganzen commit mit INVALID_ARGUMENT ab.
const pfadName = (n) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : `\`${n}\``);
const inkrement = (pfad, felder, maske, feld, euro) => ({
  update: { name: vollerName(pfad), fields: kodiereFelder(felder) },
  updateMask: { fieldPaths: maske.map(pfadName) },
  updateTransforms: [{ fieldPath: pfadName(feld), increment: { doubleValue: euro } }],
});
const text = (s) => (typeof s === 'string' ? s : '');
/**
 * eintraege: [{ beleg_id, richtung: 'einnahme'|'ausgabe', cent (mit Vorzeichen), beschreibung }]. tagesdatenDok und settingsDok: gelesene Dokumente (für die vorhandene Beschreibung) oder null.
 * Ergebnis: Schreibvorgänge; der Tag ist der Berichtstag.
 */
export function tagesbewegungSchreiben({ uid, tag, eintraege, tagesdatenDok, settingsDok, beschreibung }) {
  const writes = [];
  const einnahmen = eintraege.filter((e) => e.richtung === 'einnahme').reduce((s, e) => s + e.cent, 0);
  const ausgaben = eintraege.filter((e) => e.richtung === 'ausgabe').reduce((s, e) => s + e.cent, 0);
  const td = tagesdatenDok && istObjekt(tagesdatenDok.daten) ? tagesdatenDok.daten : {};
  const st = settingsDok && istObjekt(settingsDok.daten) ? settingsDok.daten : {};
  // BI N4: eine negative Bewegung (Rückzug) darf die Tagessumme nie unter 0 drücken (die Regeln lassen sonst keinen Client-Zuwachs dieses Tages mehr zu, betragStrengOk): höchstens bis 0 abziehen, wie weicheLoeschung
  const gekappt = (euro, aktuell) => (euro < 0 ? Math.max(euro, 0 - (Number.isFinite(aktuell) && aktuell > 0 ? Math.round(aktuell * 100) / 100 : 0)) : euro);
  const einEuro = gekappt(einnahmen / 100, td.einnahmen);
  const ausEuro = gekappt(ausgaben / 100, st[`ausgabe_${tag}`]);
  if (einnahmen !== 0 && einEuro !== 0) {
    const hat = text(td.beschreibung).trim() !== '';
    writes.push(inkrement(PF.tagesdaten(uid, tag), hat ? { datum: tag } : { datum: tag, beschreibung }, hat ? ['datum'] : ['datum', 'beschreibung'], 'einnahmen', einEuro));
  }
  if (ausgaben !== 0 && ausEuro !== 0) {
    const bKey = `ausgabe_beschreibung_${tag}`;
    const hat = text(st[bKey]).trim() !== '';
    writes.push(inkrement(PF.settings(uid), hat ? {} : { [bKey]: beschreibung }, hat ? [] : [bKey], `ausgabe_${tag}`, ausEuro));
  }
  for (const e of eintraege) {
    writes.push(schreibe.anlegen(PF.tagesbuchung(uid, e.beleg_id), { richtung: e.richtung, betrag: e.cent / 100, beschreibung: e.beschreibung || '', datum: tag }));
  }
  return writes;
}

// ── Protokoll plattformimporte/{import_id} (Vertrag 10.1) ──────────────────────────────────────────────────────────────────────────────────
const mengeMit = (alt, neu) => [...new Set([...(Array.isArray(alt) ? alt : []), ...neu])];
const sortiert = (l) => [...l].sort();
export function protokollStatus(p) {
  const abgedeckt = (p.tage_erwartet || []).every((t) => (p.tage_gebucht || []).includes(t) || (p.tage_ausgenommen || []).includes(t));
  const alleZurueck = (p.tage_erwartet || []).length > 0 && (p.tage_erwartet || []).every((t) => (p.tage_zurueckgezogen || []).includes(t));
  if (alleZurueck) return 'zurueckgezogen';
  return abgedeckt && !(p.offene_rueckbuchungen || []).length ? 'gebucht' : 'teilweise';
}
const addiere = (alt, neu) => { const m = { ...(istObjekt(alt) ? alt : {}) }; for (const [k, v] of Object.entries(neu)) m[k] = (Number.isSafeInteger(m[k]) ? m[k] : 0) + v; return m; };
const addiereSummen = (alt, neu) => {
  const m = { ...(istObjekt(alt) ? alt : {}) };
  for (const [k, v] of Object.entries(neu)) { const a = istObjekt(m[k]) ? m[k] : { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 }; m[k] = { n: a.n + v.n, brutto_cent: a.brutto_cent + v.brutto_cent, gebuehr_cent: a.gebuehr_cent + v.gebuehr_cent, netto_cent: a.netto_cent + v.netto_cent }; }
  return m;
};
/**
 * Neues Protokoll bzw. Fortschreibung nach einem gebuchten Tag. alt: gelesenes Protokoll (daten) oder null. a: bereinigte Anfrage. plan: Plan des Tages. neuBelege/neuPakete: IDs.
 * tagGebucht: der Tag zählt für den Status (keine wartende Zeile). ausgenommen: der Tag wurde bewusst nicht gebucht (nur bei festgeschriebenem Zeitraum).
 */
export function protokollFortschreiben({ alt, a, uid, importIdWert, plan, zeilenNeu, neuBelege, neuPakete, tagGebucht, ausgenommen, zeit, nachgefiltert, original, ungeprueftHinweisVersion, entscheidung = null }) {
  const p0 = istObjekt(alt) ? alt : {};
  // B15 S4: ein Tag zählt erst als gebucht, wenn alle Teile (a.teile) fertig sind; ein Teil ist fertig, wenn keine Zeile auf eine Bestätigung wartet. Nach einem Rückzug beginnt die Zählung neu; ein neu gebuchter Tag verlässt tage_zurueckgezogen.
  const teileMap = { ...(istObjekt(p0.teile_gebucht) ? p0.teile_gebucht : {}) };
  // Gegenlesung BQ Soll 1: eine Entscheidung je Zeile (P5b) ist kein Teil des Tages; sie ändert weder teile_gebucht noch tage_gebucht
  const zaehlt = tagGebucht && !ausgenommen && !entscheidung;
  if (zaehlt) teileMap[a.tag] = [...new Set([...(Array.isArray(teileMap[a.tag]) ? teileMap[a.tag] : []), Number.isInteger(a.teil) ? a.teil : 1])].sort((x, y) => x - y);
  const tageFertig = zaehlt && (Number.isInteger(a.teile) ? a.teile : 1) <= (teileMap[a.tag] || []).length;
  const v6 = Object.hasOwn(PROFIL_V6_NACH_ID, a.profil_id) ? PROFIL_V6_NACH_ID[a.profil_id] : null; // ungeprüftes Profil der Version 6
  const summen = {}; const klassen = {};
  for (const z of zeilenNeu) {
    const k = `${z.art}|${z.waehrung}`;
    const s = (summen[k] ||= { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 });
    s.n += 1; s.brutto_cent += z.brutto_cent; s.gebuehr_cent += z.gebuehr_cent; s.netto_cent += z.netto_cent;
    klassen[z.klasse] = (klassen[z.klasse] || 0) + 1;
  }
  const regeln = new Map((Array.isArray(p0.regeln_angewandt) ? p0.regeln_angewandt : []).map((r) => [r.regel_id, { ...r }]));
  for (const r of plan.regeln_angewandt || []) { const x = regeln.get(r.regel_id) || { regel_id: r.regel_id, ziel: r.ziel, anzahl: 0, summe_netto_cent: 0 }; x.anzahl += r.anzahl; x.summe_netto_cent += r.summe_netto_cent; regeln.set(r.regel_id, x); }
  const abweichungen = mengeMit(p0.abweichungen, (plan.pruefen || []).map((x) => x.code));
  const b = a.bestaetigungen || {};
  const bestaetigungen = { ...(istObjekt(p0.bestaetigungen) ? p0.bestaetigungen : {}) };
  if (b.gebuehr_steuerart) bestaetigungen.gebuehr_steuerart = { wert: b.gebuehr_steuerart.wert, hinweis_version: b.gebuehr_steuerart.hinweis_version, am: zeit };
  if (b.einnahme_satz) bestaetigungen.einnahme_satz = { wert: b.einnahme_satz.wert, text_version: b.einnahme_satz.text_version, am: zeit }; // Vertrag v8: zuletzt gegebene Antwort auf die Satzfrage (je Beleg steht sie in der Klärungsmarke)
  if (b.einnahme_fehlt === true) bestaetigungen.einnahme_fehlt = true;
  if (b.erstattung_tag === true) bestaetigungen.erstattung_tag = true;
  if (Array.isArray(b.rueckbuchungen) && b.rueckbuchungen.length) bestaetigungen.rueckbuchungen = b.rueckbuchungen.map((r) => ({ z: r.z, bestritten: r.bestritten }));
  const offeneAlt = Array.isArray(p0.offene_rueckbuchungen) ? p0.offene_rueckbuchungen : [];
  const offene = sortiert(mengeMit(offeneAlt, plan.offene_rueckbuchungen || []));
  const p = {
    plattform: a.plattform, konto_ref: a.konto_ref, profil_id: a.profil_id, profil_version: a.profil_version, vertrag_version: v6 ? 6 : 5,
    // Version 6 (Abschnitt 10.1): nur bei einem ungeprüften Profil Prüfstufe, Kopfherkunft und die bestätigte Fassung des Hinweises; Stripe und PayPal tragen nichts davon (v5 byte-gleich)
    ...(v6 ? { pruefstufe: v6.pruefstufe, kopf_quelle: v6.kopf_quelle, ungeprueft_hinweis_version: ungeprueftHinweisVersion } : {}),
    datei_sha256: a.datei_sha256, dateigroesse: a.datei_groesse,
    zeilen_anzahl: addiere(p0.zeilen_anzahl, klassen), zeitraum: a.zeitraum || p0.zeitraum, summen: addiereSummen(p0.summen, summen), abweichungen: sortiert(abweichungen),
    bestaetigungen, regeln_angewandt: sortiert([...regeln.values()].map((r) => JSON.stringify(r))).map((t) => JSON.parse(t)),
    ...(a.zeitzone_datei ? { zeitzone_datei: a.zeitzone_datei } : {}),
    original_archiv: original.modus, original_sha256: original.original_sha256,
    ...(original.modus === 'kontolux' ? { archiv_sha256: original.archiv_sha256, archiv_pfad: original.archiv_pfad } : { original_archiv_bestaetigt_am: p0.original_archiv_bestaetigt_am || zeit }),
    tage_erwartet: sortiert(a.tage_erwartet), tage_gebucht: sortiert(mengeMit(p0.tage_gebucht, tageFertig && !ausgenommen ? [a.tag] : [])),
    tage_ausgenommen: sortiert(mengeMit(p0.tage_ausgenommen, ausgenommen ? [a.tag] : [])), tage_zurueckgezogen: (Array.isArray(p0.tage_zurueckgezogen) ? p0.tage_zurueckgezogen : []).filter((t) => !((tageFertig || neuPakete.length > 0) && !ausgenommen && t === a.tag)), teile_gebucht: teileMap,
    nachtraege: Array.isArray(p0.nachtraege) ? p0.nachtraege : [], offene_rueckbuchungen: offene,
    paket_ids: mengeMit(p0.paket_ids, neuPakete), beleg_ids: mengeMit(p0.beleg_ids, neuBelege),
    spalten: a.spalten, zusatz_version: a.zusatz_version, werte_nachgefiltert: (Number.isSafeInteger(p0.werte_nachgefiltert) ? p0.werte_nachgefiltert : 0) + nachgefiltert,
    app_version: a.app_version, kern_version: a.kern_version,
    erstellt_am: p0.erstellt_am || zeitstempel(zeit), aktualisiert_am: zeitstempel(zeit),
  };
  // Klärungsweg P5b (Vertrag v7): Entscheidungen je Zeile und bewusst ausgenommene Zeilen bleiben bei jedem späteren Aufruf erhalten; ohne sie (v6) kein neues Feld
  if (istObjekt(p0.entscheidungen) || entscheidung) { p.entscheidungen = { ...(istObjekt(p0.entscheidungen) ? p0.entscheidungen : {}), ...(entscheidung ? { [entscheidung.z16]: entscheidung.wert } : {}) }; for (const k16 of (entscheidung && entscheidung.entfernen) || []) if (k16 !== (entscheidung && entscheidung.z16) || entscheidung.wert === null) delete p.entscheidungen[k16]; } // PHASE2-L2 Punkt 3: wert null = Einzelrücknahme (Eintrag entfernt)
  if (Array.isArray(p0.zeilen_ausgenommen)) p.zeilen_ausgenommen = p0.zeilen_ausgenommen;
  // Nachlesung BS (Auftrag 3): Zeilen der Datei, die die App nicht lesen konnte; gilt für die Datei, der erste Wert bleibt (nur mit bericht_zeilen_entscheiden gesendet)
  if (istObjekt(p0.zeilen_nicht_gelesen)) p.zeilen_nicht_gelesen = p0.zeilen_nicht_gelesen;
  else if (istObjekt(a.lokal_nicht_gelesen)) p.zeilen_nicht_gelesen = { anzahl: a.lokal_nicht_gelesen.anzahl, zeilen: a.lokal_nicht_gelesen.zeilen.map((x) => ({ zeile_nr: x.zeile_nr, code: x.code })) };
  p.status = protokollStatus(p);
  return p;
}

// ── Auszahlungen (Vertrag 10.4) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function auszahlungsStatus({ waehrung, differenz, hatBank, alt }) {
  if (waehrung && waehrung !== 'EUR') return 'fremdwaehrung';
  if (differenz !== null && differenz !== 0) return 'differenz';
  return hatBank && alt === 'bank_zugeordnet' ? 'bank_zugeordnet' : 'bank_offen';
}
