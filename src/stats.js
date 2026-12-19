// Advanced Stats — trends across every game you've reviewed here: accuracy over time, report-card
// averages, your most common mistake types, openings with results, and your best moves to relive.
import { CLASSES, CLASS_ORDER, classifyGame, gameAccuracy } from './analysis.js';
import { buildReport, grade, THEMES, skillProgress, SKILL_CATS } from './report.js';
import { family, getLines, lineForGame, mastery, stars } from './trainer.js';

export async function renderStats(app, ctx) {
  const { esc, BASE, loadGames, parseGame, settings, openingsMap, classIcon } = ctx;
  const me = [settings.chesscomUser, settings.lichessUser].filter(Boolean).map((s) => s.toLowerCase());
  const book = await openingsMap();
  const lines = await getLines(BASE);
  const rows = [];
  for (const rec of loadGames()) {
    try {
      if (!rec.evals || !rec.evals.length || !rec.evals.every(Boolean)) continue;
      const game = parseGame(rec.pgn);
      if (rec.evals.length !== game.moves.length + 1) continue;
      const H = game.headers;
      const color = me.includes((H.White || '').toLowerCase()) ? 'w' : me.includes((H.Black || '').toLowerCase()) ? 'b' : null;
      if (!color) continue;
      const ratings = { w: +H.WhiteElo || undefined, b: +H.BlackElo || undefined };
      const cl = classifyGame(game, rec.evals, book);
      const acc = gameAccuracy(game, rec.evals, cl, ratings);
      const rep = buildReport(game, rec.evals, cl, color, ratings);
      const res = H.Result === '1/2-1/2' ? 'D' : (H.Result === '1-0') === (color === 'w') ? 'W' : H.Result === '*' ? '?' : 'L';
      const r = lineForGame(lines, game.moves.map((m) => m.san));
      rows.push({ rec, game, cl, acc, rep, color, res, op: r ? r.line : null, date: rec.savedAt || 0 });
    } catch (e) { console.warn(e); }
  }
  rows.sort((a, b) => a.date - b.date);

  if (!rows.length) {
    app.innerHTML = `<div class="home"><section class="card hero"><h1>📊 Your stats</h1>
      <p class="muted">${me.length ? 'Review a few of your games first — your stats build up from every finished review.' : 'Save your Chess.com or Lichess username on the home page so I know which side you played, then review a few games.'}</p>
      <a class="btn primary" href="#/">Review a game</a></section></div>`;
    return () => {};
  }

  const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const myAcc = rows.map((r) => r.acc[r.color]).filter((x) => x != null);
  const oppAcc = rows.map((r) => r.acc[r.color === 'w' ? 'b' : 'w']).filter((x) => x != null);
  const wdl = { W: 0, D: 0, L: 0 };
  rows.forEach((r) => { if (wdl[r.res] != null) wdl[r.res]++; });
  const totals = {};
  rows.forEach((r) => r.cl.moves.forEach((c, i) => { if (c && r.game.moves[i].color === r.color) totals[c.cls] = (totals[c.cls] || 0) + 1; }));
  const nMoves = Object.values(totals).reduce((s, x) => s + x, 0) || 1;
  const cardAvg = {};
  for (const k of ['openings', 'tactics', 'strategy', 'endgame']) cardAvg[k] = mean(rows.map((r) => r.rep.card[k]).filter((x) => x != null));
  const themes = {};
  rows.forEach((r) => Object.entries(r.rep.themes).forEach(([k, v]) => { themes[k] = (themes[k] || 0) + v; }));
  const themeList = Object.entries(themes).sort((a, b) => b[1] - a[1]);
  const ops = new Map();
  rows.forEach((r) => {
    if (!r.op) return;
    const k = family(r.op.name) + '|' + r.color;
    if (!ops.has(k)) ops.set(k, { name: family(r.op.name), color: r.color, L: r.op, n: 0, W: 0, D: 0, L2: 0, acc: [] });
    const o = ops.get(k); o.n++; if (r.res === 'W') o.W++; else if (r.res === 'D') o.D++; else if (r.res === 'L') o.L2++;
    if (r.rep.card.openings != null) o.acc.push(r.rep.card.openings);
  });
  const best = [];
  rows.forEach((r) => r.cl.moves.forEach((c, i) => {
    if (c && r.game.moves[i].color === r.color && ['brilliant', 'great', 'tricky'].includes(c.cls)) best.push({ r, i, c });
  }));
  best.sort((a, b) => CLASS_ORDER.indexOf(a.c.cls) - CLASS_ORDER.indexOf(b.c.cls) || b.r.date - a.r.date);

  // accuracy trend sparkline
  const W = 600, Hh = 120;
  const pts = rows.map((r, i) => [rows.length === 1 ? W / 2 : (i / (rows.length - 1)) * W, Hh - ((r.acc[r.color] ?? 0) / 100) * Hh]);
  const spark = `<svg viewBox="0 0 ${W} ${Hh}" class="spark" preserveAspectRatio="none">
    ${[25, 50, 75].map((y) => `<line x1="0" x2="${W}" y1="${Hh - (y / 100) * Hh}" y2="${Hh - (y / 100) * Hh}" stroke="#ffffff14"/>`).join('')}
    <polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#81b64c" stroke-width="3" vector-effect="non-scaling-stroke"/>
    ${pts.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="5" fill="${rows[i].res === 'W' ? '#81b64c' : rows[i].res === 'L' ? '#ca3431' : '#8b8987'}" vector-effect="non-scaling-stroke"/>`).join('')}</svg>`;

  const gradeCell = (label, v) => { const g = grade(v); return `<div class="rc-cell ${g ? g[2] : 'na'}"><span class="rc-label">${label}</span><b>${v == null ? '–' : v.toFixed(0)}</b><span class="rc-grade">${g ? g[1] : 'Not enough games'}</span></div>`; };
  const sk = skillProgress();

  app.innerHTML = `<div class="home stats">
    <section class="card hero"><h1>📊 Your stats</h1>
      <p class="muted">${rows.length} reviewed game${rows.length > 1 ? 's' : ''} · ${wdl.W}W ${wdl.D}D ${wdl.L}L</p>
      <div class="st-kpis">
        <div><span class="muted small">Your accuracy</span><b>${mean(myAcc).toFixed(1)}</b></div>
        <div><span class="muted small">Opponents</span><b>${mean(oppAcc).toFixed(1)}</b></div>
        <div><span class="muted small">Best game</span><b>${Math.max(...myAcc).toFixed(1)}</b></div>
        <div><span class="muted small">Blunders / game</span><b>${((totals.blunder || 0) / rows.length).toFixed(1)}</b></div>
      </div>
      <div class="st-spark">${spark}<span class="muted small">Accuracy per game, oldest → newest (green = win, red = loss)</span></div>
    </section>

    <section class="card"><h2>Report card <span class="muted small">average over your games</span></h2>
      <div class="rc-grid">${gradeCell('Openings', cardAvg.openings)}${gradeCell('Tactics', cardAvg.tactics)}${gradeCell('Strategy', cardAvg.strategy)}${gradeCell('Endgame', cardAvg.endgame)}</div></section>

    ${themeList.length ? `<section class="card"><h2>What to work on</h2>
      <ol class="st-themes">${themeList.slice(0, 4).map(([k, v], j) => `<li><b>${esc(THEMES[k].label)}</b> <span class="muted small">${v}× in ${rows.length} game${rows.length > 1 ? 's' : ''}</span>${j === 0 ? `<p>${esc(THEMES[k].tip)}</p>` : ''}</li>`).join('')}</ol></section>` : ''}

    <section class="card"><h2>Move quality</h2>
      <div class="st-bars">${CLASS_ORDER.filter((k) => totals[k]).map((k) => `<div class="st-bar"><span class="st-bl">${classIcon(k, 'xs')} ${CLASSES[k].label}</span>
        <span class="st-track"><i style="width:${(totals[k] / nMoves) * 100}%;background:${CLASSES[k].color}"></i></span><span class="st-n">${totals[k]}</span></div>`).join('')}</div></section>

    ${ops.size ? `<section class="card"><h2>Your openings</h2><div class="st-ops">
      <div class="st-op head"><span>Opening</span><span>Games</span><span>W / D / L</span><span>Acc.</span><span></span></div>
      ${[...ops.values()].sort((a, b) => b.n - a.n).map((o) => `<div class="st-op"><span><b>${esc(o.name)}</b> <span class="muted small">as ${o.color === 'w' ? 'White' : 'Black'}</span></span>
        <span>${o.n}</span><span>${o.W} / ${o.D} / ${o.L2}</span><span>${o.acc.length ? mean(o.acc).toFixed(0) : '–'}</span>
        <a class="btn3d gray sm" href="#/learn/${o.L.i}/${o.color}">🎓 Learn ${stars(mastery(o.L, o.color))}</a></div>`).join('')}</div></section>` : ''}

    ${best.length ? `<section class="card"><h2>Relive your best moves</h2><div class="hl-list">${best.slice(0, 12).map(({ r, i, c }) => {
      const m = r.game.moves[i], p = m.before.split(' ');
      return `<a class="hl-card" href="#/review/${r.rec.id}/${i + 1}">${classIcon(c.cls, 'sm')}<span class="hl-txt"><b>${p[5]}${p[1] === 'w' ? '.' : '...'} ${esc(m.san)}</b> <span style="color:${CLASSES[c.cls].color}">${CLASSES[c.cls].label}</span>
        <span class="muted">${esc(r.rec.white)} vs ${esc(r.rec.black)}</span></span></a>`;
    }).join('')}</div></section>` : ''}

    <section class="card"><h2>Skills</h2>${SKILL_CATS.map((cat) => `<div class="sk-cat"><h3>${cat}</h3><div class="sk-grid">${sk.filter((s) => s.cat === cat).map((s) => `
      <div class="sk ${s.mastered ? 'done' : ''}" title="${esc(s.desc)}"><span class="sk-ic">${s.icon}</span><span class="sk-t"><b>${esc(s.name)}</b><span class="muted small">${s.mastered ? 'Mastered' : `${s.points} / ${s.need}`}</span></span>
      <span class="sk-track"><i style="width:${(s.points / s.need) * 100}%"></i></span></div>`).join('')}</div></div>`).join('')}</section>
  </div>`;
  return () => {};
}
