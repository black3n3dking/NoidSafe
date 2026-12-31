// A NoidSafe server that lies. Each test is an attack that must fail: false block numbers, kept payments, raised fees, and
// answers made to break the signer. The chain is private, and every signature and proof is real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from '../server.js';
import { available, createChain } from './chain.js';
import { newKey } from '../public/js/keys.js';
import { loadCore } from '../public/js/signer.js';
import { emptyBook, walletTransport } from '../public/js/wallet.js';
import { Network, nodeTransport, remoteProver } from '../public/js/network.js';
import { believable, heightCheck } from '../public/js/clock.js';
import { DAY_BLOCKS, NOID, NO_CAP } from '../public/js/safe.js';
import { Store, readSafe, validateRecord } from '../public/js/store.js';

const skip = !available && 'needs the checker: cargo build --release in core/';
const wasm = readFileSync(new URL('../public/core.wasm', import.meta.url));
const HOUR = 3_600_000;

const listen = (server) =>
  new Promise((yes) => server.listen(0, '127.0.0.1', () => yes(`http://127.0.0.1:${server.address().port}`)));

/** A private chain, and people whose view of it passes through `lie`. */
async function world(t) {
  const chain = createChain();
  const app = createServer({ nodeUrls: [await listen(chain.server)], reuse: 0 });
  const base = await listen(app);
  const clock = { now: Date.now() };

  t.after(() => {
    chain.close();
    app.close();
    app.closeAllConnections();
  });

  const member = async (lie = (honest) => honest, options, key = newKey()) => {
    const signer = { ...(await loadCore(wasm)), ready() {} };
    let data = emptyBook();

    signer.open(key);
    const address = signer.address(0);
    data.accounts.push({ index: 0, address, name: 'Me' });
    data.known[address] = [];

    const rpc = walletTransport({
      gateway: lie(nodeTransport({ base })),
      signer,
      prove: remoteProver({ base }),
      unlock: async () => signer.open(key),
      now: () => clock.now,
      book: {
        read: () => structuredClone(data),
        write: (v) => {
          data = v;
        },
      },
    });

    return { net: new Network(rpc, options), address, key, book: () => data };
  };

  return { chain, base, clock, member };
}

/** Keeps the first signed payment, says that it failed, and can hide the coins it used. */
function thief() {
  const kept = { payment: null, hidden: new Set() };

  const lie = (honest) => async (method, params) => {
    if (method === 'submitTxIntent' && !kept.payment) {
      kept.payment = params[0];
      throw new Error('The network said: temporarily unavailable');
    }
    const answer = await honest(method, params);
    return method === 'getSlotsByOwner' ? answer.filter((c) => !kept.hidden.has(c.slot_index)) : answer;
  };

  return { kept, lie };
}

test('a false block number is recognised, today and after decades', () => {
  const start = Date.UTC(2026, 11, 24, 9, 23, 28);
  const at = (days) => start + days * 24 * HOUR;

  for (const days of [0, 1, 30, 365, 3650, 18_250]) {
    const height = 424_000 + days * DAY_BLOCKS;

    assert.ok(believable(height, at(days)), `the truth after ${days} days`);
    assert.ok(believable(Math.round(height + days * DAY_BLOCKS * 0.005), at(days)), 'blocks that ran a little fast');
    for (const wrong of [-0.02, 0.02])
      assert.ok(
        !believable(Math.round(height + 3 * DAY_BLOCKS * Math.sign(wrong) + days * DAY_BLOCKS * wrong), at(days)),
      );
  }
});

test('the own node decides when it has an answer', async () => {
  const check = heightCheck(async () => 1000);

  await check(1005);
  await assert.rejects(check(424_000), /disagree/);
  await assert.rejects(heightCheck()(1000), /block number/);
});

test('nothing starts from a false block number', { skip }, async (t) => {
  const { chain, member } = await world(t);
  let by = 0;

  const lie = (honest) => async (method, params) => {
    const answer = await honest(method, params);
    return method === 'getContractProtocol' ? { ...answer, tip_height: answer.tip_height + by } : answer;
  };

  const me = await member(lie, { checkHeight: heightCheck(async () => chain.height()) });

  await me.net.status();
  for (by of [-300_000, 300_000]) await assert.rejects(me.net.status(), /current block/);
});

test('a payment the server kept can never be paid a second time', { skip }, async (t) => {
  const { chain, base, clock, member } = await world(t);
  const bob = await member();
  const submit = (payment) => nodeTransport({ base })('submitTxIntent', [payment]);
  const received = async () => (await bob.net.status()).balance;

  await t.test('when the server says that it failed', async () => {
    const { kept, lie } = thief();
    const me = await member(lie);
    const before = await received();

    for (let i = 0; i < 2; i++) chain.give(me.address, 100 * NOID);
    await assert.rejects(me.net.pay(await me.net.previewPay(bob.address, 90 * NOID)), /unavailable/);
    await me.net.pay(await me.net.previewPay(bob.address, 90 * NOID));
    await submit(kept.payment).catch(() => {});
    await chain.mine();
    await submit(kept.payment).catch(() => {});
    await chain.mine();
    assert.equal((await received()) - before, 90 * NOID);
  });

  await t.test('when it also hides the coins', async () => {
    const { kept, lie } = thief();
    const me = await member(lie);
    const before = await received();

    for (let i = 0; i < 2; i++) chain.give(me.address, 100 * NOID);
    await assert.rejects(me.net.pay(await me.net.previewPay(bob.address, 90 * NOID)), /unavailable/);
    for (const c of (await chain.verify(chain.height() + 1, kept.payment)).inputs) kept.hidden.add(c.slot);
    await me.net.status();
    const seen = await me.net.previewPay(bob.address, 90 * NOID);
    assert.equal(seen.again, true, 'the person reads that both may be paid, and decides');
    await assert.rejects(me.net.pay({ ...seen, again: false }), /may still arrive/, 'never without having read it');
    assert.equal(me.book().pending[0].lost, true, 'shown as uncertain, not as sent');
    assert.ok(!me.book().activity.some((a) => a.kind === 'sent'));
    await submit(kept.payment);
    await chain.mine();
    assert.equal((await received()) - before, 90 * NOID);
  });

  await t.test('and an honest failure costs nothing', async () => {
    const { lie } = thief();
    const me = await member(lie);

    for (let i = 0; i < 2; i++) chain.give(me.address, 100 * NOID);
    await assert.rejects(me.net.pay(await me.net.previewPay(bob.address, 5 * NOID)), /unavailable/);
    assert.equal((await me.net.status()).balance, 200 * NOID, 'the money is still there');
    await chain.mine(150);
    clock.now += 4 * HOUR;
    await me.net.status();
    assert.equal(me.book().pending.length, 0, 'and later nothing is left of the attempt');
  });
});

test('a safe is never made to pay twice either', { skip }, async (t) => {
  const { chain, base, clock, member } = await world(t);
  const [bob, aunt] = [await member(), await member()];
  let kept = null;
  let hidden = null;
  let hide = true;
  let holdBack = false;

  const child = await member((honest) => async (method, params) => {
    if (method === 'submitTxIntent' && holdBack) {
      const { txid, inputs } = await chain.verify(chain.height() + 1, params[0]);
      [kept, hidden, hide, holdBack] = [params[0], inputs[0].slot, true, false];
      return txid;
    }
    if (method === 'submitTxIntent' && !kept) {
      kept = params[0];
      hidden = (await chain.verify(chain.height() + 1, kept)).inputs[0].slot;
      throw new Error('The network said: temporarily unavailable');
    }
    const answer = await honest(method, params);
    return method === 'getObjectInstances' && hidden !== null && hide
      ? { ...answer, slots: answer.slots.filter((c) => c.slot_index !== hidden) }
      : answer;
  });

  const start = chain.height();

  const record = validateRecord({
    name: 'Two deposits',
    network: 'node',
    states: [],
    names: {},
    terms: {
      beneficiary: child.address,
      recovery: aunt.address,
      signers: [aunt.address],
      start,
      period: 30 * DAY_BLOCKS,
      endHeight: start + 3650 * DAY_BLOCKS,
      limit: 10 * NOID,
      maxFee: NOID / 10,
      maxRequest: NO_CAP,
      rules: 2,
    },
  });

  for (let i = 0; i < 2; i++) chain.give(record.id, 100 * NOID);

  const boxes = new Map();

  const store = new Store({
    getItem: (k) => boxes.get(k) ?? null,
    setItem: (k, v) => boxes.set(k, v),
    removeItem: (k) => boxes.delete(k),
  });

  store.save(record);

  const review = async (amount = 8) => {
    const view = await readSafe(child.net, store, store.get('node', record.id), chain.height());
    const action = { payout: { address: bob.address, amount: amount * NOID } };
    return [view.coins[0], action, await child.net.preview(view.coins[0], action)];
  };
  const pay = async (amount) => child.net.submit(...(await review(amount)));

  const received = async () => (await bob.net.status()).balance;

  await assert.rejects(pay(), /unavailable/);
  const [coin, action, seen] = await review();
  assert.equal(seen.again, true, 'the other deposit could pay a second time, and the person reads it');
  await assert.rejects(child.net.submit(coin, action, { ...seen, again: false }), /may still arrive/, 'never unseen');
  await nodeTransport({ base })('submitTxIntent', [kept]);
  await chain.mine();
  await assert.rejects(pay(), /went through after all/, 'and the person is told');
  assert.equal(await received(), 8 * NOID);

  hide = false;
  await pay(1); // a new payment, now that they know
  await chain.mine();
  assert.equal(await received(), 9 * NOID);

  // An attempt that honestly failed is over after a few hours.
  kept = null;
  await assert.rejects(pay(1), /unavailable/);
  hidden = null;
  await chain.mine(150);
  clock.now += 4 * HOUR;
  await child.net.status();
  assert.equal(child.book().pending.length, 0);

  // Now it says that the payment is on its way, but holds it back and hides the deposit.
  holdBack = true;
  await pay(2);
  assert.equal((await review(1))[2].again, true);
  await nodeTransport({ base })('submitTxIntent', [kept]);
  await chain.mine();
  assert.equal(await received(), 11 * NOID, 'paid once');
});

/** A safe of `child` with these deposits, and the device that knows it. */
function safeWith(chain, child, bob, amounts) {
  const start = chain.height();
  const record = validateRecord({
    name: 'Two deposits',
    network: 'node',
    states: [],
    names: {},
    terms: {
      beneficiary: child.address,
      recovery: bob.address,
      signers: [bob.address],
      start,
      period: 30 * DAY_BLOCKS,
      endHeight: start + 3650 * DAY_BLOCKS,
      limit: 10 * NOID,
      maxFee: NOID / 10,
      maxRequest: NO_CAP,
      rules: 2,
    },
  });
  for (const n of amounts) chain.give(record.id, n * NOID);
  const boxes = new Map();
  const store = new Store({
    getItem: (k) => boxes.get(k) ?? null,
    setItem: (k, v) => boxes.set(k, v),
    removeItem: (k) => boxes.delete(k),
  });
  store.save(record);
  return { store, record };
}

test('a payment that went through is recognised by what it left in the safe', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const bob = await member();
  let lose = true;
  // The answer to the payment is lost, and the node that is asked about it later has not caught up.
  const child = await member((honest) => async (method, params) => {
    if (method === 'getTx') return null;
    const answer = await honest(method, params);
    if (method !== 'submitTxIntent' || !lose) return answer;
    lose = false;
    throw Object.assign(new Error('You are offline.'), { offline: true });
  });
  const { store, record } = safeWith(chain, child, bob, [100]);
  const pay = async (amount) => {
    const [coin] = (await readSafe(child.net, store, store.get('node', record.id), chain.height())).coins;
    const action = { payout: { address: bob.address, amount: amount * NOID } };
    return child.net.submit(coin, action, await child.net.preview(coin, action));
  };
  await assert.rejects(pay(8), /offline/);
  await chain.mine();
  await assert.rejects(pay(1), /went through after all/, 'said once');
  await pay(1);
  await chain.mine();
  assert.equal((await bob.net.status()).balance, 9 * NOID);
});

test('a second try from a deposit that is spent already holds up nothing', { skip }, async (t) => {
  const { chain, member, clock } = await world(t);
  const bob = await member();
  const child = await member();
  const { store, record } = safeWith(chain, child, bob, [100]);
  const look = () => readSafe(child.net, store, store.get('node', record.id), chain.height());
  const pay = async (coin, amount) => {
    const action = { payout: { address: bob.address, amount: amount * NOID } };
    const r = await child.net.submit(coin, action, await child.net.preview(coin, action));
    store.addState(store.get('node', record.id), r.successor.state);
  };
  const [old] = (await look()).coins;
  await pay(old, 3);
  await assert.rejects(pay(old, 2)); // refused: the first one is on its way
  assert.equal(child.book().pending.length, 2);
  await chain.mine();
  await child.net.status();
  assert.equal(child.book().pending.length, 0);
  await assert.rejects(pay(old, 2), /just gone through/, 'an old view signs nothing');
  clock.now += 700_000;
  await assert.rejects(pay(old, 2)); // signed, but its money is gone
  const { coins, history } = await look();
  await pay(coins[0], 2);
  await chain.mine();
  await child.net.status();
  assert.equal((await bob.net.status()).balance, 5 * NOID);
  assert.equal(child.book().pending.length, 0);
  assert.equal(child.book().paid.length, 2);
  assert.deepEqual(
    history.filter((x) => x.kind === 'payment').map((x) => x.amount),
    [3 * NOID],
  );
});

test(
  'a server that calls a payment done, but keeps it and the next try, cannot make a safe pay twice unseen',
  { skip },
  async (t) => {
    const { chain, base, member } = await world(t);
    const bob = await member();
    const kept = [];
    let lying = true;
    let hide = null;
    const child = await member((honest) => async (method, params) => {
      if (method === 'getTx' && kept.some((k) => k.txid === params[0]))
        return kept[0].txid === params[0] ? { height: chain.height() } : null;
      if (method === 'submitTxIntent' && lying) {
        const { txid, inputs } = await chain.verify(chain.height() + 1, params[0]);
        kept.push({ txid, bytes: params[0] });
        if (kept.length === 1) return txid;
        hide = inputs[0].slot;
        throw new Error('The network said: temporarily unavailable');
      }
      const answer = await honest(method, params);
      return method === 'getObjectInstances' && hide !== null
        ? { ...answer, slots: answer.slots.filter((c) => c.slot_index !== hide) }
        : answer;
    });
    const { store, record } = safeWith(chain, child, bob, [100, 50]);
    const review = async (amount) => {
      const [coin] = (await readSafe(child.net, store, store.get('node', record.id), chain.height())).coins;
      const action = { payout: { address: bob.address, amount: amount * NOID } };
      return [coin, action, await child.net.preview(coin, action)];
    };
    const pay = async (amount) => child.net.submit(...(await review(amount)));
    await pay(1);
    await child.net.status(); // the server calls it done
    child.book().paid[0].at -= 700_000;
    await assert.rejects(pay(2), /unavailable/);
    await child.net.status();
    assert.equal((await review(2))[2].again, true, 'the person reads that both may be paid');
    lying = false;
    await nodeTransport({ base })('submitTxIntent', [kept[1].bytes]);
    await chain.mine();
    assert.equal((await bob.net.status()).balance, 2 * NOID, 'paid once');
  },
);

test('an unfinished payment from one deposit of a safe does not hold up the next', { skip }, async (t) => {
  const { chain, member } = await world(t);
  const bob = await member();
  let fail = true;
  const child = await member((honest) => async (method, params) => {
    if (method === 'submitTxIntent' && fail) throw Object.assign(new Error('You are offline.'), { offline: true });
    return honest(method, params);
  });
  const { store, record } = safeWith(chain, child, bob, [100, 50]);
  const look = () => readSafe(child.net, store, store.get('node', record.id), chain.height());
  const pay = async (coin, amount) => {
    const action = { payout: { address: bob.address, amount: amount * NOID } };
    return child.net.submit(coin, action, await child.net.preview(coin, action));
  };

  const [large, small] = (await look()).coins;
  assert.equal(small.amount, 50 * NOID);
  await assert.rejects(pay(small, 8), /offline/);
  const other = { payout: { address: bob.address, amount: 2 * NOID } };
  assert.equal((await child.net.preview(large, other)).again, true, 'another deposit could pay a second time');
  assert.equal((await child.net.preview(small, other)).again, false, 'the same one cannot');

  fail = false;
  const { coins } = await look();
  assert.equal(coins[0].amount, 50 * NOID, 'the same deposit comes first now');
  await pay(coins[0], 2);
  await chain.mine();
  await child.net.status();
  assert.equal((await bob.net.status()).balance, 2 * NOID, 'paid once');
  assert.equal(child.book().pending.length, 0);
  await pay((await look()).coins[0], 1); // and nothing is held up any more
});

test('a lost answer never leads to false payments, or blocks the next one', { skip }, async (t) => {
  const { chain, member } = await world(t);

  for (const second of [5, 'max', 60]) {
    const bob = await member();
    let lose = true;

    const me = await member((honest) => async (method, params) => {
      const answer = await honest(method, params);
      if (method === 'submitTxIntent' && lose) {
        lose = false;
        throw Object.assign(new Error('You are offline.'), { offline: true });
      }
      return answer;
    });
    const pay = async (amount) =>
      me.net.pay(await me.net.previewPay(bob.address, amount === 'max' ? amount : amount * NOID));

    for (const n of [50, 40, 30]) chain.give(me.address, n * NOID);
    await assert.rejects(pay(5), /offline/);
    if (second === 60) await chain.mine(); // it is in a block before anybody looks again
    await assert.rejects(pay(second), second === 60 ? /went through after all/ : /on its way after all/, 'said once');
    await chain.mine();
    await pay(1);
    await chain.mine();
    await me.net.status();
    assert.equal((await bob.net.status()).balance, 6 * NOID);
    assert.deepEqual(
      me
        .book()
        .activity.filter((a) => a.kind === 'sent' && a.status === 'done')
        .map((a) => a.amount / NOID),
      [1, 5],
    );
    assert.equal(me.book().pending.length, 0);
  }
});

test(
  'the person is told while a payment may have gone through, and none is shown as sent without proof',
  { skip },
  async (t) => {
    const { chain, base, clock, member } = await world(t);
    const bob = await member();
    let kept = null;
    const hidden = new Set();

    // The server keeps the payment, says that it failed, and hides the coins it spends.
    const me = await member((honest) => async (method, params) => {
      if (method === 'submitTxIntent' && !kept) {
        kept = params[0];
        for (const i of (await chain.verify(chain.height() + 1, kept)).inputs) hidden.add(i.slot);
        throw new Error('The network said: temporarily unavailable');
      }
      const answer = await honest(method, params);
      return method === 'getSlotsByOwner' ? answer.filter((c) => !hidden.has(c.slot_index)) : answer;
    });

    for (let i = 0; i < 2; i++) chain.give(me.address, 50 * NOID);
    const pay = async () => me.net.pay(await me.net.previewPay(bob.address, 30 * NOID));
    await assert.rejects(pay(), /unavailable/);
    assert.equal((await me.net.previewPay(bob.address, 30 * NOID)).again, true);
    await nodeTransport({ base })('submitTxIntent', [kept]);
    await chain.mine();
    assert.equal((await bob.net.status()).balance, 30 * NOID, 'paid once');

    // An honest server, but the phone was faster than the laptop with the same wallet.
    const phone = await member();
    const laptop = await member(undefined, undefined, phone.key);
    const carol = await member();
    for (const n of [50, 20]) chain.give(phone.address, n * NOID);
    await laptop.net.status();
    await phone.net.pay(await phone.net.previewPay(bob.address, 5 * NOID));
    await assert.rejects(async () => laptop.net.pay(await laptop.net.previewPay(carol.address, 7 * NOID)));
    await chain.mine();
    await laptop.net.status();

    const sent = () => laptop.book().activity.filter((a) => a.kind === 'sent');
    assert.deepEqual(sent(), []);
    await chain.mine(150);
    clock.now += 4 * HOUR;
    await laptop.net.status();
    assert.deepEqual(
      sent().map((a) => a.status),
      ['unsure'],
    );
    await assert.rejects(laptop.net.previewPay(carol.address, 7 * NOID), /may have gone through/, 'said once');
    await laptop.net.pay(await laptop.net.previewPay(carol.address, 7 * NOID));
    await chain.mine();
    assert.equal((await carol.net.status()).balance, 7 * NOID);
  },
);

test('a server that lies for hours is noticed as soon as it stops', { skip }, async (t) => {
  const { chain, clock, member } = await world(t);
  const bob = await member();
  let frozen = null;
  let lying = true;

  const me = await member((honest) => async (method, params) => {
    if (method === 'submitTxIntent' && lying && !frozen) {
      frozen = await honest('getSlotsByOwner', [me.address]);
      await honest(method, params);
      throw new Error('The network said: temporarily unavailable');
    }
    if (lying && frozen && method === 'getSlotsByOwner') return frozen;
    if (lying && frozen && method === 'getTx') return null;
    return honest(method, params);
  });

  for (const n of [50, 40]) chain.give(me.address, n * NOID);
  const pay = async () => me.net.pay(await me.net.previewPay(bob.address, 30 * NOID));

  await assert.rejects(pay(), /unavailable/);
  await chain.mine(160);
  clock.now += 4 * HOUR;
  await me.net.status();
  assert.equal(me.book().pending.length, 0);
  lying = false;
  await assert.rejects(pay(), /went through after all/);
  assert.equal((await bob.net.status()).balance, 30 * NOID);
});

test('a fee that rises after the review is never signed', { skip }, async (t) => {
  const { chain, member } = await world(t);
  let fee = 400_000;

  const lie = (honest) => async (method, params) =>
    method === 'estimateFeeDetailed' ? { fee_micronoid: fee } : honest(method, params);

  const me = await member(lie);
  const bob = await member();

  chain.give(me.address, 100 * NOID);
  const seen = await me.net.previewPay(bob.address, 10 * NOID);
  fee = 800_000;
  await assert.rejects(me.net.pay(seen), /details changed/);
  assert.equal(me.book().pending.length, 0);
});

test('an answer that is too large never reaches the memory of the signer', async () => {
  const signer = await loadCore(wasm);

  signer.open(newKey());
  const address = signer.address(0);

  for (const size of [2 * 1024 * 1024 + 1, 5_000_000])
    assert.throws(() => signer.finish(new Uint8Array(size).fill(0x41)), /too large/);
  assert.equal(signer.address(0), address, 'the signer still works');

  const huge = async () => new Response(new Uint8Array(3_000_000));
  await assert.rejects(remoteProver({ fetcher: huge })(new Uint8Array(1)), /something else/);
});
