// Which passwords are too easy to guess. Whoever copies this device's files can try passwords for as long as they like.

/** Every guessing program starts with these words, alone and strung together. */
const COMMON = new Set(
  (
    'password pasword passwort qwerty qwertz azerty letmein welcome iloveyou admin administrator monkey dragon ' +
    'football baseball soccer sunshine princess superman batman master shadow michael blessed kenya nairobi bitcoin ' +
    'crypto wallet noid noidsafe paranoid abc asdf asdfghjkl zxcvbnm qazwsx trustno secret changeme login hello test ' +
    'family lovely jordan charlie liverpool arsenal chelsea manchester ' +
    'a and always am angel are baby best bless boy christ dad daughter ever father forever for girl god good happy ' +
    'hate heart home honey husband i is jesus king life like lord love me money mom mother mum my nakupenda mungu one ' +
    'our papa mama queen rich safe son sweet the us we wife you your'
  ).split(' '),
);
const LONGEST = Math.max(...[...COMMON].map((w) => w.length));

/** The number of different common words a text consists of, or 0 if something else is in it. */
function commonWords(text) {
  const ways = [new Set()]; // the words that lead to each place
  for (let end = 1; end <= text.length; end++)
    for (let from = Math.max(0, end - LONGEST); from < end; from++) {
      const word = text.slice(from, end);
      if (!ways[from] || !COMMON.has(word)) continue;
      const all = new Set(ways[from]).add(word);
      if (!ways[end] || all.size < ways[end].size) ways[end] = all;
    }
  return ways[text.length]?.size ?? 0;
}

const LOOKS = { '@': 'a', 4: 'a', 3: 'e', 1: 'i', '!': 'i', 0: 'o', $: 's', 5: 's', 7: 't' };

/** "P@ssw0rd2026!" and "i love my wife 123". */
function phrase(p) {
  const core = p.replace(/^[^\p{L}@$]+|[^\p{L}@$]+$/gu, '');
  const read = core.replace(/[@4310!$57]/g, (c) => LOOKS[c]);
  return [core, read].some((t) => {
    const count = commonWords(t.replace(/[^\p{L}]/gu, ''));
    return count > 0 && count <= 4;
  });
}

/* Keys next to each other, as in "1q2w3e4r" or "zaq12wsx". Each row stands a little to the right of the one above. */
const PLACE = new Map(
  ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'].flatMap((row, y) =>
    [...row].map((c, x) => [c, { x: x + [0, 0.5, 0.75, 1.25][y], y }]),
  ),
);

/** The share of steps from one key to a neighbour. Ordinary words stay far below two thirds. */
function neighbours(p) {
  const keys = [...p].map((c) => PLACE.get(c));
  const near = keys.filter((b, i) => {
    const a = keys[i - 1];
    return a && b && Math.abs(a.y - b.y) <= 1 && Math.abs(a.x - b.x) <= 1;
  });
  return near.length / (keys.length - 1);
}

/** One word, perhaps with a year or a sign around it. Capitals in the middle speak for a random password. */
const ONE_WORD = /^[\d\W_]*(\p{L}[^\p{Lu}\W\d_]*|\p{Lu}+)[\d\W_]*$/u;
const FAMOUS = /correct\W*horse\W*battery\W*staple/i; // from a comic about good passwords

/** Why a password is too easy to guess, or null. */
export function weakPassword(password) {
  const p = password.normalize('NFKC');
  if (p.length < 8) return 'Use a password with at least 8 characters.';

  const small = p.toLowerCase();
  const steps = [...p].slice(1).map((c, i) => c.codePointAt(0) - p.codePointAt(i));
  const runs = steps.filter((s) => s === 0 || Math.abs(s) === 1).length;

  if (
    new Set(small).size < 5 ||
    runs > p.length * 0.6 ||
    neighbours(small) > 0.66 ||
    /^\d{1,11}$/.test(p) ||
    /^(.{1,4})\1+$/.test(p) ||
    (p.length < 14 && ONE_WORD.test(p)) ||
    FAMOUS.test(p) ||
    phrase(small)
  )
    return 'This password is easy to guess. Three or four random words work well.';
  return null;
}
