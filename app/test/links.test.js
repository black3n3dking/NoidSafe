// Links that carry a safe, a backup, a payment request or an address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newDemoState } from '../public/js/demo.js';
import { isSafesBackup, openBackup, sealBackup } from '../public/js/keys.js';
import { appLink, linkTo, readLink } from '../public/js/links.js';
import { readRequest, requestText } from '../public/js/offline.js';
import { exists, isPage } from '../public/js/pages.js';
import { Store, readShareCode, shareCode } from '../public/js/store.js';
import { family } from './people.js';

const WEB = 'https://app.noidsafe.com';
const ways = (text) => [linkTo(text, WEB), appLink(text), encodeURI(linkTo(text, WEB)), ` ${linkTo(text, WEB)}\n`];
const people = newDemoState().people.map((x) => x.address);

test('the page behind a link exists, and a server never sees what the link carries', () => {
  const url = new URL(linkTo('noidsafe1:abc', WEB));
  assert.ok(isPage(url.pathname) && exists(url.pathname));
  assert.equal(url.pathname + url.search, '/open');
  assert.equal(appLink('noidsafe1:abc'), 'noidsafe:open#noidsafe1:abc');
});

test('a backup comes back whole from a link, although chat apps change some letters', async () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  for (let n = 0; n < 40; n++) {
    const data = { v: 1, people: { a: 'x'.repeat(n) } };
    const code = await sealBackup(key, data);
    const link = linkTo(code, WEB);
    assert.match(link, /^[\w:/.#-]+$/);
    for (const way of ways(code)) {
      assert.ok(isSafesBackup(way));
      assert.deepEqual(await openBackup(key, way), data);
    }
    assert.deepEqual(await openBackup(key, code), data);
  }
});

test('a request and an address come back whole, and a code works everywhere a link does', () => {
  const net = { height: 430_000, anchor: 'ab'.repeat(32), slots: [5, 9], fee: 5800 };
  for (const ask of [
    { address: people[0] },
    { address: people[0], amount: 6_500_000 },
    { address: people[0], amount: 1, net },
  ]) {
    const text = requestText(ask);
    for (const way of [text, ...ways(text)]) assert.deepEqual(readRequest(way), readRequest(text));
    assert.equal(readRequest(text).amount, ask.amount ?? null);
  }
  for (const way of ways(people[1])) assert.equal(readRequest(way).address, people[1]);
});

test('a safe comes back whole from a link that an app on Windows can take', () => {
  const record = family(people[0], people[1], people[2]);
  const code = shareCode(record);
  for (const way of [code, ...ways(code)]) assert.deepEqual(readShareCode(way), readShareCode(code));
  assert.ok(appLink(code).length < 2000, String(appLink(code).length));
});

test('anything else stays as it is, and is then refused like any wrong code', () => {
  for (const text of [
    '',
    'hello',
    'https://app.noidsafe.com/help',
    'https://x.example/opening#b',
    'javascript:open#x',
    'noidsafe:run#x',
  ])
    assert.equal(readLink(text), text);
  for (const text of [
    'https://x.example/open#hello',
    'noidsafe:open#%E0%A4%A',
    `noidsafe:open#${'a'.repeat(70_000)}`,
  ]) {
    assert.equal(readRequest(text), null);
    assert.ok(!isSafesBackup(text));
    assert.throws(() => readShareCode(text));
  }
});

test('a link asks before it tells something new about a safe that is here already', () => {
  const kept = new Map();
  const store = new Store({
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => kept.set(k, v),
    removeItem: (k) => kept.delete(k),
  });
  const record = family(people[0], people[1], people[2]);
  assert.ok(store.adds(record), 'a new safe');
  store.save(record);
  assert.ok(!store.adds(readShareCode(shareCode(record))), 'the same safe');
  assert.ok(store.adds({ ...record, states: [['5', '430000']] }));
  assert.ok(store.adds({ ...record, goal: 7 }));
});

test('what chat apps do to a link does not matter', () => {
  const text = requestText({ address: people[0], amount: 6_500_000 });
  const link = linkTo(text, WEB);
  for (const changed of [
    link.replace('#', '?fbclid=Iw_1&utm_source=x#'),
    link.replace('/open', '/open/'),
    link.replace('#', '%23'),
    `Hi, please pay here: ${link}. Thanks!`,
    `<${link}>`,
    `(${link})`,
    link.replace('https://app', 'HTTPS://App'),
    appLink(text).replace('noidsafe:open', 'NOIDSAFE://open'),
  ])
    assert.deepEqual(readRequest(changed), readRequest(text), changed);
});
