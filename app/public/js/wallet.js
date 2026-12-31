// NoidSafe's own wallet. It picks coins, builds transactions and signs them on this device. The server only relays public
// blockchain data and runs the heavy proving step on a masked job, so it never learns a key and cannot change a payment.
import { isAddress } from './address.js';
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

const unhex = (text) => Uint8Array.from(text.match(/../g), (x) => parseInt(x, 16));
const salt = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const keyOf = (c) => `${c.slot}:${c.creation_id}`;

/** Which safe a contract call belongs to, whatever its counters are at the moment. */
const safeOf = (opening) => {
  const d = decodeOpening(opening);
  return contractAddress({ ...d, state: d.state.map(() => '0') });
};

const epoch = (height) => Math.floor(height / EPOCH); // a transaction only fits blocks of the epoch it was signed in

const BLOCK = 30_000; // milliseconds
const GRACE = 40; // blocks a payment may seem too late to a phone without internet, because blocks do not come evenly
const PLACES = 8; // free places on the blockchain kept for payments without internet
const MOST_TOKENS = 100; // tokens received that are listed, so that nobody can bury real payments under worthless ones
const MOST_NOTES = 100; // balances of a token spent at once
const FEE_MOVES = 10_000; // the network fee of a swap may rise this much after somebody has looked at it
const TRADE_BLOCKS = 10; // a swap happens within this many blocks, or not at all
const LATE = 20; // blocks after its end until a swap that nobody can tell about is called unclear
const FEES_LEFT = 20_000; // stays behind when all NOID is swapped, or nobody could pay for the way back
const SLIP = 200n; // of 10,000: how much less than the quote a swap may bring
const PURSE = 64; // coins remembered for them

/** What an amount of a token would bring in NOID (millionths) if it were sold right now. In a pool every sale lowers the price, so
 *  nobody can make a wallet look rich with a worthless token. */
export function tokenWorth(units, price) {
  if (!price?.noid) return null;
  const [n, noid, tokens] = [units, price.noid, price.tokens].map(BigInt);
  const worth = tokens ? (n * noid) / (price.pool ? tokens + n : tokens) : 0n;
  return worth <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(worth) : null;
}

/** The least a swap may bring: a little under `worst`, but never past the limit that somebody chose. `output` is expected, and
 *  `impact` is how much worse that already is than the price of this moment. */
export function leastOf(output, worst, impact, limit) {
  const room = (BigInt(worst) * (10_000n - SLIP)) / 10_000n;
  const kept = Math.min(1, (1 - limit) / (1 - Math.min(impact, 0.999999)));
  const floor = (BigInt(output) * BigInt(Math.floor(kept * 1e9))) / 1_000_000_000n;
  return String((floor > room ? floor : room) || 1n);
}

export const emptyBook = () => ({
  accounts: [],
  active: 0,
  pending: [],
  paid: [],
  past: [],
  news: [],
  activity: [],
  known: {},
});

const plain = (e) =>
  /BadStateRoot|not live|already has a pending|SlotConflict|conflict/i.test(e.message)
    ? new Error('Something else moved this money first. Wait a moment and check again.')
    : /EpochAnchor|epoch anchor|next block|height/i.test(e.message)
      ? new Error('The network moved on while you were confirming. Please try again.')
      : e;

const RESENDING = 180_000; // milliseconds. After that the next payment is no longer kept waiting

/** Answers the wallet methods here and passes everything else to the network. */
export function walletTransport({
  gateway,
  prove,
  signer,
  book,
  unlock,
  keep = null,
  now = Date.now,
  resend = [], // milliseconds before each further try to hand over a signed payment
}) {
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

  let lookedBack = 0; // when unclear swaps were last asked for
  const coinsOf = async (address) =>
    (await gateway('getSlotsByOwner', [address]))
      .filter((c) => !c.empty && !(c.slot_index === 0 && String(c.creation_id) === '0')) // that one only stands on cards, see introduce
      .map((c) => ({ slot: num(c.slot_index), creation_id: String(c.creation_id), amount: num(c.value) }));

  /* A signed payment that the network did not accept, or let expire, is in doubt: a server may have kept it to send it later.
     The network accepts a coin only once. So until a doubtful payment is surely over, every new one from the wallet also spends
     one of its coins, and a new one from a safe must use the same coin. Then only one of them can ever go through.
     If all its coins are gone, but the network knows nothing of it, it is `lost`: perhaps it went through, perhaps another device
     was faster, or the server hides something. Then the person reads that both may be paid, and decides. */
  const held = (s) => new Set(s.pending.filter((p) => !p.doubt).flatMap((p) => p.inputs));
  const over = (p, height) => epoch(height) > epoch(p.height);
  const surelyOver = (p, height) => over(p, height) && now() - (p.at ?? 0) > SURELY_OVER;
  const coinsIn = (p) => (p.coin ? [p.coin] : p.inputs);
  const shares = (p, q) => p !== q && coinsIn(p).some((c) => coinsIn(q).includes(c));

  /** Payments from safes that went through. Public nodes keep no list of them. It also shows which deposits are spent. */
  const note = (x, p, height) => {
    if (!p.safe || !p.coin || (x.paid ?? []).some((q) => q.txid === p.txid)) return;
    const { txid, safe, coin, rest, kept, from, to, amount, fee, at } = p;
    x.paid = [...(x.paid ?? []), { txid, safe, coin, rest, kept, from, to, amount, fee, at, height }].slice(-300);
  };
  const spentBy = (s, p) => (s.paid ?? []).find((q) => q.coin === p.coin && q.safe === p.safe && q.txid !== p.txid);

  /** Doubtful payments that nothing on its way rules out already. */
  const open = (s, mine) =>
    s.pending.filter((p) => p.doubt && mine(p) && !s.pending.some((q) => !q.doubt && shares(p, q)));

  /** Doubtful payments that shared no coin with the new one. Nobody has to wait for them, but the person is told before they send. */
  const besides = (s, mine, inputs) => open(s, mine).some((p) => !p.inputs.some((i) => inputs.includes(i)));

  /** One coin of each doubtful payment, as far as they are still there. */
  function sharedWith(mine, coins) {
    const keys = [];
    for (const p of open(state(), mine)) {
      if (keys.some((c) => p.inputs.includes(keyOf(c)))) continue;
      const [key] = coins.filter((c) => p.inputs.includes(keyOf(c))).sort((a, b) => b.amount - a.amount);
      if (key) keys.push(key);
    }
    return keys;
  }

  /** Tell the person once, before they send again, that an attempt that seemed to fail went through. */
  function tell(about) {
    const news = (state().news ?? []).filter((n) => n.about === about);
    if (!news.length) return;
    change((x) => {
      x.news = x.news.filter((n) => n.about !== about);
    });
    if (news.every((n) => n.waiting))
      throw new Error(
        'Your earlier payment is on its way after all. It is confirmed in about a minute. No need to send it again.',
      );
    if (news.every((n) => n.swap))
      throw new Error(
        `Your earlier swap ${news.some((n) => n.sure) ? 'went' : 'may have gone'} through after all. Look at your balance before you swap again.`,
      );
    throw new Error(
      `${news.some((n) => n.sure) ? 'Your earlier payment went through after all.' : 'An earlier payment may have gone through after all.'} ` +
        'Look at the activity, or ask the person you paid, before you send again.',
    );
  }

  /** Until a payment is confirmed, its change still sits in the old coins. Count that, and not what is leaving. */
  const leaving = (s, address, live) =>
    s.pending
      .filter((p) => p.from === address && (!p.call || p.swap) && !p.doubt && p.inputs.some((i) => live.has(i)))
      .reduce((n, p) => n + (p.swap?.buy ? Number(p.swap.gross) : p.amount) + p.fee, 0);

  /** The coin that somebody has at this place. Public nodes only say what an address has, not what is at a place. */
  const at = async (address, slot) =>
    (await gateway('getSlotsByOwner', [address])).find((c) => !c.empty && num(c.slot_index) === slot);

  /** Settle what was sent earlier and notice new money. */
  async function refresh(address = me().address) {
    const [coins, height] = await Promise.all([coinsOf(address), tip()]);
    const live = new Set(coins.map(keyOf));
    const slots = new Set(coins.map((c) => c.slot));
    const before = state();
    // It answers, but no longer follows the network: what it says about money is old.
    if (before.near && now() - before.near.at < 3_600_000 && height < before.near.height - 3)
      throw Object.assign(new Error('The server is behind the network. Try again in a minute.'), { offline: true });
    const mine = before.pending.filter((p) => p.from === address);
    const gone = (p) => (!p.call || (p.token && p.inputs.length > 0)) && !p.inputs.some((i) => live.has(i));
    const changed = (p) => (p.own ?? []).some((slot) => slots.has(slot));

    /** Without change, for example after sending everything, the money at the place it was sent to proves it. */
    const landed = async (p) => {
      if (p.put == null) return false;
      const there = await at(p.to, p.put);
      return !!there && num(there.value) === p.amount;
    };

    /** A block settles a swap in a transaction of its own, so no node knows it by its number. But once the coins behind it are gone,
     *  it went through, and after its last block it never can. The explorer only adds what it brought. */
    const brought = async (p) => {
      const t = await gateway('tradeResult', [p.token.asset, p.txid, p.since ?? p.height]).catch(() => null);
      const whole = (x) => /^\d{1,19}$/.test(x);
      if (!t || ![t.spent, t.output].every(whole) || !Number.isSafeInteger(t.height)) return null;
      const { spent, output } = t;
      const block = /^[0-9a-f]{64}$/.test(t.block) ? t.block : null;
      if (BigInt(output) < BigInt(p.swap.minimum) || BigInt(spent) > BigInt(p.swap.gross)) return null; // the network never does that
      return {
        status: 'done',
        height: t.height,
        swap: { ...p.swap, spent, output, block },
        fee: Math.min(num(t.fee), p.fee),
      };
    };
    const traded = async (p) => {
      const end = (gone(p) || height > p.until + 2) && (await brought(p));
      if (end) return end;
      if (gone(p)) return height > p.until + LATE ? { status: 'unsure', height } : null;
      return height > p.until + 3 ? { status: 'expired', height, final: true } : undefined; // one server may be a little behind another
    };
    /** Swaps that ended unclear, because the explorer was away. It is asked again for a day. */
    const unclear = before.activity
      .filter((a) => a.swap && a.status === 'unsure' && a.address === address && now() - a.at < 86_400_000)
      .slice(0, now() - lookedBack > 30_000 ? 5 : 0);
    if (unclear.length) lookedBack = now();
    const cleared = new Map(await Promise.all(unclear.map(async (a) => [a.txid, await brought(a)])));

    const waiting = new Set(); // seemed to fail, but the network has it and will put it in a block
    const took = new Map(); // did the network take it, as far as it said
    const outcome = new Map(
      await Promise.all(
        mine.map(async (p) => {
          const end = p.swap && (await traded(p));
          if (p.swap && end !== undefined) return [p.txid, end];
          const found = await gateway('getTx', [p.txid]);
          if (found) return [p.txid, { status: 'done', height: num(found.height), found: true }];
          // Its change in our wallet proves it, even after the node has forgotten old transactions.
          if (gone(p) && (changed(p) || (await landed(p)))) return [p.txid, { status: 'done', height }];
          if (gone(p)) return [p.txid, surelyOver(p, height) ? { status: 'unsure', height } : null];
          if (p.doubt && surelyOver(p, height)) return [p.txid, { status: 'over', height }];
          if (p.doubt) {
            if (await gateway('getMempoolEntry', [p.txid]).catch(() => null)) waiting.add(p.txid);
            return [p.txid, null];
          }
          if (over(p, height) && !p.swap) return [p.txid, { status: p.call ? 'unknown' : 'expired', height }];
          if (p.offline && !sent.has(p.txid) && keep?.get(p.txid)) sent.set(p.txid, keep.get(p.txid));
          const due = p.offline || height > p.height + 1;
          if (!due || !sent.has(p.txid)) return [p.txid, null];
          if (await gateway('getMempoolEntry', [p.txid])) took.set(p.txid, true);
          else
            await gateway('submitTxIntent', [sent.get(p.txid)]).then(
              () => took.set(p.txid, true),
              (e) => !e.offline && !e.busy && took.set(p.txid, /already admitted/i.test(e.message)),
            );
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
      x.seen = { height, at: now() };
      x.known[address] = [...live];
      x.past = (x.past ?? []).filter((p) => now() - p.at < REMEMBER && !settledNow.some((q) => shares(p, q)));
      x.news ??= [];
      for (const a of x.activity) {
        const end = a.swap && a.status === 'unsure' && cleared.get(a.txid);
        if (!end) continue;
        Object.assign(a, end);
        remember(x, a);
      }

      const write = (p, r) => {
        x.activity = x.activity.filter((a) => a.txid !== p.txid || a.kind === 'received'); // it may have been called expired before
        x.activity.unshift({
          ...(p.swap ? { kind: 'swap', swap: r.swap ?? p.swap } : { kind: 'sent' }),
          token: p.token,
          amount: p.amount,
          address,
          to: p.to,
          fee: r.fee ?? p.fee,
          txid: p.txid,
          at: p.at,
          height: r.height,
          status: r.status,
          own: p.own,
          ...(p.swap && { since: p.height }),
          left: p.left,
        });
        if (r.status === 'done') remember(x, x.activity[0]);
      };

      for (const p of [...x.pending]) {
        const r = outcome.get(p.txid);
        if (!r) continue;
        sent.delete(p.txid);
        keep?.drop(p.txid);
        if (r.status === 'done') note(x, p, r.height);
        if (r.status === 'done')
          for (const n of x.news) if (n.txid === p.txid) Object.assign(n, { waiting: false, sure: true });

        const last =
          ['done', 'unsure'].includes(r.status) ||
          r.beaten ||
          r.final ||
          surelyOver(p, height) ||
          (p.call && !p.token && !p.coin);
        if (last) x.pending.splice(x.pending.indexOf(p), 1);
        if (last && !['done', 'unsure'].includes(r.status) && !r.beaten && !p.token) x.past = [...x.past, p].slice(-20);
        if ((p.doubt && r.status === 'done') || r.status === 'unsure')
          x.news.push({ about: p.safe ?? address, sure: r.status === 'done', ...(p.swap && { swap: true }) });
        if (!last) p.doubt = true;
        if (r.status !== 'over' && (!p.call || p.token)) write(p, r);
      }
      for (const p of x.pending)
        if (waiting.has(p.txid) && p.doubt) {
          delete p.doubt;
          x.news.push({ about: p.safe ?? address, waiting: true, txid: p.txid });
        }
      for (const p of x.pending) if (p.from === address) p.lost = gone(p);
      for (const p of x.pending)
        if (p.offline && took.has(p.txid)) {
          // A block may take it between two questions, and then it is refused once. Only a second refusal counts.
          p.refusals = took.get(p.txid) ? 0 : (p.refusals ?? 0) + 1;
          if (!p.refusals) p.takenAt ??= now();
          p.taken = !p.refusals || (!!p.taken && p.refusals < 2);
        }
      for (const { p, found } of lateNews) {
        x.past = x.past.filter((q) => q.txid !== p.txid);
        if (settledNow.some((q) => shares(p, q))) continue;
        x.news.push({ about: address, sure: !!found });
        if (found) write(p, { status: 'done', height: num(found.height) });
      }
      if (keep) {
        const largest = [...coins].sort((a, b) => b.amount - a.amount).slice(0, PURSE);
        x.purse = { ...x.purse, [address]: { coins: largest, at: now() } };
      }
      x.news.splice(0, Math.max(0, x.news.length - 20));
      x.activity.splice(300);
    });

    if (keep) await Promise.allSettled([learn(height), deliver(height)]);

    const busy = held(s);

    return {
      height,
      coins: coins.filter((c) => !busy.has(keyOf(c))),
      total: coins.reduce((n, c) => n + c.amount, 0) - leaving(s, address, live),
    };
  }

  /** Which transactions brought the money, and the tokens that arrived. Only a block explorer knows. Its answer is shown, but nothing
   *  is ever paid because of it. True if there is something new to show. */
  async function received() {
    const { address } = me();
    const list = await gateway('received', [address]);
    const real = (t) =>
      /^[0-9a-f]{64}$/.test(t.txid) &&
      Number.isSafeInteger(t.height) &&
      t.height > 0 &&
      t.height <= list.height &&
      (t.from === null || isAddress(t.from));
    let news = false;

    change((x) => {
      const mine = x.activity.filter((a) => a.kind === 'received' && a.address === address);
      const used = new Set(mine.map((a) => a.txid));

      // The newest payment of the same amount that was there when the money was noticed.
      for (const a of mine) {
        if (a.txid || a.height > list.height) continue; // the explorer may not have read that far
        const [t] = list.noid
          .filter((t) => real(t) && t.amount === a.amount && t.height <= a.height && !used.has(t.txid))
          .sort((p, q) => q.height - p.height);
        if (!t) continue;
        used.add(t.txid);
        Object.assign(a, { txid: t.txid, height: t.height, from: t.from });
        news = true;
      }

      const tokens = list.token
        .filter((t) => real(t) && /^[0-9a-f]{64}$/.test(t.asset) && /^[1-9]\d{0,29}$/.test(t.units))
        .sort((p, q) => q.height - p.height)
        .slice(0, MOST_TOKENS);

      for (const t of tokens) {
        if (mine.some((a) => a.txid === t.txid && a.token?.asset === t.asset)) continue;
        const token = { asset: t.asset, units: t.units, symbol: t.symbol ? String(t.symbol).slice(0, 20) : null };
        const { txid, height, from } = t;
        const entry = { kind: 'received', token, amount: 0, address, from, txid, height, status: 'done' };
        if (x.activity.length >= 300 && x.activity.every((a) => a.height >= height)) continue; // older than all that is kept
        x.activity.push(entry);
        mine.push(entry);
        news = true;
      }
      if (!news) return;
      let room = MOST_TOKENS;
      x.activity = x.activity
        .sort((a, b) => b.height - a.height)
        .filter((a) => a.kind !== 'received' || !a.token || a.address !== address || room-- > 0)
        .slice(0, 300);
    });
    return news;
  }

  /** The NOID of any account of this wallet. Unlike `refresh` it changes nothing. */
  async function noidOf(address) {
    const coins = await coinsOf(address);
    const live = new Set(coins.map(keyOf));
    return coins.reduce((n, c) => n + c.amount, 0) - leaving(state(), address, live);
  }

  /** Tokens on an account. Every record is checked against its own commitment, so a server cannot invent one. */
  const facts = new Map();

  async function about(asset) {
    if (facts.has(asset) && Date.now() - facts.get(asset).at < 60_000) return facts.get(asset);
    const m = await gateway('getNativeMarket', [asset]).catch(() => null);
    const [d] = m?.item ? await signer.inspect({ items: [m.item] }).catch(() => []) : [];
    const f = { at: Date.now(), name: null, symbol: null, price: null, ...(facts.get(asset) ?? {}) };
    if (d?.asset_id === asset) {
      f.price = { noid: d.price_numerator, tokens: d.price_denominator, pool: d.type === 'dex' };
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

  /** Only a full node can tell what tokens an address holds. Without one the block explorer is asked. */
  async function tokens(address = me().address) {
    try {
      return await tokensHeld(address);
    } catch (e) {
      const list = await gateway('tokenList', [address]).catch(() => null);
      if (!Array.isArray(list)) throw e;
      for (const t of list) facts.set(t.asset, { ...facts.get(t.asset), symbol: t.symbol, at: 0 });
      return list.map((t) => ({ ...t, name: null }));
    }
  }

  async function tokensHeld(address) {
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
    const request = { action: 'transfer_token', asset_id: asset, units: String(units), recipient: to };

    const plan = await gateway('prepareNativeIntent', [address, request]).catch((e) => {
      if (e.code === 'unsupported') return null;
      throw e;
    });
    if (!plan) return ownTransfer(asset, units, to);
    await refresh();
    tell(address);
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
    return {
      txid: d.txid,
      fee_micronoid: fee,
      again: besides(state(), (p) => p.token && !p.swap && p.from === address, []),
    };
  }

  /** The picture of a token as a file, or null. It counts only if it is the one its hash names, and only a small one is opened. */
  async function picture(hash) {
    const text = await gateway('tokenPicture', [hash]);
    const bytes = text && Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    if (!bytes || hex(bytes.subarray(0, 8)) !== '89504e470d0a1a0a') return null;
    const size = new DataView(bytes.buffer);
    if (bytes.length < 24 || size.getUint32(16) > 1024 || size.getUint32(20) > 1024) return null;
    if ((await signer.inspect({ picture: hex(bytes) })) !== hash) return null;
    return new Blob([bytes], { type: 'image/png' });
  }

  /** What the account holds of a token, one by one. The explorer names amounts, and the blockchain says which of them are there. */
  async function notesOf(asset) {
    const { address } = me();
    const [list, seen] = await Promise.all([
      gateway('tokenList', [address]).catch((e) => {
        if (!remembered(state(), address, asset).length) throw e;
        return [];
      }),
      gateway('tokenNotes', [address, asset]).catch(() => []),
    ]);
    const total = list.find((t) => t.asset === asset)?.units;
    const named = [
      ...(total ? [{ units: total, unlock_height: '0' }] : []),
      ...remembered(state(), address, asset),
      ...seen,
    ];
    const notes = named.filter((n, i) => named.findIndex((m) => same(m, n)) === i).slice(0, 256);
    if (!notes.length) return [];

    const places = await signer.inspect({ balances: notes.map((n) => ({ ...n, asset, owner: address })) });
    const found = [];
    let sum = 0n;
    // A few at a time, because public nodes answer only so many questions. Usually the first one is all there is.
    for (let i = 0, step = 1; i < places.length && !(total && sum >= BigInt(total)); i += step, step = 8) {
      const there = await Promise.all(places.slice(i, i + step).map((p) => gateway('getSlotsByOwner', [p])));
      there.forEach((list, k) => {
        for (const c of list) {
          if (c.empty) continue;
          found.push({ slot: num(c.slot_index), creation_id: String(c.creation_id), ...notes[i + k] });
          sum += BigInt(notes[i + k].units);
        }
      });
    }
    return found;
  }
  const same = (a, b) => a.units === b.units && a.unlock_height === b.unlock_height;

  /** Balances of a token that a swap or transfer left here. The explorer only looks through the latest ones of everybody. */
  function remember(x, a) {
    const left = a.swap?.buy ? a.swap.output : a.swap ? BigInt(a.left ?? 0) - BigInt(a.swap.spent) : a.left;
    if (!a.token || !left || BigInt(left) <= 0n) return;
    const place = `${a.address} ${a.token.asset}`;
    const list = [String(left), ...(x.notes?.[place] ?? [])];
    x.notes = { ...x.notes, [place]: [...new Set(list)].slice(0, 60) };
  }
  const remembered = (s, address, asset) =>
    [
      ...(s.notes?.[`${address} ${asset}`] ?? []),
      ...s.activity
        .filter((a) => a.kind === 'received' && a.address === address && a.token?.asset === asset)
        .map((a) => a.token.units),
    ].map((units) => ({ units, unlock_height: '0' }));

  /** The largest balances first, until there is enough. What is on its way already is left out. */
  function enough(all, units, height) {
    const notes = [];
    const away = new Set(state().pending.flatMap((p) => (p.doubt ? [] : (p.notes ?? []))));
    let sum = 0n;
    for (const n of all
      .filter((n) => !away.has(keyOf(n)))
      .sort((a, b) => (BigInt(b.units) > BigInt(a.units) ? 1 : -1))) {
      if (sum >= BigInt(units) || notes.length === MOST_NOTES) break;
      if (num(n.unlock_height) > height) continue;
      notes.push(n);
      sum += BigInt(n.units);
    }
    if (sum < BigInt(units))
      throw new Error(
        sum
          ? 'Not all of this can be sent at once right now. Try a smaller amount.'
          : 'These tokens are still on their way or locked. Try again in a few minutes.',
      );
    return { notes, sum };
  }

  /** A token transfer planned here, because public nodes do not plan any. */
  async function ownTransfer(asset, units, to) {
    const { address } = me();
    const [{ coins, height }, all, anchor, slots] = await Promise.all([
      refresh(),
      notesOf(asset),
      gateway('getEpochAnchor'),
      gateway('getSlotHintsSalted', [3, salt()]),
    ]);

    tell(address);

    const { notes, sum } = enough(all, units, height);
    const outputs = sum > BigInt(units) ? 3 : 2;
    const mine = (p) => p.token && !p.swap && p.from === address;
    const keys = sharedWith(mine, coins); // so that only one of the two can go through
    const byAmount = coins.filter((c) => !keys.includes(c)).sort((a, b) => b.amount - a.amount);
    const { inputs, amount, fee } = await choose(keys, byAmount, 0, async (count) =>
      num((await gateway('estimateFeeDetailed', [notes.length + count, outputs])).fee_micronoid),
    );
    const rest = inputs.reduce((n, c) => n + c.amount, 0) - amount - fee;

    const request = {
      kind: 'transfer',
      chain: CHAIN,
      from: address,
      to,
      asset,
      units: String(units),
      notes,
      coins: inputs.map((c) => ({ ...c, amount: String(c.amount) })),
      slot: num(slots[0]),
      rest_slot: num(slots[1]),
      change: rest > 0 ? { slot: num(slots[2]), amount: String(rest), address } : null,
      fee: String(fee),
      anchor,
      height: String(height + 1),
    };
    const { txid } = await describe(request, {
      call: true,
      token: { asset, units: String(units), symbol: facts.get(asset)?.symbol ?? null },
      height,
      to,
      amount: 0,
      fee,
      inputs: inputs.map(keyOf),
      own: rest > 0 ? [num(slots[2])] : [],
      notes: notes.map(keyOf),
      left: String(sum - BigInt(units)),
    });
    return { txid, fee_micronoid: fee, again: besides(state(), mine, inputs.map(keyOf)) };
  }

  /** What a swap would bring right now, by the rules of the network. */
  async function quote(market, buy, gross) {
    const ask = async () => signer.inspect({ quote: { market, buy, gross: String(gross) } });
    const q = await ask().catch(() => null);
    if (!q) throw new Error('This amount cannot be swapped right now. Try another one.');
    // What it would bring if it did not move the price at all. The fee of the pool is told on its own.
    const [give, get] = buy ? [q.price.noid, q.price.tokens] : [q.price.tokens, q.price.noid];
    const ideal = ((BigInt(q.spent) - BigInt(q.fee)) * BigInt(get)) / BigInt(give);
    const impact = ideal > 0n ? Math.max(0, 1 - Number(q.output) / Number(ideal)) : 1;
    return { ...q, impact };
  }

  /** Every token that can be swapped. Only a block explorer lists them. */
  async function markets() {
    const list = (await gateway('tokenMarkets', [])).filter((t) => /^[0-9a-f]{64}$/.test(t.asset));
    for (const t of list) if (!facts.has(t.asset)) facts.set(t.asset, { symbol: t.symbol, at: 0 });
    return list;
  }

  /** Work out a swap between NOID and a token. `gross` is what is given and may be 'max' for NOID. Whoever tells us the price can be
   *  wrong, but never cost more than this: the network swaps for at least `minimum`, or not at all. `limit` is how much worse than the
   *  price of this moment it may get, 0.1 for 10%. */
  async function previewSwap(asset, buy, gross, least = null, limit = 1) {
    const { address } = me();
    const [{ coins, height }, all, anchor, found] = await Promise.all([
      refresh(),
      buy ? [] : notesOf(asset),
      gateway('getEpochAnchor'),
      gateway('tokenMarket', [asset]),
    ]);
    tell(address);
    if (!found) throw new Error('This token cannot be swapped right now.');

    // A signature only fits the blocks of one epoch.
    const until = Math.min(height + TRADE_BLOCKS, (epoch(height) + 1) * EPOCH);
    if (until < height + 2)
      throw Object.assign(new Error('The network needs a moment. Try again in a minute.'), { busy: true });

    const { notes, sum } = buy ? { notes: [], sum: 0n } : enough(all, gross, height);
    const mine = (p) => p.swap && p.from === address;
    const keys = sharedWith(mine, coins); // so that only one of the two can go through
    const others = coins.filter((c) => !keys.includes(c)).sort((a, b) => b.amount - a.amount);
    // The most that a block may take: for the coins, the market, and up to three payouts beside it. What is not needed comes back.
    const chosen = await choose(keys, others, !buy ? 0 : gross === 'max' ? gross : num(gross), async (count) =>
      num((await gateway('estimateFeeDetailed', [notes.length + count + 1, 4])).fee_micronoid),
    );
    const { inputs, fee } = chosen;
    const given = !buy ? gross : gross === 'max' ? chosen.amount - FEES_LEFT : chosen.amount;
    if (given <= 0) throw new Error('You do not have enough NOID for this and the network fee.');

    const q = await quote(found.market, buy, given);
    if (q.impact > limit) throw new Error('This is over your max slippage. Try less.');
    const minimum = least ?? leastOf(q.output, q.output, q.impact, limit);
    if (BigInt(q.output) < BigInt(minimum)) throw new Error('The price moved. Go back and look again.');

    const request = {
      kind: 'trade',
      chain: CHAIN,
      from: address,
      asset,
      buy,
      gross: String(given),
      minimum,
      notes,
      coins: inputs.map((c) => ({ ...c, amount: String(c.amount) })),
      fee: String(fee),
      anchor,
      height: String(height + 1),
      until: String(until),
    };
    const symbol = found.symbol ?? facts.get(asset)?.symbol ?? null;
    const { txid } = await describe(request, {
      call: true,
      token: { asset, units: buy ? q.output : String(given), symbol },
      swap: { buy, gross: String(given), minimum, spent: q.spent, output: q.output },
      until,
      height,
      to: address,
      amount: 0,
      fee,
      inputs: inputs.map(keyOf),
      notes: notes.map(keyOf),
      left: String(sum),
      own: [],
    });
    return {
      txid,
      asset,
      buy,
      symbol,
      minimum,
      gross: String(given),
      output: q.output,
      impact: q.impact,
      pool_fee: q.fee,
      launchpad: found.market.kind === 'curve',
      fee_micronoid: fee,
      again: besides(state(), mine, inputs.map(keyOf)),
    };
  }

  /** Sends what was reviewed. The price may have moved since, so it is worked out again and must still bring the least that was shown. */
  async function swap(seen) {
    const p = await previewSwap(seen.asset, seen.buy, seen.gross, seen.minimum);
    if (p.fee_micronoid > seen.fee_micronoid + FEE_MOVES || (p.again && !seen.again))
      throw new Error('The details changed while you were reviewing. Please check them again.');
    await send(p.txid);
    return { txid: p.txid };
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

    const mine = (p) => p.from === address && !p.call;
    const keys = sharedWith(mine, coins);
    const others = coins.filter((c) => !keys.includes(c)).sort((a, b) => b.amount - a.amount);

    const chosen = await choose(keys, others, amount, async (count, outputs) =>
      num((await gateway('estimateFeeDetailed', [count, outputs])).fee_micronoid),
    );
    const seen = await build(address, to, chosen, { height, anchor, slots });
    return { ...seen, again: besides(state(), mine, chosen.inputs.map(keyOf)) };
  }

  /** Which coins to spend. `keys` must be among them. `amount` may be 'max'. */
  async function choose(keys, others, amount, feeFor) {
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
            keys.length + others.length > MAX_COINS
              ? 'This amount needs too many small coins at once. Send a smaller amount first.'
              : state().pending.length
                ? 'Not enough free money yet. Wait for your last payment to be confirmed.'
                : 'You do not have enough NOID for this and the network fee.',
          );
        fee = await feeFor(count, 2);
        if (sum >= amount + fee) break;
      }
    if (all) {
      if (!count) throw new Error('There is no money to send.');
      fee = await feeFor(count, 1);
      amount = sum - fee;
      if (amount <= 0) throw new Error('What is left is smaller than the network fee.');
    }
    if (fee > FEE_CEILING) throw new Error('The network fee is unusually high right now. Try again later.');

    return { inputs: most.slice(0, count), sum, amount, fee };
  }

  async function build(address, to, { inputs: coins, sum, amount, fee }, { height, anchor, slots }, extra = {}) {
    const rest = sum - amount - fee;
    const outputs = [{ slot: num(slots[0]), amount: String(amount), address: to }];

    if (rest > 0) outputs.push({ slot: num(slots[1]), amount: String(rest), address });
    const inputs = coins.map((c) => ({ ...c, amount: String(c.amount) }));

    const d = await describe(
      { kind: 'pay', from: address, inputs, outputs, fee: String(fee), anchor },
      {
        height,
        to,
        amount,
        fee,
        inputs: inputs.map(keyOf),
        own: outputs.slice(1).map((o) => o.slot),
        put: outputs[0].slot,
        ...extra,
      },
    );

    return { txid: d.txid, fee_micronoid: fee, amount_micronoid: amount, height };
  }

  /* ---------- without internet ----------
     A signed payment only fits blocks of its epoch, so it must reach the network within 72 minutes at most. What signing needs is
     learned while there is a connection, or comes with the request of the person who is paid. If any of that is false, the payment
     is invalid and no money moves. */
  const seenLast = (n) => {
    const { seen } = state(); // blocks do not come evenly, so the last one that was really seen is the best start
    return seen && seen.at >= n.at && seen.height >= n.height ? seen : n;
  };
  const likely = (n) => {
    const from = seenLast(n);
    return Math.floor(from.height + Math.max(0, now() - from.at) / BLOCK);
  };
  const until = (n) => {
    const from = seenLast(n);
    return from.at + ((epoch(n.height) + 1) * EPOCH - from.height) * BLOCK;
  };
  const fits = (n) => !!n && epoch(likely(n)) === epoch(n.height);

  async function learn(height) {
    const { near } = state();
    if (near && epoch(near.height) === epoch(height) && near.slots.length > 3) return;
    if ([0, EPOCH - 1].includes(height % EPOCH)) return; // the epoch may change between two answers
    const [anchor, slots, estimate] = await Promise.all([
      gateway('getEpochAnchor'),
      gateway('getSlotHintsSalted', [PLACES, salt()]),
      gateway('estimateFeeDetailed', [1, 2]),
    ]);
    change((x) => {
      x.near = { height, at: now(), anchor, slots: slots.map(num), fee: num(estimate.fee_micronoid) };
    });
  }

  /** What a request tells the person who pays. Every request gets its own free places. `offline`: there is nobody to ask first. */
  async function ask(offline = false) {
    if (!offline)
      await refresh().catch((e) => {
        if (!e.offline) throw e;
      });
    const { address } = me();
    const { near } = state();
    if (!fits(near) || near.slots.length < 2) return { address, net: null };
    const { anchor, fee } = near;
    const height = likely(near);
    change((x) => {
      x.near.slots = near.slots.slice(2);
      x.asked = [...(x.asked ?? []), { anchor, height, at: now() }].slice(-20);
    });
    return { address, net: { height, anchor, fee, slots: near.slots.slice(0, 2) }, until: until(near) };
  }

  /** Work out a payment from what this device remembers. `net` comes from the request, if it says. */
  async function prepareOffline(to, amount, net) {
    const s = state();
    const { address } = me(s);
    const purse = s.purse?.[address];
    if (!purse) throw new Error('Connect to the internet once, so that NoidSafe knows your coins.');
    if (s.pending.some((p) => p.from === address && p.token && !p.doubt))
      throw new Error('An earlier payment is not settled yet. Connect to the internet first.');

    const known = net ? { ...net, at: now() } : s.near;
    if (!fits(known) || known.slots.length < 2)
      // The network changes its stamp every 72 minutes, and nobody can know the next one without a connection.
      throw Object.assign(new Error('This phone needs the internet for a moment before it can sign.'), { stale: true });
    if (net && s.near && Math.abs(net.height - likely(s.near)) > 300 + (now() - s.near.at) / BLOCK / 50)
      throw new Error('This request does not fit what your device knows about the network. Nothing was signed.');

    const busy = held(s);
    const coins = purse.coins.filter((c) => !busy.has(keyOf(c)));
    const mine = (p) => p.from === address && !p.call;
    const keys = sharedWith(mine, coins);
    const others = coins.filter((c) => !keys.includes(c));
    const chosen = await choose(keys, others, amount, async (count) => known.fee + 100 * (count - 1));
    const seen = await build(address, to, chosen, { ...known, height: likely(known) }, { offline: true });
    if (!net)
      change((x) => {
        x.near.slots = x.near.slots.slice(2);
      });
    return { ...seen, until: until(known), again: besides(s, mine, chosen.inputs.map(keyOf)) };
  }

  /** A payment that somebody handed over. It is kept, and sent as soon as there is a connection. */
  async function accept(bytes) {
    let p;
    try {
      p = await signer.payment(bytes);
    } catch {
      throw new Error('This payment is damaged or false. Do not rely on it.');
    }
    const s = state();
    const mine = (a) => s.accounts.some((x) => x.address === a);
    if (mine(p.from)) throw new Error('This is your own payment. Hand it to the person you are paying.');
    const paid = p.outputs.filter((o) => mine(o.address));
    const amount = paid.reduce((n, o) => n + num(o.amount), 0);
    if (!amount) throw new Error('This payment is for somebody else.');
    if (s.incoming?.some((x) => x.txid === p.txid)) throw new Error('You already have this payment.');

    const online = await refresh().then(
      () => true,
      (e) => {
        if (!e.offline && !e.busy) throw e;
        return false;
      },
    );
    const later = state();
    const known = [later.near, ...(later.asked ?? [])].find((n) => n?.anchor === p.anchor);
    // Only the network knows for sure whether it is too late. A guess from the clock does not turn a payment away, unless it is long over.
    const past = known && (online ? epoch(later.seen.height) : epoch(likely(known) - GRACE)) > epoch(known.height);
    if (past) throw new Error('It reached you too late, so nothing was paid. Ask them to send it again.');

    const { slot, address } = paid[0];
    const entry = { txid: p.txid, from: p.from, amount, slot, address };
    // Without a common stamp this phone cannot say how long it is good for. The network decides, once it is asked.
    if (known) Object.assign(entry, { height: known.height, until: until(known) });
    const arrived = { ...entry, status: 'done' };
    let taken = later.purse?.[address]?.coins.some((c) => c.slot === slot);
    try {
      const [found, there] = await Promise.all([gateway('getTx', [p.txid]), at(address, slot)]);
      if (found) return arrived;
      taken ||= !!there;
    } catch (e) {
      if (!e.offline) throw e;
    }
    // A false payment could name a place where older money of ours already is, and look as if it had arrived.
    if (taken) throw new Error('This payment has already arrived, or it cannot work. Look at your balance.');

    keep.set(p.txid, hex(bytes));
    change((x) => {
      x.incoming = [...(x.incoming ?? []), { ...entry, status: 'waiting' }];
    });
    await tip()
      .then(deliver)
      .catch((e) => {
        if (!e.offline) throw e;
      });
    return state().incoming.find((x) => x.txid === p.txid) ?? arrived;
  }

  async function deliver(height) {
    if ((state().incoming ?? []).some((p) => !p.height))
      change((x) => {
        for (const p of x.incoming) p.height ??= height;
      });
    const open = (state().incoming ?? []).filter((p) => !['done', 'failed'].includes(p.status));
    const status = new Map();
    for (const p of open) {
      const [found, there] = await Promise.all([gateway('getTx', [p.txid]), at(p.address, p.slot)]);
      if (found || there) status.set(p.txid, 'done');
      else if (p.height && over(p, height)) status.set(p.txid, 'failed');
      else if (await gateway('getMempoolEntry', [p.txid])) status.set(p.txid, 'sent');
      else
        await gateway('submitTxIntent', [keep.get(p.txid)]).then(
          () => status.set(p.txid, 'sent'),
          (e) => {
            if (e.offline) return;
            if (/already admitted/i.test(e.message)) return status.set(p.txid, 'sent');
            // A block may take it between two questions, and then it is refused once.
            status.set(p.txid, p.status === 'sent' && !p.doubted ? 'doubted' : 'refused');
          },
        );
    }
    if (!status.size) return;
    for (const [txid, is] of status) if (['done', 'failed'].includes(is)) keep.drop(txid);
    change((x) => {
      x.incoming = x.incoming.map((p) => {
        const is = status.get(p.txid) ?? p.status;
        return { ...p, status: is === 'doubted' ? 'sent' : is, doubted: is === 'doubted' };
      });
      for (const p of x.incoming) if (p.status === 'sent') p.takenAt ??= now();
      x.incoming = x.incoming.filter((p) => p.status !== 'done'); // from here on it is ordinary money
    });
  }

  /** `taken`: the places this payment uses itself. */
  async function freeSlot(range, taken) {
    for (let wide = 1; wide <= 64; wide *= 4) {
      const tries = Array.from(
        { length: 4 },
        () => range.from + Math.floor(Math.random() * (range.to - range.from) * wide),
      ).filter((s) => !taken.includes(s));
      if (!tries.length) continue;

      // Public nodes do not say whether a place is free. Nearly all are, and the network refuses a payment to one that is not.
      const found = await Promise.all(tries.map((s) => gateway('getSlot', [s]))).catch((e) => {
        if (e.code !== 'unsupported') throw e;
      });
      if (!found) return tries[0];
      const free = found.findIndex((s) => s.empty);
      if (free >= 0) return tries[free];
    }
    throw new Error('The network is busy. Try again in a minute.');
  }

  /** Is there an earlier payment from this safe that may still arrive, from another part of its money? */
  async function another(safe, coin, place) {
    const about = (p) => p.safe === safe;

    // What a payment left in the safe exists only if that payment went through. This is certain whatever a server says of it: if the
    // money is not really there, nothing can be paid from it either. Other tries from the same deposit can then never go through.
    // That a server calls a payment done is not enough for this, because it could hold back both and let the second go later.
    const left = (p) => about(p) && p.rest === place;
    const before = state().pending.find(left) ?? (state().paid ?? []).find(left);
    const settled = before ? state().pending.filter((p) => p.txid === before.txid || shares(p, before)) : [];
    if (settled.length) {
      change((x) => {
        x.pending = x.pending.filter((p) => !settled.some((q) => q.txid === p.txid));
        note(x, before, before.height + 1);
        if (before.doubt) x.news = [...(x.news ?? []), { about: safe, sure: true }];
      });
      for (const p of settled) sent.delete(p.txid);
    }

    const spent = spentBy(state(), { safe, coin });
    if (spent && now() - spent.at < 600_000)
      throw new Error(
        'Your last payment has just gone through. Go back and look at the balance before you send again.',
      );
    const elsewhere = () => state().pending.filter((p) => about(p) && p.coin !== coin);

    // Any account of this wallet may have paid from it.
    for (const from of new Set(elsewhere().map((p) => p.from))) await refresh(from);

    for (const p of (state().past ?? []).filter(about)) {
      const [slot, creation] = p.coin.split(':');
      const [found, there] = await Promise.all([gateway('getTx', [p.txid]), p.held && at(p.held, Number(slot))]);
      if (!found && there && String(there.creation_id) === creation) continue;
      change((x) => {
        x.past = x.past.filter((q) => q.txid !== p.txid);
        x.news = [...(x.news ?? []), { about: safe, sure: !!found }];
      });
    }
    tell(safe);
    return elsewhere().some((p) => !p.doubt) || open(state(), about).some((p) => p.coin !== coin);
  }

  async function previewCall(r) {
    const { address } = me();
    const outs = r.payout ? 2 : 1;
    const coin = `${r.slot_index}:${r.creation_id}`;
    const safe = r.payout ? safeOf(r.opening_hex) : null;

    const here = safe && contractAddress(decodeOpening(r.opening_hex));
    const again = !!safe && (await another(safe, coin, `${here}:${num(r.slot_index)}`));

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

    const range = reset || (trail && trailSlots(r.reset));
    const keep = range ? await freeSlot(range, [num(r.slot_index), num(slots[1])]) : num(slots[0]);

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
        ...(safe && { safe, coin, held: here }),
      },
    );

    if (d.authority !== address) throw new Error('This wallet account is not allowed to authorise that.');

    const [kept, paid] = d.outputs;
    if (safe && !r.terminal && built.has(d.txid))
      Object.assign(built.get(d.txid), { rest: `${kept.address}:${keep}`, kept: num(kept.amount_micronoid) });
    const shown = r.terminal ? kept : paid;

    return {
      txid: d.txid,
      again,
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
  async function sign(index, txid, request, alone = false) {
    if (signer.signHere) return signer.signHere(index, txid, request); // the desktop app proves by itself

    const job = await signer.begin(index, txid, request);
    const proof = !alone && (await prove(job).catch(() => null));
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
      return unhex(bytes);
    };

    const turn = queue.then(run);
    queue = turn.catch(() => {});
    return turn;
  }

  /** Does the network have this payment, in a block or waiting for one? */
  const arrived = async (txid) => {
    for (const where of ['getTx', 'getMempoolEntry']) if (await gateway(where, [txid]).catch(() => null)) return true;
    return false;
  };

  /** Gives a signed payment to the network. If the connection breaks, the same one is sent again, never a new one, so it cannot pay twice. */
  async function handOverTo(txid, bytes) {
    const from = Date.now();
    for (let n = 0; ; n++)
      try {
        return await gateway('submitTxIntent', [bytes]);
      } catch (e) {
        if (/already admitted/i.test(e.message)) return txid;
        const lost = e.offline || e.busy;
        // An earlier try may have arrived although its answer did not. By now it can even be in a block.
        if (n && !lost && (await arrived(txid))) return txid;
        if (lost && n < resend.length && Date.now() - from < RESENDING) {
          await new Promise((r) => setTimeout(r, resend[n]));
          continue;
        }
        throw Object.assign(
          e.offline
            ? new Error('You are offline. NoidSafe finds out by itself whether this payment went out.')
            : plain(e),
          { offline: e.offline, busy: e.busy, signed: true },
        );
      }
  }

  /** Sign and send something that was previewed. One at a time. */
  function send(txid, handOver = false) {
    const run = async () => {
      const b = built.get(txid);
      if (!b) throw new Error('Please check the details again.');

      const s = state();
      const account = me(s);

      if (!(await signer.isOpen())) await unlock();

      const bytes = await sign(account.index, txid, b.request, handOver);

      // Written down before it leaves, because from here on a server could use it whatever it answers.
      const { request, ...note } = b;
      const entry = { ...note, txid, from: account.address, at: now() };

      change((x) => {
        x.pending = [...x.pending.filter((p) => p.txid !== txid), { ...entry, doubt: true }];
      });

      if (handOver) {
        keep.set(txid, bytes);
        built.delete(txid);
        change((x) => {
          x.pending = [...x.pending.filter((p) => p.txid !== txid), entry];
        });
        Promise.resolve(signer.ready(account.index)).catch(() => {}); // for the next one
        return { ...b, bytes: unhex(bytes) };
      }

      const answer = await handOverTo(txid, bytes);

      // A swap has no transaction of its own yet, so nodes may name it differently.
      if (answer !== txid && !b.swap)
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
      // A payment that was signed without internet goes out as well when another account is in use now.
      const { address } = me();
      const others = new Set(
        state()
          .pending.filter((p) => p.offline && p.from !== address)
          .map((p) => p.from),
      );
      await Promise.allSettled([...others].map((from) => refresh(from)));
      return { balance_micronoid: r.total, spendable_micronoid: r.coins.reduce((n, c) => n + c.amount, 0) };
    },
    walletIntroduce: introduce,
    walletTokens: tokens,
    walletNoidOf: noidOf,
    walletPaidFrom: async (safe) => (state().paid ?? []).filter((p) => p.safe === safe),
    /** The deposits of a safe that an unfinished payment used. A new payment from the same one cannot pay twice. */
    walletUnfinished: async (safe) => open(state(), (p) => p.safe === safe && p.coin).map((p) => p.coin),
    walletReceived: received,
    walletPicture: picture,
    walletPreviewToken: previewToken,
    walletPayToken: async (txid) => {
      await send(txid);
      return { txid };
    },
    walletMarkets: markets,
    walletQuote: quote,
    walletPreviewSwap: previewSwap,
    walletSwap: swap,
    walletPreviewPay: preparePay,
    walletPay: async (txid) => {
      const b = await send(txid);
      return { txid, amount_micronoid: b.amount, fee_micronoid: b.fee };
    },
    walletAsk: ask,
    /** A payment that cannot be signed now. It is only a note: the person looks at it again and sends it once there is a connection. */
    walletLater: async (to, amount) => {
      change((x) => {
        x.later = [...(x.later ?? []), { id: `${now()}`, from: me(x).address, to, amount, at: now() }].slice(-20);
      });
    },
    walletForgetLater: async (id) => {
      change((x) => {
        x.later = (x.later ?? []).filter((p) => p.id !== id);
      });
    },
    walletPreviewOffline: prepareOffline,
    walletSignOffline: async (txid) => (await send(txid, true)).bytes,
    walletSigned: async (txid) => unhex(keep.get(txid)),
    walletAccept: accept,
    walletForget: async (txid) => {
      change((x) => {
        x.incoming = x.incoming.filter((p) => p.txid !== txid || p.status !== 'failed');
      });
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
