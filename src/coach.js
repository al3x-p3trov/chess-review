// Short, friendly one-liners for the coach bubble (the "typed" sentence under the headline),
// plus perspective handling so the text speaks to the reviewing player ("you" / "your opponent").
import { Chess } from 'chess.js';

const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const SQUARES = [];
for (const f of 'abcdefgh') for (const r of '12345678') SQUARES.push(f + r);
const opp = (c) => (c === 'w' ? 'b' : 'w');
const pick = (arr, seed) => arr[Math.abs(seed) % arr.length];

/** Rewrite tactic sentences (written as if to the mover) for the reviewing player. */
export function persp(s, isUser) {
  if (isUser) return s;
  return s
    .replace("Your opponent just made a mistake and you didn't punish it.", "You just made a mistake and your opponent didn't punish it.")
    .replace(/\bYou missed\b/g, 'They missed')
    .replace(/\bYou sacrifice\b/g, 'They sacrifice')
    .replace(/\byour\b/g, 'their')
    .replace(/\bYour\b/g, 'Their');
}

function hanging(ch, sq) {
  const p = ch.get(sq);
  if (!p || p.type === 'k') return false;
  const enemy = opp(p.color);
  if (!ch.isAttacked(sq, enemy)) return false;
  if (!ch.isAttacked(sq, p.color)) return true;
  let m = Infinity;
  for (const a of ch.attackers(sq, enemy)) { const q = ch.get(a); if (q) m = Math.min(m, q.type === 'k' ? 100 : VAL[q.type]); }
  return m < VAL[p.type];
}

function fileState(ch, file, color) {
  let mine = false, theirs = false;
  for (const r of '12345678') { const p = ch.get(file + r); if (p && p.type === 'p') { if (p.color === color) mine = true; else theirs = true; } }
  return mine ? 'closed' : theirs ? 'semi' : 'open';
}

/** Is `mv` the only legal move in its position? */
export const isForced = (mv) => { try { return new Chess(mv.before).moves().length === 1; } catch { return false; } };

/**
 * One friendly sentence about a move.
 * ctx: { isUser, prevMv, seed, sentences (tactics, already in the user's perspective), opening }
 */
export function coachLine(mv, c, ctx) {
  const { isUser, prevMv, seed = 0, sentences = [], opening } = ctx;
  const after = new Chess(mv.after);
  const before = new Chess(mv.before);
  const P = NAME[mv.piece];
  const me = mv.color;
  const They = isUser ? 'You' : 'Your opponent';
  const they = isUser ? 'you' : 'your opponent';
  const their = isUser ? 'your' : 'their';
  const bad = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(c.cls);

  if (after.isCheckmate()) {
    const k = SQUARES.find((s) => { const p = after.get(s); return p && p.type === 'k' && p.color !== me; });
    const backRank = k && (k[1] === '1' || k[1] === '8') && ['r', 'q'].includes(mv.piece) && mv.to[1] === k[1];
    return backRank ? 'Checkmate. Nothing beats a classic back-rank mate.' : pick(['Checkmate! What a finish.', 'Checkmate. Game over!'], seed);
  }
  if (isForced(mv)) return `That's it. ${isUser ? 'You' : 'They'} only had one move.`;

  if (bad) {
    if (sentences[0]) return sentences[0];
    return c.cls === 'inaccuracy' ? 'Not the most precise move here.' : c.cls === 'miss' ? 'There was a chance to punish that.' : 'This one costs a lot.';
  }

  if (c.cls === 'book') {
    if (prevMv && ['e4', 'e5', 'd4', 'd5'].includes(mv.san) && ['e4', 'e5', 'd4', 'd5'].includes(prevMv.san)) return 'Pawns meet in the middle, huh? A classic showdown.';
    if (mv.piece === 'n' && before.isAttacked(mv.to, me) === false) return pick(['Developing a knight toward the center. Textbook.', 'Knights before bishops. Classic opening play.'], seed);
    if (mv.piece === 'n' || mv.piece === 'b') return 'Protecting the pawn, developing, all in one. Can\'t argue with that, eh?';
    return opening ? `A known opening move — ${opening}.` : 'A known opening move.';
  }

  const recapture = mv.captured && prevMv && prevMv.captured && prevMv.to === mv.to;
  if (recapture) return pick(['That recapture was a logical move.', 'A straightforward recapture, huh? Okay, nothing too crazy there.', `${They} recaptured.`], seed);
  if (before.inCheck()) return isUser ? 'Good job getting out of check. Staying alive is always step one.' : pick(['Slipping away from that check, nice.', 'Your opponent gets out of check.'], seed);
  if (/[kq]/.test(mv.flags || '')) return mv.flags.includes('k') ? 'Kingside castling — the king is tucked away safely.' : 'Queenside castling. Bold, and the rook joins the game.';
  if (sentences[0]) return sentences[0];
  if (mv.captured) {
    const wasFree = hanging(before, mv.to);
    if (wasFree) return isUser ? `Easy pickings — you snapped up a hanging ${NAME[mv.captured]}.` : `Oh, they snapped up your hanging ${NAME[mv.captured]}. Easy pickings for them.`;
    return `${They} trade${isUser ? '' : 's'} on ${mv.to}.`;
  }
  // escaping an attack
  if (mv.piece !== 'p' && hanging(before, mv.from) && !hanging(after, mv.to)) return `The ${P} slips away to safety.`;
  // defending a piece that was en prise
  const saved = SQUARES.find((s) => { const p = before.get(s); return p && p.color === me && s !== mv.from && VAL[p.type] >= 3 && hanging(before, s) && !hanging(after, s); });
  if (saved) return `${They} defended ${their} ${NAME[before.get(saved).type]}, which was under attack.`;
  // pawn kicks a piece
  if (mv.piece === 'p') {
    const t = SQUARES.find((s) => { const p = after.get(s); return p && p.color !== me && VAL[p.type] >= 3 && after.attackers(s, me).includes(mv.to); });
    if (t) return `Gaining a tempo by attacking the ${NAME[after.get(t).type]}.`;
  }
  if (after.inCheck()) return pick(['A check keeps the initiative.', 'Check! Keeping the king busy.'], seed);
  if (mv.piece === 'r') {
    const fs = fileState(after, mv.to[0], me);
    if (fs === 'open') return 'Taking the open file with the rook. I like it.';
    if (fs === 'semi') return 'Rook on a semi-open file. Not bad.';
  }
  const fullmove = +mv.before.split(' ')[5];
  if ((mv.piece === 'n' || mv.piece === 'b') && (mv.from[1] === '1' || mv.from[1] === '8') && fullmove <= 15) return `Getting that ${P} ready for action. Good plan.`;
  if (mv.piece === 'p' && 'de'.includes(mv.to[0]) && fullmove <= 10) return 'Grabbing space in the center.';
  if (mv.piece === 'k' && fullmove > 25) return 'Activating the king — in the endgame it\'s a fighting piece.';

  const generic = {
    brilliant: ['A brilliant idea!', 'Wow. That is a brilliant move.'],
    great: ['A great find — the only move that keeps the edge.', 'Great move!'],
    tricky: ['Sneaky! Not the engine\'s top choice, but it sets a real trap for the opponent.', 'A tricky move — your opponent has only one good answer here.'],
    best: ['Excellent move. Top marks.', "That's the engine's top choice.", 'Nicely played.'],
    excellent: [`${They} played one of the top moves in this position.`, 'Excellent move.'],
    good: ['A solid move.', 'Fine, though there was something a bit more precise.'],
  };
  return pick(generic[c.cls] || ['A reasonable move.'], seed);
}
