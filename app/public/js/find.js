// Finds a safe with nothing but its rules and the blockchain, for when every record of its payments is gone.
// A safe's address changes with each payment, because it includes what is left of the limit and the next reset. NoidSafe
// leaves a trail that anyone who holds the rules can follow (see `trail` in safe.js), so no server or old device is needed.
import { TRAIL, buildSafe, trailRange, withState } from './safe.js';
import { contractAddress, encodeOpening, toHex } from './contract.js';
import { turnAddress, turnState, turnsIn } from './turns.js';

const STEP = 60; // questions to the node at the same time
/** Returns the counters of every coin, the largest first. A safe can hold several, and somebody who knows its rules can place small ones, so
 *  the search never stops at the first. `progress` gets a share from 0 to 1 and may return false to stop. */
export async function findSafe({ gateway, signer, record, height, progress = () => {} }) {
  const { definition, terms } = buildSafe(record.terms);
  const { from, to } = trailRange(terms, height);

  const ask = {
    opening: toHex(encodeOpening(definition)),
    limit: terms.limit,
    unit: TRAIL.unit,
    first_reset: terms.start + terms.period,
    near: TRAIL.near,
  };

  const found = new Map();

  // Deposits that nobody has touched since are where the rules say, one place for each turn. The first is always looked at.
  const turns = Array.from({ length: turnsIn(terms) - 1 }, (_, i) => i + 1);
  while (turns.length) {
    const some = turns.splice(0, STEP);
    const lists = await Promise.all(some.map((t) => gateway('getSlotsByOwner', [turnAddress(terms, t)])));
    lists.forEach((coins, i) => {
      const value = coins.reduce((n, c) => n + (c.empty ? 0 : c.value), 0);
      if (value >= terms.maxFee)
        found.set(turnState(terms, some[i]).join(), { state: turnState(terms, some[i]), value });
    });
    if (progress(0) === false) return [];
  }
  for (let high = to; high > from; high -= STEP) {
    const low = Math.max(from, high - STEP);
    const slots = await Promise.all(Array.from({ length: high - low }, (_, i) => gateway('getSlot', [low + i])));

    const places = slots
      .filter((s) => !s.empty && s.value >= terms.maxFee)
      .map((s) => ({ slot: s.slot_index, owner: s.owner, value: s.value }))
      .reverse();

    for (let i = 0; i < places.length; i += 16) {
      const some = places.slice(i, i + 16).map(({ slot, owner }) => ({ slot, owner }));
      const hits = await signer.find({ ...ask, places: some });
      // A request can leave exactly nothing of the limit, which is no whole number of units below every limit.
      if (terms.rules === 2 && terms.limit % TRAIL.unit)
        hits.push(...(await signer.find({ ...ask, limit: 0, places: some })));
      for (const { slot, state } of hits) {
        const { owner, value } = places.find((p) => p.slot === slot);
        if (contractAddress(withState(definition, state)) !== owner) continue;
        const key = state.join();
        found.set(key, { state, value: value + (found.get(key)?.value ?? 0) });
      }
    }
    if (progress((to - low) / (to - from)) === false) break;
  }
  return [...found.values()].sort((a, b) => b.value - a.value).map((x) => x.state);
}
