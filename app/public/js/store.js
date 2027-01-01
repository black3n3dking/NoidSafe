// Saved safes and settings on this device. Safes hold public terms only. The wallet key is stored encrypted, by keys.js.
import { readLink } from './links.js';
import { DAY_BLOCKS, allowance, buildSafe, withState } from './safe.js';
import { buildTransactions } from './history.js';
import { nextTurn, turnAddress, turnState, turnsToLook } from './turns.js';

const KEEP_STATES = 40;

/** A name as it is shown. Characters that nobody can see are left out, because two names could look the same and differ in one. */
export const text = (v, max = 40) =>
  String(v ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu, '')
    .trim()
    .slice(0, max);

/** Can these be the counters of a safe with these rules? */
const possible = (s, terms) =>
  Array.isArray(s) && s.length === 2 && s.every((x) => /^(0|[1-9]\d{0,15})$/.test(x)) && Number(s[0]) <= terms.limit;

/** A safe as it leaves this device. Apps from before version 2.4.1 do not know the newer rules and would show another, empty safe. Without
 *  `signers` they refuse it instead. */
export function written(record) {
  const { signers, ...terms } = record.terms;
  return terms.rules ? { ...record, terms: { ...terms, guardians: signers } } : record;
}

export function validateRecord(raw) {
  const t = raw?.terms ?? {};

  const terms = Object.fromEntries(
    ['beneficiary', 'recovery', 'signers', 'start', 'period', 'endHeight', 'limit', 'maxFee', 'maxRequest'].map((k) => [
      k,
      t[k],
    ]),
  );

  // Safes with newer rules are written with `guardians` instead of `signers`, see `written`.
  terms.signers ??= t.guardians;
  if (t.rules !== undefined) terms.rules = t.rules;

  const built = buildSafe(terms);

  const states = (Array.isArray(raw.states) ? raw.states : [])
    .slice(-KEEP_STATES)
    .filter((s) => possible(s, terms))
    .map((s) => [...s]);

  const names = {};
  for (const a of [terms.beneficiary, terms.recovery, ...terms.signers])
    if (raw.names?.[a]) names[a] = text(raw.names[a]);
  return {
    id: built.address,
    name: text(raw.name) || 'Safe',
    network: raw.network === 'node' ? 'node' : 'demo',
    terms,
    names,
    states,
    // How much the owner wants to save in it, if it was not all there at the start. The contract does not know it.
    ...(Number.isSafeInteger(raw.goal) && raw.goal > 0 && { goal: raw.goal }),
  };
}

/** What belongs to this device, whichever wallet is in use. Everything else goes with the wallet. */
const DEVICE = new Set([
  'link', // one that was opened, and waits for whichever wallet comes next

  'wallets',
  'mode',
  'demo',
  'book.demo',
  'theme',
  'dollars',
  'unit',
  'size',
  'addresses.full',
  'menu.narrow',
  'price',
  'server',
  'node',
  'alone',
  'guest',
  'update',
]);

export class Store {
  /** `onChange` hears about every change to the safes and contacts, for lists.js. */
  constructor(storage, onChange = () => {}) {
    this.storage = storage;
    this.onChange = onChange;
    this.swept = new Map(); // when every known address of a safe was last looked at
    this.rounds = new Map(); // and how often, see turnsToLook
  }

  read(key, fallback) {
    try {
      return JSON.parse(this.storage.getItem(`noidsafe.${key}`)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  write(key, value) {
    this.storage.setItem(`noidsafe.${key}`, JSON.stringify(value));
    if (key === 'safes' || key === 'book.node') this.onChange();
  }

  drop(key) {
    this.storage.removeItem(`noidsafe.${key}`);
  }

  /** Other wallets on this device, each still with its own lock. */
  wallets() {
    return this.read('wallets', {}).kept ?? [];
  }

  /** Everything stored for the wallet in use. The demo's safes are not part of it. */
  ofWallet() {
    const demo = this.list('demo').map((r) => r.id);
    const items = {};
    for (let i = 0; i < this.storage.length; i++) {
      const name = this.storage.key(i);
      if (!name.startsWith('noidsafe.')) continue;
      const key = name.slice('noidsafe.'.length);
      if (!DEVICE.has(key) && !demo.some((id) => key.endsWith(id))) items[key] = this.storage.getItem(name);
    }
    return items;
  }

  /** Put the wallet in use aside, and take out the one called `id` instead, if any. Nothing is removed before everything is stored
   *  a second time, and `settle` finishes what a closed window interrupted. */
  swapWallet(id = null) {
    const kept = this.wallets();
    const next = kept.find((w) => w.id === id) ?? null;
    if (id && !next) throw new Error('This wallet is no longer on this device.');

    const items = this.ofWallet();
    const accounts = this.read('wallet', {}).accounts ?? [];
    const own = accounts.find((a) => a.index === 0) ?? accounts[0];
    const rest = kept.filter((w) => w !== next && w.id !== own?.address);
    if (items.vault && own) {
      items.safes = JSON.stringify(this.read('safes', []).filter((r) => r.network === 'node'));
      rest.push({ id: own.address, name: own.name, items });
    } else if (!next) return;

    let open = next;
    if (next && !(items.vault && own)) {
      // Safes that a guest has added meanwhile join the wallet, as they do when one is made or imported.
      const had = JSON.parse(next.items.safes ?? '[]');
      const added = this.read('safes', []).filter((r) => r.network === 'node' && !had.some((x) => x.id === r.id));
      open = { ...next, items: { ...next.items, safes: JSON.stringify([...had, ...added]) } };
    }
    this.write('wallets', { kept: open ? [...rest, open] : rest, change: { open: next?.id ?? null } });
    this.settle();
  }

  /** Finish a change of wallets. Doing it twice changes nothing. */
  settle() {
    const { kept = [], change } = this.read('wallets', {});
    if (!change) return;

    const demo = this.read('safes', []).filter((r) => r.network === 'demo');
    for (const key of Object.keys(this.ofWallet())) if (key !== 'safes') this.drop(key);
    const next = kept.find((w) => w.id === change.open);
    const { safes = '[]', ...items } = next?.items ?? {};
    for (const [key, value] of Object.entries(items)) this.storage.setItem(`noidsafe.${key}`, value);
    this.storage.setItem('noidsafe.safes', JSON.stringify([...demo, ...JSON.parse(safes)]));
    this.write('wallets', { kept: kept.filter((w) => w !== next) });
  }

  list(network) {
    return this.read('safes', []).flatMap((r) => {
      try {
        const v = validateRecord(r);
        return v.network === network ? [v] : [];
      } catch {
        return [];
      }
    });
  }

  get(network, id) {
    return this.list(network).find((s) => s.id === id);
  }

  /** When a safe was added (above zero) or taken off the list (below), so that other devices can follow. */
  mark(id, added) {
    const marks = this.read('list.marks', {});
    this.write('list.marks', { ...marks, [id]: added ? Date.now() : -Date.now() });
  }

  save(record) {
    if (record.network === 'node' && !this.get('node', record.id)) this.mark(record.id, true);
    const others = this.read('safes', []).filter((r) => !(r.id === record.id && r.network === record.network));
    this.write('safes', [...others, record]);
  }

  /** Where this device last saw money of a safe: its counters, and the block at which it did. */
  held(record) {
    return this.read(`coins.${record.id}`, {});
  }

  addState(record, state) {
    const key = state.join();
    const held = this.held(record);
    const states = [...record.states.filter((s) => s.join() !== key), state.map(String)];
    // Counters that still have money are the last to go, however old they are. Without them the money could not be found.
    while (states.length > KEEP_STATES) {
      const spent = states.slice(0, -1).findIndex((s) => !(s.join() in held));
      states.splice(Math.max(spent, 0), 1);
    }
    record.states = states;
    this.save(record);
  }

  /** Notes where money was seen. An address counts for a day after its money is gone, in case an answer was wrong. */
  noteCoins(record, seen, height) {
    const held = this.held(record);
    const next = Object.fromEntries(Object.entries(held).filter(([, at]) => height - at < DAY_BLOCKS));
    for (const key of seen) if (!(height - next[key] < 100)) next[key] = height; // not written again with every block
    const keep = Object.entries(next)
      .sort((a, b) => b[1] - a[1])
      .slice(0, KEEP_STATES);
    if (JSON.stringify(keep.sort()) !== JSON.stringify(Object.entries(held).sort()))
      this.write(`coins.${record.id}`, Object.fromEntries(keep));
  }

  /** The counters worth passing on. A code keeps only the last ones, so those where money was seen come last, and after them those
   *  of the coins on the screen. */
  known(record, coins = []) {
    const noted = Object.entries(this.held(record))
      .sort((a, b) => a[1] - b[1])
      .map(([key]) => key);
    const keys = [...record.states.map((s) => s.join()), ...noted, ...coins.map((c) => c.definition.state.join())];
    return keys.filter((key, i) => keys.lastIndexOf(key) === i).map((key) => key.split(','));
  }

  /** Would this code tell something new about a safe that is here already? */
  adds(record) {
    const old = this.get(record.network, record.id);
    return (
      !old || (record.goal && !old.goal) || record.states.some((s) => !old.states.some((x) => x.join() === s.join()))
    );
  }

  /** Add a safe from a code or backup, keeping what this device already knows. */
  merge(record) {
    const old = this.get(record.network, record.id);
    if (!old) {
      this.forget(record); // notes from an earlier time would vouch for the names in this code
      return this.save(record);
    }
    if (record.goal && !old.goal) {
      old.goal = record.goal;
      this.save(old);
    }
    for (const s of record.states) if (!old.states.some((x) => x.join() === s.join())) this.addState(old, s);
  }

  /** The names the person on this device chose: in the address book, or for a safe made and paid here. Names in any other safe are only
   *  what the one who sent it claims, so they never replace these. `first` is the safe on screen. */
  ownNames(network, first = null) {
    // Straight from the saved list: checking every safe again for each name on the screen would be slow.
    const made = this.read('safes', []).filter(
      (r) => r.network === network && this.read(`funding.${network}.${r.id}`, null),
    );
    const shown = made.filter((r) => r.id === first?.id);
    return Object.assign(
      {},
      ...made.map((r) => r.names),
      ...shown.map((r) => r.names),
      this.read(`book.${network}`, {}),
    );
  }

  /** What this device noted about a safe besides its rules: amounts, names of payments and where it was last seen. */
  forget({ id, network }) {
    for (const k of ['handed', 'last', 'place', 'coins', 'sent', 'asked', 'turn', `funding.${network}`])
      this.drop(`${k}.${id}`);
  }

  remove(record) {
    this.forget(record);
    if (record.network === 'node') this.mark(record.id, false);
    this.write(
      'safes',
      this.read('safes', []).filter((r) => !(r.id === record.id && r.network === record.network)),
    );
  }

  clear(network) {
    this.list(network).forEach((r) => this.forget(r));
    this.write(
      'safes',
      this.read('safes', []).filter((r) => r.network !== network),
    );
  }
}

const CODE = 'noidsafe1:';
const SHARED = 6; // states in a code

export function shareCode(record) {
  const { name, network, terms, names, states, goal } = written(record);
  const bytes = new TextEncoder().encode(
    JSON.stringify({ name, network, terms, names, states: states.slice(-SHARED), goal }),
  );

  return (
    CODE +
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
  );
}

export function readShareCode(code) {
  const s = readLink(code);
  if (!s.startsWith(CODE) || s.length > 20_000) throw new Error('That is not a NoidSafe code.');
  let raw;
  try {
    raw = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(atob(s.slice(CODE.length).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
      ),
    );
  } catch {
    throw new Error('This code is damaged. Ask for it to be sent again.');
  }
  const record = validateRecord(raw);
  record.states = record.states.slice(-SHARED); // whoever wrote the code cannot push out what this device knows
  return record;
}

/** Where a safe's money is. A coin that cannot be seen is rarely lost: it may still be on its way in, or a block may have arrived between two questions.
 *  here: visible (or collected). arriving: sent, not in a block yet. failed: never went in. settling: gone for a moment. lost: moved on without this device.
 *  empty: made to be filled later, and nothing has come in yet. closed: ended, and everything in it was collected. */
const ARRIVE = 20;
const SETTLE = 3; // blocks

/** From here on the rules allow nothing but collecting what is left. */
export const hasEnded = (terms, height) => height + 1 >= terms.endHeight;

/** Ended, and no money in it as far as this device can tell. Such a safe no longer stands among the others. */
export const isOver = (record, view, height) =>
  hasEnded(record.terms, height) && ['closed', 'lost', 'empty'].includes(view?.place) && !view.requests?.length;

export function placeOf(store, record, view, height, book = {}) {
  const key = `place.${record.id}`;
  const known = store.read(key, {});

  if (!view.total && !known.seen && record.goal && !record.states.length && !paidIn(store, record, book).length)
    return 'empty';
  // Anybody can send a speck to a safe. Real money of a safe is never less than its fee ceiling, which the contract keeps back.
  const real = view.coins.some((c) => c.amount >= record.terms.maxFee);
  const over = hasEnded(record.terms, height);
  const nothing = over && !real && !view.requests?.length;
  const collected = view.history.some((t) => t.kind === 'collect');
  if (nothing && collected) return 'closed';
  if (record.network !== 'node' || collected) return 'here';
  if (real) {
    if (!known.seen || known.missing != null || (over && !known.over))
      store.write(key, { seen: true, ...(over && { over }) });
    return 'here';
  }
  if (known.seen) {
    if (known.missing == null || known.missing > height) store.write(key, { ...known, missing: height });
    if (height < (known.missing ?? height) + SETTLE) return 'settling';
    // After the end the rules allow nothing but collecting. So money that was still seen then and is gone now was collected.
    return nothing && known.over ? 'closed' : 'lost';
  }
  const [paid] = paidIn(store, record, book);
  if (!paid) return !record.states.length && height < record.terms.start + ARRIVE ? 'arriving' : 'lost'; // a code shared right after creating
  if (book.activity?.some((a) => a.txid === paid.txid && a.status === 'expired')) return 'failed';
  return book.pending?.some((p) => p.txid === paid.txid) || height < paid.height + ARRIVE ? 'arriving' : 'lost';
}

/** What this device has paid into a safe. A later deposit that never went in does not count. */
export function paidIn(store, record, book = {}) {
  const gone = (f) => book.activity?.some((a) => a.txid === f.txid && a.status === 'expired');
  return store.read(`funding.${record.network}.${record.id}`, []).filter((f, i) => (!i && !record.goal) || !gone(f));
}

/** The same view, filled in so that nobody sees an empty safe while the network catches up. */
export function settled(store, record, view, height, book) {
  const place = placeOf(store, record, view, height, book);
  const last = place === 'settling' && store.read(`last.${record.id}`, null);

  if (last?.coins?.length) return { ...view, coins: last.coins, total: last.total, place };
  if (place !== 'arriving' && place !== 'failed') {
    const paid = paidIn(store, record, book).map((f) => f.txid);
    const onWay = (t) => book?.pending?.some((p) => p.txid === t.txid);
    return {
      ...view,
      place,
      history: view.history
        .filter((t) => t.kind !== 'deposit' || paid.includes(t.txid))
        .map((t) => (t.kind === 'deposit' && onWay(t) ? { ...t, status: 'arriving' } : t)),
    };
  }
  return {
    ...view,
    place,
    total: place === 'arriving' ? paidIn(store, record, book).reduce((n, f) => n + f.amount, 0) : 0,
    history: view.history.map((t) => (t.kind === 'deposit' ? { ...t, status: place } : t)),
  };
}

/** A payment moves money from one address of the safe to the next. If a block arrives between two answers, the same money is seen at both
 *  or at neither. So answers from different heights are asked for again, once servers no longer repeat the old ones. */
async function atOneHeight(ask) {
  for (let tries = 1; ; tries++) {
    const lists = await ask();
    if (new Set(lists.flatMap((l) => l.heights ?? [])).size < 2 || tries === 4) return lists;
    await new Promise((r) => setTimeout(r, 1100));
  }
}

const NEWEST = 8; // counters looked at every time
const SWEEP = 3_600_000; // and how often all of them are, in milliseconds

/** After an unfinished payment the next one comes from the same deposit, if it can pay anything. The network accepts only one of the two, so
 *  nobody has to wait until the first is surely over. */
export function sameFirst(coins, unfinished, least) {
  const all = coins.map((c) => ({ ...c, again: unfinished.includes(`${c.slot}:${c.creationId}`) }));
  const first = all.filter((c) => c.again && Math.min(c.available, c.amount) > least);
  return [...first, ...all.filter((c) => !first.includes(c))];
}

/** Read the live position of a safe: money still inside, and requests waiting at each signer. */
export async function readSafe(network, store, record, height) {
  const built = buildSafe(record.terms);
  // A server may know more counters. They are looked at, but they only count once there is money, and push nothing out.
  const told = record.network === 'node' ? await network.knownStates(built.definition) : [];
  const named = told.filter((s) => possible(s, record.terms)).slice(0, 64);
  const all = !(Date.now() - store.swept.get(record.id) < SWEEP);
  const noted = Object.keys(store.held(record)).map((k) => k.split(','));
  const funding = store.read(`funding.${record.network}.${record.id}`, []);
  // Deposits that wait for their turn: those made here, and now and then those that somebody else may have made.
  const turns = new Set([...funding.map((f) => f.turn), ...store.read(`asked.${record.id}`, [])].filter((n) => n > 0));
  let looked = true;
  if (all && record.network === 'node') {
    const round = store.rounds.get(record.id) ?? 0;
    const places = turnsToLook(record.terms, height, round, store.read(`turn.${record.id}`, undefined));
    const address = (n) => turnAddress(record.terms, n);
    try {
      for (const n of await network.filled(places, address, record.terms.maxFee)) turns.add(n);
      store.rounds.set(record.id, round + 1);
    } catch {
      looked = false; // a busy server does not keep anybody from their safe, and the next look tries again
    }
  }
  const queued = [...turns].map((n) => turnState(record.terms, n));
  const candidates = [built.definition.state, ...record.states.slice(all ? 0 : -NEWEST), ...noted, ...named, ...queued];
  const unique = [...new Map(candidates.map((s) => [s.join(), s])).values()];

  const places = [...unique.map((s) => withState(built.definition, s)), ...built.gates.map((g) => g.definition)];
  const [money, safeCalls, gateCalls] = await Promise.all([
    atOneHeight(() => Promise.all(places.map((d) => network.coins(d)))),
    network.history(built.definition),
    Promise.all(built.gates.map((g) => network.history(g.definition))),
  ]);
  const pockets = money.slice(0, unique.length);
  const requests = money.slice(unique.length);
  const real = (c) => c.amount >= record.terms.maxFee;
  if (record.network === 'node') {
    const full = unique.filter((_, i) => i > 0 && pockets[i].some(real)); // the first address is known from the rules
    store.noteCoins(
      record,
      full.map((s) => s.join()),
      height,
    );
    const fresh = full.filter((s) => !record.states.some((x) => x.join() === s.join()));
    const room = Math.max(0, KEEP_STATES / 2 - record.states.length);
    if (fresh.length && room) {
      record.states = [...fresh.slice(0, room), ...record.states]; // what this device knows itself stays the newest
      store.save(record);
    }
    if (all && looked) store.swept.set(record.id, Date.now());
  }
  const { unfinished, paid } =
    record.network === 'node' ? await network.noted(built.definition) : { unfinished: [], paid: [] };
  const sorted = pockets
    .flat()
    .map((c) => ({ ...c, ...allowance(record.terms, c.definition.state, height + 1) }))
    .sort((a, b) => Math.min(b.available, b.amount) - Math.min(a.available, a.amount) || b.amount - a.amount); // first the one that can pay most now
  const coins = sameFirst(sorted, unfinished, record.terms.maxFee);
  if (record.network === 'node') {
    const { turn } = nextTurn(record.terms, { coins, noted: funding, height });
    if (store.read(`turn.${record.id}`, null) !== turn) store.write(`turn.${record.id}`, turn);
    // Somebody else would have put the next deposit right there. What is found is looked at from now on.
    if (all && looked && !turns.has(turn)) {
      const next = [turn, turn + 1].filter((n) => n > 0);
      const there = await network
        .filled(next, (n) => turnAddress(record.terms, n), record.terms.maxFee)
        .catch(() => []);
      if (there.length) {
        for (const n of there) store.addState(record, turnState(record.terms, n));
        store.swept.delete(record.id);
        return readSafe(network, store, record, height);
      }
    }
  }
  // Requests are left out: how one ended is only known from the calls of the guardians.
  const own = paid.filter(
    (p) => p.payout.address !== built.gates[0]?.address && !safeCalls.some((c) => c.txid === p.txid),
  );
  const waiting = requests.flatMap((list, stage) =>
    list.filter((c) => c.amount > record.terms.maxFee).map((c) => ({ ...c, stage, signer: built.gates[stage].signer })),
  ); // less than that could not even pay its own fee, so it is no request

  return {
    built,
    coins,
    total: coins.reduce((n, c) => n + c.amount, 0),
    requests: waiting,
    more: money.some((l) => l.more), // too many small payments to look at them all
    ...buildTransactions(record, built, [...safeCalls, ...own], gateCalls, waiting, funding),
  };
}
