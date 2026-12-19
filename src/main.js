import { Chessground } from 'chessground';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';
import { Chess } from 'chess.js';
import { Engine } from './engine.js';
import {
  CLASSES, CLASS_ORDER, classifyGame, gameAccuracy, whiteEval, terminalEval, pvToSan, explain, estimateRating,
} from './analysis.js';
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
        <small class="muted">Chess.com doesn't let websites read a game from just its link, so I look it up in your public game archive. Saved for next time.</small>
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
      <label>Link proxy URL <small class="muted">(optional, lets any Chess.com link work without a username — see README)</small>
        <input id="setProxy" value="${esc(settings.proxy)}" placeholder="https://your-worker.workers.dev" /></label>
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

  $('#app').innerHTML = `
  <div class="review">
    <div class="board-col">
      <div class="player" id="pTop"></div>
      <div class="board-wrap">
        <div class="evalbar" id="evalbar"><div class="fill" id="evalfill"></div><span id="evaltext"></span></div>
        <div class="board"><div id="board"></div></div>
      </div>
      <div class="player" id="pBot"></div>
      <div class="nav">
        <button data-nav="first" title="Start">⏮</button>
        <button data-nav="prev" title="Back (←)">◀</button>
        <button data-nav="next" title="Forward (→)">▶</button>
        <button data-nav="last" title="End">⏭</button>
        <button data-nav="flip" title="Flip board">⇅</button>
      </div>
    </div>
    <div class="side">
      <div class="card progress" id="progress"><div class="bar"><div id="progfill"></div></div><span id="progtext">Starting engine…</span></div>
      <div class="card coach" id="coach"></div>
      <div class="card summary" id="summary"></div>
      <div class="card graph-card"><svg id="graph" viewBox="0 0 600 130" preserveAspectRatio="none"></svg></div>
      <div class="card moves" id="moves"></div>
      <div class="card tools">
        <label class="chk"><input type="checkbox" id="showEngine" checked /> Show engine arrow</label>
        <button id="copyPgn" class="ghost">Copy PGN</button>
        ${rec.url && /^https?:/.test(rec.url) ? `<a class="ghost btn" href="${esc(rec.url)}" target="_blank" rel="noopener">Open original ↗</a>` : ''}
        <button id="reanalyse" class="ghost">Re-analyse</button>
      </div>
    </div>
  </div>`;

  const cg = Chessground($('#board'), {
    fen: game.startFen, orientation, viewOnly: true, coordinates: true,
    animation: { enabled: true, duration: 150 },
    drawable: { enabled: false, visible: true },
  });

  function playerBox(color) {
    const name = color === 'w' ? H.White : H.Black;
    const elo = color === 'w' ? H.WhiteElo : H.BlackElo;
    const a = acc[color];
    return `<span class="pc ${color}"></span><b>${esc(name || (color === 'w' ? 'White' : 'Black'))}</b> ${elo ? `<span class="muted">(${esc(elo)})</span>` : ''}
      ${a != null ? `<span class="acc-chip">${a.toFixed(1)}</span>` : ''}`;
  }

  function evalText(e) {
    if (!e) return '';
    if (e.mated) return e.mated === 'w' ? '0-1' : '1-0';
    if (e.mate != null) return `M${Math.abs(e.mate)}`;
    const v = (e.cp || 0) / 100;
    return (v > 0 ? '+' : '') + v.toFixed(1);
  }

  function update() {
    const fen = positions[ply];
    const mv = game.moves[ply - 1];
    const c = classified.moves[ply - 1];
    const ev = evals[ply];
    const shapes = [];
    if (c && !c.isBest && c.bestUci && c.cls !== 'book' && !['best', 'great', 'brilliant'].includes(c.cls)) {
      shapes.push({ orig: c.bestUci.slice(0, 2), dest: c.bestUci.slice(2, 4), brush: 'green' });
    }
    if (showEngine && ev && ev.lines && ev.lines[0] && ev.lines[0].pv[0]) {
      const u = ev.lines[0].pv[0];
      shapes.push({ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: 'paleBlue' });
    }
    if (mv && c) shapes.push({ orig: mv.to, label: { text: CLASSES[c.cls].sym, fill: CLASSES[c.cls].color } });
    const ch = new Chess(fen);
    cg.set({
      fen, orientation, lastMove: mv ? [mv.from, mv.to] : undefined, check: ch.inCheck() ? (ch.turn() === 'w' ? 'white' : 'black') : false,
      drawable: { autoShapes: shapes },
    });

    // eval bar
    const we = ev ? whiteEval(ev, fen) : null;
    const wp = we ? we.wp : 50;
    const bar = $('#evalbar');
    bar.classList.toggle('flipped', orientation === 'black');
    $('#evalfill').style.height = wp + '%';
    $('#evaltext').textContent = evalText(we);
    $('#evaltext').className = wp >= 50 ? 'w' : 'b';

    const topColor = orientation === 'white' ? 'b' : 'w';
    $('#pTop').innerHTML = playerBox(topColor);
    $('#pBot').innerHTML = playerBox(topColor === 'w' ? 'b' : 'w');

    // coach
    let html = '';
    if (!mv) {
      const op = classified.opening;
      html = `<div class="coach-head"><b>Start position</b></div><p class="muted">${op ? `Opening: <b>${esc(op[1])}</b> (${esc(op[0])})` : 'Use ← → or tap moves to step through the game.'}</p>`;
    } else if (!c) {
      html = `<div class="coach-head"><b>${moveNum(ply - 1)} ${esc(mv.san)}</b></div><p class="muted">Analysing…</p>`;
    } else {
      const K = CLASSES[c.cls];
      const bestLine = c.bestLine && c.bestLine.length && !c.isBest ? pvToSan(mv.before, c.bestLine, 6).join(' ') : '';
      const nextLine = ev && ev.lines && ev.lines[0] ? pvToSan(fen, ev.lines[0].pv, 6).join(' ') : '';
      html = `<div class="coach-head"><span class="badge" style="background:${K.color}">${K.sym}</span>
        <b>${moveNum(ply - 1)} ${esc(mv.san)}</b> <span style="color:${K.color}">${K.label}</span>
        <span class="ev">${evalText(we)}</span></div>
        <p>${esc(explain(mv, c, ev))}</p>
        ${bestLine ? `<p class="line"><span class="muted">Best line:</span> ${esc(bestLine)}</p>` : ''}
        ${nextLine ? `<p class="line"><span class="muted">Engine now:</span> ${esc(nextLine)}</p>` : ''}
        ${c.opening ? `<p class="line muted">${esc(c.opening[0])} · ${esc(c.opening[1])}</p>` : ''}`;
    }
    $('#coach').innerHTML = html;

    document.querySelectorAll('#moves .mv').forEach((el) => el.classList.toggle('cur', +el.dataset.ply === ply));
    const cur = $('#moves .mv.cur');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
    drawGraph();
  }

  const moveNum = (i) => `${Math.floor(i / 2) + 1}${i % 2 === 0 ? '.' : '…'}`;

  function renderMoves() {
    let h = '<div class="mvgrid">';
    for (let i = 0; i < game.moves.length; i += 2) {
      h += `<span class="num">${i / 2 + 1}.</span>`;
      for (const j of [i, i + 1]) {
        const m = game.moves[j];
        if (!m) { h += '<span></span>'; continue; }
        const c = classified.moves[j];
        const K = c && CLASSES[c.cls];
        h += `<span class="mv" data-ply="${j + 1}">${K ? `<i class="dot" style="background:${K.color}" title="${K.label}">${K.sym}</i>` : '<i class="dot pending"></i>'}${esc(m.san)}</span>`;
      }
    }
    h += '</div>';
    $('#moves').innerHTML = h;
    $('#moves').querySelectorAll('.mv').forEach((el) => (el.onclick = () => { ply = +el.dataset.ply; update(); }));
  }

  function renderSummary() {
    const counts = { w: {}, b: {} };
    classified.moves.forEach((c, i) => { if (c) { const col = game.moves[i].color; counts[col][c.cls] = (counts[col][c.cls] || 0) + 1; } });
    const done = evals.every(Boolean);
    const fmt = (a) => (a == null ? '—' : a.toFixed(1));
    const est = (col) => { const r = estimateRating(acc[col]); return r && done ? r : '—'; };
    $('#summary').innerHTML = `
      <div class="sum-head">
        <div><div class="muted small">${esc(H.White || 'White')}</div><div class="big">${fmt(acc.w)}</div></div>
        <div class="muted small center">Accuracy<br/><span class="tiny">${esc(H.Result || '')}</span></div>
        <div class="right"><div class="muted small">${esc(H.Black || 'Black')}</div><div class="big">${fmt(acc.b)}</div></div>
      </div>
      <table class="counts">${CLASS_ORDER.map((k) => `<tr><td>${counts.w[k] || 0}</td><td><span class="badge sm" style="background:${CLASSES[k].color}">${CLASSES[k].sym}</span> ${CLASSES[k].label}</td><td>${counts.b[k] || 0}</td></tr>`).join('')}
      <tr class="est"><td>${est('w')}</td><td class="muted">Est. game rating</td><td>${est('b')}</td></tr></table>
      ${classified.opening ? `<p class="small muted center">${esc(classified.opening[0])} · ${esc(classified.opening[1])}</p>` : ''}`;
  }

  function drawGraph() {
    const svg = $('#graph');
    const n = positions.length;
    const W = 600, Hh = 130;
    const x = (i) => (n <= 1 ? 0 : (i / (n - 1)) * W);
    const pts = [];
    for (let i = 0; i < n; i++) {
      if (!evals[i]) break;
      pts.push([x(i), Hh - (whiteEval(evals[i], positions[i]).wp / 100) * Hh]);
    }
    let s = `<rect width="${W}" height="${Hh}" fill="#3a3a3a"/>`;
    if (pts.length) {
      const d = `M0,${Hh} ` + pts.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ') + ` L${pts[pts.length - 1][0].toFixed(1)},${Hh} Z`;
      s += `<path d="${d}" fill="#f0f0f0"/>`;
    }
    s += `<line x1="0" x2="${W}" y1="${Hh / 2}" y2="${Hh / 2}" stroke="#888" stroke-width="0.6" stroke-dasharray="4 4"/>`;
    s += `<line x1="${x(ply)}" x2="${x(ply)}" y1="0" y2="${Hh}" stroke="#4fa3ff" stroke-width="2"/>`;
    classified.moves.forEach((c, i) => {
      if (!c || !['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(c.cls) || !pts[i + 1]) return;
      s += `<circle cx="${pts[i + 1][0]}" cy="${pts[i + 1][1]}" r="4.5" fill="${CLASSES[c.cls].color}" stroke="#111" stroke-width="1"/>`;
    });
    svg.innerHTML = s;
  }
  $('#graph').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    ply = Math.round(((e.clientX - r.left) / r.width) * (positions.length - 1));
    update();
  };

  function recompute() {
    classified = classifyGame(game, evals, book);
    acc = gameAccuracy(game, evals, classified);
    renderMoves(); renderSummary(); update();
  }

  const go = (to) => { ply = Math.max(0, Math.min(positions.length - 1, to)); update(); };
  document.querySelectorAll('[data-nav]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.nav;
    if (a === 'first') go(0); else if (a === 'prev') go(ply - 1); else if (a === 'next') go(ply + 1); else if (a === 'last') go(positions.length - 1);
    else { orientation = orientation === 'white' ? 'black' : 'white'; update(); }
  }));
  const onKey = (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft') go(ply - 1); else if (e.key === 'ArrowRight') go(ply + 1);
    else if (e.key === 'Home') go(0); else if (e.key === 'End') go(positions.length - 1); else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  // swipe on board
  let sx = null;
  $('#board').addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  $('#board').addEventListener('touchend', (e) => {
    if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null;
    if (Math.abs(dx) > 40) go(ply + (dx < 0 ? 1 : -1));
  });
  $('#showEngine').onchange = (e) => { showEngine = e.target.checked; update(); };
  $('#copyPgn').onclick = async () => { try { await navigator.clipboard.writeText(rec.pgn); toast('PGN copied'); } catch { toast('Copy failed'); } };
  $('#reanalyse').onclick = () => { rec.evals = []; rec.complete = false; rec.depth = settings.depth; saveGame(rec); route(); };

  cleanup = () => { alive = false; document.removeEventListener('keydown', onKey); if (engine) engine.stop(); cg.destroy(); };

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
      res.lines = res.lines.map((l) => ({ ...l, pv: l.pv.slice(0, 10) }));
    }
    evals[i] = res;
    const doneN = evals.filter(Boolean).length;
    const el = performance.now() - t0;
    const left = todo.length - (todo.indexOf(i) + 1);
    $('#progfill').style.width = (doneN / positions.length) * 100 + '%';
    $('#progtext').textContent = `Analysing with ${eng.name}, depth ${depth} — ${doneN}/${positions.length}` +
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
