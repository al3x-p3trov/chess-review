// Move classification + accuracy, modelled on Chess.com "Classification V2" (Expected Points)
// thresholds published in their help center, with Lichess's open accuracy formula.
import { Chess } from 'chess.js';

export const CLASSES = {
  brilliant:  { label: 'Brilliant',  sym: '!!', color: '#1baca6' },
  great:      { label: 'Great',      sym: '!',  color: '#5c8bb0' },
  best:       { label: 'Best',       sym: '★',  color: '#81b64c' },
  excellent:  { label: 'Excellent',  sym: '👍', color: '#96bc4b' },
  good:       { label: 'Good',       sym: '✓',  color: '#95b776' },
  book:       { label: 'Book',       sym: '📖', color: '#a88865' },
  inaccuracy: { label: 'Inaccuracy', sym: '?!', color: '#f7c631' },
  mistake:    { label: 'Mistake',    sym: '?',  color: '#e58f2a' },
  miss:       { label: 'Miss',       sym: '✗',  color: '#ee6b55' },
  blunder:    { label: 'Blunder',    sym: '??', color: '#ca3431' },
};
export const CLASS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Win % (0-100) for the side to move from a centipawn / mate score. Lichess model. */
export function winPct(cp, mate) {
  if (mate != null) return mate > 0 ? 100 : mate < 0 ? 0 : 50;
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** Evaluation of a position from White's POV: { cp, mate, wp } */
export function whiteEval(ev, fen) {
  const stm = fen.split(' ')[1];
  const sign = stm === 'w' ? 1 : -1;
  if (ev.terminal) return ev.terminal;
  const l = ev.lines[0];
  if (!l) return { cp: 0, mate: null, wp: 50 };
  const cp = l.cp != null ? sign * l.cp : null;
  const mate = l.mate != null ? sign * l.mate : null;
  const wp = winPct(cp, mate);
  return { cp, mate, wp };
}

/** Analysis for a terminal position (no legal moves) */
export function terminalEval(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) {
    const whiteToMove = fen.split(' ')[1] === 'w';
    return { lines: [], bestmove: null, terminal: { cp: null, mate: null, wp: whiteToMove ? 0 : 100, mated: whiteToMove ? 'w' : 'b' } };
  }
  return { lines: [], bestmove: null, terminal: { cp: 0, mate: null, wp: 50 } };
}

const lineWp = (line) => winPct(line.cp, line.mate);

function sacrifice(fenAfter, move) {
  // After our move it's the opponent's turn. Can they win material worth >= a minor piece
  // beyond what our move itself captured?
  const c = new Chess(fenAfter);
  const us = move.color;
  const gained = move.captured ? VAL[move.captured] : 0;
  let worst = 0;
  for (const m of c.moves({ verbose: true })) {
    if (!m.captured || m.captured === 'p' || m.captured === 'k') continue;
    const v = VAL[m.captured];
    const defended = c.isAttacked(m.to, us);
    const net = defended ? v - VAL[m.piece] : v;
    worst = Math.max(worst, net);
  }
  return worst - gained >= 2;
}

/**
 * game: { moves: [{ san, lan, from, to, color, piece, captured, before, after }], startFen }
 * evals: array of engine results for positions 0..n (position i = before move i)
 * book: map positionKey -> [eco, name]
 */
export function classifyGame(game, evals, book) {
  const out = [];
  let inBook = true;
  let opening = null;
  for (let i = 0; i < game.moves.length; i++) {
    const mv = game.moves[i];
    const evB = evals[i], evA = evals[i + 1];
    if (!evB || !evA) { out.push(null); continue; }
    const white = mv.color === 'w';
    const pov = (wpWhite) => (white ? wpWhite : 100 - wpWhite);
    const before = pov(whiteEval(evB, mv.before).wp);
    const after = pov(whiteEval(evA, mv.after).wp);
    const loss = Math.max(0, before - after) / 100; // expected points lost
    const bestUci = evB.bestmove || (evB.lines[0] && evB.lines[0].pv[0]);
    const played = mv.from + mv.to + (mv.promotion || '');
    const isBest = bestUci === played;
    const second = evB.lines[1] ? lineWp(evB.lines[1]) : null;
    const bestWp = evB.lines[0] ? lineWp(evB.lines[0]) : before;
    const legalCount = new Chess(mv.before).moves().length;

    let cls;
    const key = mv.after.split(' ').slice(0, 4).join(' ');
    if (inBook && book && book[key] && i < 30) {
      cls = 'book';
      opening = book[key];
    } else {
      inBook = false;
      if (isBest || loss <= 0.0) cls = 'best';
      else if (loss < 0.02) cls = 'excellent';
      else if (loss < 0.05) cls = 'good';
      else if (loss < 0.10) cls = 'inaccuracy';
      else if (loss < 0.20) cls = 'mistake';
      else cls = 'blunder';

      // Great: the only good move (big gap to 2nd best) that keeps/changes the game's outcome.
      // Obvious recaptures don't count.
      const prevMv = game.moves[i - 1];
      const recapture = mv.captured && prevMv && prevMv.captured && prevMv.to === mv.to;
      if (cls === 'best' && legalCount > 1 && !recapture && second != null && bestWp - second >= 10 && second < 85 && after >= 40) cls = 'great';

      // Brilliant: a good piece sacrifice, not losing afterwards, and not already totally winning.
      if ((cls === 'best' || cls === 'great' || cls === 'excellent') && legalCount > 1 && after >= 50 &&
          (second == null ? before < 95 : second < 95) && sacrifice(mv.after, mv)) cls = 'brilliant';

      // Miss: opponent just erred and we failed to punish it.
      const prev = out[i - 1];
      if ((cls === 'mistake' || cls === 'blunder') && prev && (prev.cls === 'mistake' || prev.cls === 'blunder' || prev.cls === 'miss') &&
          before >= 60 && after >= 30) cls = 'miss';
    }

    out.push({
      cls, before, after, loss, bestUci, isBest,
      bestSan: bestUci ? uciToSan(mv.before, bestUci) : null,
      bestLine: evB.lines[0] ? evB.lines[0].pv : [],
      accuracy: moveAccuracy(before, after),
      opening: cls === 'book' ? opening : null,
    });
  }
  return { moves: out, opening };
}

export function uciToSan(fen, uci) {
  try {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return m.san;
  } catch { return uci; }
}

export function pvToSan(fen, pv, max = 8) {
  const c = new Chess(fen);
  const sans = [];
  for (const u of pv.slice(0, max)) {
    try { sans.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
  }
  return sans;
}

export function moveAccuracy(before, after) {
  const diff = Math.max(0, before - after);
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * diff) - 3.166924740191411;
  return Math.max(0, Math.min(100, raw + 1));
}

/** Lichess-style game accuracy: volatility-weighted mean blended with harmonic mean. */
export function gameAccuracy(game, evals, classified) {
  const wps = evals.map((e, i) => (e ? whiteEval(e, i === 0 ? game.startFen : game.moves[i - 1].after).wp : 50));
  const n = wps.length;
  const win = Math.max(2, Math.min(8, Math.floor(n / 10)));
  const windows = [];
  for (let i = 0; i < n - 1; i++) {
    const s = Math.max(0, Math.min(i, n - win));
    const slice = wps.slice(s, s + win);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const sd = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length);
    windows.push(Math.max(0.5, Math.min(12, sd)));
  }
  const res = {};
  for (const color of ['w', 'b']) {
    let wsum = 0, wacc = 0, hsum = 0, cnt = 0;
    classified.moves.forEach((c, i) => {
      if (!c || game.moves[i].color !== color) return;
      const a = c.accuracy, w = windows[i] ?? 1;
      wsum += w; wacc += a * w; hsum += 1 / Math.max(a, 1); cnt++;
    });
    if (!cnt) { res[color] = null; continue; }
    res[color] = (wacc / wsum + cnt / hsum) / 2;
  }
  return res;
}

/** Very rough performance estimate from accuracy (for fun, like a "game rating"). */
export function estimateRating(acc) {
  if (acc == null) return null;
  const pts = [[0, 100], [40, 250], [50, 500], [60, 900], [70, 1400], [80, 2000], [90, 2600], [95, 2900], [100, 3200]];
  let r = 3200;
  for (let k = 1; k < pts.length; k++) {
    if (acc <= pts[k][0]) { const [a0, r0] = pts[k - 1], [a1, r1] = pts[k]; r = r0 + ((acc - a0) / (a1 - a0)) * (r1 - r0); break; }
  }
  return Math.round(r / 25) * 25;
}

/** One-line coach-style explanation for a move */
export function explain(mv, c, nextEval) {
  if (!c) return '';
  const name = CLASSES[c.cls].label;
  const best = c.bestSan;
  const t = [];
  switch (c.cls) {
    case 'book': t.push(`${mv.san} is a book move${c.opening ? ` — ${c.opening[1]}` : ''}.`); break;
    case 'brilliant': t.push(`${mv.san} is brilliant! A strong sacrifice.`); break;
    case 'great': t.push(`${mv.san} is a great move — the only move that keeps the advantage.`); break;
    case 'best': t.push(`${mv.san} is the best move.`); break;
    case 'excellent': t.push(`${mv.san} is excellent.${best ? ` ${best} was slightly better.` : ''}`); break;
    case 'good': t.push(`${mv.san} is good.${best ? ` The best move was ${best}.` : ''}`); break;
    case 'inaccuracy': t.push(`${mv.san} is an inaccuracy.${best ? ` ${best} was better.` : ''}`); break;
    case 'mistake': t.push(`${mv.san} is a mistake.${best ? ` The best move was ${best}.` : ''}`); break;
    case 'miss': t.push(`${mv.san} is a miss — you didn't punish your opponent's error.${best ? ` ${best} was the way.` : ''}`); break;
    case 'blunder': t.push(`${mv.san} is a blunder.${best ? ` The best move was ${best}.` : ''}`); break;
    default: t.push(`${mv.san}: ${name}.`);
  }
  if (nextEval && nextEval.lines && nextEval.lines[0] && nextEval.lines[0].mate != null && nextEval.lines[0].mate > 0 && ['mistake', 'blunder', 'miss', 'inaccuracy'].includes(c.cls)) {
    t.push(`It allows mate in ${nextEval.lines[0].mate}.`);
  }
  return t.join(' ');
}

/** Coach bubble body text (the headline already says the classification). */
export function coachBody(mv, c, nextEval) {
  const best = c.bestSan;
  const mateNext = nextEval?.lines?.[0]?.mate;
  const t = {
    book: c.opening ? `A known opening move — ${c.opening[1]}.` : 'A known opening move.',
    brilliant: 'A strong piece sacrifice! Hard to find and it works.',
    great: 'The only move that holds the position — well found.',
    best: "That's the engine's top choice.",
    excellent: best ? `Very close to best. ${best} was slightly more precise.` : 'Very close to the best move.',
    good: best ? `Decent, but ${best} was stronger.` : 'A decent move.',
    inaccuracy: best ? `${best} was better.` : 'There was a better move.',
    mistake: best ? `This worsens your position. ${best} was the move.` : 'This worsens your position.',
    miss: best ? `Your opponent slipped and ${best} would have punished it.` : 'You missed a chance to punish your opponent.',
    blunder: best ? `This throws away a lot. ${best} was the move.` : 'This throws away a lot.',
  }[c.cls] || '';
  const extra = mateNext != null && mateNext > 0 && ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(c.cls) ? ` It allows mate in ${mateNext}.` : '';
  return t + extra;
}
