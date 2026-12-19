// Builds public/openings.json: position key (first 4 FEN fields) -> [eco, name]
// Source: lichess-org/chess-openings (CC0).
import { readFileSync, writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';
const out = {};
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const lines = readFileSync(new URL(`./data/${f}.tsv`, import.meta.url), 'utf8').trim().split('\n').slice(1);
  for (const line of lines) {
    const [eco, name, pgn] = line.split('\t');
    const c = new Chess();
    c.loadPgn(pgn);
    const key = c.fen().split(' ').slice(0, 4).join(' ');
    // keep the longest (most specific) name for a position
    if (!out[key] || out[key][1].length < name.length) out[key] = [eco, name];
  }
}
writeFileSync(new URL('../public/openings.json', import.meta.url), JSON.stringify(out));
console.log(Object.keys(out).length, 'positions');

// public/opening-lines.json: [[eco, name, "e4 e5 Nf3 ..."], ...] — the move lists, for the "Learn This Line" trainer.
const lines = [];
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const rows = readFileSync(new URL(`./data/${f}.tsv`, import.meta.url), 'utf8').trim().split('\n').slice(1);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    const c = new Chess();
    c.loadPgn(pgn);
    lines.push([eco, name, c.history().join(' ')]);
  }
}
writeFileSync(new URL('../public/opening-lines.json', import.meta.url), JSON.stringify(lines));
console.log(lines.length, 'lines');
