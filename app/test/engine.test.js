// Compares the JavaScript engine with vectors produced by Parano1d's official Rust crates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyCall, contractAddress, encodeOpening, toHex } from '../public/js/contract.js';
import { decodeAddress, encodeAddress, isAddress } from '../public/js/address.js';
import {
  LAST_HEIGHT,
  RESET_WINDOW,
  allowance,
  buildSafe,
  checkTerms,
  resetOf,
  resetSlots,
  withState,
} from '../public/js/safe.js';

const vectors = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url)));
const built = vectors.cases.map((c) => buildSafe(c.terms));

test('safes and gates match the official Rust code exactly', () => {
  vectors.cases.forEach((c, i) => {
    const safe = built[i];
    assert.equal(toHex(encodeOpening(safe.definition)), c.opening);
    assert.equal(safe.address, c.address);
    assert.equal(safe.gates.length, c.gates.length);
    c.gates.forEach((g, k) => {
      assert.deepEqual(safe.gates[k].definition, g.definition.definition);
      assert.equal(toHex(encodeOpening(safe.gates[k].definition)), g.opening);
      assert.equal(safe.gates[k].address, g.address);
    });
  });
});

test('every call gives the same answer as the node rules', () => {
  let accepted = 0;
  vectors.calls.forEach((c, i) => {
    const d = withState(built[c.case].definition, c.state);
    let result = null;
    try {
      result = applyCall(d, c);
    } catch (e) {
      if (e.name !== 'Error' || !e.code) throw e;
    }
    assert.equal(result !== null, c.ok, `call ${i}: ${JSON.stringify(c)}`);
    if (!c.ok) return;
    accepted++;
    assert.equal(result.authority, c.authority);
    assert.equal(result.retained, c.output0.amount);
    if (c.terminal) assert.equal(result.closesTo, c.output0.owner);
    else {
      assert.deepEqual(result.successor.state, c.next);
      assert.equal(contractAddress(result.successor), c.output0.owner);
    }
  });
  assert.ok(accepted > 200);
});

test('addresses round-trip and typing mistakes are caught', () => {
  const a = vectors.cases[0].address;
  assert.equal(encodeAddress(decodeAddress(a)), a);
  for (let i = 2; i < a.length; i++)
    assert.equal(isAddress(a.slice(0, i) + (a[i] === 'q' ? 'p' : 'q') + a.slice(i + 1)), false);
  for (const bad of ['', 'o1', a.slice(0, -1), a.toUpperCase(), null]) assert.equal(isAddress(bad), false);
});

test('unsafe family terms are rejected', () => {
  const t = vectors.cases.find((c) => c.terms.signers.length && c.terms.recovery !== c.terms.beneficiary).terms;
  const bad = (change) => assert.throws(() => checkTerms({ ...t, ...change }), Error);
  bad({ signers: [] }); // no signers, yet larger requests
  checkTerms({ ...t, signers: [], maxRequest: t.limit }); // nobody can approve more
  checkTerms({ ...t, recovery: t.beneficiary }); // the spender gets what is left at the end
  bad({ endHeight: LAST_HEIGHT });
  bad({ signers: [t.beneficiary] });
  bad({ signers: [t.signers[0], t.signers[0]] });
  bad({ limit: t.maxFee });
  bad({ maxRequest: t.limit });
  bad({ endHeight: t.start });
  bad({ limit: 1.5 });
  bad({ period: 0 });
  bad({ rules: 1 });
  bad({ rules: 3 });
  bad({ beneficiary: 'o1wrong' });
});

test('the allowance resets once the period has passed', () => {
  const t = vectors.cases[0].terms;
  assert.deepEqual(allowance(t, ['5', '500000'], 499999), { available: 5, resetsAt: 500000 });
  assert.deepEqual(allowance(t, ['5', '500000'], 500000), { available: t.limit, resetsAt: null });
  const newer = { ...t, rules: 2 };
  assert.deepEqual(allowance(newer, ['5', '500000'], 500000), { available: 5, resetsAt: 500001 });
  assert.deepEqual(allowance(newer, ['5', '500000'], 500001), { available: t.limit, resetsAt: null });
});

for (const rules of [undefined, 2])
  test(`a signed payment that starts a new period stays valid for the whole window (rules ${rules ?? 1})`, () => {
    const n = vectors.cases.findIndex((c) => c.terms.signers.length && c.terms.rules === rules);
    const { terms } = vectors.cases[n];
    const d = withState(built[n].definition, ['5', String(terms.start + 10)]);
    const signedAt = terms.start + 20;
    const slots = resetSlots(resetOf(d), signedAt);

    const pay = {
      amount: terms.limit * 9,
      fee: 9_000,
      payout: { address: terms.recovery, amount: 1_000_000 },
      retainedSlot: slots.from,
    };

    const first = applyCall(d, { ...pay, height: signedAt }).successor.state;
    assert.deepEqual(first, [String(terms.limit - 1_009_000), String(slots.from * 4)]);
    for (let k = 1; k <= RESET_WINDOW; k++)
      assert.deepEqual(applyCall(d, { ...pay, height: signedAt + k }).successor.state, first);
    assert.throws(() => applyCall(d, { ...pay, height: signedAt + RESET_WINDOW + 1 }));
    assert.throws(() =>
      applyCall(d, { ...pay, height: signedAt, retainedSlot: Math.floor((signedAt + terms.period - 1) / 4) }),
    ); // never an earlier reset
    assert.equal(resetSlots(resetOf(withState(d, ['5', String(signedAt + 1)])), signedAt), null);
    assert.equal(resetSlots(resetOf(withState(d, ['5', String(signedAt)])), signedAt) === null, rules === 2);
    assert.equal(resetOf(built[n].gates[0].definition), null);
    // The official rules agree: pages in the vectors that start a period outlive their first block.
    assert.ok(
      vectors.calls.some((c) => c.ok && !c.terminal && c.height >= Number(c.state[1]) && c.stays >= RESET_WINDOW),
    );
  });

test('the limit still resets after decades, inside the slots the network has', () => {
  const start = 423_000;
  const period = 30 * 2880;
  const endHeight = start + Math.round(50 * 365.25 * 2880);
  const limit = 100_000_000;
  const t = vectors.cases[0].terms;

  const { definition } = buildSafe({
    ...t,
    signers: [],
    start,
    period,
    endHeight,
    limit,
    maxRequest: limit,
    maxFee: 100_000,
    rules: 2,
  });

  let state = definition.state;
  let resets = 0;
  for (let height = start + period + 1; height < endHeight; height += period + 60) {
    const slots = resetSlots(resetOf(withState(definition, state)), height);
    assert.ok(slots.from + 8 * 64 < 2 ** 24);
    state = applyCall(withState(definition, state), {
      height,
      amount: limit * 9,
      fee: 9_000,
      payout: { address: t.recovery, amount: limit - 9_000 },
      retainedSlot: slots.to,
    }).successor.state;
    assert.throws(() =>
      applyCall(withState(definition, state), {
        height: height + 30,
        amount: limit * 9,
        fee: 9_000,
        payout: { address: t.recovery, amount: 1 },
      }),
    ); // nothing more this month
    resets++;
  }
  assert.ok(resets > 600);
});
