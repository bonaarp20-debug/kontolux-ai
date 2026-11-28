// regel/beleg-echtheit.js: Hilfen, um echte (vom Server geschriebene) Belege von selbst angelegten zu unterscheiden (Gegenlesung AZ, Befund M2).
//
// Hintergrund: Die Firestore-Regeln lassen den Client Belege in users/{uid}/dokumente anlegen und an ungesperrten Belegen fast alle Felder setzen, auch
// quelle, gesperrt_durch, bericht, bericht_sig. Verboten sind ihm nur gesperrt: true (Anlegen und Setzen) und IDs mit Präfix kasse_. Kein einzelnes
// Feld eines Belegs beweist darum seine Herkunft. Ein echter gesperrter Beleg trägt gesperrt === true (das setzt nur der Server).
//
// Erkennung eines echten Bericht-Belegs (Datenvertrag v3, Abschnitte 8 und 10.2): ID mit Präfix beleg_pb_, die ID steht im Protokoll (plattformimporte.beleg_ids
// oder Paket beleg_ids), gesperrt === true mit 'plattformbericht' in gesperrt_durch, und bericht_sig stimmt (HMAC über uid, beleg_id und das kanonische JSON
// von bericht). Die Signaturprüfung selbst kommt mit B9/B15 (sie braucht den Schlüssel und kanonischesJson des Plans); hier ist nur die Schnittstelle:
// berichtBelegPruefen verlangt eine Prüffunktion `sigPruefen` und liefert ohne sie nie "echt" (fail-closed).
// Einzubauen in B9 (Tagesbuchung, Storno, Rückbuchungen), B15 (Prüferexport) und in den Konsistenzwächter: jede Stelle, die einen Beleg als "Bericht-Beleg"
// behandelt, ruft berichtBelegPruefen und fragt NIE allein quelle, gesperrt_durch oder die ID.

import { istObjekt } from './gemeinsam.js';
import { stornoBelegId } from './plattformbericht-plan.js';

export const BERICHT_BELEG_PRAEFIX = 'beleg_pb_';
export const STORNO_BELEG_PRAEFIX = 'beleg_pbs_'; // Storno-Gegenbelege der Aktion zurueckziehen (Vertrag 7.7)
export const KASSEN_ID_PRAEFIX = 'kasse_';
export const BERICHT_SPERRE = 'plattformbericht';

// Server-Sperre: nur gesperrt === true (nie gesperrt_durch allein; das schreibt der Client am ungesperrten Beleg frei).
export const belegIstServerGesperrt = (daten) => istObjekt(daten) && daten.gesperrt === true;

// IDs mit kasse_ legen nur die Regeln-freien Worker-Wege an (firestore.rules: !document.matches('kasse_.*') beim Anlegen).
export const idHatKassenPraefix = (id) => typeof id === 'string' && id.startsWith(KASSEN_ID_PRAEFIX);

// { id, daten, protokollBelegIds?, sigPruefen? } -> { echt, grund }; grund null bei echt, sonst Kurzcode der ersten Abweichung.
// sigPruefen: async ({ id, daten }) => boolean (B9). Wirft sie oder liefert sie nicht true, ist der Beleg nicht echt.
export async function berichtBelegPruefen({ id, daten, protokollBelegIds, sigPruefen }) {
  if (!istObjekt(daten)) return { echt: false, grund: 'KEIN_BELEG' };
  if (typeof id !== 'string' || !id.startsWith(BERICHT_BELEG_PRAEFIX)) return { echt: false, grund: 'ID_PRAEFIX' };
  if (!Array.isArray(protokollBelegIds) || !protokollBelegIds.includes(id)) return { echt: false, grund: 'NICHT_IM_PROTOKOLL' };
  if (!belegIstServerGesperrt(daten) || !Array.isArray(daten.gesperrt_durch) || !daten.gesperrt_durch.includes(BERICHT_SPERRE)) return { echt: false, grund: 'NICHT_GESPERRT' };
  if (typeof daten.bericht_sig !== 'string' || !daten.bericht_sig) return { echt: false, grund: 'KEINE_SIGNATUR' };
  if (typeof sigPruefen !== 'function') return { echt: false, grund: 'SIG_PRUEFUNG_FEHLT' };
  let ok = false;
  try { ok = (await sigPruefen({ id, daten })) === true; } catch { ok = false; }
  return ok ? { echt: true, grund: null } : { echt: false, grund: 'SIG_UNGUELTIG' };
}

// Storno-Gegenbeleg (Vertrag 7.7, Gegenlesung BD-M1): eigene Prüfung nach dem Muster von berichtBelegPruefen. Verlangt der Reihe nach: Präfix beleg_pbs_, die aus uid und storno_von
// abgeleitete ID (stornoBelegId), storno_von steht im Protokoll (Beleg-IDs des Imports), gesperrt === true mit 'plattformbericht', bericht_sig vorhanden und bericht.storno_von gleich
// storno_von, sigPruefen liefert true. Ohne uid keine Ableitung der ID: nie echt. fail-closed wie berichtBelegPruefen.
export async function stornoBelegPruefen({ id, daten, uid, protokollBelegIds, sigPruefen }) {
  if (!istObjekt(daten)) return { echt: false, grund: 'KEIN_BELEG' };
  if (typeof id !== 'string' || !id.startsWith(STORNO_BELEG_PRAEFIX)) return { echt: false, grund: 'ID_PRAEFIX' };
  if (typeof daten.storno_von !== 'string' || !daten.storno_von) return { echt: false, grund: 'STORNO_VON_FEHLT' };
  if (typeof uid !== 'string' || !uid || (await stornoBelegId({ uid, beleg_id: daten.storno_von })) !== id) return { echt: false, grund: 'ID_ABWEICHT' };
  if (!Array.isArray(protokollBelegIds) || !protokollBelegIds.includes(daten.storno_von)) return { echt: false, grund: 'NICHT_IM_PROTOKOLL' };
  if (!belegIstServerGesperrt(daten) || !Array.isArray(daten.gesperrt_durch) || !daten.gesperrt_durch.includes(BERICHT_SPERRE)) return { echt: false, grund: 'NICHT_GESPERRT' };
  if (typeof daten.bericht_sig !== 'string' || !daten.bericht_sig) return { echt: false, grund: 'KEINE_SIGNATUR' };
  if (!istObjekt(daten.bericht) || daten.bericht.storno_von !== daten.storno_von) return { echt: false, grund: 'STORNO_VON_ABWEICHT' };
  if (typeof sigPruefen !== 'function') return { echt: false, grund: 'SIG_PRUEFUNG_FEHLT' };
  let ok = false;
  try { ok = (await sigPruefen({ id, daten })) === true; } catch { ok = false; }
  return ok ? { echt: true, grund: null } : { echt: false, grund: 'SIG_UNGUELTIG' };
}
