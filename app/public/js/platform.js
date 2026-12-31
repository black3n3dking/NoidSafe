// What differs between the web, the desktop app and the Android app: how to reach the network, and where signing runs.
import { browserPasskeys } from './passkey.js';
import { LITE, SERVER } from './config.js';
import { heightCheck } from './clock.js';
import { linkTo } from './links.js';
import { createGateway } from './gateway.js';
import { either, lastResort, nodeTransport, patient, remoteProver, withBackup } from './network.js';
import { workerSigner } from './signer.js';

const native = globalThis.__TAURI__?.core;
export const desktop = !!native; // the app for Windows or macOS
/** The desktop app has a node inside. NoidSafe Lite has none, so it reaches the network as the Android app does. */
const builtIn = desktop && !LITE;
export const mac = desktop && /Mac/.test(navigator.userAgent);
/** The Android app hands these to the phone itself, because its web view does not offer them. */
const phone = globalThis.NoidSafeApp;
export const copyText = (text) => (phone ? phone.copy(text) : navigator.clipboard.writeText(text));
/** The phone's web view cannot save or open files, so there it is copy and share. */
export const saveFile = phone
  ? null
  : (name, text) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    };
/** Hands a finished payment to somebody nearby. Android offers Quick Share for this, which needs no internet. */
export async function handOver(name, bytes) {
  if (phone) return phone.hand(btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')));
  const file = new File([bytes], name, { type: 'application/octet-stream' });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  saveFile(name, bytes);
}

const unpack = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Lets the person choose a file and returns its bytes, or null. */
export const pickFile = phone
  ? async () => {
      const text = await (await askPhone((id) => phone.pick(id))).text();
      return text ? unpack(text) : null;
    }
  : () =>
      new Promise((yes) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.onchange = async () => yes(new Uint8Array(await input.files[0].arrayBuffer()));
        input.oncancel = () => yes(null);
        input.click();
      });

/** A payment that was opened from outside, such as from Quick Share. Only the Android app. */
export const onHanded = (use) => {
  if (!phone) return;
  const look = () => {
    const text = phone.handed();
    if (text) use(unpack(text));
  };
  globalThis.noidSafeHanded = look;
  look();
};

export const shareText = phone
  ? async (text) => phone.share(text)
  : navigator.share
    ? async (text) => {
        navigator.share({ text }).catch(() => {}); // the button is free again as soon as the share window opens
      }
    : null;
/** While secret words or keys are on screen: no screenshots, screen recordings or remote viewing on Android and Windows. A website cannot prevent them. */
let hidden = false;
export const hideFromScreenshots = (on) => {
  if (on === hidden) return;
  hidden = on;
  if (phone) phone.secret(on);
  else native?.invoke('private_screen', { on }).catch(() => {});
};

export const setDark = (on) => phone?.dark(on);
export const installed = desktop || !!phone;

/** The website talks only to the server it came from. The apps can choose another one. */
const saved = () => {
  if (!installed) return SERVER;
  try {
    return JSON.parse(localStorage.getItem('noidsafe.server')) || SERVER;
  } catch {
    return SERVER;
  }
};

export const server = {
  get: saved,
  fixed: SERVER,
  set: (v) =>
    v ? localStorage.setItem('noidsafe.server', JSON.stringify(v)) : localStorage.removeItem('noidsafe.server'),
};

/** A link to what is in this text. It leads to the server this app uses. */
export const linkFor = (text) =>
  linkTo(text, server.get() || (installed ? 'https://app.noidsafe.com' : location.origin));

/** A link that was opened outside, and that the system gave to this app. */
export const onLink = (use) => {
  const take = (text) => text && use(text);
  if (phone?.link) {
    globalThis.noidSafeLinked = () => take(phone.link());
    globalThis.noidSafeLinked();
  } else if (desktop) {
    const look = () => native.invoke('link_take').then(take, () => {});
    globalThis.__TAURI__.event?.listen('link', look);
    look();
  }
};
/** Can a web page here have the app beside it? There is none for the iPhone and iPad. */
export const maybeApp =
  !installed &&
  /Windows|Android|Macintosh/.test(navigator.userAgent) &&
  !(navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
/** Windows cuts off longer ones. */
export const LONGEST_FOR_APP = 2000;

function nativeSigner() {
  const call =
    (name) =>
    (...a) =>
      native.invoke(name, ...a).catch((e) => {
        throw Object.assign(new Error(String(e)), { locked: e === 'locked' });
      });

  return {
    open: (key) => call('wallet_open')({ key: Array.from(key) }),
    lock: () => call('wallet_lock')(),
    isOpen: () => call('wallet_is_open')(),
    address: (index) => call('wallet_address')({ index }),
    ready: async () => {},
    stretch: async (password, salt, memory, passes) =>
      new Uint8Array(
        await call('wallet_stretch')({ password: Array.from(password), salt: Array.from(salt), memory, passes }),
      ),
    describe: async (request) => JSON.parse(await call('wallet_describe')({ request: JSON.stringify(request) })),
    inspect: async (records) => JSON.parse(await call('wallet_inspect')({ records: JSON.stringify(records) })),
    find: async (search) => JSON.parse(await call('wallet_find')({ search: JSON.stringify(search) })),
    signedBy: async (bytes) => JSON.parse(await call('wallet_signed_by')({ intent: Array.from(bytes) })),
    payment: async (bytes) => JSON.parse(await call('wallet_payment')({ intent: Array.from(bytes) })),
    signHere: (index, txid, request) => call('wallet_sign')({ index, txid, request: JSON.stringify(request) }),
  }; // proves on this computer, returns the finished transaction as hex
}

/* A node that has just lost its connection still answers, and takes a payment that then goes nowhere. So without anybody it is connected to,
   it is not asked what a payment needs, and the app does as it does offline. */
const NEEDS_OTHERS = new Set(['estimateFeeDetailed', 'submitTxIntent']);
let peers = 1; // of one's own node
const cutOff = () => !navigator.onLine || !peers;
const withOthers = (ask) => async (method, params) => {
  if (NEEDS_OTHERS.has(method) && cutOff())
    throw Object.assign(new Error('Your node has no connection right now. Try again in a minute.'), { offline: true });
  return ask(method, params);
};

const askWindows =
  desktop &&
  nodeTransport({
    fetcher: async (_, { body }) => ({ status: 200, json: () => native.invoke('rpc', { calls: JSON.parse(body) }) }),
  });

/** Without the NoidSafe server. On Windows: nothing but the built-in node, so no public nodes. Only the price comes from elsewhere.
 *  On Android: the nodes below. */
export const alone = {
  get: () => installed && localStorage.getItem('noidsafe.alone') === 'true',
  set: async (on) => {
    if (builtIn) await native.invoke('node_alone', { on });
    localStorage.setItem('noidsafe.alone', String(on));
    location.reload();
  },
};
if (builtIn)
  native
    .invoke('node_status')
    .then((n) => {
      if (n.alone !== alone.get()) {
        localStorage.setItem('noidsafe.alone', String(n.alone));
        location.reload();
      }
    })
    .catch(() => {});
const remote = ((!desktop && !alone.get()) || (saved() && !alone.get())) && nodeTransport({ base: saved() });
/* The desktop app has two ways to the blockchain. The cloud answers at once, so it leads while the built-in node catches up. From then on the
   node leads. Whichever is slow or gone, the other takes over, so nothing depends on the cloud being there. */
let caughtUp = false;
const askOwn = builtIn && withOthers(askWindows);
const local = (method, params) => (caughtUp ? askOwn : askWindows)(method, params);
if (builtIn) {
  const look = () =>
    native
      .invoke('node_status')
      .then((n) => {
        caughtUp = n.synced;
        peers = n.peers;
      })
      .catch(() => {});

  look();
  setInterval(look, 3000);
}

/** A computer that was switched off misses what others did meanwhile. The cloud fills those gaps, but nobody waits long for it. */
const HISTORY = {
  walletWatchObject: (a) => a,
  walletListObjectStates: (a, b) => ({ states: [...a.states, ...b.states] }),
  walletListObjectReceipts: (a, b) => ({
    ...a,
    entries: [...a.entries, ...b.entries.filter((x) => !a.entries.some((y) => y.txid === x.txid))],
  }),
};

async function merged(method, params) {
  const late = new Promise((_, no) =>
    setTimeout(no, 1500, Object.assign(new Error('The NoidSafe cloud is slow.'), { offline: true })),
  );

  const cloud = remote(method, params);

  const [a, b] = await Promise.allSettled([local(method, params), Promise.race([cloud, late])]);
  if (a.status === 'fulfilled' && b.status === 'fulfilled') return HISTORY[method](a.value, b.value);
  return a.status === 'fulfilled' ? a.value : cloud;
}

/* The Android app and NoidSafe Lite can ask Parano1d nodes themselves. Nodes do not answer web pages, so the app's own code carries the question. */
const PUBLIC = ['https://rpc1.no1dwallet.tech', 'https://rpc2.no1dwallet.tech'];
const open = new Map();
let asked = crypto.getRandomValues(new Uint32Array(1))[0] >>> 4; // so that an answer meant for the page before a reload finds nobody

/** `start` hands a question with this number to the phone's own code. */
function askPhone(start) {
  return new Promise((yes, no) => {
    const id = ++asked;
    open.set(id, (status, text) => {
      open.delete(id);
      if (!status) return no(new Error('No answer. Check your internet connection and try again.'));
      yes({ ok: status === 200, status, text: async () => text, json: async () => JSON.parse(text) });
    });
    start(id);
  });
}

const phoneFetch = (url, { method = 'GET', body = '' } = {}) =>
  askPhone((id) => {
    const text = method === 'POST' ? body : null;
    if (phone) return phone.ask(id, url, text);
    const answer = (r) => open.get(id)?.(r.status, r.text);
    native.invoke('node_ask', { url, body: text }).then(answer, () => answer({ status: 0 }));
  });
if (phone) globalThis.noidSafeAnswer = (id, status, text) => open.get(id)?.(status, text);

/** Keeps the screen on while a phone signs or shows a code. Otherwise a slow one goes to sleep in the middle of it. */
export const stayAwake = () => {
  if (phone?.awake) {
    phone.awake(true);
    return () => phone.awake(false);
  }
  const lock = navigator.wakeLock?.request('screen').catch(() => null);
  return () => lock?.then((l) => l?.release());
};

/** What answers for passkeys: the browser, or in the apps the system itself. */
export const passkeyDevice = phone ? phonePasskeys() : desktop ? desktopPasskeys() : browserPasskeys();

function desktopPasskeys() {
  const can = native.invoke('passkey_can').catch(() => ({}));
  const ask = (what, options) =>
    native.invoke(what, { options }).catch((e) => {
      throw Object.assign(new Error('No passkey.'), { name: String(e) });
    });

  return {
    home: 'app.noidsafe.com',
    likely: async () => (await can).here === true,
    phone: async () => (await can).phone === true,
    create: (options) => ask('passkey_create', options),
    get: (options) => ask('passkey_get', options),
    forget: (_, id) => native.invoke('passkey_forget', { id }).catch(() => {}),
  };
}

function phonePasskeys() {
  const ask = async (start) => {
    const answer = await (await askPhone(start)).json();
    if (answer.error) throw Object.assign(new Error('No passkey.'), { name: answer.error });
    return answer;
  };
  const secret = (answer) => answer.clientExtensionResults?.prf?.results?.first;
  const raw = (s) => s && Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  return {
    ...browserPasskeys({ hostname: 'app.noidsafe.com' }),
    likely: async () => phone.passkeys(),
    phone: null,
    create: async (options) => {
      const made = await ask((id) => phone.passkeyCreate(id, JSON.stringify(options)));
      return { id: made.id, enabled: made.clientExtensionResults?.prf?.enabled, secret: raw(secret(made)) };
    },
    get: async (options) => {
      const answer = await ask((id) => phone.passkeyGet(id, JSON.stringify(options)));
      return { id: answer.id, user: raw(answer.response?.userHandle), secret: raw(secret(answer)) };
    },
    forget: null,
  };
}

/** Our server passes updates on, often much faster than the original source. Not for whoever does without our server. The signature decides, not the way. */
const near = () => (remote ? SERVER : '');

/** What the installed apps do outside the page to update themselves. The website is always the newest version. */
export const updater = mac
  ? {
      // Without a certificate from Apple a Mac asks the person about every new version. So they load it like the first one.
      check: async () => {
        const answer = await fetch(`${SERVER || 'https://app.noidsafe.com'}/downloads`, {
          signal: AbortSignal.timeout(15_000),
        });
        if (!answer.ok) throw new Error('No answer.');
        return (await answer.json()).macApple?.version;
      },
      page: () => openHelp('get'),
    }
  : desktop
    ? {
        check: () => native.invoke('update_check'),
        start: () => native.invoke('update_start', { server: near() }),
        state: () => native.invoke('update_state'),
        install: () =>
          native.invoke('update_install').catch((e) => {
            throw new Error(String(e));
          }),
      }
    : phone
      ? {
          check: async () => (await askPhone((id) => phone.latest(id))).text(),
          start: async () => phone.updateStart(near()),
          state: async () => JSON.parse(phone.updateState()),
          install: async () => phone.updateInstall(),
        }
      : null;

/** The person's own node, in place of the public ones. Only the apps that ask nodes themselves. */
export const ownNode =
  installed && !builtIn
    ? {
        get: () => localStorage.getItem('noidsafe.node') ?? '',
        set: (v) => (v ? localStorage.setItem('noidsafe.node', v) : localStorage.removeItem('noidsafe.node')),
      }
    : null;

/** Asks these nodes with the phone's own network code. */
function phoneNodes(nodeUrls, fetcher = phoneFetch) {
  // Whoever has a node of their own did not choose to show their address to the explorer.
  const own = nodeUrls === PUBLIC ? {} : { explorer: '' };
  const { call } = createGateway({ nodeUrls, shared: false, fetcher, ...own });
  return nodeTransport({
    fetcher: async (_, { body }) => {
      const answers = await Promise.all(JSON.parse(body).map((c) => call(c)));
      return { status: 200, json: async () => answers };
    },
  });
}

/** Does a node, or a NoidSafe server, answer at this address? Fails if not. */
export async function testNode(url) {
  const { call } = createGateway({ nodeUrls: [url], shared: false, fetcher: phoneFetch });
  const { result } = await call({ method: 'getContractProtocol', params: [] });
  if (!result) throw new Error('No node.');
}
export const testServer = (base) => nodeTransport({ base })('getContractProtocol', []);

/** The node inside the Android app NoidSafe, which NoidSafe Lite does without. It sleeps, so that the phone stays fast, until nobody else answers
 *  or somebody chooses it. Whoever chose it asks nothing else. It only runs while the app is open. */
const hasNode = !!phone?.hasNode();
export const insideNode = hasNode && {
  on: () => alone.get() && localStorage.getItem('noidsafe.inside') === 'yes',
  status: async () => (await askPhone((id) => phone.nodeStatus(id))).json(),
  choose: (on) => (on ? localStorage.setItem('noidsafe.inside', 'yes') : localStorage.removeItem('noidsafe.inside')),
  again: () => phone.runNode(true),
};
if (insideNode) phone.runNode(insideNode.on());
/** Where the app without a node offers the other one. */
export const otherApp = installed && !builtIn && !hasNode && `${SERVER}/get`;

const INSIDE = 'https://node.inside'; // never looked up: the phone's own code knows where its node is

/** Only the node on this phone. Until it has caught up it would show old balances, so it does not answer before. */
function insideOnly() {
  const ask = phoneNodes([INSIDE], (url, { body }) =>
    url.startsWith(INSIDE)
      ? askPhone((id) => phone.askNode(id, body))
      : Promise.reject(new Error('Not from this node.')),
  );
  const others = withOthers(ask);
  let seen = { at: 0, ready: false };

  return async (method, params = []) => {
    if (Date.now() - seen.at > 2000) {
      const n = await insideNode.status().catch(() => ({}));
      seen = { at: Date.now(), ready: n.stage === 'synced' };
      peers = n.peers ?? 0;
    }
    if (!seen.ready) throw Object.assign(new Error('Your node is not ready yet.'), { offline: true });
    return others(method, params);
  };
}

const chosen = insideNode && insideNode.on();
const nodes = ownNode && (chosen ? insideOnly() : phoneNodes(ownNode.get() ? [ownNode.get()] : PUBLIC));
const others = ownNode && (remote ? withBackup(remote, nodes) : nodes);
/** Our server first, then public nodes, and the phone's own node only when all of them are gone. */
const phoneGateway =
  ownNode && !chosen
    ? lastResort(others, {
        online: () => navigator.onLine,
        // Whoever entered the address of a node wants that one and no other.
        ...(insideNode &&
          !ownNode.get() && {
            own: insideOnly(),
            start: () => phone.runNode(true),
            stop: () => phone.runNode(false),
            // Too little memory shows at once. To find others it gets three minutes.
            useless: async (time) => {
              const n = await insideNode.status().catch(() => ({}));
              return !!n.problem || (!n.peers && time > 180_000);
            },
          }),
      })
    : others;
/** What only a block explorer knows. The built-in node would refuse to answer, so it is not asked. */
const LISTED = new Set(['tokenList', 'tokenNotes', 'tokenMarkets', 'tokenMarket', 'tradeResult']);
const listed = async (method, params) => {
  if (remote) return remote(method, params);
  throw Object.assign(new Error('Not available with only your own node. See Settings, Network.'), {
    code: 'unsupported',
  });
};
/** Has nobody answered for a minute, although there is internet? */
export const allDown = () => navigator.onLine && !!phoneGateway?.down?.();
/** Has the phone's own node been started because of that? */
export const steppedIn = () => !!phoneGateway?.started?.();

const network = !builtIn
  ? phoneGateway || remote
  : (method, params = []) =>
      LISTED.has(method)
        ? listed(method, params)
        : !remote
          ? local(method, params)
          : Object.hasOwn(HISTORY, method)
            ? merged(method, params)
            : caughtUp
              ? either(
                  () => local(method, params),
                  () => remote(method, params),
                )
              : either(
                  () => remote(method, params),
                  () => local(method, params),
                );
/** What an address received is a slow question that a node cannot answer. So the built-in node is not asked, and a late answer does not
 *  count as a server that is gone. */
const asking = patient(network);
export const gateway = (method, params = []) => {
  if (method !== 'received' || !remote) return asking(method, params);
  return nodes ? remote(method, params).catch(() => nodes(method, params)) : remote(method, params);
};
/** Is there no way to the network right now, as far as this device can tell? */
export const noNetwork = () =>
  !navigator.onLine || (!remote && (builtIn ? caughtUp : !!insideNode && insideNode.on()) && !peers);
/** Refuses a block number that fits neither the built-in node nor the clock. */
export const checkHeight = heightCheck(builtIn ? () => native.invoke('own_height').catch(() => null) : undefined);
/** The server that keeps the encrypted lists. None while the app does without our server. */
export const askLists =
  ((!desktop && !alone.get()) || (saved() && !alone.get())) &&
  (async (question) => {
    const r = await fetch(`${saved()}/lists`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(question),
      signal: AbortSignal.timeout(20_000),
    });

    const answer = await r.json();
    if (answer.none || !r.ok) throw Object.assign(new Error(answer.error), { none: answer.none || r.status === 404 });
    return answer.result;
  });
const serverProof = remoteProver({ base: saved() });
/** Without a server that answers, the device proves by itself. */
export const prove = async (job) => {
  if (alone.get() || others?.resting?.() || steppedIn()) throw new Error('No server to ask.');
  return serverProof(job);
};
export const signer = desktop ? nativeSigner() : workerSigner();
/** The built-in node's progress. Only the installed apps can have one. */
export const nodeStatus = builtIn ? () => native.invoke('node_status') : null;
/** The desktop app opens only these addresses outside itself: our email, the network's own help and the block explorer. */
export const openHelp = desktop ? (page) => native.invoke('open_help', { page }) : null;
export const openExplorer = desktop ? (kind, id) => native.invoke('open_explorer', { kind, id }) : null;
export const nodeSwitch = builtIn
  ? (on) => native.invoke('node_switch', { on }).then(() => native.invoke('restart'))
  : null;
