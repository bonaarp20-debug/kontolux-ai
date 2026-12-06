// regel/awin-normal.js: AWIN-Anbindung für Affiliates (Publisher), Zweig awin, 06.12.2026. Entwurf: App-Repo docs/roadmap-endspurt/15-awin-entwurf.md.
// Rein (kein Netz, kein Speicher): wandelt Antworten der AWIN-API in die wenigen Felder um, die Kontolux speichert. Alles andere wird verworfen.
// Datenschutz (Positivliste): aus einer Transaktion bleiben nur Kennung, Status, Provision (Cent, Währung), Transaktions- und Bestätigungstag, Bezahlt-Kennzeichen,
// Zahlungskennung und die Kennung des Partnerprogramms (advertiserId). NIE gespeichert: clickRef*, ipHash, customerCountry, orderRef, url, publisherUrl, voucherCode,
// basketProducts, customParameters, saleAmount, declineReason, amendReason, Gerätedaten, Namen. Grund: Das sind Daten über Endkunden oder Klicks, für die Buchhaltung unnötig.
// Quellen der Feldnamen: success.awin.com „Publisher API GET transactions list“ (Beispielantwort) und help.awin.com/apidocs/returns-a-list-of-transactions-for-a-given-publisher
// (Statuswerte pending, approved, declined, deleted); Zahlungen: help.awin.com/apidocs/list-payments (paymentId, amount{amount,currency}, processingDate, periodEnd, paymentMethod).

export const STATUS_WERTE = Object.freeze(['pending', 'approved', 'declined', 'deleted']);
const STATUS_KURZ = Object.freeze({ pending: 'p', approved: 'a', declined: 'd', deleted: 'x' });
const TAG_MUSTER = /^\d{4}-\d{2}-\d{2}$/;
const ID_MUSTER = /^[0-9]{1,20}$/;
const WAEHRUNG_MUSTER = /^[A-Z]{3}$/;
// Felder, die eine normalisierte Transaktion haben darf (Datenschutz-Test prüft genau diese Liste)
export const TRANSAKTION_FELDER = Object.freeze(['id', 's', 'c', 'w', 't', 'v', 'bz', 'z', 'a']);
export const ZAHLUNG_FELDER = Object.freeze(['id', 'cent', 'w', 'tag', 'ende', 'methode']);

// Betrag (Zahl oder Dezimaltext, z. B. 12.5, "125.50", "-3.10") -> ganze Cent, kaufmännisch gerundet ab der dritten Stelle; sonst null
export function centAus(wert) {
  let text;
  if (typeof wert === 'number') { if (!Number.isFinite(wert) || Math.abs(wert) > 1e11) return null; text = wert.toFixed(6); }
  else if (typeof wert === 'string') text = wert.trim();
  else return null;
  const m = /^(-?)(\d{1,12})(?:\.(\d{1,12}))?$/.exec(text);
  if (!m) return null;
  const nachkomma = (m[3] || '').padEnd(3, '0');
  let cent = Number(m[2]) * 100 + Number(nachkomma.slice(0, 2));
  if (Number(nachkomma[2]) >= 5) cent += 1;
  if (!Number.isSafeInteger(cent)) return null;
  return m[1] === '-' && cent !== 0 ? -cent : cent;
}

// ISO-Zeit oder Datum (AWIN liefert z. B. "2017-02-20T11:22:00" oder mit Zone) -> YYYY-MM-DD (Datumsteil, wie geliefert; die Anfrage nennt timezone=Europe/Berlin)
export function tagAus(wert) {
  if (typeof wert !== 'string') return null;
  const t = wert.slice(0, 10);
  return TAG_MUSTER.test(t) ? t : null;
}

function idAus(wert) {
  const s = typeof wert === 'number' && Number.isSafeInteger(wert) ? String(wert) : typeof wert === 'string' ? wert.trim() : '';
  return ID_MUSTER.test(s) ? s : null;
}

function geld(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const cent = centAus(obj.amount);
  const w = typeof obj.currency === 'string' ? obj.currency.trim().toUpperCase() : '';
  if (cent === null || !WAEHRUNG_MUSTER.test(w)) return null;
  return { cent, w };
}

// Eine Transaktion -> { ok, t } mit t = { id, s, c, w, t, v, bz, z, a } oder { ok: false, grund }.
// Fail-closed: fehlt Kennung, Status, Provision oder Tag, wird die Zeile nicht übernommen (sie zählt als „unlesbar“).
export function transaktionNormalisieren(roh) {
  if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return { ok: false, grund: 'form' };
  const id = idAus(roh.id);
  if (!id) return { ok: false, grund: 'id' };
  const status = typeof roh.commissionStatus === 'string' ? roh.commissionStatus.trim().toLowerCase() : '';
  if (!STATUS_WERTE.includes(status)) return { ok: false, grund: 'status' };
  const prov = geld(roh.commissionAmount);
  if (!prov) return { ok: false, grund: 'betrag' };
  const t = tagAus(roh.transactionDate);
  if (!t) return { ok: false, grund: 'datum' };
  const v = tagAus(roh.validationDate);
  const bezahlt = roh.paidToPublisher === true;
  const zahlung = idAus(roh.paymentId);
  return {
    ok: true,
    t: {
      id,
      s: STATUS_KURZ[status],
      c: prov.cent,
      w: prov.w,
      t,
      v: v || null,
      bz: bezahlt,
      z: zahlung && zahlung !== '0' ? zahlung : null,
      a: idAus(roh.advertiserId),
    },
  };
}

// Antwort der Transaktionsliste (Array) -> { transaktionen, unlesbar }. Kein Array: null (unbekannte Antwortform, fail-closed beim Aufrufer)
export function transaktionenNormalisieren(antwort) {
  if (!Array.isArray(antwort)) return null;
  const transaktionen = [];
  let unlesbar = 0;
  for (const roh of antwort) {
    const r = transaktionNormalisieren(roh);
    if (r.ok) transaktionen.push(r.t); else unlesbar++;
  }
  return { transaktionen, unlesbar };
}

// Eine Zahlung (Our API, PublisherPayment) -> { id, cent, w, tag, ende, methode } oder null
export function zahlungNormalisieren(roh) {
  if (!roh || typeof roh !== 'object') return null;
  const id = idAus(roh.paymentId);
  const betrag = geld(roh.amount);
  const tag = tagAus(roh.processingDate);
  if (!id || !betrag || !tag) return null;
  const ende = tagAus(roh.periodEnd);
  // Unbekannte Zahlungsart ist kein Fehler (Doku: „MUST treat an unrecognised value as a non-fatal case“); gespeichert wird nur ein kurzer Code
  const methode = typeof roh.paymentMethod === 'string' && /^[A-Z0-9_]{2,30}$/.test(roh.paymentMethod) ? roh.paymentMethod : 'UNBEKANNT';
  return { id, cent: betrag.cent, w: betrag.w, tag, ende: ende || null, methode };
}

export function zahlungenNormalisieren(antwort) {
  if (!antwort || typeof antwort !== 'object' || !Array.isArray(antwort.results)) return null;
  return antwort.results.map(zahlungNormalisieren).filter(Boolean);
}

// Kontenliste (GET /accounts): nur Publisher-Konten, nur Kennung und Name (Name nur zur Auswahl in der Antwort, nie gespeichert).
// Die genaue Antwortform ist in der Doku nicht als Beispiel belegt (nur Feldtabelle accountId, accountName, accountType, userRole): akzeptiert { accounts: [...] } oder ein Array.
export function kontenNormalisieren(antwort) {
  const liste = Array.isArray(antwort) ? antwort : antwort && Array.isArray(antwort.accounts) ? antwort.accounts : null;
  if (!liste) return null;
  const aus = [];
  for (const k of liste) {
    if (!k || typeof k !== 'object') continue;
    const id = idAus(k.accountId);
    const typ = typeof k.accountType === 'string' ? k.accountType.trim().toLowerCase() : '';
    if (!id || typ !== 'publisher') continue;
    const name = typeof k.accountName === 'string' ? k.accountName.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80) : '';
    const rolle = typeof k.userRole === 'string' ? k.userRole.replace(/[^A-Za-z _-]/g, '').slice(0, 40) : null;
    if (!aus.some((x) => x.id === id)) aus.push({ id, name, rolle });
  }
  return aus;
}
