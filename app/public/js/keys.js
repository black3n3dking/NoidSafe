// The wallet key: 32 random bytes, written down as 24 words and stored encrypted with a password.
import { readLink } from './links.js';
import { badPassword } from './password.js';
import { WORDS } from './words.js';

/* Guessing a password means doing this much work for every try. Argon2id also needs this much memory each time, which graphics cards, the
   usual tool for guessing, have too little of. */
const MEMORY = 65_536; // KiB
const PASSES = 2;

const b64 = (b) => btoa(String.fromCharCode(...b));
const un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const toHexKey = (key) => Array.from(key, (b) => b.toString(16).padStart(2, '0')).join('');

export const newKey = () => crypto.getRandomValues(new Uint8Array(32));

async function checksum(key) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', key))[0];
}

/** Standard BIP-39 words for the key itself. */
export async function toWords(key) {
  const bits = [...key, await checksum(key)].map((b) => b.toString(2).padStart(8, '0')).join('');
  return Array.from({ length: 24 }, (_, i) => WORDS[parseInt(bits.slice(i * 11, i * 11 + 11), 2)]);
}

/** Accepts the 24 words, or the 64-character key the official Parano1d wallet exports. */
export async function readBackup(text) {
  const s = String(text).trim().toLowerCase();
  if (/^[0-9a-f]{64}$/.test(s)) return Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16));
  const words = s.split(/[\s,]+/).filter(Boolean);
  if (words.length !== 24) throw new Error(`Enter all 24 words. You have ${words.length}.`);

  const at = words.map((w) => WORDS.indexOf(w));
  const wrong = at.indexOf(-1);

  if (wrong >= 0)
    throw new Error(`Word ${wrong + 1}, "${words[wrong].slice(0, 20)}", is not in the word list. Check the spelling.`);
  const bits = at.map((i) => i.toString(2).padStart(11, '0')).join('');
  const key = Uint8Array.from({ length: 32 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2));
  if (parseInt(bits.slice(256), 2) !== (await checksum(key)))
    throw new Error('These words do not belong together. Check their order.');
  return key;
}

/* A backup of everything that is not in the 24 words: which safes, accounts and contacts. Only the same 24 words can open it. */
const BACKUP = 'noidsafebackup1:';

async function backupKey(key) {
  const base = await crypto.subtle.importKey('raw', key, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('NoidSafe backup 1') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export const isSafesBackup = (text) => readLink(text).startsWith(BACKUP);
export async function sealBackup(key, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const box = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      await backupKey(key),
      new TextEncoder().encode(JSON.stringify(data)),
    ),
  );

  let s = '';
  for (const b of [...iv, ...box]) s += String.fromCharCode(b);
  return BACKUP + btoa(s);
}

export async function openBackup(key, text) {
  let bytes;
  try {
    bytes = un64(readLink(text).slice(BACKUP.length).replace(/\s+/g, ''));
  } catch {
    throw new Error('This backup is damaged or incomplete. Copy it again.');
  }
  try {
    return JSON.parse(
      new TextDecoder().decode(
        await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await backupKey(key), bytes.slice(12)),
      ),
    );
  } catch {
    throw new Error('This backup is incomplete, or it belongs to a wallet with other words.');
  }
}

/** Turns a password into the key that locks the wallet key. `stretch` is the slow step, in the wallet core. */
async function wrapKey(vault, password, stretch) {
  const secret = new TextEncoder().encode(password.normalize('NFKC'));
  const salt = un64(vault.salt);

  if (vault.v === 2) {
    const raw = await stretch(secret, salt, vault.memory, vault.passes);
    try {
      return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    } finally {
      raw.fill(0);
    }
  }

  // Wallets from before version 2.5.0
  const base = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: vault.rounds },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function seal(key, password, stretch) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const vault = {
    v: 2,
    kdf: 'argon2id',
    memory: MEMORY,
    passes: PASSES,
    salt: b64(crypto.getRandomValues(new Uint8Array(16))),
    iv: b64(iv),
  };
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await wrapKey(vault, password, stretch), key);
  return { ...vault, box: b64(new Uint8Array(box)) };
}

export async function lockKey(key, password, stretch) {
  const bad = badPassword(password);
  if (bad) throw new Error(bad);
  return seal(key, password, stretch);
}

export async function unlockKey(vault, password, stretch) {
  const wrap = await wrapKey(vault, password, stretch); // fails for want of memory, never for a wrong password
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(vault.iv) }, wrap, un64(vault.box)));
  } catch {
    throw new Error('That password is not right.');
  }
}

/** The same key and password, locked the present way. Null if it is already. The new one is opened once before anybody relies on it. */
export async function renewed(vault, key, password, stretch) {
  if (vault.v !== 1) return null;
  const next = await seal(key, password, stretch);
  const again = await unlockKey(next, password, stretch);
  const same = again.length === key.length && again.every((b, i) => b === key[i]);
  again.fill(0);
  if (!same) throw new Error('The new lock does not fit.');
  return next;
}
