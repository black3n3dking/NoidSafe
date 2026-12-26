// NoidSafe's two contracts, built from plain terms.
// The gate comes from contracts/gate.pruv. Tests compare both contracts with Parano1d's official Rust code.
import { contractAddress } from './contract.js';
import { decodeAddress } from './address.js';

export const NOID = 1_000_000;
export const BLOCK_SECONDS = 30;
export const DAY_BLOCKS = 2880;
export const NO_CAP = Number.MAX_SAFE_INTEGER;

const BLOCKS_PER_SLOT = 4;
const SLOTS = 2 ** 24; // the network never has fewer slots than this

/** The limit can no longer reset after this height (more than 60 years after the network began), so every safe must end before it. */
export const LAST_HEIGHT = BLOCKS_PER_SLOT * (SLOTS - 1024);

const step = (opcode, destination, left, right, source = 'always', immediate = 0, inverted = false) => ({
  opcode,
  destination,
  left,
  right,
  predicate: { source, inverted },
  immediate: String(immediate),
});

/** An address as the four numbers a contract can compare. */
function ownerWords(address) {
  const v = new DataView(decodeAddress(address).buffer);
  return [0, 8, 16, 24].map((at) => v.getBigUint64(at, true));
}

function gateDefinition(signer, payTo, terms) {
  return {
    state: ['0', '0'],
    program: [step('assert_equal', 'state0', 'terminal', 'one')],
    claim_authority: signer,
    recovery_authority: terms.recovery,
    claim_recipient: payTo,
    recovery_recipient: terms.recovery,
    deadline_height: terms.endHeight,
    max_fee_micronoid: terms.maxFee,
    max_payout_micronoid: 0,
    min_retained_micronoid: 0,
    claim_can_continue: false,
    claim_can_close: true,
    recovery_can_continue: false,
    recovery_can_close: true,
    unrestricted_payout_recipient: false,
  };
}

/** The rules of new safes. Safes made before version 2.4.1 follow the first rules for good, because nobody can change a safe. */
export const RULES = 2;

/** Under the first rules guardians could release nothing once the limit was used up, because the fee of a request counted too. */
export const requestNeedsLimit = (terms) => terms.signers.length > 0 && terms.rules !== 2;

/** How much later than a full period a call may set the next reset, in blocks. Without this, a stolen key could move it beyond the end. */
const latest = (period) => Math.max(period, 30 * DAY_BLOCKS);

function newProgram({ limit, period }, gate) {
  const reset = 'scratch0';
  const above = 'scratch0';

  return [
    // The first call after the saved reset height starts a new period, unless the safe has ended. The call names its own next reset
    // through the slot number it keeps its change in: a full period away or later, but not later than `latest` allows. That keeps a
    // signed payment valid for several blocks. Each slot number stands for four blocks, because the network has fewer slots than a
    // long safe has blocks.
    step('less_than', 'scratch0', 'state1', 'height', 'before_deadline'),
    step('move', 'state0', 'immediate', 'zero', reset, limit),
    step('add', 'state1', 'height', 'immediate', reset, period),
    step('add', 'scratch1', 'retained_slot', 'retained_slot', reset),
    step('add', 'scratch1', 'scratch1', 'scratch1', reset),
    step('subtract', 'state1', 'scratch1', 'state1', reset), // refused when the named reset is too early
    step('assert_less_or_equal', 'state0', 'state1', 'immediate', reset, latest(period)),
    step('move', 'state1', 'scratch1', 'zero', reset),
    // Anything above the limit may only go to the first approval gate. It does not need anything left of the limit.
    step('less_than', 'scratch0', 'immediate', 'payout', 'always', limit),
    ...ownerWords(gate).map((word, i) => step('assert_equal', 'state0', `payout_owner${i}`, 'immediate', above, word)),
    step('max', 'state0', 'state0', 'fee', above),
    // Anything else uses up the limit, and so does every fee.
    step('subtract', 'state0', 'state0', 'payout', above, 0, true),
    step('subtract', 'state0', 'state0', 'fee', 'terminal', 0, true),
  ];
}

function firstProgram({ limit, period }, gate) {
  const on = 'scratch0';
  const off = ['scratch0', 0, true];

  return [
    // The first call after the saved reset height starts a new period. The call names its own next reset, through the
    // slot number it keeps its change in, and may only name one that is a full period away or later. That keeps a signed
    // payment valid for several blocks. Saving "this height + period" would make it valid for exactly one.
    // Each slot number stands for four blocks, because the network has fewer slots than a long safe has blocks.
    step('less_than', 'scratch0', 'height', 'state1'),
    step('move', 'scratch0', 'one', 'zero', 'before_deadline', 0, true),
    step('move', 'state0', 'immediate', 'zero', 'scratch0', limit, true),
    step('add', 'state1', 'height', 'immediate', 'scratch0', period, true),
    step('add', 'scratch1', 'retained_slot', 'retained_slot', ...off),
    step('add', 'scratch1', 'scratch1', 'scratch1', ...off),
    step('assert_less_or_equal', 'state0', 'state1', 'scratch1', ...off),
    step('move', 'state1', 'scratch1', 'zero', ...off),
    // Anything above the limit may only go to the first approval gate.
    step('less_than', 'scratch0', 'immediate', 'payout', 'always', limit),
    ...ownerWords(gate).map((word, i) => step('assert_equal', 'state0', `payout_owner${i}`, 'immediate', on, word)),
    // Anything else uses up the limit, and so does every fee.
    step('subtract', 'state0', 'state0', 'payout', ...off),
    step('subtract', 'state0', 'state0', 'fee', 'terminal', 0, true),
  ];
}

function safeDefinition(terms, gate) {
  return {
    state: [String(terms.limit), String(terms.start + terms.period)],
    program: (terms.rules === 2 ? newProgram : firstProgram)(terms, gate),
    claim_authority: terms.beneficiary,
    recovery_authority: terms.recovery,
    claim_recipient: terms.beneficiary,
    recovery_recipient: terms.recovery,
    deadline_height: terms.endHeight,
    max_fee_micronoid: terms.maxFee,
    max_payout_micronoid: terms.maxRequest,
    min_retained_micronoid: terms.maxFee,
    claim_can_continue: true,
    claim_can_close: false,
    recovery_can_continue: false,
    recovery_can_close: true,
    unrestricted_payout_recipient: true,
  };
}

const whole = (n) => Number.isSafeInteger(n) && n >= 0;

export function checkTerms(t) {
  if (!t || typeof t !== 'object' || !Array.isArray(t.signers)) throw new Error('These safe details are incomplete.');
  if (t.rules !== undefined && t.rules !== RULES) throw new Error('This safe needs a newer version of NoidSafe.');
  if (t.signers.length > 5) throw new Error('Choose up to 5 co-signers.');
  for (const a of [t.beneficiary, t.recovery, ...t.signers]) decodeAddress(a);
  if (new Set(t.signers).size !== t.signers.length) throw new Error('Each co-signer needs a different address.');
  if (t.signers.includes(t.beneficiary))
    throw new Error('The beneficiary cannot also be a co-signer, or they could approve their own requests.');
  for (const k of ['start', 'period', 'endHeight', 'limit', 'maxFee', 'maxRequest'])
    if (!whole(t[k])) throw new Error('These safe details contain an invalid number.');
  if (t.period < 1) throw new Error('The limit needs a period.');
  if (t.maxFee < 1) throw new Error('The fee ceiling must be more than zero.');
  if (t.limit <= t.maxFee) throw new Error('The limit must be larger than the network fee ceiling.');
  // Without co-signers nobody can ever approve more than the limit.
  if (t.signers.length ? t.maxRequest <= t.limit : t.maxRequest !== t.limit)
    throw new Error('The largest request must be above the limit, and only co-signers can approve one.');
  if (t.endHeight <= t.start + t.period) throw new Error('The end date must be after at least one full period.');
  if (t.endHeight + t.period > LAST_HEIGHT)
    throw new Error('A safe can last about 50 years at most. Choose a shorter time.');
  return t;
}

/** Everything about a safe follows from its terms, so shared details can always be recomputed and checked. */
export function buildSafe(terms) {
  checkTerms(terms);
  const gates = [];
  let payTo = terms.beneficiary;
  for (const signer of [...terms.signers].reverse()) {
    const definition = gateDefinition(signer, payTo, terms);
    payTo = contractAddress(definition);
    gates.unshift({ signer, definition, address: payTo });
  }
  const definition = safeDefinition(terms, payTo);
  return { terms, gates, definition, address: contractAddress(definition) };
}

export const withState = (definition, state) => ({ ...definition, state: [String(state[0]), String(state[1])] });

/** Blocks a payment that starts a new period stays valid for (about 10 minutes). */
export const RESET_WINDOW = 20;
/** When a safe's limit starts again, read from its rules. Approval gates have no limit. */
export function resetOf(definition) {
  const { program, state } = definition;
  const n = program.findIndex((s) => s.opcode === 'add' && s.left === 'height');
  if (n < 1) return null;
  const saved = Number(state[1]);
  return {
    saved, // the number in the safe
    at: program[0].left === 'state1' ? saved + 1 : saved, // the first block at which the limit starts again
    period: Number(program[n].immediate),
    end: definition.deadline_height,
    limit: Number(program[n - 1].immediate),
    maxFee: definition.max_fee_micronoid,
  };
}

/** A call may keep its change in any slot, except one that starts a new period: its slot number times four is the next reset. */
export function resetSlots({ at, period, end }, height) {
  const from = Math.ceil((height + period + RESET_WINDOW) / BLOCKS_PER_SLOT);
  return height >= at && height < end ? { from, to: from + 8 } : null;
}

/* The trail. Every payment leaves the safe so that its counters can be worked out again from the rules and the blockchain alone:
   what is left of the limit is always a whole number of units (0.01 NOID) below the limit, and the change sits just above the slot of the next reset. */
export const TRAIL = { unit: 10_000, near: 16 };
/** Raise the network fee by less than one unit, so that what this call uses of the limit is a whole number of units. */
export function trailFee({ limit, maxFee }, payout, fee) {
  const used = (payout <= limit ? payout : 0) + fee;
  const more = (TRAIL.unit - (used % TRAIL.unit)) % TRAIL.unit;

  return fee + more <= maxFee ? fee + more : fee;
}

/** Where the change goes while the current period lasts. */
export const trailSlots = ({ saved }) => {
  const from = Math.ceil(saved / BLOCKS_PER_SLOT) + 1;
  return { from, to: from + TRAIL.near };
};

/** Every slot a safe's money can be in after its first payment, up to now. */
export const trailRange = (terms, height) => ({
  from: Math.floor((terms.start + terms.period) / BLOCKS_PER_SLOT),
  to:
    Math.ceil((Math.min(height, terms.endHeight) + terms.period + RESET_WINDOW) / BLOCKS_PER_SLOT) + 8 + TRAIL.near + 1,
});

/** What the limit allows at a given height. */
export function allowance(terms, state, height) {
  const resetsAt = Number(state[1]) + (terms.rules === 2 ? 1 : 0);
  const fresh = height >= resetsAt;
  return { available: fresh ? terms.limit : Number(state[0]), resetsAt: fresh ? null : resetsAt };
}

/** What a token may be called on the screen. Anybody can create one and name it NOID, also with letters that only look like it. */
export function tokenName({ symbol }) {
  if (!symbol || /[^ -~]/.test(symbol)) return 'Unnamed token';
  return /^n[o0][i1l]d$/i.test(symbol.replace(/[^a-z0-9]/gi, '')) ? 'Fake NOID' : symbol;
}
