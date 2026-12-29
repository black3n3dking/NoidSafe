// Deposits that come one after another. Each deposit in a safe has a limit of its own, so two that start together could be spent twice as
// fast. NoidSafe therefore gives each one its own time: a safe's life is a row of periods, called turns here, and a new deposit goes to the
// next free ones. Its address says that nothing is left of the limit until its first turn begins, and the network enforces that.
// The address follows from the rules and the number of the turn alone, so every device can find the money without being told.
import { contractAddress } from './contract.js';
import { buildSafe, withState } from './safe.js';

const EARLY = 0.25; // of a period. Somebody who spends a little late each time does not push the next deposit back by a whole turn

/** The counters of a deposit that begins with this turn. The first is the safe's own address. */
export const turnState = ({ limit, start, period }, turn) =>
  turn === 0 ? [String(limit), String(start + period)] : ['0', String(start + turn * period)];

/** The turn a deposit was made for, or null if it has paid something since. */
export function turnOf({ limit, start, period }, [left, at]) {
  if (Number(left) === limit && Number(at) === start + period) return 0;
  const turn = (Number(at) - start) / period;
  return Number(left) === 0 && Number.isInteger(turn) && turn > 0 ? turn : null;
}

/** The turn that a block belongs to. */
export const turnAt = ({ start, period }, height) => Math.max(0, Math.floor((height - start) / period));

/** How many turns there are before the safe ends. */
export const turnsIn = ({ start, period, endHeight }) => Math.ceil((endHeight - 1 - start) / period);

/** The smallest deposit: one full limit. */
export const leastDeposit = ({ limit }) => limit;

/** For how many turns an amount lasts if the whole limit is spent each time. */
export const turnsFor = ({ limit, maxFee }, amount) => Math.max(1, Math.ceil((amount - maxFee) / limit));

/** The turns that are spoken for, as [first, after the last]. `noted` are deposits this device made, which may not be visible yet. */
function taken(terms, coins, noted, height) {
  const { start, period, limit, maxFee } = terms;
  const now = turnAt(terms, height);
  const all = [];

  for (const { amount, definition } of coins) {
    if (amount < limit && turnOf(terms, definition.state) !== null) continue; // a speck from a stranger takes nobody's turn
    const turn = turnOf(terms, definition.state);
    if (turn !== null) {
      const from = Math.max(turn, now);
      all.push([from, from + turnsFor(terms, amount)]);
      continue;
    }
    const [left, at] = definition.state.map(Number);
    if (at < height) all.push([now, now + (amount > maxFee ? turnsFor(terms, amount) : 0)]);
    else {
      const later = Math.ceil(Math.max(0, amount - maxFee - left) / limit);
      all.push([now, Math.max(now, Math.ceil((at + later * period - start) / period - EARLY))]);
    }
  }
  for (const { amount, turn = 0 } of noted) all.push([turn, turn + turnsFor(terms, amount)]);
  return all;
}

/** Where a new deposit goes: the first free turns that are long enough. `late` is what could not be spent before the end. */
export function nextTurn(terms, { coins = [], noted = [], height, amount = leastDeposit(terms) }) {
  const need = turnsFor(terms, amount);
  const all = taken(terms, coins, noted, height).sort((a, b) => a[0] - b[0]);
  let turn = turnAt(terms, height);
  for (const [from, to] of all) if (from < turn + need && to > turn) turn = to;
  const turns = Math.max(0, Math.min(need, turnsIn(terms) - turn));
  return { turn, turns, late: Math.max(0, amount - terms.maxFee - turns * terms.limit) };
}

/** The contract that such a deposit is paid to. */
export const turnDefinition = (terms, turn) => withState(buildSafe(terms).definition, turnState(terms, turn));
export const turnAddress = (terms, turn) => contractAddress(turnDefinition(terms, turn));

const LOOK = 6; // turns in one look, two times. Many questions in one moment are refused

/** Turns where a deposit from somebody else could be. `next` is where the next one belongs as far as this device knows, so it is looked at
 *  every time. The others come in parts, one after the other. */
export function turnsToLook(terms, height, round = 0, next = turnAt(terms, height)) {
  const count = turnsIn(terms);
  const now = turnAt(terms, height);
  const near = Array.from({ length: LOOK }, (_, i) => (i < 2 ? now + i : next + i - 2));
  const parts = Math.ceil(count / LOOK);
  const part = Array.from({ length: LOOK }, (_, i) => (round % Math.max(1, parts)) * LOOK + i);
  return [...new Set([...near, ...part])].filter((t) => t > 0 && t < count);
}
