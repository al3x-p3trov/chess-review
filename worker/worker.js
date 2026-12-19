// Optional Cloudflare Worker: lets Rewind open ANY Chess.com game link without a username.
// Chess.com's game endpoint has no CORS header, so browsers can't read it directly.
// Deploy:  npx wrangler deploy   (from this folder)  then paste the worker URL into Rewind → Settings.
//
// GET /?type=live|daily&id=123456  ->  the game JSON (moveList is TCN; Rewind decodes it)

const ALLOWED_ORIGINS = ['https://al3x-p3trov.github.io', 'http://localhost:5179'];

export default {
  async fetch(req) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      Vary: 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });

    const u = new URL(req.url);
    const type = u.searchParams.get('type') === 'daily' ? 'daily' : 'live';
    const id = u.searchParams.get('id') || '';
    if (!/^\d{5,15}$/.test(id)) return new Response('bad id', { status: 400, headers: cors });

    const r = await fetch(`https://www.chess.com/callback/${type}/game/${id}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Rewind game review proxy)', Accept: 'application/json' },
      cf: { cacheTtl: 3600, cacheEverything: true },
    });
    return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json' } });
  },
};
