import { Chessground } from 'chessground';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';
import { Chess } from 'chess.js';
import { Engine } from './engine.js';
import {
  CLASSES, CLASS_ORDER, classifyGame, gameAccuracy, whiteEval, terminalEval, pvToSan, uciToSan, estimateRating, winPct,
} from './analysis.js';
import { explainMove, lineIdea } from './tactics.js';
import { coachLine, persp, isForced } from './coach.js';
import { renderTrainer } from './trainer.js';
import { renderStats } from './stats.js';
import { buildReport, grade, skillsInGame, claimSkills } from './report.js';
import { parseGame, extractInput, loadFromUrl, recentChessCom, recentLichess, NeedUsername } from './import.js';

const BASE = import.meta.env.BASE_URL;
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------------- settings & storage ----------------
const SETTINGS_KEY = 'rewind.settings';
const GAMES_KEY = 'rewind.games';
const settings = Object.assign({ chesscomUser: '', lichessUser: '', depth: 14, proxy: '', tab: 'chesscom' },
  JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

const loadGames = () => { try { return JSON.parse(localStorage.getItem(GAMES_KEY) || '[]'); } catch { return []; } };
function saveGame(rec) {
  let games = loadGames().filter((g) => g.id !== rec.id);
  games.unshift(rec);
  games = games.slice(0, 40);
  for (;;) {
    try { localStorage.setItem(GAMES_KEY, JSON.stringify(games)); return; } catch {
      if (games.length <= 1) return;
      games.pop();
    }
  }
}
const getGame = (id) => loadGames().find((g) => g.id === id);

function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ---------------- engine ----------------
let engine;
const getEngine = () => {
  if (!engine) { engine = new Engine(); $('#engineTag').textContent = engine.name; }
  return engine;
};

let openings;
const getOpenings = async () => openings || (openings = await fetch(BASE + 'openings.json').then((r) => r.json()).catch(() => ({})));

// ---------------- routing ----------------
let cleanup = null;
function route() {
  if (cleanup) { cleanup(); cleanup = null; }
  const h = location.hash.replace(/^#\/?/, '');
  const [page, id, ...rest] = h.split('/');
  const ctx = { $, esc, toast, BASE, loadGames, parseGame, settings, openingsMap: getOpenings, classIcon };
  if (page === 'review' && id) renderReview(id, +rest[0] || 0);
  else if (page === 'learn') renderTrainer($('#app'), ctx, [id, ...rest].filter(Boolean)).then((c) => { cleanup = c; });
  else if (page === 'stats') renderStats($('#app'), ctx).then((c) => { cleanup = c; });
  else renderHome();
  document.querySelectorAll('.topnav a').forEach((a) => a.classList.toggle('on', a.dataset.page === (page || 'home')));
}
window.addEventListener('hashchange', route);

// ---------------- import flow ----------------
async function handleInput(text) {
  const inp = extractInput(text);
  if (!inp) { toast("I couldn't find a game link or PGN in that."); return; }
  try {
    setBusy(true, inp.kind === 'url' ? 'Fetching game…' : 'Reading PGN…');
    const pgn = inp.kind === 'url' ? await loadFromUrl(inp.url, settings) : inp.pgn;
    openGame(pgn, inp.url);
  } catch (e) {
    console.error(e);
    if (e.needUsername) {
      pendingInput = text;
      renderHome();
      const box = $('#userAsk'); if (box) { box.hidden = false; $('#askUser').focus(); }
      toast(e.message, 5000);
    } else toast(e.message || String(e), 6000);
  } finally { setBusy(false); }
}
let pendingInput = '';

function openGame(pgn, url) {
  let game;
  try { game = parseGame(pgn); } catch (e) { toast('Could not read that PGN: ' + e.message, 6000); return; }
  const id = hash(game.moves.map((m) => m.san).join(' ') + (game.headers.White || '') + (game.headers.Black || '') + (game.headers.Date || '') + (game.headers.UTCTime || game.headers.EndTime || ''));
  const existing = getGame(id);
  if (!existing) {
    saveGame({
      id, pgn: game.pgn, url: url || game.headers.Link || game.headers.Site || '', savedAt: Date.now(), evals: [], depth: settings.depth,
      white: game.headers.White, black: game.headers.Black, result: game.headers.Result,
    });
  }
  location.hash = '#/review/' + id;
}

function setBusy(on, msg) {
  const b = $('#goBtn');
  if (b) { b.disabled = on; b.textContent = on ? msg || 'Working…' : 'Review game'; }
}

// ---------------- home ----------------
function renderHome() {
  const games = loadGames();
  $('#app').innerHTML = `
  <div class="home">
    <section class="card hero">
      <h1>Free, unlimited game review</h1>
      <p class="muted">Paste or share a Chess.com / Lichess game link (or PGN). Stockfish 19 runs right here in your browser — no account, no daily limit.</p>
      <textarea id="input" rows="3" placeholder="https://www.chess.com/game/live/…  or  1. e4 e5 2. Nf3 …">${esc(pendingInput)}</textarea>
      <div id="userAsk" class="ask" hidden>
        <label>Your Chess.com username <input id="askUser" autocomplete="username" value="${esc(settings.chesscomUser)}" placeholder="e.g. hikaru" /></label>
        <small class="muted">Couldn't open that link directly, so I'll look it up in your public game archive. Saved for next time.</small>
      </div>
      <div class="row">
        <button id="pasteBtn" class="ghost">📋 Paste</button>
        <button id="goBtn" class="primary">Review game</button>
      </div>
    </section>

    <section class="card quick">
      <a class="qlink" href="#/learn"><span>🎓</span><b>Openings trainer</b><small class="muted">Learn the lines you play</small></a>
      <a class="qlink" href="#/stats"><span>📊</span><b>Your stats</b><small class="muted">Trends, weaknesses, skills</small></a>
    </section>

    <section class="card">
      <div class="tabs">
        <button data-tab="chesscom" class="${settings.tab === 'chesscom' ? 'on' : ''}">Chess.com</button>
        <button data-tab="lichess" class="${settings.tab === 'lichess' ? 'on' : ''}">Lichess</button>
      </div>
      <div class="row user-row">
        <input id="recentUser" placeholder="username" value="${esc(settings.tab === 'lichess' ? settings.lichessUser : settings.chesscomUser)}" />
        <button id="recentBtn" class="ghost">Load my games</button>
      </div>
      <ul id="recent" class="game-list"></ul>
    </section>

    ${games.length ? `<section class="card">
      <h2>Reviewed games</h2>
      <ul class="game-list">${games.map((g) => {
        const done = g.evals && g.evals.length && g.evals.every(Boolean) && g.complete;
        return `<li><a href="#/review/${g.id}"><span class="gl-players">${esc(g.white)} vs ${esc(g.black)}</span>
        <span class="gl-meta">${esc(g.result || '')} · ${new Date(g.savedAt).toLocaleDateString()} ${done ? '' : '· <em>unfinished</em>'}</span></a>
        <button class="del" data-del="${g.id}" title="Delete">✕</button></li>`;
      }).join('')}</ul></section>` : ''}

    <section class="card how">
      <h2>Send games here from anywhere</h2>
      <ol>
        <li><b>Install it:</b> open this site on your phone → browser menu → <i>Add to Home screen / Install app</i>.</li>
        <li><b>Android:</b> in the Chess.com or Lichess app tap <i>Share</i> on a finished game and pick <b>Rewind</b>. It opens and starts the review.</li>
        <li><b>iPhone:</b> iOS doesn't let web apps appear in the share sheet. Tap <i>Share → Copy</i> in the chess app, open Rewind, tap <b>📋 Paste</b>. (Or load your recent games above — one tap.)</li>
        <li><b>Desktop:</b> drag this button to your bookmarks bar: <a class="bookmarklet" id="bookmarklet" href="#">♞ Review in Rewind</a> — click it while looking at any Chess.com/Lichess game.</li>
      </ol>
    </section>

    <section class="card settings">
      <h2>Settings</h2>
      <label>Engine depth
        <select id="depth">${[10, 12, 14, 16, 18, 20].map((d) => `<option ${+settings.depth === d ? 'selected' : ''} value="${d}">${d}${d === 14 ? ' (fast, default)' : d === 18 ? ' (deep)' : d === 20 ? ' (slow)' : ''}</option>`).join('')}</select>
      </label>
      <label>Chess.com username <input id="setCc" value="${esc(settings.chesscomUser)}" /></label>
      <label>Lichess username <input id="setLi" value="${esc(settings.lichessUser)}" /></label>
      <label>Link proxy URL <small class="muted">(leave empty to use the built-in one)</small>
        <input id="setProxy" value="${esc(settings.proxy)}" placeholder="built-in proxy" /></label>
    </section>
    <p class="foot muted">Open source · Stockfish 19 (GPLv3) · Not affiliated with Chess.com or Lichess.</p>
  </div>`;

  const bm = `javascript:(()=>{window.open('${location.origin}${location.pathname}?url='+encodeURIComponent(location.href),'_blank')})()`;
  $('#bookmarklet').setAttribute('href', bm);
  $('#bookmarklet').addEventListener('click', (e) => { e.preventDefault(); toast('Drag this to your bookmarks bar instead of clicking it.'); });

  $('#goBtn').onclick = () => {
    const ask = $('#askUser');
    if (ask && !$('#userAsk').hidden && ask.value.trim()) { settings.chesscomUser = ask.value.trim(); saveSettings(); }
    pendingInput = '';
    handleInput($('#input').value);
  };
  $('#pasteBtn').onclick = async () => {
    try {
      const t = await navigator.clipboard.readText();
      $('#input').value = t;
      if (extractInput(t)) handleInput(t); else toast('Clipboard has no game link or PGN.');
    } catch { toast('Clipboard access was blocked — long-press the box and paste.'); }
  };
  document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => {
    settings.tab = b.dataset.tab; saveSettings(); renderHome(); if ($('#recentUser').value) loadRecent();
  }));
  $('#recentBtn').onclick = loadRecent;
  $('#recentUser').onkeydown = (e) => { if (e.key === 'Enter') loadRecent(); };
  document.querySelectorAll('[data-del]').forEach((b) => (b.onclick = (e) => {
    e.preventDefault();
    localStorage.setItem(GAMES_KEY, JSON.stringify(loadGames().filter((g) => g.id !== b.dataset.del)));
    renderHome();
  }));
  $('#depth').onchange = (e) => { settings.depth = +e.target.value; saveSettings(); };
  $('#setCc').onchange = (e) => { settings.chesscomUser = e.target.value.trim(); saveSettings(); };
  $('#setLi').onchange = (e) => { settings.lichessUser = e.target.value.trim(); saveSettings(); };
  $('#setProxy').onchange = (e) => { settings.proxy = e.target.value.trim(); saveSettings(); };

  if ($('#recentUser').value) loadRecent();
}

let recentCache = {};
async function loadRecent() {
  const user = $('#recentUser').value.trim();
  if (!user) return;
  const lich = settings.tab === 'lichess';
  if (lich) settings.lichessUser = user; else settings.chesscomUser = user;
  saveSettings();
  const ul = $('#recent');
  ul.innerHTML = '<li class="muted pad">Loading…</li>';
  try {
    const key = settings.tab + ':' + user.toLowerCase();
    const list = recentCache[key] || (recentCache[key] = await (lich ? recentLichess(user) : recentChessCom(user)));
    if (!list.length) { ul.innerHTML = '<li class="muted pad">No recent games found.</li>'; return; }
    ul.innerHTML = list.map((g, i) => {
      const me = user.toLowerCase();
      const meWhite = g.white.toLowerCase() === me;
      const won = (g.result === '1-0' && meWhite) || (g.result === '0-1' && !meWhite);
      const drew = g.result === '½-½';
      return `<li><a href="#" data-i="${i}"><span class="res ${drew ? 'd' : won ? 'w' : 'l'}">${drew ? '=' : won ? 'W' : 'L'}</span>
        <span class="gl-players">${esc(g.white)} (${g.wr ?? '?'}) vs ${esc(g.black)} (${g.br ?? '?'})</span>
        <span class="gl-meta">${esc(g.timeClass || '')} · ${new Date(g.end).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</span></a></li>`;
    }).join('');
    ul.querySelectorAll('a[data-i]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); const g = list[+a.dataset.i]; openGame(g.pgn, g.url); }));
  } catch (e) {
    ul.innerHTML = `<li class="muted pad">${esc(e.message)}</li>`;
  }
}

// ---------------- review ----------------
const HEADLINE = { brilliant: 'is brilliant', great: 'is a great move', tricky: 'is tricky', best: 'is best', excellent: 'is excellent', good: 'is good', book: 'is a book move', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake', miss: 'is a miss', blunder: 'is a blunder', forced: 'is forced' };
const BAD = ['inaccuracy', 'mistake', 'miss', 'blunder'];
const KEY = ['brilliant', 'great', 'tricky', 'miss', 'mistake', 'blunder'];

// White glyphs drawn inside the coloured class badges (emoji don't read well on a coloured disc)
const GLYPH_SVG = {
  excellent: 'M2 21h4V9H2v12zm20-11c0-1.1-.9-2-2-2h-6.3l1-4.6v-.3c0-.4-.2-.8-.4-1.1L13.2 1 6.6 7.6C6.2 8 6 8.5 6 9v10c0 1.1.9 2 2 2h9c.8 0 1.5-.5 1.8-1.2l3-7.1c.1-.2.2-.5.2-.7v-2z',
  book: 'M21 5c-1.1-.35-2.3-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1z',
  best: 'M12 2.2l2.9 6.6 7.1.6-5.4 4.7 1.6 7-6.2-3.7-6.2 3.7 1.6-7L2 9.4l7.1-.6z',
  miss: 'M18.3 5.7L12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z',
};
const SPECIAL = ['brilliant', 'great', 'tricky'];
function classIcon(cls, size = 'md') {
  const K = CLASSES[cls];
  const g = GLYPH_SVG[cls] ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${GLYPH_SVG[cls]}"/></svg>` : K.sym;
  return `<span class="cicon ${size} k-${cls} ${SPECIAL.includes(cls) ? 'special' : ''}" style="--c:${K.color}" title="${K.label}">${g}</span>`;
}

function boardBadge(cls) {
  // drawn in a 100x100 box whose origin is the square's top-left corner (overflow visible via CSS)
  const K = CLASSES[cls];
  const glyph = GLYPH_SVG[cls]
    ? `<g transform="translate(73 5) scale(.92)" fill="#fff"><path d="${GLYPH_SVG[cls]}"/></g>`
    : `<text x="84" y="16.5" text-anchor="middle" dominant-baseline="central" font-size="${K.sym.length > 1 ? 16 : 19}" font-weight="900" fill="#fff" stroke="rgba(0,0,0,.18)" stroke-width=".6" font-family="system-ui,sans-serif">${K.sym}</text>`;
  return `<g class="cbadge ${SPECIAL.includes(cls) ? 'special' : ''}"><defs><radialGradient id="bg-${cls}" cx="40%" cy="30%" r="75%"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></radialGradient></defs>` +
    `<circle cx="84" cy="16" r="17.5" fill="${K.color}" stroke="#fff" stroke-width="2.5"/><circle cx="84" cy="16" r="17.5" fill="url(#bg-${cls})"/>${glyph}</g>`;
}

const PIECE_GLYPH = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛' };
const START_COUNT = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
function capturedBy(fen, color) {
  // pieces `color` has captured = opponent pieces missing from the board
  const enemy = color === 'w' ? 'b' : 'w';
  const board = fen.split(' ')[0];
  const cnt = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  for (const ch of board) { const l = ch.toLowerCase(); if (l in cnt && (enemy === 'w' ? ch !== l : ch === l)) cnt[l]++; }
  const out = []; let val = 0;
  for (const t of ['p', 'n', 'b', 'r', 'q']) { const miss = Math.max(0, START_COUNT[t] - cnt[t]); for (let i = 0; i < miss; i++) out.push(t); val += miss * VALUE[t]; }
  return { pieces: out, val };
}
const fmtClock = (s) => { if (s == null) return ''; s = Math.max(0, s); const m = Math.floor(s / 60), r = s - m * 60; return s < 20 ? `${m}:${r.toFixed(1).padStart(4, '0')}` : `${m}:${String(Math.floor(r)).padStart(2, '0')}`; };

function moveFrom(m) {
  return { san: m.san, uci: m.from + m.to + (m.promotion || ''), from: m.from, to: m.to, color: m.color, piece: m.piece, captured: m.captured, promotion: m.promotion, flags: m.flags, before: m.before, after: m.after, ev: null, c: null };
}

function classifyOne(m, evB, evA) {
  if (!evB || !evA) return null;
  const after = new Chess(m.after);
  const l0 = evB.lines?.[0];
  const bestWp = evB.terminal ? 50 : l0 ? winPct(l0.cp, l0.mate) : 50;
  let wpAfter;
  if (after.isCheckmate()) wpAfter = 100;
  else if (evA.terminal) wpAfter = 50;
  else wpAfter = evA.lines?.[0] ? 100 - winPct(evA.lines[0].cp, evA.lines[0].mate) : 50;
  const loss = Math.max(0, bestWp - wpAfter) / 100;
  const bestUci = evB.bestmove || l0?.pv?.[0] || null;
  const isBest = bestUci === m.uci;
  const cls = isBest || loss <= 0 ? 'best' : loss < 0.02 ? 'excellent' : loss < 0.05 ? 'good' : loss < 0.1 ? 'inaccuracy' : loss < 0.2 ? 'mistake' : 'blunder';
  return { cls, isBest, loss, bestUci, bestSan: bestUci ? uciToSan(m.before, bestUci) : null, bestLine: l0?.pv || [], before: bestWp, after: wpAfter };
}

async function renderReview(id, startPly = 0) {
  const rec = getGame(id);
  if (!rec) { location.hash = '#/'; return; }
  const game = parseGame(rec.pgn);
  const H = { ...game.headers };
  for (const k of ['White', 'Black', 'WhiteElo', 'BlackElo']) if (!H[k] || H[k] === '?') delete H[k];
  const positions = [game.startFen, ...game.moves.map((m) => m.after)];
  const evals = rec.evals && rec.evals.length === positions.length && rec.depth >= settings.depth ? rec.evals : new Array(positions.length).fill(null);
  const book = await getOpenings();
  const baseClock = (() => { const t = /^(\d+)/.exec(H.TimeControl || ''); return t && !/\//.test(H.TimeControl) ? +t[1] : null; })();
  const hasClocks = game.moves.some((m) => m.clk != null);

  const me = [settings.chesscomUser, settings.lichessUser].filter(Boolean).map((s) => s.toLowerCase());
  let orientation = me.includes((H.Black || '').toLowerCase()) ? 'black' : 'white';
  const ratings = { w: +H.WhiteElo || undefined, b: +H.BlackElo || undefined };
  const userColor = me.includes((H.White || '').toLowerCase()) ? 'w' : me.includes((H.Black || '').toLowerCase()) ? 'b' : null; // null = we don't know who you are
  let ply = 0;
  let classified = { moves: [] };
  let acc = {};
  let alive = true;
  let showEngine = false;
  const vars = []; // { start, moves:[...], kind, returnPly }
  let cur = null; // null = main line at `ply`; else { v, i }
  let explainOn = false;
  let view = 'review'; // or 'highlights'
  let auto = null; // autoplay timer
  let typedKey = '';

  $('#app').innerHTML = `
  <div class="review">
    <div class="board-col">
      <div class="player" id="pTop"></div>
      <div class="board-wrap">
        <div class="evalbar" id="evalbar"><div class="fill" id="evalfill"></div><span id="evaltext"></span></div>
        <div class="board"><div id="board"></div></div>
      </div>
      <div class="player" id="pBot"></div>
    </div>
    <aside class="gr-panel">
      <div class="gr-head"><span class="gr-star">★</span> Game Review</div>
      <div class="gr-top">
        <div class="progress" id="progress"><div class="bar"><div id="progfill"></div></div><span id="progtext">Starting engine…</span></div>
        <div class="coach" id="coach"></div>
      </div>
      <div class="gr-body">
        <div class="moves" id="moves"></div>
        <div class="summary" id="summary"></div>
        <div class="tools">
          <label class="chk"><input type="checkbox" id="showEngine" /> Engine arrow</label>
          <button id="copyPgn" class="ghost sm">Copy PGN</button>
          ${rec.url && /^https?:/.test(rec.url) ? `<a class="ghost btn sm" href="${esc(rec.url)}" target="_blank" rel="noopener">Original ↗</a>` : ''}
          <button id="reanalyse" class="ghost sm">Re-analyse</button>
        </div>
      </div>
      <div class="graph-wrap"><svg id="graph" viewBox="0 0 600 120" preserveAspectRatio="none"></svg></div>
      <div class="gr-foot">
        <button data-nav="first" title="Start (Home)" class="navb">⏮</button>
        <button data-nav="prev" title="Back (←)" class="navb">◀</button>
        <button data-nav="play" title="Play / Pause (Space)" class="navb" id="playBtn">⏵</button>
        <button data-nav="next" title="Forward (→)" class="navb">▶</button>
        <button data-nav="last" title="End" class="navb">⏭</button>
        <button data-nav="flip" title="Flip board" class="navb">⇅</button>
      </div>
    </aside>
  </div>`;

  const cg = Chessground($('#board'), {
    fen: game.startFen, orientation, coordinates: true,
    movable: { free: false, color: undefined, dests: new Map(), showDests: true, events: { after: (o, d) => onBoardMove(o, d) } },
    draggable: { showGhost: true }, premovable: { enabled: false },
    animation: { enabled: true, duration: 180 },
    drawable: { enabled: true, visible: true },
    highlight: { lastMove: true, check: true },
  });

  // ---------- position helpers ----------
  const userTurn = (color) => userColor == null || color === userColor; // unknown viewer: speak to the mover
  function node() {
    if (!cur) {
      return { main: true, fen: positions[ply], mv: game.moves[ply - 1] || null, c: classified.moves[ply - 1] || null, evB: evals[ply - 1], evA: evals[ply], prevMv: game.moves[ply - 2] || null, key: 'm' + ply };
    }
    const V = vars[cur.v], m = V.moves[cur.i];
    const evB = cur.i ? V.moves[cur.i - 1].ev : evals[V.start];
    const prevMv = cur.i ? V.moves[cur.i - 1] : game.moves[V.start - 1] || null;
    return { main: false, fen: m.after, mv: m, c: m.c, evB, evA: m.ev, prevMv, key: `v${cur.v}.${cur.i}` };
  }
  const moveLabel = (fen, san) => { const p = fen.split(' '); return `${p[5]}${p[1] === 'w' ? '.' : '...'} ${san}`; };
  const destsFor = (fen) => {
    const ch = new Chess(fen), d = new Map();
    if (ch.isGameOver()) return d;
    for (const m of ch.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); }
    return d;
  };

  // ---------- engine for variation moves ----------
  const evalCache = new Map(); // fen -> Promise<result>
  function evalFen(fen) {
    const i = positions.indexOf(fen);
    if (i >= 0 && evals[i]) return Promise.resolve(evals[i]);
    if (evalCache.has(fen)) return evalCache.get(fen);
    const ch = new Chess(fen);
    const p = (ch.isCheckmate() || ch.isStalemate() || ch.isDraw()) ? Promise.resolve(terminalEval(fen))
      : getEngine().analyse(fen, { depth: Math.min(settings.depth, 16), multipv: 2 }).then((r) => ({ ...r, lines: r.lines.map((l) => ({ ...l, pv: l.pv.slice(0, 12) })) }));
    evalCache.set(fen, p);
    return p;
  }
  async function analyseVarMove(V, i) {
    const m = V.moves[i];
    if (m.c || m._busy) return;
    m._busy = true;
    try {
      const before = i ? (V.moves[i - 1].ev || await evalFen(V.moves[i - 1].after)) : (evals[V.start] || await evalFen(positions[V.start]));
      if (i && !V.moves[i - 1].ev) V.moves[i - 1].ev = before;
      m.ev = await evalFen(m.after);
      m.c = classifyOne(m, before, m.ev);
    } catch (e) { console.warn(e); }
    m._busy = false;
    if (alive) { renderMoves(); update(); }
  }

  // ---------- making moves on the board ----------
  function onBoardMove(orig, dest) {
    if (retry) return onRetryMove(orig, dest);
    stopAuto();
    const n = node();
    const ch = new Chess(n.fen);
    const p = ch.get(orig);
    const promo = p && p.type === 'p' && (dest[1] === '8' || dest[1] === '1') ? 'q' : undefined;
    let m;
    try { m = ch.move({ from: orig, to: dest, promotion: promo }); } catch { m = null; }
    if (!m) return update();
    const uci = orig + dest + (promo || '');
    if (!cur) {
      const gm = game.moves[ply];
      if (gm && gm.from + gm.to + (gm.promotion || '') === uci) return go(ply + 1);
      const ex = vars.findIndex((V) => V.start === ply && V.moves[0].uci === uci);
      if (ex >= 0) cur = { v: ex, i: 0 };
      else { vars.push({ start: ply, moves: [moveFrom(m)], kind: 'user', returnPly: ply }); cur = { v: vars.length - 1, i: 0 }; }
    } else {
      const V = vars[cur.v], nxt = V.moves[cur.i + 1];
      if (nxt && nxt.uci === uci) cur = { v: cur.v, i: cur.i + 1 };
      else if (!nxt) { V.moves.push(moveFrom(m)); cur = { v: cur.v, i: cur.i + 1 }; }
      else {
        const prefix = V.moves.slice(0, cur.i + 1);
        const ex = vars.findIndex((W) => W.start === V.start && W.moves.length > prefix.length && prefix.every((x, k) => W.moves[k].uci === x.uci) && W.moves[prefix.length].uci === uci);
        if (ex >= 0) cur = { v: ex, i: prefix.length };
        else { vars.push({ start: V.start, moves: [...prefix, moveFrom(m)], kind: 'user', returnPly: V.returnPly }); cur = { v: vars.length - 1, i: prefix.length }; }
      }
    }
    explainOn = false; view = 'review';
    renderMoves(); update();
  }

  /** Insert an engine line as a variation and step into it. fromNode: line starts at the position *before* n.mv (best) or after it (threat). */
  function insertLine(pv, startFen, kind) {
    // locate the branch point
    let start, prefix = [], returnPly;
    if (!cur) {
      start = positions[ply - 1] === startFen ? ply - 1 : positions[ply] === startFen ? ply : positions.indexOf(startFen); returnPly = ply;
      if (start < 0) return;
    } else {
      const V = vars[cur.v];
      const idx = V.moves.findIndex((x) => x.after === startFen);
      start = V.start; returnPly = V.returnPly;
      prefix = startFen === positions[V.start] ? [] : V.moves.slice(0, idx + 1);
      if (idx < 0 && startFen !== positions[V.start]) return;
    }
    const ch = new Chess(startFen), line = [];
    for (const u of pv) { let m; try { m = ch.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { m = null; } if (!m) break; line.push(moveFrom(m)); }
    if (!line.length) return;
    if (!prefix.length && start < game.moves.length) {
      // a line that just follows the game isn't a variation
      const gm = game.moves[start];
      if (gm && gm.from + gm.to + (gm.promotion || '') === line[0].uci) { go(start + 1); return; }
    }
    const all = [...prefix, ...line];
    let ex = vars.findIndex((W) => W.start === start && W.moves.length >= all.length && all.every((x, k) => W.moves[k].uci === x.uci));
    if (ex < 0) { vars.push({ start, moves: all, kind, returnPly }); ex = vars.length - 1; }
    cur = { v: ex, i: prefix.length };
    explainOn = false;
    renderMoves(); update();
  }

  // ---------- navigation ----------
  const go = (to) => { clearRetry(); cur = null; explainOn = false; view = 'review'; ply = Math.max(0, Math.min(positions.length - 1, to)); update(); };
  function step(d) {
    if (retry) { clearRetry(); return update(); }
    explainOn = false; view = 'review';
    if (cur) {
      const V = vars[cur.v];
      const i = cur.i + d;
      if (i < 0) return go(V.start);
      if (i >= V.moves.length) { stopAuto(); return go(Math.min(V.returnPly + 1, positions.length - 1)); }
      cur = { v: cur.v, i }; return update();
    }
    if (ply + d > positions.length - 1) stopAuto();
    go(ply + d);
  }
  function stopAuto() { if (auto) { clearInterval(auto); auto = null; const b = $('#playBtn'); if (b) b.textContent = '⏵'; } }
  function startAuto(list) {
    stopAuto();
    if (list) {
      let k = 0; go(list[0]);
      auto = setInterval(() => { k++; if (k >= list.length) { stopAuto(); return; } go(list[k]); }, 3200);
    } else {
      if (!cur && ply >= positions.length - 1) go(0);
      auto = setInterval(() => step(1), 1300);
    }
    $('#playBtn').textContent = '⏸';
  }

  function playerBox(color) {
    const n = node();
    const name = (color === 'w' ? H.White : H.Black) || (color === 'w' ? 'White' : 'Black');
    const elo = color === 'w' ? H.WhiteElo : H.BlackElo;
    const capt = capturedBy(n.fen, color), other = capturedBy(n.fen, color === 'w' ? 'b' : 'w');
    const diff = capt.val - other.val;
    // clock: last main-line move by this colour at or before the current main ply
    const atPly = cur ? vars[cur.v].start : ply;
    let clk = null;
    if (hasClocks) { for (let i = atPly - 1; i >= 0; i--) if (game.moves[i].color === color && game.moves[i].clk != null) { clk = game.moves[i].clk; break; } if (clk == null) clk = baseClock; }
    const toMove = n.fen.split(' ')[1] === color;
    return `<span class="avatar ${color}">${esc(name[0].toUpperCase())}</span>
      <span class="pinfo"><span><b>${esc(name)}</b> ${elo ? `<span class="muted">(${esc(elo)})</span>` : ''}</span>
      <span class="capt">${capt.pieces.map((t) => `<i class="cp ${color === 'w' ? 'b' : 'w'}">${PIECE_GLYPH[t]}</i>`).join('')}${diff > 0 ? `<em>+${diff}</em>` : ''}</span></span>
      ${clk != null ? `<span class="clock ${toMove ? 'on' : ''}">${fmtClock(clk)}</span>` : ''}`;
  }

  function evalText(e) {
    if (!e) return '';
    if (e.mated) return e.mated === 'w' ? '0-1' : '1-0';
    if (e.mate != null) return `M${Math.abs(e.mate)}`;
    const v = (e.cp || 0) / 100;
    return (v > 0 ? '+' : '') + v.toFixed(2);
  }
  function setEvalBar(we) {
    const wp = we ? we.wp : 50;
    $('#evalbar').classList.toggle('flipped', orientation === 'black');
    $('#evalfill').style.height = wp + '%';
    $('#evaltext').textContent = evalText(we).replace(/^\+/, '').replace(/(\.\d)\d$/, '$1');
    $('#evaltext').className = wp >= 50 ? 'w' : 'b';
  }

  function keyPlies() {
    return classified.moves.map((c, i) => (c && KEY.includes(c.cls) ? i + 1 : 0)).filter(Boolean);
  }
  function summaryLine() {
    const cnt = (col, k) => classified.moves.filter((c, i) => c && c.cls === k && game.moves[i].color === col).length;
    const name = (col) => (col === 'w' ? H.White : H.Black) || (col === 'w' ? 'White' : 'Black');
    const res = H.Result === '1-0' ? 'w' : H.Result === '0-1' ? 'b' : null;
    const parts = [];
    if (res) {
      const loser = res === 'w' ? 'b' : 'w';
      const errs = cnt(loser, 'blunder') + cnt(loser, 'miss');
      parts.push(`${userColor && res === userColor ? 'You' : name(res)} won${errs ? `, helped by ${errs} big error${errs > 1 ? 's' : ''} from ${userColor && loser === userColor ? 'you' : name(loser)}` : ''}.`);
    } else if (H.Result === '1/2-1/2') parts.push('The game ended in a draw.');
    const bw = cnt('w', 'blunder'), bb = cnt('b', 'blunder');
    parts.push(bw + bb ? `There ${bw + bb === 1 ? 'was 1 blunder' : `were ${bw + bb} blunders`} in this game — let's find them.` : 'No blunders — a clean game!');
    return parts.join(' ');
  }

  // ---------- retry: find the better move yourself ----------
  let retry = null;
  function startRetry() {
    stopAuto();
    const n = node();
    retry = { back: cur ? { ...cur } : null, backPly: ply, fen: n.mv.before, color: n.mv.color, c: n.c, evB: n.evB, tries: 0, state: 'try', msg: '' };
    update();
  }
  function endRetry() {
    if (!retry) return;
    const r = retry; retry = null;
    cur = r.back; ply = r.backPly;
    update();
  }
  const clearRetry = () => { retry = null; };
  async function onRetryMove(orig, dest) {
    if (!retry || retry.state === 'checking') return;
    const ch = new Chess(retry.fen);
    const p = ch.get(orig);
    const promo = p && p.type === 'p' && (dest[1] === '8' || dest[1] === '1') ? 'q' : undefined;
    let m; try { m = ch.move({ from: orig, to: dest, promotion: promo }); } catch { m = null; }
    if (!m) return update();
    retry.tries++;
    const uci = orig + dest + (promo || '');
    const { c, evB } = retry;
    const bestWp = evB?.lines?.[0] ? winPct(evB.lines[0].cp, evB.lines[0].mate) : 50;
    let ok = uci === c.bestUci, label = ok ? 'best' : null;
    if (!ok && evB?.lines?.[1]?.pv[0] === uci && bestWp - winPct(evB.lines[1].cp, evB.lines[1].mate) < 2) { ok = true; label = 'excellent'; }
    if (!ok) {
      retry.state = 'checking'; retry.msg = `Checking ${m.san}…`;
      cg.set({ fen: ch.fen(), lastMove: [orig, dest], movable: { color: undefined, dests: new Map() } });
      update();
      const res = await evalFen(ch.fen());
      if (!retry) return;
      const l = res.lines?.[0];
      const wpAfter = ch.isCheckmate() ? 100 : l ? 100 - winPct(l.cp, l.mate) : 50;
      const loss = Math.max(0, bestWp - wpAfter) / 100;
      label = loss < 0.02 ? 'excellent' : loss < 0.05 ? 'good' : loss < 0.1 ? 'inaccuracy' : loss < 0.2 ? 'mistake' : 'blunder';
      ok = loss < 0.05;
    }
    retry.label = label;
    if (ok) {
      retry.state = 'right';
      retry.msg = label === 'best' ? `Correct! ${m.san} is the best move.` : `${m.san} works too — ${CLASSES[label].label.toLowerCase()}!`;
      retry.fenShown = ch.fen(); retry.last = [orig, dest];
    } else {
      retry.state = 'wrong';
      retry.msg = `${m.san} isn't it (${CLASSES[label].label.toLowerCase()}). Try again!`;
      setTimeout(() => { if (retry && retry.state === 'wrong') { retry.state = 'try'; update(); } }, 1200);
    }
    update();
  }
  function updateRetry() {
    const r = retry;
    const turn = r.color === 'w' ? 'white' : 'black';
    const shapes = r.hint ? [{ orig: r.c.bestUci.slice(0, 2), brush: 'green' }] : [];
    if (r.state === 'right') {
      cg.set({ fen: r.fenShown, lastMove: r.last, turnColor: turn === 'white' ? 'black' : 'white', movable: { color: undefined, dests: new Map() }, drawable: { autoShapes: [] }, highlight: { custom: new Map() } });
    } else if (r.state === 'checking' || r.state === 'wrong') {
      cg.set({ movable: { color: undefined, dests: new Map() }, drawable: { autoShapes: [] } });
    } else {
      cg.set({ fen: r.fen, turnColor: turn, lastMove: undefined, check: false, movable: { color: turn, dests: destsFor(r.fen) }, drawable: { autoShapes: shapes }, highlight: { custom: new Map() } });
    }
    $('.board').dataset.cls = r.state === 'right' ? (r.label || 'best') : r.state === 'wrong' ? 'blunder' : '';
    setEvalBar(r.evB ? whiteEval(r.evB, r.fen) : null);
    const who = userTurn(r.color) ? 'you' : (r.color === 'w' ? 'White' : 'Black');
    const head = r.state === 'right' ? `${classIcon(r.label || 'best')} <b>${esc(r.msg)}</b>`
      : r.state === 'wrong' ? `${classIcon(r.label || 'mistake')} <b>${esc(r.msg)}</b>`
      : r.state === 'checking' ? `<b>${esc(r.msg)}</b>` : `<b>Find a better move${who === 'you' ? '' : ` for ${who}`}</b>`;
    const body = r.state === 'try' ? `<p class="say">Make a move on the board.${r.tries ? ` Attempts: ${r.tries}.` : ''}</p>` : '';
    $('#coach').innerHTML = bubble(head, body) + `<div class="actions">
      ${r.state === 'right'
        ? `<button class="btn3d gray" id="rBest">⊙ Best line</button><button class="btn3d green" id="rExit">→ Continue</button>`
        : `<button class="btn3d gray" id="rHint" ${r.hint ? 'disabled' : ''}>💡 Hint</button><button class="btn3d gray" id="rShow">⊙ Show</button><button class="btn3d gray" id="rExit">✕ Cancel</button>`}</div>`;
    $('#rExit').onclick = endRetry;
    $('#rHint') && ($('#rHint').onclick = () => { retry.hint = true; update(); });
    const showBest = () => { const r2 = retry; retry = null; cur = r2.back; ply = r2.backPly; insertLine(r2.c.bestLine, r2.fen, 'best'); };
    $('#rShow') && ($('#rShow').onclick = showBest);
    $('#rBest') && ($('#rBest').onclick = showBest);
    drawGraph();
  }

  // ---------- coach bubble ----------
  function bubble(head, body, ev, tone) {
    return `<div class="bubble-row"><div class="coach-av">♞</div>
      <div class="bubble ${tone ? 'c-' + tone : ''}"><div class="bubble-head">${head}${ev ? `<span class="ev ${/^M|-/.test(ev) && !/^\+/.test(ev) ? 'dark' : ''}">${ev}</span>` : ''}</div>${body}</div></div>`;
  }
  function typeOut(key) {
    const el = $('#coach .say');
    if (!el || key === typedKey || matchMedia('(prefers-reduced-motion: reduce)').matches) { typedKey = key; return; }
    typedKey = key;
    const full = el.textContent; let i = 0;
    el.textContent = '';
    const t = setInterval(() => {
      if (!el.isConnected) return clearInterval(t);
      i = Math.min(full.length, i + 2);
      el.textContent = full.slice(0, i);
      if (i >= full.length) clearInterval(t);
    }, 16);
  }

  function update() {
    if (retry) return updateRetry();
    const n = node();
    const { fen, mv, c, evA } = n;
    const isEnd = n.main && ply === positions.length - 1;
    const notBest = c && !['best', 'great', 'brilliant', 'book'].includes(c.cls) && !c.isBest;
    const forced = mv && c && !BAD.includes(c.cls) && isForced(mv);
    const isUser = mv ? userTurn(mv.color) : true;

    // tactics + explanation
    let tac = [];
    if (mv && c) { try { tac = explainMove(mv, c, n.evB, evA, n.prevMv); } catch (e) { console.warn(e); tac = []; } }
    const sentences = tac.map((s) => persp(s, isUser));

    // board
    const shapes = [];
    if (notBest && c.bestUci && !explainOn) shapes.push({ orig: c.bestUci.slice(0, 2), dest: c.bestUci.slice(2, 4), brush: 'green' });
    if (explainOn && tac.shapes) shapes.push(...tac.shapes);
    const nextBest = !n.main && evA?.lines?.[0]?.pv?.[0] && !new Chess(fen).isGameOver() ? evA.lines[0] : null;
    if (nextBest && !explainOn) { const u = nextBest.pv[0]; shapes.push({ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: 'blue' }); }
    if (showEngine && evA?.lines?.[0]?.pv[0]) { const u = evA.lines[0].pv[0]; shapes.push({ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: 'paleBlue' }); }
    if (mv && c) shapes.push({ orig: mv.to, customSvg: { html: boardBadge(forced ? 'best' : c.cls) } });
    const ch = new Chess(fen);
    const turn = ch.turn() === 'w' ? 'white' : 'black';
    cg.set({
      fen, orientation, turnColor: turn, lastMove: mv ? [mv.from, mv.to] : undefined,
      check: ch.inCheck() ? turn : false,
      movable: { color: turn, dests: destsFor(fen) },
      drawable: { autoShapes: shapes },
      highlight: { custom: explainOn && tac.hl ? tac.hl : new Map() },
    });
    $('.board').dataset.cls = c ? c.cls : (cur ? 'variation' : '');
    const we = evA ? whiteEval(evA, fen) : null;
    setEvalBar(we);
    const topColor = orientation === 'white' ? 'b' : 'w';
    $('#pTop').innerHTML = playerBox(topColor);
    $('#pBot').innerHTML = playerBox(topColor === 'w' ? 'b' : 'w');

    // coach
    let html = '';
    const done = evals.every(Boolean);
    if (view === 'highlights') html = highlightsHtml();
    else if (view === 'report') html = reportHtml();
    else if (!mv) {
      const op = classified.opening;
      html = bubble(`<b>${done ? "Let's review this game!" : 'Analysing your game…'}</b>`,
        `<p class="say">${esc(done ? summaryLine() : 'This takes a minute — you can start stepping through the moves already.')}</p>${op ? `<p class="muted small">Opening: ${esc(op[1])}</p>` : ''}`);
      html += `<div class="actions"><button class="btn3d gray" id="hlBtn" ${done ? '' : 'disabled'}>★ Highlights</button><button class="btn3d gray" id="repBtn" ${done ? '' : 'disabled'}>📋 Report</button><button class="btn3d green grow" id="nextBtn">→ Start Review</button></div>`;
      if (op) html += `<div class="actions"><button class="btn3d gray grow" id="learnBtn">🎓 Learn This Line — ${esc(op[1].split(':')[0])}</button></div>`;
    } else if (!c) {
      html = bubble(`<b>${esc(moveLabel(mv.before, mv.san))}</b>`, '<p class="muted">Analysing…</p>');
      html += `<div class="actions"><button class="btn3d green grow" id="nextBtn">→ Next</button></div>`;
    } else {
      const cls = forced ? 'forced' : c.cls;
      const K = CLASSES[c.cls];
      const line = coachLine(mv, c, { isUser, prevMv: n.prevMv, seed: (cur ? cur.i + 7 * cur.v : ply), sentences, opening: classified.opening?.[1] });
      const extra = sentences.filter((s) => s !== line);
      // why the engine's line works (for Best/threat lines, and for the move you should have played)
      if (!n.main && ['best', 'great', 'brilliant', 'excellent'].includes(c.cls) && n.evB?.lines?.[0]?.pv) { const idea = lineIdea(mv.before, n.evB.lines[0].pv); if (idea && !extra.includes(idea)) extra.push(idea); }
      if (BAD.includes(c.cls) && c.bestLine?.length) { const idea = lineIdea(mv.before, c.bestLine); if (idea) { const k = extra.findIndex((x) => /was the better move/.test(x)); const t = `Better was ${c.bestSan}. ${idea}`; if (k >= 0) extra[k] = t; else extra.push(t); } }
      const canExplain = !ch.isCheckmate() && extra.length > 0 || (tac.shapes && tac.shapes.length > 0) || (tac.hl && tac.hl.size > 0);
      const evTxt = evalText(we);
      let body = `<p class="say">${esc(line)}</p>`;
      if (explainOn) {
        body += extra.map((s) => `<p class="exp">${esc(s)}</p>`).join('');
        if (BAD.includes(c.cls) && evA?.lines?.[0]?.pv?.length) body += `<button class="linkbtn" id="threatBtn">▶ Show how it's punished: ${esc(pvToSan(fen, evA.lines[0].pv, 4).join(' '))}</button>`;
      }
      if (!n.main && nextBest) body += `<p class="nextbest">Best now: <b>${esc(uciToSan(fen, nextBest.pv[0]))}</b> <span class="muted">(${esc(evalText(whiteEval(evA, fen)))})</span> <button class="linkbtn" id="nextBestBtn">show line</button></p>`;
      if (n.main && c.cls === 'book' && classified.moves[ply] && classified.moves[ply].cls !== 'book') body += `<p class="muted small">Opening: ${esc(classified.opening?.[1] || '')}</p><button class="linkbtn" id="learnBtn">🎓 Learn This Line</button>`;
      if (skillHere(n)) body += `<p class="skill-pop">${skillHere(n)}</p>`;
      if (!n.main) body += `<p class="muted small">Variation · <button class="linkbtn" id="backMain">back to the game</button></p>`;
      html = bubble(`${classIcon(forced ? 'best' : c.cls)} <b>${esc(mv.san)}</b> <span style="color:${K.color}">${HEADLINE[cls]}</span>`, body, evTxt, c.cls);
      const great = ['great', 'brilliant'].includes(c.cls);
      const ex = canExplain ? `<button class="btn3d gray ${explainOn ? 'on' : ''}" id="explainBtn">💡 Explain</button>` : '';
      const best = notBest && c.bestLine?.length ? `<button class="btn3d gray" id="bestBtn">⊙ Best</button>` : '';
      const retryB = BAD.includes(c.cls) ? `<button class="btn3d gray icon" id="retryBtn" title="Retry — find the better move yourself">↻</button>` : '';
      const gameOver = ch.isGameOver();
      if ((isEnd || gameOver) && n.main) {
        html += `<div class="actions">${ex}<button class="btn3d gray" id="repBtn">📋 Report</button><button class="btn3d green grow" id="shareBtn">⤴ Share</button><button class="btn3d gray grow" id="newBtn">＋ New review</button></div>`;
      } else {
        const nextCls = BAD.includes(c.cls) ? 'gray' : 'green';
        html += `<div class="actions">${ex}${best}${great ? `<button class="btn3d gray" id="shareBtn">⤴ Share</button>` : ''}<button class="btn3d ${nextCls} grow" id="nextBtn">→ Next</button>${retryB}</div>`;
      }
    }
    $('#coach').innerHTML = html;
    const on = (id, f) => { const el = document.getElementById(id); if (el) el.onclick = f; };
    on('nextBtn', () => { stopAuto(); step(1); });
    on('explainBtn', () => { explainOn = !explainOn; update(); });
    on('bestBtn', () => { stopAuto(); insertLine(c.bestLine, mv.before, 'best'); });
    on('threatBtn', () => { stopAuto(); insertLine(evA.lines[0].pv, fen, 'threat'); });
    on('retryBtn', startRetry);
    on('backMain', () => go(vars[cur.v].returnPly));
    on('nextBestBtn', () => { stopAuto(); insertLine(evA.lines[0].pv, fen, 'best'); });
    on('learnBtn', () => { location.hash = '#/learn/g/' + id; });
    on('repBtn', () => { stopAuto(); view = 'report'; update(); });
    bindReport();
    on('shareBtn', shareReview);
    on('newBtn', () => { location.hash = '#/'; });
    on('hlBtn', () => { view = 'highlights'; update(); });
    bindHighlights();
    typeOut(view + n.key);

    // move list cursor
    document.querySelectorAll('#moves .mv').forEach((el) => el.classList.toggle('cur', cur ? el.dataset.v === `${cur.v}.${cur.i}` : +el.dataset.ply === ply && !el.dataset.v));
    const curEl = $('#moves .mv.cur'), box = $('#moves');
    if (curEl) {
      const top = curEl.offsetTop;
      if (top < box.scrollTop) box.scrollTop = top - 4;
      else if (top + curEl.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + curEl.offsetHeight - box.clientHeight + 4;
    }
    if (cur && !n.c) analyseVarMove(vars[cur.v], cur.i);
    drawGraph();
  }

  // ---------- report: report card, takeaways, skills ----------
  let repColor = null, earnedCache = null, claimed = null;
  const earned = () => {
    if (!userColor || !evals.every(Boolean)) return [];
    if (!earnedCache) earnedCache = skillsInGame(game, classified, userColor);
    return earnedCache;
  };
  function skillHere(n) {
    if (!n.main || !n.mv) return '';
    const e = earned().filter((x) => x.ply === ply);
    return e.map((x) => `+1 ${x.skill.icon} ${esc(x.skill.cat)} · ${esc(x.skill.name)}`).join('<br>');
  }
  function claimIfDone() {
    if (claimed || !userColor || !evals.every(Boolean)) return;
    claimed = claimSkills(id, earned());
    if (claimed.mastered.length) toast(`🎉 Skill mastered: ${claimed.mastered.map((s) => s.name).join(', ')}`, 5000);
  }
  function reportHtml() {
    const col = repColor || userColor || (orientation === 'white' ? 'w' : 'b');
    const R = buildReport(game, evals, classified, col, ratings);
    const name = (c) => esc((c === 'w' ? H.White : H.Black) || (c === 'w' ? 'White' : 'Black'));
    const you = userColor === col;
    const cell = (label, v) => { const g = grade(v); return `<div class="rc-cell ${g ? g[2] : 'na'}"><span class="rc-label">${label}</span><b>${v == null ? '–' : v.toFixed(0)}</b><span class="rc-grade">${g ? g[1] : 'Not reached'}</span></div>`; };
    const sk = col === userColor ? earned() : skillsInGame(game, classified, col);
    const bySkill = {}; sk.forEach((x) => { bySkill[x.skill.id] = bySkill[x.skill.id] || { s: x.skill, n: 0 }; bySkill[x.skill.id].n++; });
    return `<div class="hl-view rep"><div class="hl-head"><b>📋 Report</b>
      <span class="seg-wrap"><button class="seg ${col === 'w' ? 'on' : ''}" data-rc="w">${name('w')}</button><button class="seg ${col === 'b' ? 'on' : ''}" data-rc="b">${name('b')}</button></span>
      <button class="btn3d gray icon" id="hlClose" title="Close">✕</button></div>
      <div class="hl-list">
        <div class="rc-grid">${cell('Openings', R.card.openings)}${cell('Tactics', R.card.tactics)}${cell('Strategy', R.card.strategy)}${cell('Endgame', R.card.endgame)}</div>
        ${R.takeaways.length ? `<h4>${you ? 'What you could have done better' : 'Where it went wrong'}</h4>${R.takeaways.map((t) => `<div class="tk">${classIcon(t.cls, 'sm')}<div><b>${esc(moveLabel(t.fen, t.san))}</b> <span class="muted">${esc(persp(t.text, you || !userColor))}</span>${t.better ? ` <span class="tk-better">Better: <b>${esc(t.better)}</b></span>` : ''}
          <div class="tk-act"><button class="linkbtn" data-go="${t.ply}">See it</button>${you || !userColor ? `<button class="linkbtn" data-retry="${t.ply}">↻ Retry</button>` : ''}</div></div></div>`).join('')}` : '<p class="muted">No real mistakes — well played!</p>'}
        ${R.focus ? `<div class="focus"><b>🎯 Focus: ${esc(R.focus.label)}</b><p>${esc(R.focus.tip)}</p></div>` : ''}
        ${R.strengths.length ? `<h4>Strengths</h4><ul class="strengths">${R.strengths.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${Object.keys(bySkill).length ? `<h4>Skills shown ${col === userColor ? `<span class="muted small">+${sk.length} points</span>` : ''}</h4><div class="sk-chips">${Object.values(bySkill).map((x) => `<span class="sk-chip" title="${esc(x.s.desc)}">${x.s.icon} ${esc(x.s.name)} <b>+${x.n}</b></span>`).join('')}</div>` : ''}
        <div class="actions">${classified.opening ? '<button class="btn3d gray grow" id="learnBtn">🎓 Learn This Line</button>' : ''}<a class="btn3d gray grow" href="#/stats">📊 All your stats</a></div>
      </div></div>`;
  }
  function bindReport() {
    document.querySelectorAll('[data-rc]').forEach((b) => (b.onclick = () => { repColor = b.dataset.rc; update(); }));
    document.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(+b.dataset.go)));
    document.querySelectorAll('[data-retry]').forEach((b) => (b.onclick = () => { go(+b.dataset.retry); startRetry(); }));
  }

  // ---------- highlights ----------
  function highlightsHtml() {
    const keys = keyPlies();
    const last = positions.length - 1;
    const items = [...keys];
    if (!items.includes(last)) items.push(last);
    const cards = items.map((p) => {
      const mv = game.moves[p - 1], c = classified.moves[p - 1];
      if (!mv || !c) return '';
      const isUser = userTurn(mv.color);
      let tac = []; try { tac = explainMove(mv, c, evals[p - 1], evals[p], game.moves[p - 2]).map((s) => persp(s, isUser)); } catch { /* ignore */ }
      const line = coachLine(mv, c, { isUser, prevMv: game.moves[p - 2], seed: p, sentences: tac });
      return `<button class="hl-card" data-hl="${p}">${classIcon(c.cls, 'sm')}<span class="hl-txt"><b>${esc(moveLabel(mv.before, mv.san))}</b> <span style="color:${CLASSES[c.cls].color}">${HEADLINE[c.cls]}</span>
        <span class="muted">${esc(line)}</span></span>${userColor ? `<span class="who ${isUser ? 'me' : ''}">${isUser ? 'You' : 'Opp'}</span>` : ''}</button>`;
    }).join('');
    return `<div class="hl-view"><div class="hl-head"><b>★ Highlights</b><span class="muted small">${keys.length} key moment${keys.length === 1 ? '' : 's'}${earned().length ? ` · <span class="skill-pts">+${earned().length} skill pts</span>` : ''}</span>
      <button class="btn3d green" id="hlPlay">⏵ Play</button><button class="btn3d gray icon" id="hlClose" title="Close">✕</button></div>
      <div class="hl-list">${cards || '<p class="muted">No big moments — a clean game.</p>'}</div></div>`;
  }
  function bindHighlights() {
    document.querySelectorAll('[data-hl]').forEach((b) => (b.onclick = () => { stopAuto(); go(+b.dataset.hl); }));
    const p = $('#hlPlay'); if (p) p.onclick = () => { const k = keyPlies(); if (k.length) startAuto(k); };
    const x = $('#hlClose'); if (x) x.onclick = () => { view = 'review'; update(); };
  }

  async function shareReview() {
    const link = rec.url && /^https?:/.test(rec.url) ? `${location.origin}${location.pathname}?url=${encodeURIComponent(rec.url)}` : location.href;
    const title = `${H.White || 'White'} vs ${H.Black || 'Black'} — game review`;
    try {
      if (navigator.share) await navigator.share({ title, url: link });
      else { await navigator.clipboard.writeText(link); toast('Review link copied'); }
    } catch { /* cancelled */ }
  }

  // ---------- move list (with variations) ----------
  function varHtml(V, vi) {
    let h = `<div class="vline ${V.kind}">`;
    V.moves.forEach((m, i) => {
      const p = m.before.split(' ');
      const num = p[1] === 'w' ? `${p[5]}.` : i === 0 ? `${p[5]}...` : '';
      h += `${num ? `<span class="vnum">${num}</span>` : ''}<span class="mv" data-v="${vi}.${i}">${m.c && m.c.cls !== 'best' && m.c.cls !== 'excellent' && m.c.cls !== 'good' ? classIcon(m.c.cls, 'xs') : ''}<span class="san">${esc(m.san)}</span></span>`;
    });
    return h + `<button class="vdel" data-del="${vi}" title="Remove line">✕</button></div>`;
  }
  function renderMoves() {
    let h = '';
    for (let i = 0; i < game.moves.length; i += 2) {
      h += `<div class="mrow"><span class="num">${i / 2 + 1}.</span>`;
      for (const j of [i, i + 1]) {
        const m = game.moves[j];
        if (!m) { h += '<span></span>'; continue; }
        const c = classified.moves[j];
        const showIcon = c && !['best', 'excellent', 'good'].includes(c.cls);
        h += `<span class="mv" data-ply="${j + 1}">${showIcon ? classIcon(c.cls, 'xs') : c ? '<i class="cicon xs blank"></i>' : '<i class="cicon xs pending"></i>'}<span class="san">${esc(m.san)}</span></span>`;
      }
      h += '</div>';
      vars.forEach((V, vi) => { if (V.moves.length && (V.start === i || V.start === i + 1)) h += varHtml(V, vi); });
    }
    if (H.Result && H.Result !== '*') {
      h += `<div class="mresult"><b>${esc(H.Result)}</b>${H.Termination ? ` <span class="muted small">${esc(H.Termination)}</span>` : ''}</div>
        <div class="actions end"><button class="btn3d gray grow" id="hlBtn2">★ Highlights</button><button class="btn3d gray grow" id="repBtn2">📋 Report</button><button class="btn3d gray grow" id="newBtn2">＋ New review</button></div>`;
    }
    $('#moves').innerHTML = h;
    $('#moves').querySelectorAll('.mv').forEach((el) => (el.onclick = () => {
      stopAuto(); clearRetry(); explainOn = false; view = 'review';
      if (el.dataset.v) { const [v, i] = el.dataset.v.split('.').map(Number); cur = { v, i }; update(); } else go(+el.dataset.ply);
    }));
    $('#moves').querySelectorAll('[data-del]').forEach((b) => (b.onclick = (e) => {
      e.stopPropagation();
      const vi = +b.dataset.del;
      if (cur && cur.v === vi) { const s = vars[vi].start; cur = null; ply = s; }
      vars[vi].moves = [];
      renderMoves(); update();
    }));
    const hb = $('#hlBtn2'); if (hb) hb.onclick = () => { stopAuto(); view = 'highlights'; update(); $('#coach').scrollIntoView({ block: 'nearest' }); };
    const rb = $('#repBtn2'); if (rb) rb.onclick = () => { stopAuto(); view = 'report'; update(); $('#coach').scrollIntoView({ block: 'nearest' }); };
    const nb = $('#newBtn2'); if (nb) nb.onclick = () => { location.hash = '#/'; };
  }

  function renderSummary() {
    const counts = { w: {}, b: {} };
    classified.moves.forEach((c, i) => { if (c) { const col = game.moves[i].color; counts[col][c.cls] = (counts[col][c.cls] || 0) + 1; } });
    const done = evals.every(Boolean);
    const fmt = (a) => (a == null ? '–' : a.toFixed(1));
    const est = (col) => {
      const n = (k) => counts[col][k] || 0;
      const r = estimateRating(acc[col], { rating: ratings[col], blunders: n('blunder') + n('miss'), mistakes: n('mistake') });
      return r && done ? r : '–';
    };
    const nm = (c) => esc((c === 'w' ? H.White : H.Black) || (c === 'w' ? 'White' : 'Black'));
    $('#summary').innerHTML = `
      <div class="sum-grid">
        <span></span><span class="sum-name">${nm('w')}</span><span class="sum-name">${nm('b')}</span>
        <span class="sum-label">Accuracy</span><span class="accbox w">${fmt(acc.w)}</span><span class="accbox b">${fmt(acc.b)}</span>
      </div>
      <div class="counts">${CLASS_ORDER.map((k) => `<div class="crow"><span class="clabel">${CLASSES[k].label}</span>
        <span class="cnum" style="color:${(counts.w[k] || 0) ? CLASSES[k].color : ''}">${counts.w[k] || 0}</span>${classIcon(k, 'sm')}<span class="cnum" style="color:${(counts.b[k] || 0) ? CLASSES[k].color : ''}">${counts.b[k] || 0}</span></div>`).join('')}</div>
      <div class="sum-grid est"><span class="sum-label">Game rating</span><span class="ratebox">${est('w')}</span><span class="ratebox">${est('b')}</span></div>
      ${classified.opening ? `<div class="opening"><span class="muted">Opening</span> ${esc(classified.opening[1])}</div>` : ''}`;
  }

  function drawGraph() {
    const svg = $('#graph');
    const n = positions.length;
    const W = 600, Hh = 120;
    const x = (i) => (n <= 1 ? 0 : (i / (n - 1)) * W);
    const pts = [];
    for (let i = 0; i < n; i++) {
      if (!evals[i]) break;
      pts.push([x(i), Hh - (whiteEval(evals[i], positions[i]).wp / 100) * Hh]);
    }
    let s = `<rect width="${W}" height="${Hh}" fill="#403d39"/>`;
    if (pts.length) {
      const d = `M0,${Hh} ` + pts.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ') + ` L${pts[pts.length - 1][0].toFixed(1)},${Hh} Z`;
      s += `<path d="${d}" fill="#fff"/>`;
    }
    s += `<line x1="0" x2="${W}" y1="${Hh / 2}" y2="${Hh / 2}" stroke="#8b8987" stroke-width="1" opacity=".6"/>`;
    const cx = x(cur ? vars[cur.v].start : ply);
    s += `<line x1="${cx}" x2="${cx}" y1="0" y2="${Hh}" stroke="#81b64c" stroke-width="2.5"/>`;
    classified.moves.forEach((c, i) => {
      if (!c || !KEY.includes(c.cls) || !pts[i + 1]) return;
      s += `<circle cx="${pts[i + 1][0]}" cy="${pts[i + 1][1]}" r="5" fill="${CLASSES[c.cls].color}" stroke="#fff" stroke-width="1.5"/>`;
    });
    svg.innerHTML = s;
  }
  $('#graph').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    stopAuto();
    go(Math.round(((e.clientX - r.left) / r.width) * (positions.length - 1)));
  };

  function recompute() {
    classified = classifyGame(game, evals, book);
    acc = gameAccuracy(game, evals, classified, ratings);
    earnedCache = null; claimIfDone();
    renderMoves(); renderSummary();
    update();
  }

  document.querySelectorAll('[data-nav]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.nav;
    if (a === 'flip') { orientation = orientation === 'white' ? 'black' : 'white'; return update(); }
    if (a === 'play') return auto ? stopAuto() : startAuto();
    stopAuto();
    if (a === 'first') go(0); else if (a === 'prev') step(-1); else if (a === 'next') step(1); else if (a === 'last') go(positions.length - 1);
  }));
  const onKey = (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft') { stopAuto(); step(-1); } else if (e.key === 'ArrowRight') { stopAuto(); step(1); }
    else if (e.key === ' ') { auto ? stopAuto() : startAuto(); }
    else if (e.key === 'Escape' && retry) endRetry();
    else if (e.key === 'Escape' && cur) go(vars[cur.v].returnPly);
    else if (e.key === 'Escape' && view === 'highlights') { view = 'review'; update(); }
    else if (e.key === 'Home') go(0); else if (e.key === 'End') go(positions.length - 1); else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  $('#showEngine').onchange = (e) => { showEngine = e.target.checked; update(); };
  $('#copyPgn').onclick = async () => { try { await navigator.clipboard.writeText(rec.pgn); toast('PGN copied'); } catch { toast('Copy failed'); } };
  $('#reanalyse').onclick = () => { rec.evals = []; rec.complete = false; rec.depth = settings.depth; saveGame(rec); route(); };

  cleanup = () => { alive = false; stopAuto(); document.removeEventListener('keydown', onKey); if (engine) engine.stop(); cg.destroy(); };

  recompute();
  if (startPly) go(startPly);

  // ---- analysis loop ----
  const todo = positions.map((_, i) => i).filter((i) => !evals[i]);
  if (!todo.length) { $('#progress').hidden = true; return; }
  const eng = getEngine();
  const depth = settings.depth;
  const t0 = performance.now();
  let lastSave = 0;
  for (const i of todo) {
    if (!alive) return;
    const fen = positions[i];
    const ch = new Chess(fen);
    let res;
    if (ch.isGameOver() && (ch.isCheckmate() || ch.isStalemate())) res = terminalEval(fen);
    else {
      res = await eng.analyse(fen, { depth, multipv: 2 });
      if (!alive) return;
      res.lines = res.lines.map((l) => ({ ...l, pv: l.pv.slice(0, 12) }));
    }
    evals[i] = res;
    const doneN = evals.filter(Boolean).length;
    const el = performance.now() - t0;
    const left = todo.length - (todo.indexOf(i) + 1);
    $('#progfill').style.width = (doneN / positions.length) * 100 + '%';
    $('#progtext').textContent = `${eng.name} · depth ${depth} · ${doneN}/${positions.length}` +
      (left ? ` · ~${Math.ceil((el / (todo.indexOf(i) + 1)) * left / 1000)}s left` : '');
    recompute();
    if (performance.now() - lastSave > 2000) { lastSave = performance.now(); rec.evals = evals; rec.depth = depth; saveGame(rec); }
  }
  rec.evals = evals; rec.depth = depth; rec.complete = true; saveGame(rec);
  $('#progress').hidden = true;
  toast('Review complete');
}

// ---------------- boot ----------------
function boot() {
  const p = new URLSearchParams(location.search);
  const shared = ['url', 'text', 'title', 'pgn'].map((k) => p.get(k)).filter(Boolean).join('\n');
  if (shared) history.replaceState(null, '', location.pathname + '#/');
  route();
  if (shared) handleInput(shared);

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register(BASE + 'sw.js').then((reg) => {
      // First visit: reload once the SW controls the page so multi-threaded Stockfish can be used.
      if (!navigator.serviceWorker.controller && !window.crossOriginIsolated && !sessionStorage.getItem('coi-reload')) {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (location.hash.startsWith('#/review')) return; // don't interrupt an analysis
          sessionStorage.setItem('coi-reload', '1'); location.reload();
        });
      }
      return reg;
    }).catch(console.warn);
  }
}
boot();
