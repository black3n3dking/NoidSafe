// One set of 24 words brings back everything. This keeps the list of safes, accounts and contacts on the server, encrypted on
// this device with a key made from the words, and tells the other people of a new safe about it. The server (app/lists.js)
// only ever holds sealed boxes, and the list still works from this device, a backup file or a safe code if the server is gone.
import { openBackup, sealBackup } from './keys.js';
import { covered, listOf } from './backup.js';
import { isAddress } from './address.js';
import { readShareCode, shareCode, validateRecord, written } from './store.js';

const ROOM = 4096; // boxes are filled up to a multiple of this, so their size says little about what is inside
const EMPTY = new Uint8Array(32);
const INVITES = 50;
const PATIENCE = 10 * 60_000;

const text = new TextEncoder();
const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const hash = async (s) => hex(await crypto.subtle.digest('SHA-256', text.encode(s)));

const b64 = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

const un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Different secrets from one, none of which leads back to it or to another. */
async function derive(secret, label, salt = EMPTY) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const how = { name: 'HKDF', hash: 'SHA-256', salt, info: text.encode(`NoidSafe ${label}`) };
  return new Uint8Array(await crypto.subtle.deriveBits(how, base, 256));
}

/* ---------- sealed notes: anyone can write one for a public key, and only its owner can open it ---------- */
const CURVE = { name: 'X25519' };
const PRIVATE = unhex('302e020100300506032b656e04220420'); // what stands in front of a private key in its standard form
const BASE = Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 9 : 0));

const publicKey = (raw) => crypto.subtle.importKey('raw', raw, CURVE, true, []);

const agree = async (mine, theirs) =>
  new Uint8Array(await crypto.subtle.deriveBits({ ...CURVE, public: await publicKey(theirs) }, mine, 256));

async function keyPair(secret) {
  const mine = await crypto.subtle.importKey('pkcs8', new Uint8Array([...PRIVATE, ...secret]), CURVE, false, [
    'deriveBits',
  ]);

  return { mine, open: await agree(mine, BASE) };
}

const noteKey = async (shared, from, to) =>
  crypto.subtle.importKey('raw', await derive(shared, 'note 1', new Uint8Array([...from, ...to])), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);

/** The key is new for every note, so its counter can start at zero. */
const ONCE = { name: 'AES-GCM', iv: new Uint8Array(12) };

export async function sealNote(to, message) {
  const { mine, open } = await keyPair(crypto.getRandomValues(new Uint8Array(32)));
  const key = await noteKey(await agree(mine, to), open, to);

  const box = await crypto.subtle.encrypt(
    ONCE,
    key,
    text.encode(message.padEnd(Math.ceil(message.length / ROOM) * ROOM)),
  );

  return b64([...open, ...new Uint8Array(box)]);
}

export async function openNote(pair, note) {
  const bytes = un64(note);
  const from = bytes.slice(0, 32);
  const key = await noteKey(await agree(pair.mine, from), from, pair.open);
  return new TextDecoder().decode(await crypto.subtle.decrypt(ONCE, key, bytes.slice(32))).trimEnd();
}

/* ---------- cards: the keys of an address, signed by its owner ---------- */
/** What the owner signs: a payment that can never be one, because no block has this anchor. See walletIntroduce in wallet.js. */
export const cardAnchor = (address, { key, box }) => hash(`NoidSafe card 1|${address}|${key}|${box}`);

export async function readCard(signer, address, text) {
  try {
    const { key, box, proof } = JSON.parse(text);
    if (![key, box, proof].every((x) => typeof x === 'string')) return null; // a list with one text in it looks the same below
    if (!/^[0-9a-f]{64}$/.test(key) || !/^[0-9a-f]{64}$/.test(box)) return null;
    const bytes = un64(proof);
    if (b64(bytes) !== proof) return null; // the same proof, written longer
    const signed = await signer.signedBy(bytes);
    const anchor = await cardAnchor(address, { key, box });
    return signed.owner === address && signed.anchor === anchor ? { key: unhex(key), box } : null;
  } catch {
    return null; // somebody else's, or damaged
  }
}

/** The lists' own secrets, made from the wallet key. They cannot move money, and nothing leads back from them to the key. */
export const listRoot = async (master) => hex(await derive(master, 'list 1'));

export const supported = async () => {
  try {
    await keyPair(crypto.getRandomValues(new Uint8Array(32)));
    return true;
  } catch {
    return false; // a browser from before 2025
  }
};

/** `ask(question)` reaches the server. `introduce(index, anchor)` signs a card, and needs an open wallet. */
export function myLists({ store, ask, signer, introduce, accounts, addAccounts, changed = () => {} }) {
  /** A note about a safe that is here already may mean new money in it. Nothing in the note is taken over: the blockchain is asked. */
  const again = (id) => store.swept.delete(id);
  let none = false; // this server keeps no lists
  const on = () => !!ask && !none && !!store.read('list.key', null) && !store.read('list.off', false);
  const safes = () => store.list('node');
  const root = () => {
    const key = unhex(store.read('list.key', null) ?? '');
    if (key.length !== 32) throw new Error('There is no list to open.');
    return key;
  };
  const addresses = () => accounts().map((a) => a.address);

  const people = ({ terms }) => [...new Set([terms.beneficiary, terms.recovery, ...terms.signers])];
  const invites = () => store.read('list.invites', []);

  const known = (id) =>
    store.read('safes', []).some((r) => r.id === id && r.network === 'node') || store.read('list.marks', {})[id] < 0;

  /** Working out a safe from its code takes a moment, so it is done once, even if somebody sends hundreds. */
  const read = new Map();

  const safeIn = (code) => {
    if (read.size > 500) read.clear();
    if (!read.has(code)) read.set(code, readShareCode(code));
    return structuredClone(read.get(code));
  };

  /** Everything one device knows and another one should. */
  const contents = () => ({
    v: 2,
    accounts: accounts().map(({ index, name, address }) => ({ index, name, address })),
    people: store.read('book.node', {}),
    safes: safes().map(written),
    marks: store.read('list.marks', {}),
    invites: waiting().map(shareCode),
    sent: store.read('list.sent', {}),
  });

  /** Take in what another device has added. What was removed later than it was added stays removed. */
  function merge(data) {
    const marks = store.read('list.marks', {});
    for (const [id, at] of Object.entries(data.marks ?? {}))
      if (Number.isFinite(at) && Math.abs(at) > Math.abs(marks[id] ?? 0)) marks[id] = at;

    for (const raw of data.safes ?? []) {
      const record = validateRecord(raw);
      if (record.network === 'node' && !(marks[record.id] < 0)) store.merge(record);
    }
    for (const record of safes()) if (marks[record.id] < 0) store.remove(record);
    store.write('list.marks', marks);

    const names = Object.entries(data.people ?? {}).filter(([a, n]) => isAddress(a) && typeof n === 'string');
    store.write('book.node', {
      ...Object.fromEntries(names.map(([a, n]) => [a, n.slice(0, 40)])),
      ...store.read('book.node', {}),
    });
    const sent = store.read('list.sent', {});
    for (const [k, n] of Object.entries(data.sent ?? {})) if (!(sent[k] >= n)) sent[k] = Number(n) || 1;
    store.write('list.sent', sent);
    for (const code of data.invites ?? []) invite(code);
    addAccounts(data.accounts ?? []);
  }

  /** Remember a safe that somebody made for this wallet, until the person has looked at it. Anybody can write such a note, so
   *  nothing in it changes a safe that is already here, and only what a safe needs is kept. False: no room for it now. */
  function invite(code) {
    const mine = addresses();
    let record;
    try {
      record = safeIn(code);
    } catch {
      return true;
    }
    if (record.network !== 'node' || !people(record).some((a) => mine.includes(a))) return true;
    if (known(record.id)) {
      again(record.id);
      return true;
    }

    const now = waiting();
    if (now.some((r) => r.id === record.id)) return true;
    if (now.length >= INVITES) return false;
    store.write('list.invites', [...now, record].map(shareCode));
    return true;
  }

  /** What is waiting for an answer: safes that name this wallet and are not in its list. */
  const waiting = () =>
    invites()
      .map(safeIn)
      .filter((r) => !known(r.id));

  const decline = (record) => {
    store.mark(record.id, false);
    store.write('list.invites', waiting().map(shareCode));
  };

  async function pull(secret, ask) {
    const got = await ask({ do: 'list.get', secret, tag: store.read('list.tag', null) });
    if (!got?.body) return got?.tag ?? null;
    const data = await openBackup(root(), got.body);
    ask.check();
    merge(data);
    store.write('list.tag', got.tag);
    store.write('list.is', await hash(JSON.stringify(contents())));
    return got.tag;
  }

  async function push(secret, tag, ask) {
    const data = contents();
    const is = await hash(JSON.stringify(data));

    if (!tag || is !== store.read('list.is', '')) {
      const made = await ask({
        do: 'list.put',
        secret,
        tag,
        body: await sealBackup(root(), { ...data, room: room(data) }),
      });

      // Read back and opened, like a backup file: only what really came back counts as saved.
      const back = await ask({ do: 'list.get', secret, tag: null });
      if (back?.tag !== made.tag || !covered(await openBackup(root(), back.body), safes(), accounts()))
        throw new Error('The list did not come back complete.');
      store.write('list.tag', made.tag);
      store.write('list.is', is);
    }
    if (is === (await hash(JSON.stringify(contents())))) store.write('list.synced', listOf(safes(), accounts()));
  }

  const room = (data) => ' '.repeat(ROOM - (text.encode(JSON.stringify(data)).length % ROOM));

  const inboxOf = async ({ index }) => ({
    pair: await keyPair(await derive(root(), `inbox ${index}`)),
    secret: hex(await derive(root(), `inbox access ${index}`)),
  });

  /** Let others reach each account in private. */
  async function publish(account, ask) {
    const { pair, secret } = await inboxOf(account);
    const card = { key: hex(pair.open), box: await hash(secret) };

    let made = store.read(`card.${account.address}`, null);
    if (!made) {
      if (!(await signer.isOpen())) return; // the next time the wallet is open
      const proof = await introduce(account.index, await cardAnchor(account.address, card));
      made = JSON.stringify({ ...card, proof: b64(proof) });
      store.write(`card.${account.address}`, made);
    }
    const there = await ask({ do: 'card.get', address: account.address });
    if (!there.includes(made)) await ask({ do: 'card.put', address: account.address, card: made });
  }

  async function receive(account, ask) {
    const { pair, secret } = await inboxOf(account);
    const notes = await ask({ do: 'inbox.get', secret });

    const handled = [];
    for (const note of notes) {
      const code = await openNote(pair, note).catch(() => null);
      if (!code || invite(code)) handled.push(note); // the rest stays there until there is room
    }
    return handled.length && (async () => ask({ do: 'inbox.drop', secret, ids: await Promise.all(handled.map(hash)) }));
  }

  /** Tell everybody in the safes made on this device. Who has no card yet is tried again later. */
  async function deliver(ask) {
    const sent = store.read('list.sent', {});
    const mine = addresses();

    for (const record of safes()) {
      if (store.read(`handed.${record.id}`, null) === null) continue; // made by somebody else
      const others = people(record).filter((a) => !mine.includes(a));
      // Once when it is made, and again with every later deposit, so that they look for the money.
      const times = Math.max(1, store.read(`funding.node.${record.id}`, []).length);

      for (const address of others) {
        if (sent[`${record.id}:${address}`] >= times) continue;
        for (const text of await ask({ do: 'card.get', address })) {
          const card = await readCard(signer, address, text);
          if (!card) continue;
          const note = await sealNote(card.key, shareCode({ ...record, states: store.known(record) }));
          const arrived = await ask({ do: 'inbox.add', box: card.box, note }).catch(() => false); // full: tried again later
          ask.check();
          if (!arrived) break;
          sent[`${record.id}:${address}`] = times;
          store.write('list.sent', sent);
          break;
        }
      }
      if (others.every((a) => sent[`${record.id}:${a}`])) store.write(`handed.${record.id}`, true);
    }
  }

  /** Asks the server for one round only. Once `stop` was called, that round asks and changes nothing more. */
  let round = 0;
  function asker() {
    const mine = round;
    const key = store.read('list.key', null); // another window may have changed to another wallet
    const check = () => {
      if (mine !== round || store.read('list.key', null) !== key) throw new Error('Stopped.');
    };
    const once = async (question) => {
      check();
      const answer = await ask(question);
      check();
      return answer;
    };
    return Object.assign(once, { check });
  }

  async function run() {
    const ask = asker();
    const now = () => JSON.stringify([contents(), store.read('list.synced', '')]);
    let before = now();

    const tell = () => {
      if (now() !== before) changed();
      before = now();
    };

    const secret = hex(await derive(root(), 'list access'));

    const tag = await pull(secret, ask);
    const received = [];
    for (const account of accounts()) {
      const done = await receive(account, ask);
      if (done) received.push(done);
    }
    await push(secret, tag, ask);
    tell();
    for (const done of received) await done().catch(() => {}); // next time then; removed from the inbox only once it is safely in the list
    for (const account of accounts()) await publish(account, ask);
    await deliver(ask);
    await push(secret, store.read('list.tag', null), ask);
    tell();
  }

  const is = () => (store.read('list.synced', '') === listOf(safes(), accounts()) ? 'saved' : 'waiting');

  /** Has the server been out of reach for so long that the person should keep a file as well? */
  function late() {
    if (!on()) return true;
    if (is() === 'saved') {
      store.drop('list.behind');
      return false;
    }
    const since = store.read('list.behind', 0) || Date.now();
    store.write('list.behind', since);
    return Date.now() - since > PATIENCE;
  }

  let running = null;
  let timer = null;

  /** Bring this device and the server together, unless the owner is logged out. Never fails: without a server, everything else works as before. */
  const sync = () => {
    if (!on() || store.read('out', false)) return Promise.resolve(false);
    running ??= run()
      .then(
        () => true,
        (e) => {
          if (e.none) {
            none = true;
            changed();
          }
          return false;
        },
      )
      .finally(() => {
        running = null;
      });
    return running;
  };

  /** Something changed here. If the two are just being brought together, do it once more afterwards. */
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (running ? running.then(sync) : sync()), 1500);
  };

  /** The wallet was opened, so the lists' own secret can be made. */
  async function open(master) {
    if (!ask || !(await supported())) return;
    const key = await listRoot(master);
    if (store.read('list.key', null) !== key) {
      await stop();
      forget();
      store.write('list.key', key);
    }
  }

  /** Take everything of this wallet off the server, and stop. Another device that still keeps the list online puts it back. */
  async function erase() {
    store.write('list.off', true);
    try {
      await running;
      if (ask && store.read('list.key', null)) {
        for (const account of accounts()) {
          const { secret } = await inboxOf(account);
          await receive(account, ask); // what has just arrived stays on this device
          await ask({ do: 'card.drop', address: account.address, secret });
          await ask({ do: 'inbox.close', secret });
        }
        await ask({ do: 'list.drop', secret: hex(await derive(root(), 'list access')) });
      }
      for (const k of ['tag', 'is', 'synced']) store.drop(`list.${k}`);
    } catch (e) {
      store.write('list.off', false);
      if (e.none) return;
      throw Object.assign(
        new Error('Your list could not be deleted right now, so nothing was changed. Try again when you are online.'),
        { offline: true },
      );
    }
  }

  /** Wait until nothing is being stored any more. */
  const stop = async () => {
    do {
      round++;
      clearTimeout(timer);
      await running;
    } while (running); // another round may have been waiting for this one
  };

  const forget = () => {
    for (const k of ['key', 'tag', 'is', 'synced', 'invites', 'sent', 'behind']) store.drop(`list.${k}`);
    for (const a of addresses()) store.drop(`card.${a}`);
  };

  return {
    on,
    open,
    sync,
    soon,
    waiting,
    decline,
    forget,
    late,
    erase,
    stop,
    state: () => (on() ? is() : 'off'),
    missing: () => none,
  };
}
