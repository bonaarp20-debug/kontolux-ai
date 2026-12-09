// regel/ki-anbieter.js (EU-Umzug, 09.12.2026): Wohin die KI-Anfragen gehen.
// KI_ANBIETER = "vertex_eu": Claude über Google Cloud, Multi-Region "eu" (Verarbeitung nur in EU-Mitgliedstaaten). Sonst: Anthropic direkt (wie bisher).
// KEIN Rückfall: Ist "vertex_eu" eingestellt und Google nicht erreichbar oder die Anfrage nicht umsetzbar, gibt es einen Fehler,
// nie einen Aufruf bei api.anthropic.com. Zurückschalten geht nur sichtbar über die Variable in wrangler.toml plus Deploy.

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const VERTEX_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
export const VERTEX_VERSION = 'vertex-2023-10-16';
const VERTEX_BASIS = 'https://aiplatform.eu.rep.googleapis.com/v1/projects/kontolux-ai/locations/eu/publishers/anthropic/models/';
const MODELL_MUSTER = /^claude-[a-z0-9-]+$/;

export const kiInEu = (env) => !!env && env.KI_ANBIETER === 'vertex_eu';

// Baut aus der Anthropic-Anfrage die Google-Anfrage: Modell in die URL, Version in den Body, nur Google-Anmeldung im Kopf.
export function vertexAnfrage(init, token) {
  const body = JSON.parse(init.body);
  const { model, ...rest } = body;
  if (typeof model !== 'string' || !MODELL_MUSTER.test(model)) throw new Error('KI-Modell fehlt oder ist ungültig');
  return {
    url: `${VERTEX_BASIS}${model}:${rest.stream === true ? 'streamRawPredict' : 'rawPredict'}`,
    init: {
      method: 'POST',
      ...(init.signal ? { signal: init.signal } : {}),
      headers: { 'Authorization': `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ anthropic_version: VERTEX_VERSION, ...rest }),
    },
  };
}

export async function kiFetch(env, url, init, { fetchFn = fetch, holeToken } = {}) {
  if (!kiInEu(env) || url !== ANTHROPIC_URL) return fetchFn(url, init);
  const token = await holeToken(env, VERTEX_SCOPE);
  const v = vertexAnfrage(init, token);
  return fetchFn(v.url, v.init);
}
