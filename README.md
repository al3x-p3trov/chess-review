# ♞ Rewind — free, unlimited chess game review

**Live:** https://al3x-p3trov.github.io/chess-review/

Share a Chess.com or Lichess game (or paste a PGN) and get a full game review: move classifications
(Brilliant → Blunder), accuracy for both players, an evaluation graph, best-move arrows and an engine line
for every position. Stockfish 19 runs **in your browser**, so there are no daily limits and no account.

It's a web app you can install on your phone (Add to Home Screen) and share games into.

## How games get in

| From | How |
|---|---|
| **Android** (Chess.com / Lichess app) | Install Rewind from Chrome (⋮ → *Install app*). Then on a finished game tap **Share → Rewind**. It opens and starts the review. (Uses the Web Share Target API.) |
| **iPhone** | iOS doesn't allow web apps in the share sheet. Tap **Share → Copy** in the chess app, open Rewind, tap **📋 Paste**. Or type your username once and tap a game from **Load my games**. |
| **Desktop** | Drag the **♞ Review in Rewind** bookmarklet (on the home page) to your bookmarks bar, click it on any game page. Or paste the link. |
| **Any** | Paste a PGN. Links like `…/?url=<game link>` or `…/?pgn=<pgn>` also work. |

### Chess.com links
Chess.com's game-by-id endpoint has no CORS headers, so browsers can't read it directly. Rewind sends
Chess.com links through a tiny Cloudflare Worker ([`worker/`](worker/)), deployed at
`https://rewind-chess-proxy.belot-server.workers.dev`, which only accepts requests from the Rewind site.
Any Chess.com link works, no username needed. If the proxy is down, Rewind falls back to searching the
player's public monthly archive (last 4 months) and asks for a username once.

Redeploy the proxy after editing it:

```bash
cd worker && npx wrangler deploy
```

Lichess links work directly (Lichess allows CORS).

## Reviewing a game

- **Coach** — every move gets a headline (`c5 is a blunder`), the eval, and a short comment in plain words.
- **Explain** — the full reason, drawn on the board: red arrow = how the move is punished, yellow = the threat or fork,
  red squares = pieces left hanging. "Show how it's punished" adds the engine's refutation as a line.
- **Best** — adds the engine's best line as a variation under the move, so you can step through it.
- **Play your own moves** — drag any piece at any point (in the game or inside a line). Your move becomes a variation,
  gets analysed and classified (best / mistake / blunder…), and the coach explains it.
- **Retry (↻)** — on a bad move, try to find the better move yourself; hint and "show" if you're stuck.
- **Highlights** — the key moments of the game in one list, with autoplay.
- **Tricky (!?)** — Chess.com's newest class: a good move or inaccuracy that sets a trap (a sacrifice, fork or mate threat the best move doesn't make) and leaves the opponent only one good reply.
- **Best move inside variations** — while exploring a line, a blue arrow and "Best now" show the engine's move, and Explain tells you the idea behind it (what it wins, forks or threatens).
- **Report** — Report Card (Openings / Tactics / Strategy / Endgame), "what you could have done better" with Retry, a focus tip, strengths, and Skills points.
- **Learn This Line** — opening trainer: learn the book line you played move by move with explanations, then practise it from memory until it's mastered. 3,800+ lines, search, and your own openings.
- **Stats** — trends across all your reviews: accuracy, report-card averages, most common mistakes, your openings with results, your best moves, and Skills.
- Accuracy is a CAPS2-like model (rating-aware win chances, averaged per-move scores). It's calibrated on real Chess.com reviews, but CAPS2 itself is closed, so numbers can still differ a little.
- Clocks (when the game has them), captured material, eval graph, play/pause, keyboard ← → Space Esc.

## How the review works (research notes)

Chess.com's Game Review (Classification V2) runs Stockfish and turns evaluations into **Expected Points** —
a 0–1 winning chance. Each move is classified by how many expected points it loses, using the cutoffs
Chess.com publishes:

| Class | EP lost |
|---|---|
| Best | 0 (the engine's move) |
| Excellent | 0 – 0.02 |
| Good | 0.02 – 0.05 |
| Inaccuracy | 0.05 – 0.10 |
| Mistake | 0.10 – 0.20 |
| Blunder | ≥ 0.20 |

Special classes (Chess.com uses rating-dependent rules; Rewind uses fixed approximations):

- **Brilliant** — best/near-best move that is a real piece sacrifice (the opponent can win ≥ a minor piece net),
  you're not worse afterwards, and you weren't already completely winning without it.
- **Great** — the only good move: the engine's 2nd choice is ≥ 10% win-chance worse (simple recaptures excluded).
- **Miss** — your opponent just made a mistake/blunder and you failed to punish it.
- **Book** — the position is in the opening database ([lichess-org/chess-openings](https://github.com/lichess-org/chess-openings), CC0).

Differences from Chess.com:
- Expected points use the open Lichess win-probability curve (`50 + 50·(2/(1+e^(−0.00368·cp)) − 1)`), not
  Chess.com's private rating-aware model.
- Accuracy uses the open Lichess formula (per-move accuracy from win-% drop, volatility-weighted + harmonic mean),
  not CAPS2 (private). Scores land in a similar range.
- "Est. game rating" is a rough accuracy → rating map, for fun.
- Engine: Stockfish 19 *lite* NNUE (WASM, ~1.8 MB). Multi-threaded when the page is cross-origin isolated
  (the service worker adds COOP/COEP headers since GitHub Pages can't), single-threaded otherwise.
  Depth 14 by default; change it in Settings.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173 (the proxy only allows port 5179: npm run dev -- --port 5179)
npm run build      # -> dist/
npm run openings   # rebuild public/openings.json from scripts/data/*.tsv
```

Pushing to `main` deploys to GitHub Pages via `.github/workflows/deploy.yml`.

Files: `src/engine.js` (UCI wrapper), `src/analysis.js` (classification + accuracy),
`src/import.js` (Chess.com / Lichess / PGN), `src/main.js` (UI), `public/sw.js` (offline + isolation),
`public/manifest.webmanifest` (install + share target).

## Credits & license

GPL-3.0. Uses [Stockfish](https://stockfishchess.org) via [stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0),
[chessground](https://github.com/lichess-org/chessground) (GPL-3.0), [chess.js](https://github.com/jhlywa/chess.js) (BSD-2).
Not affiliated with Chess.com or Lichess.
