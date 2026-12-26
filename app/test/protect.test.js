import { readFileSync } from 'node:fs';
import { createGateway } from '../public/js/gateway.js';
// The reminder to protect the money goes away only after proof, passwords must be hard to guess, and codes cannot pretend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { covered, safesState, wordsState } from '../public/js/backup.js';
import { lockKey, newKey, openBackup, renewed, sealBackup, unlockKey } from '../public/js/keys.js';
import { weakPassword } from '../public/js/password.js';
import { loadCore } from '../public/js/signer.js';
import { Store } from '../public/js/store.js';
import { createServer } from '../server.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};

const safe = (id, limit = 5) => ({ id, network: 'node', terms: { limit } });
const DAY = 86_400_000;

test('saving is not enough: the safes file counts only once it was opened and holds everything', () => {
  const store = new Store(memory());
  const accounts = [{ index: 0 }];

  assert.ok(safesState(store, [], accounts).ok, 'without safes there is nothing to save');
  let safes = [safe('a')];
  let s = safesState(store, safes, accounts);
  assert.deepEqual([s.ok, s.kept, s.old], [false, false, false]);
  store.write('backup.keptOf', s.contents);
  s = safesState(store, safes, accounts);
  assert.deepEqual([s.ok, s.kept], [false, true], 'saved, not proven');
  store.write('backup.of', s.contents);
  store.write('backup.checked', Date.now());
  assert.ok(safesState(store, safes, accounts).ok);
  safes = [...safes, safe('b')];
  s = safesState(store, safes, accounts);
  assert.deepEqual([s.ok, s.old], [false, true], 'a new safe asks for a new file');
  assert.equal(safesState(store, [safe('a')], [...accounts, { index: 1 }]).ok, false, 'and so does a new account');
  // An older version marked this as done after a click on Copy. That is asked for again.
  const old = new Store(memory());
  old.write('backup.of', safesState(old, [safe('a')], accounts).contents);
  assert.deepEqual(
    [safesState(old, [safe('a')], accounts).ok, safesState(old, [safe('a')], accounts).kept],
    [false, true],
  );
});

test('an old, foreign or damaged safes file is never accepted as proof', async () => {
  const key = newKey();
  const accounts = [{ index: 0 }];
  const one = await sealBackup(key, { v: 1, accounts, safes: [safe('a')] });

  assert.ok(covered(await openBackup(key, one), [safe('a')], accounts));
  assert.ok(!covered(await openBackup(key, one), [safe('a'), safe('b', 6)], accounts));
  assert.ok(!covered(await openBackup(key, one), [safe('a', 6)], accounts), 'same name, other rules');
  assert.ok(!covered(await openBackup(key, one), [safe('a')], [...accounts, { index: 1 }]));
  for (const junk of [null, {}, { safes: [null], accounts: [null] }]) assert.ok(!covered(junk, [safe('a')], accounts));
  await assert.rejects(openBackup(newKey(), one), /other words/);
  await assert.rejects(openBackup(key, one.slice(0, -12)));
  await assert.rejects(openBackup(key, one.slice(0, 60) + (one[60] === 'A' ? 'B' : 'A') + one.slice(61)));
});

test('the words are asked for again after a month, then twice a year', () => {
  const store = new Store(memory());
  const now = Date.now();

  assert.deepEqual(wordsState(store, now), { ok: false, checked: 0, due: false });
  store.write('backedUp', true);
  store.write('words.checked', now);
  assert.equal(wordsState(store, now + 29 * DAY).due, false);
  assert.equal(wordsState(store, now + 31 * DAY).due, true);
  store.write('words.later', now + 38 * DAY);
  assert.equal(wordsState(store, now + 32 * DAY).due, false);
  store.write('words.checked', now + 39 * DAY);
  store.write('words.again', true);
  assert.equal(wordsState(store, now + 39 * DAY + 100 * DAY).due, false);
  assert.equal(wordsState(store, now + 39 * DAY + 190 * DAY).due, true);
  const old = new Store(memory());
  old.write('backedUp', true); // from a version that kept no date
  assert.deepEqual(wordsState(old, now), { ok: true, checked: 0, due: false });
  assert.equal(wordsState(old, now + 31 * DAY).due, true);
});

test('passwords that a thief tries first are refused', async () => {
  for (const p of [
    'short',
    '12345678',
    '11111111',
    'aaaaaaaaaa',
    'password',
    'Password1!',
    'p@ssw0rd2026',
    'qwertyuiop'.slice(0, 6) + '1234',
    'abcdefgh',
    'abababab',
    '87654321',
    '19901225',
    'iloveyou',
    'NoidSafe2026',
    'kenya2026',
    'Bitcoin123',
    '1q2w3e4r5t6y',
    'zaq12wsx',
    'I love my wife',
    'ilovemywife123',
    'passwordpasswordpassword',
    'test password',
    'CorrectHorseBatteryStaple',
  ]) {
    assert.ok(weakPassword(p), p);
    await assert.rejects(lockKey(newKey(), p));
  }
  for (const p of [
    'correct horse battery',
    'mango river lamp seven',
    'tR7#kq9Lw2',
    'family practice words',
    'xKqRtWbZpLmN',
    'Watoto wangu wawili',
    'masterful giraffe',
  ])
    assert.equal(weakPassword(p), null, p);
});

/** Made by version 2.4.9. */
const OLD = {
  v: 1,
  rounds: 600000,
  salt: 'kXibv8HMpa3GETjGSqcAUg==',
  iv: 'hFS9tHyKdRpOdmVG',
  box: 'zlMAKtZKAXZfMAsqnvXZ9NkM3EOdTBHy/DAtuwOA0ewAie/D++eWa3OBC51wV+XI',
};

test('a wallet from an older version opens, and gets the present lock with the same key and password', async () => {
  const { stretch } = await loadCore(readFileSync(new URL('../public/core.wasm', import.meta.url)));
  const none = () => assert.fail('the old lock does not need it');
  const pass = 'mango river lamp';

  await assert.rejects(unlockKey(OLD, 'mango river lamb', none), /not right/);
  const key = await unlockKey(OLD, pass, none);
  assert.deepEqual(key, new Uint8Array(32).fill(9));

  const next = await renewed(OLD, key, pass, stretch);
  assert.deepEqual([next.v, next.kdf, next.memory, next.passes], [2, 'argon2id', 65_536, 2]);
  assert.notEqual(next.salt, OLD.salt);
  assert.deepEqual(await unlockKey(next, pass, stretch), key);
  await assert.rejects(unlockKey(next, 'mango river lamb', stretch), /not right/);
  assert.equal(await renewed(next, key, pass, stretch), null, 'once is enough');

  // Too little memory is not a wrong password, and leaves the old lock alone.
  const full = async () => Promise.reject(new Error('Not enough memory'));
  await assert.rejects(unlockKey(next, pass, full), /memory/);
  await assert.rejects(renewed(OLD, key, pass, full), /memory/);

  // Also a password that would be refused today keeps working.
  assert.ok(await renewed(OLD, key, 'Password1!', stretch));
});

test('the server sends every protection header and counts one home as one visitor', async (t) => {
  const app = createServer({ nodeUrls: ['http://127.0.0.1:1'], proxy: true, limits: { calls: 2, callsPerSecond: 0 } });
  const base = await new Promise((r) => app.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${app.address().port}`)));
  t.after(() => {
    app.close();
    app.closeAllConnections();
  });
  const page = await fetch(base);
  for (const [k, v] of [
    ['content-security-policy', /default-src 'none'.*frame-ancestors 'none'/],
    ['strict-transport-security', /max-age=63072000/],
    ['x-content-type-options', /nosniff/],
    ['permissions-policy', /^camera=\(self\), microphone=\(\), geolocation=\(\)/], // our own page scans QR codes
    ['referrer-policy', /no-referrer/],
  ])
    assert.match(page.headers.get(k), v);

  const ask = (from) =>
    fetch(`${base}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': from },
      body: '[{"method":"price","params":[]}]',
    }).then((r) => r.status);

  assert.equal(await ask('2001:db8:1:2::1'), 200);
  assert.equal(await ask('2001:db8:1:2:ffff::9'), 200);
  assert.equal(await ask('2001:db8:1:2:abcd:1:2:3'), 429, 'another address of the same home');
  assert.equal(await ask('2001:db8:1:3::1'), 200);
  assert.equal(await ask('203.0.113.7'), 200);
  assert.equal(await ask('203.0.113.8'), 200);
});

test('opening a safe again does not count against the limit, but new ones do', async () => {
  let left = 1;
  const answer = { json: async () => ({ result: {} }), ok: true, status: 200 };
  const { call } = createGateway({
    nodeUrls: ['http://node'],
    reuse: 0,
    watches: () => left-- > 0,
    fetcher: async () => ({ ...answer, text: async () => '{"result":{}}' }),
  });
  const open = (id) => call({ method: 'walletWatchObject', params: [id] }, 'someone');
  assert.ok(!(await open('a')).error);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(!(await open('a')).error);
  assert.match((await open('b')).error, /Too many safes/);
});

test('tokens come from the block explorer only in a clean form, and never when it is switched off', async () => {
  const vectors = readFileSync(new URL('./vectors.json', import.meta.url), 'utf8');
  const mine = vectors.match(/o1[a-z0-9]{58}/)[0];
  const asked = [];
  let answer = {};
  const fetcher = async (url) => {
    asked.push(url);
    return { ok: true, text: async () => JSON.stringify(answer) };
  };
  const make = (explorer) => createGateway({ nodeUrls: ['http://node'], fetcher, explorer });
  const ask = (g, a) => g.call({ method: 'tokenList', params: [a] });

  answer = {
    tokens: [
      {
        asset_id: 'a'.repeat(64),
        units: '250',
        media: { symbol: 'FARM', image_hash: 'd'.repeat(64) },
        price: { noid: '5', tokens: '2' },
        price_source: 'pool',
      },
      {
        asset_id: 'b'.repeat(64),
        units: '7',
        media: { image_hash: '../x' },
        price: { noid: '-5', tokens: '2' },
        price_source: 'pool',
      },
      { asset_id: 'e'.repeat(64), units: '9', price: { noid: '99999', tokens: '1' }, price_source: 'last_trade' },
      { asset_id: '<img>', units: '1' },
      { asset_id: 'c'.repeat(64), units: '-1' },
    ],
  };
  assert.deepEqual((await ask(make('https://explorer.example'), mine)).result, [
    {
      asset: 'a'.repeat(64),
      units: '250',
      symbol: 'FARM',
      picture: 'd'.repeat(64),
      price: { noid: '5', tokens: '2', pool: true },
    },
    { asset: 'b'.repeat(64), units: '7', symbol: null, picture: null, price: null },
    { asset: 'e'.repeat(64), units: '9', symbol: null, picture: null, price: null },
  ]);
  assert.deepEqual(asked, [`https://explorer.example/native/holdings/${mine}`]);

  assert.ok((await ask(make('https://explorer.example'), '../../secret')).error);
  assert.equal((await ask(make(''), mine)).code, 'unsupported');
  answer = { tokens: 'none' };
  assert.equal((await ask(make('https://explorer.example'), mine)).code, 'unsupported');
  assert.equal(asked.length, 2, 'neither a wrong address nor a switched-off explorer is asked');
});
