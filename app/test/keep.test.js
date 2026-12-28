// Money in a safe must never drop out of sight, whatever a server says or strangers send.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { encodeAddress } from '../public/js/address.js';
import { contractAddress, decodeOpening } from '../public/js/contract.js';
import { findSafe } from '../public/js/find.js';
import { Network } from '../public/js/network.js';
import { DAY_BLOCKS, NOID, buildSafe, withState } from '../public/js/safe.js';
import { turnAddress, turnState } from '../public/js/turns.js';
import { Store, readSafe, readShareCode, settled, shareCode, validateRecord, written } from '../public/js/store.js';

const START = 423_000;
const someone = () => encodeAddress(new Uint8Array(randomBytes(32)));

const terms = {
  beneficiary: someone(),
  recovery: someone(),
  signers: [someone()],
  start: START,
  period: DAY_BLOCKS,
  endHeight: START + 400 * DAY_BLOCKS,
  limit: 10 * NOID,
  maxFee: NOID / 10,
  maxRequest: 100 * NOID,
  rules: 2,
};
const { definition, address, gates } = buildSafe(terms);
const at = (state) => contractAddress(withState(definition, state));

function memory() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
}

/** A few coins behind a node. `named` are the counters that it claims to know. */
function chain(height, named = []) {
  const coins = [];
  const rpc = async (method, [first, from, count] = []) => {
    if (method === 'getObjectInstances') {
      const all = coins.filter((c) => c.owner === contractAddress(decodeOpening(first)));
      const next = from + count;
      return { height, slots: all.slice(from, next), next_slot: next < all.length ? next : null };
    }
    if (method === 'walletListObjectStates')
      return { states: named.map((state) => ({ object: { state }, has_balance: true })) };
    if (method === 'getSlotsByOwner') return coins.filter((c) => c.owner === first);
    if (method === 'getSlot') return coins.find((c) => c.slot_index === first) ?? { empty: true };
    throw Object.assign(new Error('No history.'), { code: 'unsupported' });
  };
  const add = (owner, value, slot = coins.length) =>
    coins.push({ owner, value, slot_index: slot, creation_id: `${coins.length}`, empty: false });
  return { height, coins, rpc, add };
}

function device(states = []) {
  const store = new Store(memory());
  store.save(validateRecord({ name: 'Safe', network: 'node', terms, names: {}, states }));
  const record = () => store.get('node', address);
  const view = async (c) =>
    settled(store, record(), await readSafe(new Network(c.rpc), store, record(), c.height), c.height);
  return { store, record, view };
}

const counter = (i) => [String(i), String(START + 5 * DAY_BLOCKS)];

test('an old deposit stays visible after any number of payments from another one', async () => {
  const c = chain(START + 100);
  const { store, record, view } = device([counter(1)]);
  c.add(at(counter(1)), 900 * NOID); // rests here all the time
  c.add(at(counter(2)), 1000 * NOID);
  store.addState(record(), counter(2));

  for (let i = 3; i < 100; i++) {
    assert.equal((await view(c)).total, 1900 * NOID, `after ${i} payments`);
    c.coins[1].owner = at(counter(i));
    store.addState(record(), counter(i));
  }
  const code = readShareCode(shareCode({ ...record(), states: store.known(record(), (await view(c)).coins) }));
  const other = device(code.states);
  assert.equal((await other.view(c)).total, 1900 * NOID, 'the code tells the others about both');
});

test('counters that a server invents push out nothing', async () => {
  const invented = Array.from({ length: 60 }, (_, i) => counter(1000 + i));
  const { record, view } = device([counter(1)]);
  await view(chain(START + 100, invented));
  assert.deepEqual(record().states, [counter(1)]);

  const rich = chain(START + 100, invented);
  for (const s of invented) rich.add(at(s), NOID);
  await view(rich); // it even shows money there

  const honest = chain(START + 200);
  honest.add(at(counter(1)), 990 * NOID);
  assert.equal((await view(honest)).total, 990 * NOID);
});

test('an app from before the newer rules refuses a safe instead of showing an empty one', () => {
  const record = device().record();
  const seen = JSON.parse(atob(shareCode(record).slice(10).replace(/-/g, '+').replace(/_/g, '/')));
  assert.equal(seen.terms.signers, undefined);
  assert.equal(written(record).terms.signers, undefined);
  assert.equal(readShareCode(shareCode(record)).id, address);
  assert.equal(validateRecord(JSON.parse(JSON.stringify(written(record)))).id, address);

  const { rules, ...old } = terms;
  const first = validateRecord({ name: 'Old', network: 'node', terms: old });
  assert.notEqual(first.id, address, rules);
  assert.deepEqual(written(first), first, 'older safes are written as before');
  assert.equal(readShareCode(shareCode(first)).id, first.id);
});

test('a speck from a stranger does not hide that a safe has moved on', async () => {
  const c = chain(START + 3 * DAY_BLOCKS);
  const { view } = device();
  c.add(at(counter(7)), 990 * NOID);
  assert.equal((await view(c)).place, 'lost');
  c.add(address, 1);
  c.add(gates[0].address, 1);
  const seen = await view(c);
  assert.equal(seen.place, 'lost');
  assert.equal(seen.requests.length, 0, 'and is no request to a guardian');
});

test('the search finds every payment into a safe, not only the newest', async () => {
  const height = START + 3 * DAY_BLOCKS;
  const c = chain(height);
  const [old, decoy] = [
    [String(5 * NOID), String(START + 2 * DAY_BLOCKS)],
    [String(9 * NOID), String(START + 3 * DAY_BLOCKS)],
  ];
  c.add(at(old), 990 * NOID, Number(old[1]) / 4 + 2);
  c.add(at(decoy), NOID, Number(decoy[1]) / 4 + 2);
  const signer = {
    find: async ({ places }) =>
      places.flatMap(({ slot, owner }) =>
        [old, decoy].filter((s) => at(s) === owner).map((state) => ({ slot, state })),
      ),
  };
  const found = await findSafe({ gateway: c.rpc, signer, record: device().record(), height });
  assert.deepEqual(found, [old, decoy], 'the largest first');

  // One that waits for its turn, 300 days ahead, and a speck in another turn.
  c.add(turnAddress(terms, 300), 5000 * NOID);
  c.add(turnAddress(terms, 200), 50);
  const all = await findSafe({ gateway: c.rpc, signer, record: device().record(), height });
  assert.deepEqual(all, [turnState(terms, 300), old, decoy]);
});

test('a deposit from somebody else is seen without being told, and a busy server costs nothing', async () => {
  const c = chain(START + 100);
  c.add(address, 100 * NOID);
  c.add(turnAddress(terms, 10), 40 * NOID);
  const { store, view } = device();
  assert.equal((await view(c)).total, 140 * NOID);
  assert.equal((await view(c)).total, 140 * NOID, 'and it stays on the screen');

  const busy = { ...c, rpc: (m, p) => (m === 'getSlotsByOwner' ? Promise.reject(new Error('busy')) : c.rpc(m, p)) };
  const other = device();
  assert.equal((await other.view(busy)).total, 100 * NOID);
  assert.equal((await other.view(c)).total, 140 * NOID, 'the next look finds it');
  assert.ok(store.held({ id: address }));
});
