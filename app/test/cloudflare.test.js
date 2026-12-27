// The Cloudflare Worker, with stand-ins for what Cloudflare provides: it must answer like the server, and refuse the same things.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { worker } from '../../hosting/cloudflare/worker.js';
import { HEADERS } from '../gateway.js';
import { encodeAddress } from '../public/js/address.js';
import { contractAddress, encodeOpening } from '../public/js/contract.js';
import { Network, nodeTransport, remoteProver } from '../public/js/network.js';
import { DAY_BLOCKS, NOID, NO_CAP, buildSafe } from '../public/js/safe.js';

const wasm = new WebAssembly.Module(readFileSync(new URL('../public/core.wasm', import.meta.url)));
const SITE = 'https://safe.example.org';

function cloud(published) {
  const boxes = new Map();
  let count = 0;
  const limits = { READS: Infinity, CHANGES: Infinity, CARDS: Infinity, STORED: Infinity, COSTLY: Infinity };
  const limiter = (name) => ({ limit: async () => ({ success: limits[name]-- > 0 }) });

  const env = {
    NOID_RPC: 'https://one.example,https://two.example',
    LISTS: {
      get: async (key) => boxes.has(key) && { etag: boxes.get(key).etag, text: async () => boxes.get(key).body },
      delete: async (key) => void boxes.delete(key),
      put: async (key, body, { onlyIf }) => {
        const old = boxes.get(key)?.etag;
        if (onlyIf instanceof Headers ? old : onlyIf.etagMatches !== old) return null;
        boxes.set(key, { body, etag: `e${++count}` });
        return { etag: `e${count}` };
      },
    },
    READS: limiter('READS'),
    CHANGES: limiter('CHANGES'),
    CARDS: limiter('CARDS'),
    STORED: limiter('STORED'),
    COSTLY: limiter('COSTLY'),
    ASSETS: {
      fetch: async (request) =>
        new URL(request.url).pathname === '/index.html'
          ? new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
          : new Response('secret detail', { status: 404 }),
    },
  };

  const { fetch } = worker(wasm, published);
  const ask = (path, init, site = SITE) => fetch(new Request(site + path, init), env);
  const post = (path, body, headers = {}) =>
    ask(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });

  return { ask, post, limits, env };
}

test('lists: the same answers as the server', async () => {
  const { post, limits } = cloud();
  const secret = 'cd'.repeat(32);
  const lists = (question, headers) => post('/lists', question, headers);
  const made = await (await lists({ do: 'list.put', secret, tag: null, body: 'sealed' })).json();

  assert.deepEqual((await (await lists({ do: 'list.get', secret })).json()).result, {
    tag: made.result.tag,
    body: 'sealed',
  });
  assert.equal((await lists({ do: 'list.put', secret, tag: null, body: 'again' })).status, 409);
  assert.equal((await lists({ do: 'list.get', secret }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await lists({ do: 'list.put', secret, body: 'x'.repeat(700_000) })).status, 413);
  assert.equal((await lists({ do: 'card.put', address: 'o1x', card: 'false' })).status, 400);
  assert.equal((await lists({ do: 'list.drop', secret })).status, 200);
  assert.equal((await (await lists({ do: 'list.get', secret })).json()).result, null);

  limits.STORED = 3; // pieces of 16 KB
  assert.equal((await lists({ do: 'list.put', secret, tag: null, body: 'x'.repeat(60_000) })).status, 429);
  limits.STORED = 3;
  assert.equal((await lists({ do: 'list.put', secret, tag: null, body: 'x'.repeat(30_000) })).status, 200);
  limits.STORED = Infinity;
  limits.CARDS = 0;
  assert.equal((await lists({ do: 'card.put', address: 'o1x', card: 'false' })).status, 429);
  limits.READS = 0;
  assert.equal((await lists({ do: 'list.get', secret })).status, 429);
});

test('pages: the app with its security headers, and nothing else', async () => {
  const { ask } = cloud();
  const home = await ask('/');

  assert.equal(home.status, 200);
  assert.equal(await home.text(), '<!doctype html>');
  for (const [name, value] of Object.entries(HEADERS)) assert.equal(home.headers.get(name), value);

  for (const path of ['/help', '/safe/k3x9q7wd/send'])
    assert.equal(await (await ask(path)).text(), '<!doctype html>', path);

  const guess = await ask('/id_rsa');
  assert.equal(guess.status, 404);
  assert.equal(await guess.text(), '<!doctype html>'); // a person still gets the app

  const none = await ask('/wrangler.toml');
  assert.equal(none.status, 404);
  assert.ok(!(await none.text()).includes('secret detail'));
  assert.equal((await ask('/', { method: 'DELETE' })).status, 405);
  assert.equal((await ask('/rpc')).status, 405);

  const old = await ask('/start', {}, 'http://safe.example.org');
  assert.equal(old.status, 301);
  assert.equal(old.headers.get('location'), 'https://safe.example.org/start');
});

test('noidsafe.com is one page, and the rest is at app.noidsafe.com', async () => {
  const { ask } = cloud();
  const at = async (path) => {
    const answer = await ask(path, undefined, 'https://noidsafe.com');
    assert.equal(answer.headers.get('x-content-type-options'), 'nosniff', path);
    return [answer.status, answer.headers.get('location')];
  };

  assert.deepEqual(await at('/'), [200, null]);
  assert.deepEqual(await at('/connect'), [302, '/']);
  assert.deepEqual(await at('/start'), [302, 'https://app.noidsafe.com/start']);
  assert.deepEqual(await at('/help'), [302, 'https://app.noidsafe.com/help']);
  const main = '<https://noidsafe.com/>; rel="canonical"';
  for (const site of ['https://noidsafe.com', 'https://app.noidsafe.com'])
    assert.equal((await ask('/', undefined, site)).headers.get('link'), main); // the one that search engines show
  assert.equal((await ask('/help', undefined, 'https://app.noidsafe.com')).headers.get('link'), null);
  assert.deepEqual(await at('/wp-login'), [404, null]); // nothing to follow for a program that guesses
  assert.equal((await ask('/start', undefined, 'https://app.noidsafe.com')).status, 200);
  assert.equal((await ask('/rpc', undefined, 'https://noidsafe.com')).status, 405); // released apps still ask here
});

test('one address: www and http both lead to the plain https one', async () => {
  const { ask } = cloud();
  const target = async (site, path) => {
    const answer = await ask(path, undefined, site);
    return [answer.status, answer.headers.get('location')];
  };

  assert.deepEqual(await target('https://www.example.org', '/help?a=1'), [301, 'https://example.org/help?a=1']);
  assert.deepEqual(await target('http://www.example.org', '/'), [301, 'https://example.org/']);
  assert.deepEqual(await target('http://example.org', '/help'), [301, 'https://example.org/help']);
  assert.deepEqual(await target('https://www.example.org', '//evil.example/x'), [
    301,
    'https://example.org//evil.example/x',
  ]);
  assert.deepEqual(await target('https://example.org:8443', '/help'), [301, 'https://example.org/help']);
  assert.deepEqual(await target('http://example.org:8080', '/'), [301, 'https://example.org/']);
  assert.equal((await target('https://example.org', '/'))[0], 200);
});

test('downloads: only the published app, straight from GitHub', async () => {
  const file = { version: '9.9.9', file: 'NoidSafe_9.9.9.apk', size: 12, sha256: 'ab'.repeat(32) };
  const asked = [];
  const fetcher = async (url, { headers }) => {
    asked.push([url, headers.range]);
    return new Response('the rest', { status: 206, headers: { 'content-range': 'bytes 4-11/12' } });
  };
  const { ask } = cloud({ repository: 'some/where', apps: { windows: null, android: file }, fetcher });

  // The Mac apps are found by themselves, because no commit follows after they were published.
  const sums = { size: 5, sha256: 'ab'.repeat(32) };
  const mac = cloud({
    repository: 'some/where',
    apps: { android: file },
    fetcher: async (url) =>
      url.endsWith('.atom')
        ? new Response('<link href="https://github.com/some/where/releases/tag/mac-v9.9.8"/>')
        : Response.json({ macApple: sums, macIntel: sums, macAppleLite: sums, macIntelLite: sums }),
  });
  const all = await mac.ask('/downloads', { headers: { origin: 'tauri://localhost' } });
  assert.equal(all.headers.get('access-control-allow-origin'), 'tauri://localhost', 'the Mac app asks as well');
  const list = await all.json();
  assert.deepEqual([list.android.file, list.macIntelLite.version], [file.file, '9.9.8']);
  assert.ok(!JSON.stringify(list).includes('some/where'));
  const image = await mac.ask(`/download/${list.macIntelLite.file}`);
  assert.equal(
    image.headers.get('location'),
    'https://github.com/some/where/releases/download/mac-v9.9.8/NoidSafe-Lite_9.9.8_mac-intel.dmg',
  );

  const away = await ask(`/download/${file.file}`);
  assert.deepEqual(
    [away.status, away.headers.get('location')],
    [302, 'https://github.com/some/where/releases/download/v9.9.9/NoidSafe_9.9.9.apk'],
  );

  // The content itself, for the download page and the apps
  const passed = await ask(`/download/${file.file}/data`, { headers: { range: 'bytes=4-' } });
  assert.deepEqual([passed.status, passed.headers.get('content-range')], [206, 'bytes 4-11/12']);
  assert.equal(passed.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await passed.text(), 'the rest');
  assert.deepEqual(asked, [['https://github.com/some/where/releases/download/v9.9.9/NoidSafe_9.9.9.apk', 'bytes=4-']]);
  assert.equal((await ask('/download/other.apk/data')).status, 404);
  for (const other of ['/download/other.exe', '/download/', '/download/../wrangler.toml'])
    assert.equal((await ask(other)).status, 404, other);
});

test('blockchain: only public questions, and the second node when the first is gone', async (t) => {
  const { ask, post, limits } = cloud();
  const asked = [];

  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    asked.push(String(url));
    if (String(url).startsWith('https://one')) throw new Error('gone');
    return new Response(`{"id":${JSON.parse(body).id},"result":{"creation_id": 18446744073709551615}}`);
  });

  const answers = await (
    await post('/rpc', [
      { method: 'getSlot', params: [1] },
      { method: 'walletSend', params: [] },
    ])
  ).json();
  assert.equal(answers[0].result.creation_id, '18446744073709551615', 'large numbers stay exact');
  assert.match(answers[1].error, /does not use/);
  assert.deepEqual([...new Set(asked)], ['https://one.example', 'https://two.example']);

  assert.equal((await post('/rpc', [])).status, 400);
  assert.equal((await post('/rpc', Array(65).fill({ method: 'getSlot', params: [1] }))).status, 400);
  assert.equal((await post('/rpc', 'not json')).status, 400);
  const many = (n, method = 'getTx') =>
    post(
      '/rpc',
      Array.from({ length: n }, (_, i) => ({ method, params: [i] })),
    );
  limits.READS = 3;
  assert.equal((await many(24)).status, 200, 'three times eight questions');
  limits.READS = 3;
  assert.equal((await many(25)).status, 429);
  limits.READS = Infinity;
  limits.COSTLY = 2;
  assert.equal((await many(3, 'walletWatchObject')).status, 429);
  limits.COSTLY = 2;
  const same = Array.from({ length: 64 }, () => ({ method: 'prepareNativeIntent', params: [{ action: 'inspect' }] }));
  assert.equal((await post('/rpc', same)).status, 429, 'equal questions count as well');
  limits.READS = 0;
  assert.equal((await ask('/health')).status, 429);
  assert.equal((await post('/rpc', [{ method: 'getSlot', params: [1] }])).status, 429);
});

test('proving is left to the device', async (t) => {
  const { ask, post } = cloud();
  t.mock.method(globalThis, 'fetch', async () => new Response('{"result":{"tip_height":5}}'));
  assert.deepEqual(await (await ask('/health')).json(), { ok: true, height: 5, prover: false });
  assert.notEqual((await post('/prove', 'x', { 'content-type': 'application/octet-stream' })).status, 200);

  const asked = [];
  const prove = remoteProver({
    fetcher: async (url) => {
      asked.push(url);
      return Response.json({ prover: false });
    },
  });
  for (let i = 0; i < 2; i++) await assert.rejects(prove(new Uint8Array(1)), /does not prove/);
  assert.deepEqual(asked, ['/health'], 'asked once, and no job was sent');
});

test('a node that keeps no history is asked for it once a minute, not at every look', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const [child, mum, aunt] = [1, 2, 3].map((n) => encodeAddress(new Uint8Array(32).fill(n)));
  const { definition } = buildSafe({
    beneficiary: child,
    signers: [aunt],
    recovery: mum,
    limit: 100 * NOID,
    period: 30 * DAY_BLOCKS,
    maxRequest: NO_CAP,
    rules: 2,
    start: 5_000,
    endHeight: 5_000 + 365 * DAY_BLOCKS,
    maxFee: NOID,
  });

  let watched = 0;
  let keeps = false;
  const net = new Network(async (method) => {
    if (method === 'getObjectInstances') return { slots: [], next_slot: null };
    assert.equal(method, 'walletWatchObject');
    watched++;
    if (!keeps) throw Object.assign(new Error('Not here.'), { code: 'unsupported' });
    return {
      opening_hex: Buffer.from(encodeOpening(definition)).toString('hex'),
      address: contractAddress(definition),
    };
  });

  for (let i = 0; i < 10; i++) await net.coins(definition);
  assert.equal(watched, 1);

  keeps = true;
  t.mock.timers.tick(61_000);
  for (let i = 0; i < 10; i++) await net.coins(definition);
  t.mock.timers.tick(61_000);
  await net.coins(definition);
  assert.equal(watched, 2, 'and never again once it keeps the history');
});

test('a busy server is told apart from a broken one, so the app keeps what it shows', async () => {
  const { limits, ask } = cloud();
  limits.READS = 0;
  const fetcher = (path, init) => ask(path, init);
  await assert.rejects(nodeTransport({ fetcher })('getContractProtocol'), (e) => e.busy && !e.offline);
});

test('the last price is shared, so a copy that is refused still has one', async () => {
  const shelf = new Map();
  const refused = async () => new Response('{}', { status: 429 });
  const old = globalThis.caches;
  globalThis.caches = {
    default: {
      match: async (key) => shelf.get(key)?.clone(),
      put: async (key, answer) => void shelf.set(key, answer),
    },
  };
  try {
    const kept = { usd: 0.14, rates: { usd: 0.14 }, at: Date.now() + 60_000 };
    shelf.set(`${SITE}/last-price`, new Response(JSON.stringify(kept)));
    const [answer] = await (await cloud({ fetcher: refused }).post('/rpc', [{ method: 'price', params: [] }])).json();
    assert.deepEqual(answer.result, kept);
  } finally {
    globalThis.caches = old;
  }
});
