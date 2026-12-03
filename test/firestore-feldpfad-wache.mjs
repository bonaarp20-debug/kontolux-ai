// Zentraler Feldpfad-Prüfer für alle Firestore-Nachbildungen der Tests (Schlussfixrunde Phase 1, 03.12.2026).
//
// Anlass: buchTagesBewegung schrieb updateMask/updateTransforms mit Feldnamen wie ausgabe_2026-10-12 ohne Backticks. Firestore (Emulator)
// lehnt den ganzen commit mit 400 INVALID_ARGUMENT "Invalid property path" ab; die Nachbildungen der Tests haben das still angenommen.
//
// Regel wie Firestore: ein Feldpfad besteht aus Segmenten, durch Punkte getrennt. Ein Segment ohne Backticks darf nur
// [A-Za-z_][A-Za-z0-9_]* sein, sonst muss es in Backticks stehen (innen \` und \\ escapen).
//
// Wirkung:
//  - Beim Import (auch als --import vorgeladen, siehe package.json "test") wird globalThis.fetch überwacht: jede Zuweisung an
//    globalThis.fetch wird umhüllt. Jede Anfrage an Firestore (URL mit /documents) wird geprüft: Query-Parameter updateMask.fieldPaths
//    und mask.fieldPaths, im JSON-Body jeder Schlüssel fieldPath (Text) und fieldPaths (Liste), also commit, batchGet-Maske, runQuery.
//  - Ein Verstoß antwortet wie Firestore mit 400 INVALID_ARGUMENT und wird gemerkt; am Prozessende setzt der Prüfer exitCode 1 und nennt
//    jeden Verstoß. So wird auch ein Test rot, dessen Code den 400 still schluckt.
//  - Die Nachbildungen mit eigenem fetchFn (regel-fake-firestore, integr-s1-helfer, n7-fake-google) rufen anfragePruefen selbst auf und
//    nutzen feldSchluessel, um einen zitierten Pfad wie Firestore auf den Feldnamen abzubilden.

const BEZEICHNER = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const verstoesse = [];

/** Zerlegt einen Feldpfad wie Firestore; wirft bei ungültigem Pfad. Ergebnis: Liste der Segmente (ohne Backticks). */
export function feldpfadSegmente(pfad) {
  if (typeof pfad !== 'string' || pfad === '') throw new Error(`Invalid property path: ${JSON.stringify(pfad)}`);
  const seg = [];
  let i = 0;
  while (i < pfad.length) {
    if (pfad[i] === '`') {
      let s = '';
      i++;
      let zu = false;
      while (i < pfad.length) {
        const c = pfad[i];
        if (c === '\\') { if (i + 1 >= pfad.length) break; s += pfad[i + 1]; i += 2; continue; }
        if (c === '`') { zu = true; i++; break; }
        s += c; i++;
      }
      if (!zu || s === '') throw new Error(`Invalid property path: ${pfad}`);
      seg.push(s);
    } else {
      let j = pfad.indexOf('.', i);
      if (j < 0) j = pfad.length;
      const s = pfad.slice(i, j);
      if (!BEZEICHNER.test(s)) throw new Error(`Invalid property path: ${pfad}`);
      seg.push(s);
      i = j;
    }
    if (i < pfad.length) {
      if (pfad[i] !== '.' || i === pfad.length - 1) throw new Error(`Invalid property path: ${pfad}`);
      i++;
    }
  }
  return seg;
}

/** Feldpfad -> Schlüssel der Nachbildung (Segmente mit Punkt verbunden, wie die Nachbildungen bisher verschachtelte Pfade sahen). */
export const feldSchluessel = (pfad) => feldpfadSegmente(pfad).join('.');

function pfadeImBody(o, aus) {
  if (Array.isArray(o)) { for (const x of o) pfadeImBody(x, aus); return aus; }
  if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      if (k === 'fields' && v && typeof v === 'object' && !Array.isArray(v)) {
        // Werte-Map: Schlüssel sind Feldnamen (keine Pfade); in Werten liegen keine Pfade, aber select.fields ist eine Liste -> unten
        continue;
      }
      if (k === 'fieldPath' && typeof v === 'string') aus.push(v);
      else if (k === 'fieldPaths' && Array.isArray(v)) aus.push(...v);
      else pfadeImBody(v, aus);
    }
  }
  return aus;
}

/** Prüft eine Anfrage; ergibt null (in Ordnung oder kein Firestore) oder den Fehlertext. Merkt den Verstoß. */
export function anfragePruefen(url, init = {}) {
  const u = String(url && url.url ? url.url : url);
  if (!u.includes('/documents')) return null;
  const pfade = [];
  const q = u.indexOf('?');
  if (q >= 0) {
    const p = new URLSearchParams(u.slice(q + 1));
    pfade.push(...p.getAll('updateMask.fieldPaths'), ...p.getAll('mask.fieldPaths'));
  }
  if (init && typeof init.body === 'string' && init.body.trim().startsWith('{')) {
    try { pfadeImBody(JSON.parse(init.body), pfade); } catch { /* kein JSON */ }
  }
  for (const p of pfade) {
    try { feldpfadSegmente(p); } catch (e) {
      const text = `${e.message} (${(init && init.method) || 'GET'} ${u.slice(0, 160)})`;
      verstoesse.push(text);
      return text;
    }
  }
  return null;
}

export const antwort400 = (text) => new Response(JSON.stringify({ error: { code: 400, message: text, status: 'INVALID_ARGUMENT' } }), { status: 400, headers: { 'Content-Type': 'application/json' } });

const MARKE = Symbol.for('kontolux.feldpfadWache');
function umhuellen(f) {
  if (typeof f !== 'function' || f[MARKE]) return f;
  const g = function (url, init) {
    const fehler = anfragePruefen(url, init || {});
    if (fehler) return Promise.resolve(antwort400(fehler));
    return f.apply(this, arguments);
  };
  g[MARKE] = true;
  return g;
}

if (!globalThis[MARKE]) {
  globalThis[MARKE] = true;
  let aktuell = umhuellen(globalThis.fetch);
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    enumerable: true,
    get: () => aktuell,
    set: (f) => { aktuell = umhuellen(f); },
  });
  process.on('exit', () => {
    if (!verstoesse.length) return;
    console.error(`\nFEHLER Feldpfad-Wache: ${verstoesse.length} ungültige(r) Firestore-Feldpfad(e) (Firestore antwortet 400 INVALID_ARGUMENT):`);
    for (const v of [...new Set(verstoesse)].slice(0, 20)) console.error('  - ' + v);
    process.exitCode = 1;
  });
}
