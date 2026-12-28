// The download page only ever points at the files that were recorded, and recognises nothing else.
import test from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DOWNLOADS } from '../public/js/downloads.js';
import { REPOSITORY, macFile, macNames, macShelf, newestMac, releaseFile } from '../repository.js';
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
      android: [`NoidSafe-Lite_${file.version}.apk`, `NoidSafe_${file.version}.apk`], // the second one until 2.5.2
      androidNode: [`NoidSafe_${file.version}_node.apk`],
    };
    assert.ok(names[id].includes(file.file), file.file);
    assert.match(file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(file.size > 100_000);
  }
});

/** A GitHub with these versions of the Mac apps. `said` changes what stands in mac.json. */
const github =
  (versions, said = (list) => list) =>
  async (url) => {
    if (url.endsWith('.atom'))
      return new Response(
        versions.map((v) => `<link href="https://github.com/some/where/releases/tag/${v}"/>`).join(''),
      );
    const [, version] = /\/releases\/download\/mac-v([\d.]+)\/mac\.json$/.exec(url);
    const list = Object.fromEntries(
      Object.entries(macNames(version)).map(([id, file]) => [id, { version, file, size: 5, sha256: 'ab'.repeat(32) }]),
    );
    return Response.json(said(list));
  };

test('Mac: the newest published version is found, and nothing else is believed', async () => {
  const found = await newestMac(
    'some/where',
    github(['v2.9.9', 'mac-v2.7.0', 'mac-v2.10.0', 'mac-v2.7.1', 'mac-v2.6.9']),
  );
  assert.deepEqual(Object.keys(found).sort(), ['macApple', 'macAppleLite', 'macIntel', 'macIntelLite']);
  assert.equal(found.macAppleLite.file, 'NoidSafe-Lite_2.7.1_mac-apple.dmg');
  assert.deepEqual(await newestMac('some/where', github(['v2.9.9'])), {}, 'none yet');

  const renamed = await newestMac(
    'some/where',
    github(['mac-v2.7.1'], (list) => ({ ...list, macApple: { ...list.macApple, file: '../evil.dmg' }, more: {} })),
  );
  assert.equal(renamed.macApple.file, 'NoidSafe_2.7.1_mac-apple.dmg', 'the names are our own');
  assert.ok(!renamed.more);
  for (const bad of [{ sha256: 'x' }, { size: -0.5 }])
    await assert.rejects(
      newestMac(
        'some/where',
        github(['mac-v2.7.1'], (list) => ({ ...list, macIntel: { ...list.macIntel, ...bad } })),
      ),
    );
});

test('Mac: a link leads only to a Mac app of ours', () => {
  const file = macFile('/download/NoidSafe-Lite_2.7.0_mac-intel.dmg');
  assert.equal(
    releaseFile('some/where', file),
    'https://github.com/some/where/releases/download/mac-v2.7.0/NoidSafe-Lite_2.7.0_mac-intel.dmg',
  );
  for (const bad of [
    'NoidSafe_2.7.0_mac-other.dmg',
    'NoidSafe_2.7.0_mac-apple.dmg/data',
    '../NoidSafe_2.7.0_mac-apple.dmg',
    'NoidSafe_2.7_mac-apple.dmg',
    'NoidSafe_2.7.0_x64-setup.exe',
  ])
    assert.equal(macFile(`/download/${bad}`), undefined, bad);
});

test('Mac: asked at most every ten minutes, and the last answer stays when there is no new one', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  let works = false;
  let times = 0;
  let stored = null;
  const get = macShelf(
    async () => {
      times += 1;
      if (!works) throw new Error('gone');
      return { macApple: times };
    },
    { read: async () => stored, write: async (kept) => void (stored = kept) },
  );
  await assert.rejects(get(), { status: 502 });
  works = true;
  assert.deepEqual(await get(), { macApple: 2 });
  assert.deepEqual([await get(), times], [{ macApple: 2 }, 2]);
  works = false;
  t.mock.timers.tick(11 * 60_000);
  assert.deepEqual([await get(), times], [{ macApple: 2 }, 3]);
  await get();
  assert.equal(times, 3, 'and not again at once');
  assert.deepEqual(stored.list, { macApple: 2 });
});

test('nothing sent to visitors names the repository', () => {
  const root = new URL('../public/', import.meta.url);
  for (const name of readdirSync(root, { recursive: true })) {
    const file = new URL(name.replaceAll('\\', '/'), root);
    if (!statSync(file).isFile()) continue;
    const text = readFileSync(file, 'latin1');
    assert.ok(!/github\.(com|io)|black3n3dking/i.test(text), name);
    // Only its mark stands in the row “Built alongside”.
    if (!name.endsWith('built.js')) assert.ok(!/github/i.test(text), name);
  }
});
