// Poseidon2b over GF(2^128) in Parano1d's tower basis. Matches noid_poseidon2b.
// A field element is four uint32 words, least significant first.

// Products of single bytes, by logarithm. LOG of zero points into the part of EXP that stays zero.
const EXP = new Uint8Array(1025);
const LOG = new Uint16Array(256).fill(512);

for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); // multiply by the generator 3
  x &= 0xff;
}

const mul8 = (a, b) => EXP[LOG[a] + LOG[b]];
const TOP8 = Uint8Array.from({ length: 256 }, (_, a) => mul8(a, 0x20));

function mul16(a, b) {
  const a0 = a & 255;
  const a1 = a >>> 8;
  const b0 = b & 255;
  const b1 = b >>> 8;

  const v0 = mul8(a0, b0);
  return ((v0 ^ mul8(a0 ^ a1, b0 ^ b1)) << 8) | (v0 ^ TOP8[mul8(a1, b1)]);
}

/** What `f` does to each of the four bytes of a word. Enough for everything that is linear: constant factors and squares. */
function table(f) {
  const t = new Uint32Array(1024);
  for (let i = 0; i < 1024; i++) t[i] = f(((i & 255) << (8 * (i >> 8))) >>> 0);
  return t;
}
const look = (t, a) => t[a & 255] ^ t[256 | ((a >>> 8) & 255)] ^ t[512 | ((a >>> 16) & 255)] ^ t[768 | (a >>> 24)];

const TOP16 = table((a) => mul16(a & 65535, 0x2000)); // only the lower half is used

function mul32(a, b) {
  const a0 = a & 65535;
  const a1 = a >>> 16;
  const b0 = b & 65535;
  const b1 = b >>> 16;

  const v0 = mul16(a0, b0);
  const v1 = mul16(a1, b1);
  return ((v0 ^ mul16(a0 ^ a1, b0 ^ b1)) << 16) | (v0 ^ TOP16[v1 & 255] ^ TOP16[256 | (v1 >>> 8)]);
}

const TOP32 = table((a) => mul32(a, 0x20000000));
const SQUARE = table((a) => mul32(a, a));

/** out = a * b. `out` may be one of them. */
function mul(out, a, b) {
  const [a0, a1, a2, a3] = [a[0], a[1], a[2], a[3]];
  const [b0, b1, b2, b3] = [b[0], b[1], b[2], b[3]];

  // Three products of 64 bits: the lower halves, the upper halves, and the sums of both.
  const l = mul32(a0, b0);
  const low0 = l ^ look(TOP32, mul32(a1, b1));
  const low1 = l ^ mul32(a0 ^ a1, b0 ^ b1);
  const u = mul32(a2, b2);
  const up0 = u ^ look(TOP32, mul32(a3, b3));
  const up1 = u ^ mul32(a2 ^ a3, b2 ^ b3);
  const [c0, c1, d0, d1] = [a0 ^ a2, a1 ^ a3, b0 ^ b2, b1 ^ b3];
  const m = mul32(c0, d0);
  const mid0 = m ^ look(TOP32, mul32(c1, d1));
  const mid1 = m ^ mul32(c0 ^ c1, d0 ^ d1);

  reduce(out, low0, low1, up0, up1, mid0, mid1);
}

/** The upper half comes back into the lower one, multiplied by the constant of the field. */
function reduce(out, low0, low1, up0, up1, mid0, mid1) {
  const t = look(TOP32, up1);
  out[0] = low0 ^ look(TOP32, t);
  out[1] = low1 ^ look(TOP32, up0) ^ t;
  out[2] = low0 ^ mid0;
  out[3] = low1 ^ mid1;
}

/** out = a * a. In this field a square needs no real multiplication. */
function square(out, a) {
  const [s0, s1, s2, s3] = [look(SQUARE, a[0]), look(SQUARE, a[1]), look(SQUARE, a[2]), look(SQUARE, a[3])];
  const [low0, low1] = [s0 ^ look(TOP32, s1), s1];
  const [up0, up1] = [s2 ^ look(TOP32, s3), s3];
  reduce(out, low0, low1, up0, up1, low0 ^ up0, low1 ^ up1);
}

const RC = [
  '010377662172233265750223152614103720124100257204155127310137161662',
  '330671127375717361755571651263544632304106176716414043403007323502',
  '605325656727641063262153177671144462540314161677627333026400031415',
  '711512275055146524010464373240163326346323511245560556412157131222',
].map((row) => Array.from(row, Number));
const FULL = [
  [5, 7, 1, 3],
  [4, 6, 1, 1],
  [1, 3, 5, 7],
  [1, 1, 4, 6],
];
const PARTIAL = [
  [0x20, 1, 1, 1],
  [1, 0x2000, 1, 1],
  [1, 1, 0x200, 1],
  [1, 1, 1, 0x800],
];
// Small constants live in GF(2^32), so they scale each word independently.
const SCALE = new Map(
  [...new Set([FULL, PARTIAL].flat(2))].map((c) => [c, c === 1 ? null : table((a) => mul32(a, c))]),
);
const [FULL_TABLES, PARTIAL_TABLES] = [FULL, PARTIAL].map((m) => m.map((row) => row.map((c) => SCALE.get(c))));

function mix(state, matrix) {
  for (let k = 0; k < 4; k++) {
    const [a, b, c, d] = [state[0][k], state[1][k], state[2][k], state[3][k]];
    for (let i = 0; i < 4; i++) {
      const [p, q, r, s] = matrix[i];
      state[i][k] = (p ? look(p, a) : a) ^ (q ? look(q, b) : b) ^ (r ? look(r, c) : c) ^ (s ? look(s, d) : d);
    }
  }
}

const [x2, x4] = [new Uint32Array(4), new Uint32Array(4)];

/** x = x to the power of 7 */
function sbox(x) {
  square(x2, x);
  square(x4, x2);
  mul(x, x, x2);
  mul(x, x, x4);
}

function permute(state) {
  mix(state, FULL_TABLES);
  for (let r = 0; r < 66; r++) {
    const full = r < 4 || r >= 62;
    for (let i = 0; i < (full ? 4 : 1); i++) {
      state[i][0] ^= RC[i][r];
      sbox(state[i]);
    }
    mix(state, full ? FULL_TABLES : PARTIAL_TABLES);
  }
}

/** Hash 32-byte blocks under an 8-character domain tag; no padding (fixed lengths only). */
export function hashBlocks(tag, bytes) {
  if (tag.length !== 8 || bytes.length === 0 || bytes.length % 32) throw new Error('bad hash input');
  const t = new TextEncoder().encode(tag);
  const view = new DataView(t.buffer);

  const hi = view.getUint32(0);
  const lo = view.getUint32(4);

  const state = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, lo, hi],
    [lo, hi, 0, 0],
  ].map((words) => Uint32Array.from(words));
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let at = 0; at < bytes.length; at += 32) {
    for (let i = 0; i < 8; i++) state[i >> 2][i & 3] ^= data.getUint32(at + i * 4, true);
    permute(state);
  }

  const out = new Uint8Array(32);
  const w = new DataView(out.buffer);

  for (let i = 0; i < 8; i++) w.setUint32(i * 4, state[i >> 2][i & 3], true);
  return out;
}
