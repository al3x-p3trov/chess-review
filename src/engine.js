// Stockfish 19 (WASM) wrapper. Uses the multi-threaded lite build when the page is
// cross-origin isolated (our service worker adds the headers), else the single-threaded one.

const BASE = import.meta.env.BASE_URL + 'engine/';

export class Engine {
  constructor() {
    this.threaded = typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated === true;
    const file = this.threaded ? 'stockfish-19-lite.js' : 'stockfish-19-lite-single.js';
    this.name = `Stockfish 19 lite${this.threaded ? ' (multi-thread)' : ''}`;
    this.worker = new Worker(BASE + file);
    this.listeners = new Set();
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      for (const l of [...this.listeners]) l(line);
    };
    this.queue = Promise.resolve();
    this.ready = this._init();
  }

  send(cmd) { this.worker.postMessage(cmd); }

  waitFor(pred) {
    return new Promise((resolve) => {
      const l = (line) => { if (pred(line)) { this.listeners.delete(l); resolve(line); } };
      this.listeners.add(l);
    });
  }

  async _init() {
    const ok = this.waitFor((l) => l === 'uciok');
    this.send('uci');
    await ok;
    const threads = this.threaded ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    if (this.threaded) this.send(`setoption name Threads value ${threads}`);
    this.send('setoption name Hash value 64');
    this.send('setoption name UCI_ShowWDL value false');
    const rdy = this.waitFor((l) => l === 'readyok');
    this.send('isready');
    await rdy;
  }

  /**
   * Analyse a FEN. Returns { lines: [{ multipv, depth, cp, mate, pv: [uci...] }], bestmove }
   * Scores are from the side to move's point of view.
   */
  analyse(fen, { depth = 16, multipv = 2, movetime, onInfo } = {}) {
    const job = async () => {
      await this.ready;
      const lines = [];
      const listener = (line) => {
        if (!line.startsWith('info') || !line.includes(' pv ')) return;
        const m = parseInfo(line);
        if (!m) return;
        lines[m.multipv - 1] = m;
        onInfo && onInfo(lines.filter(Boolean));
      };
      this.listeners.add(listener);
      const done = this.waitFor((l) => l.startsWith('bestmove'));
      this.send('ucinewgame');
      this.send(`setoption name MultiPV value ${multipv}`);
      this.send(`position fen ${fen}`);
      this.send(movetime ? `go movetime ${movetime}` : `go depth ${depth}`);
      const best = await done;
      this.listeners.delete(listener);
      const bestmove = best.split(' ')[1];
      return { lines: lines.filter(Boolean), bestmove: bestmove === '(none)' ? null : bestmove };
    };
    const p = this.queue.then(job, job);
    this.queue = p.catch(() => {});
    return p;
  }

  stop() { this.send('stop'); }
  terminate() { this.worker.terminate(); }
}

function parseInfo(line) {
  const t = line.split(' ');
  const get = (k) => { const i = t.indexOf(k); return i >= 0 ? t[i + 1] : undefined; };
  const depth = +get('depth');
  const multipv = +(get('multipv') || 1);
  const si = t.indexOf('score');
  if (si < 0) return null;
  // ignore lowerbound/upperbound partial lines
  if (t[si + 3] === 'lowerbound' || t[si + 3] === 'upperbound') return null;
  const kind = t[si + 1];
  const val = +t[si + 2];
  const pv = t.slice(t.indexOf('pv') + 1);
  return { depth, multipv, cp: kind === 'cp' ? val : null, mate: kind === 'mate' ? val : null, pv };
}
