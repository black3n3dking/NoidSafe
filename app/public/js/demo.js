// Practice network: a tiny Parano1d stand-in that runs in this browser with pretend money.
// It answers the same RPC methods as a node and applies the same contract rules.
import { applyCall, contractAddress, decodeOpening, encodeOpening, toHex } from './contract.js';
import { hashBlocks } from './poseidon.js';
import { encodeAddress } from './address.js';
import { NOID, resetSlots } from './safe.js';

export const PEOPLE = ['Parent', 'Child', 'Aunt', 'Uncle', 'Recovery key'];

const PAY_FEE = 9_700;
const CLOSE_FEE = 5_800;

function digest(value) {
  const text = new TextEncoder().encode(JSON.stringify(value));
  const padded = new Uint8Array(Math.ceil((text.length + 1) / 32) * 32);
  padded.set(text);
  return hashBlocks('PRACTICE', padded);
}

export function newDemoState() {
  return {
    height: 420_000,
    nextSlot: 1,
    active: 0,
    people: PEOPLE.map((name, i) => ({
      name,
      address: encodeAddress(digest(['person', i])),
      balance: i === 0 ? 10_000 * NOID : 0,
    })),
    openings: {},
    coins: [],
    log: [],
  };
}

export function demoTransport(load, save) {
  let s = load() ?? newDemoState();
  s.log ??= [];
  const keep = () => save(s);
  const person = () => s.people[s.active];

  const known = (hex) => {
    const d = s.openings[hex];
    if (!d) throw new Error('unknown contract terms');
    return d;
  };

  const remember = (d) => {
    const opening_hex = toHex(encodeOpening(d));
    s.openings[opening_hex] = d;
    return { ...d, address: contractAddress(d), opening_hex };
  };

  const pay = (address, value) => {
    const p = s.people.find((x) => x.address === address);
    if (p) p.balance += value;
    else s.coins.push({ slot_index: s.nextSlot, creation_id: s.nextSlot++, value, owner: address, empty: false });
  };

  const family = (d) => contractAddress({ ...d, state: ['0', '0'] }); // same rules, whatever the counters say

  const slotsOf = (d) => {
    const a = contractAddress(d);
    return s.coins.filter((c) => c.owner === a);
  };

  function preview(r) {
    const d = known(r.opening_hex);
    const coin = slotsOf(d).find((c) => c.slot_index === r.slot_index && String(c.creation_id) === r.creation_id);
    if (!coin) throw new Error('this money has already moved');
    const height = s.height + 1;

    const fee = r.terminal ? CLOSE_FEE : PAY_FEE;
    const keep_slot = (r.reset && resetSlots(r.reset, height)?.from) ?? 0;

    const result = applyCall(d, {
      height,
      amount: coin.value,
      fee,
      terminal: r.terminal,
      creationId: coin.creation_id,
      slot: coin.slot_index,
      retainedSlot: keep_slot,
      payout: r.payout && { address: r.payout.address, amount: r.payout.amount_micronoid },
    });

    if (result.authority !== person().address)
      throw new Error('the active wallet is not allowed to authorise this call');
    const txid = toHex(digest([r.opening_hex, r.slot_index, r.creation_id, r.terminal, r.payout, fee, height]));
    for (const [guard, actual] of [
      ['expected_txid', txid],
      ['expected_call_height', height],
      ['expected_authority', result.authority],
      ['expected_recovery', result.recovery],
    ]) {
      if (r[guard] != null && r[guard] !== actual) throw new Error('the reviewed call has changed');
    }
    return {
      coin,
      result,
      info: {
        txid,
        call_height: height,
        authority: result.authority,
        recovery: result.recovery,
        terminal: r.terminal,
        fee_micronoid: fee,
        keep_slot,
        retained_micronoid: r.terminal ? 0 : result.retained,
        payout: r.terminal ? { address: result.closesTo, amount_micronoid: result.retained } : r.payout,
        successor: result.successor && remember(result.successor),
      },
    };
  }

  const methods = {
    getContractProtocol: () => ({
      tip_height: s.height,
      runtime_available: true,
      abi_version: 3,
      next_block_time_seconds: 30,
    }),
    walletActiveAddress: () => ({ address: person().address, key_index: s.active, is_active: true }),
    walletListAddresses: () =>
      s.people.map((p, i) => ({ address: p.address, key_index: i, is_active: i === s.active, name: p.name })),
    walletSetActiveAddress: (i) => {
      if (!s.people[i]) throw new Error('unknown address');
      s.active = i;
      return methods.walletActiveAddress();
    },
    walletGetBalance: () => ({ balance_micronoid: person().balance, spendable_micronoid: person().balance }),
    walletWatchObject: (hex) => remember(s.openings[hex] ?? decodeOpening(hex)),
    getObjectInstances: (hex) => ({
      height: s.height,
      tip_hash: String(s.height),
      slots: slotsOf(known(hex)),
      next_slot: null,
    }),
    walletListObjectStates: () => ({ states: [], next_root: null }),
    walletListObjectReceipts: (hex, after, limit) => {
      const mine = family(known(hex));
      const all = s.log.filter((x) => x.family === mine).reverse();
      const from = after ? Number(after) : 0;

      return {
        height: s.height,
        entries: all.slice(from, from + limit),
        next_cursor: from + limit < all.length ? String(from + limit) : null,
      };
    },
    walletPreviewPay: (to, asked) => {
      const amount_micronoid = asked === 'max' ? person().balance - CLOSE_FEE : asked;
      if (amount_micronoid <= 0 || person().balance < amount_micronoid + CLOSE_FEE)
        throw new Error('You do not have enough NOID for this and the network fee.');
      return {
        txid: (s.draft = {
          to,
          amount_micronoid,
          from: s.active,
          txid: toHex(digest(['pay', to, asked, s.nextSlot, s.height])),
        }).txid,
        amount_micronoid,
        fee_micronoid: CLOSE_FEE,
      };
    },
    walletPay: (txid) => {
      const d = s.draft;
      if (d?.txid !== txid || d.from !== s.active) throw new Error('Please check the details again.');
      person().balance -= d.amount_micronoid + CLOSE_FEE;
      pay(d.to, d.amount_micronoid);
      delete s.draft;
      s.height++;
      return { txid, amount_micronoid: d.amount_micronoid, fee_micronoid: CLOSE_FEE };
    },
    previewObjectCall: (r) => preview(r).info,
    walletCallObject: (r) => {
      const { coin, result, info } = preview(r);
      s.coins = s.coins.filter((c) => c !== coin);
      if (r.terminal) pay(result.closesTo, result.retained);
      else {
        pay(contractAddress(result.successor), result.retained);
        if (r.payout) pay(r.payout.address, r.payout.amount_micronoid);
      }
      s.height++;
      s.log.push({
        family: family(known(r.opening_hex)),
        canonical: true,
        height: info.call_height,
        txid: info.txid,
        terminal: r.terminal,
        authority: info.authority,
        input_micronoid: coin.value,
        fee_micronoid: info.fee_micronoid,
        retained_micronoid: info.retained_micronoid,
        payout: info.payout,
      });
      return { transaction: { txid: info.txid }, call_height: info.call_height, successor: info.successor };
    },
  };

  const rpc = async (method, params = []) => {
    if (!Object.hasOwn(methods, method)) throw new Error('method not found');
    const result = structuredClone(methods[method](...structuredClone(params)));
    keep();
    return result;
  };

  rpc.skip = (blocks) => {
    s.height += blocks;
    keep();
  };
  keep();
  return rpc;
}
