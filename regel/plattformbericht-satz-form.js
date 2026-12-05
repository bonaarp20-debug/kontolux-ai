// regel/plattformbericht-satz-form.js: Daten und Formprüfung der Satzfrage (Vertrag v8, docs/plattformbericht-vertrag-v8.md). Rein, ohne Abhängigkeiten außer gemeinsam.js.
import { istObjekt } from './gemeinsam.js';

export const EINNAHME_SATZ_WERTE = Object.freeze(['DE_19', 'DE_7', 'KU', 'OFFEN']);
// Fassungen des Fragetextes in der App (regel/bericht-import-buchen-texte.js SATZ_FASSUNG). Neue Fassung = neuer Eintrag hier (Worker zuerst deployen).
export const EINNAHME_SATZ_FASSUNGEN = Object.freeze(['bericht-satz-v1']);

/** Form (rein): undefined = Feld fehlt, null = gültig, sonst Fehlertext für FORM. */
export function einnahmeSatzFormFehler(x) {
  if (x === undefined) return null;
  if (!istObjekt(x) || Object.keys(x).some((k) => k !== 'wert' && k !== 'text_version')) return 'bestaetigungen';
  if (!EINNAHME_SATZ_WERTE.includes(x.wert) || !EINNAHME_SATZ_FASSUNGEN.includes(x.text_version)) return 'bestaetigungen';
  return null;
}

