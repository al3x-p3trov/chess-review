import { Chessground } from 'chessground';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';
import { Chess } from 'chess.js';
import { Engine } from './engine.js';
import {
  CLASSES, CLASS_ORDER, classifyGame, gameAccuracy, whiteEval, terminalEval, pvToSan, explain, coachBody, estimateRating, winPct,
} from './analysis.js';
import { explainMove } from './tactics.js';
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
  const [page, id] = h.split('/');
  if (page === 'review' && id) renderReview(id);
  else renderHome();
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
const HEADLINE = { brilliant: "is brilliant", great: "is a great move", best: "is best", excellent: "is excellent", good: "is good", book: "is a book move", inaccuracy: "is an inaccuracy", mistake: "is a mistake", miss: "is a miss", blunder: "is a blunder" };

function classIcon(cls, size = 'md') {
  const K = CLASSES[cls];
  return `<span class="cicon ${size}" style="background:${K.color}" title="${K.label}">${K.sym}</span>`;
}

function boardBadge(cls) {
  // drawn in a 100x100 box whose origin is the square's centre (origin = square top-left; overflow visible via CSS)
  const K = CLASSES[cls];
  return `<g class="cbadge"><circle cx="84" cy="16" r="17" fill="${K.color}" stroke="#fff" stroke-width="3"/>` +
    `<text x="84" y="16" text-anchor="middle" dominant-baseline="central" font-size="${K.sym.length > 1 && /[!?]/.test(K.sym) ? 17 : 18}" font-weight="800" fill="#fff" font-family="system-ui,sans-serif">${K.sym}</text></g>`;
}

async function renderReview(id) {
  const rec = getGame(id);
  if (!rec) { location.hash = '#/'; return; }
  const game = parseGame(rec.pgn);
  const H = { ...game.headers };
  for (const k of ['White', 'Black', 'WhiteElo', 'BlackElo']) if (!H[k] || H[k] === '?') delete H[k];
  const positions = [game.startFen, ...game.moves.map((m) => m.after)];
  const evals = rec.evals && rec.evals.length === positions.length && rec.depth >= settings.depth ? rec.evals : new Array(positions.length).fill(null);
  const book = await getOpenings();

  const me = [settings.chesscomUser, settings.lichessUser].filter(Boolean).map((s) => s.toLowerCase());
  let orientation = me.includes((H.Black || '').toLowerCase()) ? 'black' : 'white';
  let ply = 0;
  let classified = { moves: [] };
  let acc = {};
  let alive = true;
  let showEngine = true;
  let variation = null; // { kind, label, fens, ucis, sans, idx, score, startPly, timer }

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
        <div class="graph-wrap"><svg id="graph" viewBox="0 0 600 120" preserveAspectRatio="none"></svg></div>
        <div class="summary" id="summary"></div>
        <div class="moves" id="moves"></div>
        <div class="tools">
          <label class="chk"><input type="checkbox" id="showEngine" checked /> Engine arrow</label>
          <button id="copyPgn" class="ghost sm">Copy PGN</button>
          ${rec.url && /^https?:/.test(rec.url) ? `<a class="ghost btn sm" href="${esc(rec.url)}" target="_blank" rel="noopener">Original ↗</a>` : ''}
          <button id="reanalyse" class="ghost sm">Re-analyse</button>
        </div>
      </div>
      <div class="gr-foot">
        <button data-nav="flip" title="Flip board" class="navb">⇅</button>
        <button data-nav="first" title="Start" class="navb">⏮</button>
        <button data-nav="prev" title="Back (←)" class="navb">◀</button>
        <button data-nav="next" title="Forward (→)" class="navb">▶</button>
        <button data-nav="last" title="End" class="navb">⏭</button>
      </div>
    </aside>
  </div>`;

  const cg = Chessground($('#board'), {
    fen: game.startFen, orientation, viewOnly: false, coordinates: true,
    movable: { free: false, color: undefined, dests: new Map() }, draggable: { showGhost: true }, premovable: { enabled: false },
    animation: { enabled: true, duration: 180 },
    drawable: { enabled: false, visible: true },
  });

  function playerBox(color) {
    const name = color === 'w' ? H.White : H.Black;
    const elo = color === 'w' ? H.WhiteElo : H.BlackElo;
    const nm = name || (color === 'w' ? 'White' : 'Black');
    return `<span class="avatar ${color}">${esc(nm[0].toUpperCase())}</span><b>${esc(nm)}</b> ${elo ? `<span class="muted">(${esc(elo)})</span>` : ''}`;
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
    const bar = $('#evalbar');
    bar.classList.toggle('flipped', orientation === 'black');
    $('#evalfill').style.height = wp + '%';
    $('#evaltext').textContent = evalText(we).replace(/^\+/, '').replace(/(\.\d)\d$/, '$1');
    $('#evaltext').className = wp >= 50 ? 'w' : 'b';
  }

  const moveNum = (i) => `${Math.floor(i / 2) + 1}${i % 2 === 0 ? '.' : '...'}`;
  // move number label for a fen + san (used in variations)
  const fenMoveLabel = (fen) => { const p = fen.split(' '); return p[1] === 'w' ? `${p[5]}.` : `${p[5]}...`; };

  // ---------- variations ----------
  function lineScoreWhite(line, fen) {
    if (!line) return null;
    const sign = fen.split(' ')[1] === 'w' ? 1 : -1;
    const cp = line.cp != null ? sign * line.cp : null;
    const mate = line.mate != null ? sign * line.mate : null;
    return { cp, mate, wp: winPctFromWhite(cp, mate) };
  }
  const winPctFromWhite = (cp, mate) => (mate != null ? (mate > 0 ? 100 : 0) : 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1));

  function startLine(kind) {
    stopAuto();
    const c = classified.moves[ply - 1];
    let start, line, label;
    if (kind === 'best') {
      if (!c || !c.bestLine?.length) return;
      start = positions[ply - 1]; line = evals[ply - 1]?.lines?.[0]; label = 'Best line';
    } else {
      line = evals[ply]?.lines?.[0];
      if (!line?.pv?.length) return;
      start = positions[ply]; label = 'Engine now';
    }
    const pv = kind === 'best' ? c.bestLine : line.pv;
    const ch = new Chess(start);
    const fens = [start], ucis = [], sans = [];
    for (const u of pv) {
      try { const m = ch.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); fens.push(ch.fen()); ucis.push(u); sans.push(m.san); } catch { break; }
    }
    if (!ucis.length) return;
    variation = { kind, label, fens, ucis, sans, idx: 0, score: lineScoreWhite(line, start), startPly: ply };
    vGo(1);
    startAuto();
  }
  function vGo(i) {
    if (!variation) return;
    variation.idx = Math.max(0, Math.min(variation.ucis.length, i));
    update();
  }
  function stopAuto() { if (variation?.timer) { clearInterval(variation.timer); variation.timer = null; } }
  function startAuto() {
    if (!variation) return;
    stopAuto();
    if (variation.idx >= variation.ucis.length) variation.idx = 0;
    variation.timer = setInterval(() => {
      if (!variation || variation.idx >= variation.ucis.length) { stopAuto(); update(); return; }
      vGo(variation.idx + 1);
      if (variation.idx >= variation.ucis.length) { stopAuto(); update(); }
    }, 1000);
    update();
  }
  function exitLine() { stopAuto(); variation = null; update(); }

  // ---------- main view ----------
  function keyPlies() {
    const K = ['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'];
    return classified.moves.map((c, i) => (c && K.includes(c.cls) ? i + 1 : 0)).filter(Boolean);
  }

  function summaryLine() {
    const cnt = (col, k) => classified.moves.filter((c, i) => c && c.cls === k && game.moves[i].color === col).length;
    const name = (col) => (col === 'w' ? H.White : H.Black) || (col === 'w' ? 'White' : 'Black');
    const res = H.Result === '1-0' ? 'w' : H.Result === '0-1' ? 'b' : null;
    const parts = [];
    if (res) {
      const loser = res === 'w' ? 'b' : 'w';
      const errs = cnt(loser, 'blunder') + cnt(loser, 'miss');
      parts.push(`${name(res)} won${errs ? `, helped by ${errs} big error${errs > 1 ? 's' : ''} from ${name(loser)}` : ''}.`);
    } else if (H.Result === '1/2-1/2') parts.push('The game ended in a draw.');
    const bw = cnt('w', 'blunder'), bb = cnt('b', 'blunder');
    if (bw + bb) parts.push(`There ${bw + bb === 1 ? 'was 1 blunder' : `were ${bw + bb} blunders`} in this game — let's find them.`);
    else parts.push('No blunders — a clean game!');
    return parts.join(' ');
  }

  // ---------- retry: find the better move yourself ----------
  let retry = null; // { ply, fen, color, tries, state: 'try'|'wrong'|'right'|'checking', msg }
  function startRetry() {
    stopAuto(); variation = null;
    const mvR = game.moves[ply - 1];
    retry = { ply, fen: mvR.before, color: mvR.color, tries: 0, state: 'try', msg: '' };
    update();
  }
  function endRetry() {
    retry = null;
    cg.set({ movable: { color: undefined, dests: new Map() } });
    update();
  }
  function retryDests(fen) {
    const ch = new Chess(fen), d = new Map();
    for (const m of ch.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); }
    return d;
  }
  async function onRetryMove(orig, dest) {
    if (!retry || retry.state === 'checking') return;
    const ch = new Chess(retry.fen);
    const p = ch.get(orig);
    const promo = p && p.type === 'p' && (dest[1] === '8' || dest[1] === '1') ? 'q' : undefined;
    const m = ch.move({ from: orig, to: dest, promotion: promo });
    if (!m) return;
    retry.tries++;
    const uci = orig + dest + (promo || '');
    const c = classified.moves[retry.ply - 1];
    const evB = evals[retry.ply - 1];
    const bestWp = evB?.lines?.[0] ? winPct(evB.lines[0].cp, evB.lines[0].mate) : 50;
    let ok = uci === c.bestUci, label = ok ? 'best' : null;
    if (!ok && evB?.lines?.[1]?.pv[0] === uci && bestWp - winPct(evB.lines[1].cp, evB.lines[1].mate) < 2) { ok = true; label = 'excellent'; }
    if (!ok) {
      retry.state = 'checking'; retry.msg = `Checking ${m.san}…`; update();
      cg.set({ fen: ch.fen(), lastMove: [orig, dest], movable: { color: undefined } });
      const res = await getEngine().analyse(ch.fen(), { depth: 12, multipv: 1 });
      if (!retry) return;
      const l = res.lines[0];
      const wpAfter = ch.isCheckmate() ? 100 : l ? 100 - winPct(l.cp, l.mate) : 50;
      const loss = Math.max(0, bestWp - wpAfter) / 100;
      ok = loss < 0.02; label = ok ? 'excellent' : loss < 0.05 ? 'good' : loss < 0.1 ? 'inaccuracy' : loss < 0.2 ? 'mistake' : 'blunder';
      if (!ok && loss < 0.05) { ok = true; }
    }
    if (ok) {
      retry.state = 'right';
      retry.msg = label === 'best' ? `Correct! ${m.san} is the best move.` : `${m.san} works too — ${CLASSES[label].label.toLowerCase()}!`;
      retry.label = label; retry.fenShown = ch.fen(); retry.last = [orig, dest];
    } else {
      retry.state = 'wrong';
      retry.msg = `${m.san} isn't it (${CLASSES[label].label.toLowerCase()}). Try again!`;
      retry.label = label;
    }
    update();
    if (!ok) setTimeout(() => { if (retry && retry.state === 'wrong') { retry.state = 'try'; update(); } }, 1100);
  }
  function updateRetry() {
    const r = retry;
    const turn = r.color === 'w' ? 'white' : 'black';
    const shapes = [];
    if (r.hint) { const u = classified.moves[r.ply - 1].bestUci; shapes.push({ orig: u.slice(0, 2), brush: 'green' }); }
    if (r.state === 'right') {
      cg.set({ fen: r.fenShown, lastMove: r.last, movable: { color: undefined, dests: new Map() }, turnColor: turn === 'white' ? 'black' : 'white', drawable: { autoShapes: [] } });
    } else if (r.state === 'checking' || r.state === 'wrong') {
      cg.set({ movable: { color: undefined, dests: new Map() }, drawable: { autoShapes: [] } });
    } else {
      cg.set({
        fen: r.fen, turnColor: turn, lastMove: undefined, check: false,
        movable: { free: false, color: turn, dests: retryDests(r.fen), showDests: true, events: { after: onRetryMove } },
        drawable: { autoShapes: shapes },
      });
    }
    $('.board').dataset.cls = r.state === 'right' ? (r.label || 'best') : r.state === 'wrong' ? 'blunder' : '';
    setEvalBar(evals[r.ply - 1] ? whiteEval(evals[r.ply - 1], r.fen) : null);
    const who = r.color === 'w' ? 'White' : 'Black';
    const head = r.state === 'right' ? `${classIcon(r.label || 'best')} <b>${esc(r.msg)}</b>`
      : r.state === 'wrong' ? `${classIcon(r.label || 'mistake')} <b>${esc(r.msg)}</b>`
      : r.state === 'checking' ? `<b>${esc(r.msg)}</b>` : `<b>Find a better move for ${who}</b>`;
    const body = r.state === 'try' ? `<p>Make a move on the board.${r.tries ? ` Attempts: ${r.tries}.` : ''}</p>` : '';
    $('#coach').innerHTML = bubble(r.state === 'right' ? 'best' : null, head, body) + `<div class="line-actions">
      ${r.state === 'right'
        ? `<button class="btn3d green" id="rBest">▶ Play best line</button><button class="btn3d gray" id="rExit">Continue review</button>`
        : `<div class="btn-pair"><button class="btn3d gray" id="rHint" ${r.hint ? 'disabled' : ''}>💡 Hint</button><button class="btn3d gray" id="rShow">Show move</button></div>
           <button class="btn3d gray" id="rExit">✕ Cancel</button>`}</div>`;
    $('#rExit').onclick = endRetry;
    $('#rHint') && ($('#rHint').onclick = () => { retry.hint = true; update(); });
    $('#rShow') && ($('#rShow').onclick = () => { const p = retry.ply; retry = null; cg.set({ movable: { color: undefined, dests: new Map() } }); ply = p; startLine('best'); });
    $('#rBest') && ($('#rBest').onclick = () => { const p = retry.ply; retry = null; cg.set({ movable: { color: undefined, dests: new Map() } }); ply = p; startLine('best'); });
    drawGraph();
  }

  function update() {
    if (retry) return updateRetry();
    if (variation) return updateVariation();
    const fen = positions[ply];
    const mv = game.moves[ply - 1];
    const c = classified.moves[ply - 1];
    const ev = evals[ply];
    const shapes = [];
    const notBest = c && !['best', 'great', 'brilliant', 'book'].includes(c.cls) && !c.isBest;
    if (notBest && c.bestUci) shapes.push({ orig: c.bestUci.slice(0, 2), dest: c.bestUci.slice(2, 4), brush: 'green' });
    if (showEngine && ev?.lines?.[0]?.pv[0]) {
      const u = ev.lines[0].pv[0];
      shapes.push({ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: 'paleBlue' });
    }
    if (mv && c) shapes.push({ orig: mv.to, customSvg: { html: boardBadge(c.cls) } });
    const ch = new Chess(fen);
    cg.set({
      fen, orientation, lastMove: mv ? [mv.from, mv.to] : undefined, check: ch.inCheck() ? (ch.turn() === 'w' ? 'white' : 'black') : false,
      drawable: { autoShapes: shapes },
    });
    $('.board').dataset.cls = c ? c.cls : '';

    const we = ev ? whiteEval(ev, fen) : null;
    setEvalBar(we);
    const topColor = orientation === 'white' ? 'b' : 'w';
    $('#pTop').innerHTML = playerBox(topColor);
    $('#pBot').innerHTML = playerBox(topColor === 'w' ? 'b' : 'w');

    // coach bubble
    let html;
    const keys = keyPlies();
    if (!mv) {
      const op = classified.opening;
      const done = evals.every(Boolean);
      const sumLine = done ? summaryLine() : '';
      html = bubble(null, `<b>${done ? "Let's review this game!" : 'Analysing your game…'}</b>`,
        `<p>${esc(sumLine)}</p>${op ? `<p class="muted small">Opening: ${esc(op[1])}</p>` : ''}`);
      html += `<div class="line-actions"><button class="btn3d green big" id="startReview">Start Review</button>
        ${keys.length ? `<button class="btn3d gray" id="nextKey">Jump to first key move ▸</button>` : ''}</div>`;
    } else if (!c) {
      html = bubble(null, `<b>${moveNum(ply - 1)} ${esc(mv.san)}</b>`, '<p class="muted">Analysing…</p>');
    } else {
      const K = CLASSES[c.cls];
      const bestPreview = notBest && c.bestLine?.length ? pvToSan(mv.before, c.bestLine, 5).join(' ') : '';
      const nowPreview = ev?.lines?.[0] ? pvToSan(fen, ev.lines[0].pv, 5).join(' ') : '';
      let sentences = [];
      try { sentences = explainMove(mv, c, evals[ply - 1], ev, game.moves[ply - 2]); } catch (e) { console.warn(e); }
      if (!sentences.length) sentences = [coachBody(mv, c, ev)];
      html = bubble(c.cls, `${classIcon(c.cls)} <b>${esc(mv.san)}</b> <span style="color:${K.color}">${HEADLINE[c.cls]}</span>`,
        sentences.map((s) => `<p>${esc(s)}</p>`).join(''),
        evalText(we));
      if (notBest) {
        html += `<div class="line-actions">
          <div class="btn-pair"><button class="btn3d green" id="retry" title="Try to find the better move yourself">↻ Retry</button>
          <button class="btn3d gray" id="playBest" title="Play the move you should have played">▶ Best <span class="pv">${esc(bestPreview)}</span></button></div>
          ${nowPreview ? `<button class="btn3d gray" id="playNow" title="See how your opponent can punish it">▶ Engine now <span class="pv">${esc(nowPreview)}</span></button>` : ''}
        </div>`;
      } else if (nowPreview && c.cls !== 'book') {
        html += `<div class="line-actions"><button class="btn3d gray" id="playNow">▶ Engine line <span class="pv">${esc(nowPreview)}</span></button></div>`;
      }
      if (keys.length) {
        const prevK = [...keys].reverse().find((k) => k < ply), nextK = keys.find((k) => k > ply);
        html += `<div class="key-nav"><button class="btn3d gray" id="prevKey" ${prevK ? '' : 'disabled'}>◂ Key move</button>
          <button class="btn3d gray" id="nextKey" ${nextK ? '' : 'disabled'}>Key move ▸</button></div>`;
      }
    }
    $('#coach').innerHTML = html;
    $('#playBest') && ($('#playBest').onclick = () => startLine('best'));
    $('#playNow') && ($('#playNow').onclick = () => startLine('now'));
    $('#retry') && ($('#retry').onclick = startRetry);
    $('#startReview') && ($('#startReview').onclick = () => go(1));
    $('#nextKey') && ($('#nextKey').onclick = () => { const k = keys.find((x) => x > ply); if (k) go(k); });
    $('#prevKey') && ($('#prevKey').onclick = () => { const k = [...keys].reverse().find((x) => x < ply); if (k) go(k); });

    document.querySelectorAll('#moves .mv').forEach((el) => el.classList.toggle('cur', +el.dataset.ply === ply));
    const cur = $('#moves .mv.cur'), box = $('#moves');
    if (cur) {
      const top = cur.offsetTop; // .moves is the offsetParent (position: relative)
      if (top < box.scrollTop) box.scrollTop = top - 4;
      else if (top + cur.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + cur.offsetHeight - box.clientHeight + 4;
    }
    drawGraph();
  }

  function bubble(cls, head, body, ev) {
    return `<div class="bubble-row"><div class="coach-av">♞</div>
      <div class="bubble ${cls ? 'c-' + cls : ''}"><div class="bubble-head">${head}${ev ? `<span class="ev">${ev}</span>` : ''}</div>${body}</div></div>`;
  }

  function updateVariation() {
    const v = variation;
    const fen = v.fens[v.idx];
    const shapes = [];
    if (v.idx < v.ucis.length) { const u = v.ucis[v.idx]; shapes.push({ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: v.kind === 'best' ? 'green' : 'paleBlue' }); }
    const last = v.idx > 0 ? v.ucis[v.idx - 1] : null;
    const ch = new Chess(fen);
    cg.set({
      fen, orientation, lastMove: last ? [last.slice(0, 2), last.slice(2, 4)] : undefined,
      check: ch.inCheck() ? (ch.turn() === 'w' ? 'white' : 'black') : false,
      drawable: { autoShapes: shapes },
    });
    $('.board').dataset.cls = 'variation';
    setEvalBar(v.score);

    let chips = '';
    for (let i = 0; i < v.sans.length; i++) {
      const f = v.fens[i];
      const showNum = i === 0 || f.split(' ')[1] === 'w';
      chips += `${showNum ? `<span class="vnum">${fenMoveLabel(f)}</span>` : ''}<span class="vmv ${i + 1 === v.idx ? 'cur' : ''}" data-vi="${i + 1}">${esc(v.sans[i])}</span>`;
    }
    const playing = !!v.timer;
    const from = game.moves[v.startPly - 1];
    const sub = v.kind === 'best'
      ? `Instead of ${moveNum(v.startPly - 1)} ${esc(from.san)}`
      : `After ${moveNum(v.startPly - 1)} ${esc(from.san)}`;
    $('#coach').innerHTML = `<div class="variation ${v.kind}">
      <div class="v-head"><span class="v-tag">${v.label}</span><span class="muted small">${sub}</span><span class="ev">${evalText(v.score)}</span></div>
      <div class="v-moves">${chips}</div>
      <div class="v-ctl">
        <button class="navb" id="vStart" title="Start of line">⏮</button>
        <button class="navb" id="vPrev" title="Back (←)">◀</button>
        <button class="navb" id="vPlay" title="${playing ? 'Pause' : 'Play'}">${playing ? '⏸' : '▶︎ Play'}</button>
        <button class="navb" id="vNext" title="Forward (→)">▶</button>
        <button class="btn3d gray" id="vExit" title="Back to the game (Esc)">✕ Back to game</button>
      </div></div>`;
    $('#coach').querySelectorAll('.vmv').forEach((el) => (el.onclick = () => { stopAuto(); vGo(+el.dataset.vi); }));
    $('#vStart').onclick = () => { stopAuto(); vGo(0); };
    $('#vPrev').onclick = () => { stopAuto(); vGo(v.idx - 1); };
    $('#vNext').onclick = () => { stopAuto(); vGo(v.idx + 1); };
    $('#vPlay').onclick = () => (v.timer ? (stopAuto(), update()) : startAuto());
    $('#vExit').onclick = exitLine;
    drawGraph();
  }

  function renderMoves() {
    let h = '<div class="mvgrid">';
    for (let i = 0; i < game.moves.length; i += 2) {
      h += `<span class="num">${i / 2 + 1}.</span>`;
      for (const j of [i, i + 1]) {
        const m = game.moves[j];
        if (!m) { h += '<span></span>'; continue; }
        const c = classified.moves[j];
        h += `<span class="mv" data-ply="${j + 1}">${c ? classIcon(c.cls, 'xs') : '<i class="cicon xs pending"></i>'}<span class="san">${esc(m.san)}</span></span>`;
      }
    }
    h += '</div>';
    $('#moves').innerHTML = h;
    $('#moves').querySelectorAll('.mv').forEach((el) => (el.onclick = () => { exitLineQuiet(); ply = +el.dataset.ply; update(); }));
  }
  const clearRetry = () => { if (retry) { retry = null; cg.set({ movable: { color: undefined, dests: new Map() } }); } };
  const exitLineQuiet = () => { stopAuto(); variation = null; clearRetry(); };

  function renderSummary() {
    const counts = { w: {}, b: {} };
    classified.moves.forEach((c, i) => { if (c) { const col = game.moves[i].color; counts[col][c.cls] = (counts[col][c.cls] || 0) + 1; } });
    const done = evals.every(Boolean);
    const fmt = (a) => (a == null ? '–' : a.toFixed(1));
    const est = (col) => { const r = estimateRating(acc[col]); return r && done ? r : '–'; };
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
    const cx = x(variation ? variation.startPly : ply);
    s += `<line x1="${cx}" x2="${cx}" y1="0" y2="${Hh}" stroke="#81b64c" stroke-width="2.5"/>`;
    classified.moves.forEach((c, i) => {
      if (!c || !['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(c.cls) || !pts[i + 1]) return;
      s += `<circle cx="${pts[i + 1][0]}" cy="${pts[i + 1][1]}" r="5" fill="${CLASSES[c.cls].color}" stroke="#fff" stroke-width="1.5"/>`;
    });
    svg.innerHTML = s;
  }
  $('#graph').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    exitLineQuiet();
    ply = Math.round(((e.clientX - r.left) / r.width) * (positions.length - 1));
    update();
  };

  function recompute() {
    classified = classifyGame(game, evals, book);
    acc = gameAccuracy(game, evals, classified);
    renderMoves(); renderSummary();
    if (!variation) update();
  }

  const go = (to) => { clearRetry(); ply = Math.max(0, Math.min(positions.length - 1, to)); update(); };
  const step = (d) => {
    if (retry) { clearRetry(); return update(); }
    if (variation) { stopAuto(); return vGo(variation.idx + d); }
    go(ply + d);
  };
  document.querySelectorAll('[data-nav]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.nav;
    if (a === 'flip') { orientation = orientation === 'white' ? 'black' : 'white'; return update(); }
    if (variation && (a === 'first' || a === 'last')) exitLineQuiet();
    if (a === 'first') go(0); else if (a === 'prev') step(-1); else if (a === 'next') step(1); else if (a === 'last') go(positions.length - 1);
  }));
  const onKey = (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'Escape' && retry) endRetry();
    else if (e.key === 'Escape' && variation) exitLine();
    else if (e.key === 'Home') { exitLineQuiet(); go(0); } else if (e.key === 'End') { exitLineQuiet(); go(positions.length - 1); } else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  let sx = null;
  $('#board').addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  $('#board').addEventListener('touchend', (e) => {
    if (sx == null || retry) { sx = null; return; } const dx = e.changedTouches[0].clientX - sx; sx = null;
    if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1);
  });
  $('#showEngine').onchange = (e) => { showEngine = e.target.checked; update(); };
  $('#copyPgn').onclick = async () => { try { await navigator.clipboard.writeText(rec.pgn); toast('PGN copied'); } catch { toast('Copy failed'); } };
  $('#reanalyse').onclick = () => { rec.evals = []; rec.complete = false; rec.depth = settings.depth; saveGame(rec); route(); };

  cleanup = () => { alive = false; stopAuto(); document.removeEventListener('keydown', onKey); if (engine) engine.stop(); cg.destroy(); };

  recompute();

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
