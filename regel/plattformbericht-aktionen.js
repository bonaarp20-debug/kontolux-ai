// regel/plattformbericht-aktionen.js: Stufe 3, B9: nachtrag, zurueckziehen, auszahlung_bank, monat_vollstaendig, einstellungen (Platzhalter bis zu den eigenen Tests, Teilschritt E/F).
import { fehlerAntwort } from './gemeinsam.js';
const WIDERRUF_FELDER = ['userId', 'token', 'anfrage_id', 'aktion', 'erinnerung_mail', 'erinnerung_hinweis_version', 'erinnerung_hinweis_gesehen'];
export const istWiderruf = (b) => b && b.aktion === 'einstellungen' && b.erinnerung_mail === false && Object.keys(b).every((k) => WIDERRUF_FELDER.includes(k));
const nichtGebaut = (c) => ({ antwort: fehlerAntwort(501, 'NICHT_GEBAUT', c.cors) });
export const aktionNachtrag = async (c) => nichtGebaut(c);
export const aktionZurueckziehen = async (c) => nichtGebaut(c);
export const aktionAuszahlungBank = async (c) => nichtGebaut(c);
export const aktionMonatVollstaendig = async (c) => nichtGebaut(c);
export const aktionEinstellungen = async (c) => nichtGebaut(c);
