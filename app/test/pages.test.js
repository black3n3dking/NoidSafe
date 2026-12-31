// Ordinary addresses for every page, what the servers answer to them, and old addresses with a # in them.
import { isAddress } from '../public/js/address.js';
import { DONATE, tip } from '../public/js/donate.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { byShortId, exists, followLinks, isPage, parts, shortId } from '../public/js/pages.js';
import { createServer } from '../server.js';

test('pages and files are told apart', () => {
  for (const p of ['/', '/help', '/wallet/security', '/safe/k3x9q7wd/send', '/help/']) assert.ok(isPage(p), p);
  for (const p of [
    '/js/app.js',
    '/download/',
    '/download/some-app',
    '/.env',
    '/../secret',
    '//evil.example',
    '/a b',
    '/<script>',
    '',
  ])
    assert.ok(!isPage(p), p);
  const worker = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.ok(worker.includes(String(isPage)), 'the service worker must use the same rule');
});

test('the copy for use without internet holds every file of the app', () => {
  const read = (file) => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
  const kept = read('sw.js');
  const loaded = read('index.html');
  for (const file of readdirSync(new URL('../public/js/', import.meta.url))) {
    assert.ok(kept.includes(`'${file.replace('.js', '')}'`), `${file} is not in sw.js`);
    if (!['worker.js', 'jsqr.js'].includes(file))
      assert.ok(loaded.includes(`/js/${file}`), `${file} is not in index.html`);
  }
});

test('every page that the app opens or links to exists', () => {
  const code = readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');
  const used = [
    ...[...code.matchAll(/\bpage === '(\w*)'/g)].map((m) => m[1]),
    ...[...code.matchAll(/(?:href: |replace\(|open\()['`]\/([a-z]+)/g)].map((m) => m[1]),
  ];
  assert.ok(new Set(used).size >= 9);
  for (const page of used) assert.ok(exists(`/${page}`), page);
  for (const path of ['/id_rsa', '/secrets', '/actuator/env', '/constructor']) assert.ok(!exists(path), path);
});

test('an old address becomes the new one, and never leads elsewhere', () => {
  const seen = (hash) => {
    const at = { hash, pathname: '/' };
    Object.assign(globalThis, {
      location: at,
      history: { replaceState: (a, b, path) => Object.assign(at, { hash: '', pathname: path }) },
      document: { addEventListener() {} },
      addEventListener() {},
    });
    followLinks();
    return at.pathname;
  };
  assert.equal(seen('#/wallet/security'), '/wallet/security');
  assert.deepEqual(parts(), ['wallet', 'security']);
  assert.equal(seen('#/'), '/');
  assert.deepEqual(parts(), ['']);
  assert.equal(seen('#//evil.example/x'), '/');
  assert.equal(seen('#/js/app.js'), '/');
  assert.equal(seen('#main'), '/');
  for (const name of ['location', 'history', 'document', 'addEventListener']) delete globalThis[name];
});

test('a safe is found by the end of its address, and never mistaken for another', () => {
  const safes = ['o1aaaaaaaaaa11112222', 'o1bbbbbbbbbb11112222', 'o1cccccccccc33334444'].map((id) => ({ id }));
  assert.equal(shortId(safes[2].id, safes), '33334444');
  assert.equal(byShortId('33334444', safes), safes[2]);
  assert.equal(shortId(safes[0].id, safes), safes[0].id);
  assert.equal(byShortId(safes[0].id, safes), safes[0]);
  for (const text of ['11112222', '4444', '', undefined]) assert.equal(byShortId(text, safes), null);
});

test('the server answers every page with the app, and nothing else', async (t) => {
  const server = createServer({ nodeUrls: ['http://127.0.0.1:9'], prover: null });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const ask = (path) => fetch(`http://127.0.0.1:${server.address().port}${path}`);
  for (const path of ['/', '/help', '/safe/k3x9q7wd/send']) {
    const r = await ask(path);
    assert.equal(r.status, 200, path);
    assert.match(await r.text(), /<title>NoidSafe: /);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  }
  const guess = await ask('/actuator/heapdump');
  assert.equal(guess.status, 404);
  assert.match(await guess.text(), /<title>NoidSafe: /); // a person still gets the app
  for (const path of ['/js/none.js', '/package.json', '/.env']) assert.equal((await ask(path)).status, 404, path);
});

test('the page asks for all its files at once, and only for files that it needs', () => {
  const at = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  const needed = new Set();
  const follow = (name) => {
    if (needed.has(name)) return;
    needed.add(name);
    for (const [, next] of at(`js/${name}.js`).matchAll(/^(?:import|export|\})[^;]*?'\.\/([\w-]+)\.js'/gm))
      follow(next);
  };
  follow('app');
  const asked = [
    ...at('index.html').matchAll(/(?:modulepreload" href|script type="module" src)="\/js\/([\w-]+)\.js"/g),
  ];
  assert.deepEqual(asked.map((m) => m[1]).sort(), [...needed].sort());
});

test('a donation is never more than a tenth of what somebody has', () => {
  assert.ok(isAddress(DONATE));
  for (const [has, filled] of [
    [5000, 50],
    [500, 50],
    [499, 15],
    [60, 5],
    [10, 1],
    [9, 0],
  ])
    assert.equal(tip(has * 1e6), filled * 1e6);
});

test('whoever reads without JavaScript finds the same words as on the front page', () => {
  const at = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
  const page = at('index.html');
  const plain = page.match(/<noscript>([^]*)<\/noscript>/)[1].replace(/\s+/g, ' ');
  const front = at('js/mywallet.js');
  for (const words of [
    'Let the blockchain keep you on budget',
    'A wallet and a safe for your assets. Save for years, spend a little every month, and pay offline.',
    'Send, receive and swap NOID and tokens',
    'For you, or for someone you look after',
    'Pay by QR code. Confirmed once online.',
    '125,000 NOID',
    '1,000 NOID',
    'Guardians approve',
    'Someone you choose',
    'Nobody can raise the limit',
    'Not you, not us, not a thief',
    'Your keys stay with you',
    '100% public code',
  ])
    for (const text of [plain, front]) assert.ok(text.includes(words), words);

  const facts = JSON.parse(page.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)[1]);
  assert.equal(facts.url, 'https://noidsafe.com/');
  assert.ok(at('robots.txt').includes('Sitemap: https://noidsafe.com/sitemap.xml'));
  for (const [, link] of at('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)) {
    const { hostname, pathname } = new URL(link);
    assert.ok(exists(pathname), link);
    assert.equal(hostname, pathname === '/' ? 'noidsafe.com' : 'app.noidsafe.com');
  }
});
