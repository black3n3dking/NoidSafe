// People with devices, a prover, and a server that keeps lists in memory. For the tests of the online list.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from '../server.js';
import { answer as reply } from '../lists.js';
import { available } from './chain.js';
import { newKey } from '../public/js/keys.js';
import { loadCore } from '../public/js/signer.js';
import { emptyBook, walletTransport } from '../public/js/wallet.js';
import { remoteProver } from '../public/js/network.js';
import { myLists } from '../public/js/lists.js';
import { Store, validateRecord } from '../public/js/store.js';
import { DAY_BLOCKS, NOID, NO_CAP } from '../public/js/safe.js';

export const skip = !available && 'needs the prover: cargo build --release in core/';
export const wasm = readFileSync(new URL('../public/core.wasm', import.meta.url));
export const core = await loadCore(wasm);
export const answer = (store, question) => reply(store, question, core);

/** Storage in memory that behaves like the real ones. */
function memoryStore() {
  const boxes = new Map();
  let count = 0;

  return {
    boxes,
    read: async (key) => boxes.get(key) ?? null,
    write: async (key, body, tag) => {
      if ((boxes.get(key)?.tag ?? null) !== tag) return false;
      boxes.set(key, { body, tag: `t${++count}` });
      return `t${count}`;
    },
    remove: async (key) => void boxes.delete(key),
  };
}

function browser() {
  const kept = new Map();
  return {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => kept.set(k, v),
    removeItem: (k) => kept.delete(k),
  };
}

export async function world(t) {
  const app = createServer({ lists: null });
  await new Promise((yes) => app.listen(0, '127.0.0.1', yes));
  t.after(() => {
    app.close();
    app.closeAllConnections();
  });

  const prove = remoteProver({ base: `http://127.0.0.1:${app.address().port}` });
  const server = memoryStore();

  /** One device. The same key on two devices is one person. */
  const device = async (key = newKey(), ask = (question) => answer(server, structuredClone(question))) => {
    const signer = { ...(await loadCore(wasm)), ready() {} };
    const store = new Store(browser());
    signer.open(key);
    const address = signer.address(0);
    let book = { ...emptyBook(), accounts: [{ index: 0, address, name: 'Account 1' }] };

    const rpc = walletTransport({
      gateway: async () => assert.fail('a card needs nothing from the network'),
      signer,
      prove,
      unlock: async () => assert.fail('the wallet is open'),
      book: { read: () => structuredClone(book), write: (v) => (book = v) },
    });

    const lists = myLists({
      store,
      ask,
      signer,
      introduce: (index, anchor) => rpc('walletIntroduce', [index, anchor]),
      accounts: () => book.accounts,
      addAccounts: (list) => {
        const news = list.filter((a) => !book.accounts.some((x) => x.index === a.index));
        book = { ...book, accounts: [...book.accounts, ...news] };
      },
    });

    await lists.open(key);
    return {
      key,
      address,
      signer,
      store,
      lists,
      rpc,
      accounts: () => book.accounts,
      book: () => book,
      setBook: (b) => (book = b),
    };
  };

  return { server, device };
}

export const family = (child, recovery, aunt, name = 'For Zuri') =>
  validateRecord({
    name,
    network: 'node',
    states: [],
    names: {},
    terms: {
      beneficiary: child,
      recovery,
      signers: [aunt],
      start: 424_000,
      period: 30 * DAY_BLOCKS,
      endHeight: 424_000 + 3650 * DAY_BLOCKS,
      limit: 10 * NOID,
      maxFee: NOID / 10,
      maxRequest: NO_CAP,
      rules: 2,
    },
  });

export const make = (person, record) => {
  person.store.save(record);
  person.store.write(`handed.${record.id}`, false);
};
