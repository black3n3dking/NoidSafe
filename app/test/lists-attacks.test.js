// Attacks on the online list: copied storage, false cards, floods of notes. None may show, change or stop anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cardAnchor, readCard, sealNote } from '../public/js/lists.js';
import { readShareCode, shareCode } from '../public/js/store.js';
import { decodeAddress } from '../public/js/address.js';
import { cardChecker } from '../card-check.js';
import { changes } from '../lists.js';
import { answer, core, family, make, skip, world } from './people.js';

test('whoever copies the storage learns nothing about a family', { skip }, async (t) => {
  const { server, device } = await world(t);
  const [mum, zuri, aunt] = [await device(), await device(), await device()];

  for (const person of [zuri, aunt]) assert.ok(await person.lists.sync());
  const before = [...server.boxes.keys()];
  make(mum, family(zuri.address, mum.address, aunt.address, 'Secret house money'));
  mum.store.write('book.node', { [zuri.address]: 'Zuri Wanjiru' });
  assert.ok(await mum.lists.sync());

  // Lists and notes show nothing, however they are written. A card does hold the address it belongs to, and nothing else.
  const sealed = JSON.stringify([...server.boxes].filter(([k]) => !k.startsWith('card-')));
  const cards = JSON.stringify([...server.boxes].filter(([k]) => k.startsWith('card-')));
  const people = [mum, zuri, aunt];

  const secrets = [
    Buffer.from('Secret house money'),
    Buffer.from('Zuri Wanjiru'),
    ...people.flatMap((p) => [Buffer.from(p.address), Buffer.from(decodeAddress(p.address))]),
    ...people.flatMap((p) => [Buffer.from(p.key), Buffer.from(p.store.read('list.key'), 'hex')]),
  ];
  const written = (b) => [
    b.toString('latin1'),
    b.toString('hex'),
    ...[0, 1, 2].map((shift) =>
      Buffer.concat([Buffer.alloc(shift), b])
        .toString('base64')
        .slice(4, -4),
    ),
  ];

  for (const secret of secrets) for (const form of written(secret)) assert.ok(!sealed.includes(form), form);
  for (const secret of [...secrets.slice(0, 2), ...secrets.slice(-6)])
    for (const form of written(secret)) assert.ok(!cards.includes(form), form);

  // One safe or three: the box has the same size.
  const box = [...server.boxes].find(([k]) => k.startsWith('list-') && !before.includes(k));
  const size = box[1].body.length;
  mum.store.write('book.node', { [zuri.address]: 'Zuri W' });
  assert.ok(await mum.lists.sync());
  assert.equal(server.boxes.get(box[0]).body.length, size);
});

test('nobody can read, replace or pretend', { skip }, async (t) => {
  const { server, device } = await world(t);
  const zuri = await device();
  const thief = await device();
  const ask = (question) => answer(server, question);
  assert.ok(await zuri.lists.sync());

  // The name of a box does not open it. Only the secret behind the name does.
  for (const key of server.boxes.keys()) {
    const [kind, place] = key.split('-');
    if (kind !== 'card') assert.equal((await ask({ do: `${kind}.get`, secret: place }))?.body, undefined);
  }
  for (const bad of [
    {},
    null,
    { do: 'constructor' },
    { do: 'list.get', secret: '../../x' },
    { do: 'inbox.add', box: 'x', note: 'y' },
  ])
    await assert.rejects(ask(bad), /Bad request/);
  await assert.rejects(ask({ do: 'list.put', secret: 'a'.repeat(64), body: 'x'.repeat(600_000) }), /Bad request/);

  // A thief publishes their own keys under Zuri's address, signed with their own wallet, or with Zuri's old signature.
  const real = (await ask({ do: 'card.get', address: zuri.address }))[0];
  const own = (await thief.lists.sync(), await ask({ do: 'card.get', address: thief.address }))[0];
  assert.ok(await readCard(thief.signer, zuri.address, real));
  assert.equal(await readCard(thief.signer, zuri.address, own), null);
  assert.equal(
    await readCard(thief.signer, zuri.address, JSON.stringify({ ...JSON.parse(own), proof: JSON.parse(real).proof })),
    null,
  );
  const proof = Buffer.from(JSON.parse(real).proof, 'base64');
  proof[proof.length >> 1] ^= 1;
  assert.equal(
    await readCard(
      thief.signer,
      zuri.address,
      JSON.stringify({ ...JSON.parse(real), proof: proof.toString('base64') }),
    ),
    null,
  );

  // Only the owner can put a card in place, or take it away.
  for (const card of ['false', own])
    await assert.rejects(ask({ do: 'card.put', address: zuri.address, card }), /Bad request/);
  await ask({ do: 'card.drop', address: zuri.address, secret: 'ab'.repeat(32) });
  assert.deepEqual(await ask({ do: 'card.get', address: zuri.address }), [real]);
});

test('a payment signed over a false anchor is never taken for a card', { skip }, async (t) => {
  const { server, device } = await world(t);
  const zuri = await device();
  const card = { key: '11'.repeat(32), box: '22'.repeat(32) };
  const anchor = await cardAnchor(zuri.address, card);

  // A server that lies about the anchor lets Zuri sign an ordinary payment over the text of its own card.
  const coin = { slot: 7, creation_id: '9', amount: '50' };

  const shapes = [
    { inputs: [coin], outputs: [{ slot: 8, amount: '40', address: zuri.address }], fee: '10' },
    { inputs: [{ ...coin, amount: '2' }], outputs: [{ slot: 1, amount: '1', address: zuri.address }], fee: '1' },
  ];

  for (const shape of shapes) {
    const request = { kind: 'pay', from: zuri.address, anchor, ...shape };
    const { txid } = zuri.signer.describe(request);
    const signed = zuri.signer.finish(zuri.signer.proveHere(zuri.signer.begin(0, txid, request)));
    const forged = JSON.stringify({ ...card, proof: Buffer.from(signed).toString('base64') });

    assert.equal(await readCard(core, zuri.address, forged), null);
    await assert.rejects(answer(server, { do: 'card.put', address: zuri.address, card: forged }), /Bad request/);
  }
});

test('a stranger who floods somebody with notes stops nothing', { skip }, async (t) => {
  const { server, device } = await world(t);
  const [mum, aunt, zuri] = [await device(), await device(), await device()];
  assert.ok(await aunt.lists.sync());

  const card = JSON.parse((await answer(server, { do: 'card.get', address: aunt.address }))[0]);
  const base = family(mum.address, zuri.address, aunt.address);

  const send = async (code) =>
    answer(server, { do: 'inbox.add', box: card.box, note: await sealNote(Buffer.from(card.key, 'hex'), code) });

  const junk = (i) => {
    const raw = { ...base, terms: { ...base.terms, start: base.terms.start + i }, junk: 'j'.repeat(2_000) };
    return `noidsafe1:${Buffer.from(JSON.stringify(raw)).toString('base64url')}`;
  };

  for (let i = 0; i < 199; i++) await send(junk(i % 60));
  await send('noise');
  await assert.rejects(send('one more'), /full/);

  assert.ok(await aunt.lists.sync());
  assert.equal(aunt.lists.waiting().length, 50);
  assert.ok(JSON.stringify(aunt.store.read('list.invites')).length < 100_000, 'only what a safe needs is kept');

  // Mum's note finds room once the junk is put away, and Aunt's own list was saved all along.
  const own = family(aunt.address, mum.address, zuri.address, 'Real new safe');
  aunt.store.save(own);
  assert.ok(await aunt.lists.sync());
  assert.equal(aunt.lists.state(), 'saved');
  const real = family(zuri.address, mum.address, aunt.address, 'From Mum');
  make(mum, real);
  assert.ok(await mum.lists.sync());
  for (let i = 0; i < 2; i++) {
    aunt.lists
      .waiting()
      .filter((r) => r.id !== real.id)
      .forEach(aunt.lists.decline);
    assert.ok(await aunt.lists.sync());
  }
  assert.deepEqual(
    aunt.lists.waiting().map((r) => r.id),
    [real.id],
  );
  assert.equal(aunt.store.read('list.invites').length, 1);
});

test('a note changes nothing in a safe that is already here', { skip }, async (t) => {
  const { server, device } = await world(t);
  const [zuri, mum, aunt] = [await device(), await device(), await device()];
  const record = { ...family(zuri.address, mum.address, aunt.address), states: [['5000000', '500000']] };
  zuri.store.save(record);
  assert.ok(await zuri.lists.sync());

  const card = JSON.parse((await answer(server, { do: 'card.get', address: zuri.address }))[0]);
  const states = Array.from({ length: 40 }, (_, i) => [String(i), '1']);
  const raw = Buffer.from(JSON.stringify({ ...record, states })).toString('base64url');
  const note = await sealNote(Buffer.from(card.key, 'hex'), `noidsafe1:${raw}`);
  await answer(server, { do: 'inbox.add', box: card.box, note });
  assert.ok(await zuri.lists.sync());
  assert.deepEqual(zuri.store.get('node', record.id).states, record.states);
  assert.equal(readShareCode(`noidsafe1:${raw}`).states.length, 6);
  assert.equal(readShareCode(shareCode(record)).id, record.id);
});

test('a card can never become a payment', { skip }, async (t) => {
  const { device } = await world(t);
  const me = await device();
  const card = { key: '11'.repeat(32), box: '22'.repeat(32) };
  const anchor = await cardAnchor(me.address, card);
  const signed = await me.signer.signedBy(await me.rpc('walletIntroduce', [0, anchor]));

  assert.deepEqual(signed, { owner: me.address, anchor });
  assert.notEqual(anchor, await cardAnchor(me.address, { ...card, box: '33'.repeat(32) }));
});

test('a check of cards that hangs is given up, and too many at once are refused', async () => {
  const stuck = cardChecker({ patience: 1 });
  await assert.rejects(stuck.signedBy(new Uint8Array(10)), /failed/);

  const busy = cardChecker();
  const answers = await Promise.allSettled(Array.from({ length: 60 }, () => busy.signedBy(new Uint8Array(10))));
  assert.equal(answers.filter((a) => /Too many/.test(a.reason?.message)).length, 10);
  assert.ok(answers.every((a) => a.status === 'rejected' && !/The check failed/.test(a.reason.message)));
});

test('the largest false notes do not stop somebody from telling others about a safe', { skip }, async (t) => {
  const { server, device } = await world(t);
  const [zuri, mum, aunt] = [await device(), await device(), await device()];
  for (const person of [zuri, mum, aunt]) assert.ok(await person.lists.sync());

  const card = JSON.parse((await answer(server, { do: 'card.get', address: mum.address }))[0]);
  let taken = 0;
  for (let i = 0; i < 120; i++) {
    const note = String(i).padEnd(24 * 1024, 'x');
    await answer(server, { do: 'inbox.add', box: card.box, note }).then(
      () => taken++,
      (e) => assert.match(e.message, /full/),
    );
  }
  assert.ok(taken > 25 && taken < 120, 'an inbox has a size');

  make(mum, family(zuri.address, mum.address, aunt.address));
  assert.ok(await mum.lists.sync(), 'and the list still works');
  assert.deepEqual(JSON.parse(server.boxes.get(`inbox-${card.box}`).body), [], 'false notes are thrown away');
  assert.ok(await zuri.lists.sync());
  assert.equal(zuri.lists.waiting().length, 1);
});

test('nothing can be added to a card, and odd requests do not avoid the limits', { skip }, async (t) => {
  const { server, device } = await world(t);
  const zuri = await device();
  assert.ok(await zuri.lists.sync());

  const place = { do: 'card.get', address: zuri.address };
  const [real] = await answer(server, place);
  const padded = JSON.stringify({ ...JSON.parse(real), more: 'x'.repeat(10_000) });
  await answer(server, { do: 'card.put', address: zuri.address, card: padded });
  assert.deepEqual(await answer(server, place), [real]);

  // The signature covers the text of a card, and a list with one text in it turns into the same text.
  const own = JSON.parse(real);
  for (const part of ['key', 'box', 'proof']) {
    const odd = JSON.stringify({ ...own, [part]: [own[part]] });
    await assert.rejects(answer(server, { do: 'card.put', address: zuri.address, card: odd }), /Bad request/);
  }
  const longer = JSON.stringify({ ...own, proof: `${own.proof}   ` });
  await assert.rejects(answer(server, { do: 'card.put', address: zuri.address, card: longer }), /Bad request/);
  assert.deepEqual(await answer(server, place), [real]);
  await assert.rejects(answer(server, { do: 'inbox.add', box: own.box, note: '\u0000'.repeat(100) }), /Bad request/);

  for (const odd of [['card.put'], ['list.get'], { a: 1 }, 7, null, undefined, 'constructor'])
    assert.throws(() => changes({ do: odd }), /Bad request/);
});
