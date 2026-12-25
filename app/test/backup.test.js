// The Android app's two ways to the blockchain: our server first, and Parano1d nodes when it is not there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGateway } from '../public/js/gateway.js';
import { withBackup } from '../public/js/network.js';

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
    seen.push(url);
    if (url.includes('one')) throw new Error('No answer.');
    const { method } = JSON.parse(init.body);
    return { text: async () => JSON.stringify({ result: method }) };
  };
  const { call } = createGateway({ nodeUrls: ['https://one.example', 'https://two.example'], shared: false, fetcher });
  assert.deepEqual(await call({ method: 'getSlot', params: [1] }), { result: 'paranoid_getSlot' });
  assert.deepEqual(seen, ['https://one.example', 'https://two.example']);
  assert.ok((await call({ method: 'walletSend', params: [] })).error);
  assert.equal(seen.length, 2);
});
