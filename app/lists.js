// Keeps people's lists of safes, without being able to read them. Everything arrives already encrypted on somebody's device
// (public/js/lists.js), so whoever copies this storage gets sealed boxes of rounded sizes, and no names, safes or amounts.
//
//  list    one per wallet. Its place is the hash of a secret that only the 24 words can make, so nobody can look for it.
//  card    how to send something to an address in private: public keys, signed by the owner of that address. It can be read by
//          anybody who already knows the address, and shows that it uses NoidSafe.
//  inbox   sealed notes from others. Anybody who has the card may add one, and only the owner may read or remove them.
//
// The same code runs in the NoidSafe server (files) and as a Cloudflare Worker (hosting/cloudflare).
import { readCard } from './public/js/lists.js';

const MAX = { list: 512 * 1024, card: 160 * 1024, note: 24 * 1024 };
const NOTES = 200;
const INBOX = 2.5 * 1024 * 1024; // characters in one inbox, room for that many ordinary notes
const TRIES = 5;

export const MAX_ASK = 600 * 1024;

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

const refuse = (status, message) => {
  throw Object.assign(new Error(message), { status });
};

const isHash = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

const checked = (v, max) =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : refuse(400, 'Bad request.');

/** The secret opens exactly one place: the one named after its hash. */
const placeOf = async (kind, secret) =>
  `${kind}-${isHash(secret) ? await digest(secret) : refuse(400, 'Bad request.')}`;

/** Change something others may be changing at the same moment. */
async function edit(store, key, change) {
  for (let i = 0; i < TRIES; i++) {
    const old = await store.read(key);
    const next = change(old ? JSON.parse(old.body) : []);
    if (await store.write(key, JSON.stringify(next), old?.tag ?? null)) return;
  }
  refuse(503, 'Please try again.');
}

const actions = {
  /** `tag` is what the asker already has. */
  async 'list.get'(store, { secret, tag }) {
    const found = await store.read(await placeOf('list', secret));
    if (!found) return null;
    return found.tag === tag ? { tag } : { tag: found.tag, body: found.body };
  },

  async 'list.put'(store, { secret, tag, body }) {
    const made = await store.write(await placeOf('list', secret), checked(body, MAX.list), tag ?? null);
    return made ? { tag: made } : refuse(409, 'Another device was faster.');
  },

  async 'card.get'(store, { address }) {
    const found = await store.read(`card-${await digest(checked(address, 100))}`);
    return found ? JSON.parse(found.body) : [];
  },

  /** Only a card that the owner of the address has signed is taken, so nobody else can replace it. Readers check it again. */
  async 'card.put'(store, { address, card }, core) {
    const key = `card-${await digest(checked(address, 100))}`;
    if (!(await readCard(core, address, checked(card, MAX.card)))) refuse(400, 'Bad request.');
    const { key: open, box, proof } = JSON.parse(card); // and nothing else that somebody added
    await edit(store, key, () => [JSON.stringify({ key: open, box, proof })]);
    return true;
  },

  async 'card.drop'(store, { address, secret }) {
    const key = `card-${await digest(checked(address, 100))}`;
    const box = (await placeOf('inbox', secret)).slice('inbox-'.length);
    const found = await store.read(key);
    if (found && JSON.parse(found.body).some((c) => JSON.parse(c).box === box)) await store.remove(key);
    return true;
  },

  async 'list.drop'(store, { secret }) {
    await store.remove(await placeOf('list', secret));
    return true;
  },

  async 'inbox.add'(store, { box, note }) {
    if (!isHash(box)) refuse(400, 'Bad request.');
    if (!/^[A-Za-z0-9+/]+=*$/.test(checked(note, MAX.note))) refuse(400, 'Bad request.');
    // A full inbox takes nothing more until its owner has read it. The sender tries again, so false notes push nothing out.
    await edit(store, `inbox-${box}`, (notes) =>
      (notes.length < NOTES && notes.reduce((sum, n) => sum + n.length, note.length) <= INBOX) || notes.includes(note)
        ? [...notes.filter((n) => n !== note), note]
        : refuse(429, 'This inbox is full.'),
    );
    return true;
  },

  async 'inbox.get'(store, { secret }) {
    const found = await store.read(await placeOf('inbox', secret));
    return found ? JSON.parse(found.body) : [];
  },

  async 'inbox.close'(store, { secret }) {
    await store.remove(await placeOf('inbox', secret));
    return true;
  },

  /** `ids` are the hashes of the notes, so that this question stays small however much somebody put in. */
  async 'inbox.drop'(store, { secret, ids }) {
    if (!Array.isArray(ids) || ids.length > NOTES) refuse(400, 'Bad request.');
    const key = await placeOf('inbox', secret);
    const found = await store.read(key);
    if (!found) return true;
    const gone = new Set();
    for (const note of JSON.parse(found.body)) if (ids.includes(await digest(note))) gone.add(note);
    if (gone.size) await edit(store, key, (all) => all.filter((n) => !gone.has(n)));
    return true;
  },
};

/** What is asked for. Anything that is not exactly the name of an action is refused here, before the limits look at it. */
export const asked = (ask) =>
  typeof ask?.do === 'string' && Object.hasOwn(actions, ask.do) ? ask.do : refuse(400, 'Bad request.');

export const changes = (ask) => !asked(ask).endsWith('.get');

/** Answers one question. Throws an error with a `status` when it is refused. `core` is the wallet core, which checks cards. */
export async function answer(store, ask, core) {
  return actions[asked(ask)](store, ask, core);
}
