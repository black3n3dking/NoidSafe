// A wallet that comes from the official app brings all its addresses along.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AHEAD, findAccounts, reachable } from '../public/js/accounts.js';

const coin = { slot_index: 7, creation_id: '9', value: 5, empty: false };
const nothing = { slot_index: 0, creation_id: 0, value: 0, empty: false };
const away = () => Promise.reject(new Error('No connection.'));

/** A network where address `a5` belongs to number 5. */
function network({ noid = [], tokens = [], explorer = true, broken = [] }) {
  const asked = [];
  const gateway = async (method, [address]) => {
    const n = Number(address.slice(1));
    if (broken.includes(n)) return away();
    if (method === 'getSlotsByOwner') {
      asked.push(n);
      return noid.includes(n) ? [coin] : [nothing];
    }
    if (method === 'tokenList') return explorer ? (tokens.includes(n) ? [{ asset: 'x', units: '5' }] : []) : away();
    if (method === 'getNativeHoldings') return { holdings: tokens.includes(n) ? [{ kind: 2 }] : [], next: null };
    assert.fail(method);
  };
  return { gateway, asked };
}
const search = (net, known = [0]) => findAccounts({ gateway: net.gateway, address: async (i) => `a${i}`, known });
const numbers = (r) => r.found.map((a) => a.index);

test('every address with NOID or tokens is found, also after empty ones', async () => {
  const net = network({ noid: [0, 1, 7, 26], tokens: [2, 40] });
  const r = await search(net);
  assert.deepEqual(numbers(r), [1, 2, 7, 26, 40]);
  assert.ok(r.complete);
  assert.equal(Math.max(...net.asked), 60, 'twenty empty ones after the last end it');
  assert.ok(!net.asked.includes(0), 'the ones in the list are not asked about again');
});

test('an empty wallet costs few questions, and a node alone can tell tokens too', async () => {
  const net = network({});
  assert.deepEqual(await search(net), { found: [], complete: true });
  assert.equal(net.asked.length, 20);
  assert.deepEqual(numbers(await search(network({ tokens: [3], explorer: false }))), [3]);
  assert.deepEqual(
    numbers(await search(network({ noid: [32] }), [0, 1, 15])),
    [32],
    'it goes on after the last known one',
  );
});

test('a server that claims every address is in use cannot fill the list', async () => {
  const { found } = await search(network({ noid: Array.from({ length: 1100 }, (_, i) => i) }));
  assert.ok(found.length < 60, String(found.length));
});

test('what could not be asked is never taken for empty', async () => {
  const some = await search(network({ noid: [1, 9], broken: [4] }));
  assert.deepEqual([numbers(some), some.complete], [[1, 9], false]);

  const none = network({ broken: Array.from({ length: 99 }, (_, i) => i) });
  assert.deepEqual(await search(none), { found: [], complete: false });
});

test('a wallet that is locked meanwhile ends the search', async () => {
  const address = async (i) => (i > 6 ? Promise.reject(new Error('locked')) : `a${i}`);
  await assert.rejects(findAccounts({ gateway: network({ noid: [1] }).gateway, address, known: [0] }), /locked/);
});

test('a new account is only offered where a recovery phrase alone would find it again', async () => {
  assert.equal(reachable(1, [0]), true);
  assert.equal(reachable(AHEAD, [0]), true);
  assert.equal(reachable(AHEAD + 1, [0]), false);
  assert.equal(reachable(AHEAD + 1, [0, 3]), true);
  assert.equal(reachable(1001, [1000]), false);
});
