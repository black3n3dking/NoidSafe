// The wallet key: 32 random bytes, written down as 24 words and stored encrypted with a password.
import { WORDS } from './words.js';

const ROUNDS = 600_000;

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

export const isSafesBackup = (text) => String(text).trim().startsWith(BACKUP);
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
    bytes = un64(String(text).trim().slice(BACKUP.length).replace(/\s+/g, ''));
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

async function wrapKey(password, salt, rounds) {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Why a password is too easy to guess, or null. Whoever copies this device's files can try passwords for as long as they like. */
const COMMON_WORDS =
  'p[a@]ss?w[o0]r[dt] qwert[yz] azerty letmein welcome iloveyou admin administrator monkey dragon ' +
  'football baseball sunshine princess superman batman master shadow michael jesus ' +
  'blessed kenya nairobi bitcoin crypto wallet noid noidsafe parano1d parano[i1]d ' +
  'abc asdf asdfghjkl zxcvbnm qazwsx trustno secret changeme login hello ' +
  'test family mylove lovely money jordan charlie liverpool arsenal chelsea ' +
  'manchester';

const COMMON = new RegExp(`^(${COMMON_WORDS.split(' ').join('|')})+[\\W_\\d]*$`, 'i');

/** One word, perhaps with a year or a sign around it. Every guessing program tries these. */
const ONE_WORD = /^[\d\W_]*\p{L}+[\d\W_]*$/u;

export function weakPassword(password) {
  const p = password.normalize('NFKC');
  if (p.length < 8) return 'Use a password with at least 8 characters.';

  const steps = [...p].slice(1).map((c, i) => c.codePointAt(0) - p.codePointAt(i));
  const runs = steps.filter((s) => s === 0 || Math.abs(s) === 1).length;

  if (
    new Set(p.toLowerCase()).size < 5 ||
    runs > p.length * 0.6 ||
    /^\d{1,11}$/.test(p) ||
    /^(.{1,4})\1+$/.test(p) ||
    COMMON.test(p) ||
    (p.length < 14 && ONE_WORD.test(p))
  )
    return 'This password is easy to guess. Three or four random words work well.';
  return null;
}

export async function lockKey(key, password) {
  const weak = weakPassword(password);
  if (weak) throw new Error(weak);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await wrapKey(password, salt, ROUNDS), key);
  return { v: 1, rounds: ROUNDS, salt: b64(salt), iv: b64(iv), box: b64(new Uint8Array(box)) };
}

export async function unlockKey(vault, password) {
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: un64(vault.iv) },
        await wrapKey(password, un64(vault.salt), vault.rounds),
        un64(vault.box),
      ),
    );
  } catch {
    throw new Error('That password is not right.');
  }
}
