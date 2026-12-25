// The front page and the wallet have addresses of their own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { frontPage, inApp, isFront } from '../public/js/place.js';

test('only noidsafe.com is the front page', () => {
  assert.ok(isFront(new URL('https://noidsafe.com/')));
  for (const other of ['https://app.noidsafe.com/', 'http://localhost:4747/', 'https://noidsafe.com.example.org/'])
    assert.ok(!isFront(new URL(other)), other);
});

test('the front page keeps its own pages, and sends the rest to the wallet', () => {
  for (const path of ['/', '/connect', '/connect/']) assert.equal(frontPage(path), 'story');
  assert.equal(frontPage('/get'), 'get');
  assert.equal(frontPage('/help'), 'help');
  for (const path of ['/start', '/restore', '/new', '/wallet/security', '/safe/k3x9q7wd'])
    assert.equal(frontPage(path), null);

  const at = new URL('https://noidsafe.com/');
  assert.equal(inApp(at), 'https://app.noidsafe.com/');
  assert.equal(inApp(at, '/safe/k3x9q7wd'), 'https://app.noidsafe.com/safe/k3x9q7wd');
  assert.equal(new URL(inApp(at, '//evil.example')).hostname, 'app.noidsafe.com');
});

test('every push keeps all addresses, because the file lists them', () => {
  const settings = readFileSync(new URL('../../wrangler.toml', import.meta.url), 'utf8');
  for (const name of ['noidsafe.com', 'app.noidsafe.com', 'www.noidsafe.com'])
    assert.ok(settings.includes(`{ pattern = "${name}", custom_domain = true }`), name);
});
