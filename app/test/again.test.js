// Trying again: until it works, never for a reason that another try cannot change, and never for a payment that is already signed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepTrying, worthAgain } from '../public/js/again.js';

const no = (more, text = 'gone') => Object.assign(new Error(text), more);
const pause = async () => {};

test('it goes on until the network is back, however long that takes', async () => {
  let asked = 0;
  let told = 0;
  const work = async () => {
    if (++asked < 200) throw no(asked % 2 ? { offline: true } : { busy: true });
    return 'done';
  };
  assert.equal(await keepTrying(work, { pause, waiting: () => told++ }), 'done');
  assert.deepEqual([asked, told], [200, 199]);
});

test('a refusal is told at once, and a signed payment is not started again', async () => {
  for (const e of [no({}, 'Enter an amount'), no({ offline: true, signed: true }), no({ busy: true, signed: true })]) {
    let asked = 0;
    await assert.rejects(
      keepTrying(async () => (asked++, Promise.reject(e)), { pause }),
      (x) => x === e,
    );
    assert.equal(asked, 1);
    assert.ok(!worthAgain(e));
  }
});

test('it stops, and does nothing more, once the person has closed the window', async () => {
  let open = true;
  let asked = 0;
  const work = async () => (asked++, Promise.reject(no({ offline: true })));
  await assert.rejects(keepTrying(work, { here: () => open, pause: async () => (open = asked < 3) }), { quiet: true });
  assert.equal(asked, 3);
});

test('the internet coming back ends the pause at once', async (t) => {
  const heard = new EventTarget();
  globalThis.addEventListener = heard.addEventListener.bind(heard);
  globalThis.removeEventListener = heard.removeEventListener.bind(heard);
  t.after(() => {
    delete globalThis.addEventListener;
    delete globalThis.removeEventListener;
  });
  let asked = 0;
  const from = Date.now();
  const work = async () => {
    if (++asked === 1) throw no({ offline: true });
    return Date.now() - from;
  };
  const waiting = () => setTimeout(() => heard.dispatchEvent(new Event('online')), 50);
  assert.ok((await keepTrying(work, { waiting })) < 700);
});
