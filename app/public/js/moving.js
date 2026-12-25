// A signed payment is about 90 KB, too much for one QR code. So the payer's screen shows it as a series of codes, and the other
// device collects them with its camera. First come the pieces themselves, then endless mixtures of them. Any codes will do, in any
// order: once as many different ones were seen as there are pieces, the payment is whole again.
const MARK = [0x4e, 0x50, 0x01]; // NP, version 1
const HEAD = 12; // the mark, 4 bytes checksum, 3 bytes length, 2 bytes number
const PIECE = 355; // fills a code of version 12. Denser ones hold more, but cameras often miss them
const MOST = 400_000; // bytes, far more than a payment needs
const LEAST = 300; // bytes in one piece. Very many tiny ones would keep the device busy for long

function checksum(bytes) {
  let sum = 0x811c9dc5;
  for (const b of bytes) sum = Math.imul(sum ^ b, 0x01000193);
  return sum >>> 0;
}

/** Which pieces are mixed in code number `n`. Both devices work it out alike. */
function mixture(n, count) {
  const parts = new Uint8Array(count);
  if (n < count) {
    parts[n] = 1;
    return parts;
  }
  for (let i = 0; i < count; i++) {
    let x = Math.imul(n * 65536 + i + 1, 0x9e3779b1);
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    parts[i] = (x >>> 15) & 1;
  }
  return parts;
}

const mix = (into, from) => {
  for (let i = 0; i < from.length; i++) into[i] ^= from[i];
};

/** The bytes of code number 0, 1, 2 and so on. */
export function movingCode(bytes) {
  const count = Math.ceil(bytes.length / PIECE);
  const pieces = Array.from({ length: count }, (_, i) => bytes.subarray(i * PIECE, (i + 1) * PIECE));
  const sum = checksum(bytes);

  return (n) => {
    const code = new Uint8Array(HEAD + PIECE);
    code.set(MARK);
    const head = new DataView(code.buffer);
    head.setUint32(3, sum);
    head.setUint8(7, bytes.length >> 16);
    head.setUint16(8, bytes.length & 0xffff);
    head.setUint16(10, n & 0xffff);
    mixture(n & 0xffff, count).forEach((on, i) => on && mix(code.subarray(HEAD), pieces[i]));
    return code;
  };
}

/** Collects such codes. `add` says how much is there, from 0 to 1, or null if this is not one of them. `whole` has the result. */
export function collector() {
  let now = null;

  const start = (key, length, size) => {
    const count = Math.ceil(length / size);
    now = { key, length, size, count, rows: Array(count).fill(null), found: 0, seen: new Set() };
  };

  /** Takes out what is known already. What is left is new, or nothing. */
  function keep(row) {
    for (let i = 0; i < now.count; i++) {
      if (!row[i]) continue;
      if (now.rows[i]) mix(row, now.rows[i]);
      else {
        now.rows[i] = row;
        now.found++;
        return;
      }
    }
  }

  function solve() {
    for (let i = now.count - 1; i >= 0; i--)
      for (let k = 0; k < i; k++) if (now.rows[k][i]) mix(now.rows[k], now.rows[i]);
    const bytes = new Uint8Array(now.count * now.size);
    now.rows.forEach((row, i) => bytes.set(row.subarray(now.count), i * now.size));
    return bytes.slice(0, now.length);
  }

  return {
    whole: null,
    add(code) {
      if (!code || code.length < HEAD + LEAST || MARK.some((b, i) => code[i] !== b)) return null;
      const head = new DataView(Uint8Array.from(code).buffer);
      const length = head.getUint8(7) * 65536 + head.getUint16(8);
      const size = code.length - HEAD;
      if (!length || length > MOST) return null;

      const key = `${head.getUint32(3)} ${length} ${size}`;
      if (now?.key !== key) start(key, length, size); // another payment
      const n = head.getUint16(10);
      if (!now.seen.has(n)) {
        now.seen.add(n);
        const row = new Uint8Array(now.count + size);
        row.set(mixture(n, now.count));
        row.set(code.slice(HEAD), now.count);
        keep(row);
      }

      if (now.found === now.count) {
        const bytes = solve();
        if (checksum(bytes) === head.getUint32(3)) this.whole = bytes;
        else now = null; // one was misread: from the beginning
      }
      return now ? now.found / now.count : 0;
    },
  };
}
