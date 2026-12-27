// The download page only ever points at the files that were recorded, and recognises nothing else.
import test from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DOWNLOADS } from '../public/js/downloads.js';
import { REPOSITORY } from '../repository.js';
import { published } from '../public/js/fingerprint.js';

test('only the exact published file is recognised', async () => {
  const file = new TextEncoder().encode('the real app');
  const list = { windows: { sha256: createHash('sha256').update(file).digest('hex') }, android: null };

  assert.equal(await published(file, list), 'windows');
  file[0] ^= 1;
  assert.equal(await published(file, list), null);
  assert.equal(await published(new Uint8Array(), { windows: null, android: null }), null);
});

test('what is recorded is complete', () => {
  for (const [id, file] of Object.entries(DOWNLOADS)) {
    if (!file) continue;
    assert.match(REPOSITORY, /^[\w.-]+\/[\w.-]+$/);
    assert.match(file.version, /^\d+\.\d\.\d$/);
    assert.match(file.file, /^[\w.-]+$/);
    const names = {
      windows: [`NoidSafe_${file.version}_x64-setup.exe`],
      macApple: [`NoidSafe_${file.version}_mac-apple.dmg`],
      macIntel: [`NoidSafe_${file.version}_mac-intel.dmg`],
      android: [`NoidSafe-Lite_${file.version}.apk`, `NoidSafe_${file.version}.apk`], // the second one until 2.5.2
      androidNode: [`NoidSafe_${file.version}_node.apk`],
    };
    assert.ok(names[id].includes(file.file), file.file);
    assert.match(file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(file.size > 100_000);
  }
});

test('nothing sent to visitors names the repository', () => {
  const root = new URL('../public/', import.meta.url);
  for (const name of readdirSync(root, { recursive: true })) {
    const file = new URL(name.replaceAll('\\', '/'), root);
    if (statSync(file).isFile()) assert.ok(!/github|black3n3dking/i.test(readFileSync(file, 'latin1')), name);
  }
});
