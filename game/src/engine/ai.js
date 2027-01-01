// Xiangqi AI: negamax + alpha-beta (PVS), iterative deepening under a time limit,
// transposition table, null-move pruning, late-move reductions, MVV-LVA / killer / history
// move ordering and capture quiescence search. Works on a clone of the game (make/unmake),
// so the caller's game is never touched.

import { CHARIOT, CANNON, HORSE } from './xiangqi.js';

const MATE = 30000;
const INF = 32000;
const MATE_BOUND = MATE - 256;
const MAX_PLY = 96;

// ---- Evaluation ----
// Material (index = type: king, advisor, elephant, horse, chariot, cannon, pawn)
const MAT = [0, 120, 120, 270, 600, 285, 30];

// Piece-square tables from Red's point of view. Rows listed from y = 9 (black's back rank)
// down to y = 0 (red's back rank); 9 columns x = 0..8. Black uses the vertical mirror.
const PST = [
  // king
  [
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, -18, -20, -18, 0, 0, 0,
    0, 0, 0, -8, -10, -8, 0, 0, 0,
    0, 0, 0, 2, 6, 2, 0, 0, 0,
  ],
  // advisor
  [
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, -2, 0, -2, 0, 0, 0,
    0, 0, 0, 0, 4, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
  ],
  // elephant
  [
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, -2, 0, 0, 0, -2, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    -3, 0, 0, 0, 4, 0, 0, 0, -3,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
  ],
  // horse
  [
    4, 8, 16, 12, 4, 12, 16, 8, 4,
    4, 10, 28, 16, 8, 16, 28, 10, 4,
    12, 14, 16, 20, 18, 20, 16, 14, 12,
    8, 24, 18, 24, 20, 24, 18, 24, 8,
    6, 16, 14, 18, 16, 18, 14, 16, 6,
    4, 12, 16, 14, 12, 14, 16, 12, 4,
    2, 6, 8, 6, 10, 6, 8, 6, 2,
    4, 2, 8, 8, 4, 8, 8, 2, 4,
    0, 2, 4, 4, -2, 4, 4, 2, 0,
    0, -4, 0, 0, 0, 0, 0, -4, 0,
  ],
  // chariot
  [
    14, 14, 12, 18, 16, 18, 12, 14, 14,
    16, 20, 18, 24, 26, 24, 18, 20, 16,
    12, 12, 12, 18, 18, 18, 12, 12, 12,
    12, 18, 16, 22, 22, 22, 16, 18, 12,
    12, 14, 12, 18, 18, 18, 12, 14, 12,
    12, 16, 14, 20, 20, 20, 14, 16, 12,
    6, 10, 8, 14, 14, 14, 8, 10, 6,
    4, 8, 6, 14, 12, 14, 6, 8, 4,
    8, 4, 8, 16, 8, 16, 8, 4, 8,
    -2, 10, 6, 14, 12, 14, 6, 10, -2,
  ],
  // cannon
  [
    6, 4, 0, -10, -12, -10, 0, 4, 6,
    2, 2, 0, -4, -14, -4, 0, 2, 2,
    2, 2, 0, -10, -8, -10, 0, 2, 2,
    0, 0, -2, 4, 10, 4, -2, 0, 0,
    0, 0, 0, 2, 8, 2, 0, 0, 0,
    -2, 0, 4, 2, 6, 2, 4, 0, -2,
    0, 0, 0, 2, 4, 2, 0, 0, 0,
    4, 0, 8, 6, 10, 6, 8, 0, 4,
    0, 2, 4, 6, 6, 6, 4, 2, 0,
    0, 0, 2, 6, 6, 6, 2, 0, 0,
  ],
  // pawn
  [
    0, 2, 4, 6, 8, 6, 4, 2, 0,
    12, 24, 36, 50, 70, 50, 36, 24, 12,
    10, 20, 30, 40, 50, 40, 30, 20, 10,
    8, 16, 22, 26, 30, 26, 22, 16, 8,
    6, 10, 14, 16, 18, 16, 14, 10, 6,
    2, 0, 6, 0, 8, 0, 6, 0, 2,
    0, 0, -2, 0, 4, 0, -2, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
  ],
];

// VAL[code * 90 + sq]: signed value from Red's perspective (material + position).
const VAL = new Int32Array(16 * 90);
for (let t = 0; t < 7; t++) {
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 9; x++) {
      const s = y * 9 + x;
      VAL[(t + 1) * 90 + s] = MAT[t] + PST[t][(9 - y) * 9 + x];
      VAL[(t + 9) * 90 + s] = -(MAT[t] + PST[t][y * 9 + x]);
    }
  }
}

// Move ordering values per type
const ORD = [1000, 20, 20, 40, 90, 45, 10];

function evaluate(g) {
  let v = 0;
  const sq = g.sq;
  for (let s = 0; s < 90; s++) { const c = sq[s]; if (c) v += VAL[c * 90 + s]; }
  return v;
}

// ---- Transposition table (shared across calls) ----
const TT_SIZE = 1 << 19, TT_MASK = TT_SIZE - 1;
let ttKey = null, ttMove, ttScore, ttDepth, ttFlag;
const EXACT = 1, LOWER = 2, UPPER = 3;
function ttInit() {
  if (ttKey) return;
  ttKey = new Int32Array(TT_SIZE); ttMove = new Int32Array(TT_SIZE);
  ttScore = new Int32Array(TT_SIZE); ttDepth = new Int8Array(TT_SIZE); ttFlag = new Uint8Array(TT_SIZE);
}

const STOP = { stop: true };

class Searcher {
  constructor(g, deadline) {
    this.g = g;
    this.deadline = deadline;
    this.nodes = 0;
    this.killers = new Int32Array(MAX_PLY * 2);
    this.history = new Int32Array(90 * 90);
    this.moveBuf = []; this.scoreBuf = [];
    for (let i = 0; i < MAX_PLY + 8; i++) { this.moveBuf.push([]); this.scoreBuf.push([]); }
  }

  checkTime() {
    if ((++this.nodes & 1023) === 0 && Date.now() > this.deadline) throw STOP;
  }

  isRepetition() {
    const g = this.g, n = g.hLo.length - 1, lo = g.hashLo, hi = g.hashHi;
    for (let i = n - 2; i >= 0 && i >= n - g.halfmove; i -= 2) {
      if (g.hLo[i] === lo && g.hHi[i] === hi) return true;
    }
    return false;
  }

  hasPieces(stm) {
    // Non-pawn attacking material (for null-move safety)
    const sq = this.g.sq, lo = stm === 0 ? 1 : 9;
    let n = 0;
    for (let s = 0; s < 90; s++) {
      const t = sq[s] - lo;
      if (t === CHARIOT) n += 2; else if (t === HORSE || t === CANNON) n += 1;
    }
    return n >= 2;
  }

  scoreMoves(moves, scores, ply, ttm) {
    const sq = this.g.sq, k0 = this.killers[ply * 2], k1 = this.killers[ply * 2 + 1];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const from = m & 127, to = m >> 7, cc = sq[to];
      let sc;
      if (m === ttm) sc = 1e8;
      else if (cc) sc = 1e7 + ORD[(cc - 1) & 7] * 100 - ORD[(sq[from] - 1) & 7];
      else if (m === k0) sc = 9e6;
      else if (m === k1) sc = 8e6;
      else sc = this.history[from * 90 + to];
      scores[i] = sc;
    }
  }

  static pick(moves, scores, i) {
    let best = i;
    for (let j = i + 1; j < moves.length; j++) if (scores[j] > scores[best]) best = j;
    if (best !== i) {
      const m = moves[i]; moves[i] = moves[best]; moves[best] = m;
      const s = scores[i]; scores[i] = scores[best]; scores[best] = s;
    }
    return moves[i];
  }

  quiesce(alpha, beta, ply, ev) {
    this.checkTime();
    const g = this.g, stm = g.stm;
    const inCheck = g._kingAttacked(stm);
    const stand = stm === 0 ? ev : -ev;
    if (ply >= MAX_PLY) return stand;
    if (!inCheck) {
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
    }
    const moves = this.moveBuf[ply], scores = this.scoreBuf[ply];
    moves.length = 0;
    g._gen(stm, moves, !inCheck);
    scores.length = moves.length;
    this.scoreMoves(moves, scores, ply, 0);
    let best = inCheck ? -INF : stand, legal = 0;
    const sq = g.sq;
    for (let i = 0; i < moves.length; i++) {
      const m = Searcher.pick(moves, scores, i);
      const from = m & 127, to = m >> 7, c = sq[from], cc = sq[to];
      const nev = ev + VAL[c * 90 + to] - VAL[c * 90 + from] - (cc ? VAL[cc * 90 + to] : 0);
      g._make(m);
      if (g._kingAttacked(stm)) { g._unmake(); continue; }
      legal++;
      const s = -this.quiesce(-beta, -alpha, ply + 1, nev);
      g._unmake();
      if (s > best) {
        best = s;
        if (s > alpha) { alpha = s; if (s >= beta) break; }
      }
    }
    if (inCheck && legal === 0) return -MATE + ply;
    return best;
  }

  search(depth, alpha, beta, ply, ev, nullOk) {
    const g = this.g, stm = g.stm;
    if (ply > 0) {
      if (this.isRepetition() || g.halfmove >= 120) return 0;
      // Mate distance pruning
      if (alpha < -MATE + ply) alpha = -MATE + ply;
      if (beta > MATE - ply - 1) beta = MATE - ply - 1;
      if (alpha >= beta) return alpha;
    }
    const inCheck = g._kingAttacked(stm);
    if (inCheck) depth++;
    if (depth <= 0 || ply >= MAX_PLY) return this.quiesce(alpha, beta, ply, ev);
    this.checkTime();

    // TT probe
    const idx = g.hashLo & TT_MASK;
    let ttm = 0;
    if (ttKey[idx] === g.hashHi && ttDepth[idx] > 0) {
      ttm = ttMove[idx];
      if (ttDepth[idx] - 1 >= depth && ply > 0) {
        let s = ttScore[idx];
        if (s > MATE_BOUND) s -= ply; else if (s < -MATE_BOUND) s += ply;
        const f = ttFlag[idx];
        if (f === EXACT || (f === LOWER && s >= beta) || (f === UPPER && s <= alpha)) return s;
      }
    }

    const pv = beta - alpha > 1;
    // Null-move pruning
    if (nullOk && !pv && !inCheck && depth >= 3 && ply > 0 && this.hasPieces(stm)) {
      const stat = stm === 0 ? ev : -ev;
      if (stat >= beta) {
        const R = depth >= 6 ? 3 : 2;
        g._makeNull();
        const s = -this.search(depth - 1 - R, -beta, -beta + 1, ply + 1, ev, false);
        g._unmake();
        if (s >= beta) return s > MATE_BOUND ? beta : s;
      }
    }

    const moves = this.moveBuf[ply], scores = this.scoreBuf[ply];
    moves.length = 0;
    g._gen(stm, moves, false);
    scores.length = moves.length;
    this.scoreMoves(moves, scores, ply, ttm);
    const sq = g.sq;
    const alpha0 = alpha;
    let best = -INF, bestM = 0, legal = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = Searcher.pick(moves, scores, i);
      const from = m & 127, to = m >> 7, c = sq[from], cc = sq[to];
      const nev = ev + VAL[c * 90 + to] - VAL[c * 90 + from] - (cc ? VAL[cc * 90 + to] : 0);
      g._make(m);
      if (g._kingAttacked(stm)) { g._unmake(); continue; }
      legal++;
      let s;
      if (legal === 1) {
        s = -this.search(depth - 1, -beta, -alpha, ply + 1, nev, true);
      } else {
        let r = 0;
        if (depth >= 3 && !inCheck && !cc && legal > 3 && scores[i] < 8e6 && !g._kingAttacked(g.stm)) {
          r = legal > 10 ? 2 : 1;
          if (pv) r = Math.max(0, r - 1);
        }
        s = -this.search(depth - 1 - r, -alpha - 1, -alpha, ply + 1, nev, true);
        if (s > alpha && r > 0) s = -this.search(depth - 1, -alpha - 1, -alpha, ply + 1, nev, true);
        if (s > alpha && s < beta) s = -this.search(depth - 1, -beta, -alpha, ply + 1, nev, true);
      }
      g._unmake();
      if (s > best) {
        best = s; bestM = m;
        if (s > alpha) {
          alpha = s;
          if (s >= beta) {
            if (!cc) {
              const k = ply * 2;
              if (this.killers[k] !== m) { this.killers[k + 1] = this.killers[k]; this.killers[k] = m; }
              this.history[from * 90 + to] += depth * depth;
            }
            break;
          }
        }
      }
    }
    if (legal === 0) return -MATE + ply; // checkmate or stalemate: both lose in Xiangqi

    // TT store
    let ss = best;
    if (ss > MATE_BOUND) ss += ply; else if (ss < -MATE_BOUND) ss -= ply;
    ttKey[idx] = g.hashHi; ttMove[idx] = bestM; ttScore[idx] = ss;
    ttDepth[idx] = Math.min(127, depth + 1);
    ttFlag[idx] = best >= beta ? LOWER : best > alpha0 ? EXACT : UPPER;
    return best;
  }
}

function decode(m) {
  const f = m & 127, t = m >> 7;
  return { from: { x: f % 9, y: (f / 9) | 0 }, to: { x: t % 9, y: (t / 9) | 0 } };
}

/**
 * Find the best move for `side` in `game` (not modified).
 * options: { depth = 32 (max iterative-deepening depth), timeMs = 1500 }
 * Returns { from:{x,y}, to:{x,y}, score, depth, nodes, timeMs } or null if no legal move.
 */
export function findBestMove(game, side = game.turn, { depth: maxDepth = 32, timeMs = 1500 } = {}) {
  ttInit();
  const start = Date.now();
  const g = game.clone();
  if (g.turn !== side) {
    g.turn = side;
    g.hLo = [g.hashLo]; g.hHi = [g.hashHi]; // repetition history no longer meaningful
  }
  const stm = g.stm;
  const rootMoves = g._legal(stm);
  if (!rootMoves.length) return null;
  if (rootMoves.length === 1) {
    return { ...decode(rootMoves[0]), score: 0, depth: 0, nodes: 0, timeMs: Date.now() - start };
  }

  const S = new Searcher(g, start + timeMs);
  const rootLen = g._uMove.length;
  const ev0 = evaluate(g);
  // Initial ordering: captures by MVV-LVA
  let order = rootMoves.map(m => {
    const cc = g.sq[m >> 7];
    return { m, score: cc ? ORD[(cc - 1) & 7] * 100 - ORD[(g.sq[m & 127] - 1) & 7] : 0 };
  }).sort((a, b) => b.score - a.score);

  let bestM = order[0].m, bestScore = 0, doneDepth = 0;

  for (let d = 1; d <= maxDepth; d++) {
    let iterBest = 0, iterScore = -INF;
    try {
      let alpha = -INF;
      const beta = INF;
      for (let i = 0; i < order.length; i++) {
        const m = order[i].m;
        const from = m & 127, to = m >> 7, c = g.sq[from], cc = g.sq[to];
        const nev = ev0 + VAL[c * 90 + to] - VAL[c * 90 + from] - (cc ? VAL[cc * 90 + to] : 0);
        g._make(m);
        let s;
        if (i === 0) s = -S.search(d - 1, -beta, -alpha, 1, nev, true);
        else {
          s = -S.search(d - 1, -alpha - 1, -alpha, 1, nev, true);
          if (s > alpha) s = -S.search(d - 1, -beta, -alpha, 1, nev, true);
        }
        g._unmake();
        order[i].score = s;
        if (s > iterScore) { iterScore = s; iterBest = m; if (s > alpha) alpha = s; }
      }
    } catch (e) {
      if (e !== STOP) throw e;
      while (g._uMove.length > rootLen) g._unmake();
      // Partial iteration: a move that beat the fully searched previous best is trusted.
      // (order[0] is the previous best and is always searched first.)
      if (iterBest && iterBest !== bestM && order[0].m === bestM) { bestM = iterBest; bestScore = iterScore; }
      break;
    }
    bestM = iterBest; bestScore = iterScore; doneDepth = d;
    // Reorder: best first, then by score
    order.sort((a, b) => (a.m === bestM ? -1 : b.m === bestM ? 1 : b.score - a.score));
    if (Math.abs(bestScore) > MATE_BOUND) break;
    if (Date.now() - start > timeMs * 0.5) break;
  }

  return { ...decode(bestM), score: bestScore, depth: doneDepth, nodes: S.nodes, timeMs: Date.now() - start };
}

export { evaluate };
export default findBestMove;
