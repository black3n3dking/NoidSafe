// Tokens in the wallet when only public nodes and a block explorer are there: value, pictures and sending. Every transfer is checked
// with the official rules, on a stand-in network that refuses to plan one, like the public nodes do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { available, createChain } from './chain.js';
import { createServer } from '../server.js';
import { createGateway } from '../public/js/gateway.js';
import { newKey } from '../public/js/keys.js';
import { nodeTransport, remoteProver } from '../public/js/network.js';
import { loadCore } from '../public/js/signer.js';
import { emptyBook, tokenWorth, walletTransport } from '../public/js/wallet.js';

const skip = !available && 'build core first: cargo build --release';
const wasm = readFileSync(new URL('../public/core.wasm', import.meta.url));
const FARM = 'ab'.repeat(32);
const TXID = (n) => String(n).padStart(64, '0');
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));

test('a token is worth what selling it would bring', () => {
  const pool = { noid: '1000000', tokens: '1000000', pool: true };
  assert.equal(tokenWorth('1000', pool), 999);
  assert.equal(tokenWorth('1000000', pool), 500_000);
  assert.ok(tokenWorth('9'.repeat(18), pool) < 1_000_000, 'never more than the pool holds');
  assert.equal(tokenWorth('1000', { ...pool, pool: false }), 1000);
  for (const none of [null, undefined, 0.5, { noid: '1', tokens: '0' }]) assert.ok(!tokenWorth('1000', none));
});

async function world(t) {
  const chain = createChain();
  const node = await listen(chain.server);
  const app = createServer({ nodeUrls: [node], reuse: 0 });
  const base = await listen(app);
  t.after(() => {
    chain.close();
    app.close();
    app.closeAllConnections();
  });
  const explorer = { holdings: {}, transfers: [], trades: [], txs: {}, creator: null };

  // The explorer is made up here, and everything else goes to the stand-in network.
  const fetcher = async (url, init) => {
    if (!url.startsWith('http://explorer')) return fetch(url, init);
    const path = url.slice('http://explorer'.length);
    const answer = path.startsWith('/native/holdings/')
      ? { as_of_height: chain.height(), tokens: explorer.holdings[path.split('/').pop()] ?? [] }
      : path.includes('/transfers')
        ? { transfers: explorer.transfers }
        : path.includes('/trades')
          ? { trades: explorer.trades }
          : path.startsWith('/tx/')
            ? { native: { token_outputs: explorer.txs[path.split('/').pop()] } }
            : { creator: explorer.creator, created_txid: TXID(9) };
    return { ok: true, text: async () => JSON.stringify(answer) };
  };
  const { call } = createGateway({ nodeUrls: [node], shared: false, fetcher, explorer: 'http://explorer' });
  const online = nodeTransport({
    fetcher: async (_, { body }) => {
      const answers = await Promise.all(JSON.parse(body).map((c) => call(c)));
      return { status: 200, json: async () => answers };
    },
  });

  const member = async () => {
    const signer = { ...(await loadCore(wasm)), ready() {} };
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
    const submit = (payment) => online('submitTxIntent', [payment]);
    return { address, signer, rpc, place, submit, book: () => data };
  };

  const a = await member();
  let slot = 5000;
  /** The balance on the blockchain, whoever asks. */
  const place = async (owner, units, unlock = 0) =>
    (await a.signer.inspect({ balances: [{ asset: FARM, owner, units, unlock_height: String(unlock) }] }))[0];
  const giveTokens = async (owner, units, unlock) => {
    const at = await place(owner, units, unlock);
    chain.coins.set(++slot, {
      slot_index: slot,
      value: 0,
      creation_id: String(4_611_686_018_427_388_000n + BigInt(slot)),
      owner: at,
      empty: false,
    });
  };
  const holds = async (owner, units) => {
    const at = await place(owner, units);
    return [...chain.coins.values()].filter((c) => c.owner === at).length;
  };
  const says = (owner, units) => {
    explorer.holdings[owner] = [
      { asset_id: FARM, units, media: { symbol: 'FARM' }, price: { noid: '2', tokens: '1' }, price_source: 'pool' },
    ];
  };
  return { chain, explorer, a, member, giveTokens, holds, says };
}

test('tokens can be sent although no node plans it', { skip }, async (t) => {
  const { chain, explorer, a, member, giveTokens, holds, says } = await world(t);
  const b = await member();
  chain.give(a.address, 5_000_000);
  chain.give(a.address, 3_000_000);
  await giveTokens(a.address, '700');
  await giveTokens(a.address, '300');
  await giveTokens(a.address, '300'); // the same amount twice
  says(a.address, '1300');
  explorer.creator = a.address;
  explorer.transfers = [{ txid: TXID(2), kind: 'transfer', from: a.address, to: [{ owner: b.address, units: '5' }] }];
  explorer.txs = {
    [TXID(9)]: [{ asset_id: FARM, owner: a.address, units: '700', unlock_height: 0 }],
    [TXID(2)]: [
      { asset_id: FARM, owner: b.address, units: '5', unlock_height: 0 },
      { asset_id: FARM, owner: a.address, units: '300', unlock_height: 0 },
      { asset_id: FARM, owner: a.address, units: '999999', unlock_height: 0 }, // an explorer that is wrong
    ],
  };

  const [held] = await a.rpc('walletTokens');
  assert.deepEqual([held.units, held.symbol, held.price], ['1300', 'FARM', { noid: '2', tokens: '1', pool: true }]);

  // Another account of the wallet is asked in the same way.
  assert.deepEqual(await b.rpc('walletTokens', [a.address]), [held]);
  assert.equal(await b.rpc('walletNoidOf', [a.address]), 8_000_000);

  // Parts of three balances, with a rest.
  const seen = await a.rpc('walletPreviewToken', [FARM, '1100', b.address]);
  assert.equal(seen.fee_micronoid, 5000 + 100 * 4 + 700 * 3);
  await a.rpc('walletPayToken', [seen.txid]);
  assert.equal(await a.rpc('walletNoidOf', [a.address]), (await a.rpc('walletGetBalance')).balance_micronoid);

  // An ordinary payment right after it does not touch the same coin.
  const pay = await a.rpc('walletPreviewPay', [b.address, 1_000_000]).catch((e) => e);
  assert.ok(!(pay instanceof Error), pay.message);
  await a.rpc('walletPay', [pay.txid]);
  await chain.mine();

  assert.equal(await holds(b.address, '1100'), 1);
  assert.equal(await holds(a.address, '200'), 1);
  assert.equal((await holds(a.address, '700')) + (await holds(a.address, '300')), 0);

  const { balance_micronoid: left } = await a.rpc('walletGetBalance');
  assert.equal(left, 8_000_000 - 1_000_000 - seen.fee_micronoid - pay.fee_micronoid);
  const sent = a.book().activity.find((x) => x.txid === seen.txid);
  assert.deepEqual([sent.status, sent.token.units, sent.token.symbol], ['done', '1100', 'FARM']);
  assert.ok(!a.book().activity.some((x) => x.kind === 'received' && x.amount !== 5_000_000 && x.amount !== 3_000_000));

  // Everything that is left, without a rest. The total alone finds it.
  says(a.address, '200');
  explorer.transfers = [];
  const all = await a.rpc('walletPreviewToken', [FARM, '200', b.address]);
  await a.rpc('walletPayToken', [all.txid]);
  await chain.mine();
  assert.equal(await holds(b.address, '200'), 1);
});

test('locked or invented tokens and an empty wallet are refused in plain words', { skip }, async (t) => {
  const { chain, explorer, a, member, giveTokens, says } = await world(t);
  const b = await member();
  says(a.address, '900');
  await assert.rejects(a.rpc('walletPreviewToken', [FARM, '900', b.address]), /on their way or locked/);

  await giveTokens(a.address, '900', chain.height() + 500);
  explorer.trades = [
    { payouts: [{ asset_id: FARM, owner: a.address, units: '900', unlock_height: chain.height() + 500 }] },
  ];
  await assert.rejects(a.rpc('walletPreviewToken', [FARM, '900', b.address]), /on their way or locked/);

  await giveTokens(a.address, '900');
  await assert.rejects(a.rpc('walletPreviewToken', [FARM, '900', b.address]), /not have enough NOID/);
});

test('a token transfer that broke off can be sent again at once, and arrives once', { skip }, async (t) => {
  for (const how of ['never sent', 'answer lost', 'kept by the server', 'coin hidden']) {
    const { chain, explorer, a, member, giveTokens, holds, says } = await world(t);
    const b = await member();
    for (const n of [5_000_000, 3_000_000]) chain.give(a.address, n);
    await giveTokens(a.address, '700');
    await giveTokens(a.address, '700');
    says(a.address, '1400');
    explorer.trades = [{ payouts: [{ asset_id: FARM, owner: a.address, units: '700', unlock_height: 0 }] }];

    let kept = null;
    let hidden = null;
    a.place.way = async (ask, method, params) => {
      if (method === 'submitTxIntent' && !kept) {
        kept = params[0];
        if (how === 'answer lost') await ask();
        if (how === 'coin hidden') hidden = a.book().pending[0].inputs;
        throw new Error('The network said: temporarily unavailable');
      }
      const answer = await ask();
      return method === 'getSlotsByOwner' && hidden
        ? answer.filter((c) => !hidden.includes(`${c.slot_index}:${c.creation_id}`))
        : answer;
    };
    const preview = () => a.rpc('walletPreviewToken', [FARM, '700', b.address]);
    await assert.rejects(a.rpc('walletPayToken', [(await preview()).txid]), /unavailable/, how);

    if (how === 'answer lost') {
      await assert.rejects(preview(), /on its way after all/, 'it looks, and says so');
      await chain.mine();
      await a.rpc('walletGetBalance');
      assert.equal(await holds(b.address, '700'), 1, how);
      assert.equal(a.book().pending.length, 0);
      assert.equal(a.book().news.length, 0, 'said once');
      continue;
    }

    const again = await preview(); // no waiting
    assert.equal(again.again, how === 'coin hidden', how);
    await a.rpc('walletPayToken', [again.txid]);
    if (how === 'kept by the server') await a.submit(kept).catch(() => {});
    await chain.mine();
    assert.equal(await holds(b.address, '700'), 1, how);
    await a.rpc('walletGetBalance');
    if (how !== 'coin hidden') assert.equal(a.book().pending.length, 0, how);
  }
});
