// Attacks on the money: a thief with a stolen key, altered and replayed payments, and thousands of hostile calls. Every rule is
// answered twice: by NoidSafe's own engine and by Parano1d's official code (inside core.wasm). They must always agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { available, createChain } from './chain.js';
import { loadCore } from '../public/js/signer.js';
import { applyCall, encodeOpening, toHex } from '../public/js/contract.js';
import { encodeAddress } from '../public/js/address.js';
import { DAY_BLOCKS, NO_CAP, NOID, buildSafe, resetOf, resetSlots, withState } from '../public/js/safe.js';

const core = await loadCore(readFileSync(new URL('../public/core.wasm', import.meta.url)));

const ANCHOR = '11'.repeat(32);
const someone = () => encodeAddress(new Uint8Array(randomBytes(32)));

// Repeatable chance: SEED=7 node --test runs the same attack again.
const seed0 = Number(process.env.SEED ?? 1);
let seed = seed0;

const chance = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const ROUNDS = Number(process.env.ROUNDS ?? 24); // more for a longer attack

const upTo = (n) => Math.floor(chance() * n);
const pick = (list) => list[upTo(list.length)];

/** The same call, judged by the official code. Returns what it would do, or null when refused. */
function official(d, c) {
  const request = {
    kind: 'call',
    opening: toHex(encodeOpening(d)),
    input: { slot: c.slot, creation_id: '7', amount: String(c.amount) },
    keep_slot: c.retainedSlot,
    terminal: c.terminal,
    payout: c.payout && { slot: c.payoutSlot, amount: String(c.payout.amount), address: c.payout.address },
    height: String(c.height),
    fee: String(c.fee),
    anchor: ANCHOR,
  };

  try {
    return core.describe(request);
  } catch {
    return null;
  }
}

function ours(d, c) {
  try {
    return applyCall(d, { ...c, creationId: 7 });
  } catch (e) {
    if (!e.code) throw e;
    return null;
  }
}

function family({
  guards = upTo(3),
  period = 50 + upTo(400),
  limit = NOID * (1 + upTo(50)),
  rules = pick([undefined, 2]),
} = {}) {
  const t = {
    beneficiary: someone(),
    recovery: someone(),
    signers: Array.from({ length: guards }, someone),
    start: 423_000,
    period,
    endHeight: 423_000 + period * 12,
    limit,
    maxFee: 100_000,
    ...(rules && { rules }),
  };

  return { t: { ...t, maxRequest: guards ? pick([NO_CAP, limit * 3]) : limit }, thief: someone() };
}

test('a thief with the stolen key of the person never gets more than the limit, whatever they try', () => {
  let tried = 0;
  let accepted = 0;
  let ended = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const { t, thief } = family();
    const safe = buildSafe(t);
    const first = safe.gates[0]?.address;

    let d = safe.definition;
    let amount = t.limit * 40;
    let height = t.start + 1;
    let slot = 5_000_000;
    let toThief = 0;
    let toGate = 0;
    let fees = 0;
    let asking = 0; // fees of requests, which the newer rules allow even when the limit is used up
    const windows = [];
    for (let i = 0; i < 70; i++) {
      height += pick([1, 1, 1, 2, 3, upTo(20), upTo(t.period), t.period]);

      const left = Number(d.state[0]);
      const reset = resetSlots(resetOf(d), height);

      const value = pick([
        left,
        left - 10_000,
        left + 1,
        t.limit,
        t.limit - 9_000,
        t.limit + 1,
        amount,
        amount - 100_000,
        amount - 200_000,
        1,
        upTo(t.limit) + 1,
        t.maxRequest === NO_CAP ? t.limit * 5 : t.maxRequest,
      ]);
      const c = {
        height,
        amount,
        fee: pick([0, 9_000, 100_000, 100_001, upTo(100_000)]),
        terminal: chance() < 0.08,
        slot,
        // Any slot, because the slot names the next reset: honest ones, early ones, very late ones.
        retainedSlot:
          pick([
            reset?.from,
            reset?.to,
            Math.floor(height / 4),
            Math.ceil((height + t.period) / 4) - 1,
            Math.ceil((height + t.period) / 4),
            9_000_000 + upTo(1000),
            upTo(2 ** 24),
          ]) ?? 8_000_000 + i,
        payoutSlot: 12_000_000 + i,
        payout:
          chance() < 0.1 || value < 1
            ? null
            : { address: pick([thief, thief, thief, first ?? thief, t.recovery, safe.address]), amount: value },
      };

      if (c.terminal) c.payout = null;
      tried++;

      const a = ours(d, c);
      const b = official(d, c);

      // The official code lets an heir collect exactly nothing. NoidSafe does not bother.
      if (b && !a && c.terminal && c.fee === amount && height >= t.endHeight) continue;
      assert.equal(
        a !== null,
        b !== null,
        `the two rule engines disagree (seed ${seed0}): ${JSON.stringify({ state: d.state, c })}`,
      );
      if (!a) continue;
      accepted++;
      if (height >= t.endHeight) {
        // over: only the person chosen for the rest, and only all of it
        assert.deepEqual([a.authority, a.closesTo, c.terminal], [t.recovery, t.recovery, true]);
        ended++;
        continue;
      }
      assert.ok(!c.terminal, 'nobody can close a safe before its end');
      assert.equal(a.authority, t.beneficiary);
      assert.equal(toHex(encodeOpening(a.successor)), b.successor_opening_hex, 'the rules must live on unchanged');
      const paid = c.payout?.amount ?? 0;
      if (paid > t.limit) {
        assert.equal(c.payout.address, first, 'more than the limit may only go to the first guardian');
        toGate += paid;
      } else toThief += paid;
      fees += c.fee;
      const free = t.rules === 2 && paid > t.limit;
      if (free) asking += c.fee;
      windows.push({ height, out: free ? 0 : (paid > t.limit ? 0 : paid) + c.fee });
      if (t.rules === 2)
        assert.ok(
          Number(d.state[1]) === Number(a.successor.state[1]) ||
            Number(a.successor.state[1]) <= height + t.period + Math.max(t.period, 30 * DAY_BLOCKS),
          'nobody can put the next reset out of reach',
        );
      amount = a.retained;
      d = a.successor;
      slot = c.retainedSlot;
      assert.ok(amount >= t.maxFee, 'a safe is never empty before its end');
    }
    // Between two resets there is always at least one full period, so a period touches at most two allowances.
    for (const w of windows)
      assert.ok(
        windows.filter((x) => x.height >= w.height && x.height < w.height + t.period).reduce((n, x) => n + x.out, 0) <=
          2 * t.limit,
        'limit broken within one period',
      );
    assert.ok(
      toThief + fees - asking <= t.limit * (1 + Math.ceil((height - t.start) / t.period)),
      'limit broken over the whole time',
    );
    assert.equal(amount + toThief + toGate + fees, t.limit * 40, 'every coin is accounted for');
  }
  console.log(`${tried} hostile calls, ${accepted} of them allowed by the rules, both engines always agreed`);
  assert.ok(accepted > ROUNDS * 8 && ended > 0);
});

test('guardians can release money although the limit is used up, and nobody can freeze a safe', () => {
  for (let i = 0; i < ROUNDS * 4; i++) {
    const { t, thief } = family({ guards: 1 + upTo(3), rules: 2, period: DAY_BLOCKS * (1 + upTo(40)) });
    const { definition, gates } = buildSafe(t);
    const both = (d, c) => {
      const a = ours(d, c);
      assert.equal(a !== null, official(d, c) !== null);
      return a;
    };
    const call = { height: t.start + 9, amount: t.limit * 50, fee: 9_000, terminal: false, slot: 5, payoutSlot: 9 };
    const request = { ...call, retainedSlot: 7, payout: { address: gates[0].address, amount: t.limit + 1 } };

    // Nothing left of the limit, or less than a fee.
    for (const left of [0, 1, 8_999]) {
      const d = withState(definition, [left, t.start + t.period]);
      assert.equal(both(d, request).successor.state[0], '0');
      assert.equal(both(d, { ...request, payout: { address: thief, amount: t.limit + 1 } }), null, 'only the guardian');
      assert.equal(both(d, { ...request, payout: { address: thief, amount: 1 } }), null, 'the limit still counts');
      assert.equal(both(d, { ...request, payout: null }), null, 'and so do fees without a request');
    }

    // The last block of a period, the first of the next one, and the latest reset that anybody can name.
    const spent = withState(definition, [0, t.start + t.period]);
    const height = t.start + t.period + 1;
    const from = Math.ceil((height + t.period) / 4);
    const to = Math.floor((height + t.period + Math.max(t.period, 30 * DAY_BLOCKS)) / 4);
    const pay = { ...call, height, payout: { address: thief, amount: 1 } };
    assert.equal(both(spent, { ...pay, height: height - 1, retainedSlot: from }), null);
    for (const slot of [from, to])
      assert.equal(both(spent, { ...pay, retainedSlot: slot }).successor.state[1], `${slot * 4}`);
    for (const slot of [0, from - 1, to + 1, 2 ** 24 - 1])
      assert.equal(both(spent, { ...pay, retainedSlot: slot }), null);

    // The end does not depend on any of it.
    const end = { ...call, height: t.endHeight + upTo(1e6), terminal: true, retainedSlot: upTo(2 ** 24), payout: null };
    for (const state of [
      [0, 0],
      [0, 2 ** 26],
      [t.limit, 1],
    ])
      assert.equal(both(withState(definition, state), end).closesTo, t.recovery);
  }
});

test('money waiting for a guardian can only go forward to the person, or back to the family at the end', () => {
  for (let i = 0; i < ROUNDS * 8; i++) {
    const { t, thief } = family({ guards: 1 + upTo(3) });
    const safe = buildSafe(t);
    const k = upTo(safe.gates.length);
    const g = safe.gates[k].definition;

    const c = {
      height: pick([t.start + 5, t.endHeight - 1, t.endHeight, t.endHeight + 9]),
      amount: 5 * NOID,
      fee: pick([0, 9_000, 100_000, 100_001]),
      terminal: chance() < 0.6,
      slot: 5,
      retainedSlot: 6 + upTo(1e6),
      payoutSlot: 9,
    };

    c.payout =
      c.terminal || chance() < 0.3
        ? null
        : { address: pick([thief, t.beneficiary, t.recovery]), amount: 1 + upTo(4 * NOID) };

    const a = ours(g, c);
    const b = official(g, c);

    assert.equal(a !== null, b !== null, JSON.stringify(c));
    if (!a) continue;
    const early = c.height < t.endHeight;
    assert.ok(c.terminal);
    assert.equal(a.authority, early ? t.signers[k] : t.recovery);
    assert.equal(a.closesTo, early ? (safe.gates[k + 1]?.address ?? t.beneficiary) : t.recovery);
    assert.equal(b.outputs[0].address, a.closesTo);
  }
});

test(
  'one stolen account opens nothing else: another family, another role, an altered or repeated payment',
  { skip: !available && 'build core first' },
  async (t) => {
    const chain = createChain({ height: 423_100 });
    t.after(() => chain.close());

    const person = async () => {
      const c = await loadCore(readFileSync(new URL('../public/core.wasm', import.meta.url)));
      c.open(new Uint8Array(randomBytes(32)));
      return { core: c, address: c.address(0) };
    };

    const [thief, childB, aunt] = await Promise.all([person(), person(), person()]);

    const terms = (who) => ({
      beneficiary: who,
      recovery: aunt.address,
      signers: [aunt.address],
      start: 423_000,
      period: 2880,
      endHeight: 900_000,
      limit: 10 * NOID,
      maxFee: 100_000,
      maxRequest: NO_CAP,
    });

    const A = buildSafe(terms(thief.address));
    const B = buildSafe(terms(childB.address));

    const anchor = await call(chain, 'getEpochAnchor');

    const put = (address, amount) => {
      chain.give(address, amount);
      return [...chain.coins.values()].find((c) => c.owner === address && c.value === amount);
    };

    const mine = put(A.address, 500 * NOID);
    const theirs = put(B.address, 700 * NOID);
    const gate = put(B.gates[0].address, 50 * NOID);

    const spend = (safe, coin, over = {}) => ({
      kind: 'call',
      opening: toHex(encodeOpening(safe.definition)),
      input: { slot: coin.slot_index, creation_id: coin.creation_id, amount: String(coin.value) },
      keep_slot: Math.ceil(425_880 / 4) + 3,
      payout: { slot: 12_345_678, amount: String(5 * NOID), address: thief.address },
      terminal: false,
      height: '423101',
      fee: '10000',
      anchor,
      ...over,
    });
    const sign = (who, request, txid = who.core.describe(request).txid) =>
      who.core.finish(who.core.proveHere(who.core.begin(0, txid, request)));

    const hex = (b) => Buffer.from(b).toString('hex');

    // The thief's own safe: within the limit it works, because the key is real. Everything else must fail.
    const good = sign(thief, spend(A, mine));
    assert.ok(!(await chain.verify(423_101, hex(good))).error);
    assert.throws(() =>
      sign(thief, spend(A, mine, { payout: { slot: 12_345_678, amount: String(11 * NOID), address: thief.address } })),
    );
    assert.throws(() => sign(thief, spend(B, theirs)), /not allowed to sign/);
    assert.throws(
      () =>
        sign(thief, {
          ...spend(B, gate),
          opening: toHex(encodeOpening(B.gates[0].definition)),
          payout: null,
          terminal: true,
        }),
      /not allowed to sign/,
    );
    assert.throws(
      () =>
        sign(thief, {
          kind: 'pay',
          from: childB.address,
          inputs: [{ slot: 1, creation_id: '1', amount: '2000000' }],
          outputs: [{ slot: 2, amount: '1990000', address: thief.address }],
          fee: '10000',
          anchor,
        }),
      /not allowed to sign/,
    );
    assert.throws(() => thief.core.begin(0, 'ab'.repeat(32), spend(A, mine)), /has changed/); // signs only what was shown

    // A modified app can skip every check above, so go straight at the network: change a real, signed payment.
    const raw = Buffer.from(good);
    const openA = Buffer.from(encodeOpening(A.definition));
    const openB = Buffer.from(encodeOpening(B.definition));
    const at = raw.indexOf(openA);

    assert.ok(at >= 0);
    const swapped = Buffer.from(raw);
    openB.copy(swapped, at);
    assert.ok((await chain.verify(423_101, hex(swapped))).error, 'another safe’s rules under a stolen signature');
    let refused = 0;
    let same = 0;

    const honest = await chain.verify(423_101, hex(good));
    const spots = [...Array.from({ length: 700 }, (_, i) => i), ...Array.from({ length: 300 }, () => upTo(raw.length))];

    for (const i of spots) {
      if (i >= raw.length) continue;
      const bad = Buffer.from(raw);
      bad[i] ^= 1 << upTo(8);
      const r = await chain.verify(423_101, hex(bad));
      if (r.error) refused++;
      else {
        same++;
        assert.deepEqual(r, honest, `byte ${i} changed what the payment does`);
      }
    }
    console.log(`${refused} of ${refused + same} altered payments refused, ${same} changed nothing`);
    assert.equal(same, 0);

    // Repeating a payment: the coin is gone, so it cannot be paid twice.
    await call(chain, 'submitTxIntent', [hex(good)]);
    await chain.mine();
    assert.ok(chain.coins.get(12_345_678)?.owner === thief.address);
    await assert.rejects(call(chain, 'submitTxIntent', [hex(good)]));
    assert.equal(
      [...chain.coins.values()].find((c) => c.owner === B.address).value,
      700 * NOID,
      'the other family lost nothing',
    );
    assert.equal([...chain.coins.values()].find((c) => c.owner === B.gates[0].address).value, 50 * NOID);
  },
);

let chainUrl;

async function call(chain, method, params = []) {
  chainUrl ??= await new Promise((yes) =>
    chain.server.listen(0, '127.0.0.1', () => yes(`http://127.0.0.1:${chain.server.address().port}`)),
  );

  const a = JSON.parse(
    (
      await (
        await fetch(chainUrl, { method: 'POST', body: JSON.stringify({ id: 1, method: `paranoid_${method}`, params }) })
      ).text()
    ).replace(/"creation_id":\s*(\d+)/g, '"creation_id":"$1"'),
  );

  if (a.error) throw new Error(a.error.message);
  return a.result;
}
