// Run: node game/src/engine/test.mjs
import { Xiangqi, START_FEN } from './xiangqi.js';
import { findBestMove } from './ai.js';

let passed = 0, failed = 0;
function test(name, fn) {
  const t0 = Date.now();
  try { fn(); passed++; console.log(`  ok   ${name} (${Date.now() - t0}ms)`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function eq(a, b, msg) { if (a !== b) throw new Error(`${msg || ''} expected ${b}, got ${a}`); }
const key = (ms) => ms.map(m => `${m.x},${m.y}`).sort().join(' ');
const hasMove = (ms, x, y) => ms.some(m => m.x === x && m.y === y);

console.log('Xiangqi engine tests');

test('start position: red has 44 moves', () => {
  const g = new Xiangqi();
  eq(g.turn, 'r');
  eq(g.allLegalMoves().length, 44);
  eq(g.allLegalMoves('b').length, 44, 'black');
  eq(g.get(4, 0).type, 'king'); eq(g.get(4, 0).side, 'r');
  eq(g.get(4, 9).type, 'king'); eq(g.get(4, 9).side, 'b');
  eq(g.pieces().length, 32);
  eq(new Set(g.pieces().map(p => p.id)).size, 32, 'unique ids');
  eq(g.get(0, 0).id, 'r_chariot_0');
});

test('perft depth 2 = 1920', () => eq(new Xiangqi().perft(2), 1920));
test('perft depth 3 = 79666', () => eq(new Xiangqi().perft(3), 79666));

test('flying general: pinned piece between kings cannot leave file', () => {
  // Lone red horse between the kings: every horse move leaves the file -> no legal moves
  const g = new Xiangqi('4k4/9/9/9/9/4N4/9/9/9/4K4 w - - 0 1');
  eq(g.legalMoves(4, 4).length, 0, 'pinned horse moves');
  // Lone black cannon between the kings may only slide along the file
  const g2 = new Xiangqi('4k4/9/9/9/4c4/9/9/9/9/4K4 b - - 0 1');
  const ms = g2.legalMoves(4, 5);
  assert(ms.length > 0 && ms.every(m => m.x === 4), 'cannon stays on file: ' + key(ms));
});

test('flying general: king may not step onto an open file facing the other king', () => {
  const g = new Xiangqi('4k4/9/9/9/9/9/9/9/9/3K5 w - - 0 1');
  const ms = g.legalMoves(3, 0);
  assert(!hasMove(ms, 4, 0), 'king to (4,0) must be illegal: ' + key(ms));
  assert(hasMove(ms, 3, 1), 'king to (3,1) ok');
});

test('horse leg blocking', () => {
  const g = new Xiangqi();
  eq(key(g.legalMoves(1, 0)), key([{ x: 0, y: 2 }, { x: 2, y: 2 }]), 'start horse');
  // Block the leg at (1,1): both forward moves are blocked
  const g2 = new Xiangqi('4k4/9/9/9/9/9/9/9/1P7/1N1K5 w - - 0 1');
  const ms = g2.legalMoves(1, 0);
  assert(!hasMove(ms, 0, 2) && !hasMove(ms, 2, 2), 'forward moves blocked: ' + key(ms));
  assert(hasMove(ms, 3, 1), 'sideways (3,1) still allowed: ' + key(ms));
});

test('cannon: needs exactly one screen to capture', () => {
  const g = new Xiangqi();
  const ms = g.legalMoves(1, 2);
  assert(hasMove(ms, 1, 9), 'captures horse over the black cannon');
  assert(!hasMove(ms, 1, 7), 'cannot capture cannon directly');
  assert(hasMove(ms, 1, 6), 'slides to (1,6)');
  assert(!hasMove(ms, 1, 8), 'cannot land on empty square beyond screen');
  const r = g.move({ x: 1, y: 2 }, { x: 1, y: 9 });
  assert(r && r.captured && r.captured.type === 'horse' && r.captured.side === 'b', 'captured horse');
  g.undo();
  eq(g.toFEN(), START_FEN, 'undo restores');
});

test('elephant: eye blocking and river', () => {
  const g = new Xiangqi('3k5/9/9/9/9/9/9/9/3P5/2B1K4 w - - 0 1');
  const ms = g.legalMoves(2, 0);
  assert(!hasMove(ms, 4, 2), 'blocked by eye at (3,1)');
  assert(hasMove(ms, 0, 2), '(0,2) ok');
  const g2 = new Xiangqi('3k5/9/9/9/9/2B6/9/9/9/4K4 w - - 0 1'); // elephant at (2,4)
  const ms2 = g2.legalMoves(2, 4);
  assert(ms2.every(m => m.y <= 4), 'cannot cross river: ' + key(ms2));
  eq(ms2.length, 2);
});

test('pawn moves sideways only after crossing the river', () => {
  const g = new Xiangqi('3k5/9/9/9/9/9/2P6/9/9/4K4 w - - 0 1');
  eq(key(g.legalMoves(2, 3)), '2,4');
  const g2 = new Xiangqi('3k5/9/9/9/2P6/9/9/9/9/4K4 w - - 0 1');
  eq(key(g2.legalMoves(2, 5)), key([{ x: 1, y: 5 }, { x: 3, y: 5 }, { x: 2, y: 6 }]));
});

test('palace restriction for king and advisor', () => {
  const g = new Xiangqi('4k4/9/9/9/9/9/9/9/5A3/5K3 w - - 0 1');
  eq(key(g.legalMoves(5, 1)), key([{ x: 4, y: 0 }, { x: 4, y: 2 }]), 'advisor');
  assert(g.legalMoves(5, 0).every(m => m.x >= 3 && m.x <= 5 && m.y <= 2), 'king in palace');
});

test('moves leaving own king in check are illegal', () => {
  // Red chariot at (4,2) pinned by black chariot at (4,8)
  const g = new Xiangqi('3k5/4r4/9/9/9/9/9/4R4/9/4K4 w - - 0 1');
  assert(g.legalMoves(4, 2).every(m => m.x === 4), 'pinned chariot stays on file');
});

test('checkmate detection (double chariot)', () => {
  const g = new Xiangqi('4k4/R8/9/9/9/9/9/9/9/1R1K5 w - - 0 1');
  const r = g.move({ x: 1, y: 0 }, { x: 1, y: 9 });
  assert(r, 'move legal');
  assert(r.check, 'check'); assert(r.checkmate, 'checkmate'); eq(r.winner, 'r');
  eq(g.isGameOver(), 'r');
  assert(g.inCheck('b'), 'black in check');
  eq(g.allLegalMoves('b').length, 0);
  eq(g.move({ x: 4, y: 9 }, { x: 4, y: 8 }), null, 'no moves after game over');
});

test('stalemate (no legal moves, not in check) is a loss', () => {
  // Black king at (3,9); red chariot on rank 8 covers (3,8),(4,8),(5,8)... red king on file 4 covers (4,9)
  const g = new Xiangqi('3k5/9/R8/9/9/9/9/9/9/4K4 w - - 0 1');
  const r = g.move({ x: 0, y: 7 }, { x: 0, y: 8 });
  assert(r && !r.check && r.stalemate, 'stalemate');
  eq(r.winner, 'r');
});

test('FEN round trip', () => {
  const fens = [
    START_FEN,
    'rnbakab1r/9/2c5n/p1p1p1pcp/9/9/P1P1P1P1P/4C1C2/R8/1NBAKABNR w - - 6 4',
    '4k4/R8/9/9/9/9/9/9/9/1R1K5 b - - 12 40',
  ];
  for (const f of fens) eq(new Xiangqi(f).toFEN(), f);
  const g = new Xiangqi();
  g.move({ x: 7, y: 2 }, { x: 4, y: 2 });
  eq(g.toFEN(), 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR b - - 1 1');
  g.move({ x: 7, y: 9 }, { x: 6, y: 7 });
  eq(g.toFEN(), 'rnbakab1r/9/1c4nc1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR w - - 2 2');
});

test('ids are stable across moves, captures and undo', () => {
  const g = new Xiangqi();
  const id = g.get(1, 2).id;
  g.move({ x: 1, y: 2 }, { x: 1, y: 9 });
  eq(g.get(1, 9).id, id);
  eq(g.pieces().length, 31);
  g.undo();
  eq(g.get(1, 2).id, id); eq(g.get(1, 9).id, 'b_horse_0');
  const c = g.clone(); c.move({ x: 0, y: 3 }, { x: 0, y: 4 });
  eq(g.get(0, 3).type, 'pawn', 'clone independent');
});

test('threefold repetition draw', () => {
  const g = new Xiangqi();
  const seq = [[[1, 0], [2, 2]], [[1, 9], [2, 7]], [[2, 2], [1, 0]], [[2, 7], [1, 9]]];
  let r;
  for (let i = 0; i < 2; i++) for (const [f, t] of seq) r = g.move(f, t);
  assert(r.draw, 'draw on third occurrence'); eq(g.isGameOver(), 'draw');
});

test('AI returns a legal move within the time limit', () => {
  const g = new Xiangqi();
  const fen = g.toFEN();
  const t0 = Date.now();
  const r = findBestMove(g, 'r', { timeMs: 1000 });
  const dt = Date.now() - t0;
  assert(r, 'move returned');
  assert(g.isLegal(r.from, r.to), 'legal');
  assert(dt < 1300, 'time ' + dt + 'ms');
  eq(g.toFEN(), fen, 'game untouched');
  console.log(`       depth ${r.depth}, ${r.nodes} nodes, ${dt}ms, move ${JSON.stringify(r.from)}->${JSON.stringify(r.to)}`);
});

test('AI finds mate in one and wins free material', () => {
  const g = new Xiangqi('4k4/R8/9/9/9/9/9/9/9/1R1K5 w - - 0 1');
  const r = findBestMove(g, 'r', { timeMs: 500 });
  const res = g.move(r.from, r.to);
  assert(res && res.checkmate, 'mate found: ' + JSON.stringify(r));
  const g3 = new Xiangqi('3k5/9/9/4r4/9/9/9/4R4/9/5K3 w - - 0 1');
  const r3 = findBestMove(g3, 'r', { timeMs: 500 });
  eq(`${r3.to.x},${r3.to.y}`, '4,6', 'captures free chariot');
});

test('AI plays the requested side and handles a quick self-play game', () => {
  const g = new Xiangqi();
  for (let i = 0; i < 10 && !g.isGameOver(); i++) {
    const r = findBestMove(g, g.turn, { timeMs: 150 });
    assert(g.move(r.from, r.to), 'legal move at ply ' + i);
  }
  const r = findBestMove(g, g.turn === 'r' ? 'b' : 'r', { timeMs: 100 });
  assert(r && g.get(r.from.x, r.from.y).side !== g.turn, 'move for non-moving side');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
