// The front page and the wallet have addresses of their own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { elsewhere, inApp, isFront, isWallet } from '../public/js/place.js';
import { tokenName } from '../public/js/safe.js';

test('only noidsafe.com is the front page', () => {
  assert.ok(isFront(new URL('https://noidsafe.com/')));
  assert.ok(isWallet(new URL('https://app.noidsafe.com/')));
  for (const other of ['https://app.noidsafe.com/', 'http://localhost:4747/', 'https://noidsafe.com.example.org/'])
    assert.ok(!isFront(new URL(other)), other);
});

test('the front page is one page, and everything else is on the wallet’s address', () => {
  const place = (path) => elsewhere(new URL(path, 'https://noidsafe.com'));
  assert.equal(place('/'), null);
  for (const path of ['/connect', '/connect/']) assert.equal(place(path), '/');
  for (const path of ['/get', '/help', '/start', '/restore', '/demo', '/wallet/security', '/safe/k3x9q7wd'])
    assert.equal(place(path), `https://app.noidsafe.com${path}`);

  const at = new URL('https://noidsafe.com/');
  assert.equal(inApp(at), 'https://app.noidsafe.com/');
  assert.equal(new URL(inApp(at, '//evil.example')).hostname, 'app.noidsafe.com');
});

test('every push keeps all addresses, because the file lists them', () => {
  const settings = readFileSync(new URL('../../wrangler.toml', import.meta.url), 'utf8');
  for (const name of ['noidsafe.com', 'app.noidsafe.com', 'www.noidsafe.com'])
    assert.ok(settings.includes(`{ pattern = "${name}", custom_domain = true }`), name);
});

test('a token cannot pass itself off as NOID', () => {
  for (const symbol of ['NOID', 'noid', 'N0ID', ' N.O.I.D ', 'NO1D', 'NOlD'])
    assert.equal(tokenName({ symbol }), 'Fake NOID');
  for (const symbol of ['N\u041eID', '\u200bNOID', '', null]) assert.equal(tokenName({ symbol }), 'Unnamed token');
  assert.equal(tokenName({ symbol: 'FARM' }), 'FARM');
});
