// A Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, written from
// the algorithm itself in plain Node (no dependencies, no clock, no network).
//
// How it works, in brief:
//   Phase 1 drives the cube into the subgroup H = <U, D, R2, F2, L2, B2> — every
//   corner and edge oriented, and the four UD-slice edges back in the slice.
//   Phase 2 solves inside H, where only U/D quarter turns and R/F/L/B half
//   turns are needed. A solution is the phase-1 prefix plus the phase-2 tail.
//
//   The search works on coordinates, not cubies:
//     phase 1: corner twist (2187), edge flip (2048), slice-edge position (495)
//     phase 2: corner permutation (40320), UD-edge permutation (40320),
//              slice-edge permutation (24)
//   Each coordinate has a move table (built by applying the moves to a cubie
//   cube and reading the coordinate back), and each pair of coordinates has a
//   pruning table built by breadth-first search from the solved state, which
//   lower-bounds the moves still needed. The search is iterative deepening
//   depth-first search: for a total depth D it walks phase-1 paths, and at
//   every state inside H it runs a phase-2 search with the remaining depth.
//   The first depth D that yields a solution is the shortest two-phase
//   solution the search can prove (deeper depths are only tried when the
//   node budget cut a shallower one short).
//
//   Determinism: every budget is a node count. The program never reads the
//   clock, the environment (beyond the input/output directories the contract
//   names), or anything outside /bot, /input and /output, so two runs on the
//   same set write the same bytes.
//
//   Input:  /input/<id>/cube.txt — a 54-letter facelet string, Kociemba order
//           (faces U, R, F, D, L, B, nine facelets each, read row by row).
//   Output: /output/<id>/solution.txt — moves separated by spaces, half-turn
//           metric (U, U2, U' each count one move).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const SUFFIX = ['', '2', "'"];
const MOVE_NAME = [];
const MOVE_FACE = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) { MOVE_NAME.push(FACES[f] + SUFFIX[p]); MOVE_FACE.push(f); }
// Opposite face of each face: U<->D, R<->L, F<->B.
const OPP_FACE = [3, 4, 5, 0, 1, 2];
// Phase-2 moves: U, U2, U', D, D2, D', R2, F2, L2, B2 (move numbers).
const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
// Axis of each phase-2 move: 0 = U/D, 1 = R/L, 2 = F/B.
const P2_AXIS = [0, 0, 0, 0, 0, 0, 1, 2, 1, 2];

// ---------------------------------------------------------------------------
// Cubie model. A cube is { cp, co, ep, eo }: corner/edge permutation and
// orientation. Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB are 0..7;
// edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR are 0..11.
// The six face turns below are the kit's move definitions: for each face, the
// permutation of the cubies it cycles and the orientation each moved cubie
// gains. A move m is face*3 + power (0 = one quarter turn, 1 = half, 2 = the
// counter-quarter, i.e. three quarter turns).
// ---------------------------------------------------------------------------
const BCP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BCO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BEP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BEO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Applies one basic face turn (face 0..5) in place.
function turnFace(c, f) {
  const cp = BCP[f], co = BCO[f], ep = BEP[f], eo = BEO[f];
  const ncp = new Array(8), nco = new Array(8);
  for (let i = 0; i < 8; i++) {
    ncp[i] = c.cp[cp[i]];
    nco[i] = (c.co[cp[i]] + co[i]) % 3;
  }
  const nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 12; i++) {
    nep[i] = c.ep[ep[i]];
    neo[i] = (c.eo[ep[i]] + eo[i]) % 2;
  }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

// Applies move number m (face*3 + power) in place.
function applyMove(c, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(c, f);
}

function applyMoves(c, moves) {
  for (let i = 0; i < moves.length; i++) applyMove(c, moves[i]);
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Facelets. Facelet index = 9 * face (U=0, R=1, F=2, D=3, L=4, B=5) + position
// 0..8, read row by row as the face is seen from outside. Each corner lists
// its three facelets starting with the U/D one; each edge its two, starting
// with the U/D one for UD edges and the F/B one for slice edges.
// ---------------------------------------------------------------------------
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    let ori = 0;
    while (ori < 3 && s[fl[ori]] !== 'U' && s[fl[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col = s[fl[ori]] + s[fl[(ori + 1) % 3]] + s[fl[(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(col);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const a = s[fl[0]], b = s[fl[1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates. Twist/flip read orientation only; slice reads where the four
// slice edges (FR, FL, BL, BR = edge values 8..11) sit; the phase-2
// coordinates read the permutations of the corners, the eight UD edges and
// the four slice edges (factorial number system).
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 4; k++) {
    let v = 1;
    if (k < 0 || k > n) v = 0;
    else { for (let i = 0; i < k; i++) v = (v * (n - i)) / (i + 1); }
    BINOM[n][k] = v;
  }
}

function twistOf(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
// Co-lexicographic rank of the 4-subset of slots holding slice edges.
function sliceOf(ep) {
  let idx = 0, k = 0;
  for (let s = 0; s < 12; s++) {
    if (ep[s] >= 8) { idx += BINOM[s][k + 1]; k++; }
  }
  return idx;
}
function sliceUnrank(idx) {
  const pos = [];
  let k = 4;
  for (let s = 11; s >= 0 && k > 0; s--) {
    const v = BINOM[s][k];
    if (idx >= v) { idx -= v; pos.unshift(s); k--; }
  }
  return pos;
}
function permIndex(p, n) {
  return permIndexAt(p, 0, n);
}
// Factorial number system index of the permutation a[off .. off+n-1].
// (Only comparisons are used, so the values need not start at 0.)
function permIndexAt(a, off, n) {
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[off + j] < a[off + i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permUnrank(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    p.push(avail.splice(q, 1)[0]);
  }
  return p;
}
function cpIndex(cp) { return permIndexAt(cp, 0, 8); }
// Permutation of the eight UD edges (values 0..7) as they sit in slots 0..7.
function epIndex8(ep) { return permIndexAt(ep, 0, 8); }
// Permutation of the four slice edges (values 8..11) as they sit in slots 8..11.
function spIndex(ep) { return permIndexAt(ep, 8, 4); }

// Scratch cube and in-place move application for the hot path: rebuilding a
// cubie state from a phase-1 path must not allocate, or the hundreds of
// thousands of subgroup states the search visits would drown in garbage.
const SCRATCH = {
  cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12),
};
const TMP_CP = new Array(8), TMP_CO = new Array(8);
const TMP_EP = new Array(12), TMP_EO = new Array(12);
function turnFaceInPlace(c, f) {
  const cp = BCP[f], co = BCO[f], ep = BEP[f], eo = BEO[f];
  for (let i = 0; i < 8; i++) { TMP_CP[i] = c.cp[cp[i]]; TMP_CO[i] = (c.co[cp[i]] + co[i]) % 3; }
  for (let i = 0; i < 8; i++) { c.cp[i] = TMP_CP[i]; c.co[i] = TMP_CO[i]; }
  for (let i = 0; i < 12; i++) { TMP_EP[i] = c.ep[ep[i]]; TMP_EO[i] = (c.eo[ep[i]] + eo[i]) % 2; }
  for (let i = 0; i < 12; i++) { c.ep[i] = TMP_EP[i]; c.eo[i] = TMP_EO[i]; }
}
function applyMoveInPlace(c, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFaceInPlace(c, f);
}

// The slice coordinate of the solved cube: the four slice edges (FR, FL, BL,
// BR) sit in slots 8..11, whose co-lexicographic rank is 494. A state is in
// the phase-2 subgroup H exactly when twist = 0, flip = 0 and slice = 494.
const SLICE_SOLVED = 494;

// ---------------------------------------------------------------------------
// Move tables. Each is built by taking a representative cube for the
// coordinate value, applying the move, and reading the coordinate back.
// ---------------------------------------------------------------------------
function buildTwistMove() {
  const t = new Uint16Array(2187 * 18);
  for (let v = 0; v < 2187; v++) {
    const c = solvedCube();
    let x = v, sum = 0;
    for (let i = 0; i < 7; i++) { c.co[i] = x % 3; sum += c.co[i]; x = (x / 3) | 0; }
    c.co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      t[v * 18 + m] = twistOf(d.co);
    }
  }
  return t;
}
function buildFlipMove() {
  const t = new Uint16Array(2048 * 18);
  for (let v = 0; v < 2048; v++) {
    const c = solvedCube();
    let x = v, sum = 0;
    for (let i = 0; i < 11; i++) { c.eo[i] = x % 2; sum += c.eo[i]; x = (x / 2) | 0; }
    c.eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      t[v * 18 + m] = flipOf(d.eo);
    }
  }
  return t;
}
function buildSliceMove() {
  const t = new Uint16Array(495 * 18);
  for (let v = 0; v < 495; v++) {
    const c = solvedCube();
    const pos = sliceUnrank(v);
    const rest = [];
    for (let s = 0; s < 12; s++) if (pos.indexOf(s) < 0) rest.push(s);
    for (let k = 0; k < 4; k++) c.ep[pos[k]] = 8 + k;
    for (let k = 0; k < 8; k++) c.ep[rest[k]] = k;
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      t[v * 18 + m] = sliceOf(d.ep);
    }
  }
  return t;
}
function buildCpMove() {
  const t = new Uint16Array(40320 * 10);
  for (let v = 0; v < 40320; v++) {
    const c = solvedCube();
    c.cp = permUnrank(v, 8);
    for (let i = 0; i < 10; i++) {
      const d = cloneCube(c);
      applyMove(d, P2[i]);
      t[v * 10 + i] = cpIndex(d.cp);
    }
  }
  return t;
}
function buildEpMove() {
  const t = new Uint16Array(40320 * 10);
  for (let v = 0; v < 40320; v++) {
    const c = solvedCube();
    const p = permUnrank(v, 8);
    for (let i = 0; i < 8; i++) c.ep[i] = p[i];
    for (let i = 0; i < 10; i++) {
      const d = cloneCube(c);
      applyMove(d, P2[i]);
      t[v * 10 + i] = epIndex8(d.ep);
    }
  }
  return t;
}
function buildSpMove() {
  const t = new Uint16Array(24 * 10);
  for (let v = 0; v < 24; v++) {
    const c = solvedCube();
    const p = permUnrank(v, 4);
    for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
    for (let i = 0; i < 10; i++) {
      const d = cloneCube(c);
      applyMove(d, P2[i]);
      t[v * 10 + i] = spIndex(d.ep);
    }
  }
  return t;
}

// ---------------------------------------------------------------------------
// Pruning tables by breadth-first search from `start`, the solved state's
// coordinates for that pair. depth[x] is the exact distance of the coordinate
// pair x from solved (255 = unvisited); moves are reversible, so the distance
// from solved to x is the distance from x to solved, which is the lower bound
// the search needs.
// ---------------------------------------------------------------------------
function bfsPair(size, nMoves, step, start) {
  const depth = new Uint8Array(size);
  depth.fill(255);
  const queue = new Int32Array(size);
  depth[start] = 0;
  queue[0] = start;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = depth[s];
    for (let m = 0; m < nMoves; m++) {
      const ns = step(s, m);
      if (depth[ns] === 255) {
        depth[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return depth;
}

// Tables (built once at startup).
let TM, FM, SM, CPM, EPM, SPM; // move tables
let TF, ST, SF, SC, SE;         // pruning tables

function buildTables() {
  TM = buildTwistMove();
  FM = buildFlipMove();
  SM = buildSliceMove();
  CPM = buildCpMove();
  EPM = buildEpMove();
  SPM = buildSpMove();
  // (twist, flip): index twist*2048 + flip; solved state is (0, 0).
  TF = bfsPair(2187 * 2048, 18, (s, m) => TM[(s >> 11) * 18 + m] * 2048 + FM[(s & 2047) * 18 + m], 0);
  // (slice, twist): index slice*2187 + twist; solved state is (494, 0).
  ST = bfsPair(495 * 2187, 18, (s, m) => SM[((s / 2187) | 0) * 18 + m] * 2187 + TM[(s % 2187) * 18 + m], SLICE_SOLVED * 2187);
  // (slice, flip): index slice*2048 + flip; solved state is (494, 0).
  SF = bfsPair(495 * 2048, 18, (s, m) => SM[(s >> 11) * 18 + m] * 2048 + FM[(s & 2047) * 18 + m], SLICE_SOLVED * 2048);
  // (slice perm, corner perm): index sp*40320 + cp. Phase-2 moves only.
  SC = bfsPair(24 * 40320, 10, (s, m) => SPM[((s / 40320) | 0) * 10 + m] * 40320 + CPM[(s % 40320) * 10 + m], 0);
  // (slice perm, UD-edge perm): index sp*40320 + ep. Phase-2 moves only.
  SE = bfsPair(24 * 40320, 10, (s, m) => SPM[((s / 40320) | 0) * 10 + m] * 40320 + EPM[(s % 40320) * 10 + m], 0);
}

// ---------------------------------------------------------------------------
// Search. Node budgets are the only limits, so the run is deterministic.
//
//   The phase-1 depth is capped separately from the total depth: the
//   distance into H is at most ~9-11, so walking phase-1 paths deeper than
//   that only grows the tree. solveOne walks the cap upward from the
//   phase-1 lower bound; at every subgroup state the phase-1 walk reaches,
//   an iterative-deepening phase-2 search finds the shortest tail that beats
//   the best total so far (each subgroup state is tried once — the tail
//   depends on the state, not on the path that reached it). The loop stops
//   once a deeper phase-1 cap cannot beat the best total.
// ---------------------------------------------------------------------------
let nodes1 = 0, nodes2 = 0;
let budget1 = 0, budget2 = 0;
let attemptCap2 = 0;
let stopped = false; // a per-cube node budget ran out: stop everything
let cut = false;     // the current phase-2 attempt hit its own node cap
let best = null;     // best move list found for the current cube
let bestLen = 25;
let seenH = null;    // subgroup states already given a conclusive phase-2 try
let triedH = 0;

// Phase-2 depth-first search inside H. cp/ep/sp are the phase-2 coordinates,
// limit is the depth allowed, path holds indices into P2.
function dfs2(cp, ep, sp, depth, limit, prevAxis, path) {
  if (stopped || cut) return false;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  const a = SC[sp * 40320 + cp], b = SE[sp * 40320 + ep];
  const pr = a > b ? a : b;
  if (pr > limit - depth) return false;
  if (depth === limit) return false;
  if (++nodes2 > budget2) { stopped = true; return false; }
  if (nodes2 > attemptCap2) { cut = true; return false; }
  for (let i = 0; i < 10; i++) {
    const ax = P2_AXIS[i];
    if (ax === prevAxis) continue;
    path.push(i);
    if (dfs2(CPM[cp * 10 + i], EPM[ep * 10 + i], SPM[sp * 10 + i], depth + 1, limit, ax, path)) return true;
    path.pop();
    if (stopped || cut) return false;
  }
  return false;
}

// Shortest phase-2 tail for a subgroup state within `limit` moves, as P2
// indices, or null when none exists (or the attempt was cut short by its
// node cap — then the caller may retry the state later).
function phase2(cp, ep, sp, limit) {
  if (limit < 0) return null;
  const a = SC[sp * 40320 + cp], b = SE[sp * 40320 + ep];
  const pr = a > b ? a : b;
  if (pr > limit) return null;
  for (let L = pr; L <= limit; L++) {
    cut = false;
    attemptCap2 = nodes2 + 300000;
    const path = [];
    if (dfs2(cp, ep, sp, 0, L, -1, path)) return path;
    if (stopped || cut) return null;
  }
  return null;
}

// Phase-1 depth-first search, capped at depth `cap`. At every subgroup state
// it reaches, a phase-2 search runs with the depth the best total so far
// leaves. `start` is the scrambled cube (for rebuilding the cubie state at
// subgroup states).
function dfs1(t, f, s, depth, cap, prevFace, path, start) {
  if (stopped) return;
  if (t === 0 && f === 0 && s === SLICE_SOLVED) {
    // Rebuild the cubie state from the phase-1 path, reusing scratch arrays.
    for (let i = 0; i < 8; i++) { SCRATCH.cp[i] = start.cp[i]; SCRATCH.co[i] = start.co[i]; }
    for (let i = 0; i < 12; i++) { SCRATCH.ep[i] = start.ep[i]; SCRATCH.eo[i] = start.eo[i]; }
    for (let i = 0; i < depth; i++) applyMoveInPlace(SCRATCH, path[i]);
    const cp = cpIndex(SCRATCH.cp), ep = epIndex8(SCRATCH.ep), sp = spIndex(SCRATCH.ep);
    const key = (sp * 40320 + cp) * 40320 + ep;
    if (!seenH.has(key)) {
      triedH++;
      const limit = bestLen - 1 - depth < 24 - depth ? bestLen - 1 - depth : 24 - depth;
      const tail = phase2(cp, ep, sp, limit);
      if (tail !== null) {
        seenH.add(key);
        best = path.slice(0, depth);
        for (let i = 0; i < tail.length; i++) best.push(P2[tail[i]]);
        bestLen = best.length;
      } else if (!cut && !stopped) {
        seenH.add(key); // conclusive: no shorter tail from this state
      }
      if (stopped) return;
    }
  }
  const a = TF[t * 2048 + f], b = ST[s * 2187 + t], cc = SF[s * 2048 + f];
  const pr = a > b ? (a > cc ? a : cc) : (b > cc ? b : cc);
  if (pr > cap - depth) return;
  if (depth === cap) return;
  if (++nodes1 > budget1) { stopped = true; return; }
  for (let m = 0; m < 18; m++) {
    const face = MOVE_FACE[m];
    if (face === prevFace) continue;
    // Opposite faces commute (U/D, R/L, F/B move disjoint cubies), so a pair
    // in the "wrong" order duplicates the same state as the swapped pair:
    // only the canonical order is explored.
    if (OPP_FACE[face] === prevFace && face < prevFace) continue;
    path[depth] = m;
    dfs1(TM[t * 18 + m], FM[f * 18 + m], SM[s * 18 + m], depth + 1, cap, face, path, start);
    if (stopped) return;
  }
}

// Solves one cube; returns a move list, or null when the budgets ran out.
function solveOne(cube) {
  const t0 = twistOf(cube.co), f0 = flipOf(cube.eo), s0 = sliceOf(cube.ep);
  if (t0 === 0 && f0 === 0 && s0 === SLICE_SOLVED && isSolved(cube)) return [];
  const a = TF[t0 * 2048 + f0], b = ST[s0 * 2187 + t0], cc = SF[s0 * 2048 + f0];
  const lb1 = a > b ? (a > cc ? a : cc) : (b > cc ? b : cc);
  nodes1 = 0; nodes2 = 0; stopped = false; cut = false;
  best = null; bestLen = 25;
  seenH = new Set(); triedH = 0;
  budget1 = 1500000;
  budget2 = 600000;
  for (let cap = lb1; cap <= 13; cap++) {
    dfs1(t0, f0, s0, 0, cap, -1, [], cube);
    if (stopped) break;
    if (bestLen <= cap + 1) break; // a deeper phase-1 cap cannot beat best
  }
  if (best === null) {
    // Safety net: the budgets ran out before any solution was found. Retry
    // from the start with a fresh, small budget — the first solution of a
    // two-phase search is normally found within a few ten-thousand nodes.
    nodes1 = 0; nodes2 = 0; stopped = false; cut = false;
    bestLen = 25;
    seenH = new Set(); triedH = 0;
    budget1 = 500000;
    budget2 = 500000;
    for (let cap = lb1; cap <= 10; cap++) {
      dfs1(t0, f0, s0, 0, cap, -1, [], cube);
      if (best !== null || stopped) break;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildTables();
  for (const id of readdirSync(I).sort()) {
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(text);
    if (cube === null) throw new Error(id + '/cube.txt names no cube');
    const moves = solveOne(cube) ?? [];
    const check = cloneCube(cube);
    applyMoves(check, moves);
    if (!isSolved(check)) throw new Error(id + ': internal error, solution does not solve the cube');
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAME[m]).join(' ') + '\n');
    process.stderr.write(id + ': ' + moves.length + ' moves, nodes1=' + nodes1 + ' nodes2=' + nodes2 + ' Hstates=' + triedH + '\n');
  }
}

main();
