// Which questions about the blockchain NoidSafe asks a node, and how. The server and the Cloudflare Worker use this for their
// visitors. The Android app uses it itself when it talks to a node directly.
import { isAddress } from './address.js';
import { believable } from './clock.js';

// Public blockchain reads, plus sending something that is already signed. Nothing here can reach the node's own wallet.
// Visitors who ask the same thing at the same moment share one answer. "tip" answers may also be reused for a second.
const TIP = new Set(['getContractProtocol', 'getEpochAnchor', 'estimateFeeDetailed']);

const DAY = 2880; // blocks
const READS = new Set([
  ...TIP,
  'getNativeHoldings',
  'getNativeMarket',
  'getObjectInstances',
  'walletListObjectStates',
  'walletListObjectReceipts',
  'getSlotsByOwner',
  'getSlot',
  'getTx',
  'getMempoolEntry',
  'walletWatchObject',
]);

const EACH = new Set(['getSlotHintsSalted', 'submitTxIntent']);
const TOKENS = new Set(['getNativeHoldings', 'getNativeMarket']);
const HISTORY = new Set(['walletWatchObject', 'walletListObjectStates', 'walletListObjectReceipts']);

const env = globalThis.process?.env ?? {}; // Cloudflare may have none

const PRICE =
  env.NOIDSAFE_PRICE_URL ??
  'https://api.coingecko.com/api/v3/simple/price?ids=parano1d&vs_currencies=usd,eur,gbp,jpy,cny,inr,ngn,zar,brl,aed&include_last_updated_at=true';

/** The market price in every currency on offer, or null. A web page cannot give the name of its program, a server has to. */
export const askPrice = (fetcher = (...a) => fetch(...a), headers = {}) =>
  fetcher(PRICE, { headers, signal: AbortSignal.timeout(8000) })
    .then((r) => r.json())
    .then(({ parano1d: { last_updated_at: at, ...all } }) => {
      const rates = Object.fromEntries(Object.entries(all).filter(([, v]) => v > 0 && Number.isFinite(v)));
      return rates.usd && Date.now() / 1000 - at < 86_400 ? { usd: rates.usd, rates, at: at * 1000 } : null;
    })
    .catch(() => null);

const MEDIA = env.NOIDSAFE_MEDIA_URL ?? 'https://tradedata.parano1d.org';
const EXPLORER = env.NOIDSAFE_EXPLORER_URL ?? 'https://noidexplorer.org/api/v1';
const HOUR = 3_600_000;
const TXID = /^[0-9a-f]{64}$/;

const BEHIND = 3; // blocks. A node that lacks more than that no longer follows the network
const LOOK = 15_000; // how long it is known which nodes keep up
const HURRY = 12_000; // for one node, when there is another to ask
const SLOWLY = 60_000; // for a finished payment, which is large for a slow connection
const AT_ONCE = 6; // questions to the nodes. They refuse whoever asks many in one moment
const BURST = 20; // questions that one node takes in a moment, and then so many more in each second
const EACH_SECOND = 8;
const TIRED = 3_000; // a node that has refused is left alone for so long
const WAITING = 25_000; // for a turn, before the person hears that the network is busy

/** Cloudflare keeps a good answer for so many seconds, for all visitors nearby. Everybody else ignores this. */
const keep = (seconds) => ({ cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': seconds, '300-599': -1 } } });
const SAME = 3000; // how long the Worker gives everybody the same height of the chain

const MOST = 8 << 20; // bytes of one answer
const MOST_PICTURE = 400_000;

/** The text of an answer, but never more than a phone or a server can hold. */
async function limited(r) {
  if (!r.body?.getReader) return r.text(); // the Android app has already counted
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > MOST) {
      reader.cancel().catch(() => {});
      throw new Error('This answer is too large to be real.');
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * Answers the app's questions. nodeUrls: tried in order. watches, plans and lists: may this visitor do one more of these?
 * Visitors share answers, so one gateway serves them all. On Cloudflare each request needs its own, because one request may not
 * wait there for what another one started: then `shared` is false, and only finished answers in `memory` are kept.
 * `memory` also holds the last height of each node.
 */
export function createGateway({
  nodeUrls,
  timeout = 20_000,
  reuse = 1000,
  watches = () => true,
  plans = () => true,
  lists = () => true,
  shared = true,
  same = SAME,
  explorer = EXPLORER,
  fetcher = (...a) => fetch(...a),
  memory = { best: 0, price: null, triedAt: 0, gotAt: 0 },
}) {
  const cache = new Map();
  const names = new Map();
  const watched = new Set(); // opening a safe again costs nothing

  const several = nodeUrls.length > 1;
  const patience = several ? Math.min(timeout, HURRY) : timeout;

  let id = 0;
  let asking = null;
  let looking = null;

  let free = AT_ONCE;
  const line = [];
  /** Nodes count how many questions come in one moment, so a few go at a time and the others wait for their turn. */
  async function inTurn(run) {
    if (free > 0) free--;
    else await new Promise((go) => line.push(go));
    try {
      return await run();
    } finally {
      const next = line.shift();
      if (next) next();
      else free++;
    }
  }

  const ask = (...question) => inTurn(() => askNow(...question));
  async function askNow(url, method, params, wait = patience) {
    const r = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(wait),
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: `paranoid_${method}`, params }),
    });

    // Creation numbers can be larger than JavaScript can count, so they travel as text.
    return JSON.parse((await limited(r)).replace(/"creation_id":\s*(\d+)/g, '"creation_id":"$1"'));
  }

  /* A node can stop following the network and still answer. It then knows nothing of a payment that was confirmed long ago, and a new
     payment handed to it goes nowhere. So the nodes are compared every few seconds, and one that is behind is not asked. */
  async function compare() {
    const tips = nodeUrls.map(() => null);
    const all = nodeUrls.map(async (url, i) => {
      const tip = Number((await ask(url, 'getContractProtocol', [], 3000)).result?.tip_height);
      if (!Number.isSafeInteger(tip)) throw new Error('No height.');
      tips[i] = tip;
      if (!believable(tip)) throw new Error('Not the height of now.');
    });
    // One that hangs holds up nobody for long.
    await Promise.any(all).catch(() => {});
    await Promise.race([Promise.allSettled(all), new Promise((r) => setTimeout(r, 700))]);

    // One that did not answer now may still be known to be behind.
    const before = memory.tips ?? [];
    memory.tips = tips.map((tip, i) => tip ?? before[i] ?? null);
    memory.lookedAt = Date.now();
  }

  /** The nodes that keep up with the network, the one that answered last first. */
  async function following() {
    if (several && Date.now() - (memory.lookedAt ?? 0) >= LOOK)
      await (looking ??= compare().finally(() => (looking = null)));
    const tips = memory.tips ?? [];
    const order = nodeUrls.map((_, i) => (memory.best + i) % nodeUrls.length);
    const possible = tips.filter((t) => t != null && believable(t));
    if (!possible.length) return order;
    const newest = Math.max(...possible);
    return order.filter((i) => tips[i] == null || (tips[i] <= newest && newest - tips[i] <= BEHIND));
  }

  const saysNo = (a) => a.error && String(a.error.data ?? a.error.message ?? 'unknown error');

  /** Every node that keeps up gets the payment, so that it does not depend on one of them to pass it on. */
  async function submit(params) {
    const nodes = await following();
    if (nodes.length < 2) return relay('submitTxIntent', params);

    const answers = [];
    const all = nodes.map(async (at, i) => {
      answers[i] = await ask(nodeUrls[at], 'submitTxIntent', params, SLOWLY);
      if (answers[i].error) throw new Error('Refused.');
    });
    await Promise.any(all).catch(() => {});
    await Promise.race([Promise.allSettled(all), new Promise((r) => setTimeout(r, 1500))]);

    const heard = answers.filter((a) => a && !/rate limit/i.test(saysNo(a) || ''));
    const yes = heard.find((a) => !a.error);
    if (yes) return { result: yes.result };
    const no = heard.map(saysNo);
    if (no.length)
      return { error: `The network said: ${(no.find((t) => /already admitted/i.test(t)) ?? no[0]).slice(0, 300)}` };
    return relay('submitTxIntent', params);
  }

  /** How many questions a node would take right now. What it said last counts more than our own guess. */
  function room(at) {
    const r = ((memory.room ??= {})[at] ??= { left: BURST, at: Date.now() });
    r.left = Math.min(BURST, r.left + ((Date.now() - r.at) / 1000) * EACH_SECOND);
    r.at = Date.now();
    return r;
  }

  /** The first of these nodes that has time for one more question. Null if none has for a long while. */
  async function whoHasTime(nodes) {
    for (const since = Date.now(); Date.now() - since < WAITING;) {
      const at = nodes.find((n) => Date.now() - (memory.tired?.[n] ?? 0) >= TIRED && room(n).left >= 1);
      if (at !== undefined) {
        room(at).left--;
        return at;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  }

  async function relay(method, params) {
    const nodes = await following();
    const lost = new Set(); // nodes that gave no answer
    let again = true; // an idle connection may have been closed just now. That shows at once, and a second try opens a new one
    for (;;) {
      const left = nodes.filter((n) => !lost.has(n));
      if (!left.length) return { error: 'The Parano1d network cannot be reached right now.', code: 'offline' };
      const at = await whoHasTime(left);
      if (at === null) return { error: 'The network is busy. Try again in a moment.', code: 'busy' };

      let answer;
      const began = Date.now();
      try {
        answer = await ask(nodeUrls[at], method, params, method === 'submitTxIntent' ? SLOWLY : undefined);
      } catch {
        if (again && left.length === 1 && Date.now() - began < 1000) again = false;
        else lost.add(at);
        continue;
      }
      const text = saysNo(answer);
      if (/rate limit/i.test(text ?? '')) {
        memory.tired = { ...memory.tired, [at]: Date.now() };
        room(at).left = 0;
        continue;
      }
      memory.best = at;
      if (!answer.error) return { result: answer.result };
      if (
        answer.error.code === -32601 ||
        ((HISTORY.has(method) || TOKENS.has(method) || method === 'prepareNativeIntent') &&
          /not allowed|not permitted|not available|unsupported|forbidden|blocked/i.test(text))
      )
        return { error: 'This server does not keep that history.', code: 'unsupported' };
      return { error: `The network said: ${text.slice(0, 300)}` };
    }
  }

  /** The market price, asked for at most every five minutes whatever the number of visitors. */
  async function usd() {
    if (
      PRICE &&
      Date.now() - memory.triedAt > (memory.gotAt === memory.triedAt && memory.triedAt ? 5 * 60_000 : 30_000)
    ) {
      memory.triedAt = Date.now();
      asking = askPrice(fetcher, { 'user-agent': 'price-reader/1.0' }).then((found) => {
        if (!found) return;
        memory.price = found;
        memory.gotAt = memory.triedAt;
      });
    }
    await asking;
    return { result: memory.price }; // with its date, so an old price is shown as old
  }

  /** A token's published name. The app checks it against the blockchain, so this server cannot invent one. */
  async function tokenInfo([hash]) {
    if (!/^[0-9a-f]{64}$/.test(hash)) return { error: 'Bad request.' };
    if (!names.has(hash)) {
      if (names.size > 5000) names.clear();
      names.set(
        hash,
        fetcher(`${MEDIA}/metadata/${hash}.json`, {
          ...keep(86_400),
          signal: AbortSignal.timeout(8000),
          redirect: 'manual',
        })
          .then(async (r) => {
            const t = r.ok ? await r.text() : '';
            return t.length < 20_000 ? JSON.parse(t || 'null') : null;
          })
          .catch(() => null),
      );
      if (shared)
        names.get(hash).then((v) => setTimeout(() => names.delete(hash), v ? 24 * HOUR : 10 * 60_000).unref());
    }
    return { result: await names.get(hash) };
  }

  /** What an address holds in tokens, from the block explorer. Public nodes do not say it, and nothing here can be checked. */
  async function tokenList([address]) {
    const none = { error: 'This server cannot list tokens.', code: 'unsupported' };
    if (!explorer) return none;
    if (!isAddress(address)) return { error: 'Bad request.' };
    try {
      const r = await fetcher(`${explorer}/native/holdings/${address}`, {
        signal: AbortSignal.timeout(8000),
        redirect: 'manual',
      });
      const text = r.ok ? await limited(r) : '';
      if (text.length > 1_000_000) return none;
      const { tokens } = JSON.parse(text);
      return {
        result: tokens
          .filter((t) => /^[0-9a-f]{64}$/.test(t.asset_id) && /^\d{1,30}$/.test(t.units))
          .slice(0, 200)
          .map((t) => ({
            asset: t.asset_id,
            units: t.units,
            symbol: String(t.media?.symbol ?? '').slice(0, 20) || null,
            picture: TXID.test(t.media?.image_hash) ? t.media.image_hash : null,
            // Only prices with money behind them. The price of a last trade could be made up by selling to oneself.
            price:
              /^(pool|curve)$/.test(t.price_source) &&
              /^[1-9]\d{0,19}$/.test(t.price?.noid) &&
              /^[1-9]\d{0,19}$/.test(t.price?.tokens)
                ? { noid: t.price.noid, tokens: t.price.tokens, pool: t.price_source === 'pool' }
                : null,
          })),
      };
    } catch {
      return none;
    }
  }

  /** The last few hundred entries of a list that the explorer gives in parts. */
  async function lately(path, name) {
    const part = (offset) => look(`${path}/${name}?limit=100&offset=${offset}`);
    const first = await part(0);
    const more = [];
    for (let at = 100; at < Math.min(first.total ?? 0, 2000); at += 100) more.push(part(at).then((x) => x[name]));
    return [...first[name], ...(await Promise.all(more)).flat()];
  }

  /** The single balances an address may have of a token, from the block explorer. The app looks each up on the blockchain. */
  async function tokenNotes([address, asset]) {
    const none = { error: 'This server cannot list tokens.', code: 'unsupported' };
    if (!explorer) return none;
    if (!isAddress(address) || !TXID.test(asset)) return { error: 'Bad request.' };
    try {
      const [about, transfers, trades] = await Promise.all([
        look(`/native/asset/${asset}`),
        lately(`/native/asset/${asset}`, 'transfers'),
        lately(`/native/asset/${asset}`, 'trades'),
      ]);
      const moves = transfers.filter(
        (t) => TXID.test(t.txid) && (t.from === address || t.to?.some((x) => x.owner === address)),
      );
      const txids = moves.slice(0, 20).map((t) => t.txid);
      if (about.creator === address && TXID.test(about.created_txid)) txids.push(about.created_txid); // may include a first purchase
      const results = await Promise.all(
        txids.map((txid) =>
          look(`/tx/${txid}`).then(
            (x) => x.native.token_outputs,
            () => [],
          ),
        ),
      );
      const all = [
        ...results.flat(),
        ...moves.slice(20).flatMap((t) => t.to ?? []), // without what came back to the sender
        ...trades.flatMap((t) => t.payouts ?? []),
      ];
      const notes = new Map();
      for (const x of all) {
        const unlock = String(x.unlock_height ?? 0);
        if (x.owner !== address || (x.asset_id ?? asset) !== asset) continue;
        if (/^[1-9]\d{0,19}$/.test(x.units) && /^\d{1,15}$/.test(unlock))
          notes.set(`${x.units} ${unlock}`, { units: x.units, unlock_height: unlock });
      }
      return { result: [...notes.values()].slice(0, 200) };
    } catch {
      return none;
    }
  }

  /** What a token trades at, on the DEX or on its launchpad. Null for anything else. */
  function marketOf(a) {
    const whole = (x) => /^[1-9]\d{0,18}$/.test(x);
    const { kind, noid_side: noid, token_side: tokens } = a?.market ?? {};
    if (a?.kind !== 'token' || !TXID.test(a.asset_id) || !whole(tokens)) return null;
    const pool = kind === 33 && whole(noid) && { kind: 'pool', noid, tokens };
    const curve = kind === 49 && whole(a.initial_supply) && { kind: 'curve', supply: a.initial_supply, left: tokens };
    if (!pool && !curve) return null;
    return {
      asset: a.asset_id,
      symbol: String(a.media?.symbol ?? '').slice(0, 20) || null,
      picture: TXID.test(a.media?.image_hash) ? a.media.image_hash : null,
      market: pool || curve,
    };
  }

  /** How much NOID was traded for each token in the last 30 days, and on how many of them. The explorer only knows it since the
   *  launch, which would keep a token at the top that nobody trades any more. Worked out once an hour, with few questions: what
   *  was traded in a month is never more than since the launch, so the end of the list needs no look. */
  async function months(assets) {
    const now = Math.max(...assets.map((a) => a.market?.height ?? 0));
    const from = now - 30 * DAY;
    const all = assets.slice(0, 30).map((a) => ({ id: a.asset_id, noid: 0, days: new Set(), at: 0, seen: now }));
    let left = 42; // Cloudflare allows 50 questions for one answer
    const turn = async (t) => {
      const { trades } = await look(`/native/asset/${t.id}/trades?limit=100&offset=${t.at}`, 1800);
      for (const x of trades) {
        const n = Number(x.side === 'buy' ? x.spent_input_units : x.output_units);
        if (!(x.height > from) || !Number.isSafeInteger(n) || n < 0) continue;
        t.noid += n;
        t.days.add(Math.floor((now - x.height) / DAY));
      }
      t.at += 100;
      t.seen = trades.at(-1)?.height ?? from;
      t.over = trades.length < 100 || !(t.seen > from);
    };
    // One look at each, then the busy ones again for as long as there are questions left.
    for (let queue = all; queue.length && left > 0; queue = all.filter((t) => !t.over)) {
      const next = queue.slice(0, left);
      left -= next.length;
      await Promise.all(
        [1, 2, 3, 4].map(async () => {
          for (let t; (t = next.shift());) await turn(t);
        }),
      );
    }
    // Whoever is too busy to be counted to the end is taken to go on like that.
    const share = (t) => (t.over ? 1 : (30 * DAY) / Math.max(1, now - t.seen));
    return Object.fromEntries(
      all.map((t) => [t.id, { noid: Math.round(t.noid * share(t)), days: Math.min(30, t.days.size * share(t)) }]),
    );
  }

  /** Every token that can be traded, from the block explorer. First come those that were traded much, and on many days, in the last
   *  month, so that one busy day does not bring a new token to the top. */
  async function tokenMarkets() {
    if (!explorer) return { error: 'Swaps are not available here. See Settings, Network.', code: 'unsupported' };
    if (Date.now() - (memory.markets?.at ?? 0) < 10_000) return { result: memory.markets.list };
    try {
      const { assets } = await look('/native/assets?kind=token&sort=volume&limit=100', 10);
      if (Date.now() - (memory.months?.at ?? 0) > 3_600_000 && Date.now() - (memory.monthsTried ?? 0) > 60_000) {
        memory.monthsTried = Date.now();
        const found = await months(assets).catch(() => null);
        if (found) memory.months = { at: Date.now(), found };
      }
      const month = (t) => memory.months?.found[t.asset];
      const worth = (t) => (month(t) ? month(t).noid * month(t).days : -1);
      const list = assets
        .map(marketOf)
        .filter(Boolean)
        .map((t) => ({ ...t, month: month(t)?.noid ?? null }))
        .sort((a, b) => worth(b) - worth(a));
      memory.markets = { at: Date.now(), list };
      return { result: list };
    } catch {
      return memory.markets
        ? { result: memory.markets.list }
        : { error: 'The prices cannot be reached right now.', code: 'busy' };
    }
  }

  async function tokenMarket([asset]) {
    if (!TXID.test(asset)) return { error: 'Bad request.' };
    if (!explorer) return { error: 'Swaps are not available here. See Settings, Network.', code: 'unsupported' };
    try {
      return { result: marketOf(await look(`/native/asset/${asset}`, 3)) };
    } catch {
      return { error: 'The prices cannot be reached right now.', code: 'busy' };
    }
  }

  /** How a trade ended. Nodes do not say it, because a block settles many trades in one transaction of its own. */
  async function tradeResult([asset, id, since]) {
    if (!TXID.test(asset) || !TXID.test(id) || !Number.isSafeInteger(since)) return { error: 'Bad request.' };
    if (!explorer) return { result: null };
    try {
      let t = null;
      // The newest first, and no further back than when it was signed.
      for (let at = 0; !t && at < 1000; at += 100) {
        const { trades } = await look(`/native/asset/${asset}/trades?limit=100&offset=${at}`, 3);
        t = trades.find((x) => x.authorization_id === id);
        if (trades.length < 100 || trades.at(-1).height < since) break;
      }
      return {
        result: t
          ? {
              height: t.height,
              spent: t.spent_input_units,
              output: t.output_units,
              fee: t.network_fee_micronoid,
              block: t.group_txid,
            }
          : null,
      };
    } catch {
      return { result: null };
    }
  }

  /** The picture of a token, named by its own hash, which the app checks. */
  async function tokenPicture([hash]) {
    if (!TXID.test(hash)) return { error: 'Bad request.' };
    try {
      const r = await fetcher(`${MEDIA}/images/${hash}.png`, {
        ...keep(30 * 86_400), // its name is its content
        signal: AbortSignal.timeout(8000),
        redirect: 'manual',
      });
      const bytes = r.ok && Number(r.headers.get('content-length') ?? 0) <= MOST_PICTURE && (await r.arrayBuffer());
      if (!bytes || bytes.byteLength > MOST_PICTURE) return { result: null };
      let text = '';
      for (const b of new Uint8Array(bytes)) text += String.fromCharCode(b);
      return { result: btoa(text) };
    } catch {
      return { result: null };
    }
  }

  async function look(path, seconds = 0) {
    const r = await fetcher(`${explorer}${path}`, {
      signal: AbortSignal.timeout(8000),
      redirect: 'manual',
      ...(seconds && keep(seconds)),
    });
    return JSON.parse(r.ok ? await limited(r) : '');
  }

  /** What an address received lately, and in which transactions, from the block explorer. Nodes keep no such list. */
  async function received([address]) {
    const none = { error: 'This server cannot list what an address received.', code: 'unsupported' };
    if (!explorer) return none;
    if (!isAddress(address)) return { error: 'Bad request.' };
    try {
      // First how far the explorer has read, then the lists, so they never lack a payment below `height`.
      const { as_of_height: height, tokens } = await look(`/native/holdings/${address}`);
      const held = tokens.filter((t) => TXID.test(t.asset_id)).slice(0, 20);

      const [{ transactions }, ...moves] = await Promise.all([
        look(`/address/${address}?page_size=100`),
        // An explorer page about an address leaves its tokens out, so each token is asked for its own transfers.
        ...held.map((t) => look(`/native/asset/${t.asset_id}/transfers?limit=100`).catch(() => ({ transfers: [] }))),
      ]);

      const noid = transactions
        .filter((t) => TXID.test(t.txid) && /^[1-9]\d{0,15}$/.test(t.address_delta_micronoid))
        .map((t) => ({
          txid: t.txid,
          height: t.height,
          from: t.coinbase ? null : t.input_owner,
          amount: Number(t.address_delta_micronoid),
        }));

      const token = held.flatMap((asset, i) =>
        (moves[i].transfers ?? []).flatMap((t) => {
          if (t.kind !== 'transfer' || t.from === address || !TXID.test(t.txid)) return [];
          const units = t.to.filter((x) => x.owner === address).reduce((n, x) => n + BigInt(x.units), 0n);
          const symbol = String(asset.media?.symbol ?? '').slice(0, 20) || null;
          return units > 0n
            ? [{ txid: t.txid, height: t.height, from: t.from, asset: asset.asset_id, units: String(units), symbol }]
            : [];
        }),
      );
      return { result: { height, noid, token } };
    } catch {
      return none;
    }
  }

  async function plan([owner, request]) {
    if (request?.action !== 'transfer_token' || typeof owner !== 'string')
      return { error: 'NoidSafe does not use that method.' };
    return relay('prepareNativeIntent', [owner, request]);
  }

  function call(c, who) {
    if (c?.method === 'price') return usd();
    if (c?.method === 'tokenInfo' && Array.isArray(c.params)) return tokenInfo(c.params);
    if (c?.method === 'tokenList' && Array.isArray(c.params)) return tokenList(c.params);
    if (c?.method === 'tokenPicture' && Array.isArray(c.params)) return tokenPicture(c.params);
    if (c?.method === 'tokenNotes' && Array.isArray(c.params))
      return lists(who) ? tokenNotes(c.params) : { error: 'Too many questions at once. Wait a minute.' };
    const market = { tokenMarkets, tokenMarket, tradeResult };
    if (Object.hasOwn(market, c?.method) && Array.isArray(c.params))
      return lists(who) ? market[c.method](c.params) : { error: 'Too many questions at once. Wait a minute.' };
    if (c?.method === 'received' && Array.isArray(c.params))
      return lists(who) ? received(c.params) : { error: 'Too many questions at once. Wait a minute.' };
    if (c?.method === 'prepareNativeIntent' && Array.isArray(c.params))
      return plans(who) ? plan(c.params) : { error: 'Too many payments at once. Wait a minute.' };
    const each = EACH.has(c?.method);
    if (!(each || READS.has(c?.method)) || !Array.isArray(c.params))
      return { error: 'NoidSafe does not use that method.' };
    const key = !each && JSON.stringify([c.method, c.params]);
    if (key && cache.has(key)) return cache.get(key);
    const safe = c.method === 'walletWatchObject' && key;
    if (safe && !watched.has(safe) && !watches(who))
      return { error: 'Too many safes were opened at once. Try again in a few minutes.' };
    const said = !shared && TIP.has(c.method) && (memory.said ??= new Map());
    const last = said && said.get(key);
    if (last && Date.now() - last.at < same) return last.answer;
    const answer = c.method === 'submitTxIntent' ? submit(c.params) : relay(c.method, c.params);
    if (said)
      answer.then((a) => {
        if (a.error) return;
        if (said.size > 500) said.clear();
        said.set(key, { at: Date.now(), answer: a });
      });
    if (safe && shared)
      answer.then((a) => {
        if (a.error) return;
        if (watched.size > 4000) watched.clear();
        watched.add(safe);
      });
    if (key) {
      cache.set(key, answer);
      answer.then((a) => {
        if (TIP.has(c.method) && !a.error && reuse && shared) setTimeout(() => cache.delete(key), reuse).unref();
        else cache.delete(key);
      });
    }
    return answer;
  }

  return { call };
}
