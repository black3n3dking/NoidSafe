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
import { emptyBook, walletTransport } from '../public/js/wallet.js';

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
  const { call } = createGateway({ nodeUrls: [node], shared: false, fetcher, explorer: 'http://explorer' });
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
  const place = { way: (ask) => ask() };
  const rpc = walletTransport({
    gateway: (method, params) => place.way(() => online(method, params), method, params),
    signer,
    prove: remoteProver({ base }),
    unlock: async () => assert.fail('the wallet is open'),
    book: { read: () => structuredClone(data), write: (v) => (data = v) },
  });
  chain.give(address, 100e6);
  await rpc('walletGetBalance');
  const holds = async (asset, units) => {
    const at = await root(asset, address, units);
    return [...chain.coins.values()].some((c) => c.owner === at);
  };
  const noids = () => [...chain.coins.values()].filter((c) => c.owner === address).reduce((n, c) => n + c.value, 0);
  return { chain, lie, rpc, place, address, holds, noids, book: () => data };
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
  assert.equal(Number(seen.gross) + seen.fee_micronoid, 100e6);
  await rpc('walletSwap', [seen]);
  await chain.mine();
  assert.ok(noids() < seen.fee_micronoid);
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
