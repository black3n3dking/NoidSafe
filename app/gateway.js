// What the NoidSafe server and the Cloudflare Worker have in common: which questions about the blockchain they pass on, how much
// one visitor may ask, and the security headers.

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

const env = globalThis.process?.env ?? {}; // Cloudflare may have none

const PRICE =
  env.NOIDSAFE_PRICE_URL ??
  'https://api.coingecko.com/api/v3/simple/price?ids=parano1d&vs_currencies=usd&include_last_updated_at=true';

const MEDIA = env.NOIDSAFE_MEDIA_URL ?? 'https://tradedata.parano1d.org';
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

export const APPS = ['http://tauri.localhost', 'https://tauri.localhost', 'https://noidsafe.app.internal']; // the Windows and Android apps

export const MAX_CALLS = 64;
export const MAX_RPC = 2 << 20;
export const MAX_JOB = 2 << 20;

/** Each visitor may burst, then settles to a steady rate. */
export function limiter(burst, perSecond) {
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

/** One home connection can use billions of IPv6 addresses, so those count together. */
export const visitor = (ip) => {
  const s = String(ip ?? '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!s.includes(':')) return s;

  const [a, b = ''] = s.split('::');
  const left = a ? a.split(':') : [];
  const right = b ? b.split(':') : [];

  return [...left, ...(s.includes('::') ? Array(Math.max(0, 8 - left.length - right.length)).fill('0') : []), ...right]
    .slice(0, 4)
    .join(':');
};

/**
 * Answers the app's questions. nodeUrls: tried in order. watches and plans: may this visitor do one more of these?
 * Visitors share answers, so one gateway serves them all. On Cloudflare each request needs its own, because one request may not
 * wait there for what another one started: then `shared` is false, and only finished answers in `memory` are kept.
 */
export function createGateway({
  nodeUrls,
  timeout = 20_000,
  reuse = 1000,
  watches = () => true,
  plans = () => true,
  shared = true,
  memory = { best: 0, price: null, triedAt: 0, gotAt: 0 },
}) {
  const cache = new Map();
  const names = new Map();

  let id = 0;
  let asking = null;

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
      const at = (memory.best + i) % nodeUrls.length;
      let answer;
      try {
        answer = await ask(nodeUrls[at], method, params);
      } catch {
        continue;
      }
      memory.best = at;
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
    if (
      PRICE &&
      Date.now() - memory.triedAt > (memory.gotAt === memory.triedAt && memory.triedAt ? 5 * 60_000 : 30_000)
    ) {
      memory.triedAt = Date.now();
      asking = fetch(PRICE, { headers: { 'user-agent': 'price-reader/1.0' }, signal: AbortSignal.timeout(8000) })
        .then((r) => r.json())
        .then(({ parano1d: p }) => {
          if (p.usd > 0 && Number.isFinite(p.usd) && Date.now() / 1000 - p.last_updated_at < 86_400) {
            memory.price = { usd: p.usd, at: p.last_updated_at * 1000 };
            memory.gotAt = memory.triedAt;
          }
        })
        .catch(() => {});
    }
    await asking;
    return { result: memory.price }; // with its date, so an old price is shown as old
  }

  /** A token's published name. The app checks it against the blockchain, so this server cannot invent one. */
  async function tokenInfo([hash]) {
    if (!/^[0-9a-f]{64}$/.test(hash)) return { error: 'Bad request.' };
    if (!names.has(hash)) {
      if (names.size > 5000) names.clear();
      names.set(
        hash,
        fetch(`${MEDIA}/metadata/${hash}.json`, { signal: AbortSignal.timeout(8000), redirect: 'manual' })
          .then(async (r) => {
            const t = r.ok ? await r.text() : '';
            return t.length < 20_000 ? JSON.parse(t || 'null') : null;
          })
          .catch(() => null),
      );
      if (shared)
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
        if (TIP.has(c.method) && !a.error && reuse && shared) setTimeout(() => cache.delete(key), reuse).unref();
        else cache.delete(key);
      });
    }
    return answer;
  }

  return { call };
}
