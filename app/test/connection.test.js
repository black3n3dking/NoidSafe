// A connection that is bad or not ready: how long we wait, and what counts as "nobody answers".
import test from 'node:test';
import assert from 'node:assert/strict';
import { Network, nodeTransport, patient } from '../public/js/network.js';

const failing = (name) => {
  const asked = [];
  const fetcher = async () => {
    asked.push(name);
    throw Object.assign(new Error('no answer'), { name });
  };
  return { asked, ask: nodeTransport({ fetcher }) };
};

test('a connection that fails at once gets a second try, one that never answered does not', async () => {
  const idle = failing('TypeError');
  await assert.rejects(idle.ask('getContractProtocol'), (e) => e.offline);
  assert.equal(idle.asked.length, 2);

  const slow = failing('TimeoutError');
  await assert.rejects(slow.ask('getContractProtocol'), (e) => e.offline);
  assert.equal(slow.asked.length, 1);
});

test('a node that is asked too much counts as busy, so the question is asked again and nobody sees it', async () => {
  let asked = 0;
  const fetcher = async () => ({
    status: 200,
    json: async () => [
      ++asked < 3 ? { error: 'The network said: Rate limit exceeded; retry shortly' } : { result: { tip_height: 7 } },
    ],
  });
  const ask = patient(nodeTransport({ fetcher }), { sleep: async () => {} });
  assert.equal((await ask('getContractProtocol')).tip_height, 7);
  assert.equal(asked, 3);
});

test('a node that is still catching up counts as no answer, so what was saved stays on the screen', async () => {
  const net = new Network(async () => ({ abi_version: 3, runtime_available: false, tip_height: 5 }));
  await assert.rejects(net.height(), (e) => e.offline && /catching up/.test(e.message));
});

test('a block number that does not fit is never taken for a missing connection', async () => {
  const net = new Network(async () => ({ abi_version: 3, runtime_available: true, tip_height: 5 }), {
    checkHeight: async () => {
      throw new Error('wrong height');
    },
  });
  await assert.rejects(net.height(), (e) => !e.offline && e.message === 'wrong height');
});
