// regel/archiv.js: Sammlungen der Regelbesteuerung im Archiv, Löschlauf, Speicher-Umzug und Export (BP-13; w0-bericht.md Abschnitt 9,
// rechtstexte-entwurf-bericht.md A16).
// Neue Sammlungen unter users/{uid}: steuerprofil (mit Unterkollektion verlauf), festschreibung, audit_v2, migration, rechnungsnummern und die
// Unterkollektion dokumente/{id}/versionen. Unterkollektionen löscht Firestore NICHT mit dem Elterndokument: ohne eigenen Schritt blieben
// steuerprofil/aktuell/verlauf/* und dokumente/*/versionen/* nach dem Löschlauf (Ablauf der Aufbewahrungsfrist) als Datenrest zurück.
// Darum werden sie über eine Abfrage über alle Nachfahren (allDescendants) unter users/{uid} gefunden: eine Unteranfrage je 300 Dokumente,
// unabhängig von der Zahl der Elterndokumente (Free-Plan: 50 Unteranfragen; eine Liste je Beleg wäre bei 5.000 Belegen nicht machbar).
import { abfrageStrom } from './firestore-strom.js'; // O18a M1

export const FIRESTORE_WURZEL = 'https://firestore.googleapis.com/v1/projects/kontolux-ai/databases/(default)/documents';
// FIX-RB N6 (G-RB): zaehler (benannte Zähler, regel/zaehler.js) gehört mit in Archiv, Löschlauf, Speicher-Umzug und Export
// WORKER-C (Release C, Q-5): oss_meldung (Abgabe-Schnappschüsse der OSS-Quartale, regel/oss-meldung.js), Aufbewahrung zehn Jahre ab Ende des
// Kalenderjahres der Abgabe (§ 22 Abs. 1 S. 4 UStG); Unterkollektion oss_meldung/{periode}/verlauf läuft über REGEL_UNTERSAMMLUNGEN ('verlauf').
export const REGEL_SAMMLUNGEN = Object.freeze(['steuerprofil', 'festschreibung', 'audit_v2', 'migration', 'rechnungsnummern', 'zaehler', 'oss_meldung',
  // KASSE-P1a (Baukonzept 08 2.3 Nr. 4): Kassenbuch, zehn Jahre (§ 147 AO); Unterkollektionen kassentage/fassungen und kassen/verlauf über REGEL_UNTERSAMMLUNGEN
  'kassen', 'kassentage', 'kassenbewegungen', 'betriebsstaetten', 'kassenmeldungen',
  // Gegenlesung AR M5: klaerliste_kurs (Klärliste des Kursnachtrags: Beleg-ID, Währung, Monat, Euro-Betrag) und tagesbuchungen (je Buchung ein Dokument, schreibt der Worker seit langem)
  // gehören in Archiv, Kontolöschung und Export (Art. 17 und 20 DSGVO); Wächtertest test/integr-2b2-ar-korrektur.test.mjs prüft jede vom Worker beschriebene Sammlung
  'klaerliste_kurs', 'tagesbuchungen',
  // Integration Phase 2 (L2-Merge): tageskurs_gestattung (W10, Antrag/Gestattung je Währung, Nachweis zum Kurs) gehört in Archiv, Kontolöschung und Export
  'tageskurs_gestattung',
  // Stufe 3 (B9, Vertrag 10.7, AY B-N10): Bericht-Import (Protokolle, Tagespakete, Tagesindex, Auszahlungen, Bankzuordnung, Einstellungen und Einwilligung); Archiv, Kontolöschung und Export
  'plattformbericht_status', 'plattformimporte', 'plattformpakete', 'plattformtage', 'plattformauszahlungen', 'plattformbank',
  // ELSTER E2: Protokoll der erzeugten ELSTER-Dateien (regel/elster-dateien.js, nur der Worker schreibt); Archiv, Kontolöschung und Export
  'elster_dateien',
  // A6a (06.12.2026): Plattform-Meldungen ohne Buchung (regel/plattform-meldung.js); keine Buchungsunterlage, geht mit der Kontolöschung, gehört in Archiv und Export
  'plattform_meldungen',
  // AWIN (Zweig awin, 06.12.2026, regel/awin.js): Stand der erwarteten Provisionen und Auszahlungen (nur Beträge, Tage, AWIN-Kennungen, keine Kundendaten); keine Buchungsunterlage
  // (die Unterlage ist die Gutschrift), geht mit der Kontolöschung, gehört in Archiv und Export
  'awin_stand',
  // Saetze C (Gegenlesung 08.12.2026): satz_regeln (gemerkte Sätze je Produkt, regel/satzregeln.js) und stripe_sitzungen (Steuerbetrag einer Checkout Session bis zum Buchen,
  // regel/stripe-sitzung.js): keine Buchungsunterlage, gehen mit der Kontolöschung, gehören in Archiv und Export
  'satz_regeln', 'stripe_sitzungen']);
// FIX-L (G-RECHT-B F-D3): Profil-Dokumente ohne Aufbewahrungspflicht, die schon die Kontolöschung (/konto-archivieren) entfernt.
// selbsttest: Ergebnis des Abgleichs im Hintergrund (Zählwerte, Zeitpunkt, Version, Fingerabdruck), keine Unterlage nach § 147 AO.
// Für vorher archivierte Konten räumt der Nachlauf nach der Kontolöschung es ab (NACHLAUF_PROFIL in regel/loeschlaeufe-konto.js).
// elster (Gegenlesung ELSTER E2): Angaben für ELSTER-Dateien (Steuernummer im ELSTER-Format, Name, eigene USt-IdNr., Salz des Pseudonyms) sind eine Kopie der Firmendaten
// (profil/settings bleibt), keine Unterlage; Löschen ohne Lesen. Mit dem Salz wird das Pseudonym im aufbewahrten Protokoll elster_dateien nicht mehr zuordenbar.
export const ARCHIV_LOESCHEN_PROFIL = Object.freeze(['selbsttest', 'elster']);

// Löscht die Dokumente aus ARCHIV_LOESCHEN_PROFIL mit einer Anfrage (batchWrite; ein fehlendes Dokument ist kein Fehler)
export async function profilRestLoeschen(uid, token, fetchFn = globalThis.fetch) {
  const res = await fetchFn(`${FIRESTORE_WURZEL}:batchWrite`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: ARCHIV_LOESCHEN_PROFIL.map((d) => ({ delete: `projects/kontolux-ai/databases/(default)/documents/users/${uid}/profil/${d}` })) }),
  });
  if (!res.ok) throw new Error(`Profil-Rest löschen fehlgeschlagen (${res.status})`);
  return ARCHIV_LOESCHEN_PROFIL.length;
}
// Unterkollektionen je Sammlung (chats/messages räumt der Löschlauf schon heute je Chat ab)
export const UNTERSAMMLUNGEN = Object.freeze({ chats: ['messages'], steuerprofil: ['verlauf'], dokumente: ['versionen'], oss_meldung: ['verlauf'], kassentage: ['fassungen'], kassen: ['verlauf'] });
// Für den Löschlauf und den Export über allDescendants (messages bleibt beim bisherigen Weg je Chat)
export const REGEL_UNTERSAMMLUNGEN = Object.freeze(['verlauf', 'versionen', 'fassungen']);
const SEITE = 300;
const RUNDEN_MAX = 100;

function abfrage(name, nurName, cursorName) {
  return {
    structuredQuery: {
      from: [{ collectionId: name, allDescendants: true }],
      ...(nurName ? { select: { fields: [{ fieldPath: '__name__' }] } } : {}),
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      ...(cursorName ? { startAt: { values: [{ referenceValue: cursorName }], before: false } } : {}),
      limit: SEITE,
    },
  };
}

// Nur Treffer, die wirklich unter users/{uid}/<sammlung>/<id>/<name>/ liegen (allDescendants ist auf den Elternpfad users/{uid} begrenzt;
// die Prüfung schützt zusätzlich gegen gleichnamige Sammlungen an anderer Stelle)
function gehoertZu(uid, name, dokName) {
  const i = String(dokName || '').indexOf('/documents/');
  const pfad = i >= 0 ? dokName.slice(i + '/documents/'.length) : '';
  const seg = pfad.split('/');
  return seg[0] === 'users' && seg[1] === uid && seg.length >= 6 && seg.length % 2 === 0 && seg[seg.length - 2] === name;
}

// Alle Dokumente einer Unterkollektion (beliebiger Elterndokumente) unter users/{uid}; Rohform wie die Firestore-REST-Liste { name, fields }.
// teil: true (O9a M3, Prüfer-Daten): wirft nie, sondern liefert { dokumente, vollstaendig } mit allen schon gelesenen Seiten (wie listeTeil in kasse-daten.js);
// ohne teil wie bisher alles oder ein Fehler (Löschlauf und Export brauchen alles).
export async function untersammlungLesen(uid, name, token, fetchFn = globalThis.fetch, { nurName = false, teil = false } = {}) {
  const alle = [];
  let cursor = null;
  try {
    for (let runde = 0; runde < RUNDEN_MAX; runde++) {
      const res = await fetchFn(`${FIRESTORE_WURZEL}/users/${uid}:runQuery`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(abfrage(name, nurName, cursor)),
      });
      if (!res.ok) throw new Error(`Abfrage ${name} fehlgeschlagen (${res.status})`);
      const zeilen = abfrageStrom(await res.json(), `Abfrage ${name}`); // O18a M1: abgebrochener Strom (Fehlerelement bei Status 200) gälte sonst als letzte Seite
      const docs = zeilen.map((z) => z.document).filter((d) => d && d.name);
      for (const d of docs) if (gehoertZu(uid, name, d.name)) alle.push(d);
      if (docs.length < SEITE) return teil ? { dokumente: alle, vollstaendig: true } : alle;
      cursor = docs[docs.length - 1].name;
    }
    throw new Error(`Abfrage ${name}: zu viele Seiten`);
  } catch (e) {
    if (!teil) throw e;
    console.warn('untersammlung_teil ' + JSON.stringify({ name, art: String(e?.name || 'Error').slice(0, 40) }));
    return { dokumente: alle, vollstaendig: false };
  }
}

// Löscht alle Dokumente der genannten Unterkollektionen unter users/{uid} (batchWrite, je 400). Gibt die Anzahl je Name zurück.
export async function untersammlungenLoeschen(uid, token, fetchFn = globalThis.fetch, namen = REGEL_UNTERSAMMLUNGEN) {
  const bericht = {};
  for (const name of namen) {
    bericht[name] = 0;
    for (let runde = 0; runde < RUNDEN_MAX; runde++) {
      const docs = await untersammlungLesen(uid, name, token, fetchFn, { nurName: true });
      if (!docs.length) break;
      for (let i = 0; i < docs.length; i += 400) {
        const stueck = docs.slice(i, i + 400);
        const res = await fetchFn(`${FIRESTORE_WURZEL}:batchWrite`, {
          method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ writes: stueck.map((d) => ({ delete: d.name })) }),
        });
        if (!res.ok) throw new Error(`Bündel-Löschen ${name} fehlgeschlagen (${res.status})`);
        bericht[name] += stueck.length;
      }
    }
  }
  return bericht;
}

// Für den Export gesperrter Konten: Unterkollektionen als eigene Einträge (Schlüssel ohne '/', damit die Admin-Seite sie als Datei ablegen kann)
export async function untersammlungenExport(uid, token, fetchFn = globalThis.fetch) {
  return {
    steuerprofil_verlauf: await untersammlungLesen(uid, 'verlauf', token, fetchFn),
    dokumente_versionen: await untersammlungLesen(uid, 'versionen', token, fetchFn),
    kassentage_fassungen: await untersammlungLesen(uid, 'fassungen', token, fetchFn), // KASSE-P1a
  };
}
