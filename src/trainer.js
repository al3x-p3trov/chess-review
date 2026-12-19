// "Learn This Line" — opening trainer.
// Learn: the coach shows each of your moves (arrow + why), you play it; the opponent replies.
// Practice: play the whole line from memory. Hint after one wrong try, the answer after two.
// Three perfect practice runs = mastered. Lines come from lichess-org/chess-openings (CC0).
import { Chessground } from 'chessground';
import { Chess } from 'chess.js';

const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PROGRESS_KEY = 'rewind.lines';
const POPULAR = ['Italian Game', 'Ruy Lopez', 'Sicilian Defense', 'French Defense', 'Caro-Kann Defense', "Queen's Gambit Declined",
  "Queen's Gambit Accepted", 'London System', "King's Indian Defense", 'Scandinavian Defense', 'English Opening', 'Scotch Game',
  'Vienna Game', 'Petrov\'s Defense', 'Slav Defense', 'Nimzo-Indian Defense', 'Pirc Defense', 'Dutch Defense', "King's Gambit", 'Philidor Defense'];

let LINES = null;
export async function getLines(base) {
  if (!LINES) LINES = fetch(base + 'opening-lines.json').then((r) => r.json()).then((rows) => rows.map(([eco, name, s], i) => ({ i, eco, name, moves: s.split(' ') })));
  return LINES;
}
export const family = (name) => name.split(':')[0].trim();

const loadProg = () => { try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}'); } catch { return {}; } };
const saveProg = (p) => localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
const lineKey = (L, color) => `${color}:${L.moves.join(' ')}`;
export const mastery = (L, color) => Math.min(3, (loadProg()[lineKey(L, color)] || {}).perfect || 0);

/** Best line to learn for a game: the book line you played, extended a little past where you left it. */
export function lineForGame(lines, sans) {
  let k = 0; // how many plies of the game are book
  const pre = (L) => L.moves.every((m, j) => sans[j] === m);
  const inside = lines.filter((L) => L.moves.length <= sans.length && pre(L));
  for (const L of inside) k = Math.max(k, L.moves.length);
  if (!k) return null;
  const head = sans.slice(0, k).join(' ');
  const played = inside.sort((a, b) => b.moves.length - a.moves.length)[0];
  // stay in the same opening family (lines are named by their final position, so transpositions
  // can carry another opening's name), prefer main lines (short names), then short lines
  const fam = family(played.name);
  const ext = lines.filter((L) => L.moves.length > k && L.moves.slice(0, k).join(' ') === head);
  // "main-ness" = how many other book lines continue from this one
  const kids = (L) => { const h = L.moves.join(' ') + ' '; return ext.filter((x) => (x.moves.join(' ') + ' ').startsWith(h)).length; };
  const scored = ext.map((L) => ({ L, kids: kids(L), same: family(L.name) === fam }))
    .sort((a, b) => b.same - a.same || b.kids - a.kids || a.L.moves.length - b.L.moves.length);
  // the main continuation, then follow its main child a couple of moves deeper so there's something to learn
  let pick = scored[0] && scored[0].same ? scored[0].L : played;
  for (let d = 0; d < 3 && pick.moves.length < Math.max(8, k + 2); d++) {
    const h = pick.moves.join(' ') + ' ';
    const next = scored.filter((x) => x.same && x.L.moves.length > pick.moves.length && (x.L.moves.join(' ') + ' ').startsWith(h))[0];
    if (!next) break;
    pick = next.L;
  }
  return { line: pick, played, bookPlies: k };
}

// ---- move descriptions (why each move is played) ----
function attacked(ch, sq, byColor) { return ch.attackers(sq, byColor).length > 0; }
function pinOf(ch, from, color) {
  // does the slider on `from` pin an enemy piece to its king/queen?
  const p = ch.get(from);
  if (!p || !'bqr'.includes(p.type)) return null;
  const dirs = { b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]] };
  const ds = p.type === 'q' ? [...dirs.b, ...dirs.r] : dirs[p.type];
  for (const [dx, dy] of ds) {
    let f = from.charCodeAt(0) - 97, r = +from[1] - 1, first = null;
    for (;;) {
      f += dx; r += dy;
      if (f < 0 || f > 7 || r < 0 || r > 7) break;
      const sq = String.fromCharCode(97 + f) + (r + 1), q = ch.get(sq);
      if (!q) continue;
      if (q.color === color) break;
      if (!first) { first = { sq, q }; continue; }
      if ((q.type === 'k' || (q.type === 'q' && p.type !== 'q')) && VAL[first.q.type] < VAL[q.type === 'k' ? 'q' : q.type]) return { pinned: first, to: q, sq };
      break;
    }
  }
  return null;
}
export function describeMove(fenBefore, san) {
  const ch = new Chess(fenBefore);
  let m; try { m = ch.move(san); } catch { return ''; }
  const P = NAME[m.piece], me = m.color, them = me === 'w' ? 'b' : 'w';
  const full = +fenBefore.split(' ')[5];
  if (m.san.startsWith('O-O')) return m.san.startsWith('O-O-O') ? 'Castles queenside — the king tucks away and the rook comes to the center.' : 'Castles — the king is safe and the rook joins the game.';
  const parts = [];
  if (m.captured) {
    parts.push(`Takes the ${NAME[m.captured]} on ${m.to}`);
  } else if (m.piece === 'p') {
    const hanging = attacked(ch, m.to, them) && !attacked(ch, m.to, me);
    if (hanging && full <= 8) parts.push('Offers a pawn — a gambit for quick development and open lines');
    else if ('de'.includes(m.to[0]) && '45'.includes(m.to[1])) parts.push('Takes a share of the center');
    else if ('cf'.includes(m.to[0]) && '45'.includes(m.to[1])) parts.push('Fights for the center from the side');
    else if ('de'.includes(m.to[0])) parts.push('Supports the center and opens a diagonal for the bishop');
    else if (m.to === 'g3' || m.to === 'g6' || m.to === 'b3' || m.to === 'b6') parts.push('Prepares a fianchetto — the bishop will sit on the long diagonal');
    else if ('ah'.includes(m.to[0])) parts.push('A useful little pawn move: it takes squares away from the enemy pieces');
    else parts.push('Pawn move that shapes the structure for this opening');
  } else if ((m.piece === 'n' || m.piece === 'b') && (m.from[1] === '1' || m.from[1] === '8')) {
    parts.push(`Develops the ${P}${'cdef'.includes(m.to[0]) && '3456'.includes(m.to[1]) ? ' toward the center' : ''}`);
  } else if (m.piece === 'q' && full <= 6) {
    parts.push('Brings the queen out early — be careful it doesn\'t get chased around');
  } else parts.push(`The ${P} goes to ${m.to}`);
  // what does it hit?
  const pin = pinOf(ch, m.to, me);
  if (pin) parts.push(`pinning the ${NAME[pin.pinned.q.type]} on ${pin.pinned.sq} to the ${NAME[pin.to.type]}`);
  else {
    const hits = [];
    for (const row of ch.board()) for (const q of row) {
      if (!q || q.color !== them || q.type === 'k') continue;
      if (!ch.attackers(q.square, me).includes(m.to)) continue;
      if (VAL[q.type] > VAL[m.piece] || !attacked(ch, q.square, them)) hits.push(q);
    }
    if (hits.length) parts.push(`and eyes the ${NAME[hits[0].type]} on ${hits[0].square}`);
    else if (ch.inCheck()) parts.push('with check');
  }
  let s = parts.join(', ').replace(', and', ' and');
  return s[0].toUpperCase() + s.slice(1) + '.';
}

// ---- page ----
export async function renderTrainer(app, ctx, args) {
  const { $, esc, toast, BASE, loadGames, parseGame, settings, openingsMap } = ctx;
  const lines = await getLines(BASE);
  const book = await openingsMap();

  // hub (no line chosen): openings from your games + popular + search
  if (!args.length) return renderHub();

  let L, color = 'w', fromGame = null;
  if (args[0] === 'g') {
    const rec = loadGames().find((g) => g.id === args[1]);
    if (!rec) return renderHub();
    const game = parseGame(rec.pgn);
    const me = [settings.chesscomUser, settings.lichessUser].filter(Boolean).map((s) => s.toLowerCase());
    color = me.includes((game.headers.Black || '').toLowerCase()) ? 'b' : 'w';
    const r = lineForGame(lines, game.moves.map((m) => m.san));
    if (!r) { app.innerHTML = `<div class="home"><section class="card"><h2>No book line found</h2><p class="muted">This game left the opening book on move 1.</p><a class="btn ghost" href="#/learn">Openings trainer</a></section></div>`; return () => {}; }
    L = r.line; fromGame = { id: rec.id, played: r.played, bookPlies: r.bookPlies };
  } else {
    L = lines[+args[0]] || lines[0];
    color = args[1] === 'b' ? 'b' : 'w';
  }
  return renderLine();

  function renderHub() {
    const games = loadGames();
    const mine = new Map();
    for (const g of games) {
      try {
        const game = parseGame(g.pgn);
        const r = lineForGame(lines, game.moves.map((m) => m.san));
        if (!r) continue;
        const me = [settings.chesscomUser, settings.lichessUser].filter(Boolean).map((s) => s.toLowerCase());
        const col = me.includes((game.headers.Black || '').toLowerCase()) ? 'b' : 'w';
        const k = family(r.line.name) + col;
        if (!mine.has(k)) mine.set(k, { L: r.line, col, n: 0 });
        mine.get(k).n++;
      } catch { /* skip */ }
    }
    const popular = POPULAR.map((f) => {
      const fl = lines.filter((L) => family(L.name) === f);
      const key = (L) => L.moves.join(' ') + ' ';
      const kids = (L) => fl.filter((x) => key(x).startsWith(key(L))).length;
      return fl.filter((L) => L.moves.length >= 5).sort((a, b) => kids(b) - kids(a) || a.moves.length - b.moves.length)[0] || fl[0];
    }).filter(Boolean);
    const card = (L2, col, extra = '') => `<a class="ln-card" href="#/learn/${L2.i}/${col}"><span class="ln-name">${esc(L2.name)}</span>
      <span class="muted small">${esc(L2.eco)} · ${L2.moves.length} moves · as ${col === 'w' ? 'White' : 'Black'}${extra}</span>${stars(mastery(L2, col))}</a>`;
    app.innerHTML = `<div class="home trainer-hub">
      <section class="card hero"><h1>🎓 Openings trainer</h1>
        <p class="muted">Learn the lines you actually play. The coach walks you through every move and why, then you play it from memory until it sticks.</p>
        <input id="lnSearch" placeholder="Search 3,800+ openings — e.g. Italian, Najdorf, London" /></section>
      <section class="card" id="lnResults" hidden></section>
      ${mine.size ? `<section class="card"><h2>From your games</h2><div class="ln-grid">${[...mine.values()].sort((a, b) => b.n - a.n).map((x) => card(x.L, x.col, ` · played ${x.n}×`)).join('')}</div></section>` : ''}
      <section class="card"><h2>Popular openings</h2><div class="ln-grid">${popular.map((L2) => card(L2, /Defense|Declined|Accepted/.test(family(L2.name)) ? 'b' : 'w')).join('')}</div>
        <p class="muted small">Tip: open any line, then use “Play as Black” to learn it from the other side.</p></section>
    </div>`;
    const inp = $('#lnSearch'), out = $('#lnResults');
    inp.oninput = () => {
      const q = inp.value.trim().toLowerCase();
      if (q.length < 2) { out.hidden = true; return; }
      const hits = lines.filter((L2) => L2.name.toLowerCase().includes(q)).slice(0, 40);
      out.hidden = false;
      out.innerHTML = `<h2>${hits.length ? 'Results' : 'No match'}</h2><div class="ln-grid">${hits.map((L2) => card(L2, 'w')).join('')}</div>`;
    };
    return () => {};
  }

  function renderLine() {
    const fam = lines.filter((x) => family(x.name) === family(L.name)).sort((a, b) => a.name.localeCompare(b.name) || a.moves.length - b.moves.length).slice(0, 60);
    const fens = [new Chess().fen()];
    { const c = new Chess(); for (const s of L.moves) { c.move(s); fens.push(c.fen()); } }
    const names = fens.map((f) => book[f.split(' ').slice(0, 4).join(' ')]?.[1] || null);
    let mode = 'learn', idx = 0, wrong = 0, mistakes = 0, msg = null, timer = null, done = false;

    app.innerHTML = `<div class="review trainer">
      <div class="board-col"><div class="board-wrap"><div class="board"><div id="board"></div></div></div></div>
      <aside class="gr-panel">
        <div class="gr-head"><span>🎓</span> Learn This Line</div>
        <div class="gr-top"><div class="tr-title"><b>${esc(L.name)}</b><span class="muted small">${esc(L.eco)} · ${L.moves.length} moves · you play ${color === 'w' ? 'White' : 'Black'} ${stars(mastery(L, color))}</span></div>
          <div class="tr-modes"><button class="seg" data-mode="learn">1 · Learn</button><button class="seg" data-mode="practice">2 · Practice</button></div>
          <div class="coach" id="coach"></div></div>
        <div class="gr-body">
          <div class="tr-moves" id="trMoves"></div>
          ${fromGame ? `<p class="muted small tr-note">Your game followed this line for ${Math.ceil(fromGame.bookPlies / 2)} move${fromGame.bookPlies > 2 ? 's' : ''} (${esc(fromGame.played.name)}). <a href="#/review/${fromGame.id}">Back to the review</a></p>` : ''}
          <div class="tr-fam"><h3>${esc(family(L.name))} — other lines</h3><div class="ln-list">${fam.map((x) => `<a class="ln-row ${x.i === L.i ? 'on' : ''}" href="#/learn/${x.i}/${color}"><span>${esc(x.name.replace(family(x.name), '').replace(/^:\s*/, '') || 'Main line')}</span><span class="muted small">${x.moves.length}</span>${stars(mastery(x, color))}</a>`).join('')}</div></div>
        </div>
        <div class="gr-foot tr-foot">
          <button class="navb" id="trRestart" title="Restart">↺</button>
          <a class="navb" href="#/learn/${L.i}/${color === 'w' ? 'b' : 'w'}" title="Switch side">⇅ Play as ${color === 'w' ? 'Black' : 'White'}</a>
          <a class="navb" href="#/learn" title="All openings">☰ Openings</a>
        </div>
      </aside></div>`;

    const cg = Chessground($('#board'), {
      fen: fens[0], orientation: color === 'w' ? 'white' : 'black', coordinates: true,
      movable: { free: false, color: undefined, dests: new Map(), showDests: true, events: { after: onMove } },
      draggable: { showGhost: true }, premovable: { enabled: false }, animation: { enabled: true, duration: 200 },
      highlight: { lastMove: true, check: true }, drawable: { enabled: true, visible: true },
    });
    const turnOf = (i) => (i % 2 === 0 ? 'w' : 'b');
    const dests = (fen) => { const c = new Chess(fen), d = new Map(); for (const m of c.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); } return d; };
    const uciOf = (i) => { const c = new Chess(fens[i]); const m = c.move(L.moves[i]); return [m.from, m.to]; };

    function start(m) {
      clearTimeout(timer);
      mode = m; idx = 0; wrong = 0; mistakes = 0; done = false;
      msg = { kind: 'info', text: mode === 'learn' ? `Let's learn the ${L.name}. Follow the arrows — I'll explain every move.` : 'Now from memory. Play your moves — no arrows this time.' };
      advance();
    }
    function advance() {
      if (idx >= L.moves.length) return finish();
      if (turnOf(idx) !== color) {
        draw();
        timer = setTimeout(() => {
          const [o, d] = uciOf(idx);
          const why = describeMove(fens[idx], L.moves[idx]);
          idx++;
          msg = { kind: 'opp', text: `${moveNo(idx - 1)} ${L.moves[idx - 1]} — ${why}`, name: newName(idx) };
          cg.set({ fen: fens[idx], lastMove: [o, d] });
          advance();
        }, idx === 0 ? 600 : 650);
        return;
      }
      draw();
    }
    function onMove(orig, dest) {
      if (done || turnOf(idx) !== color) return;
      const [o, d] = uciOf(idx);
      if (orig === o && dest === d) {
        const why = describeMove(fens[idx], L.moves[idx]);
        idx++;
        msg = { kind: 'right', text: `${moveNo(idx - 1)} ${L.moves[idx - 1]} — ${why}`, name: newName(idx) };
        if (mode === 'practice' && wrong) mistakes++;
        wrong = 0;
        cg.set({ fen: fens[idx], lastMove: [o, d] });
        advance();
      } else {
        wrong++;
        let san = '';
        try { san = new Chess(fens[idx]).move({ from: orig, to: dest, promotion: 'q' }).san; } catch { /* */ }
        msg = { kind: 'wrong', text: `${san || 'That'} isn't the move in this line.${mode === 'practice' ? (wrong === 1 ? ' Try again — I highlighted the piece to move.' : ' Here it is — play the arrow.') : ' Follow the arrow.'}` };
        setTimeout(() => { cg.set({ fen: fens[idx], lastMove: idx ? uciOf(idx - 1) : undefined }); draw(); }, 350);
        draw(true);
      }
    }
    function newName(i) {
      const n = names[i];
      if (!n) return null;
      for (let j = i - 1; j >= 0; j--) if (names[j]) return names[j] === n ? null : n;
      return n;
    }
    function finish() {
      done = true;
      if (mode === 'practice') {
        const p = loadProg(), k = lineKey(L, color);
        const e = p[k] || { perfect: 0, tries: 0 };
        e.tries++; if (!mistakes) e.perfect++;
        e.last = Date.now(); p[k] = e; saveProg(p);
        msg = { kind: mistakes ? 'info' : 'right', text: mistakes ? `Line done with ${mistakes} slip${mistakes > 1 ? 's' : ''}. Run it again until it's clean.` : (e.perfect >= 3 ? 'Perfect! You\'ve mastered this line. 🎉' : `Perfect run! ${3 - e.perfect} more clean run${3 - e.perfect > 1 ? 's' : ''} to master it.`) };
      } else msg = { kind: 'right', text: 'That\'s the whole line! Now try it from memory.' };
      draw();
    }
    const moveNo = (i) => `${Math.floor(i / 2) + 1}.${i % 2 ? '..' : ''}`;

    function draw(bad) {
      const myTurn = !done && turnOf(idx) === color;
      const shapes = [];
      if (myTurn && !bad) {
        const [o, d] = uciOf(idx);
        if (mode === 'learn' || wrong >= 2) shapes.push({ orig: o, dest: d, brush: 'green' });
        else if (wrong === 1) shapes.push({ orig: o, brush: 'green' });
      }
      cg.set({ turnColor: turnOf(idx) === 'w' ? 'white' : 'black', movable: { color: myTurn ? (color === 'w' ? 'white' : 'black') : undefined, dests: myTurn ? dests(fens[idx]) : new Map() }, drawable: { autoShapes: shapes } });
      $('.board').dataset.cls = msg?.kind === 'wrong' ? 'blunder' : msg?.kind === 'right' ? 'best' : '';
      const icon = msg?.kind === 'right' ? '<span class="cicon md" style="background:#81b64c">✓</span>' : msg?.kind === 'wrong' ? '<span class="cicon md" style="background:#ca3431">✕</span>' : '';
      const head = done ? (mode === 'learn' ? 'Line learned' : (mistakes ? 'Line complete' : 'Perfect!')) : myTurn ? (mode === 'learn' ? 'Your move — follow the arrow' : 'Your move') : 'Opponent is thinking…';
      $('#coach').innerHTML = `<div class="bubble-row"><div class="coach-av">♞</div><div class="bubble"><div class="bubble-head">${icon}<b>${esc(head)}</b></div>
        ${msg ? `<p class="say">${esc(msg.text)}</p>` : ''}${msg?.name ? `<p class="exp">Now it's the <b>${esc(msg.name)}</b>.</p>` : ''}</div></div>
        <div class="actions">${done ? (mode === 'learn' ? '<button class="btn3d green grow" id="goPractice">→ Practice from memory</button>' : `<button class="btn3d gray grow" id="again">↺ Practice again</button>${nextLink()}`) : `<span class="muted small tr-prog">Move ${Math.min(L.moves.length, idx + 1)} / ${L.moves.length}${mode === 'practice' ? ` · slips ${mistakes}` : ''}</span>`}</div>`;
      document.querySelectorAll('.tr-modes .seg').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
      const gp = $('#goPractice'); if (gp) gp.onclick = () => start('practice');
      const ag = $('#again'); if (ag) ag.onclick = () => start('practice');
      // move strip
      let h = '';
      L.moves.forEach((s, i) => {
        if (i % 2 === 0) h += `<span class="vnum">${i / 2 + 1}.</span>`;
        const shown = i < idx || (mode === 'learn' && i === idx && myTurn) || done;
        h += `<span class="mv ${i === idx - 1 ? 'cur' : ''} ${turnOf(i) === color ? 'mine' : ''}">${shown ? esc(s) : '…'}</span>`;
      });
      $('#trMoves').innerHTML = h;
    }
    function nextLink() {
      const pos = fam.findIndex((x) => x.i === L.i);
      const nx = fam.slice(pos + 1).concat(fam.slice(0, pos)).find((x) => mastery(x, color) < 3);
      return nx ? `<a class="btn3d green grow" href="#/learn/${nx.i}/${color}">→ Next line</a>` : '';
    }
    document.querySelectorAll('.tr-modes .seg').forEach((b) => (b.onclick = () => { cg.set({ fen: fens[0], lastMove: undefined }); start(b.dataset.mode); }));
    $('#trRestart').onclick = () => { cg.set({ fen: fens[0], lastMove: undefined }); start(mode); };
    start('learn');
    return () => { clearTimeout(timer); cg.destroy(); };
  }
}

export function stars(n) {
  return `<span class="stars" title="${n >= 3 ? 'Mastered' : `${n}/3 perfect runs`}">${[0, 1, 2].map((k) => `<i class="${k < n ? 'on' : ''}">●</i>`).join('')}</span>`;
}
