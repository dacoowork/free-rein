// Free Rein feedback backend: counts visits and hearts per build, takes comments,
// and serves the totals to the private stats page. Visitors are never stored as-is:
// "who" is a hash of their IP that changes every day, used only to stop repeat
// hearts and comment spam.

const ORIGINS = ['https://dacoowork.github.io'];
const SLUG = /^[a-z0-9-]{1,60}$/;
const MAX_BODY = 1500, MAX_NEXT = 500, COMMENTS_PER_HOUR = 5;

const day = () => new Date().toISOString().slice(0, 10);

function cors(req) {
  const o = req.headers.get('Origin') || '';
  const allow = ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
  return allow ? {
    'Access-Control-Allow-Origin': o,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  } : { 'Vary': 'Origin' };
}
const json = (req, data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(req) } });

async function who(req, env) {
  const ip = req.headers.get('CF-Connecting-IP') || '';
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip + '|' + day() + '|' + (env.STATS_PASSWORD || '')));
  return [...new Uint8Array(buf).slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !b) return false;
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

async function body(req) {
  try { const t = await req.text(); return t.length > 6000 ? null : JSON.parse(t); } catch { return null; }
}

function sourceHost(ref) {
  try {
    const h = new URL(ref).hostname.replace(/^www\./, '').toLowerCase();
    return h && h.length < 100 && h !== 'dacoowork.github.io' ? h : null;
  } catch { return null; }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    const fromHub = ORIGINS.includes(req.headers.get('Origin') || '') || /^http:\/\/(localhost|127\.0\.0\.1)/.test(req.headers.get('Origin') || '');

    try {
      if (req.method === 'POST' && url.pathname === '/hit') {
        if (!fromHub) return json(req, { ok: false }, 403);
        const d = await body(req); if (!d || !SLUG.test(d.slug || '')) return json(req, { ok: false }, 400);
        const t = day(), stmts = [env.DB.prepare('INSERT INTO visits (day, slug, n) VALUES (?, ?, 1) ON CONFLICT (day, slug) DO UPDATE SET n = n + 1').bind(t, d.slug)];
        const h = d.ref && sourceHost(d.ref);
        if (h) stmts.push(env.DB.prepare('INSERT INTO sources (day, host, n) VALUES (?, ?, 1) ON CONFLICT (day, host) DO UPDATE SET n = n + 1').bind(t, h));
        await env.DB.batch(stmts);
        return json(req, { ok: true });
      }

      if (req.method === 'POST' && url.pathname === '/love') {
        if (!fromHub) return json(req, { ok: false }, 403);
        const d = await body(req); if (!d || !SLUG.test(d.slug || '')) return json(req, { ok: false }, 400);
        await env.DB.prepare('INSERT OR IGNORE INTO loves (day, slug, who) VALUES (?, ?, ?)').bind(day(), d.slug, await who(req, env)).run();
        return json(req, { ok: true });
      }

      if (req.method === 'POST' && url.pathname === '/comment') {
        if (!fromHub) return json(req, { ok: false }, 403);
        const d = await body(req); if (!d || !SLUG.test(d.slug || '')) return json(req, { ok: false }, 400);
        if (d.website) return json(req, { ok: true });               // honeypot: bots fill every field
        if (typeof d.opened === 'number' && d.opened < 3000) return json(req, { ok: true }); // sent faster than a person types
        const text = String(d.body || '').trim().slice(0, MAX_BODY), next = String(d.next || '').trim().slice(0, MAX_NEXT);
        if (!text && !next) return json(req, { ok: false, error: 'empty' }, 400);
        if (((text + ' ' + next).match(/https?:\/\//gi) || []).length > 1) return json(req, { ok: true }); // link spam
        const w = await who(req, env);
        const since = new Date(Date.now() - 3600e3).toISOString();
        const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM comments WHERE who = ? AND ts > ?').bind(w, since).first();
        if (n >= COMMENTS_PER_HOUR) return json(req, { ok: false, error: 'slow down' }, 429);
        await env.DB.prepare('INSERT INTO comments (ts, slug, body, next_idea, who) VALUES (?, ?, ?, ?, ?)').bind(new Date().toISOString(), d.slug, text, next, w).run();
        return json(req, { ok: true });
      }

      if (req.method === 'GET' && url.pathname === '/stats') {
        const auth = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        if (!sameSecret(auth, env.STATS_PASSWORD)) return json(req, { ok: false }, 401);
        const since = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
        const [v, l, s, c] = await env.DB.batch([
          env.DB.prepare(`SELECT slug, SUM(n) AS total, SUM(CASE WHEN day >= ?1 THEN n ELSE 0 END) AS d7, SUM(CASE WHEN day >= ?2 THEN n ELSE 0 END) AS d30 FROM visits GROUP BY slug`).bind(since(6), since(29)),
          env.DB.prepare(`SELECT slug, COUNT(*) AS total, SUM(CASE WHEN day >= ?1 THEN 1 ELSE 0 END) AS d7 FROM loves GROUP BY slug`).bind(since(6)),
          env.DB.prepare(`SELECT host, SUM(n) AS total FROM sources WHERE day >= ?1 GROUP BY host ORDER BY total DESC LIMIT 25`).bind(since(29)),
          env.DB.prepare(`SELECT id, ts, slug, body, next_idea FROM comments ORDER BY id DESC LIMIT 300`)
        ]);
        const daily = await env.DB.prepare(`SELECT day, SUM(n) AS n FROM visits WHERE day >= ?1 GROUP BY day ORDER BY day`).bind(since(29)).all();
        return json(req, { ok: true, visits: v.results, loves: l.results, sources: s.results, comments: c.results, daily: daily.results });
      }

      if (url.pathname === '/') return json(req, { ok: true, service: 'free-rein-feedback' });
      return json(req, { ok: false }, 404);
    } catch (e) {
      return json(req, { ok: false, error: 'server' }, 500);
    }
  }
};
