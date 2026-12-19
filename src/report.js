// Personal coaching: Report Card (Openings / Tactics / Strategy / Endgame), Takeaways ("here's what you
// could have done better"), strengths, and Skills (habit points across five categories, saved across games).
import { Chess } from 'chess.js';
import { moveAccuracies, winPct } from './analysis.js';
import { explainMove } from './tactics.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const opp = (c) => (c === 'w' ? 'b' : 'w');

function pieceMaterial(fen) {
  let s = 0;
  for (const ch of fen.split(' ')[0]) { const t = ch.toLowerCase(); if ('nbrq'.includes(t)) s += VAL[t]; }
  return s; // both sides, no pawns/kings (start = 62)
}
function matDiff(fen, color) {
  let s = 0;
  for (const ch of fen.split(' ')[0]) { const t = ch.toLowerCase(); if (VAL[t] != null) s += (ch === t ? -1 : 1) * VAL[t] * (color === 'w' ? 1 : -1); }
  return s;
}

/** Ply ranges for the three phases. */
export function phases(game, classified) {
  const n = game.moves.length;
  let lastBook = 0;
  classified.moves.forEach((c, i) => { if (c && c.cls === 'book') lastBook = i + 1; });
  const openEnd = Math.min(n, Math.max(lastBook, Math.min(20, n)), 30);
  let endStart = n;
  for (let i = 0; i < n; i++) {
    const m = pieceMaterial(game.moves[i].after);
    const queens = (game.moves[i].after.split(' ')[0].match(/q/gi) || []).length;
    if (m <= 26 || (queens === 0 && m <= 34)) { endStart = Math.max(i + 1, openEnd); break; }
  }
  return { opening: [0, openEnd], middlegame: [openEnd, endStart], endgame: [endStart, n] };
}

const GRADES = [[90, 'Excellent', 'great'], [80, 'Good', 'good'], [65, 'Okay', 'ok'], [0, 'Needs work', 'bad']];
const grade = (v) => (v == null ? null : GRADES.find(([t]) => v >= t));

/** Sentences → mistake theme. */
function themeOf(text, cls) {
  const t = text.toLowerCase();
  if (/checkmate|mate\b|mate:|qf7#|#/.test(t) && /allow|threat/.test(t)) return 'mate';
  if (/fork/.test(t)) return 'fork';
  if (/hang|undefended|can be taken|loses (a|the) |loses material|after .*x/.test(t)) return 'hanging';
  if (/king/.test(t) && /weak|squares around/.test(t)) return 'king';
  if (cls === 'miss' || /missed|didn't punish/.test(t)) return 'missed';
  return 'position';
}
const THEMES = {
  hanging: { label: 'Leaving pieces unprotected', tip: 'Before every move, ask: “What does my opponent attack after this?” Count attackers and defenders on each piece.' },
  mate: { label: 'Missing checkmate threats', tip: 'Every move, look for your opponent’s checks first. Weak back ranks and f7/f2 are the usual targets.' },
  fork: { label: 'Allowing forks', tip: 'Watch knight jumps and queen moves that hit two pieces at once — keep your pieces defended and off forkable squares.' },
  king: { label: 'King safety', tip: 'Avoid pushing the pawns in front of your king early (like …f6 or …g5). Castle and keep that pawn shield.' },
  missed: { label: 'Not punishing mistakes', tip: 'When your opponent’s move looks odd, stop and look for captures, checks and threats — there is often a tactic.' },
  position: { label: 'Slowly drifting', tip: 'Have a plan every move: improve your worst piece, take open files, and trade when you are ahead.' },
};

/**
 * Build the report for one colour.
 * Returns { card:{openings,tactics,strategy,endgame}, phaseAcc, takeaways:[{ply,text,better,theme}], themes, strengths, focus }
 */
export function buildReport(game, evals, classified, color, ratings = {}) {
  const per = moveAccuracies(game, evals, ratings);
  const ph = phases(game, classified);
  const mine = (i) => game.moves[i].color === color && classified.moves[i] && per[i] != null;
  const avg = (idx) => { const a = idx.filter(mine).map((i) => per[i]); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
  const range = ([a, b]) => Array.from({ length: Math.max(0, b - a) }, (_, k) => a + k);

  // sharp = moves where only one move works, or where a tactic was on/against the board
  const sharp = [], calm = [];
  for (let i = 0; i < game.moves.length; i++) {
    if (!mine(i)) continue;
    const c = classified.moves[i], e = evals[i];
    const l0 = e?.lines?.[0], l1 = e?.lines?.[1];
    const gap = l0 && l1 ? winPct(l0.cp, l0.mate) - winPct(l1.cp, l1.mate) : 0;
    const prev = classified.moves[i - 1];
    const tactical = gap >= 12 || ['blunder', 'mistake', 'miss', 'brilliant', 'great', 'tricky'].includes(c.cls) || (prev && ['mistake', 'blunder'].includes(prev.cls)) || game.moves[i].captured;
    (tactical ? sharp : calm).push(i);
  }
  const midCalm = calm.filter((i) => i >= ph.opening[1] && i < ph.endgame[0]);
  const card = {
    openings: avg(range(ph.opening)),
    tactics: avg(sharp),
    strategy: avg(midCalm.length >= 3 ? midCalm : calm.filter((i) => i >= ph.opening[1])),
    endgame: ph.endgame[1] - ph.endgame[0] >= 4 ? avg(range(ph.endgame)) : null,
  };
  const phaseAcc = { opening: avg(range(ph.opening)), middlegame: avg(range(ph.middlegame)), endgame: card.endgame };

  // takeaways: biggest errors, with the better move and the reason
  const errs = [];
  for (let i = 0; i < game.moves.length; i++) {
    const c = classified.moves[i];
    if (!mine(i) || !['blunder', 'mistake', 'miss', 'inaccuracy'].includes(c.cls)) continue;
    let s = [];
    try { s = explainMove(game.moves[i], c, evals[i], evals[i + 1], game.moves[i - 1]); } catch { /* */ }
    const text = s[0] || (c.cls === 'miss' ? 'Your opponent had just made a mistake and this move let them off the hook.' : 'This gave away part of your advantage.');
    errs.push({ ply: i + 1, cls: c.cls, loss: c.loss, text, better: c.bestSan, theme: themeOf(s.join(' '), c.cls), san: game.moves[i].san, fen: game.moves[i].before });
  }
  errs.sort((a, b) => b.loss - a.loss);
  const themes = {};
  for (const e of errs.filter((x) => x.cls !== 'inaccuracy')) themes[e.theme] = (themes[e.theme] || 0) + 1;
  const topTheme = Object.entries(themes).sort((a, b) => b[1] - a[1])[0];

  // strengths
  const cnt = (k) => classified.moves.filter((c, i) => c && c.cls === k && game.moves[i].color === color).length;
  const strengths = [];
  const bookN = cnt('book');
  if (cnt('brilliant')) strengths.push(`${cnt('brilliant')} brilliant move${cnt('brilliant') > 1 ? 's' : ''} — a real sacrifice that worked.`);
  if (cnt('great')) strengths.push(`Found ${cnt('great')} great move${cnt('great') > 1 ? 's' : ''} — the only good move in a critical position.`);
  if (cnt('tricky')) strengths.push(`${cnt('tricky')} tricky move${cnt('tricky') > 1 ? 's' : ''} that set real problems for your opponent.`);
  if (bookN >= 5) strengths.push(`Knew the opening — ${bookN} book moves.`);
  const best = Object.entries(card).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] >= 80) strengths.push(`Your ${best[0] === 'openings' ? 'opening' : best[0]} play was ${grade(best[1])[1].toLowerCase()} (${best[1].toFixed(0)}).`);
  const oppErr = classified.moves.filter((c, i) => c && game.moves[i].color === opp(color) && ['mistake', 'blunder'].includes(c.cls)).length;
  const punished = classified.moves.filter((c, i) => c && game.moves[i].color === color && i && classified.moves[i - 1] && ['mistake', 'blunder'].includes(classified.moves[i - 1].cls) && ['best', 'great', 'excellent', 'brilliant'].includes(c.cls)).length;
  if (oppErr && punished) strengths.push(`Punished ${punished} of your opponent's ${oppErr} mistake${oppErr > 1 ? 's' : ''} right away.`);

  return {
    card, phaseAcc, takeaways: errs.slice(0, 3), themes, strengths: strengths.slice(0, 4),
    focus: topTheme ? { key: topTheme[0], ...THEMES[topTheme[0]] } : null,
  };
}
export { GRADES, grade, THEMES };

// ---------------- Skills ----------------
// Each skill: detect(game, classified, color) -> plies (1-based) where it was shown.
const SKILL_KEY = 'rewind.skills';
const castled = (m) => m.san.startsWith('O-O');
function fileOpen(fen, file) { for (const r of '12345678') { const p = new Chess(fen).get(file + r); if (p && p.type === 'p') return false; } return true; }
function isPassed(fen, sq, color) {
  const ch = new Chess(fen);
  const f = sq.charCodeAt(0), r = +sq[1];
  for (let df = -1; df <= 1; df++) {
    const ff = String.fromCharCode(f + df);
    if (ff < 'a' || ff > 'h') continue;
    for (let rr = r + (color === 'w' ? 1 : -1); rr >= 1 && rr <= 8; rr += color === 'w' ? 1 : -1) {
      const p = ch.get(ff + rr); if (p && p.type === 'p' && p.color !== color) return false;
    }
  }
  return true;
}
const good = (c) => c && ['best', 'excellent', 'great', 'brilliant', 'book', 'good', 'tricky'].includes(c.cls);

export const SKILLS = [
  { id: 'castle', cat: 'Fundamentals', name: 'Castle early', need: 5, icon: '🏰', desc: 'Castle within the first 10 moves to keep your king safe and connect your rooks.',
    detect: (g, cl, col) => g.moves.map((m, i) => (m.color === col && castled(m) && +m.before.split(' ')[5] <= 10 ? i + 1 : 0)).filter(Boolean) },
  { id: 'develop', cat: 'Fundamentals', name: 'Develop your pieces', need: 5, icon: '🐴', desc: 'Get all four knights and bishops off the back rank by move 12.',
    detect: (g, cl, col) => {
      const home = col === 'w' ? ['b1', 'g1', 'c1', 'f1'] : ['b8', 'g8', 'c8', 'f8'];
      const left = new Set(home);
      for (let i = 0; i < g.moves.length; i++) { const m = g.moves[i]; if (m.color === col) left.delete(m.from); if (left.size === 0) return +m.before.split(' ')[5] <= 12 ? [i + 1] : []; }
      return [];
    } },
  { id: 'safe', cat: 'Fundamentals', name: 'Keep pieces safe', need: 8, icon: '🛡️', desc: 'Get through the opening (15 moves) without a blunder.',
    detect: (g, cl, col) => { const n = Math.min(g.moves.length, 30); for (let i = 0; i < n; i++) if (g.moves[i].color === col && cl.moves[i] && cl.moves[i].cls === 'blunder') return []; return n >= 30 ? [30] : []; } },
  { id: 'book', cat: 'Openings', name: 'Know your theory', need: 20, icon: '📖', desc: 'Every book move you play counts — the more theory you know, the better your positions.',
    detect: (g, cl, col) => cl.moves.map((c, i) => (c && c.cls === 'book' && g.moves[i].color === col ? i + 1 : 0)).filter(Boolean).slice(0, 6) },
  { id: 'center', cat: 'Openings', name: 'Control the center', need: 5, icon: '🎯', desc: 'Put a pawn on e4/d4 (or e5/d5) in your first three moves.',
    detect: (g, cl, col) => { for (let i = 0; i < Math.min(6, g.moves.length); i++) { const m = g.moves[i]; if (m.color === col && m.piece === 'p' && ['e4', 'd4', 'e5', 'd5'].includes(m.to)) return [i + 1]; } return []; } },
  { id: 'punish', cat: 'Tactics', name: 'Punish mistakes', need: 5, icon: '⚔️', desc: 'When your opponent makes a mistake, find the move that takes advantage.',
    detect: (g, cl, col) => cl.moves.map((c, i) => (c && g.moves[i].color === col && i && cl.moves[i - 1] && ['mistake', 'blunder'].includes(cl.moves[i - 1].cls) && ['best', 'great', 'brilliant', 'excellent'].includes(c.cls) ? i + 1 : 0)).filter(Boolean) },
  { id: 'free', cat: 'Tactics', name: 'Take free material', need: 8, icon: '💰', desc: 'Capture pieces your opponent left undefended.',
    detect: (g, cl, col) => g.moves.map((m, i) => {
      if (m.color !== col || !m.captured || VAL[m.captured] < 3 || !good(cl.moves[i])) return 0;
      const prev = g.moves[i - 1];
      if (prev && prev.captured && prev.to === m.to) return 0; // recapture
      const ch = new Chess(m.before);
      return ch.isAttacked(m.to, opp(col)) ? 0 : i + 1;
    }).filter(Boolean) },
  { id: 'mate', cat: 'Tactics', name: 'Deliver checkmate', need: 3, icon: '👑', desc: 'Finish the game with checkmate.',
    detect: (g, cl, col) => { const m = g.moves[g.moves.length - 1]; return m && m.color === col && m.san.endsWith('#') ? [g.moves.length] : []; } },
  { id: 'files', cat: 'Strategy', name: 'Rooks on open files', need: 6, icon: '🗼', desc: 'Put your rooks on open or half-open files where they have room to work.',
    detect: (g, cl, col) => g.moves.map((m, i) => (m.color === col && m.piece === 'r' && m.from[0] !== m.to[0] && fileOpen(m.after, m.to[0]) && good(cl.moves[i]) ? i + 1 : 0)).filter(Boolean).slice(0, 3) },
  { id: 'trade', cat: 'Strategy', name: 'Trade when ahead', need: 6, icon: '⚖️', desc: 'When you are up material, trading pieces brings you closer to a win.',
    detect: (g, cl, col) => g.moves.map((m, i) => (m.color === col && m.captured && VAL[m.captured] >= 3 && matDiff(m.before, col) >= 3 && good(cl.moves[i]) ? i + 1 : 0)).filter(Boolean).slice(0, 3) },
  { id: 'king', cat: 'Endgame', name: 'Active king', need: 5, icon: '🤴', desc: 'In the endgame the king is a fighting piece — bring it toward the center.',
    detect: (g, cl, col) => g.moves.map((m, i) => {
      if (m.color !== col || m.piece !== 'k' || castled(m) || pieceMaterial(m.before) > 26 || !good(cl.moves[i])) return 0;
      const dist = (s) => Math.max(Math.abs(s.charCodeAt(0) - 100.5), Math.abs(+s[1] - 4.5));
      return dist(m.to) < dist(m.from) ? i + 1 : 0;
    }).filter(Boolean).slice(0, 3) },
  { id: 'passer', cat: 'Endgame', name: 'Push passed pawns', need: 5, icon: '🏃', desc: 'Passed pawns must be pushed — advance them toward promotion.',
    detect: (g, cl, col) => g.moves.map((m, i) => (m.color === col && m.piece === 'p' && !m.captured && (col === 'w' ? +m.to[1] >= 5 : +m.to[1] <= 4) && isPassed(m.before, m.from, col) && good(cl.moves[i]) ? i + 1 : 0)).filter(Boolean).slice(0, 3) },
];
export const SKILL_CATS = ['Fundamentals', 'Openings', 'Tactics', 'Strategy', 'Endgame'];

const loadSkills = () => { try { return JSON.parse(localStorage.getItem(SKILL_KEY) || '{}'); } catch { return {}; } };
/** Skill plies earned in this game: [{skill, ply}] */
export function skillsInGame(game, classified, color) {
  const out = [];
  for (const s of SKILLS) { let p = []; try { p = s.detect(game, classified, color); } catch { /* */ } for (const ply of p) out.push({ skill: s, ply }); }
  return out;
}
/** Record this game's points (once per game). Returns { gained, mastered:[skill] } */
export function claimSkills(gameId, earned) {
  const st = loadSkills();
  const mastered = [];
  let gained = 0;
  for (const s of SKILLS) {
    const e = st[s.id] || { points: 0, games: {} };
    const n = earned.filter((x) => x.skill.id === s.id).length;
    const before = e.points;
    const prevN = e.games[gameId] || 0;
    if (n > prevN) { e.points += n - prevN; e.games[gameId] = n; gained += n - prevN; }
    if (before < s.need && e.points >= s.need) mastered.push(s);
    st[s.id] = e;
  }
  localStorage.setItem(SKILL_KEY, JSON.stringify(st));
  return { gained, mastered };
}
export function skillProgress() {
  const st = loadSkills();
  return SKILLS.map((s) => ({ ...s, points: Math.min(s.need, st[s.id]?.points || 0), mastered: (st[s.id]?.points || 0) >= s.need }));
}
