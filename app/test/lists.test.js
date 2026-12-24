// The online list: 24 words bring everything back, and the others in a safe hear about it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileStore } from '../list-files.js';
import { worker } from '../../hosting/cloudflare/worker.js';
import { emptyBook } from '../public/js/wallet.js';
import { openNote, sealNote } from '../public/js/lists.js';
import { validateRecord } from '../public/js/store.js';
import { answer, family, make, skip, wasm, world } from './people.js';

test('the 24 words alone bring back every safe, contact and account', { skip }, async (t) => {
  const { server, device } = await world(t);
  const [mum, zuri, aunt] = [await device(), await device(), await device()];

  const records = ['For Zuri', 'School', 'House'].map((name, i) => {
    const r = family(zuri.address, mum.address, aunt.address, name);
    return validateRecord({ ...r, terms: { ...r.terms, start: r.terms.start + i } });
  });

  for (const r of records) make(mum, r);
  mum.store.write('book.node', { [zuri.address]: 'Zuri' });
  mum.setBook({
    ...emptyBook(),
    accounts: [...mum.accounts(), { index: 1, address: mum.signer.address(1), name: 'Savings' }],
  });
  assert.equal(mum.lists.state(), 'waiting');
  assert.ok(await mum.lists.sync());
  assert.equal(mum.lists.state(), 'saved');

  const phone = await device(mum.key); // a new phone: nothing on it but the words
  assert.ok(await phone.lists.sync());
  assert.deepEqual(
    phone.store
      .list('node')
      .map((r) => r.name)
      .sort(),
    ['For Zuri', 'House', 'School'],
  );
  assert.equal(phone.store.read('book.node', {})[zuri.address], 'Zuri');
  assert.deepEqual(
    phone.accounts().map((a) => a.name),
    ['My wallet', 'Savings'],
  );

  await t.test('and what one device removes stays removed on the other', async () => {
    phone.store.remove(records[1]);
    assert.ok(await phone.lists.sync());
    assert.ok(await mum.lists.sync());
    assert.equal(mum.store.list('node').length, 2);
  });

  await t.test('and a server that lost everything is filled again', async () => {
    server.boxes.clear();
    assert.ok(await mum.lists.sync());
    const laptop = await device(mum.key);
    assert.ok(await laptop.lists.sync());
    assert.equal(laptop.store.list('node').length, 2);
  });
});

test('the others in a safe hear about it, however late they join', { skip }, async (t) => {
  const { device } = await world(t);
  const mum = await device();
  const aunt = await device();
  const zuri = await device();
  const stranger = await device();
  const record = family(zuri.address, mum.address, aunt.address);

  make(mum, record);
  assert.ok(await aunt.lists.sync());
  assert.ok(await stranger.lists.sync());
  assert.ok(await mum.lists.sync());
  assert.equal(mum.store.read(`handed.${record.id}`), false, 'Zuri has not opened NoidSafe yet');

  assert.ok(await aunt.lists.sync());
  assert.deepEqual(
    aunt.lists.waiting().map((r) => r.id),
    [record.id],
  );
  assert.equal(aunt.store.list('node').length, 0, 'nothing is added without asking');

  assert.ok(await zuri.lists.sync());
  assert.ok(await mum.lists.sync());
  assert.equal(mum.store.read(`handed.${record.id}`), true, 'now everybody has it');
  assert.ok(await zuri.lists.sync());
  zuri.store.merge(zuri.lists.waiting()[0]);
  assert.equal(zuri.lists.waiting().length, 0);

  const tablet = await device(aunt.key);
  assert.ok(await tablet.lists.sync());
  assert.equal(tablet.lists.waiting().length, 1, 'an unanswered note survives a lost device');
  tablet.lists.decline(tablet.lists.waiting()[0]);
  assert.ok(await tablet.lists.sync());
  assert.ok(await aunt.lists.sync());
  assert.equal(aunt.lists.waiting().length, 0);
  assert.equal(stranger.lists.waiting().length, 0);
});

test('switching the online list off deletes it', { skip }, async (t) => {
  const { server, device } = await world(t);
  const mum = await device();
  mum.store.save(family(mum.address, (await device()).address, (await device()).address));
  assert.ok(await mum.lists.sync());
  assert.ok(server.boxes.size >= 2);

  await mum.lists.erase();
  assert.equal(server.boxes.size, 0);
  assert.equal(await mum.lists.sync(), false);
  assert.equal(server.boxes.size, 0);
  assert.equal(mum.lists.state(), 'off');
  assert.equal(mum.store.list('node').length, 1, 'the safes stay on this device');

  const cut = await device(mum.key, async (q) =>
    q.do === 'list.drop' ? Promise.reject(new Error('x')) : answer(server, q),
  );

  assert.ok(await cut.lists.sync());
  await assert.rejects(cut.lists.erase(), /could not be deleted/);
  assert.notEqual(cut.lists.state(), 'off', 'never claimed to be deleted when it is not');
});

test('a note opens only for the person it was written to', async () => {
  const pair = async () => {
    const mine = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
    return { mine: mine.privateKey, open: new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey)) };
  };

  const [to, other] = [await pair(), await pair()];
  const note = await sealNote(to.open, 'noidsafe1:hello');

  assert.equal(await openNote(to, note), 'noidsafe1:hello');
  await assert.rejects(openNote(other, note));
  assert.equal(note.length, (await sealNote(to.open, 'x')).length, 'every note has the same size');
});

test('files: whole boxes, no lost changes, a limit, and nothing outside the folder', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'noidsafe-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const store = fileStore(folder, { max: 10_000 });
  const box = 'ab'.repeat(32);

  await Promise.all(
    Array.from({ length: 20 }, (_, i) => answer(store, { do: 'inbox.add', box, note: `note ${i}` }).catch(() => null)),
  );
  const kept = JSON.parse((await store.read(`inbox-${box}`)).body);
  assert.equal(new Set(kept).size, kept.length);
  assert.ok(kept.length >= 5);
  assert.equal(await store.write('list-x', 'new', 'wrong tag'), false);
  await assert.rejects(store.write('list-y', 'x'.repeat(20_000), null), /full/);
  await store.write('list-z', 'x', null);
  await store.remove('list-z');
  assert.equal(await store.read('list-z'), null);
  mkdirSync(join(folder, 'broken')); // cannot be read, which is not the same as missing
  await assert.rejects(store.read('broken'), /not answering/);
  rmdirSync(join(folder, 'broken'));
  assert.ok(
    readdirSync(folder).every((f) => /^inbox-[0-9a-f]{64}$/.test(f)),
    'no parts are left behind',
  );
});

test('Cloudflare gives the same answers', async (t) => {
  const boxes = new Map();
  let count = 0;

  const bucket = {
    get: async (key) => boxes.has(key) && { etag: boxes.get(key).etag, text: async () => boxes.get(key).body },
    delete: async (key) => void boxes.delete(key),
    put: async (key, body, { onlyIf }) => {
      const old = boxes.get(key)?.etag;
      if (onlyIf instanceof Headers ? old : onlyIf.etagMatches !== old) return null;
      boxes.set(key, { body, etag: `e${++count}` });
      return { etag: `e${count}` };
    },
  };

  let allowed = true;
  const limit = { limit: async () => ({ success: allowed }) };
  const env = { LISTS: bucket, READS: limit, CHANGES: limit };

  const post = (body, headers = {}) =>
    worker(new WebAssembly.Module(wasm)).fetch(
      new Request('https://safe.example.org/lists', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
      env,
    );

  const secret = 'cd'.repeat(32);
  const made = await (await post({ do: 'list.put', secret, tag: null, body: 'sealed' })).json();
  assert.deepEqual((await (await post({ do: 'list.get', secret })).json()).result, {
    tag: made.result.tag,
    body: 'sealed',
  });
  assert.equal((await post({ do: 'list.put', secret, tag: null, body: 'again' })).status, 409);
  assert.equal((await post({ do: 'list.get', secret }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ do: 'list.put', secret, body: 'x'.repeat(700_000) })).status, 413);
  assert.equal((await post({ do: 'card.put', address: 'o1x', card: 'false' })).status, 400);
  assert.equal((await post({ do: 'list.drop', secret })).status, 200);
  assert.equal((await (await post({ do: 'list.get', secret })).json()).result, null);
  await post({ do: 'list.put', secret, tag: null, body: 'sealed' });
  allowed = false;
  assert.equal((await post({ do: 'list.get', secret })).status, 429);
  assert.ok(
    [...boxes.keys()].every((k) => !k.includes(secret)),
    'the secret itself is never stored',
  );
});

test('removing the wallet in the middle of an update leaves the online list whole', { skip }, async (t) => {
  const { server, device } = await world(t);
  const [zuri, aunt] = [await device(), await device()];

  for (const moment of ['list.get', 'inbox.get', 'list.put']) {
    let arrive = null;
    const mum = await device(undefined, async (question) => {
      const reply = await answer(server, structuredClone(question));
      if (question.do === moment) await arrive?.();
      return reply;
    });

    make(mum, family(zuri.address, mum.address, aunt.address));
    assert.ok(await mum.lists.sync());
    let removed;

    arrive = async () => {
      arrive = null;
      removed = mum.lists.stop().then(() => {
        mum.lists.forget();
        mum.setBook({ ...mum.book(), accounts: [] });
        mum.store.clear('node');
      });
    };
    mum.store.write('book.node', { [zuri.address]: `Zuri ${moment}` }); // so that there is something to store
    await mum.lists.sync();
    assert.ok(removed, moment);
    await removed;
    assert.equal(await mum.lists.sync(), false);

    const next = await device(mum.key);
    assert.ok(await next.lists.sync(), moment);
    assert.equal(next.store.list('node').length, 1, moment);
  }
});

test('invitations that arrive just before the list is switched off are kept', { skip }, async (t) => {
  const { device } = await world(t);
  const [mum, zuri, aunt] = [await device(), await device(), await device()];
  for (const person of [zuri, aunt]) assert.ok(await person.lists.sync());

  make(mum, family(zuri.address, mum.address, aunt.address));
  assert.ok(await mum.lists.sync());
  await zuri.lists.erase();
  assert.equal(zuri.lists.waiting().length, 1);
});
