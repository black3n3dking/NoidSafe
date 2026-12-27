// What the NoidSafe server and the Cloudflare Worker have in common: which questions about the blockchain they pass on, how much
// one visitor may ask, and the security headers.

export { createGateway } from './public/js/gateway.js';

export const HEADERS = {
  'content-security-policy': [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "img-src 'self'",
    "connect-src 'self' https://api.coingecko.com", // the price, when our server is refused there
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
};

/** The Windows, Mac and Android apps. */
export const APPS = [
  'http://tauri.localhost',
  'https://tauri.localhost',
  'tauri://localhost',
  'https://noidsafe.app.internal',
];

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
