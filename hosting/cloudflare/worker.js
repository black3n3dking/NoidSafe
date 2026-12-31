// The whole NoidSafe website on Cloudflare: the app, public blockchain data, and the sealed lists. It holds no keys and no
// accounts. Unlike app/server.js it does not prove: that takes a second or two of computing, during which the same copy of the
// Worker could answer nobody else. The device does it instead. See wrangler.toml.
import { loadCore } from '../../app/public/js/signer.js';
import { DOWNLOADS } from '../../app/public/js/downloads.js';
import { requested, requestedData } from '../../app/public/js/fingerprint.js';
import { REPOSITORY, macFile, macShelf, newestMac, releaseData } from '../../app/repository.js';
import { exists, isPage } from '../../app/public/js/pages.js';
import { STORY, elsewhere, isFront } from '../../app/public/js/place.js';
import { MAX_ASK, answer, asked, changes } from '../../app/lists.js';
import { APPS, HEADERS, MAX_CALLS, MAX_RPC, createGateway, visitor } from '../../app/gateway.js';
import { download } from './downloads.js';

const memory = { best: 0, price: null, triedAt: 0, gotAt: 0 }; // lasts as long as Cloudflare keeps this copy of the Worker

const UNIT = 16 * 1024; // what somebody stores is counted in pieces of this size
const COSTLY = { walletWatchObject: 1, prepareNativeIntent: 1, received: 20 }; // much work for others, and how much

const refuse = (status, message) => {
  throw Object.assign(new Error(message), { status });
};

const bucketStore = (bucket) => ({
  async read(key) {
    const found = await bucket.get(key);
    return found && { body: await found.text(), tag: found.etag };
  },
  remove: (key) => bucket.delete(key),
  async write(key, body, tag) {
    const made = await bucket.put(key, body, {
      onlyIf: tag ? { etagMatches: tag } : new Headers({ 'if-none-match': '*' }),
    });

    return made ? made.etag : false;
  },
});

/** Reads a request, and stops as soon as it is larger than it may be. */
async function read(request, max) {
  const parts = [];
  let size = 0;

  for await (const part of request.body ?? []) {
    size += part.length;
    if (size > max) refuse(413, 'Request is too large.');
    parts.push(part);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** `module` is the wallet core (app/public/core.wasm). Here it only checks cards. */
export function worker(
  module,
  { repository = REPOSITORY, apps = DOWNLOADS, fetcher = (...a) => globalThis.fetch(...a) } = {},
) {
  let made = null;
  const core = async () => (made ??= await loadCore(module));

  // Every copy of the Worker shares the last answer.
  const shelf = () => [globalThis.caches?.default, 'https://app.noidsafe.com/last-mac-apps'];
  const macs = macShelf(() => newestMac(repository, fetcher), {
    async read() {
      const [cache, place] = shelf();
      return (await cache?.match(place))?.json();
    },
    async write(kept) {
      const [cache, place] = shelf();
      await cache?.put(place, new Response(JSON.stringify(kept), { headers: { 'cache-control': 'max-age=2592000' } }));
    },
  });

  const allowed = async (limit, who, times = 1) => {
    for (let i = 0; i < times; i++)
      if (!(await limit.limit({ key: who })).success) refuse(429, 'Too many requests. Wait a moment.');
  };

  async function lists(request, env, who) {
    const body = await read(request, MAX_ASK);
    const ask = JSON.parse(new TextDecoder().decode(body));
    if (asked(ask) === 'card.put') await allowed(env.CARDS, who);
    if (changes(ask)) {
      await allowed(env.CHANGES, who);
      await allowed(env.STORED, who, Math.ceil(body.length / UNIT));
    }
    return { result: await answer(bucketStore(env.LISTS), ask, await core()) };
  }

  async function rpc(request, env, who) {
    const calls = JSON.parse(new TextDecoder().decode(await read(request, MAX_RPC)));
    if (!Array.isArray(calls) || !calls.length || calls.length > MAX_CALLS) refuse(400, 'Bad request.');
    await allowed(env.READS, who, Math.ceil(calls.length / 8) - 1); // the first eight are paid for already
    await allowed(
      env.COSTLY,
      who,
      calls.reduce((n, c) => n + (Object.hasOwn(COSTLY, c?.method) ? COSTLY[c.method] : 0), 0),
    );
    const { call } = createGateway({ nodeUrls: env.NOID_RPC.split(','), shared: false, memory, fetcher });
    // Every copy of the Worker shares the last price, because the price website answers few of them.
    const shelf = calls.some((c) => c?.method === 'price') && globalThis.caches?.default;
    const place = `${new URL(request.url).origin}/last-price`;
    const kept =
      shelf &&
      (await shelf
        .match(place)
        .then((r) => r?.json())
        .catch(() => null));
    if (kept?.at > (memory.price?.at ?? 0)) memory.price = kept;
    // And what was traded in a month, which takes many questions to find out.
    const ranks = calls.some((c) => c?.method === 'tokenMarkets') && globalThis.caches?.default;
    const board = `${new URL(request.url).origin}/last-months`;
    const before = memory.months?.at ?? 0;
    if (ranks && Date.now() - before > 3_600_000) {
      const known = await ranks
        .match(board)
        .then((r) => r?.json())
        .catch(() => null);
      if (known?.at > before) memory.months = known;
    }
    const had = memory.months?.at ?? 0;
    const answers = await Promise.all(calls.map((c) => call(c, who)));
    if (shelf && memory.price && memory.price.at > (kept?.at ?? 0))
      await shelf
        .put(place, new Response(JSON.stringify(memory.price), { headers: { 'cache-control': 'max-age=86400' } }))
        .catch(() => {});
    if (ranks && memory.months?.at > had)
      await ranks
        .put(board, new Response(JSON.stringify(memory.months), { headers: { 'cache-control': 'max-age=86400' } }))
        .catch(() => {});
    return answers;
  }

  async function app(file, env, who) {
    await allowed(env.READS, who);
    const answer = download(repository, file);
    for (const [name, value] of Object.entries(HEADERS)) answer.headers.set(name, value);
    answer.headers.set('cache-control', 'no-cache');
    return answer;
  }

  async function data(file, request, env, who) {
    await allowed(env.READS, who);
    const { status, headers, body } = await releaseData(repository, file, request.headers.get('range'), fetcher);
    return new Response(body, { status, headers: { ...HEADERS, ...headers } });
  }

  async function page(request, url, env, who) {
    if (request.method !== 'GET' && request.method !== 'HEAD') refuse(405, 'Not allowed.');
    const file = requested(url.pathname, apps) ?? macFile(url.pathname);
    if (file) return app(file, env, who);
    const content = requestedData(url.pathname, apps);
    if (content) return data(content, request, env, who);
    const inApp = isPage(url.pathname);
    const place = isFront(url) && exists(url.pathname) && inApp && elsewhere(url);
    if (place)
      return new Response(null, { status: 302, headers: { ...HEADERS, location: place, 'cache-control': 'no-cache' } });
    const found = await env.ASSETS.fetch(inApp ? new Request(new URL('/index.html', url), request) : request);
    if (found.status !== 200 && found.status !== 304) refuse(404, 'Not found.');
    const answer = new Response(
      found.body,
      inApp && !exists(url.pathname) ? { status: 404, headers: found.headers } : found,
    );
    for (const [name, value] of Object.entries(HEADERS)) answer.headers.set(name, value);
    answer.headers.set('cache-control', 'no-cache');
    // Both addresses begin with the same page, so search engines are told which one to show.
    if (url.pathname === '/') answer.headers.set('link', `<${STORY}>; rel="canonical"`);
    return answer;
  }

  async function fetch(request, env) {
    const url = new URL(request.url);
    const wanted = new URL(url);
    if (env.HTTPS !== 'off') Object.assign(wanted, { protocol: 'https:', port: '' }); // Cloudflare listens on more ports than ours
    wanted.hostname = url.hostname.replace(/^www\./, ''); // one address, because a browser keeps wallets apart for each
    if (wanted.href !== url.href) return Response.redirect(wanted.href, 301);

    const who = visitor(request.headers.get('cf-connecting-ip'));
    const origin = request.headers.get('origin');
    const guest = APPS.includes(origin);
    const share = guest ? { 'access-control-allow-origin': origin, vary: 'origin' } : {};
    const always = { ...HEADERS, ...share, 'cache-control': 'no-store' };

    const reply = (status, value) =>
      new Response(JSON.stringify(value), { status, headers: { ...always, 'content-type': 'application/json' } });

    try {
      if (url.pathname === '/health' && request.method === 'GET') {
        await allowed(env.READS, who);
        const { call } = createGateway({ nodeUrls: env.NOID_RPC.split(','), shared: false, memory });
        const tip = await call({ method: 'getContractProtocol', params: [] });
        return reply(tip.error ? 503 : 200, { ok: !tip.error, height: tip.result?.tip_height ?? null, prover: false });
      }

      if (url.pathname === '/downloads' && request.method === 'GET') {
        await allowed(env.READS, who);
        return reply(200, { ...apps, ...(await macs()) });
      }

      const work = { '/rpc': rpc, '/lists': lists }[url.pathname];
      if (!work) return await page(request, url, env, who);

      if (origin && !guest && origin !== url.origin) refuse(403, 'Request refused.');
      if (request.method === 'OPTIONS' && guest)
        return new Response(null, {
          status: 204,
          headers: {
            ...share,
            'access-control-allow-methods': 'POST',
            'access-control-allow-headers': 'content-type',
            'access-control-max-age': '86400',
          },
        });
      if (request.method !== 'POST') refuse(405, 'Use POST.');

      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') refuse(415, 'Bad request.');
      await allowed(env.READS, who);
      return reply(200, await work(request, env, who));
    } catch (e) {
      return reply(e.status ?? 400, { error: e.status ? e.message : 'Bad request.' });
    }
  }

  return { fetch };
}
