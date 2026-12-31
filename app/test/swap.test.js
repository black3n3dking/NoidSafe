// Swaps on the private stand-in network, with a made-up block explorer that tells the price. It may lie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { available, createChain } from './chain.js';
import { createServer } from '../server.js';
import { createGateway } from '../public/js/gateway.js';
import { newKey } from '../public/js/keys.js';
import { nodeTransport, remoteProver } from '../public/js/network.js';
import { loadCore } from '../public/js/signer.js';
import { emptyBook, leastOf, walletTransport } from '../public/js/wallet.js';

const skip = !available && 'build the Rust core first';
const wasm = readFileSync(new URL('../public/core.wasm', import.meta.url));
const DEX = 'ab'.repeat(32);
const NEW = 'cd'.repeat(32);
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));

async function world(t) {
  const core = await loadCore(wasm);
  const root = async (asset, owner, units) =>
    core.inspect({ balances: [{ asset, owner, units, unlock_height: '0' }] })[0];
  const chain = createChain({ root, height: 423_002 });
  chain.markets.set(DEX, { kind: 'pool', noid: 10_000_000_000n, tokens: 50_000_000_000n });
  chain.markets.set(NEW, { kind: 'curve', supply: 150_000_000_000n, left: 119_736_437_362n });
  const node = await listen(chain.server);
  const app = createServer({ nodeUrls: [node], reuse: 0 });
  const base = await listen(app);
  t.after(() => {
    chain.close();
    app.close();
    app.closeAllConnections();
  });

  const lie = { market: null, silent: false };
  const about = (asset) => {
    const m = lie.market ?? chain.markets.get(asset);
    if (!m) return { kind: 'collection', asset_id: asset };
    const pool = m.kind === 'pool';
    return {
      asset_id: asset,
      kind: 'token',
      initial_supply: String(m.supply ?? 1),
      market: { kind: pool ? 33 : 49, noid_side: String(m.noid ?? 0), token_side: String(m.tokens ?? m.left) },
      media: { symbol: asset === DEX ? 'ONE' : 'BABY' },
    };
  };
  const fetcher = async (url, init) => {
    if (!url.startsWith('http://explorer')) return fetch(url, init);
    const path = url.slice('http://explorer'.length);
    const asset = /asset\/([0-9a-f]{64})/.exec(path)?.[1];
    const answer = path.startsWith('/native/assets?')
      ? { assets: [...chain.markets.keys()].map(about) }
      : path.startsWith('/native/holdings/')
        ? { as_of_height: chain.height(), tokens: [] }
        : path.includes('/transfers')
          ? { transfers: [] }
          : path.includes('/trades')
            ? { trades: lie.silent ? [] : chain.trades.filter((x) => x.asset_id === asset) }
            : about(asset);
    return { ok: true, text: async () => JSON.stringify(answer) };
  };
  const { call } = createGateway({ nodeUrls: [node], shared: false, same: 0, fetcher, explorer: 'http://explorer' });
  const online = nodeTransport({
    fetcher: async (_, { body }) => {
      const answers = await Promise.all(JSON.parse(body).map((c) => call(c)));
      return { status: 200, json: async () => answers };
    },
  });

  const signer = { ...core, ready() {} };
  signer.open(newKey());
  const address = signer.address(0);
  let data = { ...emptyBook(), accounts: [{ index: 0, address, name: 'Account 1' }], known: { [address]: [] } };
  const place = { way: (ask) => ask(), unlock: async () => assert.fail('the wallet is open') };
  const start = () =>
    walletTransport({
      gateway: (method, params) => place.way(() => online(method, params), method, params),
      signer,
      prove: remoteProver({ base }),
      unlock: () => place.unlock(),
      resend: [],
      book: { read: () => structuredClone(data), write: (v) => (data = v) },
    });
  let running = start();
  const rpc = (...a) => running(...a);
  const restart = () => (running = start()); // the app is closed and opened again
  chain.give(address, 100e6);
  await rpc('walletGetBalance');
  const holds = async (asset, units) => {
    const at = await root(asset, address, units);
    return [...chain.coins.values()].some((c) => c.owner === at);
  };
  const noids = () => [...chain.coins.values()].filter((c) => c.owner === address).reduce((n, c) => n + c.value, 0);
  return { chain, lie, rpc, place, address, holds, noids, signer, restart, book: () => data };
}

test('NOID becomes a token and comes back, on the DEX', { skip }, async (t) => {
  const { chain, rpc, holds, noids, book } = await world(t);
  assert.deepEqual(
    (await rpc('walletMarkets')).map((m) => [m.symbol, m.market.kind]),
    [
      ['ONE', 'pool'],
      ['BABY', 'curve'],
    ],
  );

  const seen = await rpc('walletPreviewSwap', [DEX, true, 10_000_000]);
  assert.equal(seen.pool_fee, '30000', '0.3% of 10 NOID');
  assert.ok(seen.impact > 0.0005 && seen.impact < 0.0015);
  await rpc('walletSwap', [seen]);
  const during = await rpc('walletGetBalance');
  assert.equal(during.balance_micronoid, 90e6 - seen.fee_micronoid, 'what is on its way is not counted');
  assert.equal(book().pending.length, 1);

  await chain.mine();
  await rpc('walletGetBalance');
  assert.equal(book().pending.length, 0);
  const [done] = book().activity;
  assert.deepEqual([done.kind, done.status, done.swap.output], ['swap', 'done', seen.output]);
  assert.ok(done.fee < seen.fee_micronoid, 'the rest of the network fee came back');
  assert.ok(await holds(DEX, seen.output));
  assert.equal(noids(), 90e6 - done.fee);
  const received = () => book().activity.filter((a) => a.kind === 'received').length;
  assert.equal(received(), 1, 'the change is not money from somebody');

  const back = await rpc('walletPreviewSwap', [DEX, false, seen.output]);
  await rpc('walletSwap', [back]);
  await chain.mine();
  await rpc('walletGetBalance');
  assert.equal(book().activity[0].swap.output, back.output);
  assert.equal(received(), 1);
  assert.equal(noids(), 90e6 - done.fee + Number(back.output) - book().activity[0].fee);
});

test('a part of a token, and a token from the launchpad', { skip }, async (t) => {
  const { chain, rpc, holds, book } = await world(t);
  const buy = await rpc('walletPreviewSwap', [NEW, true, 10_000_000]);
  assert.equal(buy.launchpad, true);
  assert.equal(buy.pool_fee, '0');
  await rpc('walletSwap', [buy]);
  await chain.mine();
  await rpc('walletGetBalance');
  assert.equal(book().activity[0].swap.output, buy.output);
  const half = String(BigInt(buy.output) / 2n);
  const sell = await rpc('walletPreviewSwap', [NEW, false, half]);
  await rpc('walletSwap', [sell]);
  await chain.mine();
  await rpc('walletGetBalance');
  assert.equal(book().activity[0].swap.output, sell.output);
  assert.ok(await holds(NEW, String(BigInt(buy.output) - BigInt(half))), 'the other half is still there');
});

test('all of the NOID can be swapped, and the network fee fits', { skip }, async (t) => {
  const { chain, rpc, noids } = await world(t);
  const seen = await rpc('walletPreviewSwap', [DEX, true, 'max']);
  assert.equal(Number(seen.gross) + seen.fee_micronoid, 100e6 - 20_000, 'a little stays for the fee of the way back');
  await rpc('walletSwap', [seen]);
  await chain.mine();
  assert.ok(noids() >= 20_000 && noids() < 20_000 + seen.fee_micronoid);
  await rpc('walletGetBalance');
  await rpc('walletSwap', [await rpc('walletPreviewSwap', [DEX, false, seen.output])]);
  await chain.mine();
  assert.ok(noids() > 98e6, 'and back again');
});

test('nobody gets less than what was shown', { skip }, async (t) => {
  const { chain, lie, rpc, noids, book } = await world(t);

  // A server that shows far too good a price cannot make anybody pay the real one.
  lie.market = { kind: 'pool', noid: 10_000_000_000n, tokens: 90_000_000_000n };
  const seen = await rpc('walletPreviewSwap', [DEX, true, 10_000_000]);
  await rpc('walletSwap', [seen]);
  await chain.mine(5);
  await rpc('walletGetBalance');
  assert.equal(noids(), 100e6);
  assert.equal(book().pending.length, 1, 'it may still happen');
  await chain.mine(9);
  const { balance_micronoid: all } = await rpc('walletGetBalance');
  assert.equal(all, 100e6);
  assert.equal(book().pending.length, 0);
  assert.equal(book().activity[0].status, 'expired');

  // The price fell while somebody was reading: the first look no longer counts.
  lie.market = null;
  const again = await rpc('walletPreviewSwap', [DEX, true, 10_000_000]);
  assert.equal(again.again, false, 'the first one can no longer happen');
  const m = chain.markets.get(DEX);
  chain.markets.set(DEX, { ...m, tokens: (m.tokens * 9n) / 10n });
  await assert.rejects(rpc('walletSwap', [again]), /price moved/);
  assert.equal(chain.mempool.size, 0);
});

test('a swap that broke off can be made again at once, and only one of the two happens', { skip }, async (t) => {
  const { chain, rpc, place, noids, book } = await world(t);
  place.way = (ask, method) => {
    if (method === 'submitTxIntent') throw new Error('Something else went wrong.');
    return ask();
  };
  const first = await rpc('walletPreviewSwap', [DEX, true, 10_000_000]);
  await assert.rejects(rpc('walletSwap', [first]));
  place.way = (ask) => ask();
  const second = await rpc('walletPreviewSwap', [DEX, true, 10_000_000]);
  assert.equal(second.again, false, 'both need the same coin');
  await rpc('walletSwap', [second]);
  await chain.mine();
  await rpc('walletGetBalance');
  assert.ok(noids() > 89e6 && noids() < 90e6);
  assert.equal(book().activity.filter((a) => a.kind === 'swap' && a.status === 'done').length, 1);
});

test('without the explorer a swap that happened is never called failed', { skip }, async (t) => {
  const { chain, lie, rpc, book } = await world(t);
  const seen = await rpc('walletPreviewSwap', [DEX, true, 10_000_000]);
  lie.silent = true;
  await rpc('walletSwap', [seen]);
  await chain.mine(20);
  await rpc('walletGetBalance');
  assert.equal(book().pending.length, 1);
  lie.silent = false;
  await rpc('walletGetBalance');
  assert.equal(book().activity[0].status, 'done');
});

test('what cannot be swapped is refused with a clear reason', { skip }, async (t) => {
  const { rpc, chain } = await world(t);
  await assert.rejects(rpc('walletPreviewSwap', ['ef'.repeat(32), true, 1_000_000]), /cannot be swapped/);
  await assert.rejects(rpc('walletPreviewSwap', [DEX, true, 200_000_000]), /not have enough NOID/);
  await assert.rejects(rpc('walletPreviewSwap', [DEX, false, '1000000']), /on their way or locked/);
  await assert.rejects(rpc('walletPreviewSwap', [DEX, true, 1]), /cannot be swapped right now/);
  // At the end of an epoch a signature would be too short-lived.
  while ((chain.height() + 1) % 144) await chain.mine();
  await assert.rejects(rpc('walletPreviewSwap', [DEX, true, 1_000_000]), /Try again in a minute/);
});

const lost = () => Object.assign(new Error('You are offline.'), { offline: true });

test('whoever changes their mind at the password loses nothing and can swap at once', { skip }, async (t) => {
  const { chain, rpc, place, noids, signer, book } = await world(t);
  const isOpen = signer.isOpen;
  signer.isOpen = () => false;
  place.unlock = async () => {
    throw Object.assign(new Error('Cancelled. Nothing was sent.'), { quiet: true });
  };
  const seen = await rpc('walletPreviewSwap', [DEX, true, 10_000_000]);
  for (let n = 0; n < 3; n++) await assert.rejects(rpc('walletSwap', [seen]), /Cancelled/);
  assert.deepEqual([book().pending.length, chain.mempool.size, noids()], [0, 0, 100e6]);
  assert.equal((await rpc('walletGetBalance')).spendable_micronoid, 100e6);

  place.unlock = async () => {
    signer.isOpen = isOpen;
  };
  await rpc('walletSwap', [seen]);
  await chain.mine();
  await rpc('walletGetBalance');
  assert.equal(book().activity[0].status, 'done');
});

test('looking at a swap and going back holds nothing', { skip }, async (t) => {
  const { rpc, book } = await world(t);
  for (let n = 1; n < 6; n++) await rpc('walletPreviewSwap', [DEX, true, n * 1_000_000]);
  assert.equal(book().pending.length, 0);
  assert.equal((await rpc('walletGetBalance')).spendable_micronoid, 100e6);
  assert.equal((await rpc('walletPreviewSwap', [DEX, true, 'max'])).again, false);
});

test('the answer got lost, but the swap was made: it is found, and nothing is swapped twice', { skip }, async (t) => {
  const { chain, rpc, place, noids, restart, book } = await world(t);
  place.way = async (ask, method) => {
    const answer = await ask();
    if (method === 'submitTxIntent') throw lost();
    return answer;
  };
  await assert.rejects(rpc('walletSwap', [await rpc('walletPreviewSwap', [DEX, true, 10_000_000])]));
  place.way = (ask) => ask();
  restart();
  await chain.mine();
  await assert.rejects(rpc('walletPreviewSwap', [DEX, true, 10_000_000]), /earlier swap went through/);
  assert.ok(noids() > 89e6 && noids() < 90e6);
  assert.deepEqual([book().activity[0].status, book().pending.length], ['done', 0]);
  await rpc('walletPreviewSwap', [DEX, true, 10_000_000]); // told once, then free again
});

test(
  'the app was closed before the swap left: all the money is there, and it can be made again',
  { skip },
  async (t) => {
    const { chain, rpc, place, noids, restart, book } = await world(t);
    place.way = (ask, method) => {
      if (method === 'submitTxIntent') throw lost();
      return ask();
    };
    await assert.rejects(rpc('walletSwap', [await rpc('walletPreviewSwap', [DEX, true, 10_000_000])]));
    place.way = (ask) => ask();
    restart();
    const { balance_micronoid: all, spendable_micronoid: free } = await rpc('walletGetBalance');
    assert.deepEqual([all, free], [100e6, 100e6]);
    await rpc('walletSwap', [await rpc('walletPreviewSwap', [DEX, true, 10_000_000])]);
    await chain.mine();
    await rpc('walletGetBalance');
    assert.ok(noids() > 89e6 && noids() < 90e6);
    assert.equal(book().pending.length, 0);
  },
);

test(
  'selling a token that broke off can be made again at once, and only one of the two happens',
  { skip },
  async (t) => {
    const { chain, rpc, place, noids, book } = await world(t);
    const buy = await rpc('walletPreviewSwap', [DEX, true, 10_000_000]);
    await rpc('walletSwap', [buy]);
    await chain.mine();
    await rpc('walletGetBalance');
    const before = noids();
    place.way = (ask, method) => {
      if (method === 'submitTxIntent') throw lost();
      return ask();
    };
    await assert.rejects(rpc('walletSwap', [await rpc('walletPreviewSwap', [DEX, false, buy.output])]));
    place.way = (ask) => ask();
    const again = await rpc('walletPreviewSwap', [DEX, false, buy.output]);
    await rpc('walletSwap', [again]);
    await chain.mine();
    await rpc('walletGetBalance');
    assert.equal(noids(), before + Number(again.output) - book().activity[0].fee);
  },
);

test('a price that ran away frees the money after a few minutes, for the next swap', { skip }, async (t) => {
  const { chain, lie, rpc, noids, book } = await world(t);
  lie.market = { kind: 'pool', noid: 10_000_000_000n, tokens: 90_000_000_000n };
  await rpc('walletSwap', [await rpc('walletPreviewSwap', [DEX, true, 10_000_000])]);
  lie.market = null;
  let blocks = 0;
  for (; !blocks || book().pending.length; blocks++) {
    await chain.mine();
    await rpc('walletGetBalance');
    assert.ok(blocks < 20, 'it has to end');
  }
  assert.ok(blocks <= 14, `it took ${blocks} blocks of half a minute`);
  assert.equal(noids(), 100e6);
  await rpc('walletSwap', [await rpc('walletPreviewSwap', [DEX, true, 'max'])]);
  await chain.mine();
  await rpc('walletGetBalance');
  assert.equal(book().activity[0].status, 'done');
});

test('an explorer that is away blocks nobody, and the swap is cleared up when it is back', { skip }, async (t) => {
  const { chain, lie, rpc, book } = await world(t);
  const seen = await rpc('walletPreviewSwap', [DEX, true, 10_000_000]);
  lie.silent = true;
  await rpc('walletSwap', [seen]);
  await chain.mine();
  await rpc('walletGetBalance');
  await rpc('walletPreviewSwap', [DEX, true, 1_000_000]); // the change is free as soon as it is there
  await chain.mine(32);
  await rpc('walletGetBalance');
  assert.deepEqual([book().activity[0].status, book().pending.length], ['unsure', 0]);
  lie.silent = false;
  await rpc('walletGetBalance');
  assert.deepEqual([book().activity[0].status, book().activity[0].swap.output], ['done', seen.output]);
  // From now on the wallet knows this balance by itself.
  lie.silent = true;
  await rpc('walletPreviewSwap', [DEX, false, seen.output]).catch((e) => assert.match(e.message, /earlier swap/));
  await rpc('walletSwap', [await rpc('walletPreviewSwap', [DEX, false, seen.output])]);
});

test('tokens that are traded month after month come first, not those with one busy day', async () => {
  const NOW = 500_000;
  const id = (n) => n.toString(16).padStart(64, '0');
  const trade = (ago, noid, side = 'buy') => ({
    height: NOW - ago,
    side,
    spent_input_units: side === 'buy' ? String(noid) : '7',
    output_units: side === 'buy' ? '7' : String(noid),
  });
  const daily = (count, noid) => Array.from({ length: count }, (_, i) => trade(i * 2880, noid, i % 2 ? 'sell' : 'buy'));
  // As the explorer lists them: by everything since the launch.
  const tokens = [
    [90_000, 1e12], // was big long ago
    [1, 5e9], // one busy day
  ].map(([ago, noid]) => [trade(ago, noid)]);
  tokens.push(
    daily(28, 1e9),
    [],
    Array.from({ length: 5000 }, (_, i) => trade(i * 10, 1e9)),
  );
  let asked = 0;
  const memory = { best: 0, price: null, triedAt: 0, gotAt: 0 };
  const fetcher = async (url) => {
    asked++;
    const u = new URL(url);
    const n = /asset\/([0-9a-f]{64})/.exec(u.pathname)?.[1];
    const at = Number(u.searchParams.get('offset'));
    const answer = n
      ? { trades: tokens[parseInt(n, 16)].slice(at, at + 100) }
      : {
          assets: tokens.map((_, i) => ({
            asset_id: id(i),
            kind: 'token',
            market: { kind: 33, height: NOW, noid_side: '5', token_side: '5' },
            media: { symbol: `T${i}` },
          })),
        };
    return { ok: true, text: async () => JSON.stringify(answer) };
  };
  const { call } = createGateway({
    nodeUrls: ['http://node'],
    shared: false,
    fetcher,
    memory,
    explorer: 'http://explorer',
  });
  const { result } = await call({ method: 'tokenMarkets', params: [] });
  assert.deepEqual(
    result.map((t) => t.symbol),
    ['T4', 'T2', 'T1', 'T0', 'T3'],
  );
  assert.deepEqual([result[1].month, result[2].month, result[3].month], [28e9, 5e9, 0]);
  assert.ok(Math.abs(result[0].month / 8640e9 - 1) < 0.05, 'the rest of a very busy one is estimated');
  assert.ok(asked <= 45, `${asked} questions`);
  memory.markets.at = 0;
  asked = 0;
  await call({ method: 'tokenMarkets', params: [] });
  assert.equal(asked, 1, 'the ranking is kept for an hour');
});

test('a swap over the limit cannot be made, and the signed least amount keeps to it', { skip }, async (t) => {
  const { chain, rpc, book } = await world(t);
  const preview = (n, limit) => rpc('walletPreviewSwap', [DEX, true, n, null, limit]);
  chain.give(book().accounts[0].address, 5000e6);
  await rpc('walletGetBalance');
  const wide = await preview(700_000_000, 0.1);
  assert.ok(wide.impact > 0.05 && wide.impact < 0.1);
  await assert.rejects(preview(700_000_000, 0.05), /max slippage/);
  await assert.rejects(preview(2_000_000_000, 0.1), /max slippage/);
  for (const [n, limit] of [
    [90_000_000, 0.01],
    [700_000_000, 0.07],
    [700_000_000, 0.1],
    [10_000_000, 0.03],
  ]) {
    const p = await preview(n, limit);
    const atOnce = Number(p.output) / (1 - p.impact); // without moving the price
    assert.ok(Number(p.minimum) >= atOnce * (1 - limit) - 2, `${n} at ${limit}`);
    assert.ok(BigInt(p.minimum) <= BigInt(p.output));
    assert.ok(Number(p.minimum) >= Number(p.output) * 0.98 - 2);
  }
  assert.equal(leastOf('1000', '1000', 0, 0.1), '980');
  assert.equal(leastOf('1000', '900', 0.1, 0.1), '1000', 'no room is left');
});

test('a thousand visitors at one moment cost the nodes one question about the height, and nobody gets the coins of another', async () => {
  const asked = [];
  const fetcher = async (_, { body }) => {
    const { method, params } = JSON.parse(body);
    asked.push(method);
    const result = /Protocol/.test(method) ? { tip_height: 500_000 } : [{ of: params[0] }];
    return new Response(JSON.stringify({ result }));
  };
  const memory = { best: 0, price: null, triedAt: 0, gotAt: 0 };
  const visit = (same) => createGateway({ nodeUrls: ['http://node'], shared: false, memory, fetcher, same }).call;
  await visit(60_000)({ method: 'getContractProtocol', params: [] });
  for (let i = 0; i < 1000; i++) {
    const { result } = await visit(60_000)({ method: 'getContractProtocol', params: [] });
    assert.equal(result.tip_height, 500_000);
  }
  assert.equal(asked.length, 1);
  for (const who of ['a', 'b', 'a']) {
    const { result } = await visit(60_000)({ method: 'getSlotsByOwner', params: [who] });
    assert.equal(result[0].of, who);
  }
  assert.equal(asked.length, 4, 'what belongs to one address is never kept');
  await visit(0)({ method: 'getContractProtocol', params: [] });
  assert.equal(asked.length, 5, 'and the height not for long');
});
