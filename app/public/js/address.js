// Parano1d addresses: bech32m with prefix "o" over 32 bytes.
const CHARS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const PREFIX = [3, 0, 15]; // expanded "o"

function polymod(values) {
  let c = 1;
  for (const v of values) {
    const top = c >>> 25;
    c = ((c & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) c ^= GEN[i];
  }
  return c >>> 0;
}

function regroup(data, from, to, pad) {
  let acc = 0;
  let bits = 0;
  const out = [];
  for (const v of data) {
    acc = ((acc << from) | v) & 0xfff;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >>> bits) & ((1 << to) - 1));
    }
  }
  if (pad) {
    if (bits) out.push((acc << (to - bits)) & ((1 << to) - 1));
  } else if (bits >= from || (acc << (to - bits)) & ((1 << to) - 1)) return null;
  return out;
}

export function encodeAddress(bytes) {
  const data = regroup(bytes, 8, 5, true);
  const sum = polymod([...PREFIX, ...data, 0, 0, 0, 0, 0, 0]) ^ 0x2bc830a3;
  for (let i = 0; i < 6; i++) data.push((sum >>> (5 * (5 - i))) & 31);
  return 'o1' + data.map((v) => CHARS[v]).join('');
}

export function decodeAddress(text) {
  const s = String(text).trim();
  if (!/^o1[a-z0-9]{58}$/.test(s)) throw new Error('A Parano1d address starts with o1 and has 60 characters.');
  const data = [...s.slice(2)].map((c) => CHARS.indexOf(c));
  if (data.includes(-1) || polymod([...PREFIX, ...data]) !== 0x2bc830a3)
    throw new Error('This address has a typing mistake in it.');
  const bytes = regroup(data.slice(0, -6), 5, 8, false);
  if (!bytes || bytes.length !== 32) throw new Error('This address has a typing mistake in it.');
  return Uint8Array.from(bytes);
}

export function isAddress(text) {
  try {
    decodeAddress(text);
    return true;
  } catch {
    return false;
  }
}
