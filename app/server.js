// The NoidSafe server. It serves the app, relays public blockchain data from a Parano1d node, and runs the heavy proving
// step on masked jobs. It holds no keys and no accounts, so one server can look after many families.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { fileStore } from './list-files.js';
import { MAX_ASK, answer, changes } from './lists.js';
import { cardChecker } from './card-check.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, 'public');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

// Public blockchain reads, plus sending something that is already signed. Nothing here can reach the node's own wallet.
// Visitors who ask the same thing at the same moment share one answer. "tip" answers may also be reused for a second.
const TIP = new Set(['getContractProtocol', 'getEpochAnchor', 'estimateFeeDetailed']);

const READS = new Set([
  ...TIP,
  'getNativeHoldings',
  'getNativeMarket',
  'getObjectInstances',
  'walletListObjectStates',
  'walletListObjectReceipts',
  'getSlotsByOwner',
  'getSlot',
  'getTx',
  'getMempoolEntry',
  'walletWatchObject',
]);

const EACH = new Set(['getSlotHintsSalted', 'submitTxIntent']);
const TOKENS = new Set(['getNativeHoldings', 'getNativeMarket']);
const HISTORY = new Set(['walletWatchObject', 'walletListObjectStates', 'walletListObjectReceipts']);

const PRICE =
  process.env.NOIDSAFE_PRICE_URL ??
  'https://api.coingecko.com/api/v3/simple/price?ids=parano1d&vs_currencies=usd&include_last_updated_at=true';

const MEDIA = process.env.NOIDSAFE_MEDIA_URL ?? 'https://tradedata.parano1d.org';
const HOUR = 3_600_000;

export const HEADERS = {
  'content-security-policy': [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "img-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

const APPS = ['http://tauri.localhost', 'https://tauri.localhost', 'https://noidsafe.app.internal']; // the Windows and Android apps

const MAX_CALLS = 64;
const MAX_RPC = 2 << 20;
const MAX_JOB = 2 << 20;

const PROVER = [
  process.env.NOIDSAFE_PROVER,
  join(HERE, 'noidsafe-prover'),
  join(HERE, '../core/target/release/noidsafe-prover'),
  join(HERE, '../core/target/release/noidsafe-prover.exe'),
].find((p) => p && existsSync(p));

/** Each visitor may burst, then settles to a steady rate. */
function limiter(burst, perSecond) {
  const seen = new Map();
  return (who, cost = 1) => {
    const now = Date.now();
    const b = seen.get(who) ?? { left: burst, at: now };

    b.left = Math.min(burst, b.left + ((now - b.at) / 1000) * perSecond);
    b.at = now;
    // Forget those who are back to full, so nobody can reset the rest.
    if (seen.size > 50_000)
      for (const [k, v] of seen)
        if (v.left + ((now - v.at) / 1000) * perSecond >= burst || seen.size > 100_000) seen.delete(k);
    seen.set(who, b);
    if (b.left < cost) return false;
    b.left -= cost;
    return true;
  };
}

async function read(req, max) {
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > max) throw Object.assign(new Error('Request is too large.'), { status: 413 });
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

/** One home connection can use billions of IPv6 addresses, so those count together. */
const visitor = (ip) => {
  const s = String(ip ?? '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!s.includes(':')) return s;

  const [a, b = ''] = s.split('::');
  const left = a ? a.split(':') : [];
  const right = b ? b.split(':') : [];

  return [...left, ...(s.includes('::') ? Array(Math.max(0, 8 - left.length - right.length)).fill('0') : []), ...right]
    .slice(0, 4)
    .join(':');
};

const label = (name) => {
  try {
    return new URL(name).host;
  } catch {
    return '';
  }
};

/**
 * nodeUrls: tried in order. history: whether they keep safe history (your own node does, public ones do not).
 * hosts: names this server answers to. origins: apps on other addresses that may use it, such as the Android app.
 */
export function createServer({
  lists = null,
  nodeUrls = ['http://127.0.0.1:9601'],
  hosts = null,
  origins = APPS,
  proxy = false,
  prover = PROVER,
  provers = Math.max(1, Math.floor(os.cpus().length / 4)),
  timeout = 20_000,
  reuse = 1000,
  limits = {},
} = {}) {
  const calls = limiter(limits.calls ?? 1500, limits.callsPerSecond ?? 40);
  const proofs = limiter(limits.proofs ?? 20, limits.proofsPerSecond ?? 0.2);
  const questions = limiter(limits.questions ?? 240, limits.questionsPerSecond ?? 3); // about lists
  const updates = limiter(limits.updates ?? 60, limits.updatesPerSecond ?? 0.3);
  const room = limiter(limits.bytes ?? 20_000_000, limits.bytesPerSecond ?? 2000); // what one visitor may store
  const cards = limiter(limits.cards ?? 30, limits.cardsPerSecond ?? 0.02); // checking one takes a moment
  const core = cardChecker();
  const watches = limiter(limits.watches ?? 400, limits.watchesPerSecond ?? 0.1);
  const cache = new Map();
  const files = new Map();
  const line = [];
  const plans = limiter(limits.plans ?? 40, limits.plansPerSecond ?? 0.2);
  const names = new Map();

  let id = 0;
  let proving = 0;
  let best = 0;
  let price = null;
  let asking = null;
  let triedAt = 0;
  let gotAt = 0;

  async function ask(url, method, params) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(timeout),
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: `paranoid_${method}`, params }),
    });

    // Creation numbers can be larger than JavaScript can count, so they travel as text.
    return JSON.parse((await r.text()).replace(/"creation_id":\s*(\d+)/g, '"creation_id":"$1"'));
  }

  async function relay(method, params) {
    for (let i = 0; i < nodeUrls.length; i++) {
      const at = (best + i) % nodeUrls.length;
      let answer;
      try {
        answer = await ask(nodeUrls[at], method, params);
      } catch {
        continue;
      }
      best = at;
      if (!answer.error) return { result: answer.result };
      const text = String(answer.error.data ?? answer.error.message ?? 'unknown error');
      if (
        answer.error.code === -32601 ||
        ((HISTORY.has(method) || TOKENS.has(method) || method === 'prepareNativeIntent') &&
          /not allowed|not permitted|not available|unsupported|forbidden|blocked/i.test(text))
      )
        return { error: 'This server does not keep that history.', code: 'unsupported' };
      return { error: `The network said: ${text.slice(0, 300)}` };
    }
    return { error: 'The Parano1d network cannot be reached right now.', code: 'offline' };
  }

  /** The market price, asked for at most every five minutes whatever the number of visitors. */
  async function usd() {
    if (PRICE && Date.now() - triedAt > (gotAt === triedAt && triedAt ? 5 * 60_000 : 30_000)) {
      triedAt = Date.now();
      asking = fetch(PRICE, { signal: AbortSignal.timeout(8000) })
        .then((r) => r.json())
        .then(({ parano1d: p }) => {
          if (p.usd > 0 && Number.isFinite(p.usd) && Date.now() / 1000 - p.last_updated_at < 86_400) {
            price = { usd: p.usd, at: p.last_updated_at * 1000 };
            gotAt = triedAt;
          }
        })
        .catch(() => {});
    }
    await asking;
    return { result: price }; // with its date, so an old price is shown as old
  }

  /** A token's published name. The app checks it against the blockchain, so this server cannot invent one. */
  async function tokenInfo([hash]) {
    if (!/^[0-9a-f]{64}$/.test(hash)) return { error: 'Bad request.' };
    if (!names.has(hash)) {
      if (names.size > 5000) names.clear();
      names.set(
        hash,
        fetch(`${MEDIA}/metadata/${hash}.json`, { signal: AbortSignal.timeout(8000), redirect: 'error' })
          .then(async (r) => {
            const t = r.ok ? await r.text() : '';
            return t.length < 20_000 ? JSON.parse(t || 'null') : null;
          })
          .catch(() => null),
      );
      names.get(hash).then((v) => setTimeout(() => names.delete(hash), v ? 24 * HOUR : 10 * 60_000).unref());
    }
    return { result: await names.get(hash) };
  }

  async function plan([owner, request]) {
    if (request?.action !== 'transfer_token' || typeof owner !== 'string')
      return { error: 'NoidSafe does not use that method.' };
    return relay('prepareNativeIntent', [owner, request]);
  }

  function call(c, who) {
    if (c?.method === 'price') return usd();
    if (c?.method === 'tokenInfo' && Array.isArray(c.params)) return tokenInfo(c.params);
    if (c?.method === 'prepareNativeIntent' && Array.isArray(c.params))
      return plans(who) ? plan(c.params) : { error: 'Too many payments at once. Wait a minute.' };
    const each = EACH.has(c?.method);
    if (!(each || READS.has(c?.method)) || !Array.isArray(c.params))
      return { error: 'NoidSafe does not use that method.' };
    const key = !each && JSON.stringify([c.method, c.params]);
    if (key && cache.has(key)) return cache.get(key);
    if (c.method === 'walletWatchObject' && !watches(who))
      return { error: 'Too many safes were opened at once. Try again in a few minutes.' };
    const answer = relay(c.method, c.params);
    if (key) {
      cache.set(key, answer);
      answer.then((a) => {
        if (TIP.has(c.method) && !a.error && reuse) setTimeout(() => cache.delete(key), reuse).unref();
        else cache.delete(key);
      });
    }
    return answer;
  }

  function prove(job) {
    if (!prover) return Promise.reject(Object.assign(new Error('This server has no prover.'), { status: 503 }));
    if (line.length >= provers * 20)
      return Promise.reject(Object.assign(new Error('The prover is busy.'), { status: 503 }));
    return new Promise((yes, no) => {
      line.push({ job, yes, no });
      next();
    });
  }

  function next() {
    if (proving >= provers || !line.length) return;

    const { job, yes, no } = line.shift();
    const out = [];

    proving++;
    const child = spawn(prover, [], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 30_000, windowsHide: true });
    let done = false;

    const end = (code) => {
      if (done) return;
      done = true;
      proving--;
      next();
      if (code === 0) yes(Buffer.concat(out));
      else no(Object.assign(new Error('That job could not be proved.'), { status: 422 }));
    };

    child.on('error', () => end(1));
    child.on('close', end);
    child.stdout.on('data', (d) => out.push(d));
    child.stdin.on('error', () => {});
    child.stdin.end(job);
  }

  async function file(path) {
    const full = normalize(join(ROOT, path === '/' ? 'index.html' : path));
    if (!full.startsWith(ROOT + sep) || !TYPES[extname(full)]) return null;
    if (Date.now() - (files.get(full)?.at ?? 0) < 1000) return files.get(full); // many visitors, one look at the disk
    const body = await readFile(full).catch(() => null);
    if (!body) return null;

    const tag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 20)}"`;
    const old = files.get(full);

    if (old?.tag === tag) return Object.assign(old, { at: Date.now() });

    const small = !/\.png$/.test(full);

    const made = {
      at: Date.now(),
      tag,
      type: TYPES[extname(full)],
      body,
      br: small && brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }),
      gzip: small && gzipSync(body),
    };

    files.set(full, made);
    return made;
  }

  return http.createServer(async (req, res) => {
    const host = req.headers.host ?? '';
    const origin = req.headers.origin;
    const name = host.replace(/:\d+$/, '');

    const guest = origin && origins.includes(origin);
    const share = guest ? { 'access-control-allow-origin': origin, vary: 'origin' } : {};

    const reply = (status, value) => {
      res.writeHead(status, { ...HEADERS, ...share, 'cache-control': 'no-store', 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };

    try {
      if (hosts ? !hosts.includes(name) : !/^(127\.0\.0\.1|localhost|10\.0\.2\.2)$/.test(name))
        return reply(403, { error: 'Request refused.' });
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path === '/rpc' || path === '/prove' || path === '/lists') {
        if (origin && !guest && label(origin) !== host) return reply(403, { error: 'Request refused.' });
        if (req.method === 'OPTIONS' && guest) {
          res.writeHead(204, {
            ...share,
            'access-control-allow-methods': 'POST',
            'access-control-allow-headers': 'content-type',
            'access-control-max-age': '86400',
          });
          return res.end();
        }
        if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });

        const who = visitor(
          (proxy &&
            String(req.headers['x-forwarded-for'] ?? '')
              .split(',')
              .pop()
              .trim()) ||
            req.socket.remoteAddress,
        );

        if (path === '/prove') {
          if (!/^application\/octet-stream\b/.test(req.headers['content-type'] ?? ''))
            return reply(415, { error: 'Bad request.' });
          if (!proofs(who)) return reply(429, { error: 'Too many payments at once. Wait a minute.' });
          const out = await prove(await read(req, MAX_JOB));
          res.writeHead(200, {
            ...HEADERS,
            ...share,
            'cache-control': 'no-store',
            'content-type': 'application/octet-stream',
          });
          return res.end(out);
        }
        if (!/^application\/json\b/.test(req.headers['content-type'] ?? ''))
          return reply(415, { error: 'Bad request.' });
        if (path === '/lists') {
          if (!lists) return reply(200, { none: true });
          if (!questions(who)) return reply(429, { error: 'Too many requests. Wait a moment.' });
          const body = await read(req, MAX_ASK);
          const ask = JSON.parse(body);
          if (ask?.do === 'card.put' && !cards(who)) return reply(429, { error: 'Too many requests. Wait a moment.' });
          if (changes(ask) && !(updates(who) && room(who, body.length)))
            return reply(429, { error: 'Too many requests. Wait a moment.' });
          return reply(200, {
            result: await answer(lists, ask, core),
          });
        }
        let list;
        try {
          list = JSON.parse(await read(req, MAX_RPC));
        } catch (e) {
          return reply(e.status ?? 400, { error: e.status ? e.message : 'Bad request.' });
        }
        if (!Array.isArray(list) || !list.length || list.length > MAX_CALLS)
          return reply(400, { error: 'Bad request.' });
        if (!calls(who, list.length)) return reply(429, { error: 'Too many requests. Wait a moment.' });
        return reply(200, await Promise.all(list.map((c) => call(c, who))));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, { error: 'Not allowed.' });
      if (path === '/health') {
        const a = await call({ method: 'getContractProtocol', params: [] }, 'health');
        return reply(a.error ? 503 : 200, { ok: !a.error, height: a.result?.tip_height ?? null, prover: !!prover });
      }
      const f = await file(path);
      if (!f) return reply(404, { error: 'Not found.' });

      const head = {
        ...HEADERS,
        'content-type': f.type,
        etag: f.tag,
        'cache-control': 'no-cache',
        vary: 'accept-encoding',
      };

      if (req.headers['if-none-match'] === f.tag) {
        res.writeHead(304, head);
        return res.end();
      }

      const accepts = String(req.headers['accept-encoding'] ?? '');
      const packed = f.br && /\bbr\b/.test(accepts) ? 'br' : f.gzip && /\bgzip\b/.test(accepts) ? 'gzip' : null;

      if (packed) head['content-encoding'] = packed;
      const body = packed ? f[packed] : f.body;
      res.writeHead(200, { ...head, 'content-length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (e) {
      if (!res.headersSent) reply(e.status ?? 400, { error: e.status ? e.message : 'Bad request.' });
      else res.end();
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;

  const list = (v) =>
    v
      ? v
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
      : null;

  const port = Number(env.PORT ?? 4747);
  const hosts = list(env.NOIDSAFE_HOSTS);
  const nodeUrls = list(env.NOID_RPC) ?? ['http://127.0.0.1:9601'];

  createServer({
    lists: env.NOIDSAFE_DATA === 'none' ? null : fileStore(env.NOIDSAFE_DATA ?? join(HERE, 'data')),
    nodeUrls,
    hosts,
    origins: [...APPS, ...(list(env.NOIDSAFE_ORIGINS) ?? [])],
    proxy: env.NOIDSAFE_PROXY === '1',
  }).listen(port, env.HOST ?? '127.0.0.1', () =>
    console.log(
      `NoidSafe is running at http://127.0.0.1:${port} (prover ${PROVER ? 'ready' : 'missing: devices will prove slowly by themselves'})`,
    ),
  );
}
