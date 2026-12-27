// The currencies in Settings are the ones the price is asked for, on the web and in the desktop app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('every currency on offer has a price', () => {
  const list = read('../public/js/ui.js').match(/CURRENCIES = \[([\s\S]*?)\n\];/)[1];
  const offered = [...list.matchAll(/\['([A-Z]{3})'/g)].map(([, c]) => c.toLowerCase()).join();
  for (const file of ['../public/js/gateway.js', '../../desktop/src/main.rs'])
    assert.equal(read(file).match(/vs_currencies=([a-z,]+)/)[1], offered, file);
});

test('the example on the front page keeps its NOID and asks for the live price', () => {
  const page = read('../public/js/mywallet.js');
  assert.match(page, /bigValue\(125_000 \* NOID, '125,000 NOID'\)/);
  assert.match(page, /dollarsFirst\(1000 \* NOID, '1,000 NOID'\)/);
});
