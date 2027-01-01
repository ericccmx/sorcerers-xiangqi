// Module Web Worker wrapper for the Xiangqi AI.
// Usage (main thread):
//   const w = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module' });
//   w.postMessage({ id: 1, fen: game.toFEN(), side: game.turn, timeMs: 1500 });
//   w.onmessage = (e) => { const { id, from, to } = e.data; ... };
//
// Request fields:
//   fen       : position as Xiangqi FEN, OR
//   pieces    : [{type, side, x, y}] with `turn` ('r'|'b') -- alternative to fen
//   moves     : optional [{from:{x,y},to:{x,y}}], replayed from `startFen` (default: standard
//               opening) so the AI is aware of repetitions; overrides fen/pieces
//   side      : side to move for the AI (defaults to the position's side to move)
//   timeMs    : time budget (default 1500), depth: max depth (default 32)
//   id        : echoed back
// Response: { id, from:{x,y}, to:{x,y}, score, depth, nodes, timeMs } or { id, from:null, to:null } if
// no legal move, or { id, error } on failure.

import { Xiangqi, START_FEN } from './xiangqi.js';
import { findBestMove } from './ai.js';

// difficulty: search depth / time, and how often a careless move slips through
export const LEVELS = {
  1: { depth: 1, timeMs: 120, blunder: 0.45 },   // 入門 novice
  2: { depth: 2, timeMs: 300, blunder: 0.2 },    // 初級 easy
  3: { depth: 4, timeMs: 700, blunder: 0.06 },   // 中級 intermediate
  4: { depth: 8, timeMs: 1600, blunder: 0 },     // 高級 hard
  5: { depth: 32, timeMs: 4000, blunder: 0 },    // 大師 master
};

self.onmessage = (e) => {
  const d = e.data || {};
  try {
    const g = new Xiangqi();
    if (d.moves) {
      g.fromFEN(d.startFen || START_FEN);
      for (const m of d.moves) {
        if (!g.move(m.from, m.to)) throw new Error('Illegal move in replay');
      }
    } else if (d.fen) {
      g.fromFEN(d.fen);
    } else if (d.pieces) {
      g.setPosition(d.pieces, d.turn || 'r');
    }
    const side = d.side || g.turn;
    let opts = { timeMs: d.timeMs ?? 1500, depth: d.depth ?? 32 };
    if (d.level) {
      const L = LEVELS[d.level] || LEVELS[3];
      opts = { timeMs: L.timeMs, depth: L.depth };
      // weaker levels sometimes play a careless move instead of the searched one
      if (Math.random() < L.blunder) {
        const ms = g.allLegalMoves(side);
        if (ms.length) {
          const caps = ms.filter(m => g.get(m.to.x, m.to.y));
          const pool = caps.length && Math.random() < 0.5 ? caps : ms;
          const m = pool[(Math.random() * pool.length) | 0];
          self.postMessage({ id: d.id, ...m, score: 0, depth: 0, nodes: 0, careless: true });
          return;
        }
      }
    }
    const r = findBestMove(g, side, opts);
    if (!r) self.postMessage({ id: d.id, from: null, to: null });
    else self.postMessage({ id: d.id, ...r });
  } catch (err) {
    self.postMessage({ id: d.id, error: String(err && err.message || err) });
  }
};
