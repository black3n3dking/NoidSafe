// The installed apps offer a newer version, never an older one or something that is no version, and ask nobody when told not to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appUpdates, newer } from '../public/js/updates.js';
import { REPOSITORY } from '../public/js/downloads.js';

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

/** Settings that are forgotten afterwards. */
const memory = () => {
  const kept = new Map();
  return { read: (key, other) => kept.get(key) ?? other, write: (key, value) => kept.set(key, value) };
};

test('only a higher version is newer', () => {
  assert.ok(newer('2.2.8', '2.2.7'));
  assert.ok(newer('2.3.0', '2.2.9'));
  assert.ok(newer('10.0.0', '9.9.9'));
  for (const other of ['2.2.7', '2.2.6', '1.9.9', '', null, undefined, '3', 'v3.0.0', '3.0.0-test', '<b>3.0.0</b>'])
    assert.ok(!newer(other, '2.2.7'), String(other));
});

test('a new version is found, remembered and shown once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const store = memory();
  let changes = 0;
  let version = '99.0.0';
  const updater = { check: async () => version, install: async () => 'installed' };
  const updates = appUpdates({ store, updater, quiet: () => false, changed: () => changes++ });

  assert.equal(updates.ready(), null);
  assert.equal(await updates.check(), '99.0.0');
  await updates.check();
  assert.equal(changes, 1);
  assert.equal(await updates.install(), 'installed');
  version = null; // the release was taken back
  assert.equal(await updates.check(), null);
  assert.equal(changes, 2);
});

test('nobody is asked when it is switched off, or while only nodes are used', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  let asked = 0;
  let quiet = true;
  const updater = { check: async () => void asked++ };
  const updates = appUpdates({ store: memory(), updater, quiet: () => quiet, changed() {} });

  t.mock.timers.tick(48 * 3_600_000);
  assert.equal(asked, 0);
  quiet = false;
  updates.setAuto(false);
  t.mock.timers.tick(48 * 3_600_000);
  assert.equal(asked, 0);
  updates.setAuto(true);
  t.mock.timers.tick(3_600_000);
  assert.equal(asked, 1);
});

test('the website never offers an update', () => {
  const updates = appUpdates({ store: memory(), updater: null, quiet: () => false, changed() {} });
  assert.equal(updates.possible, false);
  assert.equal(updates.ready(), null);
});

test('both apps look at the releases of this project, and Windows insists on a signature for that version', () => {
  const releases = `https://github.com/${REPOSITORY}/releases`;
  const { updater } = JSON.parse(read('desktop/tauri.conf.json')).plugins;

  assert.deepEqual(updater.endpoints, [`${releases}/latest/download/latest.json`]);
  assert.equal(updater.requireSignedVersion, true);
  assert.ok(!updater.dangerousInsecureTransportProtocol);
  assert.match(read('android/build.sh'), new RegExp(`^RELEASES=${releases}$`, 'm'));
});
