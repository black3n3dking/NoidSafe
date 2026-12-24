// NoidSafe's own wallet. It picks coins, builds transactions and signs them on this device. The server only relays public
// blockchain data and runs the heavy proving step on a masked job, so it never learns a key and cannot change a payment.
import { contractAddress, decodeOpening } from './contract.js';
import { resetSlots, trailFee, trailSlots } from './safe.js';

// The live Parano1d network. A token plan made for any other network is refused.
const CHAIN = '860e70453390bf815718e933aa4927167a13d098b0151391eefd722ee1add610';

const MAX_COINS = 504;
const FEE_CEILING = 1_000_000;
const EPOCH = 144;

/** By this device's own clock, the epoch of a payment is surely over after this long: 144 blocks take 72 minutes. */
const SURELY_OVER = 3 * 3_600_000;

/** Attempts that failed are remembered this long, in case a server lied about them. */
const REMEMBER = 30 * 86_400_000;

const num = (n) => {
  const v = Number(n);
  if (!Number.isSafeInteger(v) || v < 0)
    throw new Error('The network returned a number this app cannot handle safely.');
  return v;
};

const hex = (b) => {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
};

const salt = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const keyOf = (c) => `${c.slot}:${c.creation_id}`;

/** Which safe a contract call belongs to, whatever its counters are at the moment. */
const safeOf = (opening) => {
  const d = decodeOpening(opening);
  return contractAddress({ ...d, state: d.state.map(() => '0') });
};

const epoch = (height) => Math.floor(height / EPOCH); // a transaction only fits blocks of the epoch it was signed in

export const emptyBook = () => ({ accounts: [], active: 0, pending: [], past: [], news: [], activity: [], known: {} });

const plain = (e) =>
  /BadStateRoot|not live|already has a pending|SlotConflict|conflict/i.test(e.message)
    ? new Error('Something else moved this money first. Wait a moment and check again.')
    : /EpochAnchor|epoch anchor|next block|height/i.test(e.message)
      ? new Error('The network moved on while you were confirming. Please try again.')
      : e;

/** Answers the wallet methods here and passes everything else to the network. */
export function walletTransport({ gateway, prove, signer, book, unlock, now = Date.now }) {
  const built = new Map();
  const sent = new Map();

  let queue = Promise.resolve();
  const state = () => ({ ...emptyBook(), ...book.read() });

  const change = (edit) => {
    const s = state();
    edit(s);
    book.write(s);
    return s;
  };

  const me = (s = state()) => {
    const a = s.accounts[s.active];
    if (!a) {
      const e = new Error('Create or open a wallet first.');
      e.noWallet = true;
      throw e;
    }
    return a;
  };

  const tip = async () => num((await gateway('getContractProtocol')).tip_height);

  const coinsOf = async (address) =>
    (await gateway('getSlotsByOwner', [address]))
      .filter((c) => !c.empty && !(c.slot_index === 0 && String(c.creation_id) === '0')) // that one only stands on cards, see introduce
      .map((c) => ({ slot: num(c.slot_index), creation_id: String(c.creation_id), amount: num(c.value) }));

  /* A signed payment that the network did not accept, or let expire, is in doubt: a server may have kept it to send it later.
     The network accepts a coin only once. So until a doubtful payment is surely over, every new one from the wallet also spends
     one of its coins, and a new one from a safe must use the same coin. Then only one of them can ever go through.
     If all its coins are gone, but the network knows nothing of it, it is `lost`: perhaps it went through, perhaps another device
     was faster, or the server hides something. Then nothing is sent until that is certain. */
  const held = (s) => new Set(s.pending.filter((p) => !p.doubt).flatMap((p) => p.inputs));
  const over = (p, height) => epoch(height) > epoch(p.height);
  const surelyOver = (p, height) => over(p, height) && now() - (p.at ?? 0) > SURELY_OVER;
  const coinsIn = (p) => (p.coin ? [p.coin] : p.inputs);
  const shares = (p, q) => p !== q && coinsIn(p).some((c) => coinsIn(q).includes(c));

  /** Doubtful payments that nothing on its way rules out already. */
  const open = (s, mine) =>
    s.pending.filter((p) => p.doubt && mine(p) && !s.pending.some((q) => !q.doubt && shares(p, q)));

  const wait = () => {
    throw new Error(
      'It is not known yet whether an earlier payment went through. Look again in a few minutes. After three hours at most it is certain, and until then nothing is sent, so that it is not paid twice.',
    );
  };

  /** Tell the person once, before they send again, that an attempt that seemed to fail went through. */
  function tell(about) {
    const news = (state().news ?? []).filter((n) => n.about === about);
    if (!news.length) return;
    change((x) => {
      x.news = x.news.filter((n) => n.about !== about);
    });
    throw new Error(
      `${news.some((n) => n.sure) ? 'Your earlier payment went through after all.' : 'An earlier payment may have gone through after all.'} ` +
        'Look at the activity, or ask the person you paid, before you send again.',
    );
  }

  /** Settle what was sent earlier and notice new money. */
  async function refresh(address = me().address) {
    const [coins, height] = await Promise.all([coinsOf(address), tip()]);
    const live = new Set(coins.map(keyOf));
    const slots = new Set(coins.map((c) => c.slot));
    const before = state();
    const mine = before.pending.filter((p) => p.from === address);
    const gone = (p) => !p.call && !p.inputs.some((i) => live.has(i));
    const changed = (p) => (p.own ?? []).some((slot) => slots.has(slot));

    const outcome = new Map(
      await Promise.all(
        mine.map(async (p) => {
          const found = await gateway('getTx', [p.txid]);
          if (found) return [p.txid, { status: 'done', height: num(found.height), found: true }];
          // Its change in our wallet proves it, even after the node has forgotten old transactions.
          if (gone(p) && changed(p)) return [p.txid, { status: 'done', height }];
          if (gone(p)) return [p.txid, surelyOver(p, height) ? { status: 'unsure', height } : null];
          if (p.doubt) return [p.txid, surelyOver(p, height) ? { status: 'over', height } : null];
          if (over(p, height)) return [p.txid, { status: p.call ? 'unknown' : 'expired', height }];
          if (sent.has(p.txid) && height > p.height + 1 && !(await gateway('getMempoolEntry', [p.txid])))
            await gateway('submitTxIntent', [sent.get(p.txid)]).catch(() => {});
          return [p.txid, null];
        }),
      ),
    );

    // Of payments that share a coin only one can be done: the one the network knows, or whose change has arrived.
    const done = (p) => outcome.get(p.txid)?.status === 'done';
    const known = (p) => !!outcome.get(p.txid)?.found;

    const beaten = mine.filter(
      (p) => !known(p) && mine.some((q) => shares(p, q) && done(q) && !(done(p) && !known(q))),
    );

    for (const p of beaten) outcome.set(p.txid, { status: p.doubt ? 'over' : 'expired', height, beaten: true });

    // An attempt that was given up long ago, and whose coins have been spent since by nothing that this device knows of.
    const settledNow = mine.filter(done);

    const lateNews = await Promise.all(
      (before.past ?? [])
        .filter((p) => p.from === address && gone(p) && !before.pending.some((q) => shares(p, q)))
        .map(async (p) => ({ p, found: await gateway('getTx', [p.txid]) })),
    );

    const s = change((x) => {
      const moving = x.pending.some((p) => p.token && p.from === address); // the change of a token transfer is not new money
      const own = new Set(x.activity.flatMap((a) => a.own ?? []));
      for (const p of x.pending) for (const o of p.own ?? []) own.add(o);
      if (x.known[address] && !moving)
        for (const c of coins)
          if (!x.known[address].includes(keyOf(c)) && !own.has(c.slot))
            x.activity.unshift({ kind: 'received', amount: c.amount, address, height, status: 'done' });
      x.known[address] = [...live];
      x.past = (x.past ?? []).filter((p) => now() - p.at < REMEMBER && !settledNow.some((q) => shares(p, q)));
      x.news ??= [];

      const write = (p, r) => {
        x.activity = x.activity.filter((a) => a.txid !== p.txid); // it may have been called expired before
        x.activity.unshift({
          token: p.token,
          kind: 'sent',
          amount: p.amount,
          address,
          to: p.to,
          fee: p.fee,
          txid: p.txid,
          height: r.height,
          status: r.status,
          own: p.own,
        });
      };

      for (const p of [...x.pending]) {
        const r = outcome.get(p.txid);
        if (!r) continue;
        sent.delete(p.txid);

        const last =
          ['done', 'unsure'].includes(r.status) || r.beaten || surelyOver(p, height) || (p.call && !p.token && !p.coin);
        if (last) x.pending.splice(x.pending.indexOf(p), 1);
        if (last && !['done', 'unsure'].includes(r.status) && !r.beaten && !p.token) x.past = [...x.past, p].slice(-20);
        if ((p.doubt && r.status === 'done') || r.status === 'unsure')
          x.news.push({ about: p.safe ?? address, sure: r.status === 'done' });
        if (!last) p.doubt = true;
        if (r.status !== 'over' && (!p.call || p.token)) write(p, r);
      }
      for (const p of x.pending) if (p.from === address) p.lost = gone(p);
      for (const { p, found } of lateNews) {
        x.past = x.past.filter((q) => q.txid !== p.txid);
        if (settledNow.some((q) => shares(p, q))) continue;
        x.news.push({ about: address, sure: !!found });
        if (found) write(p, { status: 'done', height: num(found.height) });
      }
      x.news.splice(0, Math.max(0, x.news.length - 20));
      x.activity.splice(100);
    });

    const busy = held(s);

    // Until a payment is confirmed, its change still sits in the old coins. Count that, and not what is leaving.
    const leaving = s.pending
      .filter((p) => p.from === address && !p.call && !p.doubt && p.inputs.some((i) => live.has(i)))
      .reduce((n, p) => n + p.amount + p.fee, 0);

    return {
      height,
      coins: coins.filter((c) => !busy.has(keyOf(c))),
      total: coins.reduce((n, c) => n + c.amount, 0) - leaving,
    };
  }

  /** Tokens on the active account. Every record is checked against its own commitment, so a server cannot invent one. */
  const facts = new Map();

  async function about(asset) {
    if (facts.has(asset) && Date.now() - facts.get(asset).at < 60_000) return facts.get(asset);
    const m = await gateway('getNativeMarket', [asset]).catch(() => null);
    const [d] = m?.item ? await signer.inspect({ items: [m.item] }).catch(() => []) : [];
    const f = { at: Date.now(), name: null, symbol: null, price: null, ...(facts.get(asset) ?? {}) };
    if (d?.asset_id === asset) {
      f.price = Number(d.price_numerator) / Number(d.price_denominator); // NOID for one token
      if (!f.name) {
        const doc = await gateway('tokenInfo', [d.metadata_hash]).catch(() => null);
        const checked = doc && (await signer.inspect({ manifest: doc.manifest ?? doc }).catch(() => null));

        if (checked?.metadata_hash === d.metadata_hash) ({ name: f.name, symbol: f.symbol } = checked.manifest);
      }
    }
    f.at = Date.now();
    facts.set(asset, f);
    return f;
  }

  async function tokens() {
    const { address } = me();
    const held = new Map();

    for (let cursor = null, page = 0; page < 8; page++) {
      const r = await gateway('getNativeHoldings', [address, cursor, 100]);
      const list = (r.holdings ?? []).filter((x) => x.kind === 2);

      const seen = list.length
        ? await Promise.all(
            list.map((x) =>
              signer.inspect({ holdings: [x] }).then(
                ([v]) => v,
                () => null,
              ),
            ),
          )
        : [];

      for (const t of seen)
        if (t?.type === 'token' && t.owner === address)
          held.set(t.asset_id, (held.get(t.asset_id) ?? 0n) + BigInt(t.units));
      if (!(cursor = r.next)) break;
    }
    return Promise.all(
      [...held].map(async ([asset, units]) => {
        const { at, ...f } = await about(asset);
        return { asset, units: String(units), ...f };
      }),
    );
  }

  async function previewToken(asset, units, to) {
    const { address } = me();
    if (state().pending.some((p) => p.doubt && p.token && p.from === address))
      throw new Error(
        'Your last token transfer may still arrive. Try again in a few hours, so that it is not sent twice.',
      );

    const request = { action: 'transfer_token', asset_id: asset, units: String(units), recipient: to };

    const plan = await gateway('prepareNativeIntent', [address, request]);
    if (plan.owner !== address || num(plan.review.fee_micronoid) > FEE_CEILING)
      throw new Error('The network planned something else than you asked for. Nothing was sent.');

    const full = {
      kind: 'token',
      plan: {
        native_plan: plan,
        expected_request: request,
        expected_chain: CHAIN,
        expected_parent_hash: plan.review.parent_hash,
        maximum_fee_micronoid: String(FEE_CEILING),
      },
    };

    const d = await signer.describe(full);
    const fee = num(d.fee_micronoid); // refuses a plan that differs from the request in any way

    built.set(d.txid, {
      request: full,
      call: true,
      token: { asset, units: String(units), symbol: facts.get(asset)?.symbol ?? null },
      height: num(plan.candidate_height) - 1,
      to,
      amount: 0,
      fee,
      inputs: [],
      own: [],
    });
    return { txid: d.txid, fee_micronoid: fee };
  }

  const sameOutputs = (made, asked) =>
    made.length === asked.length &&
    asked.every((o) => made.some((m) => m.address === o.address && String(m.amount_micronoid) === o.amount));

  async function describe(request, extra) {
    const d = await signer.describe(request);
    if (num(d.fee_micronoid) !== num(request.fee))
      throw new Error('The transaction did not come out as asked. Nothing was sent.');
    if (request.kind === 'pay' && !sameOutputs(d.outputs, request.outputs))
      throw new Error('The transaction pays somebody else than you asked for. Nothing was sent.');
    built.set(d.txid, { request, ...extra });
    if (built.size > 20) built.delete(built.keys().next().value);
    return d;
  }

  /** Work out an ordinary payment. `amount` may be 'max'. */
  async function preparePay(to, amount) {
    const { address } = me();

    const [{ coins, height }, anchor, slots] = await Promise.all([
      refresh(),
      gateway('getEpochAnchor'),
      gateway('getSlotHintsSalted', [2, salt()]),
    ]);

    tell(address);
    if (state().pending.some((p) => p.lost && p.from === address)) wait();

    const keys = [];
    for (const p of open(state(), (x) => x.from === address && !x.call)) {
      if (keys.some((c) => p.inputs.includes(keyOf(c)))) continue;
      const [key] = coins.filter((c) => p.inputs.includes(keyOf(c))).sort((a, b) => b.amount - a.amount);
      if (key) keys.push(key);
    }
    const others = coins.filter((c) => !keys.includes(c)).sort((a, b) => b.amount - a.amount);

    const all = amount === 'max';
    const most = [...keys, ...others].slice(0, MAX_COINS);
    const have = most.reduce((n, c) => n + c.amount, 0);

    let count = all ? most.length : keys.length;
    let sum = most.slice(0, count).reduce((n, c) => n + c.amount, 0);
    let fee = 0;
    if (!all)
      for (let guess = 10_000; ; guess = fee) {
        while (sum < amount + guess && count < most.length) sum += most[count++].amount;
        if (sum < amount + guess)
          throw new Error(
            coins.length > MAX_COINS
              ? 'This amount needs too many small coins at once. Send a smaller amount first.'
              : state().pending.length
                ? 'Not enough free money yet. Wait for your last payment to be confirmed.'
                : 'You do not have enough NOID for this and the network fee.',
          );
        fee = num((await gateway('estimateFeeDetailed', [count, 2])).fee_micronoid);
        if (sum >= amount + fee) break;
      }
    if (all) {
      if (!count) throw new Error('There is no money to send.');
      fee = num((await gateway('estimateFeeDetailed', [count, 1])).fee_micronoid);
      amount = sum - fee;
      if (amount <= 0) throw new Error('What is left is smaller than the network fee.');
    }
    if (fee > FEE_CEILING) throw new Error('The network fee is unusually high right now. Try again later.');

    const rest = sum - amount - fee;
    const outputs = [{ slot: num(slots[0]), amount: String(amount), address: to }];

    if (rest > 0) outputs.push({ slot: num(slots[1]), amount: String(rest), address });
    const inputs = most.slice(0, count).map((c) => ({ ...c, amount: String(c.amount) }));

    const d = await describe(
      { kind: 'pay', from: address, inputs, outputs, fee: String(fee), anchor },
      {
        height,
        to,
        amount,
        fee,
        inputs: inputs.map(keyOf),
        own: outputs.slice(1).map((o) => o.slot),
      },
    );

    return { txid: d.txid, fee_micronoid: fee, amount_micronoid: amount, height };
  }

  async function freeSlot(range) {
    for (let wide = 1; wide <= 64; wide *= 4) {
      const tries = Array.from(
        { length: 4 },
        () => range.from + Math.floor(Math.random() * (range.to - range.from) * wide),
      );

      const found = await Promise.all(tries.map((s) => gateway('getSlot', [s])));
      const at = found.findIndex((s) => s.empty);
      if (at >= 0) return tries[at];
    }
    throw new Error('The network is busy. Try again in a minute.');
  }

  /** A payment from a safe must not go out next to an earlier one that may still arrive from another part of its money. */
  async function onlyOnce(safe, coin) {
    const about = (p) => p.safe === safe;
    const elsewhere = () => state().pending.filter((p) => about(p) && p.coin !== coin);

    // Any account of this wallet may have paid from it.
    for (const from of new Set(elsewhere().map((p) => p.from))) await refresh(from);

    for (const p of (state().past ?? []).filter(about)) {
      const [slot, creation] = p.coin.split(':');
      const [found, there] = await Promise.all([gateway('getTx', [p.txid]), gateway('getSlot', [Number(slot)])]);
      if (!found && !there.empty && String(there.creation_id) === creation) continue;
      change((x) => {
        x.past = x.past.filter((q) => q.txid !== p.txid);
        x.news = [...(x.news ?? []), { about: safe, sure: !!found }];
      });
    }
    tell(safe);
    if (open(state(), about).some((p) => p.coin !== coin))
      throw new Error(
        'An earlier payment from this safe may still go through. Look again in about three hours, so that it is not paid twice.',
      );
    if (elsewhere().length)
      throw new Error(
        'Your last payment from this safe is not confirmed yet. Try again in about a minute, so that it is not paid twice.',
      );
  }

  async function previewCall(r) {
    const { address } = me();
    const outs = r.payout ? 2 : 1;
    const coin = `${r.slot_index}:${r.creation_id}`;
    const safe = r.payout ? safeOf(r.opening_hex) : null;

    if (safe) await onlyOnce(safe, coin);

    const [tipHeight, anchor, estimate, slots] = await Promise.all([
      tip(),
      gateway('getEpochAnchor'),
      gateway('estimateFeeDetailed', [1, outs]),
      gateway('getSlotHintsSalted', [2, salt()]),
    ]);

    const height = tipHeight + 1;
    const reset = r.reset && resetSlots(r.reset, height);
    const least = num(estimate.fee_micronoid);
    const trail = r.reset && !r.terminal;
    const fee = trail ? trailFee(r.reset, r.payout?.amount_micronoid ?? 0, least) : least;

    const keep = reset ? await freeSlot(reset) : trail ? await freeSlot(trailSlots(r.reset)) : num(slots[0]);

    const d = await describe(
      {
        kind: 'call',
        opening: r.opening_hex,
        input: { slot: r.slot_index, creation_id: String(r.creation_id), amount: String(r.amount) },
        keep_slot: keep,
        terminal: r.terminal,
        payout: r.payout && {
          slot: num(slots[1]),
          amount: String(r.payout.amount_micronoid),
          address: r.payout.address,
        },
        height: String(height),
        fee: String(fee),
        anchor,
      },
      {
        call: true,
        height: tipHeight,
        to: r.payout?.address,
        amount: r.payout?.amount_micronoid ?? 0,
        fee,
        inputs: [],
        own: [],
        ...(safe && { safe, coin }),
      },
    );

    if (d.authority !== address) throw new Error('This wallet account is not allowed to authorise that.');

    const [kept, paid] = d.outputs;
    const shown = r.terminal ? kept : paid;

    return {
      txid: d.txid,
      call_height: height,
      authority: d.authority,
      recovery: height >= r.deadline,
      terminal: d.terminal,
      fee_micronoid: fee,
      keep_slot: keep,
      retained_micronoid: r.terminal ? 0 : num(kept.amount_micronoid),
      payout: shown ? { address: shown.address, amount_micronoid: num(shown.amount_micronoid) } : null,
      successor: d.successor_opening_hex ? { address: kept.address, opening_hex: d.successor_opening_hex } : null,
    };
  }

  /** The finished, proven bytes of a reviewed request. */
  async function sign(index, txid, request) {
    if (signer.signHere) return signer.signHere(index, txid, request); // the Windows app proves by itself

    const job = await signer.begin(index, txid, request);
    const proof = await prove(job).catch(() => null);
    if (proof)
      try {
        return hex(await signer.finish(proof));
      } catch (e) {
        if (e.locked) throw e;
        return hex(await signer.finish(await signer.proveHere(await signer.begin(index, txid, request)))); // a false proof
      }
    return hex(await signer.finish(await signer.proveHere(job))); // slower on some phones, but needs no server
  }

  /** Prove that this wallet owns an address, for its card in lists.js. What is signed looks like a payment to itself, but it
   *  spends a coin that does not exist, over an anchor that no block has, so it can never become one. */
  function introduce(index, anchor) {
    const run = async () => {
      const address = await signer.address(index);

      const request = {
        kind: 'pay',
        from: address,
        inputs: [{ slot: 0, creation_id: '0', amount: '2' }],
        outputs: [{ slot: 1, amount: '1', address }],
        fee: '1',
        anchor,
      };

      const { txid } = await signer.describe(request);
      const bytes = await sign(index, txid, request);
      return Uint8Array.from(bytes.match(/../g), (x) => parseInt(x, 16));
    };

    const turn = queue.then(run);
    queue = turn.catch(() => {});
    return turn;
  }

  /** Sign and send something that was previewed. One at a time. */
  function send(txid) {
    const run = async () => {
      const b = built.get(txid);
      if (!b) throw new Error('Please check the details again.');

      const s = state();
      const account = me(s);

      if (!(await signer.isOpen())) await unlock();

      const bytes = await sign(account.index, txid, b.request);

      // Written down before it leaves, because from here on a server could use it whatever it answers.
      const { request, ...note } = b;
      const entry = { ...note, txid, from: account.address, at: now() };

      change((x) => {
        x.pending = [...x.pending.filter((p) => p.txid !== txid), { ...entry, doubt: true }];
      });

      const answer = await gateway('submitTxIntent', [bytes]).catch((e) => {
        if (/already admitted/i.test(e.message)) return txid;
        throw plain(e);
      });

      if (answer !== txid)
        throw new Error('The network answered with a different transaction. Check your balance before trying again.');
      built.delete(txid);
      sent.set(txid, bytes);
      Promise.resolve(signer.ready(account.index)).catch(() => {}); // for the next one
      change((x) => {
        x.pending = [...x.pending.filter((p) => p.txid !== txid), entry];
      });
      return b;
    };

    const turn = queue.then(run);
    queue = turn.catch(() => {});
    return turn;
  }

  const shown = (a, i, s) => ({ address: a.address, key_index: i, is_active: i === s.active, name: a.name });

  const methods = {
    walletActiveAddress: async () => {
      const s = state();
      return shown(me(s), s.active, s);
    },
    walletListAddresses: async () => {
      const s = state();
      return s.accounts.map((a, i) => shown(a, i, s));
    },
    walletSetActiveAddress: async (i) => {
      const s = change((x) => {
        if (!x.accounts[i]) throw new Error('unknown account');
        x.active = i;
      });

      return shown(me(s), i, s);
    },
    walletGetBalance: async () => {
      const r = await refresh();
      return { balance_micronoid: r.total, spendable_micronoid: r.coins.reduce((n, c) => n + c.amount, 0) };
    },
    walletIntroduce: introduce,
    walletTokens: tokens,
    walletPreviewToken: previewToken,
    walletPayToken: async (txid) => {
      await send(txid);
      return { txid };
    },
    walletPreviewPay: preparePay,
    walletPay: async (txid) => {
      const b = await send(txid);
      return { txid, amount_micronoid: b.amount, fee_micronoid: b.fee };
    },
    previewObjectCall: previewCall,
    walletCallObject: async (r) => {
      await send(r.expected_txid);
      return { transaction: { txid: r.expected_txid }, call_height: r.expected_call_height };
    },
  };

  return (method, params = []) =>
    Object.hasOwn(methods, method) ? methods[method](...params) : gateway(method, params);
}
