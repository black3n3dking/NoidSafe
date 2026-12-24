// Poseidon2b over GF(2^128) in Parano1d's tower basis. Matches noid_poseidon2b.
// A field element is four uint32 words, least significant first.

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);

for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); // multiply by the generator 3
  x &= 0xff;
}

const mul8 = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function mul16(a, b) {
  const a0 = a & 255;
  const a1 = a >>> 8;
  const b0 = b & 255;
  const b1 = b >>> 8;

  const v0 = mul8(a0, b0);
  return ((v0 ^ mul8(a0 ^ a1, b0 ^ b1)) << 8) | (v0 ^ mul8(mul8(a1, b1), 0x20));
}

function mul32(a, b) {
  const a0 = a & 65535;
  const a1 = a >>> 16;
  const b0 = b & 65535;
  const b1 = b >>> 16;

  const v0 = mul16(a0, b0);
  return (((v0 ^ mul16(a0 ^ a1, b0 ^ b1)) << 16) | (v0 ^ mul16(mul16(a1, b1), 0x2000))) >>> 0;
}

function mul64(a0, a1, b0, b1) {
  const v0 = mul32(a0, b0);
  return [(v0 ^ mul32(mul32(a1, b1), 0x20000000)) >>> 0, (v0 ^ mul32(a0 ^ a1, b0 ^ b1)) >>> 0];
}

function mul(a, b) {
  const v0 = mul64(a[0], a[1], b[0], b[1]);
  const v1 = mul64(a[2], a[3], b[2], b[3]);
  const vs = mul64(a[0] ^ a[2], a[1] ^ a[3], b[0] ^ b[2], b[1] ^ b[3]);
  const t = mul64(v1[0], v1[1], 0, 0x20000000);
  return [(v0[0] ^ t[0]) >>> 0, (v0[1] ^ t[1]) >>> 0, (v0[0] ^ vs[0]) >>> 0, (v0[1] ^ vs[1]) >>> 0];
}

// Small constants live in GF(2^32), so they scale each word independently.
const scale = (a, c) => (c === 1 ? a : a.map((w) => mul32(w, c)));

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

function mix(state, matrix) {
  return matrix.map((row) => {
    const out = [0, 0, 0, 0];
    row.forEach((c, j) =>
      scale(state[j], c).forEach((w, k) => {
        out[k] = (out[k] ^ w) >>> 0;
      }),
    );
    return out;
  });
}

function sbox(x) {
  const x2 = mul(x, x);
  return mul(mul(x, x2), mul(x2, x2));
}

function permute(state) {
  state = mix(state, FULL);
  for (let r = 0; r < 66; r++) {
    const full = r < 4 || r >= 62;
    for (let i = 0; i < (full ? 4 : 1); i++) {
      state[i][0] = (state[i][0] ^ RC[i][r]) >>> 0;
      state[i] = sbox(state[i]);
    }
    state = mix(state, full ? FULL : PARTIAL);
  }
  return state;
}

/** Hash 32-byte blocks under an 8-character domain tag; no padding (fixed lengths only). */
export function hashBlocks(tag, bytes) {
  if (tag.length !== 8 || bytes.length === 0 || bytes.length % 32) throw new Error('bad hash input');
  const t = new TextEncoder().encode(tag);
  const view = new DataView(t.buffer);

  const hi = view.getUint32(0);
  const lo = view.getUint32(4);

  let state = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, lo, hi],
    [lo, hi, 0, 0],
  ];
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let at = 0; at < bytes.length; at += 32) {
    for (let i = 0; i < 8; i++) state[i >> 2][i & 3] = (state[i >> 2][i & 3] ^ data.getUint32(at + i * 4, true)) >>> 0;
    state = permute(state);
  }

  const out = new Uint8Array(32);
  const w = new DataView(out.buffer);

  for (let i = 0; i < 8; i++) w.setUint32(i * 4, state[i >> 2][i & 3], true);
  return out;
}
