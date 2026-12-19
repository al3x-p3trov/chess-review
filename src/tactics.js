// Plain-language tactic explanations for a move, Chess.com-coach style.
// Detects: checkmate / allowed mate / missed mate, hanging pieces, forks, material won or lost
// along the engine line, and simple checks/captures.
import { Chess } from 'chess.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const SQUARES = [];
for (const f of 'abcdefgh') for (const r of '12345678') SQUARES.push(f + r);

const opp = (c) => (c === 'w' ? 'b' : 'w');
const cap = (s) => s[0].toUpperCase() + s.slice(1);

function mv(ch, uci) {
  try { return ch.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch { return null; }
}

function material(ch, color) {
  let s = 0;
  for (const row of ch.board()) for (const p of row) if (p) s += (p.color === color ? 1 : -1) * VAL[p.type];
  return s;
}

function minAttacker(ch, sq, color) {
  let m = Infinity;
  for (const a of ch.attackers(sq, color)) { const p = ch.get(a); if (p) m = Math.min(m, p.type === 'k' ? 100 : VAL[p.type]); }
  return m;
}

/** Is the piece on sq (owned by its color) en prise? */
function isHanging(ch, sq) {
  const p = ch.get(sq);
  if (!p || p.type === 'k') return false;
  const enemy = opp(p.color);
  if (!ch.isAttacked(sq, enemy)) return false;
  if (!ch.isAttacked(sq, p.color)) return true;
  return minAttacker(ch, sq, enemy) < VAL[p.type];
}

/** Pieces the piece on sq attacks that make it a fork (king, more valuable, or undefended). */
function forkTargets(ch, sq) {
  const p = ch.get(sq);
  if (!p) return [];
  const enemy = opp(p.color);
  const out = [];
  for (const t of SQUARES) {
    const q = ch.get(t);
    if (!q || q.color !== enemy) continue;
    if (!ch.attackers(t, p.color).includes(sq)) continue;
    if (q.type === 'k' || VAL[q.type] > VAL[p.type] || (!ch.isAttacked(t, enemy) && VAL[q.type] >= 3)) out.push({ sq: t, type: q.type });
  }
  // a fork must hit at least two things and not be immediately capturable for free
  out.sort((a, b) => (b.type === "k") - (a.type === "k") || VAL[b.type] - VAL[a.type]);
  if (out.length < 2) return [];
  if (isHanging(ch, sq) && !out.some((o) => o.type === 'k')) return [];
  return out;
}

/** Net material change for `color` along a PV, measured at a settled point. */
function pvSwing(fen, pv, color, maxPlies = 6) {
  const ch = new Chess(fen);
  const start = material(ch, color);
  let best = start, plies = 0;
  const vals = [];
  for (const u of pv.slice(0, maxPlies)) {
    if (!mv(ch, u)) break;
    plies++;
    vals.push(material(ch, color));
  }
  if (!vals.length) return 0;
  // take the value after the side to move at `fen` has had its last reply (even index from opponent's view)
  const stm = fen.split(' ')[1];
  // positions after an opponent move of `color`... use last two values' minimum for the color to avoid mid-exchange optimism
  const tail = vals.slice(-2);
  best = stm === color ? Math.min(...tail) : Math.max(...tail);
  return best - start;
}

/** After `color` has just moved in `fen`, what does it threaten next move? (null-move probe) */
function threatsOf(fen, color) {
  const parts = fen.split(' ');
  if (parts[1] === color) return [];
  const probe = new Chess(fen);
  if (probe.inCheck()) return [];
  parts[1] = color; parts[3] = '-';
  let ch;
  try { ch = new Chess(parts.join(' ')); } catch { return []; }
  const out = [];
  for (const m of ch.moves({ verbose: true })) {
    ch.move(m);
    const mate = ch.isCheckmate();
    ch.undo();
    if (mate) { out.push({ type: 'mate', san: m.san, from: m.from, to: m.to }); break; }
  }
  for (const s of SQUARES) {
    const p = ch.get(s);
    if (p && p.color !== color && VAL[p.type] >= 3 && isHanging(ch, s)) out.push({ type: 'win', piece: p.type, sq: s });
  }
  return out;
}

function threatText(th) {
  const mate = th.find((t) => t.type === 'mate');
  const wins = th.filter((t) => t.type === 'win').sort((a, b) => VAL[b.piece] - VAL[a.piece]);
  if (mate && wins.length) return `threatening checkmate on ${mate.to} and the ${NAME[wins[0].piece]} on ${wins[0].sq}`;
  if (mate) return `threatening checkmate on ${mate.to} (${mate.san})`;
  if (wins.length >= 2) return `attacking the ${NAME[wins[0].piece]} and the ${NAME[wins[1].piece]} at once`;
  if (wins.length) return `attacking the undefended ${NAME[wins[0].piece]} on ${wins[0].sq}`;
  return '';
}

function materialWord(n) {
  if (n >= 9) return 'the queen';
  if (n >= 5) return 'a rook';
  if (n === 2) return 'the exchange';
  if (n >= 3) return 'a piece';
  if (n >= 1) return n === 1 ? 'a pawn' : `${n} pawns`;
  return 'material';
}

/**
 * What kind of threat does the move just played create? Used for the "Tricky" classification.
 * Returns a Set of 'mate' | 'fork' | 'win' | 'check'.
 */
export function threatKinds(fenAfter, color, toSq) {
  const kinds = new Set();
  try {
    const ch = new Chess(fenAfter);
    if (ch.inCheck()) kinds.add('check');
    if (toSq && forkTargets(ch, toSq).length >= 2) kinds.add('fork');
    for (const th of threatsOf(fenAfter, color)) kinds.add(th.type === 'mate' ? 'mate' : 'win');
  } catch { /* ignore */ }
  return kinds;
}

/** The idea behind an engine line from `fen`, told to the side to move. */
export function lineIdea(fen, pv) {
  if (!pv || !pv.length) return '';
  const color = fen.split(' ')[1];
  const ch = new Chess(fen), sans = [];
  for (const u of pv.slice(0, 6)) { const m = mv(ch, u); if (!m) break; sans.push(m.san); if (ch.isCheckmate()) return `It leads to checkmate: ${sans.join(' ')}.`; }
  const swing = pvSwing(fen, pv, color, 6);
  const first = new Chess(fen); const m0 = mv(first, pv[0]);
  const th = m0 ? threatText(threatsOf(first.fen(), color)) : '';
  if (swing >= 1) return `It wins ${materialWord(swing)}: ${sans.slice(0, 5).join(' ')}.`;
  if (m0 && forkTargets(first, m0.to).length >= 2) return `${m0.san} forks ${list(forkTargets(first, m0.to).slice(0, 2).map((f) => 'the ' + NAME[f.type]))}.`;
  if (th) return `${m0.san} — ${th}.`;
  if (swing <= -1) return `The point: ${sans.slice(0, 4).join(' ')} — the material comes back with a better position.`;
  return `The plan: ${sans.slice(0, 4).join(' ')}.`;
}

const list = (arr) => (arr.length <= 1 ? arr.join('') : arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1]);


/**
 * Explain one move. Returns an array of short sentences (most important first).
 * mvObj: game move (with before/after FENs, san, color, captured...)
 * c: classification result; evB / evA: engine results before/after the move.
 */
export function explainMove(mvObj, c, evB, evA, prevMv) {
  if (!c) return [];
  const out = [];
  const shapes = []; // chessground arrows for the Explain view
  const hl = new Map(); // square -> css class
  out.shapes = shapes; out.hl = hl;
  const arrow = (from, to, brush = 'yellow') => shapes.push({ orig: from, dest: to, brush });
  const threatShapes = (th, brush) => { for (const t of th) { if (t.type === 'mate') arrow(t.from, t.to, brush); else hl.set(t.sq, 'tac-red'); } };
  const me = mvObj.color;
  const after = new Chess(mvObj.after);
  const before = new Chess(mvObj.before);
  const bad = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(c.cls);

  if (after.isCheckmate()) { out.push('Checkmate! Game over.'); return out; }

  // ---------- what the played move does ----------
  const own = [];
  const recapture = mvObj.captured && prevMv && prevMv.captured && prevMv.to === mvObj.to;
  if (recapture) own.push(`${mvObj.san} recaptures the ${NAME[mvObj.captured]}.`);
  else if (mvObj.captured) {
    const target = before.get(mvObj.to);
    const wasHanging = target && isHanging(before, mvObj.to);
    if (wasHanging || VAL[mvObj.captured] > VAL[mvObj.piece]) own.push(`${mvObj.san} wins the ${NAME[mvObj.captured]}${wasHanging ? ' — it was undefended' : ''}.`);
  }
  const ft = forkTargets(after, mvObj.to);
  if (!own.length && evA?.lines?.[0]) {
    const g = pvSwing(mvObj.before, [mvObj.from + mvObj.to + (mvObj.promotion || ''), ...evA.lines[0].pv], me);
    if (g >= 2) own.push(`${mvObj.san} wins ${materialWord(g)}.`);
  }
  if (!own.length && !bad) { const th = threatsOf(mvObj.after, me); const tt = threatText(th); if (tt && th.some((t) => t.type === 'mate')) { own.push(`${mvObj.san} is strong, ${tt}.`); threatShapes(th, 'yellow'); } }
  if (ft.length) for (const x of ft) { arrow(mvObj.to, x.sq); hl.set(x.sq, 'tac-red'); }
  if (ft.length) own.push(`${mvObj.san} is a fork! Your ${NAME[mvObj.piece]} attacks the ${list(ft.map((x) => NAME[x.type]))}.`);
  if (c.cls === 'brilliant') {
    const sac = SQUARES.find((s) => { const p = after.get(s); return p && p.color === me && p.type !== 'p' && isHanging(after, s); });
    if (sac) own.unshift(`You sacrifice your ${NAME[after.get(sac).type]} on ${sac} — and it works!`);
  }

  if (!bad) {
    out.push(...own);
    if (!own.length && after.inCheck() && ['best', 'great', 'excellent'].includes(c.cls)) out.push(`${mvObj.san} gives check and keeps the pressure on.`);
    // good moves that also parry a threat
    if (!own.length && c.cls === 'great') out.push('Every other move would have let the advantage slip.');
    return out;
  }

  // ---------- bad move: what it allows ----------
  const replyLine = evA?.lines?.[0];
  const reply = replyLine?.pv?.[0];
  const threats = [];
  if (replyLine && replyLine.mate != null && replyLine.mate > 0) {
    const t = new Chess(mvObj.after); const r = mv(t, reply);
    if (r) arrow(r.from, r.to, 'red');
    threats.push(replyLine.mate === 1 ? `This allows checkmate: ${r ? r.san : reply}.` : `This allows a forced checkmate in ${replyLine.mate}, starting with ${r ? r.san : reply}.`);
  } else if (reply) {
    const t = new Chess(mvObj.after);
    const r = mv(t, reply);
    if (r) {
      arrow(r.from, r.to, 'red');
      const hangingMine = SQUARES.filter((s) => { const p = after.get(s); return p && p.color === me && VAL[p.type] >= 3 && isHanging(after, s); });
      const rf = forkTargets(t, r.to);
      const swing = -pvSwing(mvObj.after, replyLine.pv, me); // material the opponent wins
      if (r.captured && hangingMine.includes(r.to)) {
        const moved = r.to === mvObj.to;
        hl.set(r.to, 'tac-red');
        threats.push(moved
          ? `This puts your ${NAME[r.captured]} on ${r.to} where it can be taken: ${r.san}.`
          : `This leaves your ${NAME[r.captured]} on ${r.to} hanging — ${r.san} takes it.`);
      } else if (rf.length && rf.length >= 2) {
        for (const x of rf) { arrow(r.to, x.sq, 'yellow'); hl.set(x.sq, 'tac-red'); }
        threats.push(`This allows ${r.san}, a fork that attacks your ${list(rf.map((x) => NAME[x.type]))}.`);
      } else if (swing >= 2) {
        threats.push(`This loses ${materialWord(swing)} after ${r.san}.`);
      } else if (!r.captured && threatText(threatsOf(t.fen(), opp(me)))) {
        threatShapes(threatsOf(t.fen(), opp(me)), 'yellow');
        threats.push(`This allows ${r.san}, ${threatText(threatsOf(t.fen(), opp(me)))}.`);
      } else if (hangingMine.length && !r.captured) {
        const s = hangingMine[0];
        hl.set(s, 'tac-red');
        threats.push(`Your ${NAME[after.get(s).type]} on ${s} is left undefended.`);
      }
    }
  }

  // ---------- bad move: what was missed ----------
  const missed = [];
  const bestLine = evB?.lines?.[0];
  const bestUci = c.bestUci;
  if (bestUci && bestLine) {
    const t = new Chess(mvObj.before);
    const b = mv(t, bestUci);
    if (b) {
      if (bestLine.mate != null && bestLine.mate > 0) {
        missed.push(bestLine.mate === 1 ? `You missed checkmate with ${b.san}!` : `You missed a forced checkmate in ${bestLine.mate}, starting with ${b.san}.`);
      } else {
        const bf = forkTargets(t, b.to);
        const gain = pvSwing(mvObj.before, bestLine.pv, me);
        if (b.captured && isHanging(before, bestUci.slice(2, 4))) missed.push(`${b.san} would have won the ${NAME[b.captured]} for free.`);
        else if (bf.length) missed.push(`${b.san} was a fork, attacking the ${list(bf.map((x) => NAME[x.type]))}.`);
        else if (gain >= 2) missed.push(`${b.san} would have won ${materialWord(gain)}.`);
        else if (threatText(threatsOf(t.fen(), me))) missed.push(`${b.san} was better, ${threatText(threatsOf(t.fen(), me))}.`);
        else if (t.inCheck() && c.cls !== 'inaccuracy') missed.push(`${b.san}, with check, was stronger.`);
        else missed.push(`${b.san} was the better move.`);
      }
    }
  }

  if (!threats.length && mvObj.piece === 'p' && ['inaccuracy', 'mistake'].includes(c.cls)) {
    const k = SQUARES.find((s) => { const p = before.get(s); return p && p.type === 'k' && p.color === me; });
    if (k && Math.abs(k.charCodeAt(0) - mvObj.from.charCodeAt(0)) <= 1 && ['f', 'g', 'h', 'b', 'c', 'd', 'e'].includes(mvObj.from[0])) threats.push('This pawn move weakens the squares around your king.');
  }
  if (c.cls === 'miss') {
    out.push('Your opponent just made a mistake and you didn\'t punish it.');
    out.push(...missed, ...threats);
  } else {
    out.push(...threats, ...missed);
  }
  return out;
}
