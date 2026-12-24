// What differs between the web, the Windows app and the Android app: how to reach the network, and where signing runs.
import { SERVER } from './config.js';
import { heightCheck } from './clock.js';
import { either, nodeTransport, remoteProver } from './network.js';
import { workerSigner } from './signer.js';

const native = globalThis.__TAURI__?.core;
export const desktop = !!native;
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

const saved = () => {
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
    describe: async (request) => JSON.parse(await call('wallet_describe')({ request: JSON.stringify(request) })),
    inspect: async (records) => JSON.parse(await call('wallet_inspect')({ records: JSON.stringify(records) })),
    find: async (search) => JSON.parse(await call('wallet_find')({ search: JSON.stringify(search) })),
    signedBy: async (bytes) => JSON.parse(await call('wallet_signed_by')({ intent: Array.from(bytes) })),
    signHere: (index, txid, request) => call('wallet_sign')({ index, txid, request: JSON.stringify(request) }),
  }; // proves on this computer, returns the finished transaction as hex
}

const local =
  desktop &&
  nodeTransport({
    fetcher: async (_, { body }) => ({ status: 200, json: () => native.invoke('rpc', { calls: JSON.parse(body) }) }),
  });

/** Windows only: read nothing except the built-in node. No public nodes, no NoidSafe server, no price website. */
export const alone = {
  get: () => desktop && localStorage.getItem('noidsafe.alone') === 'true',
  set: async (on) => {
    await native.invoke('node_alone', { on });
    localStorage.setItem('noidsafe.alone', String(on));
    location.reload();
  },
};
if (desktop)
  native
    .invoke('node_status')
    .then((n) => {
      if (n.alone !== alone.get()) {
        localStorage.setItem('noidsafe.alone', String(n.alone));
        location.reload();
      }
    })
    .catch(() => {});
const remote = (!desktop || (saved() && !alone.get())) && nodeTransport({ base: saved() });
/* The Windows app has two ways to the blockchain. The cloud answers at once, so it leads while the built-in node catches up. From then on the
   node leads. Whichever is slow or gone, the other takes over, so nothing depends on the cloud being there. */
let caughtUp = false;
if (desktop) {
  const look = () =>
    native
      .invoke('node_status')
      .then((n) => {
        caughtUp = n.synced;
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

export const gateway = !desktop
  ? remote
  : (method, params = []) =>
      !remote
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
/** Refuses a block number that fits neither the built-in node nor the clock. */
export const checkHeight = heightCheck(desktop ? () => native.invoke('own_height').catch(() => null) : undefined);
/** The server that keeps the encrypted lists. None while the Windows app reads only its own node. */
export const askLists =
  (!desktop || (saved() && !alone.get())) &&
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
export const prove = remoteProver({ base: saved() });
export const signer = desktop ? nativeSigner() : workerSigner();
/** The built-in node's progress. Only the Windows app has one. */
export const nodeStatus = desktop ? () => native.invoke('node_status') : null;
/** The Windows app opens only these two addresses outside itself: our email and the network's own help. */
export const openHelp = desktop ? (page) => native.invoke('open_help', { page }) : null;
export const nodeSwitch = desktop
  ? (on) => native.invoke('node_switch', { on }).then(() => native.invoke('restart'))
  : null;
