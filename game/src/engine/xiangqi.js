// Xiangqi (Chinese chess) rules engine. Plain ES module, no dependencies.
//
// Coordinates: x = file 0..8 (left to right from Red's view), y = rank 0..9.
// Red occupies y = 0..4 (red king starts at (4,0)), Black y = 5..9 (black king at (4,9)).
// The river lies between y = 4 and y = 5.
//
// Pieces are plain objects { id, type, side } with a stable unique id for the whole game.
//
// Internals (used by ai.js): square index s = y * 9 + x; moves encoded as from | (to << 7);
// piece codes: red = typeIndex + 1 (1..7), black = typeIndex + 9 (9..15), empty = 0.

export const TYPES = ['king', 'advisor', 'elephant', 'horse', 'chariot', 'cannon', 'pawn'];
export const KING = 0, ADVISOR = 1, ELEPHANT = 2, HORSE = 3, CHARIOT = 4, CANNON = 5, PAWN = 6;
const FEN_CHARS = 'kabnrcp';
export const START_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';
export const DRAW_PLIES = 120;

const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
// [dx, dy, legDx, legDy]
const HORSE_D = [
  [1, 2, 0, 1], [-1, 2, 0, 1], [1, -2, 0, -1], [-1, -2, 0, -1],
  [2, 1, 1, 0], [2, -1, 1, 0], [-2, 1, -1, 0], [-2, -1, -1, 0],
];

// ---- Zobrist keys (two 32-bit halves) ----
let _seed = 0x2545f491;
function rnd32() {
  _seed ^= _seed << 13; _seed ^= _seed >>> 17; _seed ^= _seed << 5;
  return _seed | 0;
}
export const Z_LO = new Int32Array(16 * 90);
export const Z_HI = new Int32Array(16 * 90);
for (let i = 0; i < 16 * 90; i++) { Z_LO[i] = rnd32(); Z_HI[i] = rnd32(); }
export const Z_TURN_LO = rnd32(), Z_TURN_HI = rnd32();

export const codeOf = (type, side) => TYPES.indexOf(type) + (side === 'b' ? 9 : 1);

function addMove(sq, s, ns, stm, out, caps) {
  const tc = sq[ns];
  if (tc === 0) { if (!caps) out.push(s | (ns << 7)); }
  else if ((tc > 8) !== (stm === 1)) out.push(s | (ns << 7));
}

function toXY(a, b) {
  if (Array.isArray(a)) return { x: a[0], y: a[1] };
  if (a && typeof a === 'object') return { x: a.x, y: a.y };
  return { x: a, y: b };
}

export class Xiangqi {
  constructor(fen) {
    this._clear();
    if (fen) this.fromFEN(fen); else this.reset();
  }

  _clear() {
    this.sq = new Int8Array(90);           // piece codes
    this.board = new Array(90).fill(null); // piece objects
    this.kingSq = [-1, -1];
    this.stm = 0;                          // 0 = red, 1 = black
    this.hashLo = 0; this.hashHi = 0;
    this.halfmove = 0;                     // plies since last capture
    this.startStm = 0; this.fullmoveStart = 1;
    this._uMove = []; this._uCap = []; this._uCapPiece = []; this._uHalf = [];
    this.hLo = []; this.hHi = [];          // hash history incl. current position
    this._log = [];                        // public move log
  }

  _put(s, piece, code) {
    this.sq[s] = code; this.board[s] = piece;
    this.hashLo ^= Z_LO[code * 90 + s]; this.hashHi ^= Z_HI[code * 90 + s];
    if (code === 1) this.kingSq[0] = s; else if (code === 9) this.kingSq[1] = s;
  }

  // ---------------- public API ----------------

  reset() { this.fromFEN(START_FEN); return this; }

  get turn() { return this.stm === 0 ? 'r' : 'b'; }
  set turn(side) {
    const n = side === 'b' ? 1 : 0;
    if (n !== this.stm) {
      this.stm = n; this.hashLo ^= Z_TURN_LO; this.hashHi ^= Z_TURN_HI;
      this.hLo[this.hLo.length - 1] = this.hashLo; this.hHi[this.hHi.length - 1] = this.hashHi;
    }
  }

  get(x, y) {
    if (x < 0 || x > 8 || y < 0 || y > 9) return null;
    return this.board[y * 9 + x];
  }

  pieces() {
    const out = [];
    for (let s = 0; s < 90; s++) {
      const p = this.board[s];
      if (p) out.push({ id: p.id, type: p.type, side: p.side, x: s % 9, y: (s / 9) | 0 });
    }
    return out;
  }

  /** Load an arbitrary position: [{type, side, x, y, id?}], turn 'r'|'b'. Ids are kept if given. */
  setPosition(list, turn = 'r') {
    this._clear();
    const counters = {};
    for (const p of list) {
      const key = p.side + '_' + p.type;
      counters[key] = (counters[key] || 0);
    }
    const used = new Set(list.filter(p => p.id).map(p => p.id));
    for (const p of list) {
      let id = p.id;
      if (!id) {
        const key = p.side + '_' + p.type;
        do { id = key + '_' + counters[key]++; } while (used.has(id));
        used.add(id);
      }
      this._put(p.y * 9 + p.x, { id, type: p.type, side: p.side }, codeOf(p.type, p.side));
    }
    this.stm = turn === 'b' ? 1 : 0;
    if (this.stm) { this.hashLo ^= Z_TURN_LO; this.hashHi ^= Z_TURN_HI; }
    this.startStm = this.stm;
    this.hLo = [this.hashLo]; this.hHi = [this.hashHi];
    return this;
  }

  fromFEN(fen) {
    const parts = fen.trim().split(/\s+/);
    const rows = parts[0].split('/');
    if (rows.length !== 10) throw new Error('Bad FEN: need 10 ranks');
    this._clear();
    const counters = {};
    for (let r = 0; r < 10; r++) {
      const y = 9 - r;
      let x = 0;
      for (const ch of rows[r]) {
        if (ch >= '1' && ch <= '9') { x += ch.charCodeAt(0) - 48; continue; }
        const lower = ch.toLowerCase();
        let t = FEN_CHARS.indexOf(lower);
        if (lower === 'h') t = HORSE; else if (lower === 'e') t = ELEPHANT;
        if (t < 0 || x > 8) throw new Error('Bad FEN char/rank: ' + ch);
        const side = ch === lower ? 'b' : 'r';
        const key = side + '_' + TYPES[t];
        const n = counters[key] || 0; counters[key] = n + 1;
        this._put(y * 9 + x, { id: key + '_' + n, type: TYPES[t], side }, t + (side === 'b' ? 9 : 1));
        x++;
      }
      if (x !== 9) throw new Error('Bad FEN: rank ' + y + ' has ' + x + ' files');
    }
    this.stm = (parts[1] || 'w').toLowerCase() === 'b' ? 1 : 0;
    if (this.stm) { this.hashLo ^= Z_TURN_LO; this.hashHi ^= Z_TURN_HI; }
    this.startStm = this.stm;
    this.halfmove = parseInt(parts[4], 10) || 0;
    this.fullmoveStart = parseInt(parts[5], 10) || 1;
    this.hLo = [this.hashLo]; this.hHi = [this.hashHi];
    return this;
  }

  toFEN() {
    const rows = [];
    for (let y = 9; y >= 0; y--) {
      let row = '', empty = 0;
      for (let x = 0; x < 9; x++) {
        const c = this.sq[y * 9 + x];
        if (!c) { empty++; continue; }
        if (empty) { row += empty; empty = 0; }
        const ch = FEN_CHARS[c > 8 ? c - 9 : c - 1];
        row += c > 8 ? ch : ch.toUpperCase();
      }
      if (empty) row += empty;
      rows.push(row);
    }
    const plies = this._uMove.length + this.startStm;
    const full = this.fullmoveStart + (plies >> 1);
    return `${rows.join('/')} ${this.stm ? 'b' : 'w'} - - ${this.halfmove} ${full}`;
  }

  clone() {
    const g = Object.create(Xiangqi.prototype);
    g.sq = this.sq.slice(); g.board = this.board.slice(); g.kingSq = this.kingSq.slice();
    g.stm = this.stm; g.hashLo = this.hashLo; g.hashHi = this.hashHi; g.halfmove = this.halfmove;
    g.startStm = this.startStm; g.fullmoveStart = this.fullmoveStart;
    g._uMove = this._uMove.slice(); g._uCap = this._uCap.slice();
    g._uCapPiece = this._uCapPiece.slice(); g._uHalf = this._uHalf.slice();
    g.hLo = this.hLo.slice(); g.hHi = this.hHi.slice(); g._log = this._log.slice();
    return g;
  }

  /** Legal destinations [{x,y}] for the piece at (x,y), as if it were that piece's side to move. */
  legalMoves(x, y) {
    ({ x, y } = toXY(x, y));
    const s = y * 9 + x;
    const c = this.sq[s];
    if (!c) return [];
    const stm = c > 8 ? 1 : 0;
    const out = [];
    for (const m of this._legal(stm)) if ((m & 127) === s) { const t = m >> 7; out.push({ x: t % 9, y: (t / 9) | 0 }); }
    return out;
  }

  /** All legal moves [{from:{x,y}, to:{x,y}}] for side (default side to move). */
  allLegalMoves(side = this.turn) {
    return this._legal(side === 'b' ? 1 : 0).map(m => {
      const f = m & 127, t = m >> 7;
      return { from: { x: f % 9, y: (f / 9) | 0 }, to: { x: t % 9, y: (t / 9) | 0 } };
    });
  }

  isLegal(from, to) {
    const f = toXY(from), t = toXY(to);
    const fs = f.y * 9 + f.x, ts = t.y * 9 + t.x;
    const c = this.sq[fs];
    if (!c || (c > 8 ? 1 : 0) !== this.stm) return false;
    return this._legal(this.stm).includes(fs | (ts << 7));
  }

  /**
   * Play a move for the side to move. Returns null if illegal (or game already over), else
   * { from, to, piece, captured, check, checkmate, stalemate, draw, winner }.
   */
  move(from, to) {
    if (this.isGameOver()) return null;
    if (!this.isLegal(from, to)) return null;
    const f = toXY(from), t = toXY(to);
    const fs = f.y * 9 + f.x, ts = t.y * 9 + t.x;
    const piece = this.board[fs];
    const captured = this.board[ts];
    this._make(fs | (ts << 7));
    this._log.push({ from: { x: f.x, y: f.y }, to: { x: t.x, y: t.y }, piece, captured });
    const check = this._kingAttacked(this.stm);
    const noMoves = this._legal(this.stm).length === 0;
    const res = {
      from: { x: f.x, y: f.y }, to: { x: t.x, y: t.y }, piece, captured: captured || null,
      check, checkmate: check && noMoves, stalemate: !check && noMoves, draw: false, winner: null,
    };
    if (noMoves) res.winner = piece.side;
    else if (this._drawState()) { res.draw = true; res.winner = 'draw'; }
    return res;
  }

  /** Take back the last move played with move(). Returns its log entry or null. */
  undo() {
    if (!this._log.length) return null;
    this._unmake();
    return this._log.pop();
  }

  history() { return this._log.slice(); }

  inCheck(side = this.turn) { return this._kingAttacked(side === 'b' ? 1 : 0); }

  /** 'r' | 'b' (winner), 'draw', or null if the game continues. */
  isGameOver() {
    if (this._legal(this.stm).length === 0) return this.stm === 0 ? 'b' : 'r';
    if (this._drawState()) return 'draw';
    return null;
  }

  /** 'repetition' | 'no-capture' | null */
  _drawState() {
    if (this.halfmove >= DRAW_PLIES) return 'no-capture';
    if (this.repetitionCount() >= 3) return 'repetition';
    return null;
  }

  repetitionCount() {
    const n = this.hLo.length - 1, lo = this.hashLo, hi = this.hashHi;
    let count = 1;
    for (let i = n - 2; i >= 0 && i >= n - this.halfmove; i -= 2) {
      if (this.hLo[i] === lo && this.hHi[i] === hi) count++;
    }
    return count;
  }

  perft(depth) {
    if (depth === 0) return 1;
    const moves = this._legal(this.stm);
    if (depth === 1) return moves.length;
    let n = 0;
    for (const m of moves) { this._make(m); n += this.perft(depth - 1); this._unmake(); }
    return n;
  }

  // ---------------- internals ----------------

  _make(m) {
    const from = m & 127, to = m >> 7;
    const sq = this.sq, c = sq[from], cc = sq[to];
    this._uMove.push(m); this._uCap.push(cc); this._uCapPiece.push(this.board[to]); this._uHalf.push(this.halfmove);
    let lo = this.hashLo ^ Z_LO[c * 90 + from] ^ Z_LO[c * 90 + to] ^ Z_TURN_LO;
    let hi = this.hashHi ^ Z_HI[c * 90 + from] ^ Z_HI[c * 90 + to] ^ Z_TURN_HI;
    if (cc) { lo ^= Z_LO[cc * 90 + to]; hi ^= Z_HI[cc * 90 + to]; this.halfmove = 0; }
    else this.halfmove++;
    this.hashLo = lo; this.hashHi = hi;
    sq[to] = c; sq[from] = 0;
    this.board[to] = this.board[from]; this.board[from] = null;
    if (c === 1) this.kingSq[0] = to; else if (c === 9) this.kingSq[1] = to;
    this.stm ^= 1;
    this.hLo.push(lo); this.hHi.push(hi);
  }

  _unmake() {
    const m = this._uMove.pop(), cc = this._uCap.pop(), cp = this._uCapPiece.pop();
    this.halfmove = this._uHalf.pop();
    this.hLo.pop(); this.hHi.pop();
    this.hashLo = this.hLo[this.hLo.length - 1]; this.hashHi = this.hHi[this.hHi.length - 1];
    this.stm ^= 1;
    if (m === -1) return; // null move
    const from = m & 127, to = m >> 7;
    const c = this.sq[to];
    this.sq[from] = c; this.sq[to] = cc;
    this.board[from] = this.board[to]; this.board[to] = cp;
    if (c === 1) this.kingSq[0] = from; else if (c === 9) this.kingSq[1] = from;
  }

  _makeNull() {
    this._uMove.push(-1); this._uCap.push(0); this._uCapPiece.push(null); this._uHalf.push(this.halfmove);
    this.halfmove = 0; // stops repetition scans across the null move
    this.hashLo ^= Z_TURN_LO; this.hashHi ^= Z_TURN_HI;
    this.stm ^= 1;
    this.hLo.push(this.hashLo); this.hHi.push(this.hashHi);
  }

  _legal(stm) {
    const moves = this._gen(stm, [], false);
    const out = [];
    for (const m of moves) {
      this._make(m);
      if (!this._kingAttacked(stm)) out.push(m);
      this._unmake();
    }
    return out;
  }

  /** Pseudo-legal moves for stm pushed into out. caps = captures only. */
  _gen(stm, out, caps) {
    const sq = this.sq;
    const lo = stm === 0 ? 1 : 9;
    const yMin = stm === 0 ? 0 : 7, yMax = stm === 0 ? 2 : 9;
    for (let s = 0; s < 90; s++) {
      const t = sq[s] - lo;
      if (t < 0 || t > 6) continue;
      const x = s % 9, y = (s - x) / 9;
      switch (t) {
        case KING:
          if (x > 3) addMove(sq, s, s - 1, stm, out, caps);
          if (x < 5) addMove(sq, s, s + 1, stm, out, caps);
          if (y > yMin) addMove(sq, s, s - 9, stm, out, caps);
          if (y < yMax) addMove(sq, s, s + 9, stm, out, caps);
          break;
        case ADVISOR:
          for (const [dx, dy] of DIAG) {
            const nx = x + dx, ny = y + dy;
            if (nx >= 3 && nx <= 5 && ny >= yMin && ny <= yMax) addMove(sq, s, ny * 9 + nx, stm, out, caps);
          }
          break;
        case ELEPHANT:
          for (const [dx, dy] of DIAG) {
            const nx = x + 2 * dx, ny = y + 2 * dy;
            if (nx < 0 || nx > 8 || ny < 0 || ny > 9) continue;
            if (stm === 0 ? ny > 4 : ny < 5) continue;
            if (sq[(y + dy) * 9 + x + dx] !== 0) continue; // elephant eye blocked
            addMove(sq, s, ny * 9 + nx, stm, out, caps);
          }
          break;
        case HORSE:
          for (const [dx, dy, lx, ly] of HORSE_D) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || nx > 8 || ny < 0 || ny > 9) continue;
            if (sq[(y + ly) * 9 + x + lx] !== 0) continue; // leg blocked
            addMove(sq, s, ny * 9 + nx, stm, out, caps);
          }
          break;
        case CHARIOT:
          for (const [dx, dy] of ORTHO) {
            let nx = x + dx, ny = y + dy;
            while (nx >= 0 && nx <= 8 && ny >= 0 && ny <= 9) {
              const ns = ny * 9 + nx, tc = sq[ns];
              if (tc === 0) { if (!caps) out.push(s | (ns << 7)); }
              else { if ((tc > 8) !== (stm === 1)) out.push(s | (ns << 7)); break; }
              nx += dx; ny += dy;
            }
          }
          break;
        case CANNON:
          for (const [dx, dy] of ORTHO) {
            let nx = x + dx, ny = y + dy, screen = false;
            while (nx >= 0 && nx <= 8 && ny >= 0 && ny <= 9) {
              const ns = ny * 9 + nx, tc = sq[ns];
              if (!screen) {
                if (tc === 0) { if (!caps) out.push(s | (ns << 7)); }
                else screen = true;
              } else if (tc !== 0) {
                if ((tc > 8) !== (stm === 1)) out.push(s | (ns << 7));
                break;
              }
              nx += dx; ny += dy;
            }
          }
          break;
        case PAWN: {
          const ny = stm === 0 ? y + 1 : y - 1;
          if (ny >= 0 && ny <= 9) addMove(sq, s, ny * 9 + x, stm, out, caps);
          if (stm === 0 ? y >= 5 : y <= 4) {
            if (x > 0) addMove(sq, s, s - 1, stm, out, caps);
            if (x < 8) addMove(sq, s, s + 1, stm, out, caps);
          }
          break;
        }
      }
    }
    return out;
  }

  /** Is stm's king attacked (including the flying-general / facing-kings rule)? */
  _kingAttacked(stm) {
    const k = this.kingSq[stm];
    if (k < 0) return false;
    const sq = this.sq;
    const e = stm === 0 ? 9 : 1; // enemy king code
    const eR = e + CHARIOT, eC = e + CANNON, eN = e + HORSE, eP = e + PAWN;
    const kx = k % 9, ky = (k - kx) / 9;
    // Lines: chariot, cannon, facing king
    for (let d = 0; d < 4; d++) {
      const dx = ORTHO[d][0], dy = ORTHO[d][1];
      let nx = kx + dx, ny = ky + dy, found = 0;
      while (nx >= 0 && nx <= 8 && ny >= 0 && ny <= 9) {
        const tc = sq[ny * 9 + nx];
        if (tc !== 0) {
          if (found === 0) {
            if (tc === eR || (tc === e && dx === 0)) return true;
            found = 1;
          } else {
            if (tc === eC) return true;
            break;
          }
        }
        nx += dx; ny += dy;
      }
    }
    // Horses
    for (let i = 0; i < 8; i++) {
      const h = HORSE_D[i];
      const hx = kx - h[0], hy = ky - h[1];
      if (hx < 0 || hx > 8 || hy < 0 || hy > 9) continue;
      if (sq[hy * 9 + hx] !== eN) continue;
      if (sq[(hy + h[3]) * 9 + hx + h[2]] === 0) return true;
    }
    // Pawns
    if (stm === 0) {
      if (ky < 9 && sq[k + 9] === eP) return true;
      if (ky <= 4) {
        if (kx > 0 && sq[k - 1] === eP) return true;
        if (kx < 8 && sq[k + 1] === eP) return true;
      }
    } else {
      if (ky > 0 && sq[k - 9] === eP) return true;
      if (ky >= 5) {
        if (kx > 0 && sq[k - 1] === eP) return true;
        if (kx < 8 && sq[k + 1] === eP) return true;
      }
    }
    return false;
  }
}

export default Xiangqi;
