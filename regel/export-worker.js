// regel/export-worker.js: Nutzer-Datenexport (Art. 20 DSGVO, GoBD) für Sammlungen, die nur der Worker schreibt und für die firestore.rules bewusst
// keine Client-Leseregel hat (DA-Abschlusslesung Phase 2, H-1, 04.12.2026). Die App holt sie hier und legt sie in daten.json ab.
// POST /migration { aktion: 'export_worker_sammlungen', anfrage_id } → { ok, code: 'gelesen', sammlungen: { name: [{ id, ...daten }] } }. Schreibt nichts.
//   tageskurs_gestattung: Antrag/Gestattung zum Tageskurs je Währung (Phase 2 W10). Gelesen auch bei ausgeschaltetem tageskurs_antrag (vorhandene Daten gehören in den Export).
//   tagesbuchungen: ein Dokument je Tagesbuchung (Beschreibung, Betrag, Richtung); das alte Textfeld in tagesdaten ist nicht vollständig.
// Nicht im Export: webhook_secrets (Zugangsschlüssel), webhook_processed, stripe_links, stripe_rechnungen (technische Zuordnungen gegen Doppelbuchungen;
// der Inhalt steht an den Belegen in dokumente).
import { antwort, fehlerAntwort, grundpruefung, schichtFuer, listeAlle, regelFehler } from './gemeinsam.js';

export const EXPORT_WORKER_AKTION = 'export_worker_sammlungen';
export const EXPORT_WORKER_SAMMLUNGEN = Object.freeze(['tageskurs_gestattung', 'tagesbuchungen', 'elster_dateien']); // ELSTER E2: Protokoll der ELSTER-Dateien (keine Client-Leseregel)

export async function regelExportWorkerSammlungen(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const uid = body.userId;
  try {
    const fs = await schichtFuer(deps);
    const sammlungen = {};
    for (const name of EXPORT_WORKER_SAMMLUNGEN) {
      const l = await listeAlle(fs, `users/${uid}/${name}`);
      sammlungen[name] = l.dokumente.map((x) => ({ id: String(x.pfad).split('/').pop(), ...(x.daten && typeof x.daten === 'object' ? x.daten : {}) }));
    }
    return antwort({ ok: true, code: 'gelesen', sammlungen }, 200, cors);
  } catch (err) {
    return regelFehler(err, EXPORT_WORKER_AKTION, cors);
  }
}
