// Deposits that follow each other, so that adding money to a safe never raises what can be spent at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCall, contractAddress } from '../public/js/contract.js';
import { encodeAddress } from '../public/js/address.js';
import { DAY_BLOCKS, NO_CAP, NOID, buildSafe } from '../public/js/safe.js';
import {
  leastDeposit,
  nextTurn,
  turnAddress,
  turnAt,
  turnDefinition,
  turnOf,
  turnState,
  turnsFor,
  turnsIn,
  turnsToLook,
} from '../public/js/turns.js';

const who = (n) => encodeAddress(new Uint8Array(32).fill(n));
const START = 430_000;
const MONTH = 30 * DAY_BLOCKS;
const terms = {
  rules: 2,
  beneficiary: who(1),
  recovery: who(2),
  signers: [who(3)],
  start: START,
  period: MONTH,
  endHeight: START + 12 * MONTH,
  limit: 1000 * NOID,
  maxFee: NOID / 10,
  maxRequest: NO_CAP,
};
const FEE = 9_700;

/** Tries to spend from a coin, as the network would check it. */
function spend(coin, height, amount, to = who(9)) {
  const period = coin.definition.program.find((s) => s.opcode === 'add' && s.left === 'height');
  const r = applyCall(coin.definition, {
    height,
    amount: coin.amount,
    fee: FEE,
    terminal: false,
    payout: { address: to, amount },
    creationId: 1n,
    slot: 5,
    retainedSlot: Math.ceil((height + Number(period.immediate) + 20) / 4),
  });
  return { definition: r.successor, amount: r.retained };
}
const coinAt = (turn, amount, t = terms) => ({ definition: turnDefinition(t, turn), amount });

test('the network lets nobody spend from a deposit before its turn, and one full limit in it', () => {
  for (const rules of [2, undefined]) {
    const t = { ...terms, rules };
    if (!rules) delete t.rules;
    const coin = coinAt(3, 3000 * NOID, t);
    const begins = START + 3 * MONTH;
    for (const height of [START + 1, START + MONTH, begins - 1])
      for (const amount of [1, NOID, 999 * NOID])
        assert.throws(() => spend(coin, height, amount), `rules ${rules}, block ${height}, ${amount}`);

    const after = spend(coin, begins + 2, 999 * NOID);
    assert.throws(() => spend(after, begins + 10, 2 * NOID), 'the limit is used up');
    assert.ok(spend(after, begins + 2 + MONTH + 30, 999 * NOID));
  }
});

test('guardians can still release more at any time, and only through their own contract', () => {
  const coin = coinAt(5, 3000 * NOID);
  const [gate] = buildSafe(terms).gates;
  assert.ok(spend(coin, START + 10, 2500 * NOID, gate.address));
  assert.throws(() => spend(coin, START + 10, 2500 * NOID));
});

test('a turn can be told from its address, and the first one is the safe itself', () => {
  assert.equal(turnAddress(terms, 0), buildSafe(terms).address);
  for (const turn of [0, 1, 7, 11]) assert.equal(turnOf(terms, turnState(terms, turn)), turn);
  assert.equal(turnOf(terms, ['0', String(START + MONTH + 1)]), null);
  assert.equal(turnOf(terms, ['5', String(START + MONTH)]), null);
  assert.equal(turnsIn(terms), 12);
  assert.equal(turnAt(terms, START - 5), 0);
  assert.equal(turnAt(terms, START + 2 * MONTH), 2);
});

test('deposits queue up, whatever their size', () => {
  const next = (coins, height = START + 10, amount) => nextTurn(terms, { coins, height, amount });
  assert.deepEqual(next([]), { turn: 0, turns: 1, late: 0 });
  assert.equal(next([coinAt(0, 3000 * NOID)]).turn, 3);
  assert.equal(next([coinAt(0, 3000 * NOID), coinAt(3, 2000 * NOID)]).turn, 5);
  assert.equal(next([coinAt(0, 2500 * NOID)]).turn, 3, 'the rest of a limit has a turn too');
  assert.equal(turnsFor(terms, leastDeposit(terms)), 1);
  assert.equal(turnsFor(terms, 3000 * NOID), 3);
});

test('money that comes late starts at once, and what is too late for the end is said', () => {
  assert.equal(nextTurn(terms, { height: START + 5 * MONTH + 100 }).turn, 5);
  const much = nextTurn(terms, { height: START + 10 * MONTH + 5, amount: 5000 * NOID });
  assert.equal(much.turn, 10);
  assert.equal(much.turns, 2);
  assert.equal(much.late, 3000 * NOID - NOID / 10);
});

test('somebody who spends a little late does not push the next deposit back', () => {
  let coin = coinAt(0, 3000 * NOID);
  coin = spend(coin, START + 100, 900 * NOID);
  coin = spend(coin, START + MONTH + 200, 900 * NOID);
  assert.equal(nextTurn(terms, { coins: [coin], height: START + MONTH + 300 }).turn, 4);
  // This device only knows what it paid in, because the payments were made on another one.
  assert.equal(nextTurn(terms, { noted: [{ amount: 3000 * NOID }], height: START + MONTH + 300 }).turn, 3);
});

test('specks from strangers take no turn, and a gap is used first', () => {
  const speck = coinAt(4, NOID);
  assert.equal(nextTurn(terms, { coins: [coinAt(0, 2000 * NOID), speck], height: START + 5 }).turn, 2);
  const far = coinAt(9, 1000 * NOID);
  const height = START + 5;
  assert.equal(nextTurn(terms, { coins: [coinAt(0, 2000 * NOID), far], height, amount: 3000 * NOID }).turn, 2);
  assert.equal(nextTurn(terms, { coins: [coinAt(0, 2000 * NOID), far], height, amount: 9000 * NOID }).turn, 10);
});

test('whoever spends all they can never gets more than the plan allows', () => {
  let seed = 11;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;

  for (let round = 0; round < 40; round++) {
    let coins = [];
    let spent = 0;
    let height = START + 1;
    const deposits = [];
    while (height < terms.endHeight - 1) {
      if (random() < 0.12) {
        const amount = Math.round((1 + random() * 3) * 1000) * NOID + NOID / 10;
        const { turn, turns } = nextTurn(terms, { coins, height, amount });
        if (turns) coins.push(coinAt(turn, amount));
        deposits.push([height, turn]);
      }
      coins = coins.map((coin) => {
        for (const amount of [999 * NOID, 400 * NOID, 50 * NOID])
          try {
            const next = spend(coin, height, amount);
            spent += amount;
            return next;
          } catch {
            /* not allowed now */
          }
        return coin;
      });
      const allowed = (turnAt(terms, height) + 1) * terms.limit;
      // A quarter of a period of tolerance can bring one limit forward, never more.
      assert.ok(spent <= allowed + terms.limit, `${spent / NOID} by ${height}, ${JSON.stringify(deposits)}`);
      height += Math.round(random() * 4 * DAY_BLOCKS) + 1;
    }
  }
});

test('every turn is looked at sooner or later, and the next ones every time', () => {
  const long = { ...terms, period: DAY_BLOCKS, endHeight: START + 400 * DAY_BLOCKS };
  const height = START + 100 * DAY_BLOCKS;
  const seen = new Set();
  for (let round = 0; round < 67; round++) {
    const some = turnsToLook(long, height, round, 140);
    assert.ok(some.length <= 12, 'few questions in one moment');
    assert.ok(some.includes(100) && some.includes(140));
    some.forEach((x) => seen.add(x));
  }
  assert.equal(seen.size, 399);
  assert.equal(new Set([...seen].map((x) => contractAddress(turnDefinition(long, x)))).size, 399);
});
