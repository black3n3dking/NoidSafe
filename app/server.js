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
import { MAX_ASK, answer, asked, changes } from './lists.js';
import { cardChecker } from './card-check.js';
import { DOWNLOADS } from './public/js/downloads.js';
import { requested, requestedData } from './public/js/fingerprint.js';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { REPOSITORY, macFile, macShelf, newestMac, releaseData, releaseFile } from './repository.js';
import { exists, isPage } from './public/js/pages.js';
import { APPS, HEADERS, MAX_CALLS, MAX_JOB, MAX_RPC, createGateway, limiter, visitor } from './gateway.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, 'public');
const macs = macShelf(() => newestMac(REPOSITORY));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

const PROVER = [
  process.env.NOIDSAFE_PROVER,
  join(HERE, 'noidsafe-prover'),
  join(HERE, '../core/target/release/noidsafe-prover'),
  join(HERE, '../core/target/release/noidsafe-prover.exe'),
].find((p) => p && existsSync(p));

/** What somebody sends, up to `max`. The rest of something too large is read and thrown away, because hanging up in the middle of it
 *  could lose the answer. Whoever sends far too much is cut off. */
async function read(req, max) {
  let parts = [];
  let size = 0;
  const tooLarge = () => Object.assign(new Error('Request is too large.'), { status: 413 });

  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4 * max) throw tooLarge();
    if (size > max) parts = [];
    else parts.push(chunk);
  }
  if (size > max) throw tooLarge();
  return Buffer.concat(parts);
}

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
  const files = new Map();
  const line = [];
  const plans = limiter(limits.plans ?? 40, limits.plansPerSecond ?? 0.2);
  const received = limiter(limits.received ?? 20, limits.receivedPerSecond ?? 0.1);
  const { call } = createGateway({ nodeUrls, timeout, reuse, watches, plans, lists: received });

  let proving = 0;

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
    const full = normalize(join(ROOT, isPage(path) ? 'index.html' : path));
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
      if (hosts ? !hosts.includes(name) : !/^(127\.0\.0\.1|localhost)$/.test(name))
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
          if (asked(ask) === 'card.put' && !cards(who))
            return reply(429, { error: 'Too many requests. Wait a moment.' });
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
      if (path === '/downloads') return reply(200, { ...DOWNLOADS, ...(await macs()) });
      const app = requested(path) ?? macFile(path);
      if (app) {
        res.writeHead(302, { ...HEADERS, location: releaseFile(REPOSITORY, app), 'cache-control': 'no-store' });
        return res.end();
      }
      const content = requestedData(path);
      if (content) {
        const { status, headers, body } = await releaseData(REPOSITORY, content, req.headers.range);
        res.writeHead(status, { ...HEADERS, ...headers });
        return await pipeline(Readable.fromWeb(body), res);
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
      res.writeHead(isPage(path) && !exists(path) ? 404 : 200, { ...head, 'content-length': body.length });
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
