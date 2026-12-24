// NoidSafe's own wallet against a stand-in network that checks every real proof with the official rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from '../server.js';
import { available, createChain } from './chain.js';
import { loadCore } from '../public/js/signer.js';
import { emptyBook, walletTransport } from '../public/js/wallet.js';
import { Network, nodeTransport, remoteProver } from '../public/js/network.js';
import { Store, readSafe, validateRecord } from '../public/js/store.js';
import { findSafe } from '../public/js/find.js';
import {
  lockKey,
  newKey,
  openBackup,
  readBackup,
  sealBackup,
  toHexKey,
  toWords,
  unlockKey,
} from '../public/js/keys.js';
import { DAY_BLOCKS, NO_CAP, NOID, buildSafe } from '../public/js/safe.js';

const wasm = readFileSync(new URL('../public/core.wasm', import.meta.url));
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

// ONLY="part of a name" runs one test, so slow ones can run side by side.
const only = process.env.ONLY;
const run = (name, ...a) => (!only || name.includes(only)) && test(name, ...a);
const skip = !available && 'build core first: cargo build --release';

async function world(t) {
  const chain = createChain();
  const app = createServer({ nodeUrls: [await listen(chain.server)], reuse: 0 });
  const base = await listen(app);

  t.after(() => {
    chain.close();
    app.close();
    app.closeAllConnections();
  });

  const member = async () => {
    const signer = { ...(await loadCore(wasm)), ready() {} };
    const key = newKey();

    let data = emptyBook();
    let unlocks = 0;
    signer.open(key);
    data.accounts.push({ index: 0, address: signer.address(0), name: 'Me' });
    data.known[data.accounts[0].address] = [];
    signer.lock();

    const book = {
      read: () => structuredClone(data),
      write: (v) => {
        data = v;
      },
    };

    const seen = { jobs: [] };
    const prove = remoteProver({ base });

    const rpc = walletTransport({
      gateway: nodeTransport({ base }),
      signer,
      book,
      prove: (job) => {
        seen.jobs.push(job);
        return prove(job);
      },
      unlock: async () => {
        unlocks++;
        signer.open(key);
      },
    });

    return {
      net: new Network(rpc),
      store: new Store(memory()),
      rpc,
      key,
      signer,
      seen,
      address: data.accounts[0].address,
      book: () => data,
      unlocks: () => unlocks,
    };
  };

  return { chain, base, member };
}

run('recovery words and passwords protect the same key', async () => {
  const key = newKey();
  const words = await toWords(key);

  assert.equal(words.length, 24);
  assert.deepEqual(await readBackup(`  ${words.join('  ').toUpperCase()} `), key);
  assert.deepEqual(await readBackup(toHexKey(key)), key);
  assert.equal((await toWords(new Uint8Array(32))).join(' '), `${'abandon '.repeat(23)}art`); // published BIP-39 vector
  await assert.rejects(readBackup(words.slice(1).join(' ')), /24 words/);
  await assert.rejects(readBackup([...words.slice(0, 23), 'zzzz'].join(' ')), /Word 24/);
  await assert.rejects(readBackup([...new Array(24)].map(() => 'zoo').join(' ')), /belong together/);
  const vault = await lockKey(key, 'correct horse');
  assert.ok(!JSON.stringify(vault).includes(toHexKey(key)));
  assert.deepEqual(await unlockKey(vault, 'correct horse'), key);
  await assert.rejects(unlockKey(vault, 'wrong horse'), /not right/);
  await assert.rejects(lockKey(key, 'short'), /8 characters/);
});

run('a family uses a real safe with real proofs', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const [parent, child, aunt, uncle, recovery] = await Promise.all([1, 2, 3, 4, 5].map(member));
  chain.give(parent.address, 600 * NOID);
  chain.give(parent.address, 500 * NOID);
  await parent.net.status();
  await chain.mine();
  assert.equal(parent.book().activity.filter((a) => a.kind === 'received').length, 2);
  const height = (await parent.net.status()).height;

  const terms = {
    beneficiary: child.address,
    recovery: recovery.address,
    signers: [aunt.address, uncle.address],
    start: height,
    period: DAY_BLOCKS,
    endHeight: height + 2 * DAY_BLOCKS + 500,
    limit: 10 * NOID,
    maxFee: NOID / 10,
    maxRequest: NO_CAP,
  };

  const record = validateRecord({ name: 'Test', network: 'node', terms, names: {}, states: [] });
  await parent.net.fund(buildSafe(terms).definition, 1000 * NOID); // needs both coins
  assert.equal(parent.unlocks(), 1);
  assert.equal((await parent.net.status()).balance, 0); // the change is on its way
  await chain.mine();
  assert.ok((await parent.net.status()).balance > 99.9 * NOID);
  assert.deepEqual(
    parent.book().activity.map((a) => a.kind),
    ['sent', 'received', 'received'],
  );

  const view = async (m) => {
    m.store.save(record);
    return readSafe(m.net, m.store, record, (await m.net.status()).height);
  };

  const act = async (m, coin, action) => {
    const r = await m.net.submit(coin, action, await m.net.preview(coin, action));
    await chain.mine();
    return r;
  };

  const balance = async (m) => (await m.net.status()).balance;
  let v = await view(child);
  assert.equal(v.total, 1000 * NOID);
  await act(child, v.coins[0], { payout: { address: child.address, amount: 6 * NOID } });
  assert.equal(await balance(child), 6 * NOID);
  v = await view(aunt);
  assert.ok(v.coins[0].available < 4 * NOID, 'every member sees the counters');
  await assert.rejects(act(child, v.coins[0], { payout: { address: child.address, amount: 6 * NOID } }));
  await assert.rejects(act(child, v.coins[0], { payout: { address: child.address, amount: 50 * NOID } }));
  await assert.rejects(act(aunt, v.coins[0], { payout: { address: aunt.address, amount: NOID } }), /not allowed/);
  await assert.rejects(act(child, v.coins[0], { terminal: true }));

  await act(child, v.coins[0], { payout: { address: v.built.gates[0].address, amount: 50 * NOID } });
  v = await view(uncle);
  assert.deepEqual(
    v.queue.map((q) => [q.stage, q.coin.signer]),
    [[0, aunt.address]],
  );
  await assert.rejects(act(uncle, v.queue[0].coin, { terminal: true }), /not allowed/);
  await act(aunt, v.queue[0].coin, { terminal: true });
  await act(uncle, (await view(uncle)).queue[0].coin, { terminal: true });
  assert.ok((await balance(child)) > 55.9 * NOID);
  v = await view(parent);
  assert.deepEqual(
    v.history.map((x) => [x.kind, x.status]),
    [
      ['request', 'done'],
      ['payment', 'done'],
    ],
  );

  // The next day: a payment that starts a new period survives being confirmed several blocks late.
  await chain.mine(DAY_BLOCKS);
  v = await view(child);
  assert.equal(v.coins[0].available, 10 * NOID);

  const pay = { payout: { address: aunt.address, amount: 9 * NOID } };
  const late = await child.net.preview(v.coins[0], pay);

  await child.net.submit(v.coins[0], pay, late);
  const held = [...chain.mempool];
  chain.mempool.clear();
  await chain.mine(12);
  for (const [k, m] of held) chain.mempool.set(k, m); // delayed 12 blocks
  await chain.mine();
  assert.equal(await balance(aunt), 9 * NOID);
  v = await view(child);
  assert.ok(v.coins[0].available < NOID && v.coins[0].resetsAt > chain.height() + DAY_BLOCKS - 40);

  await assert.rejects(act(recovery, v.coins[0], { terminal: true }));
  await chain.mine(DAY_BLOCKS + 600);
  v = await view(recovery);
  await act(recovery, v.coins[0], { terminal: true });
  assert.ok((await balance(recovery)) > 934 * NOID);
  // Nothing the prover saw contains a key.
  for (const m of [parent, child, aunt])
    for (const job of m.seen.jobs) assert.equal(Buffer.from(job).indexOf(Buffer.from(m.key)), -1);
});

run('lost records: the words, the backup and the blockchain are enough', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const [parent, child, other] = await Promise.all([1, 2, 3].map(member));

  chain.give(parent.address, 500 * NOID);

  const start = chain.height();

  const terms = {
    beneficiary: child.address,
    recovery: child.address,
    signers: [],
    start,
    period: DAY_BLOCKS,
    endHeight: start + 60 * DAY_BLOCKS,
    limit: 12.345678 * NOID,
    maxFee: NOID / 10,
    maxRequest: 12.345678 * NOID,
  };

  const record = validateRecord({ name: 'Test', network: 'node', terms, names: {}, states: [] });
  await parent.net.fund(buildSafe(terms).definition, 400 * NOID);
  await chain.mine();

  const node = `http://127.0.0.1:${chain.server.address().port}`;

  const direct = async (method, params) =>
    (await (await fetch(node, { method: 'POST', body: JSON.stringify({ id: 1, method, params }) })).json()).result;
  // What a new Windows computer has: the wallet from its words, the safe from its backup, and a node that saw none of the payments.
  const fresh = async () => {
    chain.forget();

    const key = await readBackup((await toWords(child.key)).join(' '));
    const saved = await openBackup(key, await sealBackup(key, { safes: [{ ...record, states: [] }] }));

    await assert.rejects(openBackup(other.key, await sealBackup(key, {})), /other words/);

    const r = validateRecord(saved.safes[0]);
    const store = new Store(memory());

    store.save(r);
    assert.equal((await readSafe(child.net, store, r, chain.height())).total, 0, 'nothing is known yet');
    const state = await findSafe({ gateway: direct, signer: child.signer, record: r, height: chain.height() });
    assert.ok(state, 'found on the blockchain alone');
    store.addState(r, state);
    return readSafe(child.net, store, r, chain.height());
  };

  const pay = async (v, amount) => {
    const act = { payout: { address: other.address, amount } };
    await child.net.submit(v.coins[0], act, await child.net.preview(v.coins[0], act));
    await chain.mine();
  };

  child.store.save(record);
  await pay(await readSafe(child.net, child.store, record, chain.height()), 1_234_567); // the first period, an odd amount
  let v = await fresh();
  assert.ok(v.total > 398 * NOID && v.coins[0].available < 11.2 * NOID);
  await pay(v, 2 * NOID);
  v = await fresh(); // a second payment in the same period
  await chain.mine(9 * DAY_BLOCKS + 77); // nobody touches it for nine periods
  v = await fresh();
  assert.equal(v.coins[0].available, terms.limit);
  await pay(v, 5 * NOID);
  v = await fresh(); // starts a new period
  await pay(v, 7_000_001);
  v = await fresh();
  assert.ok(v.coins[0].available < 0.4 * NOID && v.total > 384 * NOID);
  child.store.save(record);
});

run('payments settle, expire honestly and never spend the same coin twice', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const a = await member();
  const b = await member();

  for (let i = 0; i < 20; i++) chain.give(a.address, 10 * NOID); // several pages of inputs
  const seen = await a.net.previewPay(b.address, 150 * NOID);
  await a.net.pay(seen);
  assert.equal((await a.net.status()).balance, 40 * NOID); // 16 of 20 coins are in use
  await assert.rejects(a.net.previewPay(b.address, 100 * NOID), /last payment/);
  await chain.mine();
  assert.equal((await b.net.status()).balance, 150 * NOID);
  const all = await b.net.previewPay(a.address, 'max');
  await b.net.pay(all);
  chain.mempool.clear(); // the network loses it
  await chain.mine(200); // and the time it was valid for passes
  assert.equal((await b.net.status()).balance, 150 * NOID);
  assert.equal(b.book().activity[0].status, 'expired');
  assert.ok(b.book().pending[0].doubt, 'remembered, in case somebody kept it');
  await b.net.pay(await b.net.previewPay(a.address, 'max'));
  await chain.mine();
  assert.equal((await b.net.status()).balance, 0);
  assert.equal(b.book().pending.length, 0);
  await assert.rejects(b.net.previewPay(a.address, 1), /enough/);
});

run('a dishonest or broken prover cannot get anything sent', { skip }, async (t) => {
  const { chain, base, member } = await world(t);
  const a = await member();
  const b = await member();

  chain.give(a.address, 10 * NOID);
  const real = remoteProver({ base });
  a.signer.open(a.key);

  const request = {
    kind: 'pay',
    from: a.address,
    inputs: [{ slot: 1, creation_id: '1', amount: String(NOID) }],
    outputs: [{ slot: 2, amount: String(NOID - 9000), address: b.address }],
    fee: '9000',
    anchor: '11'.repeat(32),
  };

  const { txid } = a.signer.describe(request);
  // Whatever comes back from a dishonest prover, either it is refused or it is exactly the payment that was reviewed.
  let refused = 0;
  for (const at of [0.1, 0.5, 0.9]) {
    const answer = await real(a.signer.begin(0, txid, request));
    answer[Math.floor(answer.length * at)] ^= 1;
    let out;
    try {
      out = a.signer.finish(answer);
    } catch {
      refused++;
      continue;
    }
    assert.equal((await chain.verify(423_001, Buffer.from(out).toString('hex'))).txid, txid);
  }
  assert.ok(refused > 0);
  a.signer.begin(0, txid, request);
  assert.throws(() => a.signer.finish(new Uint8Array(70_000)));
  assert.throws(() => a.signer.finish(new Uint8Array(10)), /nothing/);
  assert.throws(() => a.signer.begin(0, '00'.repeat(32), request), /changed/);
  b.signer.open(b.key);
  assert.throws(() => b.signer.begin(0, txid, request), /not allowed/);
  assert.throws(() => a.signer.describe({ ...request, fee: '1' }), /add up/);
});

run('a new safe can be used in the very next block', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const me = await member();
  const start = chain.height();

  chain.give(me.address, 150 * NOID);
  chain.give(me.address, 50 * NOID);
  assert.equal((await me.net.status()).total, 200 * NOID);

  const terms = {
    beneficiary: me.address,
    recovery: me.address,
    signers: [],
    start,
    period: 30 * DAY_BLOCKS,
    endHeight: start + Math.round(120 * 30.4375 * DAY_BLOCKS),
    limit: 600_000,
    maxFee: 100_000,
    maxRequest: 600_000,
  };

  const record = validateRecord({ name: 'Mine', network: 'node', terms, states: [] });
  const { definition } = buildSafe(terms);
  const at = () => readSafe(me.net, me.store, record, chain.height());

  me.store.save(record);
  await me.net.fund(definition, 80 * NOID);

  const during = await me.net.status();
  const fee = me.book().pending[0].fee;

  assert.equal(during.total, 120 * NOID - fee, 'the change of a payment never disappears from the balance');
  await chain.mine();
  assert.equal((await me.net.status()).total, 120 * NOID - fee);
  let [coin] = (await at()).coins;
  assert.equal(coin.amount, 80 * NOID);
  for (const amount of [600_000, 2 * NOID, 79 * NOID])
    await assert.rejects(me.net.preview(coin, { payout: { address: me.address, amount } }), 'above the limit');

  const act = { payout: { address: me.address, amount: 500_000 } };
  const seen = await me.net.preview(coin, act);

  me.store.addState(record, (await me.net.submit(coin, act, seen)).successor.state);
  await chain.mine();
  const after = await at();
  [coin] = after.coins;
  assert.equal(after.total, 80 * NOID - 500_000 - seen.fee, 'nothing is lost');
  assert.equal(coin.available, 600_000 - 500_000 - seen.fee);
  await assert.rejects(me.net.preview(coin, act), 'the rest of the limit is too small');
  await chain.mine(30 * DAY_BLOCKS);
  assert.equal((await at()).coins[0].available, 600_000, 'the limit comes back');
});
