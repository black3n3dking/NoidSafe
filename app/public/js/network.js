// One client for both the demo network and a real node. Everything a node returns is checked against local rules.
import { applyCall, contractAddress, encodeOpening, toHex } from './contract.js';
import { DAY_BLOCKS, resetOf } from './safe.js';

const PATIENCE = 45_000; // milliseconds for a question. Slow phones and connections get the time they need
const SENDING = 90_000; // and for a finished payment, which is about 90 KB
const TOGETHER = 24; // questions in one request
const PAGES = 60; // of 256 coins at one address
const PROVING = 45_000; // and for a proof
const MAX_PROOF = 1 << 20; // bytes, more than ten times a real one

/** Calls made at the same moment travel together, so a screen costs one round trip. */
export function nodeTransport({ base = '', fetcher = (...a) => fetch(...a) } = {}) {
  let waiting = [];

  async function flush() {
    const calls = waiting;
    waiting = [];
    try {
      let response;
      let body;

      const post = () =>
        fetcher(`${base}/rpc`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(calls.map(({ method, params }) => ({ method, params }))),
          signal: AbortSignal.timeout(calls.some((c) => c.method === 'submitTxIntent') ? SENDING : PATIENCE),
        });

      try {
        // A connection that went idle fails once, at once. Sending the same transaction twice is harmless.
        response = await post().catch((e) => {
          if (e?.name === 'TimeoutError') throw e; // that was long enough
          return post();
        });
      } catch {
        throw Object.assign(new Error('You are offline. NoidSafe will reconnect by itself.'), { offline: true });
      }
      try {
        body = await response.json();
      } catch {
        throw Object.assign(new Error('The NoidSafe server is not answering.'), { offline: true });
      }
      if (!Array.isArray(body))
        throw Object.assign(new Error(body.error ?? 'The NoidSafe server is not answering.'), {
          offline: response.status >= 500,
          busy: response.status === 429,
        });
      calls.forEach((c, i) => {
        const a = body[i];
        if (!a || a.error)
          c.no(
            Object.assign(new Error(a?.error ?? 'The server gave no answer.'), {
              code: a?.code,
              offline: a?.code === 'offline',
              busy: a?.code === 'busy' || /rate limit/i.test(a?.error ?? ''),
            }),
          );
        else c.yes(a.result);
      });
    } catch (e) {
      for (const c of calls) c.no(e);
    }
  }

  return (method, params = []) =>
    new Promise((yes, no) => {
      if (waiting.push({ method, params, yes, no }) === 1) setTimeout(flush, 0);
      else if (waiting.length === TOGETHER) flush();
    });
}

/** Waits and asks again when somebody is busy, instead of telling the person. Nobody should have to press a button twice for that. */
export function patient(
  ask,
  { waits = [1000, 2500, 5000, 10_000], sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {},
) {
  return async (method, params = []) => {
    for (const pause of waits)
      try {
        return await ask(method, params);
      } catch (e) {
        if (!e?.busy) throw e;
        await sleep(pause);
      }
    return ask(method, params);
  };
}

/** Ask one source, and the other as well if the first is slow or cannot answer. A real answer, even a refusal, always counts.
 *  `gaps`: also ask the other what the first does not keep. */
export function either(first, second, wait = 1200, gaps = true) {
  return new Promise((yes, no) => {
    let left = 2;
    let failed = null;
    let started = false;
    const cannot = (e) => e?.offline || e?.busy || e?.code === 'offline' || (gaps && e?.code === 'unsupported');

    const run = (ask, next) =>
      ask().then(yes, (e) => {
        if (!cannot(e)) return no(e);
        if (!failed || e.offline) failed = e;
        if (--left === 0) no(failed);
        else next?.();
      });
    const other = () => {
      if (!started) {
        started = true;
        clearTimeout(timer);
        run(second);
      }
    };

    const timer = setTimeout(other, wait);
    run(first, other).finally(() => {
      if (left === 2) clearTimeout(timer);
    });
  });
}

/** The server answers. When it is slow, busy or gone, the nodes do, and for the next minute they are asked first. */
export function withBackup(server, nodes, { wait = 3000, rest = 60_000, now = Date.now } = {}) {
  let until = 0;
  const ask = (method, params = []) => {
    const one = () => server(method, params);
    const two = () => nodes(method, params);
    if (now() < until) return either(two, one, wait, false);
    return either(
      one,
      () => {
        until = now() + rest;
        return two();
      },
      wait,
      false,
    );
  };
  return Object.assign(ask, { resting: () => now() < until });
}

/**
 * Notices when nobody has answered for a while. Where there is a node on the phone, it is started then, and only then, and answers
 * once it has caught up. As soon as `others` answer again, it is stopped. `useless(time)` tells whether it got nowhere in this time.
 */
export function lastResort(
  others,
  { own = null, start, stop, useless, online = () => true, now = Date.now, patience = 60_000, rest = 120_000 } = {},
) {
  const TELLS = 'getContractProtocol'; // the page asks it every time, and only a node knows. A price also comes from elsewhere.
  const LOOK = 60_000; // how often the others are tried while the own node answers
  let since = 0; // nobody has answered from then on
  let last = 0;
  let started = 0;
  let looked = 0;
  let notBefore = 0;
  const cannot = (e) => e?.offline || e?.code === 'offline';

  const sleep = () => {
    if (started) stop();
    started = 0;
  };
  const back = () => {
    since = last = 0;
    sleep();
  };
  const down = () => !!since && now() - since >= patience;

  /** `asked`: when the question was put. A silent server takes half a minute to fail, and that time counts too. */
  function failed(asked) {
    // Without internet there is nobody to reach. After a pause the count starts again, because the phone may have slept.
    if (!online()) return started ? undefined : back();
    if (!since || (!started && asked - last > 2 * patience)) since = asked;
    last = now();
    if (!own || started || !down() || now() < notBefore) return;
    started = looked = now();
    start();
  }

  async function giveUp() {
    const from = started;
    if (!(await useless(now() - from)) || started !== from) return;
    sleep();
    notBefore = now() + rest;
  }

  const ask = async (method, params = []) => {
    if (started) {
      try {
        const answer = await own(method, params);
        if (now() - looked >= LOOK) {
          looked = now();
          others(TELLS, []).then(back, () => {});
        }
        return answer;
      } catch (e) {
        if (!cannot(e)) throw e;
        await giveUp();
      }
    }
    const asked = now();
    try {
      const answer = await others(method, params);
      if (method === TELLS) back();
      return answer;
    } catch (e) {
      if (method === TELLS && cannot(e)) failed(asked);
      throw e;
    }
  };
  return Object.assign(ask, { down, started: () => !!started });
}

/** A server that can prove is quicker for most phones. One that cannot says so once, and is never sent a job. */
export function remoteProver({ base = '', fetcher = (...a) => fetch(...a) } = {}) {
  let able = null;

  const ask = () =>
    fetcher(`${base}/health`, { signal: AbortSignal.timeout(5000) })
      .then((r) => r.json())
      .then(({ prover }) => prover !== false)
      .catch(() => true);

  return async (job) => {
    if (!(await (able ??= ask()))) throw new Error('This server does not prove.');

    const post = () =>
      fetcher(`${base}/prove`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: job,
        signal: AbortSignal.timeout(PROVING),
      });

    const r = await post().catch(post);
    if (!r.ok) throw new Error('The prover is busy.');
    if (Number(r.headers?.get('content-length')) > MAX_PROOF) throw new Error('The prover sent something else.');
    const answer = new Uint8Array(await r.arrayBuffer());
    if (answer.length > MAX_PROOF) throw new Error('The prover sent something else.');
    return answer;
  };
}

const FEE_MOVES = 10_000; // 0.01 NOID. The network fee may move that much after somebody has looked at it, without asking again
const EDGE = 4; // a signed call must still mean the same thing if it is confirmed a few blocks late

const same = (a, b) =>
  (a?.address ?? null) === (b?.address ?? null) && (a?.amount_micronoid ?? null) === (b?.amount_micronoid ?? null);

function safeNumber(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('The node returned a number this app cannot handle safely.');
  return n;
}

const AGAIN = 'An earlier payment may still arrive. Go back and review once more.';

export class Network {
  /** `checkHeight` refuses a block number that does not fit the clock. See clock.js. */
  constructor(rpc, { checkHeight = async () => {} } = {}) {
    this.rpc = rpc;
    this.checkHeight = checkHeight;
    this.registered = new Map(); // the terms a node was told, and until when it need not hear them again
  }

  async height() {
    const height = this.usable(await this.rpc('getContractProtocol'));
    await this.checkHeight(height);
    return height;
  }

  usable(protocol) {
    if (protocol.abi_version !== 3 || !protocol.runtime_available)
      throw Object.assign(new Error('The network connection is still catching up. Try again in a minute.'), {
        offline: true, // it cannot answer yet, so what was saved stays on the screen
      });
    return safeNumber(protocol.tip_height);
  }

  async status() {
    const [protocol, active, addresses, balance] = await Promise.all(
      ['getContractProtocol', 'walletActiveAddress', 'walletListAddresses', 'walletGetBalance'].map((m) => this.rpc(m)),
    );

    const height = this.usable(protocol);
    await this.checkHeight(height);
    return {
      height,
      active: active.address,
      addresses,
      balance: safeNumber(balance.spendable_micronoid),
      total: safeNumber(balance.balance_micronoid),
    };
  }

  /** Some servers offer fewer methods. Those only cost us history, never correctness. */
  async optional(method, params, otherwise) {
    try {
      return await this.rpc(method, params);
    } catch (e) {
      if (e.code === 'unsupported') return otherwise;
      throw e;
    }
  }

  /** Give the node the terms so it keeps their history, and insist that it derives the same address we did. */
  async register(definition) {
    const opening = toHex(encodeOpening(definition));
    if (this.registered.get(opening) > Date.now()) return opening;
    const info = await this.optional('walletWatchObject', [opening], null);
    if (info && (info.opening_hex !== opening || info.address !== contractAddress(definition)))
      throw new Error('The node disagrees about these contract terms. Nothing was sent.');
    // Public nodes keep no history. The own node of the desktop app may, once it has caught up, so ask again now and then.
    this.registered.set(opening, info ? Infinity : Date.now() + 60_000);
    return opening;
  }

  /** The money at one address, with the heights of the answers, so that several addresses can be compared at the same block. */
  async coins(definition) {
    const opening = await this.register(definition);
    const found = [];
    const heights = [];
    let from = 0;
    for (let page = 0; from !== null && page < PAGES; page++) {
      const r = await this.rpc('getObjectInstances', [opening, from, 256]);
      if (r.height != null) heights.push(safeNumber(r.height));
      for (const c of r.slots)
        if (!c.empty)
          found.push({
            slot: safeNumber(c.slot_index),
            creationId: String(c.creation_id),
            amount: safeNumber(c.value),
            definition,
          });
      from = r.next_slot ?? null;
    }
    return Object.assign(found, { heights, more: from !== null });
  }

  /** Which of these places hold at least so much? One plain question for each, and nothing is registered anywhere. */
  async filled(places, addressOf, least) {
    const lists = await Promise.all(places.map((p) => this.rpc('getSlotsByOwner', [addressOf(p)])));
    return places.filter((_, i) => lists[i].some((c) => !c.empty && c.value >= least));
  }

  async knownStates(definition) {
    const r = await this.optional('walletListObjectStates', [await this.register(definition), null, 64], {
      states: [],
    });

    return r.states.filter((x) => x.has_balance).map((x) => x.object.state.map(String));
  }

  /** Calls this node has kept for these rules, whatever the counters were at the time. */
  async history(definition) {
    const opening = await this.register(definition);
    const found = [];

    for (let cursor = null, page = 0; page < 10; page++) {
      const r = await this.optional('walletListObjectReceipts', [opening, cursor, 64], {
        entries: [],
        next_cursor: null,
      });

      for (const e of r.entries)
        if (e.canonical)
          found.push({
            height: safeNumber(e.height),
            txid: String(e.txid),
            terminal: !!e.terminal,
            authority: e.authority,
            recovery: e.height >= definition.deadline_height,
            input: safeNumber(e.input_micronoid),
            fee: safeNumber(e.fee_micronoid),
            retained: safeNumber(e.retained_micronoid),
            payout: e.payout && { address: e.payout.address, amount: safeNumber(e.payout.amount_micronoid) },
          });
      cursor = r.next_cursor;
      if (!cursor) break;
    }
    return found;
  }

  /** An ordinary payment from this wallet. `amount` may be 'max'. */
  async previewPay(to, amount) {
    const p = await this.rpc('walletPreviewPay', [to, amount]);
    return {
      txid: p.txid,
      to,
      asked: amount,
      fee: safeNumber(p.fee_micronoid),
      amount: safeNumber(p.amount_micronoid),
      again: !!p.again,
    };
  }

  /** Sends what was reviewed. The coins behind it may have moved since, so it is worked out again, and only the same amount for
   *  the same fee or less may go out without another look. */
  async pay(seen) {
    const now = await this.previewPay(seen.to, seen.asked);
    const moved = Math.abs(now.amount - seen.amount); // only “everything” may move, and only by what the fee did
    if (now.fee > seen.fee + FEE_MOVES || moved > (seen.asked === 'max' ? FEE_MOVES : 0))
      throw new Error('The details changed while you were reviewing. Please check them again.');
    if (now.again && !seen.again) throw new Error(AGAIN);
    return this.rpc('walletPay', [now.txid]);
  }

  async fund(definition, amount) {
    await this.register(definition);
    return this.pay(await this.previewPay(contractAddress(definition), amount));
  }

  async preview(coin, { payout = null, terminal = false }) {
    const request = {
      opening_hex: await this.register(coin.definition),
      slot_index: coin.slot,
      creation_id: coin.creationId,
      amount: coin.amount,
      terminal,
      deadline: coin.definition.deadline_height,
      reset: resetOf(coin.definition),
      payout: payout && { address: payout.address, amount_micronoid: payout.amount },
    };

    const p = await this.rpc('previewObjectCall', [request]);

    const fee = safeNumber(p.fee_micronoid);
    const height = safeNumber(p.call_height);
    await this.checkHeight(height - 1);

    const local = applyCall(coin.definition, {
      height,
      amount: coin.amount,
      fee,
      terminal,
      payout,
      creationId: coin.creationId,
      slot: coin.slot,
      retainedSlot: p.keep_slot,
    });

    const edge = [coin.definition.deadline_height, request.reset?.at].find((at) => at > height && at - height < EDGE);
    if (edge) {
      const e = new Error(
        `This safe ${edge === request.reset?.at ? 'resets its limit' : 'ends'} in a moment. Try again in two minutes.`,
      );

      e.wait = true;
      throw e;
    }

    const agrees =
      p.terminal === terminal &&
      p.authority === local.authority &&
      p.recovery === local.recovery &&
      (terminal
        ? p.successor == null
        : p.successor?.address === contractAddress(local.successor) &&
          p.retained_micronoid === local.retained &&
          same(p.payout, request.payout));

    if (!agrees) throw new Error("The node's preview does not match what you asked for. Nothing was sent.");
    const resetsAt = local.successor && request.reset ? Number(local.successor.state[1]) : null;
    if (resetsAt > Math.max(height + request.reset?.period + DAY_BLOCKS, request.reset?.at))
      throw new Error('The next reset would be too far away. Nothing was sent.');
    return { request, txid: p.txid, again: !!p.again, height, fee, resetsAt, ...local };
  }

  /** What only the wallet on this device knows of a safe: the deposits that an unfinished payment used, and the payments that went through. */
  async noted(definition) {
    const safe = contractAddress({ ...definition, state: definition.state.map(() => '0') });
    const ask = (method) => this.rpc(method, [safe]).catch(() => []);
    const [unfinished, paid] = await Promise.all([ask('walletUnfinished'), ask('walletPaidFrom')]);
    return {
      unfinished,
      paid: paid.map((p) => ({
        height: p.height,
        txid: p.txid,
        terminal: false,
        authority: p.from,
        recovery: false,
        fee: p.fee,
        retained: p.kept,
        payout: { address: p.to, amount: p.amount },
      })),
    };
  }

  /** Submit a reviewed call. Blocks arrive every 30 seconds, so take a fresh preview and only continue if nothing you saw has changed. */
  async submit(coin, action, reviewed) {
    const now = await this.preview(coin, action);
    if (
      now.fee > reviewed.fee + FEE_MOVES ||
      now.authority !== reviewed.authority ||
      now.recovery !== reviewed.recovery ||
      now.retained < reviewed.retained - FEE_MOVES ||
      now.closesTo !== reviewed.closesTo ||
      Math.abs(now.resetsAt - reviewed.resetsAt) > DAY_BLOCKS
    ) {
      const e = new Error('The details changed while you were reviewing. Please check them again.');
      e.changed = true;
      throw e;
    }

    if (now.again && !reviewed.again) throw new Error(AGAIN);

    const r = await this.rpc('walletCallObject', [
      {
        ...now.request,
        expected_txid: now.txid,
        expected_call_height: now.height,
        expected_authority: now.authority,
        expected_recovery: now.recovery,
      },
    ]);

    return { txid: r.transaction.txid, height: now.height, successor: now.successor };
  }
}
