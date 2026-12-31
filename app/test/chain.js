// A private stand-in for the Parano1d network. It answers the node's RPC methods and accepts only transactions whose
// real proof passes the official checker (core/src/bin/noidsafe-check.rs), so tests cover keys, signing and rules together.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { contractAddress, decodeOpening } from '../public/js/contract.js';

const CHECKER = ['', '.exe']
  .map((x) => fileURLToPath(new URL(`../../core/target/release/noidsafe-check${x}`, import.meta.url)))
  .find(existsSync);

export const available = !!CHECKER;

const EPOCH = 144;
const CHAIN = '860e70453390bf815718e933aa4927167a13d098b0151391eefd722ee1add610';
const hash = (x) => createHash('sha256').update(x).digest('hex');

/** What the public nodes of the real network refuse. */
export const REFUSED = [
  'getSlot',
  'getNativeHoldings',
  'getNativeMarket',
  'prepareNativeIntent',
  'walletWatchObject',
  'walletListObjectStates',
  'walletListObjectReceipts',
];

/** `root` tells where the balance of a token is kept, and is only needed for trades. */
export function createChain({ height = 423_000, refused = [], root = null } = {}) {
  const child = spawn(CHECKER, [], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const answers = [];

  createInterface({ input: child.stdout }).on('line', (l) => answers.shift()(JSON.parse(l)));

  const verify = (at, intent) =>
    new Promise((yes) => {
      answers.push(yes);
      child.stdin.write(`${at} ${intent}\n`);
    });

  const coins = new Map();
  const mempool = new Map();
  const txs = new Map();
  const watched = new Map();
  const receipts = [];
  const markets = new Map(); // what is in the pool or on the launchpad of a token
  const trades = []; // as a block explorer lists them, newest first

  let nextId = 4_600_000_000_000_000_000n; // larger than a JavaScript number can count, on purpose
  const anchor = (child_) => hash(`anchor ${Math.floor((child_ - 1) / EPOCH)}`);

  const fail = (m) => {
    throw new Error(m);
  };

  let nextNote = 4_611_686_018_428_428_000n; // balances of tokens count on their own, from 2^62

  /** A coin, or with an amount of 0 the balance of a token, whose address stands for its token, owner and units. */
  const add = (slot, amount, owner) => {
    const id = amount ? nextId++ : nextNote++;
    coins.set(slot, { slot_index: slot, value: amount, creation_id: String(id), owner, empty: false });
  };
  const rules = (hex) => {
    const d = decodeOpening(hex);
    return contractAddress({ ...d, state: ['0', '0'] });
  };

  const info = (hex) => {
    const d = decodeOpening(hex);
    return { ...d, abi_version: 3, address: contractAddress(d), opening_hex: hex };
  };

  const watch = (hex) => {
    const k = rules(hex);
    if (!watched.has(k)) watched.set(k, new Set());
    watched.get(k).add(hex);
  };

  /** What a trade brings, worked out here a second time, so that it does not only agree with the app's own sums. */
  function traded({ asset, buy, gross }) {
    const m = markets.get(asset) ?? fail('no market');
    const g = BigInt(gross);
    if (m.kind === 'pool') {
      const into = buy ? m.noid : m.tokens;
      const from = buy ? m.tokens : m.noid;
      const counts = g - (g * 30n + 9999n) / 10_000n;
      const output = (from * counts) / (into + counts);
      const change = { noid: buy ? g : -output, tokens: buy ? -output : g };
      return { spent: g, output, after: { ...m, noid: m.noid + change.noid, tokens: m.tokens + change.tokens } };
    }
    const cash = (q) => (3n * m.supply * q + 5n * q * q + 900n * m.supply - 1n) / (900n * m.supply);
    const sold = m.supply - m.left;
    if (!buy) return { spent: g, output: cash(sold) - cash(sold - g), after: { ...m, left: m.left + g } };
    let [low, high] = [0n, (m.supply / 5n) * 3n - sold];
    while (low < high) {
      const q = (low + high + 1n) / 2n;
      if (cash(sold + q) - cash(sold) <= g) low = q;
      else high = q - 1n;
    }
    return { spent: cash(sold + low) - cash(sold), output: low, after: { ...m, left: m.left - low } };
  }

  /** One trade in a block: at the price of this moment, or not at all. */
  async function trade(t, at) {
    const p = t.trade;
    const r = traded(p);
    if (at > p.until || r.output < BigInt(p.minimum)) return false;
    const paid = [
      [null, BigInt(p.noid) - (p.buy ? r.spent : 0n) + (p.buy ? 0n : r.output)],
      [p.asset, BigInt(p.tokens) - (p.buy ? 0n : r.spent) + (p.buy ? r.output : 0n)],
    ].filter(([, n]) => n > 0n);
    const fee =
      5000 + 100 * (t.inputs.length + 1) + 700 * (paid.length + 1) + 2500 * Math.max(0, paid.length - t.inputs.length);
    if (fee > p.fee_limit) return false;
    markets.set(p.asset, r.after);
    for (const i of t.inputs) coins.delete(i.slot);
    for (const [asset, n] of paid) {
      const slot = randomInt(1 << 20, 1 << 23);
      if (asset) add(slot, 0, await root(asset, p.recipient, String(n)));
      else add(slot, Number(n) - fee, p.recipient);
    }
    trades.unshift({
      authorization_id: t.txid,
      asset_id: p.asset,
      group_txid: hash(t.txid),
      height: at,
      side: p.buy ? 'buy' : 'sell',
      gross_input_units: p.gross,
      spent_input_units: String(r.spent),
      output_units: String(r.output),
      network_fee_micronoid: String(fee),
      payouts: paid.map(([asset, n]) => ({
        asset_id: asset,
        owner: p.recipient,
        units: String(n),
        unlock_height: '0',
      })),
    });
    return true;
  }

  async function admit(intent, at) {
    const t = await verify(at, intent);
    if (t.error) fail(t.error);
    if (t.anchor !== anchor(at)) fail('epoch anchor');
    if (t.chain && t.chain !== CHAIN) fail('another network');
    for (const i of t.inputs) {
      const c = coins.get(i.slot);
      if (!c || c.owner !== i.root || c.value !== i.amount || c.creation_id !== i.creation_id)
        fail('input is not live');
    }
    for (const o of t.outputs) if (coins.has(o.slot)) fail('output slot is occupied');
    if (!t.trade && t.inputs.reduce((n, i) => n + i.amount, 0) !== t.outputs.reduce((n, o) => n + o.amount, 0) + t.fee)
      fail('balance');
    return t;
  }

  async function mine(blocks = 1) {
    for (let b = 0; b < blocks; b++) {
      const at = height + 1;
      for (const [txid, m] of [...mempool]) {
        mempool.delete(txid);
        const t = await admit(m.intent, at).catch(() => null); // evicted, like a real node does
        if (!t) continue;
        if (t.trade) {
          if (!(await trade(t, at)) && at < t.trade.until) mempool.set(txid, m); // it waits for a better price
          continue;
        }
        for (const i of t.inputs) coins.delete(i.slot);
        for (const o of t.outputs) add(o.slot, o.amount, o.address);
        txs.set(txid, { tx_hash: txid, height: at });
        if (t.call) {
          const k = rules(t.call.opening);
          const paid = t.call.terminal ? t.outputs[0] : t.outputs[1];

          if (watched.has(k)) {
            if (t.call.successor) watched.get(k).add(t.call.successor);
            receipts.push({
              rules: k,
              canonical: true,
              height: at,
              txid,
              terminal: t.call.terminal,
              authority: t.call.authority,
              input_micronoid: t.inputs[0].amount,
              fee_micronoid: t.fee,
              retained_micronoid: t.call.terminal ? 0 : t.outputs[0].amount,
              payout: paid ? { address: paid.address, amount_micronoid: paid.amount } : null,
            });
          }
        }
      }
      height = at;
    }
  }

  const slotsOf = (a) => [...coins.values()].filter((c) => c.owner === a);

  const methods = {
    getContractProtocol: () => ({
      tip_height: height,
      runtime_available: true,
      abi_version: 3,
      next_block_time_seconds: 30,
    }),
    getNodeStatus: () => ({ synced: true, p2p_connected_peers: 1 }),
    getEpochAnchor: () => anchor(height + 1),
    estimateFeeDetailed: (i, o) => ({ fee_micronoid: 5000 + 100 * i + 700 * o + 2500 * Math.max(0, o - i) }),
    getSlotHintsSalted: (n) => Array.from({ length: n }, () => randomInt(1 << 23, 1 << 24)),
    getSlot: (i) => coins.get(i) ?? { slot_index: i, value: 0, creation_id: 0, owner: '', empty: true },
    getSlotsByOwner: slotsOf,
    getTx: (id) => txs.get(id) ?? null,
    getMempoolEntry: (id) => (mempool.has(id) ? { tx_hash: id } : null),
    walletWatchObject: (hex) => {
      watch(hex);
      return info(hex);
    },
    getObjectInstances: (hex) => ({ height, slots: slotsOf(info(hex).address), next_slot: null }),
    walletListObjectStates: (hex) => ({
      states: [...(watched.get(rules(hex)) ?? [])].map((o) => ({
        object: info(o),
        has_balance: slotsOf(info(o).address).length > 0,
      })),
    }),
    walletListObjectReceipts: (hex) => ({
      height,
      entries: receipts.filter((r) => r.rules === rules(hex)).reverse(),
      next_cursor: null,
    }),
    submitTxIntent: async (intent) => {
      const t = await admit(intent, height + 1);
      for (const m of mempool.values())
        if (m.inputs.some((i) => t.inputs.some((j) => j.slot === i.slot))) fail('input already has a pending call');
      mempool.set(t.txid, { intent, inputs: t.inputs });
      return t.txid;
    },
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;

    const { id, method, params } = JSON.parse(body);
    const out = { jsonrpc: '2.0', id };
    const name = method.replace('paranoid_', '');

    if (req.headers.origin) {
      res.writeHead(403);
      return res.end();
    }
    try {
      if (refused.includes(name))
        throw Object.assign(new Error('Method not permitted on public RPC'), { code: -32601 });
      if (!Object.hasOwn(methods, name)) throw Object.assign(new Error('Method not found'), { code: -32601 });
      out.result = await methods[name](...params);
    } catch (e) {
      out.error = { code: e.code ?? -32000, message: e.message };
    }
    res.end(JSON.stringify(out).replace(/"creation_id":"(\d+)"/g, '"creation_id":$1')); // plain numbers, as the node sends them
  });

  const forget = () => {
    watched.clear();
    receipts.length = 0;
  }; // like a node that was only installed today

  return {
    server,
    verify,
    forget,
    txs,
    mine,
    coins,
    mempool,
    markets,
    trades,
    height: () => height,
    give: (address, amount) => add(randomInt(1 << 20, 1 << 23), amount, address),
    close: () => {
      child.stdin.end();
      server.close();
      server.closeAllConnections();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // `node test/chain.js`: a private network on port 9701 with a block every few seconds. POST /give {"address","noid"} adds pretend money.
  const chain = createChain();
  const seconds = Number(process.env.BLOCK_SECONDS ?? 5);

  const rpc = chain.server.listeners('request')[0];
  chain.server.removeAllListeners('request');
  chain.server.on('request', async (req, res) => {
    if (!['/give', '/mine', '/forget'].includes(req.url)) return rpc(req, res);
    let body = '';
    for await (const c of req) body += c;
    const { address, noid = 1000, blocks = 1 } = JSON.parse(body || '{}');
    if (req.url === '/forget') chain.forget();
    else if (req.url === '/give') chain.give(address, noid * 1e6);
    else await chain.mine(blocks);
    res.end('ok\n');
  });
  const port = Number(process.env.CHAIN_PORT ?? 9701);
  chain.server.listen(port, '127.0.0.1', () => console.log(`Private test network at http://127.0.0.1:${port}`));
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    await chain.mine().catch(console.error);
    busy = false;
  }, seconds * 1000);
}
