// The currencies in Settings are the ones the price is asked for, on the web and in the desktop app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COUNTRIES, PER_DOLLAR, TAKEN, ZONES, homeCurrency } from '../public/js/currencies.js';
import { askPrice } from '../public/js/gateway.js';
import { noteWallet, walletNoted } from '../public/js/place.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the web and the desktop app ask for the same prices', () => {
  const [web, desktop] = ['../public/js/gateway.js', '../../desktop/src/main.rs'].map(
    (file) => read(file).match(/vs_currencies=([a-z,]+)/)[1],
  );
  assert.equal(web, desktop);
  assert.match(web, /^usd,/);
});

test('every currency has a rate and a time zone, and no time zone has two', () => {
  assert.deepEqual(Object.keys(PER_DOLLAR), Object.keys(ZONES));
  for (const [code, rate] of Object.entries(PER_DOLLAR)) assert.ok(rate > 0 && Number.isFinite(rate), code);
  const zones = Object.values(ZONES).flatMap((z) => z.split(' '));
  assert.equal(new Set(zones).size, zones.length);
  assert.deepEqual(Object.keys(COUNTRIES).sort(), ['USD', ...Object.keys(ZONES)].sort());
  assert.ok(COUNTRIES.KES === 'KE' && COUNTRIES.EUR.includes('DE'));
  assert.match(TAKEN, /^20\d\d-\d\d-\d\d$/);
});

test('the time zone says which currency comes first', () => {
  for (const [zone, code] of Object.entries({
    'Africa/Nairobi': 'KES',
    'Africa/Lagos': 'NGN',
    'Asia/Calcutta': 'INR',
    'Asia/Kolkata': 'INR',
    'Europe/Kiev': 'UAH',
    'Europe/Kyiv': 'UAH',
    'Europe/Berlin': 'EUR',
    'Europe/London': 'GBP',
    'America/New_York': 'USD',
    'America/Panama': 'USD',
    UTC: 'USD',
    'Nowhere/Known': 'USD',
  }))
    assert.equal(homeCurrency(zone), code, zone);
});

test('a price is only taken when it is recent and complete', async () => {
  const now = Math.floor(Date.now() / 1000);
  const from = (body) => askPrice(async () => ({ json: async () => body }));
  assert.deepEqual(await from({ parano1d: { usd: 0.14, eur: 0.13, jpy: null, last_updated_at: now } }), {
    usd: 0.14,
    rates: { usd: 0.14, eur: 0.13 },
    at: now * 1000,
  });
  assert.equal(await from({ parano1d: { usd: 0.14, last_updated_at: now - 90_000 } }), null, 'old');
  assert.equal(await from({ status: { error_code: 429 } }), null, 'refused');
  assert.equal(await from({ parano1d: { eur: 0.13, last_updated_at: now } }), null, 'no dollars');
});

test('only the wallet’s own address tells the front page that there is a wallet, and nothing else', () => {
  const old = globalThis.document;
  globalThis.document = { cookie: '' };
  try {
    noteWallet(true, { hostname: 'safe.example.org' });
    assert.equal(document.cookie, '');
    noteWallet(true, { hostname: 'app.noidsafe.com' });
    assert.match(document.cookie, /^wallet=yes; Domain=noidsafe\.com; Path=\/; Secure; SameSite=Strict; Max-Age=\d+$/);
    noteWallet(false, { hostname: 'app.noidsafe.com' });
    assert.match(document.cookie, /Max-Age=0$/);
    document.cookie = 'a=b; wallet=yes';
    assert.equal(walletNoted(), true);
  } finally {
    globalThis.document = old;
  }
});
