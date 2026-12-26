// Runs the wallet core (core/src, compiled to WebAssembly). In the browser it lives in a worker, so the page never freezes.
// The page decrypts the key, hands it to the worker and wipes its own copy.
const text = new TextEncoder();
const read = new TextDecoder();

export async function loadCore(bytes) {
  let memory;

  const random = (at, length) => {
    for (let i = 0; i < length; i += 65_536)
      crypto.getRandomValues(new Uint8Array(memory.buffer, at + i, Math.min(65_536, length - i)));
  };

  // From bytes this gives a module and its instance, from a finished module (Cloudflare) only the instance.
  const made = await WebAssembly.instantiate(bytes, { env: { random } });

  const core = (made.instance ?? made).exports;
  const at = core.buffer();
  const size = core.buffer_size();

  memory = core.memory;

  /** Answers from a server pass through here too. Anything longer than the buffer would overwrite the memory behind it. */
  const put = (...parts) => {
    if (parts.reduce((sum, p) => sum + p.length, 0) > size) throw new Error('That is too large to be real.');
    let n = 0;
    for (const p of parts) {
      new Uint8Array(memory.buffer, at + n, p.length).set(p);
      n += p.length;
    }
    return n;
  };

  const take = (n) => {
    const out = new Uint8Array(memory.buffer, at, Math.abs(n)).slice();
    if (n < 0) throw new Error(read.decode(out));
    return out;
  };

  let master = null;
  let early = null;

  const need = () => {
    if (!master) {
      const e = new Error('Your wallet is locked.');
      e.locked = true;
      throw e;
    }
    return master;
  };

  return {
    open(key) {
      master = Uint8Array.from(key);
    },
    lock() {
      master?.fill(0);
      master = early = null;
      core.forget();
    },
    /** Do the slow part of the next signature now, so sending feels instant later. */
    ready(index) {
      if (early === index) return;
      put(need());
      take(core.prepare_early(index));
      early = index;
    },
    isOpen: () => !!master,
    address(index) {
      put(need());
      return read.decode(take(core.wallet_address(index)));
    },
    /** The slow step from a password to a key. It needs `memory` KiB. */
    stretch(password, salt, memory, passes) {
      return take(core.stretch(put(salt, password), memory, passes));
    },
    /** What a transaction really does, read back from its finished bytes. */
    describe: (request) => JSON.parse(read.decode(take(core.describe(put(text.encode(JSON.stringify(request))))))),
    /** Token records, checked against their own commitments. */
    inspect: (records) =>
      JSON.parse(read.decode(take(core.inspect_records(put(text.encode(JSON.stringify(records))))))),
    /** Works out a safe's counters from the blockchain alone. See find.js. */
    find: (search) => JSON.parse(read.decode(take(core.find_safe(put(text.encode(JSON.stringify(search))))))),
    /** Who signed a card, and over which anchor. Fails for anything else, and if the proof is not perfect. */
    signedBy: (bytes) => JSON.parse(read.decode(take(core.check_signed(put(bytes))))),
    /** What a finished payment does that somebody handed over. Fails if its proof is not perfect. */
    payment: (bytes) => JSON.parse(read.decode(take(core.check_payment(put(bytes))))),
    begin(index, txid, request) {
      const n = put(need(), text.encode(txid), text.encode(JSON.stringify(request)));
      early = null;
      return take(core.sign_begin(index, n));
    },
    proveHere: (job) => take(core.prove_here(put(job))),
    finish: (answer) => take(core.sign_finish(put(answer))),
  };
}

/** Starts with the first call, so somebody who only looks around loads nothing for it. */
function worker(url) {
  const waiting = new Map();

  let w = null;
  let id = 0;
  const start = () => {
    w = new Worker(url, { type: 'module' });
    w.onmessage = ({ data }) => {
      const p = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error) p.no(Object.assign(new Error(data.error), { locked: data.locked }));
      else p.yes(data.result);
    };
    w.onerror = () => {
      for (const p of waiting.values()) p.no(new Error('The wallet could not start in this browser.'));
      waiting.clear();
    };
  };
  const call =
    (method) =>
    (...params) =>
      new Promise((yes, no) => {
        if (!w) start();
        waiting.set(++id, { yes, no });
        w.postMessage({ id, method, params });
      });

  /** Ends it at once, whatever it is doing, with everything in its memory. */
  const end = () => {
    w?.terminate();
    for (const p of waiting.values()) p.no(Object.assign(new Error('Your wallet is locked.'), { locked: true }));
    waiting.clear();
  };
  return { call, end, started: () => !!w };
}

const PATIENCE = 300; // milliseconds that locking waits for work in progress

/** The same calls, answered by two workers: one holds the key, the other only reads, so checking never waits for signing. */
export function workerSigner(url = '/js/worker.js') {
  let keeper = worker(url);
  const reader = worker(url).call;
  const keep =
    (method) =>
    (...params) =>
      keeper.call(method)(...params);

  /** Locking never waits for a proof that is being prepared. */
  async function lock() {
    const old = keeper;
    if (!old.started()) return; // it never had a key
    const done = old
      .call('lock')()
      .then(
        () => true,
        () => true,
      );
    if (await Promise.race([done, new Promise((r) => setTimeout(r, PATIENCE))])) return;
    old.end();
    if (keeper === old) keeper = worker(url);
  }

  /** In a worker of its own, because WebAssembly gives memory back only when its worker ends. */
  async function stretch(...params) {
    const own = worker(url);
    try {
      return await own.call('stretch')(...params);
    } finally {
      own.end();
    }
  }

  return {
    ...Object.fromEntries(['open', 'isOpen', 'address', 'ready', 'begin', 'finish'].map((m) => [m, keep(m)])),
    lock,
    stretch,
    describe: reader('describe'),
    inspect: reader('inspect'),
    find: reader('find'),
    signedBy: reader('signedBy'),
    payment: reader('payment'),
    proveHere: reader('proveHere'),
  };
}
