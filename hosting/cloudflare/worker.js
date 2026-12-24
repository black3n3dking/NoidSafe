// Keeps the sealed lists on Cloudflare, in front of the NoidSafe server. It answers /lists by itself and passes everything
// else on. The storage (an R2 bucket) belongs to the Cloudflare account and is never public. See wrangler.toml.
import { loadCore } from '../../app/public/js/signer.js';
import { MAX_ASK, answer, changes } from '../../app/lists.js';

let ready = null;

const APPS = ['http://tauri.localhost', 'https://tauri.localhost', 'https://noidsafe.app.internal']; // the Windows and Android apps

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

/** `core` is the wallet core (app/public/core.wasm), which checks cards. */
export const worker = (core) => ({
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/lists') return fetch(request);

    const origin = request.headers.get('origin');
    const guest = APPS.includes(origin);

    const headers = {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(guest && { 'access-control-allow-origin': origin, vary: 'origin' }),
    };

    const reply = (status, value) => new Response(JSON.stringify(value), { status, headers });

    if (origin && !guest && origin !== url.origin) return reply(403, { error: 'Request refused.' });
    if (request.method === 'OPTIONS' && guest)
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '86400',
        },
      });
    if (request.method !== 'POST') return reply(405, { error: 'Use POST.' });
    if (!/^application\/json\b/.test(request.headers.get('content-type') ?? ''))
      return reply(415, { error: 'Bad request.' });

    try {
      const text = Number(request.headers.get('content-length') ?? 0) > MAX_ASK ? '' : await request.text();
      if (!text || text.length > MAX_ASK) return reply(413, { error: 'Request is too large.' });
      const ask = JSON.parse(text);
      const key = request.headers.get('cf-connecting-ip') ?? '';
      const limit = changes(ask) ? env.CHANGES : env.READS;
      if (!(await limit.limit({ key })).success) return reply(429, { error: 'Too many requests. Wait a moment.' });
      return reply(200, { result: await answer(bucketStore(env.LISTS), ask, await (ready ??= loadCore(core))) });
    } catch (e) {
      return reply(e.status ?? 400, { error: e.status ? e.message : 'Bad request.' });
    }
  },
});
