// NoidSafe's own wallet against a stand-in network that checks every real proof with the official rules.
import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from '../server.js';
import { REFUSED, available, createChain } from './chain.js';
import { loadCore } from '../public/js/signer.js';
import { emptyBook, walletTransport } from '../public/js/wallet.js';
import { Network, nodeTransport, remoteProver } from '../public/js/network.js';
import { Store, paidIn, readSafe, readShareCode, settled, shareCode, validateRecord } from '../public/js/store.js';
import { findSafe } from '../public/js/find.js';
import { nextTurn, turnDefinition, turnState } from '../public/js/turns.js';
import { paymentFile, readPaymentFile, readRequest, requestText } from '../public/js/offline.js';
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

/** `before` and `after`: more nodes for the server to ask, around the real one. */
async function world(t, { height, refused, before = async () => [], after = async () => [] } = {}) {
  const chain = createChain({ ...(height && { height }), refused });
  const node = await listen(chain.server);
  const nodeUrls = [...(await before(node)), node, ...(await after(node))];
  const app = createServer({ nodeUrls, reuse: 0 });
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

    const online = nodeTransport({ base });
    const kept = new Map();
    const place = { offline: false, ahead: 0, resend: [] };

    const rpc = walletTransport({
      gateway: (...a) =>
        place.offline
          ? Promise.reject(Object.assign(new Error('You are offline.'), { offline: true }))
          : (place.way ?? ((ask) => ask()))(() => online(...a), ...a),
      keep: { get: (k) => kept.get(k) ?? null, set: (k, v) => kept.set(k, v), drop: (k) => kept.delete(k) },
      now: () => Date.now() + place.ahead,
      resend: place.resend,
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
      place,
      kept,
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
  const { stretch } = await loadCore(wasm);
  const vault = await lockKey(key, 'correct horse', stretch);
  assert.ok(!JSON.stringify(vault).includes(toHexKey(key)));
  assert.deepEqual(await unlockKey(vault, 'correct horse', stretch), key);
  await assert.rejects(unlockKey(vault, 'wrong horse', stretch), /not right/);
  await assert.rejects(lockKey(key, 'abc', stretch), /4 characters/);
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
    rules: 2,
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
    rules: 2,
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
    const [state] = await findSafe({ gateway: direct, signer: child.signer, record: r, height: chain.height() });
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

run('a safe with a goal is filled bit by bit, and the limit stays the same', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const [saver, child, friend, shop] = await Promise.all([1, 2, 3, 4].map(member));
  for (let i = 0; i < 2; i++) chain.give(saver.address, 50 * NOID);
  chain.give(friend.address, 50 * NOID);

  const start = chain.height();
  const terms = {
    beneficiary: child.address,
    recovery: saver.address,
    signers: [],
    start,
    period: DAY_BLOCKS,
    endHeight: start + 20 * DAY_BLOCKS,
    limit: 10 * NOID,
    maxFee: NOID / 10,
    maxRequest: 10 * NOID,
    rules: 2,
  };
  const goal = 100 * NOID;
  const made = validateRecord({ name: 'House', network: 'node', terms, names: {}, states: [], goal });
  const code = shareCode(made);
  /** A device that was only given the code when the safe was made. */
  const join = (m) => {
    const record = readShareCode(code);
    assert.equal(record.goal, goal);
    m.store.save(record);
    return record;
  };
  const look = async (m, record) => {
    const { height } = await m.net.status();
    return settled(m.store, record, await readSafe(m.net, m.store, record, height), height, m.book());
  };
  const mine = join(saver);
  const theirs = join(child);
  assert.equal((await look(child, theirs)).place, 'empty', 'an empty safe is not a lost one');

  const add = async (m, record, amount) => {
    const v = await look(m, record);
    const noted = paidIn(m.store, record, m.book());
    const { turn } = nextTurn(terms, { coins: v.coins, noted, height: chain.height(), amount });
    const { txid } = await m.net.fund(turnDefinition(terms, turn), amount);
    const key = `funding.node.${record.id}`;
    m.store.write(key, [...m.store.read(key, []), { amount, height: chain.height() + 1, txid, turn }]);
    return turn;
  };
  assert.equal(await add(saver, mine, 20 * NOID), 0);
  assert.equal(await add(saver, mine, 30 * NOID), 2, 'also before the first one is confirmed');
  await chain.mine();
  chain.forget(); // the server knows nothing either

  // The other device was told nothing about the second deposit.
  child.store.swept.clear();
  let v = await look(child, theirs);
  assert.equal(v.place, 'here');
  assert.equal(v.total, 50 * NOID);
  assert.deepEqual(
    v.coins.map((c) => c.available),
    [10 * NOID, 0],
    'only the first one can be spent',
  );
  const pay = async (coin, amount) => {
    const act = { payout: { address: shop.address, amount } };
    const { successor } = await child.net.submit(coin, act, await child.net.preview(coin, act));
    child.store.addState(theirs, successor.state);
    await chain.mine();
  };
  await assert.rejects(pay(v.coins[1], NOID));
  await pay(v.coins[0], 9 * NOID);
  v = await look(child, theirs);
  for (const coin of v.coins) await assert.rejects(pay(coin, 2 * NOID));

  // A friend with a device of their own adds some, and it goes behind the others.
  const known = join(friend);
  friend.store.swept.clear();
  assert.equal(await add(friend, known, 20 * NOID), 5);
  await chain.mine(2 * DAY_BLOCKS + 5);

  // The second deposit has its turn now. The official checker accepts the payment.
  child.store.swept.clear();
  v = await look(child, theirs);
  const second = v.coins.find((c) => c.amount === 30 * NOID);
  assert.equal(second.available, 10 * NOID);
  await pay(second, 9 * NOID);
  assert.equal((await shop.net.status()).balance, 18 * NOID);

  // A new computer with nothing but the code and a node that saw no payment.
  chain.forget();
  const node = `http://127.0.0.1:${chain.server.address().port}`;
  const gateway = async (method, params) =>
    (await (await fetch(node, { method: 'POST', body: JSON.stringify({ id: 1, method, params }) })).json()).result;
  const height = chain.height();
  const states = await findSafe({ gateway, signer: child.signer, record: readShareCode(code), height });
  assert.equal(states.length, 3);
  assert.ok(states.some((x) => x.join() === turnState(terms, 5).join()));
  const store = new Store(memory());
  const again = readShareCode(code);
  store.save(again);
  for (const x of states) store.addState(again, x);
  const all = await readSafe(child.net, store, again, height);
  assert.ok(all.total > 51.9 * NOID && all.total < 52 * NOID);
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

run('without internet: a request, a signed payment, and whoever is online first sends it', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const [a, b, c] = [await member(), await member(), await member()];
  const pay = async (to, amount, net) => {
    const p = await a.rpc('walletPreviewOffline', [to, amount, net]);
    return { p, bytes: await a.rpc('walletSignOffline', [p.txid]) };
  };

  chain.give(a.address, 10 * NOID);
  chain.give(a.address, 20 * NOID);
  chain.give(a.address, 5 * NOID);
  await chain.mine(10); // away from the edge of an epoch
  for (const m of [a, b, c]) await m.net.status();

  // The one who pays has no internet. The request goes through the QR code and back.
  a.place.offline = true;
  const { net } = await b.rpc('walletAsk');
  const scanned = readRequest(requestText({ address: b.address, amount: 12 * NOID, net }));
  assert.deepEqual(scanned, { address: b.address, amount: 12 * NOID, net });
  await assert.rejects(a.net.previewPay(b.address, NOID), (e) => e.offline);
  const one = await pay(scanned.address, scanned.amount, scanned.net);
  assert.equal(a.seen.jobs.length, 0, 'no server was asked for the proof');
  assert.equal(chain.mempool.size, 0);

  // Only the right person can take it, and only undamaged.
  const file = readPaymentFile(paymentFile(Buffer.from(one.bytes).toString('hex')));
  assert.deepEqual(file, one.bytes);
  const broken = file.slice();
  broken[broken.length >> 1] ^= 1;
  await assert.rejects(b.rpc('walletAccept', [broken]), /damaged or false/);
  await assert.rejects(c.rpc('walletAccept', [file]), /somebody else/);
  await assert.rejects(a.rpc('walletAccept', [file]), /your own/);
  assert.equal((await b.rpc('walletAccept', [file])).status, 'sent');
  await assert.rejects(b.rpc('walletAccept', [file]), /already have/);
  await chain.mine();
  assert.equal((await b.net.status()).balance, 12 * NOID);
  assert.deepEqual([b.book().incoming.length, b.kept.size], [0, 0]);

  // A second one cannot use the same coins. Both are offline now, and the one who pays is back first.
  b.place.offline = true;
  await assert.rejects(pay(b.address, 16 * NOID, (await b.rpc('walletAsk')).net), /last payment/);
  const two = await pay(b.address, 6 * NOID, (await b.rpc('walletAsk')).net);
  assert.equal((await b.rpc('walletAccept', [two.bytes])).status, 'waiting');
  const inputs = a.book().pending.flatMap((p) => p.inputs);
  assert.equal(new Set(inputs).size, inputs.length);
  a.place.offline = false;
  await a.net.status();
  assert.equal(chain.mempool.size, 1);
  await chain.mine();
  assert.deepEqual([(await a.net.status()).total > 16 * NOID, a.book().pending.length, a.kept.size], [true, 0, 0]);
  b.place.offline = false;
  await b.net.status();
  assert.equal((await b.net.status()).balance, 18 * NOID);
  assert.equal(b.book().incoming.length, 0);

  // The file is opened only after the payment has arrived.
  assert.equal((await b.rpc('walletAccept', [two.bytes])).status, 'done');
  b.place.offline = true;
  await assert.rejects(b.rpc('walletAccept', [two.bytes]), /already arrived/);
  assert.deepEqual([b.book().incoming.length, b.kept.size], [0, 0]);
});

/** A way to `target` that can break off, or stop following the network and still answer, like a public node once did. */
async function way(t, target) {
  const state = { mode: 'on', tip: 0, swallowed: 0 };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { id, method } = JSON.parse(body);
    const say = (result) => res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    if (state.mode === 'gone') return req.socket.destroy();
    if (state.mode === 'frozen') {
      if (method.endsWith('getContractProtocol'))
        return say({ tip_height: state.tip, runtime_available: true, abi_version: 3 });
      if (method.endsWith('submitTxIntent')) return (state.swallowed++, say('f'.repeat(64)));
      if (/getTx|getMempoolEntry/.test(method)) return say(null);
      if (method.endsWith('getSlotsByOwner')) return say([]);
    }
    const r = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    res.end(await r.text());
  });
  const url = await listen(server);
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return { url, state };
}

run(
  'without internet: it arrives although one of the server’s nodes is frozen and the other breaks off',
  { skip },
  async (t) => {
    let good;
    let frozen;
    const now = Math.floor(424_000 + (Date.now() - Date.UTC(2026, 11, 24, 9, 23, 28)) / 30_000);
    const { chain, member } = await world(t, {
      height: Math.floor(now / 144) * 144 + 2,
      before: async (node) => {
        good = await way(t, node);
        frozen = await way(t, node);
        frozen.state.mode = 'frozen';
        return [good.url, frozen.url];
      },
    });
    frozen.state.tip = chain.height() - 312;

    const [a, b] = [await member(), await member()];
    chain.give(a.address, 10 * NOID);
    await chain.mine(10);
    for (const m of [a, b]) await m.net.status();

    // Both are offline. The payment is signed, shown and scanned.
    a.place.offline = b.place.offline = true;
    const p = await a.rpc('walletPreviewOffline', [b.address, 6 * NOID, (await b.rpc('walletAsk', [true])).net]);
    const bytes = await a.rpc('walletSignOffline', [p.txid]);
    assert.equal((await b.rpc('walletAccept', [bytes])).status, 'waiting');
    assert.equal(a.book().pending[0].taken, undefined, 'nobody has it yet');

    // The good node breaks off for a moment, just when the payer is back.
    good.state.mode = 'gone';
    a.place.offline = false;
    await a.net.status().catch(() => {});
    good.state.mode = 'on';
    await a.net.status();
    assert.equal(frozen.state.swallowed, 0, 'nothing was handed to the frozen node');
    assert.equal(chain.mempool.size, 1);
    assert.equal(a.book().pending[0].taken, true, 'the payer sees that it is on its way');

    b.place.offline = false;
    await b.net.status();
    assert.equal(b.book().incoming[0].status, 'sent', 'and so does the receiver');
    await chain.mine();
    assert.equal((await b.net.status()).balance, 6 * NOID);
    await a.net.status();
    assert.deepEqual([a.book().pending.length, b.book().incoming.length], [0, 0]);
    assert.equal(a.book().activity[0].status, 'done');
  },
);

run(
  'without internet: a signed payment goes out after a change of accounts, and a refusal is told',
  { skip },
  async (t) => {
    const { chain, member } = await world(t);
    const [a, b] = [await member(), await member()];
    chain.give(a.address, 10 * NOID);
    await chain.mine(10);
    await a.net.status();
    await b.net.status();
    a.place.offline = true;
    const p = await a.rpc('walletPreviewOffline', [b.address, 6 * NOID, (await b.rpc('walletAsk')).net]);
    await a.rpc('walletSignOffline', [p.txid]);

    a.book().accounts.push({ index: 1, address: b.address, name: 'Another' });
    await a.rpc('walletSetActiveAddress', [1]);
    a.place.offline = false;
    await a.net.status();
    assert.equal(chain.mempool.size, 1);
    assert.equal(a.book().pending[0].taken, true);

    // Something else takes the place that the payment needs, so the network throws it out and refuses it from then on.
    const { inputs } = a.book().pending[0];
    chain.mempool.clear();
    const slot = Number(inputs[0].split(':')[0]);
    const coin = chain.coins.get(slot);
    chain.coins.set(slot, { ...coin, value: coin.value + 1 });
    await a.net.status();
    assert.equal(a.book().pending[0].taken, true, 'one refusal may only be a block that came in between');
    await a.net.status();
    assert.equal(a.book().pending[0].taken, false);
  },
);

run('a payment of everything is settled although the node has forgotten it', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const [a, b] = [await member(), await member()];
  chain.give(a.address, 10 * NOID);
  await chain.mine(10);
  await a.net.status();
  await b.net.status();
  a.place.offline = true;
  const p = await a.rpc('walletPreviewOffline', [b.address, 'max', (await b.rpc('walletAsk')).net]);
  await b.rpc('walletAccept', [await a.rpc('walletSignOffline', [p.txid])]);
  await chain.mine();
  chain.txs.clear(); // public nodes only remember the last payments

  a.place.offline = false;
  await a.net.status();
  assert.deepEqual([a.book().pending.length, a.book().activity[0].status], [0, 'done']);
  await b.net.status();
  assert.equal(b.book().incoming.length, 0);
});

run('a server that fell behind changes nothing in the wallet', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const a = await member();
  chain.give(a.address, 10 * NOID);
  await chain.mine(10);
  await a.net.status();
  const before = structuredClone(a.book());
  a.book().near.height += 300; // what this device saw a few minutes ago
  await assert.rejects(a.rpc('walletGetBalance'), (e) => e.offline && /behind the network/.test(e.message));
  assert.deepEqual(a.book().known, before.known);
  assert.deepEqual(a.book().activity, before.activity);
  assert.ok(chain.height());
});

run('without internet: too late, spent elsewhere, or a false request', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const [a, b] = [await member(), await member()];
  chain.give(a.address, 10 * NOID);
  await chain.mine(10);
  await a.net.status();
  await b.net.status();
  a.place.offline = true;
  const { net } = await b.rpc('walletAsk');

  // What a request claims is checked against what this device knows.
  const ask = (x) => a.rpc('walletPreviewOffline', [b.address, NOID, { ...net, ...x }]);
  await assert.rejects(ask({ height: net.height + 1000 }), /does not fit/);
  await assert.rejects(ask({ fee: 2_000_000 }), /unusually high/);
  await assert.rejects(ask({ height: 143 }), /does not fit/);

  // A payment into a place where the receiver already has money cannot work, and must not look as if it had arrived.
  const c = await member();
  chain.give(c.address, 10 * NOID);
  chain.give(b.address, NOID);
  await c.net.status();
  c.place.offline = true;
  const older = [...chain.coins.values()].find((coin) => coin.owner === b.address);
  const slots = [older.slot_index, net.slots[1]];
  const trick = await c.rpc('walletPreviewOffline', [b.address, NOID, { ...net, slots }]);
  const useless = await c.rpc('walletSignOffline', [trick.txid]);
  await assert.rejects(b.rpc('walletAccept', [useless]), /cannot work/);
  assert.equal(b.kept.size, 0);
  chain.coins.delete(older.slot_index);

  // The same coins are spent from another device, so the payment that was handed over is worth nothing.
  const p = await ask({});
  const bytes = await a.rpc('walletSignOffline', [p.txid]);
  for (const coin of [...chain.coins.values()]) if (coin.owner === a.address) chain.coins.delete(coin.slot_index);
  assert.equal((await b.rpc('walletAccept', [bytes])).status, 'refused');
  assert.equal((await b.net.status()).balance, 0);
  await chain.mine(150);
  await b.net.status();
  assert.deepEqual([b.book().incoming[0].status, b.kept.size], ['failed', 0]);
  await b.rpc('walletForget', [p.txid]);
  assert.equal(b.book().incoming.length, 0);

  // After the epoch nothing can be signed from memory, and an old payment is not taken.
  a.place.ahead = b.place.ahead = 72 * 60_000;
  await assert.rejects(a.rpc('walletPreviewOffline', [b.address, NOID, null]), /not settled|needs the internet/);
  b.place.ahead += 30 * 60_000;
  await assert.rejects(b.rpc('walletAccept', [bytes]), /too late/);
});

run(
  'a slow phone and public nodes that refuse most questions: safes and offline payments still work',
  { skip },
  async (t) => {
    // Four minutes before the network changes its stamp.
    const { chain, member } = await world(t, { refused: REFUSED, height: 144 * 2938 + 124 });
    const [payer, shop, owner] = await Promise.all([1, 2, 3].map(member));
    for (const m of [payer, owner]) chain.give(m.address, 50 * NOID);
    for (const m of [payer, shop, owner]) await m.net.status();

    // A payment out of a safe, and one that starts a new period.
    const start = chain.height();
    const terms = {
      beneficiary: owner.address,
      recovery: owner.address,
      signers: [],
      start,
      period: DAY_BLOCKS,
      endHeight: start + 20 * DAY_BLOCKS,
      limit: 5 * NOID,
      maxFee: NOID / 10,
      maxRequest: 5 * NOID,
      rules: 2,
    };
    const record = validateRecord({ name: 'Own', network: 'node', terms, names: {}, states: [] });
    owner.store.save(record);
    await owner.net.fund(buildSafe(terms).definition, 20 * NOID);
    await chain.mine();
    const spend = async (amount) => {
      const { height } = await owner.net.status();
      const v = await readSafe(owner.net, owner.store, record, height);
      const act = { payout: { address: shop.address, amount } };
      const { successor } = await owner.net.submit(v.coins[0], act, await owner.net.preview(v.coins[0], act));
      owner.store.addState(record, successor.state);
      await chain.mine();
    };
    // Both choose the same place by chance. The second payment comes from there, so it has to take another one.
    const chance = Math.random;
    t.after(() => (Math.random = chance));
    Math.random = () => 0.3;
    await spend(2 * NOID);
    await spend(NOID);
    Math.random = chance;
    assert.equal((await shop.net.status()).balance, 3 * NOID);

    // Both go offline. Signing takes three minutes, and the blocks come late: the clock says the time is over, the network does not.
    await payer.net.status();
    await shop.net.status();
    payer.place.offline = shop.place.offline = true;
    const { net } = await shop.rpc('walletAsk', [true]);
    const p = await payer.rpc('walletPreviewOffline', [shop.address, 6 * NOID, net]);
    const bytes = await payer.rpc('walletSignOffline', [p.txid]);
    shop.place.ahead = payer.place.ahead = 12 * 60_000;
    assert.equal((await shop.rpc('walletAccept', [bytes])).status, 'waiting', 'a guess does not turn it away');
    shop.place.offline = false;
    await shop.net.status();
    assert.equal(shop.book().incoming[0].status, 'sent');
    await chain.mine();
    assert.equal((await shop.net.status()).balance, 9 * NOID);

    // The payer is still offline when the stamp has changed. It cannot sign, says why, and keeps the payment for later.
    payer.place.ahead = 60 * 60_000;
    await assert.rejects(
      payer.rpc('walletPreviewOffline', [shop.address, NOID, null]),
      (e) => e.stale || /not settled/.test(e),
    );
    await payer.rpc('walletLater', [shop.address, NOID]);
    const [note] = payer.book().later;
    assert.deepEqual([note.to, note.amount, note.from], [shop.address, NOID, payer.address]);
    payer.place.offline = false;
    await payer.net.status();
    await payer.net.pay(await payer.net.previewPay(note.to, note.amount));
    await payer.rpc('walletForgetLater', [note.id]);
    assert.equal(payer.book().later.length, 0);

    // A phone that was never online since the change does not know the stamp, and takes the payment all the same.
    await chain.mine(30);
    const late = await member();
    await payer.net.status();
    payer.place.offline = late.place.offline = true;
    const q = await payer.rpc('walletPreviewOffline', [late.address, 2 * NOID, null]);
    const handed = await payer.rpc('walletSignOffline', [q.txid]);
    assert.equal((await late.rpc('walletAccept', [handed])).status, 'waiting');
    assert.equal(late.book().incoming[0].until, undefined, 'it does not claim to know how long it is good for');
    late.place.offline = false;
    await late.net.status();
    await chain.mine();
    assert.equal((await late.net.status()).balance, 2 * NOID);
  },
);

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
    rules: 2,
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

run('a connection that breaks while paying: the same payment goes out again, and only once', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const lost = () => Object.assign(new Error('You are offline.'), { offline: true });

  // The first tries never arrive, or arrive although their answer is lost, or are even in a block by then.
  for (const how of ['never', 'answer', 'block']) {
    const [me, bob] = [await member(), await member()];
    me.place.resend.push(1, 1, 1);
    for (let i = 0; i < 3; i++) chain.give(me.address, 50 * NOID);
    const handed = [];
    me.place.way = async (ask, method, params) => {
      if (method !== 'submitTxIntent') return ask();
      handed.push(params[0]);
      if (handed.length > 2) return ask();
      if (how !== 'never' && handed.length === 1) await ask();
      if (how === 'block' && handed.length === 1) await chain.mine();
      throw lost();
    };
    const { txid } = await me.net.pay(await me.net.previewPay(bob.address, 5 * NOID));
    assert.ok(txid);
    assert.equal(handed.length, 3, how);
    assert.equal(new Set(handed).size, 1, 'always the very same payment');
    await chain.mine();
    assert.equal((await bob.net.status()).balance, 5 * NOID, how);
    assert.equal(me.seen.jobs.length, 1, 'signed once');
  }

  // Nobody comes back: it says so, and no button may start a new payment for it.
  const [me, bob] = [await member(), await member()];
  me.place.resend.push(1, 1);
  chain.give(me.address, 50 * NOID);
  let tries = 0;
  me.place.way = (ask, method) => (method === 'submitTxIntent' ? (tries++, Promise.reject(lost())) : ask());
  const seen = await me.net.previewPay(bob.address, 5 * NOID);
  await assert.rejects(me.net.pay(seen), (e) => e.signed && e.offline && /by itself/.test(e.message));
  assert.equal(tries, 3);

  // It can still pay without internet, with the same coin, so that only one of the two can go through.
  const first = me.book().pending[0];
  const offline = await me.net.rpc('walletPreviewOffline', [bob.address, 5 * NOID, null]);
  assert.equal(offline.again, false);
  await me.net.rpc('walletSignOffline', [offline.txid]);
  assert.ok(
    me
      .book()
      .pending.at(-1)
      .inputs.some((i) => first.inputs.includes(i)),
  );
});
