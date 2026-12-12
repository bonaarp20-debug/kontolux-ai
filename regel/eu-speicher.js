// regel/eu-speicher.js (EU-Umzug, 09.12.2026): Ersatz für die weltweit verteilten KV-Namensräume.
// Ein Durable Object mit jurisdiction("eu") läuft und speichert nur in der EU. Nach außen verhält es sich wie KV
// (get, put mit expirationTtl/expiration, delete, list mit prefix/cursor/limit), damit die Aufrufstellen unverändert bleiben.
// Beim ersten Zugriff übernimmt jedes Objekt einmalig den Bestand seines alten KV-Namensraums (Ablaufzeiten bleiben).
// Scheitert die Übernahme, scheitert die Anfrage (nie mit leerem Speicher weiterarbeiten: dort stehen z. B. Kontosperren).
// Schalter: SPEICHER_EU = "an" (wrangler.toml). Aus oder ohne Bindung: alles wie bisher über KV.

export const NAMENSRAEUME = Object.freeze(['PROFIL_KV', 'ABO_KV', 'PDF_RESULTS']);
const MERKER = 'eu-uebernommen';
const jetztSek = () => Math.floor(Date.now() / 1000);

export class EuSpeicher {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.bereit = null;
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, ablauf INTEGER)');
  }

  schreibe(k, v, ablauf) {
    this.sql.exec('INSERT INTO kv (k, v, ablauf) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ablauf = excluded.ablauf', k, v, ablauf);
  }

  // Einmalige Übernahme aus KV; parallele Anfragen warten auf denselben Lauf.
  uebernehmen(raum) {
    if (!this.bereit) {
      this.bereit = this.state.blockConcurrencyWhile(async () => {
        if (await this.state.storage.get(MERKER)) return;
        const alt = this.env[raum];
        if (!alt || typeof alt.list !== 'function') throw new Error('alter KV-Namensraum fehlt: ' + raum);
        let cursor;
        do {
          const seite = await alt.list(cursor ? { cursor } : {});
          for (const eintrag of seite.keys) {
            const wert = await alt.get(eintrag.name);
            if (wert !== null) this.schreibe(eintrag.name, wert, eintrag.expiration || null);
          }
          cursor = seite.list_complete ? undefined : seite.cursor;
        } while (cursor);
        await this.state.storage.put(MERKER, new Date().toISOString());
        await this.weckerStellen();
      }).catch((e) => { this.bereit = null; throw e; });
    }
    return this.bereit;
  }

  async weckerStellen() {
    const [r] = this.sql.exec('SELECT MIN(ablauf) AS naechster FROM kv WHERE ablauf IS NOT NULL').toArray();
    if (r && r.naechster) await this.state.storage.setAlarm(Math.max(r.naechster * 1000, Date.now() + 1000));
  }

  // Abgelaufene Einträge wirklich löschen (nicht nur ausblenden)
  async alarm() {
    this.sql.exec('DELETE FROM kv WHERE ablauf IS NOT NULL AND ablauf <= ?', jetztSek());
    await this.weckerStellen();
  }

  async ausfuehren({ raum, op, k, v, ablauf, prefix, cursor, limit }) {
    // Gesamtcheck rest-1 (KV-Altbestand vor dem Löschen bis 31.12.): nur lesen, ohne die Übernahme auszulösen (regel/kv-altbestand.js).
    // 'pruefstand': Merker da? Anzahl gültiger Einträge. 'pruefliste': Schlüssel seitenweise (bleiben im Worker, werden nie geloggt).
    if (op === 'pruefstand') {
      const [r] = this.sql.exec('SELECT COUNT(*) AS n FROM kv WHERE ablauf IS NULL OR ablauf > ?', jetztSek()).toArray();
      return { merker: !!(await this.state.storage.get(MERKER)), anzahl: r ? Number(r.n) : 0 };
    }
    if (op === 'pruefliste') {
      const grenze = Math.min(Math.max(Number(limit) || 1000, 1), 1000);
      const reihen = this.sql.exec('SELECT k FROM kv WHERE k > ? AND (ablauf IS NULL OR ablauf > ?) ORDER BY k LIMIT ?', cursor || '', jetztSek(), grenze + 1).toArray();
      const seite = reihen.slice(0, grenze).map((r) => r.k);
      return { schluessel: seite, ...(reihen.length > grenze ? { cursor: seite[seite.length - 1] } : {}) };
    }
    await this.uebernehmen(raum);
    if (op === 'get') {
      const [r] = this.sql.exec('SELECT v FROM kv WHERE k = ? AND (ablauf IS NULL OR ablauf > ?)', k, jetztSek()).toArray();
      return { wert: r ? r.v : null };
    }
    if (op === 'put') {
      this.schreibe(k, v, ablauf);
      if (ablauf) await this.weckerStellen();
      return {};
    }
    if (op === 'delete') {
      this.sql.exec('DELETE FROM kv WHERE k = ?', k);
      return {};
    }
    if (op === 'list') {
      const p = prefix || '';
      const reihen = this.sql.exec(
        'SELECT k, ablauf FROM kv WHERE substr(k, 1, length(?)) = ? AND k > ? AND (ablauf IS NULL OR ablauf > ?) ORDER BY k LIMIT ?',
        p, p, cursor || '', jetztSek(), limit + 1,
      ).toArray();
      const seite = reihen.slice(0, limit);
      const voll = reihen.length <= limit;
      return {
        keys: seite.map((r) => (r.ablauf ? { name: r.k, expiration: r.ablauf } : { name: r.k })),
        list_complete: voll,
        ...(voll ? {} : { cursor: seite[seite.length - 1].k }),
      };
    }
    throw new Error('unbekannte Aktion');
  }

  async fetch(request) {
    return Response.json(await this.ausfuehren(await request.json()));
  }
}

function euKv(bindung, raum) {
  const stub = () => {
    const eu = bindung.jurisdiction('eu');
    return eu.get(eu.idFromName(raum));
  };
  const rufe = async (auftrag) => {
    const res = await stub().fetch('https://eu-speicher/', { method: 'POST', body: JSON.stringify({ raum, ...auftrag }) });
    if (!res.ok) throw new Error('EU-Speicher: ' + res.status);
    return res.json();
  };
  return {
    async get(k, option) {
      const { wert } = await rufe({ op: 'get', k });
      const art = typeof option === 'string' ? option : option && option.type;
      return wert !== null && art === 'json' ? JSON.parse(wert) : wert;
    },
    async put(k, v, option = {}) {
      if (typeof v !== 'string') throw new TypeError('EU-Speicher speichert nur Text');
      const ablauf = option.expiration || (option.expirationTtl ? jetztSek() + option.expirationTtl : null);
      await rufe({ op: 'put', k, v, ablauf });
    },
    async delete(k) { await rufe({ op: 'delete', k }); },
    async list({ prefix, cursor, limit } = {}) {
      return rufe({ op: 'list', prefix, cursor, limit: Math.min(limit || 1000, 1000) });
    },
  };
}

const umhuellt = new WeakMap();

export function mitEuSpeicher(env) {
  if (!env || env.SPEICHER_EU !== 'an' || !env.EU_SPEICHER) return env;
  let neu = umhuellt.get(env);
  if (!neu) {
    neu = { ...env };
    for (const raum of NAMENSRAEUME) if (env[raum]) neu[raum] = euKv(env.EU_SPEICHER, raum);
    umhuellt.set(env, neu);
  }
  return neu;
}
