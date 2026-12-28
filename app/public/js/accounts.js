// One recovery phrase has many addresses, numbered from zero. This finds the ones that hold something, such as those made in the
// official Parano1d wallet, which numbers them the same way.

/** So many empty addresses in a row end the search. The official wallet looks as far. */
export const AHEAD = 20;
/** Would the search still find account `next`, when `held` are the numbers of the accounts that hold something? */
export const reachable = (next, held) => next <= Math.min(LAST, Math.max(0, ...held) + AHEAD);

const TOGETHER = 5;
const LAST = 1000;
const MOST = 50; // accounts from one search, in case a server claims that every address is in use

/** Does this address hold NOID or tokens? Fails when nobody can say. */
async function holds(gateway, address) {
  const coins = await gateway('getSlotsByOwner', [address]);
  // The empty first place only stands for “nothing here”.
  if (coins.some((c) => !c.empty && !(c.slot_index === 0 && String(c.creation_id) === '0'))) return true;

  // Only a full node knows tokens, and without one the block explorer does.
  const listed = await gateway('tokenList', [address]).catch(() => null);
  if (Array.isArray(listed)) return listed.some((t) => t.units !== '0');
  const { holdings } = await gateway('getNativeHoldings', [address, null, 100]);
  return (holdings ?? []).some((x) => x.kind === 2);
}

/**
 * Returns the accounts in use that are not in `known`, a list of numbers, and whether every address could be asked.
 * `address(number)` works one out. It fails when the wallet is locked or another one was opened, and that ends the search.
 */
export async function findAccounts({ gateway, address, known }) {
  const found = [];
  let complete = true;
  let last = Math.max(0, ...known);

  for (let at = 0; at <= Math.min(LAST, last + AHEAD) && found.length < MOST;) {
    const some = [];
    while (some.length < TOGETHER && at <= Math.min(LAST, last + AHEAD)) {
      if (!known.includes(at)) some.push({ index: at, address: await address(at) });
      at++;
    }

    const answers = await Promise.allSettled(some.map((a) => holds(gateway, a.address)));
    answers.forEach((answer, i) => {
      if (answer.status === 'rejected') complete = false;
      else if (answer.value) {
        found.push(some[i]);
        last = Math.max(last, some[i].index);
      }
    });
    if (some.length && answers.every((a) => a.status === 'rejected')) break; // no connection
  }
  return { found, complete };
}
