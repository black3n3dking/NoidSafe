// Which transactions brought the money, and the tokens that arrived. Both come from a block explorer that may be late, wrong or hostile.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createGateway } from '../public/js/gateway.js';
import { emptyBook, walletTransport } from '../public/js/wallet.js';

const vectors = readFileSync(new URL('./vectors.json', import.meta.url), 'utf8');
const [mine, friend] = [...new Set(vectors.match(/o1[a-z0-9]{58}/g))];
const id = (c) => c.repeat(64);

test('the explorer is asked for payments and for each token, and only what arrived is passed on', async () => {
  const moved = (to, units) => ({
    kind: 'transfer',
    from: friend,
    height: 90,
    txid: id('1'),
    to: [{ owner: to, units }],
  });
  const pages = {
    [`/native/holdings/${mine}`]: {
      as_of_height: 100,
      tokens: [{ asset_id: id('a'), media: { symbol: 'FARM' } }, { asset_id: id('b') }, { asset_id: '../x' }],
    },
    [`/address/${mine}?page_size=100`]: {
      transactions: [
        { txid: id('2'), height: 95, input_owner: friend, address_delta_micronoid: '5000000' },
        { txid: id('3'), height: 94, input_owner: mine, address_delta_micronoid: '-9000' },
        { txid: id('4'), height: 93, input_owner: friend, address_delta_micronoid: '70', coinbase: true },
      ],
    },
    [`/native/asset/${id('a')}/transfers?limit=100`]: {
      transfers: [
        moved(mine, '250'),
        moved(friend, '9'),
        { ...moved(mine, '3'), from: mine },
        { kind: 'burn', owner: mine, units: '1', txid: id('5'), height: 91 },
      ],
    },
  };
  const asked = [];
  const fetcher = async (url) => {
    const path = url.replace('https://explorer.example', '');
    asked.push(path);
    return { ok: path in pages, text: async () => JSON.stringify(pages[path]) };
  };
  const make = (more) =>
    createGateway({ nodeUrls: ['http://node'], fetcher, explorer: 'https://explorer.example', ...more });
  const ask = (g, a) => g.call({ method: 'received', params: [a] });

  assert.deepEqual((await ask(make(), mine)).result, {
    height: 100,
    noid: [
      { txid: id('2'), height: 95, from: friend, amount: 5_000_000 },
      { txid: id('4'), height: 93, from: null, amount: 70 },
    ],
    token: [{ txid: id('1'), height: 90, from: friend, asset: id('a'), units: '250', symbol: 'FARM' }],
  });
  assert.equal(asked.length, 4, 'a token whose page fails does not spoil the rest');

  assert.ok((await ask(make(), '../../secret')).error);
  assert.equal((await ask(make({ explorer: '' }), mine)).code, 'unsupported');
  assert.match((await ask(make({ lists: () => false }), mine)).error, /Too many/);
  assert.equal(asked.length, 4, 'none of these reaches the explorer');
});

function wallet(answer, activity) {
  let data = { ...emptyBook(), accounts: [{ address: mine }], activity };
  const book = { read: () => structuredClone(data), write: (v) => (data = v) };
  const rpc = walletTransport({ gateway: async () => answer(), signer: {}, book, prove() {}, unlock() {} });
  return { look: () => rpc('walletReceived'), activity: () => data.activity };
}
const got = (height, amount = 50) => ({ kind: 'received', amount, address: mine, height, status: 'done' });
const paid = (c, height, amount = 50) => ({ txid: id(c), height, from: friend, amount });

test('each payment gets its own transaction, also when the same amount comes every month', async () => {
  let list = { height: 299, noid: [paid('1', 100), paid('2', 200)], token: [] };
  const w = wallet(() => list, [got(300), got(205)]);

  assert.equal(await w.look(), true);
  assert.equal(
    w.activity()[0].txid,
    undefined,
    'the explorer has not read that far, so an older payment is not taken for it',
  );
  assert.equal(w.activity()[1].txid, id('2'));
  assert.equal(await w.look(), false, 'nothing new');

  list = { height: 301, noid: [paid('3', 298), paid('2', 200), paid('1', 100)], token: [] };
  assert.equal(await w.look(), true);
  assert.deepEqual(
    w.activity().map((a) => [a.txid, a.height, a.from]),
    [
      [id('3'), 298, friend],
      [id('2'), 200, friend],
    ],
  );
});

test('received tokens are listed once, in order, and nonsense is left out', async () => {
  const token = { txid: id('7'), height: 150, from: friend, asset: id('a'), units: '250', symbol: 'FARM' };
  const bad = [
    { ...token, txid: 'javascript:1' },
    { ...token, txid: id('8'), units: '-5' },
    { ...token, txid: id('9'), from: '<b>' },
    { ...token, txid: id('6'), height: 9999 },
    { ...token, txid: id('4'), height: -1 },
    { ...token, txid: id('5'), asset: 'x' },
  ];
  const sent = { kind: 'sent', amount: 1, address: mine, to: friend, txid: id('7'), height: 160, status: 'done' };
  const w = wallet(() => ({ height: 400, noid: [], token: [token, token, ...bad] }), [sent, got(100)]);

  assert.equal(await w.look(), true);
  assert.equal(await w.look(), false);
  assert.deepEqual(
    w.activity().map((a) => [a.kind, a.height, a.token?.units]),
    [
      ['sent', 160, undefined],
      ['received', 150, '250'],
      ['received', 100, undefined],
    ],
  );
});

test('worthless tokens cannot bury real payments', async () => {
  const spam = Array.from({ length: 2000 }, (_, i) => ({
    ...{ txid: i.toString(16).padStart(64, '0'), height: 200 + i, from: friend },
    ...{ asset: id('a'), units: '1', symbol: 'FREE' },
  }));
  const w = wallet(() => ({ height: 9000, noid: [], token: spam }), [got(100), got(90)]);
  assert.equal(await w.look(), true);
  assert.equal(await w.look(), false);
  assert.equal(w.activity().length, 102);
  assert.equal(w.activity()[0].height, 2199, 'the newest are kept');
  assert.deepEqual(
    w
      .activity()
      .slice(-2)
      .map((a) => a.height),
    [100, 90],
  );
});

test('an answer in the wrong form changes nothing', async () => {
  for (const answer of [null, {}, { height: 9, noid: 'x', token: [] }, { height: 9, noid: [], token: null }]) {
    const before = [got(5)];
    const w = wallet(() => answer, before);
    await assert.rejects(w.look());
    assert.deepEqual(w.activity(), before);
  }
});
