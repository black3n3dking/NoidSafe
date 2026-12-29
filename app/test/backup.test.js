// The Android app's two ways to the blockchain: our server first, and Parano1d nodes when it is not there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGateway } from '../public/js/gateway.js';
import { lastResort, patient, withBackup } from '../public/js/network.js';

const offline = () => Object.assign(new Error('gone'), { offline: true });

test('nodes are only asked when the server cannot answer, and then lead for a minute', async () => {
  const asked = [];
  let time = 0;
  let up = true;

  const server = async (method) => {
    asked.push('server');
    if (!up) throw offline();
    if (method === 'history') throw Object.assign(new Error('not kept'), { code: 'unsupported' });
    if (method === 'refused') throw new Error('The network said: no');
    return 'from server';
  };
  const nodes = async () => {
    asked.push('nodes');
    return 'from nodes';
  };
  const ask = withBackup(server, nodes, { now: () => time });

  assert.equal(await ask('a'), 'from server');
  await assert.rejects(ask('history'), { code: 'unsupported' });
  await assert.rejects(ask('refused'), /no/);
  assert.deepEqual(asked, ['server', 'server', 'server'], 'an honest answer never goes to somebody else as well');

  up = false;
  asked.length = 0;
  assert.equal(await ask('a'), 'from nodes');
  assert.equal(await ask('a'), 'from nodes');
  assert.deepEqual(asked, ['server', 'nodes', 'nodes']);
  assert.ok(ask.resting());

  up = true;
  time = 60_001;
  assert.equal(await ask('a'), 'from server');
  assert.ok(!ask.resting());
});

test('a busy or silent server is replaced too', async () => {
  const nodes = async () => 'from nodes';
  const busy = withBackup(async () => Promise.reject(Object.assign(new Error('wait'), { busy: true })), nodes);
  assert.equal(await busy('a'), 'from nodes');
  assert.equal(await withBackup(() => new Promise(() => {}), nodes, { wait: 20 })('a'), 'from nodes');
});

test('a phone asks the next node when one is gone, and only what NoidSafe needs', async () => {
  const seen = [];
  const fetcher = async (url, init) => {
    const { method } = JSON.parse(init.body);
    if (!method.endsWith('getContractProtocol')) seen.push(url); // that one only compares the nodes
    if (url.includes('one')) throw new Error('No answer.');
    return { text: async () => JSON.stringify({ result: method }) };
  };
  const { call } = createGateway({ nodeUrls: ['https://one.example', 'https://two.example'], shared: false, fetcher });
  assert.deepEqual(await call({ method: 'getSlot', params: [1] }), { result: 'paranoid_getSlot' });
  assert.deepEqual(seen, ['https://one.example', 'https://two.example']);
  assert.ok((await call({ method: 'walletSend', params: [] })).error);
  assert.equal(seen.length, 2);
});

/** Two nodes: `one` keeps up with the network, `two` stopped long ago but still answers. */
function twoNodes({ height = 430_677, stopped = 430_365 } = {}) {
  const state = { oneFails: false, height, stopped, asked: [], sent: [] };
  const fetcher = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    const one = url.includes('one');
    const name = method.replace('paranoid_', '');
    state.asked.push(`${one ? 'one' : 'two'} ${name}`);
    if (one && state.oneFails) throw new Error('No answer.');
    const result = {
      getContractProtocol: { tip_height: one ? state.height : state.stopped },
      getTx: one ? { tx_hash: params[0], height: 430_660 } : null,
      submitTxIntent: 'txid',
    }[name];
    if (name === 'submitTxIntent') state.sent.push(one ? 'one' : 'two');
    return { text: async () => JSON.stringify({ result }) };
  };
  const make = (more) =>
    createGateway({ nodeUrls: ['https://one.example', 'https://two.example'], shared: false, fetcher, ...more });
  return { state, make };
}

test('a node that stopped following the network is not believed, also after the good one was gone for a moment', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26, 16, 40) });
  const { state, make } = twoNodes();
  const memory = { best: 0, price: null, triedAt: 0, gotAt: 0 };
  const ask = (method, params = []) => make({ memory }).call({ method, params }); // like Cloudflare: a new one for each request

  assert.equal((await ask('getTx', ['a'])).result.height, 430_660);
  state.oneFails = true;
  assert.equal((await ask('getTx', ['a'])).code, 'offline', 'no answer is better than an old one');
  state.oneFails = false;
  for (let i = 0; i < 3; i++) assert.equal((await ask('getTx', ['a'])).result?.height, 430_660);

  // Only the good one is handed a payment.
  assert.equal((await ask('submitTxIntent', ['00'])).result, 'txid');
  assert.deepEqual(state.sent, ['one']);

  // Once it has caught up, it helps again, and both are handed a payment.
  state.stopped = state.height;
  t.mock.timers.tick(20_000);
  state.oneFails = true;
  assert.equal((await ask('getTx', ['a'])).result, null);
  state.oneFails = false;
  t.mock.timers.tick(20_000);
  await ask('submitTxIntent', ['00']);
  assert.deepEqual(state.sent.slice(1).sort(), ['one', 'two']);
});

test('the good node is found although the first question of all meets the one that stopped', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26, 16, 40) });
  const { make } = twoNodes();
  const { call } = make({ memory: { best: 1, price: null, triedAt: 0, gotAt: 0 } });
  assert.equal((await call({ method: 'getContractProtocol', params: [] })).result.tip_height, 430_677);
});

test('a connection that was closed while idle is opened again, also with a single node', async () => {
  let tries = 0;
  const fetcher = async () => {
    if (++tries === 1) throw new Error('socket closed');
    return { text: async () => '{"result":5}' };
  };
  const { call } = createGateway({ nodeUrls: ['http://node'], shared: false, fetcher });
  assert.deepEqual(await call({ method: 'getSlot', params: [1] }), { result: 5 });
  assert.equal(tries, 2);
});

test('a node that stopped days or months ago is not believed again', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26, 16, 40) });
  for (const stopped of [430_677 - 9_000, 200_000, 0]) {
    const { state, make } = twoNodes({ stopped });
    const memory = { best: 1, price: null, triedAt: 0, gotAt: 0 };
    assert.equal((await make({ memory }).call({ method: 'getTx', params: ['a'] })).result?.height, 430_660);
    assert.ok(!state.asked.includes('two getTx'));
  }
});

test('a node cannot push the others aside with a height that is not possible yet', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26, 16, 40) });
  const { make } = twoNodes({ stopped: 900_000 });
  assert.equal((await make().call({ method: 'getTx', params: ['a'] })).result.height, 430_660);
});

const TIP = 'getContractProtocol';

/** A phone whose servers, node and clock the test controls. */
function outage(options = {}) {
  const s = { time: 1, up: true, ready: false, online: true, useless: false, did: [], asked: [] };
  const answer = (who, can) => async () => {
    s.asked.push(who);
    if (!can()) throw offline();
    return who;
  };
  s.ask = lastResort(
    answer('others', () => s.up),
    {
      own: answer('own', () => s.ready),
      start: () => s.did.push('start'),
      stop: () => s.did.push('stop'),
      useless: async (time) => s.useless && time > 180_000,
      online: () => s.online,
      now: () => s.time,
      ...options,
    },
  );
  /** Asks every ten seconds for so long, as the page does. */
  s.pass = async (seconds) => {
    for (let i = 0; i < seconds; i += 10) {
      s.time += 10_000;
      await s.ask(TIP).catch(() => {});
    }
  };
  return s;
}

test('the node on the phone starts only after nobody has answered for a minute, and sleeps again afterwards', async () => {
  const s = outage();
  await s.pass(600);
  assert.ok(!s.asked.includes('own'), 'it is never asked while others answer');

  s.up = false;
  await s.pass(50);
  assert.deepEqual(s.did, [], 'a short break does not wake it');
  await s.pass(30);
  assert.deepEqual(s.did, ['start']);
  await assert.rejects(s.ask(TIP), { offline: true });

  s.ready = true;
  assert.equal(await s.ask(TIP), 'own');
  await s.pass(300);
  assert.equal(await s.ask(TIP), 'own');

  s.up = true;
  await s.pass(80);
  assert.deepEqual(s.did, ['start', 'stop']);
  assert.equal(await s.ask(TIP), 'others');
  assert.ok(!s.ask.down());
});

test('the minute counts from the first question that nobody answered, also when servers are silent', async () => {
  let time = 1;
  const did = [];
  const silent = async () => {
    time += 31_000;
    throw offline();
  };
  const ask = lastResort(silent, { own: silent, start: () => did.push('start'), now: () => time });
  await assert.rejects(ask(TIP));
  assert.deepEqual(did, []);
  await assert.rejects(ask(TIP));
  assert.deepEqual(did, ['start']);
});

test('a phone that cannot run a node goes back to waiting at once', async () => {
  const s = outage({ useless: async () => true });
  s.up = false;
  await s.pass(80);
  assert.deepEqual(s.did, ['start', 'stop']);
  assert.ok(!s.ask.started());
  assert.ok(s.ask.down());
});

test('a price from elsewhere does not hide that nobody knows the blockchain', async () => {
  let time = 1;
  const others = async (method) => (method === 'price' ? 1 : Promise.reject(offline()));
  const ask = lastResort(others, { now: () => time });
  for (let i = 0; i < 8; i++) {
    time += 10_000;
    await ask(TIP).catch(() => {});
    await ask('price');
  }
  assert.ok(ask.down());
});

test('without internet the node on the phone is left asleep, and one that finds nobody goes back to sleep', async () => {
  const s = outage();
  s.up = s.online = false;
  await s.pass(600);
  assert.deepEqual(s.did, []);
  assert.ok(!s.ask.down());

  s.online = s.useless = true;
  await s.pass(100);
  assert.deepEqual(s.did, ['start']);
  await s.pass(200);
  assert.deepEqual(s.did, ['start', 'stop']);
  await s.pass(60);
  assert.deepEqual(s.did, ['start', 'stop'], 'it rests before the next try');
  await s.pass(80);
  assert.deepEqual(s.did, ['start', 'stop', 'start']);
});

test('one failure after a long pause, and an honest refusal, wake nobody', async () => {
  const s = outage();
  s.up = false;
  await s.pass(10);
  s.time += 3_600_000;
  await s.pass(10);
  assert.deepEqual(s.did, []);

  const refused = lastResort(async () => Promise.reject(new Error('The network said: no')), { patience: 0 });
  await assert.rejects(refused(TIP), /no/);
  assert.ok(!refused.down());
});

test('an app without a node only knows that everybody is gone', async () => {
  const s = outage({ own: null });
  s.up = false;
  await s.pass(100);
  assert.ok(s.ask.down());
  assert.deepEqual(s.did, []);
  s.up = true;
  await s.pass(10);
  assert.ok(!s.ask.down());
});

/** A node that takes a few questions in one moment and refuses the rest, as the public ones do. */
function touchy(burst, perSecond) {
  let left = burst;
  let at = Date.now();
  const seen = { asked: 0, refused: 0, most: 0, now: 0 };
  const fetcher = async (url, init) => {
    const { id, method } = JSON.parse(init.body);
    seen.asked++;
    seen.most = Math.max(seen.most, ++seen.now);
    await new Promise((r) => setTimeout(r, 40));
    seen.now--;
    left = Math.min(burst, left + ((Date.now() - at) / 1000) * perSecond);
    at = Date.now();
    const ok = --left >= 0;
    if (!ok) seen.refused++;
    const error = { code: -32029, message: 'Rate limit exceeded; retry shortly' };
    return { text: async () => JSON.stringify(ok ? { id, result: method } : { id, error }) };
  };
  return { fetcher, seen };
}

test('a page full of questions is spread out, so that a touchy node answers all of them', async () => {
  const { fetcher, seen } = touchy(26, 12);
  const { call } = createGateway({ nodeUrls: ['https://one.example', 'https://two.example'], shared: false, fetcher });
  const answers = await Promise.all(
    Array.from({ length: 60 }, (_, i) => call({ method: 'getSlotsByOwner', params: [`${i}`] })),
  );
  assert.deepEqual(
    answers.filter((a) => a.error),
    [],
  );
  assert.ok(seen.most <= 6 + 2, `${seen.most} at once`);
});

test('when everybody refuses for a while, the app waits and asks again instead of telling the person', async () => {
  let refusals = 3;
  const slept = [];
  const ask = patient(
    async () => {
      if (refusals-- > 0) throw Object.assign(new Error('The network is busy.'), { busy: true });
      return 'done';
    },
    { sleep: async (ms) => slept.push(ms) },
  );
  assert.equal(await ask('getSlotsByOwner'), 'done');
  assert.equal(slept.length, 3);

  const no = patient(async () => Promise.reject(new Error('The network said: no')), {
    sleep: async () => slept.push(0),
  });
  await assert.rejects(no('submitTxIntent'), /no/);
  assert.equal(slept.length, 3, 'an honest refusal is told at once');
});
