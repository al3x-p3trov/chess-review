// Getting games in: Chess.com links, Lichess links, raw PGN, or a player's recent games.
import { Chess, DEFAULT_POSITION } from 'chess.js';

export const DEFAULT_PROXY = 'https://rewind-chess-proxy.belot-server.workers.dev';

export class NeedUsername extends Error {
  constructor(msg) { super(msg || 'Enter your Chess.com username so I can find this game.'); this.needUsername = true; }
}

/** Parse a PGN into our game model. */
export function parseGame(pgn) {
  const c = new Chess();
  c.loadPgn(pgn.trim());
  const headers = c.getHeaders();
  const history = c.history({ verbose: true });
  const startFen = headers.FEN || (history[0] ? history[0].before : DEFAULT_POSITION);
  // clock comments ([%clk h:mm:ss]) by position
  const clk = new Map();
  for (const { fen, comment } of c.getComments()) {
    const m = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/.exec(comment || '');
    if (m) clk.set(fen, +m[1] * 3600 + +m[2] * 60 + +m[3]);
  }
  const moves = history.map((m) => ({
    clk: clk.has(m.after) ? clk.get(m.after) : null,
    san: m.san, from: m.from, to: m.to, color: m.color, piece: m.piece,
    captured: m.captured, promotion: m.promotion, before: m.before, after: m.after,
    flags: m.flags,
  }));
  if (!moves.length) throw new Error('That game has no moves.');
  return { headers, startFen, moves, pgn: c.pgn() };
}

/** Find what the user handed us: a URL or PGN text. */
export function extractInput(text) {
  if (!text) return null;
  const t = text.trim();
  const url = t.match(/https?:\/\/[^\s"'<>]+/);
  if (url && /chess\.com|lichess\.org/i.test(url[0])) return { kind: 'url', url: url[0] };
  if (/\d+\.\s*[a-hNBRQKO]/.test(t) || /\[Event /.test(t)) return { kind: 'pgn', pgn: t };
  if (url) return { kind: 'url', url: url[0] };
  return null;
}

export async function loadFromUrl(url, settings) {
  const u = new URL(url);
  if (/lichess\.org$/i.test(u.hostname)) return loadLichess(u);
  if (/chess\.com$/i.test(u.hostname)) return loadChessCom(u, settings);
  throw new Error('Only Chess.com and Lichess links are supported right now.');
}

// ---------------- Lichess (has open CORS) ----------------
async function loadLichess(u) {
  const seg = u.pathname.split('/').filter(Boolean);
  let id = seg[0] === 'game' && seg[1] === 'export' ? seg[2] : seg[0];
  if (!id || id.length < 8) throw new Error("That doesn't look like a Lichess game link.");
  id = id.slice(0, 8);
  const r = await fetch(`https://lichess.org/game/export/${id}?clocks=true&evals=false&literate=false`, {
    headers: { Accept: 'application/x-chess-pgn' },
  });
  if (!r.ok) throw new Error(`Lichess returned ${r.status} for that game.`);
  return r.text();
}

// ---------------- Chess.com ----------------
export function chessComGameId(u) {
  // /game/live/123, /game/daily/123, /live/game/123, /analysis/game/live/123, /game/123, /daily/game/123
  const m = u.pathname.match(/(live|daily)\/(?:game\/)?(\d+)/) || u.pathname.match(/game\/(live|daily)\/(\d+)/);
  if (m) return { type: m[1], id: m[2] };
  const n = u.pathname.match(/game\/(\d+)/);
  if (n) return { type: 'live', id: n[1] };
  return null;
}

async function loadChessCom(u, settings) {
  const g = chessComGameId(u);
  if (!g) throw new Error("That doesn't look like a Chess.com game link.");

  // 1) CORS proxy (see /worker) — works with just the link. Falls back to the archive search.
  const proxy = settings.proxy || DEFAULT_PROXY;
  if (proxy) {
    try {
      const r = await fetch(`${proxy.replace(/\/$/, '')}/?type=${g.type}&id=${g.id}`);
      if (r.ok) return callbackToPgn(await r.json(), g);
    } catch (e) { console.warn('proxy failed', e); }
  }

  // 2) Public API: search the player's recent monthly archives for this game id.
  const names = [u.searchParams.get('username'), settings.chesscomUser].filter(Boolean);
  if (!names.length) throw new NeedUsername();
  for (const name of [...new Set(names.map((n) => n.toLowerCase()))]) {
    const pgn = await findInArchives(name, g.id);
    if (pgn) return pgn;
  }
  throw new Error(`Couldn't find game ${g.id} in ${names.join(' / ')}'s recent games. If it isn't your game, add the player's username, or paste the PGN.`);
}

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Chess.com API returned ${r.status}`);
  return r.json();
}

async function findInArchives(user, id, months = 4) {
  const { archives = [] } = await getJson(`https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`);
  for (const a of archives.slice(-months).reverse()) {
    const { games = [] } = await getJson(a);
    const hit = games.find((x) => x.url && x.url.endsWith('/' + id));
    if (hit && hit.pgn) return hit.pgn;
  }
  return null;
}

/** Recent games for the home screen list. */
export async function recentChessCom(user, max = 25) {
  const { archives = [] } = await getJson(`https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`);
  const out = [];
  for (const a of archives.slice(-2).reverse()) {
    const { games = [] } = await getJson(a);
    for (const g of games.reverse()) {
      if (!g.pgn || g.rules !== 'chess') continue;
      out.push({
        source: 'chess.com', url: g.url, pgn: g.pgn, end: g.end_time * 1000, timeClass: g.time_class,
        white: g.white.username, black: g.black.username, wr: g.white.rating, br: g.black.rating,
        result: g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '½-½',
      });
      if (out.length >= max) return out;
    }
  }
  return out;
}

export async function recentLichess(user, max = 25) {
  const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=${max}&pgnInJson=true&clocks=false&evals=false&opening=false`, {
    headers: { Accept: 'application/x-ndjson' },
  });
  if (!r.ok) throw new Error(`Lichess returned ${r.status}`);
  const txt = await r.text();
  return txt.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((g) => g.variant === 'standard').map((g) => ({
    source: 'lichess', url: `https://lichess.org/${g.id}`, pgn: g.pgn, end: g.lastMoveAt, timeClass: g.speed,
    white: g.players.white.user?.name || 'AI', black: g.players.black.user?.name || 'AI',
    wr: g.players.white.rating, br: g.players.black.rating,
    result: g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '½-½',
  }));
}

// ---- Chess.com callback JSON (via proxy) -> PGN. moveList is "TCN" encoded. ----
const TCN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
const PROMO = 'qnrbkp';
const sq = (i) => 'abcdefgh'[i % 8] + (Math.floor(i / 8) + 1);

export function decodeTcn(s) {
  const moves = [];
  for (let i = 0; i < s.length; i += 2) {
    const from = TCN.indexOf(s[i]);
    let to = TCN.indexOf(s[i + 1]);
    let promotion;
    if (to > 63) {
      promotion = PROMO[Math.floor((to - 64) / 3)];
      to = from + (from < 16 ? -8 : 8) + ((to - 1) % 3) - 1;
    }
    moves.push({ from: sq(from), to: sq(to), promotion });
  }
  return moves;
}

function callbackToPgn(json, g) {
  const game = json.game || json;
  const h = game.pgnHeaders || {};
  const c = new Chess(h.FEN || DEFAULT_POSITION);
  const ts = String(game.moveTimestamps || '').split(',').filter(Boolean).map(Number); // tenths of a second left
  const fmt = (t) => { const s = t / 10; return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`; };
  decodeTcn(game.moveList || '').forEach((m, i) => { c.move(m); if (ts[i] != null && !Number.isNaN(ts[i])) c.setComment(`[%clk ${fmt(ts[i])}]`); });
  for (const [k, v] of Object.entries(h)) c.setHeader(k, String(v));
  c.setHeader('Link', `https://www.chess.com/game/${g.type}/${g.id}`);
  return c.pgn();
}
