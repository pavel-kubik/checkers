// Variant engine (shared/engine.js) and its inline copy inside public/index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../shared/engine.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const src = readFileSync(new URL('../shared/engine.js', import.meta.url), 'utf8');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b));
const R = new Function(between(html, '/*I18N*/', '/*END I18N*/') + between(html, '/*RESUME*/', '/*END RESUME*/') +
  'return {replayMoves,resumeAnswer,resumeAccept};')();

// A test variant: English rules with some fields changed.
const V = (o) => ({ ...E.ENGLISH, id: 'test', ...o });
const empty = (n = 8) => new Array(n * n).fill(0);
const paths = (ms) => ms.map((m) => m.path);

test('inline engine in index.html is byte-identical to shared/engine.js', () => {
  const a = between(html, '/*ENGINE*/', '/*END*/'), b = between(src, '/*ENGINE*/', '/*END*/');
  assert.ok(b.length > 1000);
  assert.equal(a, b);
});

test('English is the default variant', () => {
  assert.deepEqual(Object.keys(E.VARIANTS), ['english', 'russian', 'brazilian', 'international', 'pool', 'italian', 'spanish', 'czech', 'turkish', 'filipino']);
  assert.deepEqual({ ...E.ENGLISH }, { id: 'english', size: 8, rows: 3, flyingKings: false, menBack: false, maxCapture: false, crown: 'stop', first: 1 });
  assert.ok(Object.isFrozen(E.VARIANTS) && Object.isFrozen(E.ENGLISH));
  for (const id of [undefined, null, '', 'english']) assert.equal(E.variantOf(id), E.ENGLISH);
  for (const id of ['Russian', 'shogi', '__proto__', 'toString', 'constructor', 7, {}]) assert.equal(E.variantOf(id), null, String(id));
  assert.deepEqual(E.genMoves(E.initBoard(), 1), E.genMoves(E.initBoard(E.ENGLISH), 1, E.ENGLISH));
});

test('10x10 board: 20 men each, bottom-left square dark, 9 opening moves, squares 1-50', () => {
  const v = V({ size: 10, rows: 4 }), b = E.initBoard(v);
  assert.equal(b.length, 100);
  assert.equal(b.filter((x) => x === 1).length, 20);
  assert.equal(b.filter((x) => x === -1).length, 20);
  assert.ok(E.isDarkSq(90, 10) && b[90] === 1);
  assert.equal(E.genMoves(b, 1, v).length, 9);
  assert.equal(E.genMoves(b, -1, v).length, 9);
  assert.equal(E.sqNum(1, 10), 1);
  assert.equal(E.sqNum(90, 10), 46);
  assert.equal(E.sqNum(98, 10), 50);
  assert.equal(E.notation({ path: [61, 50], caps: [] }, v), '31-26');
});

test('men capture backwards only when the variant allows it', () => {
  const b = empty(); b[28] = 1; b[37] = -1; // white man diagonally behind the red man
  assert.ok(E.genMoves(b, 1).every((m) => !m.caps.length), 'English: no backward capture');
  assert.deepEqual(E.genMoves(b, 1, V({ menBack: true })), [{ path: [28, 46], caps: [37] }]);
  // men still only step forwards
  const quiet = empty(); quiet[28] = 1;
  assert.deepEqual(paths(E.genMoves(quiet, 1, V({ menBack: true }))), [[28, 19], [28, 21]]);
});

test('flying kings move along the whole diagonal and capture from a distance', () => {
  const v = V({ flyingKings: true });
  const b = empty(); b[56] = 2;
  assert.deepEqual(paths(E.genMoves(b, 1, v)), [[56, 49], [56, 42], [56, 35], [56, 28], [56, 21], [56, 14], [56, 7]]);
  assert.deepEqual(paths(E.genMoves(b, 1)), [[56, 49]], 'English king: one step');
  b[35] = -1;
  assert.deepEqual(E.genMoves(b, 1, v), [28, 21, 14, 7].map((l) => ({ path: [56, l], caps: [35] })), 'any landing square beyond');
  assert.deepEqual(paths(E.genMoves(b, 1)), [[56, 49]], 'English king cannot capture at a distance');
});

test('a flying king must land where it can capture again', () => {
  const v = V({ flyingKings: true });
  const b = empty(); b[56] = 2; b[35] = -1; b[12] = -1;
  assert.deepEqual(E.genMoves(b, 1, v), [{ path: [56, 21, 3], caps: [35, 12] }]);
});

test('captured pieces block: a piece is never jumped twice', () => {
  const v = V({ flyingKings: true });
  // King on 63 could loop around; the captured man on 54 must not be taken again on the way back.
  const b = empty(); b[63] = 2; b[54] = -1; b[29] = -1; b[13] = -1; b[11] = -1;
  for (const m of E.genMoves(b, 1, v)) assert.equal(new Set(m.caps).size, m.caps.length, m.path.join('-'));
});

test('maximum capture is mandatory only when the variant says so', () => {
  const b = empty(); b[42] = 1; b[35] = -1; b[21] = -1; b[40] = 1; b[33] = -1;
  const en = E.genMoves(b, 1);
  assert.ok(en.some((m) => m.caps.length === 1), 'English: any capture may be chosen');
  assert.deepEqual(E.genMoves(b, 1, V({ maxCapture: true })), [{ path: [42, 28, 14], caps: [35, 21] }]);
});

test('promotion during a capture: stop, continue as a king, or pass as a man', () => {
  const b = empty(); b[17] = 1; b[10] = -1; b[12] = -1;
  // English: the move ends on the crowning square.
  assert.deepEqual(E.genMoves(b, 1), [{ path: [17, 3], caps: [10] }]);
  // continue: crowned at once and keeps capturing as a king (backwards over 12).
  const cont = V({ crown: 'continue' });
  const [m] = E.genMoves(b, 1, cont);
  assert.deepEqual(m, { path: [17, 3, 21], caps: [10, 12] });
  assert.equal(E.applyMove(b, m, cont)[21], 2, 'still a king after leaving the far row');
  // pass: keeps capturing as a man (needs backward captures) and is not crowned.
  const pass = V({ crown: 'pass', menBack: true });
  const [p] = E.genMoves(b, 1, pass);
  assert.deepEqual(p, { path: [17, 3, 21], caps: [10, 12] });
  assert.equal(E.applyMove(b, p, pass)[21], 1, 'passed through the far row: no crown');
  // pass without a further capture: crowned where it stops.
  const b2 = empty(); b2[17] = 1; b2[10] = -1;
  const [q] = E.genMoves(b2, 1, pass);
  assert.equal(E.applyMove(b2, q, pass)[3], 2);
});

test('first move colour comes from the variant and replays agree on it', () => {
  const v = V({ first: -1 }), eng = { ...E };
  const w = E.genMoves(E.initBoard(v), -1, v)[0].path, r = E.genMoves(E.initBoard(v), 1, v)[0].path;
  const g = R.replayMoves([w], eng, v);
  assert.equal(g.turn, 1);
  assert.equal(g.variant, 'test');
  assert.equal(R.replayMoves([r], eng, v), null, 'red may not open');
  assert.equal(R.replayMoves([w], eng), null, 'English: red opens');
});

test('resume only agrees on the same variant', () => {
  const eng = { ...E }, NOW = 1e9;
  const moves = [E.genMoves(E.initBoard(), 1)[0].path];
  const rec = { v: 1, gid: 'g1', side: -1, host: false, opp: 'Ana', moves, t: NOW };
  assert.deepEqual(R.resumeAnswer(rec, { gid: 'g1', side: 1, moves }, eng, NOW), moves, 'older peers send no variant: English');
  assert.deepEqual(R.resumeAnswer({ ...rec, variant: 'english' }, { gid: 'g1', side: 1, moves, variant: 'english' }, eng, NOW), moves);
  assert.equal(R.resumeAnswer(rec, { gid: 'g1', side: 1, moves, variant: 'russian' }, eng, NOW), null, 'different variant');
  assert.equal(R.resumeAnswer({ ...rec, variant: 'nope' }, { gid: 'g1', side: 1, moves, variant: 'nope' }, eng, NOW), null, 'unknown variant');
  assert.equal(R.resumeAccept({ ...rec, side: 1 }, { gid: 'g1', moves, variant: 'russian' }, eng), false);
  assert.equal(R.resumeAccept({ ...rec, side: 1 }, { gid: 'g1', moves }, eng), true);
});

test('computer self-play finishes under every rule switch (10x10, flying kings, max capture)', () => {
  const vs = [
    V({ size: 10, rows: 4, flyingKings: true, menBack: true, maxCapture: true, crown: 'pass' }),
    V({ flyingKings: true, menBack: true, crown: 'continue', first: -1 }),
  ];
  for (const v of vs) {
    let b = E.initBoard(v), side = v.first, n = 0;
    while (n < 300 && E.genMoves(b, side, v).length) {
      const m = E.aiPick(b, side, 2, v);
      assert.ok(m.caps.every((c) => Math.sign(b[c]) === -side), 'only opponent pieces are captured');
      b = E.applyMove(b, m, v); side = -side; n++;
    }
    assert.ok(n > 10);
    assert.equal(b.length, v.size * v.size);
  }
});

// T4.2 Russian draughts (shashki)
const RU = E.VARIANTS.russian;

test('Russian draughts: definition, 12 men each, white moves first', () => {
  assert.deepEqual({ ...RU }, { id: 'russian', size: 8, rows: 3, flyingKings: true, menBack: true, maxCapture: false, crown: 'continue', first: -1 });
  assert.equal(E.variantOf('russian'), RU);
  const b = E.initBoard(RU);
  assert.equal(b.filter((x) => x === 1).length, 12);
  assert.equal(b.filter((x) => x === -1).length, 12);
  const eng = { ...E }, w = E.genMoves(b, -1, RU)[0].path, r = E.genMoves(b, 1, RU)[0].path;
  assert.equal(R.replayMoves([w], eng, RU).turn, 1, 'white opens, then red');
  assert.equal(R.replayMoves([r], eng, RU), null, 'red may not open');
});

test('Russian draughts: men capture backwards but only step forwards', () => {
  const b = empty(); b[28] = 1; b[37] = -1;
  assert.deepEqual(E.genMoves(b, 1, RU), [{ path: [28, 46], caps: [37] }]);
  const q = empty(); q[28] = 1;
  assert.deepEqual(paths(E.genMoves(q, 1, RU)), [[28, 19], [28, 21]]);
});

test('Russian draughts: kings fly and capture from a distance, landing anywhere beyond', () => {
  const b = empty(); b[56] = 2; b[35] = -1;
  assert.deepEqual(E.genMoves(b, 1, RU), [28, 21, 14, 7].map((l) => ({ path: [56, l], caps: [35] })));
  b[12] = -1; // a second capture is possible only from 21: the king must land there
  assert.deepEqual(E.genMoves(b, 1, RU), [{ path: [56, 21, 3], caps: [35, 12] }]);
});

test('Russian draughts: a man crowned mid-capture keeps capturing as a flying king', () => {
  const b = empty(); b[17] = 1; b[10] = -1; b[12] = -1;
  const ms = E.genMoves(b, 1, RU);
  assert.deepEqual(ms, [21, 30, 39].map((l) => ({ path: [17, 3, l], caps: [10, 12] })));
  for (const m of ms) assert.equal(E.applyMove(b, m, RU)[m.path[2]], 2, 'stays a king');
  // reaching the far row with nothing more to take: crowned there
  const b2 = empty(); b2[17] = 1; b2[10] = -1;
  const [m] = E.genMoves(b2, 1, RU);
  assert.equal(E.applyMove(b2, m, RU)[3], 2);
});

test('Russian draughts: capturing is mandatory but any sequence may be chosen (no maximum rule)', () => {
  const b = empty(); b[42] = 1; b[35] = -1; b[21] = -1; b[40] = 1; b[33] = -1;
  const ms = E.genMoves(b, 1, RU);
  assert.ok(ms.every((m) => m.caps.length > 0), 'only captures');
  assert.ok(ms.some((m) => m.caps.length === 1) && ms.some((m) => m.caps.length === 2), 'short and long captures both allowed');
});

test('Russian draughts: computer self-play finishes and only takes opponent pieces', () => {
  let b = E.initBoard(RU), side = RU.first, n = 0;
  while (n < 200 && E.genMoves(b, side, RU).length) {
    const m = E.aiPick(b, side, 3, RU);
    assert.ok(m.caps.every((c) => Math.sign(b[c]) === -side));
    b = E.applyMove(b, m, RU); side = -side; n++;
  }
  assert.ok(n > 10);
});

// T4.3 Brazilian draughts: international draughts rules on the 8x8 board
const BR = E.VARIANTS.brazilian;

test('Brazilian draughts: definition, 12 men each, white moves first', () => {
  assert.deepEqual({ ...BR }, { id: 'brazilian', size: 8, rows: 3, flyingKings: true, menBack: true, maxCapture: true, crown: 'pass', first: -1 });
  assert.equal(E.variantOf('brazilian'), BR);
  assert.ok(Object.isFrozen(BR));
  const b = E.initBoard(BR);
  assert.equal(b.filter((x) => x === 1).length, 12);
  assert.equal(b.filter((x) => x === -1).length, 12);
  const eng = { ...E }, w = E.genMoves(b, -1, BR)[0].path, r = E.genMoves(b, 1, BR)[0].path;
  assert.equal(R.replayMoves([w], eng, BR).turn, 1, 'white opens, then red');
  assert.equal(R.replayMoves([r], eng, BR), null, 'red may not open');
});

test('Brazilian draughts: men capture backwards but only step forwards', () => {
  const b = empty(); b[28] = 1; b[37] = -1;
  assert.deepEqual(E.genMoves(b, 1, BR), [{ path: [28, 46], caps: [37] }]);
  const q = empty(); q[28] = 1;
  assert.deepEqual(paths(E.genMoves(q, 1, BR)), [[28, 19], [28, 21]]);
});

test('Brazilian draughts: the capture taking the most pieces is mandatory', () => {
  const b = empty(); b[42] = 1; b[35] = -1; b[21] = -1; b[40] = 1; b[33] = -1;
  const ms = E.genMoves(b, 1, BR);
  assert.ok(ms.length > 0 && ms.every((m) => m.caps.length === 2), 'the one-piece captures are not allowed');
  assert.ok(ms.some((m) => m.path.join() === '42,28,14'));
  // Same position under Russian rules offers both.
  assert.ok(E.genMoves(b, 1, RU).some((m) => m.caps.length === 1));
});

test('Brazilian draughts: a king counts as one piece - two men beat one king', () => {
  const b = empty(); b[56] = 1; b[49] = -2; b[62] = 1; b[53] = -1; b[37] = -1;
  assert.deepEqual(E.genMoves(b, 1, BR), [{ path: [62, 44, 30], caps: [53, 37] }]);
});

test('Brazilian draughts: equal captures leave a free choice', () => {
  const b = empty(); b[42] = 1; b[35] = -1; b[46] = 1; b[37] = -1;
  assert.deepEqual(paths(E.genMoves(b, 1, BR)).sort(), [[42, 28], [46, 28]].sort());
});

test('Brazilian draughts: a man passing the far row mid-capture goes on as a man and is not crowned', () => {
  const b = empty(); b[17] = 1; b[10] = -1; b[12] = -1;
  const ms = E.genMoves(b, 1, BR);
  assert.deepEqual(ms, [{ path: [17, 3, 21], caps: [10, 12] }], 'one landing square: it captures like a man, not a flying king');
  assert.equal(E.applyMove(b, ms[0], BR)[21], 1, 'no crown');
  // ending the capture on the far row: crowned
  const b2 = empty(); b2[17] = 1; b2[10] = -1;
  const [m] = E.genMoves(b2, 1, BR);
  assert.equal(E.applyMove(b2, m, BR)[3], 2);
});

test('Brazilian draughts: kings fly and must land where the capture goes on', () => {
  const b = empty(); b[56] = 2; b[35] = -1;
  assert.deepEqual(E.genMoves(b, 1, BR), [28, 21, 14, 7].map((l) => ({ path: [56, l], caps: [35] })));
  b[12] = -1;
  assert.deepEqual(E.genMoves(b, 1, BR), [{ path: [56, 21, 3], caps: [35, 12] }]);
});

test('Brazilian draughts: computer self-play finishes and only takes opponent pieces', () => {
  let b = E.initBoard(BR), side = BR.first, n = 0;
  while (n < 200 && E.genMoves(b, side, BR).length) {
    const ms = E.genMoves(b, side, BR), m = E.aiPick(b, side, 3, BR);
    assert.ok(m.caps.every((c) => Math.sign(b[c]) === -side));
    assert.equal(m.caps.length, Math.max(...ms.map((x) => x.caps.length)), 'AI obeys the maximum rule');
    b = E.applyMove(b, m, BR); side = -side; n++;
  }
  assert.ok(n > 10);
});

// T4.4 International draughts 10x10 (FMJD)
const INT = E.VARIANTS.international;
const ok = (b, side, m, v) => E.genMoves(b, side, v).some((x) => x.path.join() === m.path.join() && x.caps.join() === m.caps.join());

test('International draughts: definition, 10x10, 20 men each, white moves first', () => {
  assert.deepEqual({ ...INT }, { id: 'international', size: 10, rows: 4, flyingKings: true, menBack: true, maxCapture: true, crown: 'pass', first: -1 });
  assert.equal(E.variantOf('international'), INT);
  assert.ok(Object.isFrozen(INT));
  const b = E.initBoard(INT);
  assert.equal(b.length, 100);
  assert.equal(b.filter((x) => x === 1).length, 20);
  assert.equal(b.filter((x) => x === -1).length, 20);
  assert.equal(E.genMoves(b, -1, INT).length, 9);
  const eng = { ...E }, w = E.genMoves(b, -1, INT)[0].path, r = E.genMoves(b, 1, INT)[0].path;
  assert.equal(R.replayMoves([w], eng, INT).turn, 1, 'white opens, then red');
  assert.equal(R.replayMoves([r], eng, INT), null, 'red may not open');
  assert.equal(E.notation({ path: [63, 45, 23], caps: [54, 34] }, INT), '32x23x12');
});

test('International draughts: the capture taking the most pieces is mandatory, backwards too', () => {
  const b = empty(10); b[63] = 1; b[54] = -1; b[34] = -1; b[67] = 1; b[58] = -1;
  assert.deepEqual(E.genMoves(b, 1, INT), [{ path: [63, 45, 23], caps: [54, 34] }]);
  const back = empty(10); back[45] = 1; back[56] = -1;
  assert.deepEqual(E.genMoves(back, 1, INT), [{ path: [45, 67], caps: [56] }], 'men capture backwards');
});

test('International draughts: a king counts as one piece - two men beat one king', () => {
  const b = empty(10); b[63] = 1; b[54] = -2; b[69] = 1; b[58] = -1; b[38] = -1;
  assert.deepEqual(E.genMoves(b, 1, INT), [{ path: [69, 47, 29], caps: [58, 38] }]);
});

test('International draughts: a man passing the far row mid-capture is not crowned', () => {
  const b = empty(10); b[21] = 1; b[12] = -1; b[14] = -1;
  const ms = E.genMoves(b, 1, INT);
  assert.deepEqual(ms, [{ path: [21, 3, 25], caps: [12, 14] }]);
  assert.equal(E.applyMove(b, ms[0], INT)[25], 1, 'no crown');
  const b2 = empty(10); b2[21] = 1; b2[12] = -1;
  assert.equal(E.applyMove(b2, E.genMoves(b2, 1, INT)[0], INT)[3], 2, 'crowned when the capture ends there');
});

test('International draughts: a flying king captures from afar and must land where it goes on', () => {
  const b = empty(10); b[90] = 2; b[63] = -1; b[23] = -1;
  assert.deepEqual(paths(E.genMoves(b, 1, INT)).sort(), [[90, 45, 12], [90, 45, 1]].sort());
  assert.ok(E.genMoves(b, 1, INT).every((m) => m.caps.join() === '63,23'));
});

test('International draughts: computer self-play finishes, obeys the maximum rule and answers fast', () => {
  let b = E.initBoard(INT), side = INT.first, n = 0, worst = 0;
  while (n < 120 && E.genMoves(b, side, INT).length) {
    const ms = E.genMoves(b, side, INT), t0 = performance.now(), m = E.aiPick(b, side, 6, INT);
    worst = Math.max(worst, performance.now() - t0);
    assert.ok(ok(b, side, m, INT), 'legal move');
    assert.equal(m.caps.length, Math.max(...ms.map((x) => x.caps.length)), 'AI obeys the maximum rule');
    b = E.applyMove(b, m, INT); side = -side; n++;
  }
  assert.ok(n > 10);
  assert.ok(worst < 3000, 'node budget keeps every move short: ' + worst.toFixed(0) + ' ms');
});

test('International draughts: with no node budget left the computer still plays a legal move', () => {
  const b = E.initBoard(INT);
  for (const nodes of [0, 1, 50]) assert.ok(ok(b, -1, E.aiPick(b, -1, 6, INT, nodes), INT));
  assert.ok(E.AI_NODES > 0);
  // a forced single move is returned at once
  const f = empty(10); f[63] = 1; f[54] = -1;
  assert.deepEqual(E.aiPick(f, 1, 6, INT, 0), { path: [63, 45], caps: [54] });
});

// T4.5 Pool checkers (APCA): flying kings and backward captures on 8x8, red moves first, free choice of capture
const POOL = E.VARIANTS.pool;

test('Pool checkers: definition, 12 men each, red moves first', () => {
  assert.deepEqual({ ...POOL }, { id: 'pool', size: 8, rows: 3, flyingKings: true, menBack: true, maxCapture: false, crown: 'pass', first: 1 });
  assert.equal(E.variantOf('pool'), POOL);
  assert.ok(Object.isFrozen(POOL));
  const b = E.initBoard(POOL);
  assert.equal(b.filter((x) => x === 1).length, 12);
  assert.equal(b.filter((x) => x === -1).length, 12);
  const eng = { ...E }, w = E.genMoves(b, -1, POOL)[0].path, r = E.genMoves(b, 1, POOL)[0].path;
  assert.equal(R.replayMoves([r], eng, POOL).turn, -1, 'red opens, then white');
  assert.equal(R.replayMoves([w], eng, POOL), null, 'white may not open');
});

test('Pool checkers: men capture backwards but only step forwards', () => {
  const b = empty(); b[28] = 1; b[37] = -1;
  assert.deepEqual(E.genMoves(b, 1, POOL), [{ path: [28, 46], caps: [37] }]);
  const q = empty(); q[28] = 1;
  assert.deepEqual(paths(E.genMoves(q, 1, POOL)), [[28, 19], [28, 21]]);
});

test('Pool checkers: capturing is compulsory but any sequence may be chosen (no maximum rule)', () => {
  const b = empty(); b[42] = 1; b[35] = -1; b[21] = -1; b[40] = 1; b[33] = -1; b[47] = 1;
  const ms = E.genMoves(b, 1, POOL);
  assert.ok(ms.length > 0 && ms.every((m) => m.caps.length > 0), 'no plain moves while a capture exists');
  assert.ok(ms.some((m) => m.caps.length === 1) && ms.some((m) => m.caps.length === 2), 'the shorter capture is allowed');
  assert.ok(E.genMoves(b, 1, BR).every((m) => m.caps.length === 2), 'Brazilian rules would force the longer one');
});

test('Pool checkers: a chosen capture must be completed', () => {
  const b = empty(); b[42] = 1; b[35] = -1; b[21] = -1;
  assert.deepEqual(E.genMoves(b, 1, POOL), [{ path: [42, 28, 14], caps: [35, 21] }]);
});

test('Pool checkers: a man passing the far row mid-capture goes on as a man and is not crowned', () => {
  const b = empty(); b[17] = 1; b[10] = -1; b[12] = -1;
  const ms = E.genMoves(b, 1, POOL);
  assert.deepEqual(ms, [{ path: [17, 3, 21], caps: [10, 12] }], 'one landing square: it captures like a man, not a flying king');
  assert.equal(E.applyMove(b, ms[0], POOL)[21], 1, 'no crown');
  const b2 = empty(); b2[17] = 1; b2[10] = -1;
  assert.equal(E.applyMove(b2, E.genMoves(b2, 1, POOL)[0], POOL)[3], 2, 'crowned when the capture ends there');
  // Russian rules crown it at once and it flies on as a king
  assert.ok(E.genMoves(b, 1, RU).length > 1);
});

test('Pool checkers: kings fly and must land where the capture goes on', () => {
  const b = empty(); b[56] = 2; b[35] = -1;
  assert.deepEqual(E.genMoves(b, 1, POOL), [28, 21, 14, 7].map((l) => ({ path: [56, l], caps: [35] })));
  b[12] = -1;
  assert.deepEqual(E.genMoves(b, 1, POOL), [{ path: [56, 21, 3], caps: [35, 12] }]);
  const q = empty(); q[56] = 2;
  assert.equal(E.genMoves(q, 1, POOL).length, 7, 'a king slides any distance');
});

test('Pool checkers: computer self-play finishes and only takes opponent pieces', () => {
  let b = E.initBoard(POOL), side = POOL.first, n = 0;
  while (n < 200 && E.genMoves(b, side, POOL).length) {
    const m = E.aiPick(b, side, 3, POOL);
    assert.ok(ok(b, side, m, POOL), 'legal move');
    assert.ok(m.caps.every((c) => Math.sign(b[c]) === -side));
    b = E.applyMove(b, m, POOL); side = -side; n++;
  }
  assert.ok(n > 10);
});

// T4.6 Italian draughts (FID): turned board, white first, men forwards only and never take kings,
// short kings, and the Italian capture precedence.
const IT = E.VARIANTS.italian;
const iboard = (o) => { const b = empty(); for (const [i, p] of Object.entries(o)) b[i] = p; return b; };

test('Italian draughts: definition, turned board, 12 men each, white moves first', () => {
  assert.deepEqual({ ...IT }, { id: 'italian', size: 8, rows: 3, flyingKings: false, menBack: false, maxCapture: 'italian', crown: 'stop', first: -1, mirror: true, kingSafe: true });
  assert.equal(E.variantOf('italian'), IT);
  assert.ok(Object.isFrozen(IT));
  const b = E.initBoard(IT);
  assert.equal(b.filter((x) => x === 1).length, 12);
  assert.equal(b.filter((x) => x === -1).length, 12);
  assert.ok(E.isDarkSq(63, 8, true) && b[63] === 1, 'bottom-right square is dark and holds a red man');
  assert.ok(!E.isDarkSq(56, 8, true) && b[56] === 0, 'bottom-left square is light');
  assert.ok(E.isDarkSq(56, 8) && !E.isDarkSq(63, 8), 'other variants keep the bottom-left dark');
  assert.equal(E.sqNum(0, 8, true), 1);
  assert.equal(E.sqNum(63, 8, true), 32);
  for (let i = 0; i < 64; i++) if (b[i]) assert.ok(E.isDarkSq(i, 8, true), 'every piece on a dark square');
  const eng = { ...E }, w = E.genMoves(b, -1, IT)[0].path, r = E.genMoves(b, 1, IT)[0].path;
  assert.equal(E.genMoves(b, -1, IT).length, 7);
  assert.equal(R.replayMoves([w], eng, IT).turn, 1, 'white opens, then red');
  assert.equal(R.replayMoves([r], eng, IT), null, 'red may not open');
  assert.match(E.notation(E.genMoves(b, -1, IT)[0], IT), /^\d+-\d+$/);
});

test('Italian draughts: a man may not capture a king, only a king can', () => {
  const b = iboard({ 36: 1, 27: -2 });
  assert.deepEqual(E.genMoves(b, 1, IT), [{ path: [36, 29], caps: [] }], 'no capture of the king, plain moves only');
  assert.deepEqual(E.genMoves(b, 1, V({ maxCapture: true })), [{ path: [36, 18], caps: [27] }], 'other rules would take it');
  b[27] = -1;
  assert.deepEqual(E.genMoves(b, 1, IT), [{ path: [36, 18], caps: [27] }], 'a man is taken as usual');
  const k = iboard({ 36: 2, 27: -2 });
  assert.deepEqual(E.genMoves(k, 1, IT), [{ path: [36, 18], caps: [27] }], 'a king takes a king');
});

test('Italian draughts: men capture forwards only, kings move and capture one square both ways', () => {
  assert.deepEqual(paths(E.genMoves(iboard({ 36: 1, 45: -1 }), 1, IT)), [[36, 27], [36, 29]], 'no backward capture');
  assert.equal(E.genMoves(iboard({ 36: 2 }), 1, IT).length, 4, 'a king steps one square');
  assert.deepEqual(E.genMoves(iboard({ 36: 2, 45: -1 }), 1, IT), [{ path: [36, 54], caps: [45] }], 'a king captures backwards');
  assert.deepEqual(E.genMoves(iboard({ 36: 2, 54: -1 }), 1, IT).every((m) => !m.caps.length), true, 'no capture from a distance');
});

test('Italian draughts: the capture taking the most pieces is compulsory', () => {
  const b = iboard({ 54: 1, 45: -1, 27: -1, 50: 1, 41: -1 });
  assert.deepEqual(E.genMoves(b, 1, IT), [{ path: [54, 36, 18], caps: [45, 27] }]);
});

test('Italian draughts: equal captures - a king must capture rather than a man', () => {
  const b = iboard({ 36: 2, 27: -1, 50: 1, 41: -1 });
  assert.deepEqual(E.genMoves(b, 1, IT), [{ path: [36, 18], caps: [27] }]);
  assert.equal(E.genMoves(b, 1, V({ maxCapture: true, mirror: true })).length, 2, 'the plain maximum rule allows both');
});

test('Italian draughts: equal captures - take the most kings, then the king met first', () => {
  const b = iboard({ 36: 2, 27: -1, 45: -2 });
  assert.deepEqual(E.genMoves(b, 1, IT), [{ path: [36, 54], caps: [45] }], 'the king, not the man');
  const e = iboard({ 36: 2, 27: -2, 9: -1, 29: -1, 13: -2 });
  assert.deepEqual(E.genMoves(e, 1, IT), [{ path: [36, 18, 0], caps: [27, 9] }], 'king first beats king second');
  assert.equal(E.genMoves(e, 1, V({ maxCapture: true, mirror: true, flyingKings: false, menBack: false })).length, 2);
});

test('Italian draughts: a man reaching the far row during a capture is crowned and the move ends', () => {
  const b = iboard({ 16: 1, 9: -1, 11: -1 });
  const ms = E.genMoves(b, 1, IT);
  assert.deepEqual(ms, [{ path: [16, 2], caps: [9] }]);
  assert.equal(E.applyMove(b, ms[0], IT)[2], 2);
});

test('Italian draughts: computer self-play finishes, men never take kings', () => {
  let b = E.initBoard(IT), side = IT.first, n = 0;
  while (n < 200 && E.genMoves(b, side, IT).length) {
    const m = E.aiPick(b, side, 3, IT);
    assert.ok(ok(b, side, m, IT), 'legal move');
    assert.ok(m.caps.every((c) => Math.sign(b[c]) === -side));
    if (Math.abs(b[m.path[0]]) === 1) assert.ok(m.caps.every((c) => Math.abs(b[c]) === 1), 'a man took a king');
    b = E.applyMove(b, m, IT); side = -side; n++;
  }
  assert.ok(n > 10);
});

// T4.7 Spanish draughts: main diagonal from the right-hand corner, white first, men forwards only,
// flying kings, the most pieces then the most kings must be taken.
const ES = E.VARIANTS.spanish;

test('Spanish draughts: definition, turned board, 12 men each, white moves first', () => {
  assert.deepEqual({ ...ES }, { id: 'spanish', size: 8, rows: 3, flyingKings: true, menBack: false, maxCapture: 'spanish', crown: 'stop', first: -1, mirror: true });
  assert.equal(E.variantOf('spanish'), ES);
  assert.ok(Object.isFrozen(ES));
  const b = E.initBoard(ES);
  assert.equal(b.filter((x) => x === 1).length, 12);
  assert.equal(b.filter((x) => x === -1).length, 12);
  assert.ok(b[63] === 1 && b[56] === 0, 'the right-hand corner is a playing square');
  const eng = { ...E }, w = E.genMoves(b, -1, ES)[0].path, r = E.genMoves(b, 1, ES)[0].path;
  assert.equal(E.genMoves(b, -1, ES).length, 7);
  assert.equal(R.replayMoves([w], eng, ES).turn, 1, 'white opens, then red');
  assert.equal(R.replayMoves([r], eng, ES), null, 'red may not open');
});

test('Spanish draughts: kings fly and capture from a distance, landing on any square beyond', () => {
  assert.equal(E.genMoves(iboard({ 36: 2 }), 1, ES).length, 13, 'a king runs along the whole diagonal');
  const ms = E.genMoves(iboard({ 36: 2, 18: -1 }), 1, ES);
  assert.deepEqual(paths(ms).sort(), [[36, 0], [36, 9]]);
  assert.ok(ms.every((m) => m.caps.join() === '18'));
});

test('Spanish draughts: men move and capture forwards only, and may take kings', () => {
  assert.deepEqual(paths(E.genMoves(iboard({ 36: 1, 45: -1 }), 1, ES)), [[36, 27], [36, 29]], 'no backward capture');
  assert.deepEqual(E.genMoves(iboard({ 36: 1, 27: -2 }), 1, ES), [{ path: [36, 18], caps: [27] }], 'a man takes a king');
});

test('Spanish draughts: the capture taking the most pieces is compulsory, even over a king', () => {
  const b = iboard({ 54: 1, 45: -1, 27: -1, 50: 1, 41: -2 });
  assert.deepEqual(E.genMoves(b, 1, ES), [{ path: [54, 36, 18], caps: [45, 27] }]);
});

test('Spanish draughts: equal captures - the one taking the most kings is compulsory', () => {
  const b = iboard({ 36: 1, 27: -2, 29: -1 });
  assert.deepEqual(E.genMoves(b, 1, ES), [{ path: [36, 18], caps: [27] }]);
  assert.equal(E.genMoves(b, 1, V({ maxCapture: true, mirror: true })).length, 2, 'the plain maximum rule allows both');
  const k = iboard({ 36: 1, 27: -1, 29: -1 });
  assert.equal(E.genMoves(k, 1, ES).length, 2, 'free choice when the kings are equal too');
});

test('Spanish draughts: a man reaching the far row during a capture is crowned and the move ends', () => {
  const b = iboard({ 16: 1, 9: -1, 11: -1 });
  const ms = E.genMoves(b, 1, ES);
  assert.deepEqual(ms, [{ path: [16, 2], caps: [9] }]);
  assert.equal(E.applyMove(b, ms[0], ES)[2], 2);
});

test('Spanish draughts: computer self-play finishes with legal moves only', () => {
  let b = E.initBoard(ES), side = ES.first, n = 0;
  while (n < 200 && E.genMoves(b, side, ES).length) {
    const m = E.aiPick(b, side, 3, ES);
    assert.ok(ok(b, side, m, ES), 'legal move');
    assert.ok(m.caps.every((c) => Math.sign(b[c]) === -side));
    b = E.applyMove(b, m, ES); side = -side; n++;
  }
  assert.ok(n > 10);
});

// T4.8 Czech draughts: white first, men forwards only, flying kings, free choice of capture except
// that a king must capture when it can; a man crowned during a capture stops there.
const CZ = E.VARIANTS.czech;

test('Czech draughts: definition, 12 men each on the usual board, white moves first', () => {
  assert.deepEqual({ ...CZ }, { id: 'czech', size: 8, rows: 3, flyingKings: true, menBack: false, maxCapture: false, crown: 'stop', first: -1, kingFirst: true });
  assert.equal(E.variantOf('czech'), CZ);
  assert.ok(Object.isFrozen(CZ));
  const b = E.initBoard(CZ);
  assert.equal(b.filter((x) => x === 1).length, 12);
  assert.equal(b.filter((x) => x === -1).length, 12);
  assert.ok(b[56] === 1 && b[63] === 0, 'the left-hand corner is a playing square');
  const eng = { ...E }, w = E.genMoves(b, -1, CZ)[0].path, r = E.genMoves(b, 1, CZ)[0].path;
  assert.equal(E.genMoves(b, -1, CZ).length, 7);
  assert.equal(R.replayMoves([w], eng, CZ).turn, 1, 'white opens, then red');
  assert.equal(R.replayMoves([r], eng, CZ), null, 'red may not open');
});

test('Czech draughts: kings fly and capture from a distance, landing on any square beyond', () => {
  assert.equal(E.genMoves(iboard({ 37: 2 }), 1, CZ).length, 11, 'a king runs along the whole diagonal');
  const ms = E.genMoves(iboard({ 37: 2, 19: -1 }), 1, CZ);
  assert.deepEqual(paths(ms).sort(), [[37, 1], [37, 10]]);
  assert.ok(ms.every((m) => m.caps.join() === '19'));
});

test('Czech draughts: men move and capture forwards only, and may take kings', () => {
  assert.deepEqual(paths(E.genMoves(iboard({ 37: 1, 46: -1 }), 1, CZ)), [[37, 28], [37, 30]], 'no backward capture');
  assert.deepEqual(E.genMoves(iboard({ 37: 1, 28: -2 }), 1, CZ), [{ path: [37, 19], caps: [28] }], 'a man takes a king');
});

test('Czech draughts: when a king can capture, it must - even if a man could take more', () => {
  const b = iboard({ 37: 1, 28: -1, 12: -1, 58: 2, 51: -1 });
  assert.deepEqual(E.genMoves(b, 1, CZ), [{ path: [58, 44], caps: [51] }]);
  assert.equal(E.genMoves(b, 1, V({ flyingKings: true })).length, 2, 'without the rule the man may capture too');
  assert.deepEqual(E.genMoves(iboard({ 37: 1, 28: -1, 58: 2 }), 1, CZ), [{ path: [37, 19], caps: [28] }], 'a man captures when no king can');
});

test('Czech draughts: capturing is compulsory but a shorter capture may be chosen', () => {
  const ms = E.genMoves(iboard({ 37: 1, 28: -1, 12: -1, 35: 1, 26: -1 }), 1, CZ);
  assert.ok(ms.length >= 2 && ms.every((m) => m.caps.length));
  assert.ok(ms.some((m) => m.caps.length === 1) && ms.some((m) => m.caps.length === 2), 'one or two pieces');
});

test('Czech draughts: a man reaching the far row during a capture is crowned and the move ends', () => {
  const b = iboard({ 17: 1, 10: -1, 12: -1 });
  const ms = E.genMoves(b, 1, CZ);
  assert.deepEqual(ms, [{ path: [17, 3], caps: [10] }]);
  assert.equal(E.applyMove(b, ms[0], CZ)[3], 2);
});

test('Czech draughts: computer self-play finishes with legal moves only', () => {
  let b = E.initBoard(CZ), side = CZ.first, n = 0;
  while (n < 200 && E.genMoves(b, side, CZ).length) {
    const m = E.aiPick(b, side, 3, CZ);
    assert.ok(ok(b, side, m, CZ), 'legal move');
    assert.ok(m.caps.every((c) => Math.sign(b[c]) === -side));
    b = E.applyMove(b, m, CZ); side = -side; n++;
  }
  assert.ok(n > 10);
});

// T4.9 Turkish draughts: every square used, orthogonal moves (men forwards or sideways, kings like
// rooks), white first, maximum capture, captured pieces leave at once, no 180-degree turn for kings,
// a man only passing the far row mid-capture is crowned only if the move ends there.
const TK = E.VARIANTS.turkish;
const sortP = (ms) => paths(ms).map((p) => p.join()).sort();

test('Turkish draughts: definition, 16 men each on the second and third rows, white moves first', () => {
  assert.deepEqual({ ...TK }, { id: 'turkish', size: 8, rows: 2, flyingKings: true, menBack: false, maxCapture: true, crown: 'pass', first: -1, orth: true });
  assert.equal(E.variantOf('turkish'), TK);
  assert.ok(Object.isFrozen(TK));
  const b = E.initBoard(TK);
  assert.equal(b.filter((x) => x === 1).length, 16);
  assert.equal(b.filter((x) => x === -1).length, 16);
  for (let i = 8; i < 24; i++) assert.equal(b[i], -1, 'white on rows 2 and 3 from the top');
  for (let i = 40; i < 56; i++) assert.equal(b[i], 1, 'red on rows 2 and 3 from the bottom');
  for (const i of [0, 7, 56, 63, 24, 39]) assert.equal(b[i], 0, 'back rows and the middle are empty');
  for (let i = 0; i < 64; i++) assert.ok(E.isPlaySq(i, TK), 'every square is played');
  assert.ok(!E.isPlaySq(0, E.ENGLISH) && E.isPlaySq(56, E.ENGLISH), 'other boards keep the dark squares');
  const eng = { ...E };
  assert.equal(E.genMoves(b, -1, TK).length, 8, 'only the front row can step forwards');
  assert.ok(E.genMoves(b, -1, TK).every((m) => m.path[1] === m.path[0] + 8));
  assert.equal(R.replayMoves([[16, 24]], eng, TK).turn, 1, 'white opens, then red');
  assert.equal(R.replayMoves([[40, 32]], eng, TK), null, 'red may not open');
});

test('Turkish draughts: men step one square forwards or sideways, never backwards or diagonally', () => {
  assert.deepEqual(sortP(E.genMoves(iboard({ 36: 1 }), 1, TK)), ['36,28', '36,35', '36,37']);
  assert.deepEqual(sortP(E.genMoves(iboard({ 27: -1 }), -1, TK)), ['27,26', '27,28', '27,35']);
  assert.deepEqual(sortP(E.genMoves(iboard({ 32: 1 }), 1, TK)), ['32,24', '32,33'], 'the edge stops sideways steps');
});

test('Turkish draughts: men capture forwards or sideways, not backwards, and may take kings', () => {
  assert.deepEqual(E.genMoves(iboard({ 36: 1, 44: -1, 35: -1 }), 1, TK), [{ path: [36, 34], caps: [35] }]);
  assert.deepEqual(E.genMoves(iboard({ 36: 1, 28: -2 }), 1, TK), [{ path: [36, 20], caps: [28] }], 'a man takes a king');
  assert.equal(E.genMoves(iboard({ 36: 1, 44: -1 }), 1, TK).every((m) => !m.caps.length), true, 'no backward capture');
});

test('Turkish draughts: kings move like rooks and capture from a distance, landing on any square beyond', () => {
  assert.equal(E.genMoves(iboard({ 36: 2 }), 1, TK).length, 14, 'whole rank and file');
  assert.ok(E.genMoves(iboard({ 36: 2 }), 1, TK).every((m) => m.path[1] % 8 === 4 || Math.floor(m.path[1] / 8) === 4), 'no diagonal moves');
  const ms = E.genMoves(iboard({ 56: 2, 24: -1 }), 1, TK);
  assert.deepEqual(sortP(ms), ['56,0', '56,16', '56,8']);
  assert.ok(ms.every((m) => m.caps.join() === '24'));
});

test('Turkish draughts: the capture taking the most pieces is compulsory, kings and men count alike', () => {
  const b = iboard({ 50: 1, 42: -1, 26: -1, 54: 1, 46: -2 });
  assert.deepEqual(E.genMoves(b, 1, TK), [{ path: [50, 34, 18], caps: [42, 26] }], 'two men beat one king');
  assert.equal(E.genMoves(b, 1, { ...TK, maxCapture: false }).length, 2, 'without the rule either may capture');
});

test('Turkish draughts: captured pieces leave at once, so a king may cross the same square again', () => {
  const b = iboard({ 32: 2, 34: -1, 21: -1, 10: -1, 25: -1, 38: -1 });
  assert.deepEqual(E.genMoves(b, 1, TK), [{ path: [32, 37, 13, 9, 33, 39], caps: [34, 21, 10, 25, 38] }]);
  const a = E.applyMove(b, E.genMoves(b, 1, TK)[0], TK);
  assert.equal(a[39], 2);
  assert.equal(a.filter((x) => x < 0).length, 0);
});

test('Turkish draughts: a king may not turn back 180 degrees between two captures', () => {
  const ms = E.genMoves(iboard({ 35: 2, 33: -1, 37: -1 }), 1, TK);
  assert.deepEqual(sortP(ms), ['35,32', '35,38', '35,39']);
  assert.ok(ms.every((m) => m.caps.length === 1));
});

test('Turkish draughts: a man reaching the far row mid-capture goes on as a man, crowned at the end', () => {
  const b = iboard({ 17: 1, 9: -1, 2: -1, 11: -1 });
  const ms = E.genMoves(b, 1, TK);
  assert.deepEqual(ms, [{ path: [17, 1, 3], caps: [9, 2] }], 'sideways along the far row, not down like a king');
  assert.equal(E.applyMove(b, ms[0], TK)[3], 2);
  assert.equal(E.applyMove(iboard({ 9: 1 }), { path: [9, 1], caps: [] }, TK)[1], 2, 'a plain step onto the far row crowns');
});

test('Turkish draughts: squares are named a1-h8 and moves written in that notation', () => {
  assert.equal(E.sqName(56, TK), 'a1');
  assert.equal(E.sqName(7, TK), 'h8');
  assert.equal(E.sqName(36, TK), 'e4');
  assert.equal(E.notation({ path: [36, 28], caps: [] }, TK), 'e4-e5');
  assert.equal(E.notation({ path: [36, 34], caps: [35] }, TK), 'e4xc4');
  assert.equal(E.sqName(56, E.ENGLISH), '29', 'other variants keep numbers');
  assert.equal(E.notation({ path: [42, 35], caps: [] }), E.sqNum(42) + '-' + E.sqNum(35));
});

test('Turkish draughts: computer self-play finishes with legal moves only and answers quickly', () => {
  let b = E.initBoard(TK), side = TK.first, n = 0;
  while (n < 160 && E.genMoves(b, side, TK).length) {
    const m = E.aiPick(b, side, 3, TK);
    assert.ok(ok(b, side, m, TK), 'legal move');
    assert.ok(m.caps.every((c) => Math.sign(b[c]) === -side));
    b = E.applyMove(b, m, TK); side = -side; n++;
  }
  assert.ok(n > 10);
  const t0 = Date.now();
  const m = E.aiPick(E.initBoard(TK), -1, 6, TK);
  assert.ok(ok(E.initBoard(TK), -1, m, TK));
  assert.ok(Date.now() - t0 < 5000, 'the hardest level stays within the node budget');
});

// T4.10 Filipino dama: Brazilian-like rules on a board turned so the double corner is on the left,
// white first, men capture both ways, flying kings, the most pieces must be taken (equal lines are a
// free choice), a man crowned during a capture goes on capturing as a king.
const PH = E.VARIANTS.filipino;

test('Filipino dama: definition, turned board, 12 men each, white moves first', () => {
  assert.deepEqual({ ...PH }, { id: 'filipino', size: 8, rows: 3, flyingKings: true, menBack: true, maxCapture: true, crown: 'continue', first: -1, mirror: true });
  assert.equal(E.variantOf('filipino'), PH);
  assert.ok(Object.isFrozen(PH));
  const b = E.initBoard(PH);
  assert.equal(b.filter((x) => x === 1).length, 12);
  assert.equal(b.filter((x) => x === -1).length, 12);
  assert.ok(b[63] === 1 && b[56] === 0, 'the near-left corner is light: double corner on the left');
  const eng = { ...E }, w = E.genMoves(b, -1, PH)[0].path, r = E.genMoves(b, 1, PH)[0].path;
  assert.equal(E.genMoves(b, -1, PH).length, 7);
  assert.equal(R.replayMoves([w], eng, PH).turn, 1, 'white opens, then red');
  assert.equal(R.replayMoves([r], eng, PH), null, 'red may not open');
});

test('Filipino dama: men step forwards only but capture backwards too', () => {
  assert.deepEqual(paths(E.genMoves(iboard({ 36: 1 }), 1, PH)), [[36, 27], [36, 29]]);
  assert.deepEqual(E.genMoves(iboard({ 36: 1, 45: -1 }), 1, PH), [{ path: [36, 54], caps: [45] }]);
});

test('Filipino dama: kings fly and capture from a distance, landing on any square beyond', () => {
  assert.equal(E.genMoves(iboard({ 36: 2 }), 1, PH).length, 13, 'a king runs along the whole diagonal');
  const ms = E.genMoves(iboard({ 36: 2, 18: -1 }), 1, PH);
  assert.deepEqual(paths(ms).sort(), [[36, 0], [36, 9]]);
  assert.ok(ms.every((m) => m.caps.join() === '18'));
});

test('Filipino dama: the capture taking the most pieces is compulsory, even over a king', () => {
  const b = iboard({ 54: 1, 45: -1, 27: -1, 50: 1, 41: -2 });
  assert.deepEqual(E.genMoves(b, 1, PH), [{ path: [54, 36, 18], caps: [45, 27] }]);
  assert.equal(E.genMoves(b, 1, V({ flyingKings: true, menBack: true, mirror: true })).length, 2, 'without the rule the king capture is allowed');
});

test('Filipino dama: equal captures are a free choice (no most-kings rule)', () => {
  const ms = E.genMoves(iboard({ 36: 1, 27: -2, 29: -1 }), 1, PH);
  assert.deepEqual(ms.map((m) => m.caps.join()).sort(), ['27', '29']);
  assert.equal(E.genMoves(iboard({ 36: 1, 27: -2, 29: -1 }), 1, E.VARIANTS.spanish).length, 1, 'Spanish rules would force the king');
});

test('Filipino dama: a man crowned during a capture goes on capturing as a flying king', () => {
  // the man jumps 9 onto the far row at 2, then as a king takes 20 from a distance
  const b = iboard({ 16: 1, 9: -1, 20: -1 });
  const ms = E.genMoves(b, 1, PH);
  assert.deepEqual(sortP(ms), [29, 38, 47].map((l) => [16, 2, l].join()));
  assert.ok(ms.every((m) => m.caps.join() === '9,20'));
  for (const m of ms) assert.equal(E.applyMove(b, m, PH)[m.path[2]], 2, 'stays a king');
  const pass = V({ flyingKings: true, menBack: true, maxCapture: true, crown: 'pass', mirror: true });
  assert.deepEqual(E.genMoves(b, 1, pass), [{ path: [16, 2], caps: [9] }], 'Brazilian-style passing stops as a man');
});

test('Filipino dama: computer self-play finishes with legal moves only', () => {
  let b = E.initBoard(PH), side = PH.first, n = 0;
  while (n < 200 && E.genMoves(b, side, PH).length) {
    const m = E.aiPick(b, side, 3, PH);
    assert.ok(ok(b, side, m, PH), 'legal move');
    assert.ok(m.caps.every((c) => Math.sign(b[c]) === -side));
    b = E.applyMove(b, m, PH); side = -side; n++;
  }
  assert.ok(n > 10);
});
