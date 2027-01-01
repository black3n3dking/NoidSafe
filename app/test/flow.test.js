// Full family scenario on the practice network, and the local relay in front of a stand-in node.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { browserAlerts } from '../public/js/alerts.js';
import { contactsFile, readContacts } from '../public/js/contacts.js';
import { demoTransport, newDemoState } from '../public/js/demo.js';
import { Network, nodeTransport } from '../public/js/network.js';
import { Store, settled, readSafe, readShareCode, shareCode, validateRecord, isOver } from '../public/js/store.js';
import { DAY_BLOCKS, NO_CAP, NOID, buildSafe } from '../public/js/safe.js';
import { createServer } from '../server.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

const fresh = () => {
  let s;
  return demoTransport(
    () => s,
    (v) => {
      s = v;
    },
  );
};

async function family(rpc, signerCount = 2) {
  const net = new Network(rpc);
  const store = new Store(memory());

  const { height, addresses } = await net.status();
  const [parent, child, aunt, uncle, recovery] = addresses.map((a) => a.address);

  const terms = {
    beneficiary: child,
    recovery,
    signers: [aunt, uncle].slice(0, signerCount),
    start: height,
    period: DAY_BLOCKS,
    endHeight: height + 365 * DAY_BLOCKS,
    limit: 10 * NOID,
    maxFee: NOID / 10,
    maxRequest: NO_CAP,
    rules: 2,
  };

  const record = validateRecord({ name: 'Test', network: 'demo', terms, names: {}, states: [] });
  store.save(record);
  await rpc('walletSetActiveAddress', [0]);
  await net.fund(buildSafe(terms).definition, 1000 * NOID);
  const view = async () => readSafe(net, store, record, (await net.status()).height);

  const act = async (who, coin, action) => {
    await rpc('walletSetActiveAddress', [who]);
    const r = await net.submit(coin, action, await net.preview(coin, action));
    if (r.successor && coin.available !== undefined) store.addState(record, r.successor.state);
    return r;
  };

  const balance = async (who) => {
    await rpc('walletSetActiveAddress', [who]);
    return (await net.status()).balance;
  };

  return { net, store, record, terms, view, act, balance, rpc, a: { parent, child, aunt, uncle, recovery } };
}

test('a family uses a safe from start to finish', async () => {
  const f = await family(fresh());
  let v = await f.view();
  assert.equal(v.total, 1000 * NOID);

  await f.act(1, v.coins[0], { payout: { address: f.a.child, amount: 6 * NOID } });
  assert.equal(await f.balance(1), 6 * NOID);
  v = await f.view();
  assert.ok(v.coins[0].available < 4 * NOID);
  await assert.rejects(f.act(1, v.coins[0], { payout: { address: f.a.child, amount: 6 * NOID } }));
  await assert.rejects(f.act(1, v.coins[0], { payout: { address: f.a.child, amount: 50 * NOID } }));
  await assert.rejects(f.act(1, v.coins[0], { terminal: true }));
  await assert.rejects(f.act(2, v.coins[0], { payout: { address: f.a.aunt, amount: NOID } }));

  await f.act(1, v.coins[0], { payout: { address: v.built.gates[0].address, amount: 50 * NOID } });
  v = await f.view();
  assert.deepEqual(
    v.requests.map((r) => [r.stage, r.signer]),
    [[0, f.a.aunt]],
  );
  await assert.rejects(f.act(3, v.requests[0], { terminal: true }), 'uncle cannot sign before aunt');
  await assert.rejects(f.act(1, v.requests[0], { terminal: true }), 'child cannot approve');
  await f.act(2, v.requests[0], { terminal: true });
  v = await f.view();
  assert.deepEqual(
    v.requests.map((r) => r.stage),
    [1],
  );
  assert.deepEqual(
    v.queue.map((t) => [t.amount, t.stage, t.steps.map((s) => [s.what, s.by])]),
    [
      [
        50 * NOID,
        1,
        [
          ['Created', f.a.child],
          ['Confirmed (1/2)', f.a.aunt],
        ],
      ],
    ],
  );
  assert.deepEqual(
    v.history.map((t) => t.kind),
    ['payment'],
  );
  assert.equal(await f.balance(1), 6 * NOID);
  await f.act(3, v.requests[0], { terminal: true });
  v = await f.view();
  assert.equal(v.requests.length + v.queue.length, 0);
  assert.deepEqual(
    v.history.map((t) => [t.kind, t.status, t.steps.at(-1).what]),
    [
      ['request', 'done', 'Executed'],
      ['payment', 'done', 'Paid within the limit'],
    ],
  );
  assert.ok((await f.balance(1)) > 55.9 * NOID);

  f.rpc.skip(DAY_BLOCKS);
  v = await f.view();
  assert.equal(v.coins[0].available, 10 * NOID);
  await assert.rejects(f.act(4, v.coins[0], { terminal: true }), 'recovery must wait for the end date');
  f.rpc.skip(366 * DAY_BLOCKS);
  v = await f.view();
  await assert.rejects(f.act(1, v.coins[0], { payout: { address: f.a.child, amount: NOID } }));
  await f.act(4, v.coins[0], { terminal: true });
  assert.ok((await f.balance(4)) > 943 * NOID);
  v = await f.view();
  assert.equal(v.total, 0);
  assert.equal(v.history[0].kind, 'collect');
});

test('a block that arrives between two answers does not count the same money twice', async () => {
  const { net, view, act, a } = await family(fresh());
  const before = await view();
  await act(1, before.coins[0], { payout: { address: a.child, amount: 2 * NOID } });
  const { total } = await view();

  const real = net.coins.bind(net);
  let late = true;
  net.coins = async (definition) => {
    const now = await real(definition);
    if (!late || definition.state.join() !== before.coins[0].definition.state.join()) return now;
    late = false; // this one answer is from before the payment
    return Object.assign([...before.coins], { heights: [now.heights[0] - 1] });
  };
  assert.equal((await view()).total, total);
  assert.equal(late, false);
});

test('requests of the same size keep separate records, and unapproved ones are recovered', async () => {
  const f = await family(fresh());
  for (let i = 0; i < 3; i++)
    await f.act(1, (await f.view()).coins[0], {
      payout: { address: (await f.view()).built.gates[0].address, amount: 50 * NOID },
    });
  await f.act(2, (await f.view()).queue[1].coin, { terminal: true });
  let v = await f.view();
  assert.deepEqual(v.queue.map((t) => t.stage).sort(), [0, 0, 1]);
  await f.act(3, v.queue.find((t) => t.stage === 1).coin, { terminal: true });
  f.rpc.skip(366 * DAY_BLOCKS);
  await f.act(4, (await f.view()).queue[0].coin, { terminal: true });
  v = await f.view();
  assert.equal(v.queue.length, 1);
  assert.deepEqual(v.history.map((t) => t.status).sort(), ['done', 'recovered']);
  // Someone who only has the shared code, with no records, still sees what is waiting.
  const { buildTransactions } = await import('../public/js/history.js');
  assert.equal(buildTransactions(f.record, v.built, [], [[], []], v.requests).queue.length, 1);
});

test('shared codes carry the safe and cannot be tampered into a different one', async () => {
  const f = await family(fresh());
  f.record.names[f.a.aunt] = 'Aunt \u202e Amina';
  const back = readShareCode(shareCode(f.record));
  assert.equal(back.id, f.record.id);
  assert.equal(back.names[f.a.aunt], 'Aunt  Amina');
  assert.notEqual(validateRecord({ ...f.record, terms: { ...f.terms, limit: 11 * NOID } }).id, f.record.id);
  for (const bad of ['', 'noidsafe1:', 'noidsafe1:!!!', 'hello', shareCode(f.record).slice(0, -9)])
    assert.throws(() => readShareCode(bad));
  assert.throws(() => validateRecord({ ...f.record, terms: { ...f.terms, signers: [f.a.child] } }));
});

test('a node that lies about terms or previews is caught', async () => {
  const f = await family(fresh());
  const coin = (await f.view()).coins[0];
  await f.rpc('walletSetActiveAddress', [1]);

  const lying = (change) =>
    new Network(async (m, p) => {
      const r = await f.rpc(m, p);
      return m === change.on ? change.with(r) : r;
    });

  const pay = { payout: { address: f.a.child, amount: NOID } };
  await assert.rejects(
    lying({ on: 'walletWatchObject', with: (r) => ({ ...r, address: f.a.aunt }) }).preview(coin, pay),
    /disagrees/,
  );
  await assert.rejects(
    lying({ on: 'previewObjectCall', with: (r) => ({ ...r, payout: { ...r.payout, address: f.a.aunt } }) }).preview(
      coin,
      pay,
    ),
    /does not match/,
  );
  await assert.rejects(
    lying({
      on: 'previewObjectCall',
      with: (r) => ({ ...r, successor: { ...r.successor, address: f.a.aunt } }),
    }).preview(coin, pay),
    /does not match/,
  );
  const reviewed = await f.net.preview(coin, pay);
  await assert.rejects(f.net.submit(coin, pay, { ...reviewed, fee: reviewed.fee - 20_000 }), /changed/);
});

test('the server only relays public methods, and other websites cannot use it', async (t) => {
  const seen = [];

  const node = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const { id, method } = JSON.parse(body);
    seen.push({ method, origin: req.headers.origin });
    res.end(
      `{"jsonrpc":"2.0","id":${id},"result":${method.endsWith('getSlotsByOwner') ? '[{"slot_index":1,"creation_id":18446744073709551615,"value":5}]' : '{"tip_height":7}'}}`,
    );
  });

  const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));

  const app = createServer({
    nodeUrls: ['http://127.0.0.1:1', `http://127.0.0.1:${await listen(node)}`],
    origins: ['https://app.example'],
    prover: null,
    limits: { calls: 120, callsPerSecond: 0 },
  });

  const base = `http://127.0.0.1:${await listen(app)}`;
  t.after(() => {
    node.close();
    app.close();
    node.closeAllConnections();
    app.closeAllConnections();
  });

  const send = (body, headers = {}, path = '/rpc') =>
    fetch(base + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...headers },
    });

  const rpc = nodeTransport({ base });
  const ok = [{ method: 'getContractProtocol', params: [] }];

  // The first node is down, so the second answers. Twenty visitors asking together cost one question.
  const many = await Promise.all(Array.from({ length: 20 }, () => rpc('getContractProtocol')));
  assert.ok(many.every((x) => x.tip_height === 7));
  assert.equal(seen.length, 2, 'one to compare the nodes, and one for everybody');
  assert.equal((await rpc('getSlotsByOwner', ['o1']))[0].creation_id, '18446744073709551615');
  assert.ok(
    seen.every((s) => s.origin === undefined),
    'the node rejects requests that carry an origin',
  );
  const count = seen.length;
  for (const method of [
    'walletSend',
    'walletCallObject',
    'walletGetBalance',
    'walletExportSecret',
    'stop',
    'constructor',
    '__proto__',
  ])
    assert.match((await (await send([{ method, params: [] }])).json())[0].error, /does not use/);
  assert.equal((await send(ok, { origin: 'https://evil.example' })).status, 403);
  const guest = await send(ok, { origin: 'https://app.example' });
  assert.equal(guest.headers.get('access-control-allow-origin'), 'https://app.example');
  assert.equal((await send(ok, { 'content-type': 'text/plain' })).status, 415);
  for (const bad of [{}, [], Array(65).fill(ok[0])]) assert.equal((await send(bad)).status, 400);
  assert.equal((await send({ pad: 'x'.repeat(2_200_000) })).status, 413);

  // Somebody on a slow line is still sending when it is already too much. The answer has to reach them all the same.
  const slowly = new ReadableStream({
    async start(line) {
      for (let i = 0; i < 24; i++) {
        line.enqueue(new Uint8Array(100_000));
        await new Promise((r) => setTimeout(r, 15));
      }
      line.close();
    },
  });
  const late = await fetch(`${base}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: slowly,
    duplex: 'half',
  });
  assert.equal(late.status, 413);
  assert.equal(
    (
      await fetch(`${base}/prove`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: 'x',
      })
    ).status,
    503,
  );
  await send(Array(60).fill(ok[0]));
  assert.equal((await send(Array(60).fill(ok[0]))).status, 429);
  assert.ok(seen.length <= count + 2);

  const rebind = await new Promise((r) =>
    http.get(`${base}/`, { headers: { host: 'evil.example' } }, (x) => {
      x.resume();
      r(x.statusCode);
    }),
  );

  assert.equal(rebind, 403);
  for (const p of ['/..%2fserver.js', '/%2e%2e/package.json', '/nope.js'])
    assert.notEqual((await fetch(base + p)).status, 200);
});

test('the Windows app stays quick when the cloud or its own node is slow or gone', async () => {
  const { either } = await import('../public/js/network.js');

  const say = (v, ms) => () => new Promise((yes) => setTimeout(yes, ms, v));
  const fail = (props) => () => Promise.reject(Object.assign(new Error('no'), props));
  const never = () => new Promise(() => {});

  let asked = 0;

  const count = (f) => () => {
    asked++;
    return f();
  };

  const time = async (p) => {
    const t = Date.now();
    return [await p, Date.now() - t];
  };

  assert.equal(await either(say('cloud', 5), count(say('node', 5)), 100), 'cloud');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(asked, 0, 'a quick first answer asks nobody else');
  let [v, ms] = await time(either(fail({ offline: true }), say('node', 5), 1000));
  assert.equal(v, 'node');
  assert.ok(ms < 300, 'gone: no waiting');
  [v, ms] = await time(either(never, say('node', 5), 100));
  assert.equal(v, 'node');
  assert.ok(ms < 400, 'hanging: takes over');
  assert.equal(await either(fail({ code: 'unsupported' }), say('node', 5), 100), 'node');
  await assert.rejects(either(fail({}), count(say('node', 5)), 100), /no/); // a refusal is an answer
  assert.equal(asked, 0);
  await assert.rejects(either(fail({ offline: true }), fail({ code: 'unsupported' }), 100), (e) => e.offline === true);
});

test('a new safe opens at once and is never called lost while its money is on its way', () => {
  const kept = new Map();
  const store = new Store({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) });

  const me = JSON.stringify(JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url)))).match(
    /o1[a-z0-9]{50,}/,
  )[0];
  const record = validateRecord({
    name: 'Mine',
    network: 'node',
    states: [],
    terms: {
      beneficiary: me,
      recovery: me,
      signers: [],
      start: 1000,
      period: 86_400,
      endHeight: 10_520_200,
      limit: 590_000,
      maxFee: 100_000,
      maxRequest: 590_000,
      rules: 2,
    },
  });

  const deposit = { kind: 'deposit', amount: 72e6, status: 'done' };
  const none = { coins: [], total: 0, queue: [], history: [deposit] };
  const full = { ...none, coins: [{ amount: 72e6 }], total: 72e6 };

  const at = (view, height, book) => settled(store, record, view, height, book);
  // Someone who only has the code, moments after the safe was made.
  assert.equal(at({ ...none, history: [] }, 1001).place, 'arriving');
  assert.equal(at({ ...none, history: [] }, 9000).place, 'lost');
  // The person who made it. The record of the payment used to be mistaken for news, which showed "Finding your safe".
  store.write(`funding.node.${record.id}`, [{ amount: 72e6, height: 1001, txid: 'ab', by: me }]);

  const waiting = { pending: [{ txid: 'ab' }], activity: [] };
  const first = at(none, 1000, waiting);

  assert.deepEqual([first.place, first.total, first.history[0].status], ['arriving', 72e6, 'arriving']);
  assert.equal(at(none, 1100, waiting).place, 'arriving', 'a busy network can take long');
  assert.equal(
    at(none, 1002, { pending: [], activity: [{ txid: 'ab', status: 'done' }] }).place,
    'arriving',
    'confirmed, but not read yet',
  );
  const failed = at(none, 1200, { pending: [], activity: [{ txid: 'ab', status: 'expired' }] });
  assert.deepEqual([failed.place, failed.total], ['failed', 0]);
  // Seen once: a gap between two answers keeps the last numbers, and only a lasting gap starts a search.
  assert.equal(at(full, 1003).place, 'here');
  store.write(`last.${record.id}`, full);
  assert.deepEqual([at(none, 1004).place, at(none, 1004).total], ['settling', 72e6]);
  assert.equal(at(full, 1005).place, 'here');
  assert.equal(at(none, 1006).place, 'settling');
  assert.equal(at(none, 1009).place, 'lost');
  assert.equal(at({ ...none, history: [{ kind: 'collect' }] }, 1010).place, 'here');
});

test('an ended safe is closed once its money was collected, and never while some is left', () => {
  const me = JSON.stringify(JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url)))).match(
    /o1[a-z0-9]{50,}/,
  )[0];
  const end = 10_520_200;
  const record = validateRecord({
    name: 'Mine',
    network: 'node',
    states: [],
    terms: {
      beneficiary: me,
      recovery: me,
      signers: [],
      start: 1000,
      period: 86_400,
      endHeight: end,
      limit: 590_000,
      maxFee: 100_000,
      maxRequest: 590_000,
      rules: 2,
    },
  });
  const device = () => {
    const kept = new Map();
    const store = new Store({ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) });
    return (view, height) => {
      const seen = settled(store, record, view, height);
      return [seen.place, isOver(record, seen, height)];
    };
  };
  const none = { coins: [], total: 0, requests: [], queue: [], history: [] };
  const full = { ...none, coins: [{ amount: 72e6 }], total: 72e6 };
  const collected = { ...none, history: [{ kind: 'collect' }] };

  // Seen after the end and gone now: the rules allow nothing else than that it was collected, wherever that was done.
  let at = device();
  assert.deepEqual(at(full, end - 10), ['here', false]);
  assert.deepEqual(at(full, end), ['here', false], 'ended, and the money still waits');
  assert.deepEqual(at(none, end + 5), ['settling', false], 'one missing answer proves nothing');
  assert.deepEqual(at(none, end + 9), ['closed', true]);
  assert.deepEqual(at(full, end + 10), ['here', false], 'a wrong answer hides nothing for good');

  // Last seen before the end: a payment may have moved the money on, so this device says only that it found none.
  at = device();
  at(full, end - 10);
  at(none, end - 9);
  assert.deepEqual(at(none, end - 2), ['lost', false], 'not ended yet');
  assert.deepEqual(at(none, end), ['lost', true]);

  // Collected with this wallet.
  at = device();
  assert.deepEqual(at(collected, end), ['closed', true]);
  assert.deepEqual(
    at({ ...full, ...{ history: collected.history } }, end),
    ['here', false],
    'a second deposit is left',
  );

  // A request above the limit still holds money that can be collected.
  at = device();
  at(full, end);
  const asked = { ...none, requests: [{ amount: 5e6 }] };
  at(asked, end + 1);
  assert.deepEqual(at(asked, end + 9), ['lost', false]);
});

test('the history opens in a spreadsheet, and a name cannot run as a formula', async () => {
  const { spreadsheet } = await import('../public/js/history.js');
  const names = { o1aunt: '=HYPERLINK("http://bad","x")', o1school: 'School, "main"', o1semi: 'x;"=1+1;y' };

  const text = spreadsheet(
    [
      { kind: 'deposit', amount: 5_000_000, height: 7, txid: 'aa', status: 'done', steps: [{ by: 'o1aunt' }] },
      {
        kind: 'payment',
        amount: 1_250_001,
        fee: 5800,
        to: 'o1school',
        height: 9,
        txid: 'b',
        status: 'done',
        steps: [],
      },
      { kind: 'payment', amount: 1, to: 'o1school', status: 'arriving', steps: [] },
    ],
    { nameOf: (a) => names[a], dayOf: (n) => `2026-12-0${n}` },
  );

  const [head, one, two, three, end] = text.split('\r\n');
  assert.ok(head.startsWith('\ufeff"Date (estimated)","Type"'));
  assert.ok(one.startsWith('"2026-12-07","Received","5.000000","","\'=HYPERLINK(""http://bad"",""x"")"'));
  assert.equal(two, '"2026-12-09","Sent","1.250001","0.005800","","School, ""main""","o1school","Success","9","b"');
  assert.ok(three.startsWith('"","Sent","0.000001"') && three.includes('"Confirming"'));
  assert.equal(end, '');

  const semi = { kind: 'payment', amount: 1, to: 'o1semi', status: 'done', steps: [] };
  assert.ok(spreadsheet([semi], { nameOf: (a) => names[a], dayOf: String }).includes(`"x;""'=1+1;y"`));
});

test('a name in somebody else’s safe never replaces one the person chose', () => {
  const data = new Map();
  const storage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  const store = new Store(storage);
  const bob = 'o1bob';
  const mine = { id: 'mine', network: 'node', names: { [bob]: 'Bob' }, states: [] };
  const his = { id: 'his', network: 'node', names: { [bob]: 'Anna', o1eve: 'Mum' }, states: [] };
  store.write('safes', [his, mine]); // his stands first in the list
  store.write('funding.node.mine', [{ amount: 1 }]);

  assert.deepEqual(store.ownNames('node'), { [bob]: 'Bob' });
  assert.deepEqual(store.ownNames('node', his), { [bob]: 'Bob' });
  store.write('book.node', { [bob]: 'Uncle Bob' });
  assert.equal(store.ownNames('node', mine)[bob], 'Uncle Bob');

  store.write('sent.mine', { pay: { amount: 1, to: bob } });
  store.remove(mine);
  assert.deepEqual(
    [...data.keys()].filter((k) => k.endsWith('.mine')),
    [],
    'nothing about a removed safe stays on the device',
  );
});

test('the address book survives a file for spreadsheets, and a file cannot rename anybody', () => {
  const [a, b, c] = newDemoState().people.map((p) => p.address);
  const book = { [a]: 'Zoe, "Z"', [b]: '=SUM(1)' };
  const file = contactsFile(book);
  assert.ok(!/,"=/.test(file)); // a spreadsheet must not run a name

  assert.deepEqual(readContacts(file, {}).found, book);
  const again = readContacts(`${a},Somebody else\r\n${c};Leo\r\nnot an address,Eve`, book);
  assert.deepEqual([again.found, again.count, again.known], [{ [c]: 'Leo' }, 1, 1]);
  const hidden = readContacts(`${c},An\u00adn\u2060a\ufe0f\u2800`, book);
  assert.equal(hidden.found[c], 'Anna'); // characters that nobody can see do not make another name
  assert.throws(() => readContacts('hello', {}), /No entries/);
});

test('notifications announce only what is new, and only the kinds that were chosen', async (t) => {
  const data = new Map();
  const store = {
    read: (k, other) => data.get(k) ?? other,
    write: (k, v) => data.set(k, v),
    drop: (k) => data.delete(k),
  };
  const shown = [];
  class Notification {
    static permission = 'default';
    static requestPermission = async () => (Notification.permission = 'granted');
    constructor(title, { body }) {
      shown.push(`${title}: ${body}`);
    }
  }
  let tick;
  const before = globalThis.setInterval;
  Object.assign(globalThis, {
    window: { Notification },
    Notification,
    isSecureContext: true,
    setInterval: (f) => (tick = f),
  });
  t.after(() => {
    globalThis.setInterval = before;
    for (const k of ['window', 'Notification', 'isSecureContext']) delete globalThis[k];
  });

  const old = { id: 'old', kind: 'approval', title: 'Savings', text: 'old', path: '' };
  let news = { a: [old] };
  const alerts = browserAlerts({ store, installed: false, look: async () => news });
  await tick();
  assert.equal(alerts.on(), false, 'off until somebody switches it on');

  await alerts.turn(true);
  assert.deepEqual(shown, [], 'nothing old is announced');
  news = { a: [old, { ...old, id: 'new', text: 'new' }, { ...old, id: 'x', kind: 'done', text: 'done' }] };
  alerts.choose('done', false);
  await tick();
  await tick();
  assert.deepEqual(shown, ['Savings: new']);

  // Of a safe that was just added only what waits is announced, and one that cannot be read silences no other and is not announced again.
  const { a } = news;
  news = {
    a: null,
    b: [
      { ...old, id: 'b1', text: 'waits' },
      { ...old, id: 'b0', kind: 'found' },
    ],
  };
  await tick();
  news = { a, b: [...news.b, { ...old, id: 'b2', text: 'second safe' }] };
  await tick();
  assert.deepEqual(shown, ['Savings: new', 'Savings: waits', 'Savings: second safe']);

  await alerts.turn(false);
  news = { ...news, a: [...a, { ...old, id: 'later' }] };
  await tick();
  assert.equal(shown.length, 3);
});
