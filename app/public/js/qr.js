// A small QR code maker (byte mode, low error correction, versions 1 to 25).
const ECC = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26];
const BLOCKS = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12];

/** Where the small squares sit in version `v`. */
function align(v) {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2;
  const step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
  return Array.from({ length: n }, (_, i) => (i ? v * 4 + 10 - (n - 1 - i) * step : 6));
}

/** How many bytes version `v` holds, with error correction. */
const TOTAL = ECC.map((_, v) => {
  if (!v) return 0;
  const n = align(v).length;
  return (((16 * v + 128) * v + 64 - (n ? (25 * n - 10) * n - 55 : 0) - (v >= 7 ? 36 : 0)) / 8) | 0;
});

const lengthBits = (v) => (v < 10 ? 8 : 16);

const EXP = [];
const LOG = [];

for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}

const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function remainder(data, n) {
  let g = [1];
  for (let i = 0; i < n; i++) g = [...g, 0].map((c, k) => c ^ mul(g[k - 1] ?? 0, EXP[i]));
  const r = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = r[i];
    if (f)
      g.forEach((c, k) => {
        r[i + k] ^= mul(c, f);
      });
  }
  return r.slice(data.length);
}

const bch = (value, poly, bits) => {
  let r = value << bits;
  for (let i = 14 + bits; i >= bits; i--) if ((r >> i) & 1) r ^= poly << (i - bits);
  return (value << bits) | r;
};
const MASKS = [
  (x, y) => (x + y) % 2,
  (x, y) => y % 2,
  (x) => x % 3,
  (x, y) => (x + y) % 3,
  (x, y) => ((y >> 1) + Math.floor(x / 3)) % 2,
  (x, y) => ((x * y) % 2) + ((x * y) % 3),
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2,
];

/** Rows of true/false, dark is true. Takes text or bytes. Bytes look random, so the best of the eight masks is not searched for. */
export function qr(content) {
  const text = typeof content === 'string';
  const bytes = text ? [...new TextEncoder().encode(content)] : content;
  const v = TOTAL.findIndex((t, i) => i && (t - ECC[i] * BLOCKS[i]) * 8 >= bytes.length * 8 + 4 + lengthBits(i));

  if (v < 1) throw new Error('Too long for a QR code.');

  const room = TOTAL[v] - ECC[v] * BLOCKS[v];
  const bits = [0, 1, 0, 0];

  const push = (n, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((n >> i) & 1);
  };

  push(bytes.length, lengthBits(v));
  for (const b of bytes) push(b, 8);
  for (let i = 0; i < 4 && bits.length < room * 8; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let p = 0; data.length < room; p ^= 1) data.push(p ? 17 : 236);

  // The last blocks are one byte longer if it does not come out even.
  const n = BLOCKS[v];
  const size = Math.floor(room / n);
  const even = n - (room % n);
  const parts = Array.from({ length: n }, (_, i) => {
    const from = i * size + Math.max(0, i - even);
    return data.slice(from, from + size + (i >= even ? 1 : 0));
  });
  const ecc = parts.map((p) => remainder(p, ECC[v]));

  const stream = [];
  for (let i = 0; i <= size; i++) for (const p of parts) if (i < p.length) stream.push(p[i]);
  for (let i = 0; i < ECC[v]; i++) for (const e of ecc) stream.push(e[i]);

  const w = 17 + 4 * v;
  const grid = Array.from({ length: w }, () => Array(w).fill(null));

  const set = (x, y, on) => {
    if (x >= 0 && y >= 0 && x < w && y < w) grid[y][x] = !!on;
  };

  for (const [cx, cy] of [
    [3, 3],
    [w - 4, 3],
    [3, w - 4],
  ])
    for (let y = -4; y <= 4; y++)
      for (let x = -4; x <= 4; x++) {
        const d = Math.max(Math.abs(x), Math.abs(y));
        set(cx + x, cy + y, d !== 2 && d !== 4);
      }
  for (const cx of align(v))
    for (const cy of align(v))
      if (grid[cy][cx] === null)
        for (let y = -2; y <= 2; y++)
          for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
  for (let i = 8; i < w - 8; i++) {
    if (grid[6][i] === null) set(i, 6, i % 2 === 0);
    if (grid[i][6] === null) set(6, i, i % 2 === 0);
  }
  if (v >= 7) {
    const info = ((x) => {
      let r = x;
      for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >> 11) * 0x1f25);
      return (x << 12) | r;
    })(v);

    for (let i = 0; i < 18; i++) {
      const a = w - 11 + (i % 3);
      const b = Math.floor(i / 3);
      const on = (info >> i) & 1;

      set(a, b, on);
      set(b, a, on);
    }
  }

  const format = (g, mask) => {
    const f = bch((1 << 3) | mask, 0x537, 10) ^ 0x5412;
    const at = (i) => (f >> i) & 1;

    const put = (x, y, on) => {
      g[y][x] = !!on;
    };

    for (let i = 0; i <= 5; i++) put(8, i, at(i));
    put(8, 7, at(6));
    put(8, 8, at(7));
    put(7, 8, at(8));
    for (let i = 9; i < 15; i++) put(14 - i, 8, at(i));
    for (let i = 0; i < 8; i++) put(w - 1 - i, 8, at(i));
    for (let i = 8; i < 15; i++) put(8, w - 15 + i, at(i));
    put(8, w - 8, 1);
  };

  format(grid, 0);

  const free = grid.map((r) => r.map((c) => c === null));
  const flat = stream.flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >> i) & 1));

  let k = 0;
  for (let right = w - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let s = 0; s < w; s++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? w - 1 - s : s;

        if (free[y][x]) grid[y][x] = !!flat[k++];
      }
  }

  const score = (g) => {
    let p = 0;

    const run = (line) => {
      let c = 1;
      for (let i = 1; i <= w; i++) {
        if (i < w && line[i] === line[i - 1]) c++;
        else {
          if (c >= 5) p += c - 2;
          c = 1;
        }
      }
      const s = line.map((b) => (b ? 1 : 0)).join('');
      p += 40 * ((s.match(/(?=10111010000)/g)?.length ?? 0) + (s.match(/(?=00001011101)/g)?.length ?? 0));
    };

    for (let i = 0; i < w; i++) {
      run(g[i]);
      run(g.map((r) => r[i]));
    }
    for (let y = 1; y < w; y++)
      for (let x = 1; x < w; x++)
        if (g[y][x] === g[y - 1][x] && g[y][x] === g[y][x - 1] && g[y][x] === g[y - 1][x - 1]) p += 3;
    return p + 10 * Math.floor(Math.abs((g.flat().filter(Boolean).length / w / w) * 100 - 50) / 5);
  };

  const masked = (i) => {
    const m = MASKS[i];
    const g = grid.map((r, y) => r.map((c, x) => (free[y][x] ? c !== (m(x, y) === 0) : c)));
    format(g, i);
    return g;
  };
  if (!text) return masked(0);
  return MASKS.map((_, i) => [score(masked(i)), masked(i)]).sort((a, b) => a[0] - b[0])[0][1];
}
