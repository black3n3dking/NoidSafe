// Finds a safe with nothing but its rules and the blockchain, for when every record of its payments is gone.
// A safe's address changes with each payment, because it includes what is left of the limit and the next reset. NoidSafe
// leaves a trail that anyone who holds the rules can follow (see `trail` in safe.js), so no server or old device is needed.
import { TRAIL, buildSafe, trailRange, withState } from './safe.js';
import { contractAddress, encodeOpening, toHex } from './contract.js';

const STEP = 60; // questions to the node at the same time
/** Returns the counters of the newest coin, or null. `progress` gets a share from 0 to 1 and may return false to stop. */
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

  for (let high = to; high > from; high -= STEP) {
    const low = Math.max(from, high - STEP);
    const slots = await Promise.all(Array.from({ length: high - low }, (_, i) => gateway('getSlot', [low + i])));

    const places = slots
      .filter((s) => !s.empty && s.value >= terms.maxFee)
      .map((s) => ({ slot: s.slot_index, owner: s.owner }))
      .reverse();

    for (let i = 0; i < places.length; i += 16) {
      for (const { slot, state } of await signer.find({ ...ask, places: places.slice(i, i + 16) })) {
        if (contractAddress(withState(definition, state)) === places.find((p) => p.slot === slot).owner) return state;
      }
      if (progress((to - low) / (to - from)) === false) return null;
    }
    if (progress((to - low) / (to - from)) === false) return null;
  }
  return null;
}
