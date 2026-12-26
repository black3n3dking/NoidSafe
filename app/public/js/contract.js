// Parano1d ABI 3 contracts: encoding, addresses and call rules. Mirrors noid_tx::experimental_object.
import { hashBlocks } from './poseidon.js';
import { decodeAddress, encodeAddress } from './address.js';

const OPCODES = [
  'keep',
  'move',
  'add',
  'subtract',
  'min',
  'max',
  'less_than',
  'equal',
  'assert_equal',
  'assert_less_or_equal',
];

const REGISTERS = ['state0', 'state1', 'scratch0', 'scratch1'];

const OPERANDS = [
  ...REGISTERS,
  'immediate',
  'height',
  'fee',
  'payout',
  'retained',
  'input_amount',
  'before_deadline',
  'terminal',
  'has_payout',
  'zero',
  'one',
  'after_deadline',
  'payout_owner0',
  'payout_owner1',
  'payout_owner2',
  'payout_owner3',
  'input_creation_id',
  'input_slot',
  'retained_slot',
  'payout_slot',
];

const PREDICATES = ['always', 'before_deadline', 'terminal', 'has_payout', 'scratch0', 'scratch1'];
const U64 = (1n << 64n) - 1n;

export class RuleError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

class Writer {
  constructor(size) {
    this.bytes = new Uint8Array(size);
    this.view = new DataView(this.bytes.buffer);
    this.at = 0;
  }

  raw(b) {
    this.bytes.set(b, this.at);
    this.at += b.length;
    return this;
  }
  u64(v) {
    v = BigInt(v);
    if (v < 0n || v > U64) throw new RuleError('encoding', 'Number out of range');
    this.view.setBigUint64(this.at, v, true);
    this.at += 8;
    return this;
  }
  u128(v) {
    return this.u64(v).u64(0);
  }
}

function index(list, name) {
  const i = list.indexOf(name);
  if (i < 0) throw new RuleError('encoding', `Unknown contract term ${name}`);
  return i;
}

function steps(definition) {
  const program = [...definition.program];
  if (program.length > 16) throw new RuleError('encoding', 'Program is too long');
  return program;
}

function writeProgram(w, definition) {
  const program = steps(definition);
  for (let i = 0; i < 16; i++) {
    const s = program[i];
    if (!s) {
      w.u128(0).u128(0);
      continue;
    }
    w.u128(
      index(OPCODES, s.opcode) |
        (index(REGISTERS, s.destination) << 4) |
        (index(OPERANDS, s.left) << 6) |
        (index(OPERANDS, s.right) << 11) |
        (index(PREDICATES, s.predicate.source) << 16) |
        (s.predicate.inverted ? 1 << 19 : 0),
    );
    w.u128(s.immediate);
  }
}

function modes(d) {
  return (
    (d.claim_can_continue ? 1 : 0) |
    (d.claim_can_close ? 2 : 0) |
    (d.recovery_can_continue ? 4 : 0) |
    (d.recovery_can_close ? 8 : 0) |
    (d.unrestricted_payout_recipient ? 16 : 0)
  );
}

/** The canonical 699-byte public opening. */
export function encodeOpening(d) {
  const w = new Writer(699);
  w.raw(new TextEncoder().encode('NOIDOBJ3')).raw([3, 0]);
  writeProgram(w, d);
  w.u64(d.state[0]).u64(d.state[1]);
  w.raw(decodeAddress(d.claim_authority)).raw(decodeAddress(d.recovery_authority)).u64(d.deadline_height);
  w.raw(decodeAddress(d.claim_recipient)).raw(decodeAddress(d.recovery_recipient));
  w.u64(d.max_fee_micronoid)
    .u64(d.min_retained_micronoid)
    .u64(d.max_payout_micronoid)
    .raw([modes(d)]);
  return w.bytes;
}

/** The reverse of encodeOpening. */
export function decodeOpening(hex) {
  const bytes = Uint8Array.from(hex.match(/../g) ?? [], (x) => parseInt(x, 16));
  const v = new DataView(bytes.buffer);

  if (bytes.length !== 699) throw new RuleError('encoding', 'Not a contract');
  let at = 10;

  const u64 = () => {
    const n = v.getBigUint64(at, true);
    at += 8;
    return n;
  };

  const u128 = () => {
    const n = u64();
    at += 8;
    return n;
  };

  const address = () => {
    const a = encodeAddress(bytes.slice(at, at + 32));
    at += 32;
    return a;
  };

  const program = [];
  for (let i = 0; i < 16; i++) {
    const w = Number(u128());
    const immediate = u128();

    if (w || immediate)
      program.push({
        opcode: OPCODES[w & 15],
        destination: REGISTERS[(w >> 4) & 3],
        left: OPERANDS[(w >> 6) & 31],
        right: OPERANDS[(w >> 11) & 31],
        predicate: { source: PREDICATES[(w >> 16) & 7], inverted: !!((w >> 19) & 1) },
        immediate: String(immediate),
      });
  }

  const d = {
    state: [String(u64()), String(u64())],
    program,
    claim_authority: address(),
    recovery_authority: address(),
    deadline_height: Number(u64()),
    claim_recipient: address(),
    recovery_recipient: address(),
    max_fee_micronoid: Number(u64()),
    min_retained_micronoid: Number(u64()),
    max_payout_micronoid: Number(u64()),
  };

  const m = bytes[at];
  Object.assign(d, {
    claim_can_continue: !!(m & 1),
    claim_can_close: !!(m & 2),
    recovery_can_continue: !!(m & 4),
    recovery_can_close: !!(m & 8),
    unrestricted_payout_recipient: !!(m & 16),
  });
  if (toHex(encodeOpening(d)) !== hex) throw new RuleError('encoding', 'Not a contract this app understands');
  return d;
}

export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

const known = new Map();

/** The same rules are looked at again and again, so finished hashes are kept. The key is the whole input. */
function hash(tag, bytes) {
  const key = tag + String.fromCharCode(...bytes);
  let out = known.get(key);
  if (!out) {
    out = hashBlocks(tag, bytes);
    if (known.size >= 1000) known.clear();
    known.set(key, out);
  }
  return out;
}

/** The contract address, computed locally so a node or a shared file never has to be trusted for it. */
export function contractAddress(d) {
  const code = new Writer(16 * 32);
  writeProgram(code, d);
  const policy = new Writer(8 * 32);
  policy.raw(hash('CNTCODE_', code.bytes)).u128(d.deadline_height);
  policy.raw(decodeAddress(d.claim_authority)).raw(decodeAddress(d.recovery_authority));
  policy.raw(decodeAddress(d.claim_recipient)).raw(decodeAddress(d.recovery_recipient));
  policy.u128(3).u128(d.max_fee_micronoid).u128(d.min_retained_micronoid).u128(d.max_payout_micronoid).u128(modes(d));
  const object = new Writer(64);
  object.raw(hash('CNTPOL__', policy.bytes)).u64(d.state[0]).u64(d.state[1]).u128(0);
  return encodeAddress(hash('CNTOBJ__', object.bytes));
}

function run(d, c) {
  const registers = [BigInt(d.state[0]), BigInt(d.state[1]), 0n, 0n];
  const flag = (b) => (b ? 1n : 0n);
  steps(d).forEach((s, step) => {
    const p = [1n, flag(c.before), flag(c.terminal), flag(c.hasPayout), registers[2], registers[3]][
      index(PREDICATES, s.predicate.source)
    ];

    if (p > 1n) throw new RuleError('program', 'Invalid condition');
    if ((p === 1n) === s.predicate.inverted) return;

    const values = [
      ...registers,
      BigInt(s.immediate),
      c.height,
      c.fee,
      c.payout,
      c.retained,
      c.input,
      flag(c.before),
      flag(c.terminal),
      flag(c.hasPayout),
      0n,
      1n,
      flag(!c.before),
      ...c.owner,
      c.creationId,
      c.slot,
      c.retainedSlot,
      c.payoutSlot,
    ];

    const l = values[index(OPERANDS, s.left)];
    const r = values[index(OPERANDS, s.right)];
    const to = index(REGISTERS, s.destination);

    const fail = (kind) => {
      const e = new RuleError('program', 'The contract refused this call');
      e.kind = kind;
      e.step = step;
      throw e;
    };

    switch (s.opcode) {
      case 'keep':
        break;
      case 'move':
        registers[to] = l;
        break;
      case 'add':
        if (l + r > U64) fail('overflow');
        registers[to] = l + r;
        break;
      case 'subtract':
        if (l < r) fail('underflow');
        registers[to] = l - r;
        break;
      case 'min':
        registers[to] = l < r ? l : r;
        break;
      case 'max':
        registers[to] = l > r ? l : r;
        break;
      case 'less_than':
        registers[to] = flag(l < r);
        break;
      case 'equal':
        registers[to] = flag(l === r);
        break;
      case 'assert_equal':
        if (l !== r) fail('assertion');
        break;
      case 'assert_less_or_equal':
        if (l > r) fail('assertion');
        break;
    }
  });
  return [registers[0].toString(), registers[1].toString()];
}

/**
 * Apply one call under the same rules a block must satisfy. Throws RuleError when refused.
 * `payout` is null or {address, amount}. Amounts are integer μNOID.
 */
export function applyCall(
  d,
  { height, amount, fee, terminal = false, payout = null, creationId = 0, slot = 0, retainedSlot = 0, payoutSlot = 0 },
) {
  const before = height < d.deadline_height;

  const allowed = before
    ? terminal
      ? d.claim_can_close
      : d.claim_can_continue
    : terminal
      ? d.recovery_can_close
      : d.recovery_can_continue;

  if (!allowed)
    throw new RuleError(
      'policy',
      before ? 'This is not allowed before the end date' : 'This is not allowed after the end date',
    );
  if (terminal && payout) throw new RuleError('shape', 'A closing call has no separate payment');
  if (payout && !(payout.amount > 0)) throw new RuleError('shape', 'The payment must be more than zero');
  if (slot && (slot === retainedSlot || (payout && slot === payoutSlot)))
    throw new RuleError('shape', 'New money needs an empty place');
  if (fee > d.max_fee_micronoid) throw new RuleError('fee', "The network fee is above this contract's ceiling");
  const paid = payout ? payout.amount : 0;
  const retained = amount - fee - paid;
  if (retained <= 0) throw new RuleError('balance', 'Not enough money in the safe');
  const recipient = before ? d.claim_recipient : d.recovery_recipient;
  if (!terminal) {
    if (retained < d.min_retained_micronoid)
      throw new RuleError('reserve', 'This would use the small reserve kept for network fees');
    if (paid > d.max_payout_micronoid) throw new RuleError('payout', 'This is above the largest single payment');
    if (payout && !d.unrestricted_payout_recipient && payout.address !== recipient)
      throw new RuleError('recipient', 'This contract cannot pay that address');
  }
  const words = new DataView((payout ? decodeAddress(payout.address) : new Uint8Array(32)).buffer);

  const state = run(d, {
    height: BigInt(height),
    fee: BigInt(fee),
    payout: BigInt(paid),
    retained: BigInt(retained),
    input: BigInt(amount),
    before,
    terminal,
    hasPayout: !!payout,
    owner: [0, 8, 16, 24].map((o) => words.getBigUint64(o, true)),
    creationId: BigInt(creationId),
    slot: BigInt(slot),
    retainedSlot: BigInt(retainedSlot),
    payoutSlot: BigInt(payoutSlot),
  });

  return {
    authority: before ? d.claim_authority : d.recovery_authority,
    recovery: !before,
    retained,
    closesTo: terminal ? recipient : null,
    successor: terminal ? null : { ...d, state },
  };
}
