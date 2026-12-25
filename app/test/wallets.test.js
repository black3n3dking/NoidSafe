// Several wallets on one device. Only one is in use, and nothing of the others may be lost or mixed in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../public/js/store.js';

class Memory {
  constructor(entries = [], writes = Infinity) {
    this.map = new Map(entries);
    this.writes = writes;
  }
  get length() {
    return this.map.size;
  }
  key(i) {
    return [...this.map.keys()][i];
  }
  getItem(k) {
    return this.map.get(k) ?? null;
  }
  setItem(k, v) {
    this.spend();
    this.map.set(k, String(v));
  }
  removeItem(k) {
    this.spend();
    this.map.delete(k);
  }
  spend() {
    if (this.writes-- <= 0) throw new Error('the window was closed');
  }
}

const address = (c) => `o1${c.repeat(60)}`;
const fill = (store, name) => {
  store.write('vault', { sealed: name });
  store.write('wallet', { accounts: [{ index: 0, name: 'Account 1', address: address(name) }], active: 0 });
  store.write('list.key', `key of ${name}`);
  store.write('book.node', { [address('z')]: `friend of ${name}` });
};
const shown = (store) =>
  JSON.stringify(
    Object.entries(store.ofWallet())
      .filter(([key]) => key !== 'safes')
      .sort(),
  );

test('a wallet that is put aside comes back exactly as it was', () => {
  const store = new Store(new Memory());
  store.write('theme', 'dark');
  fill(store, 'a');
  const first = shown(store);

  store.swapWallet();
  assert.equal(store.read('vault', null), null);
  assert.deepEqual(store.read('book.node', {}), {}, 'the next wallet sees no contacts of the one before');
  assert.equal(store.read('theme'), 'dark', 'the device keeps its own settings');

  fill(store, 'b');
  const second = shown(store);
  store.swapWallet(address('a'));
  assert.equal(shown(store), first);
  assert.deepEqual(
    store.wallets().map((w) => w.id),
    [address('b')],
  );

  store.swapWallet(address('b'));
  assert.equal(shown(store), second);
  assert.throws(() => store.swapWallet(address('c')), /no longer/);
  assert.equal(store.read('vault').sealed, 'b');
});

test('a safe that a guest added meanwhile is kept', () => {
  const store = new Store(new Memory());
  fill(store, 'a');
  store.write('safes', [{ id: 'one', network: 'node' }]);
  store.swapWallet();
  assert.deepEqual(store.read('safes'), []);
  store.write('safes', [
    { id: 'one', network: 'node' },
    { id: 'two', network: 'node' },
  ]);
  store.swapWallet(address('a'));
  assert.deepEqual(
    store.read('safes').map((r) => r.id),
    ['one', 'two'],
  );
});

test('whenever the window closes during a change, no wallet is lost', () => {
  const start = new Memory();
  const store = new Store(start);
  fill(store, 'a');
  store.swapWallet();
  fill(store, 'b');

  let finished = false;
  for (let writes = 0; !finished; writes++) {
    const memory = new Memory(start.map, writes);
    try {
      new Store(memory).swapWallet(address('a'));
      finished = true;
    } catch (e) {
      assert.match(e.message, /closed/);
    }
    memory.writes = Infinity;
    const after = new Store(memory);
    after.settle();
    const all = [after.read('vault').sealed, ...after.wallets().map((w) => JSON.parse(w.items.vault).sealed)];
    assert.deepEqual(all.sort(), ['a', 'b'], `closed after ${writes} steps`);
    const now = after.read('vault').sealed;
    assert.equal(after.read('list.key'), `key of ${now}`);
    assert.equal(after.read('wallet').accounts[0].address, address(now));
  }
});
