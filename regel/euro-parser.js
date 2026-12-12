// regel/euro-parser.js (REST-G3, Zweitprüfung F2 M5): EIN Parser für Euro-Eingaben als Text, damit „1.234“, „1.234,50“, „12,5“, „9950.5“ in allen Eingabefeldern
// gleich gelesen werden. Deutsche Schreibweise: Punkt trennt Tausender (nur in Dreiergruppen), Komma die Cent (1 oder 2 Stellen); ohne Komma gilt ein
// Punkt mit 1 oder 2 Nachkommastellen als Dezimalpunkt („9950.5“). Alles andere ist ungültig (null), nie geraten. Kein Import, rein.
// negativ: false lehnt Beträge unter 0 ab (null); Standard erlaubt sie, der Aufrufer entscheidet.
export function euroTextZuCent(x, { negativ = true } = {}) {
  if (typeof x !== 'string') return null;
  let s = x.replace(/€/g, '').replace(/\s/g, '');
  if (!s) return null;
  if (/^-?0\.\d{3}(,\d{1,2})?$/.test(s)) return null; // NL-G4 (wie SEC-F3 F2-M4 in den anderen Parsern): 0.125 ist kein Tausenderpunkt
  if (/^-?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s) || /^-?\d+,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  const neg = n < 0;
  if (neg && !negativ) return null;
  const c = Math.floor(Math.abs(n) * 100 + 0.5);
  if (!Number.isSafeInteger(c)) return null;
  return neg ? 0 - c : c;
}

// Gesamtcheck rest-1 (GC-A09-01, APP-P20-01, APP-P06-01): EIN Leser für alle Zahleneingaben als Text (Beträge, Kurse, Stunden, Sätze), in App und Worker
// bytegleich (KontoluxWorker/regel/euro-parser.js). Rückgabe Zahl oder null (nie geraten).
//   „1.234,56“ / „1234,56“ / „12,5“ → deutsch (Komma = Dezimal, Punkt nur als Tausender in Dreiergruppen)
//   „1234.56“ / „12.5“             → Dezimalpunkt (höchstens `stellen` Nachkommastellen)
//   „0.125“                        → Dezimalpunkt (führende 0 ist nie ein Tausenderblock), wenn `stellen` reicht
//   „1.500“ / „12.345.678“         → mehrdeutig (Tausenderpunkt oder Dezimalpunkt mit 3 Stellen):
//                                    mehrdeutig 'tausender' (Standard, Eingabefelder auf Deutsch): 1500; 'ablehnen': null
//                                    (KI-Befehlszeilen und Kurse: dort kann „1.500“ auch 1,5 heißen).
// stellen: höchstens so viele Nachkommastellen (Standard 2). negativ: true erlaubt Werte unter 0. Akzeptiert auch eine Zahl (endlich).
export function zahlTextLesen(x, { stellen = 2, mehrdeutig = 'tausender', negativ = false } = {}) {
  if (typeof x === 'number') return Number.isFinite(x) && (negativ || x >= 0) ? x : null;
  if (typeof x !== 'string') return null;
  const st = Math.max(0, Math.min(10, Math.floor(Number(stellen)) || 0));
  const s = x.replace(/\s/g, '').replace(/^€/, '').replace(/(€|eur|euro)$/i, '');
  if (!s || s.length > 40) return null;
  const nk = st > 0 ? `(,\\d{1,${st}})?` : '';
  let norm = null;
  if (/^-?0\.\d+$/.test(s)) norm = new RegExp(`^-?0\\.\\d{1,${Math.max(st, 1)}}$`).test(s) && st > 0 ? s : null;
  else if (new RegExp(`^-?\\d{1,3}(\\.\\d{3})+${nk}$`).test(s)) {
    if (!s.includes(',') && mehrdeutig === 'ablehnen') return null;
    norm = s.replace(/\./g, '').replace(',', '.');
  } else if (st > 0 && new RegExp(`^-?\\d+,\\d{1,${st}}$`).test(s)) norm = s.replace(',', '.');
  else if (new RegExp(`^-?\\d+${st > 0 ? `(\\.\\d{1,${st}})?` : ''}$`).test(s)) norm = s;
  if (norm === null) return null;
  const n = Number(norm);
  if (!Number.isFinite(n)) return null;
  if (n < 0 && !negativ) return null;
  return n === 0 ? 0 : n;
}
