// A wallet from a passkey: the same one every time, and none at all when the device does not keep its promise.
import assert from 'node:assert/strict';
import { hkdfSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { toHexKey, toWords, readBackup } from '../public/js/keys.js';
import { browserPasskeys, passkeys } from '../public/js/passkey.js';

const secret = () => new Uint8Array(32).fill(7);
const error = (name) => Object.assign(new Error(name), { name });

/** A device with one passkey. `change` replaces what it does. */
function device(change = {}) {
  const log = [];
  let user = null;
  return {
    log,
    home: 'app.noidsafe.com',
    likely: async () => true,
    async create(o) {
      log.push(['create', o]);
      user = Uint8Array.from(Buffer.from(o.user.id, 'base64url'));
      return { id: 'one', enabled: true, secret: secret() };
    },
    async get(o) {
      log.push(['get', o]);
      return { id: 'one', user, secret: secret() };
    },
    forget: (...x) => log.push(['forget', ...x]),
    ...change,
  };
}
const steps = (d) => d.log.map(([what]) => what).join(' ');

test('a passkey always gives the same wallet, here and on another device', async () => {
  const d = device();
  const { key, vault } = await passkeys(d).create();
  // Worked out by another program. If this changes, everybody with a passkey loses their wallet.
  const right = Buffer.from(hkdfSync('sha256', secret(), new Uint8Array(32), 'NoidSafe wallet 1', 32)).toString('hex');
  assert.equal(toHexKey(key), right);
  assert.equal(right, '6ba71a175f0bc973d1af130123028ce6c52a77ec4861afc9d3fcbe74bc2d313d');
  assert.equal(toHexKey(await passkeys(d).open(vault)), right);
  const elsewhere = await passkeys(d).find();
  assert.equal(toHexKey(elsewhere.key), right);
  assert.equal(d.log.at(-1)[1].allowCredentials.length, 0);
  assert.equal(d.log[0][1].rp.id, 'app.noidsafe.com');
  assert.equal(Buffer.from(d.log[0][1].extensions.prf.eval.first, 'base64url').toString(), 'NoidSafe passkey 1');
  assert.ok(!JSON.stringify(vault).includes(right));
  assert.deepEqual(await readBackup((await toWords(key)).join(' ')), key, 'its 24 words open it too');
});

test('no wallet is made when the device does not give the secret, or another one the second time', async () => {
  for (const change of [
    { get: async () => ({ id: 'one' }) },
    { get: async () => ({ id: 'one', secret: new Uint8Array(32).fill(8) }) },
    { get: async () => ({ id: 'one', secret: new Uint8Array(16) }) },
  ]) {
    const d = device(change);
    await assert.rejects(passkeys(d).create(), (e) => e.unfit && /password/.test(e.message));
    assert.deepEqual(d.log.at(-1), ['forget', 'app.noidsafe.com', 'one'], 'the useless passkey is given back');
  }
  const d = device({ create: async () => ({ id: 'one', enabled: false }) });
  await assert.rejects(passkeys(d).create(), (e) => e.unfit);
});

test('whoever cancels the second question goes on with the same passkey', async () => {
  let no = true;
  const d = device();
  const { get } = d;
  d.get = async (o) => {
    if (no) throw error('NotAllowedError');
    return get(o);
  };
  const p = passkeys(d);
  await assert.rejects(p.create(), (e) => !e.unfit && /Try again/.test(e.message));
  no = false;
  await p.create();
  assert.equal(steps(d), 'create get');
});

test('a computer without passkeys of its own asks a phone', async () => {
  const d = device({ likely: async () => false, phone: async () => true });
  const p = passkeys(d);
  assert.deepEqual([await p.likely(), await p.phone(), await passkeys(device()).phone()], [false, true, false]);
  const { key } = await p.create(true);
  assert.equal(d.log[0][1].authenticatorSelection.authenticatorAttachment, 'cross-platform');
  assert.ok(d.log.every(([, o]) => o.hints[0] === 'hybrid' && o.rpId !== 'localhost'));
  // The same wallet as from the phone itself.
  assert.deepEqual((await p.find(true)).key, key);
  assert.deepEqual((await passkeys(device()).create()).key, key);
  const near = device();
  await passkeys(near).create();
  assert.ok(near.log.every(([, o]) => !o.hints));
});

test('a passkey can lock a wallet that was imported, and is never taken for a wallet', async () => {
  const d = device();
  const p = passkeys(d);
  const key = new Uint8Array(32).fill(5);
  const vault = await p.guard(key);
  assert.equal(steps(d), 'create get');
  assert.deepEqual([vault.v, await p.open(vault)], [3, new Uint8Array(32).fill(5)]);
  assert.deepEqual(key, new Uint8Array(32).fill(5), 'the key itself is left alone');
  await assert.rejects(p.find(), /only unlocks a wallet/);
  const other = device({ get: async () => ({ id: 'one', secret: new Uint8Array(32).fill(9) }) });
  await assert.rejects(passkeys(other).open(vault), /does not open this wallet/);
  // A device that does not keep its promise locks nothing.
  for (const change of [{ get: async () => ({ id: 'one' }) }, { create: async () => ({ id: 'one', enabled: false }) }])
    await assert.rejects(passkeys(device(change)).guard(key), (e) => e.unfit);

  // Stopping halfway through one kind never mixes it up with the other.
  let no = true;
  const q = device();
  const { get } = q;
  q.get = async (o) => (no ? Promise.reject(error('NotAllowedError')) : get(o));
  const both = passkeys(q);
  await assert.rejects(both.guard(key), /Try again/);
  no = false;
  const made = await both.create();
  assert.equal(steps(q), 'create create get');
  assert.deepEqual((await both.find()).key, made.key);
});

test('other passkeys and other vaults open nothing', async () => {
  const d = device();
  const { vault } = await passkeys(d).create();
  const other = device({ get: async () => ({ id: 'one', secret: new Uint8Array(32).fill(9) }) });
  await assert.rejects(passkeys(other).open(vault), /does not open this wallet/);
  for (const user of [null, new TextEncoder().encode('somebody else')]) {
    const stranger = device({ get: async () => ({ id: 'two', user, secret: secret() }) });
    await assert.rejects(passkeys(stranger).find(), /does not belong/);
  }
  await assert.rejects(passkeys(device({ get: async () => ({}) })).open(vault), /recovery phrase/);
  assert.equal(await passkeys(device({ likely: async () => Promise.reject(new Error('?')) })).likely(), false);
});

test('the website lists both Android apps, so that they may use its passkeys', () => {
  const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
  const apps = JSON.parse(read('../public/.well-known/assetlinks.json'));
  const names = [...read('../../android/build.sh').matchAll(/APP=(app\.[\w.]+)/g)].map((m) => m[1]);
  assert.deepEqual(apps.map((x) => x.target.package_name).sort(), names.sort());
  for (const { relation, target } of apps) {
    assert.ok(relation.includes('delegate_permission/common.get_login_creds'));
    assert.match(target.sha256_cert_fingerprints.join(), /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  }
});

test('a question that nobody answered does not block the next one', async (t) => {
  let asked = 0;
  let busy = false;
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => Object.defineProperty(globalThis, 'navigator', was));
  // Like a browser: one at a time, and the first one is never answered.
  const get = ({ signal }) =>
    new Promise((yes, no) => {
      if (busy) return no(new DOMException('A request is already pending.', 'OperationError'));
      busy = true;
      signal.addEventListener('abort', () => {
        busy = false;
        no(new DOMException('Taken back.', 'AbortError'));
      });
      if (++asked > 1) {
        busy = false;
        yes({ rawId: new Uint8Array(4).buffer, response: {}, getClientExtensionResults: () => ({}) });
      }
    });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { credentials: { get } } });
  const d = browserPasskeys({ hostname: 'app.noidsafe.com' });
  const ask = () =>
    d.get({ challenge: 'AAAA', allowCredentials: [], extensions: { prf: { eval: { first: 'AAAA' } } } });
  const first = assert.rejects(ask(), { name: 'AbortError' });
  await new Promise((r) => setTimeout(r));
  await d.cancel();
  await first;
  assert.ok((await ask()).id);
  assert.equal(asked, 2);
});
