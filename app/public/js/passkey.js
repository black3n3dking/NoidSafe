// A wallet from a passkey: a fingerprint, a face or the device's PIN in place of a password.
//
// The passkey works out a secret of 32 bytes that is the same every time (WebAuthn calls this PRF), and the wallet key is made from it.
// So the passkey alone opens the wallet wherever it is synced to, without our server. The key is an ordinary one: its 24 words and its
// private key can be shown at any time, and they open the wallet without the passkey.
//
// Some devices promise that secret and then do not give it, or give another one the next time. So the passkey is asked again before a
// wallet is made from it. If that does not work, there is no wallet, and the page offers a password.
//
// A wallet that was imported has a key already. A passkey can only lock that one, in place of a password: it opens it on this device and
// nowhere else. Such a passkey has a mark of its own, so that nobody takes it for a wallet.

/* Never change these: every wallet that was made with a passkey depends on them. */
const HOME = 'app.noidsafe.com';
const QUESTION = 'NoidSafe passkey 1';
const WALLET = 'NoidSafe wallet 1';
const UNLOCK = 'NoidSafe unlock 1';
const MARK = 'noidsafe-wallet-1:';
const LOCK = 'noidsafe-unlock-1:';

const bytes = (text) => new TextEncoder().encode(text);
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
const un64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const url64 = (b) => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** This device cannot do it, so the page goes on with a password. */
const unfit = () =>
  Object.assign(new Error('Passkeys on this device cannot hold a wallet. Choose a password instead.'), { unfit: true });

function told(e) {
  if (e.unfit) return e;
  if (e.name === 'NotFoundError') return new Error('No passkey for NoidSafe was found here.');
  if (['NotAllowedError', 'AbortError'].includes(e.name)) return new Error('Not confirmed. Try again.');
  return ['NotSupportedError', 'SecurityError', 'ConstraintError', 'TypeError'].includes(e.name) ? unfit() : e;
}

/** The same for a wallet that exists already: only its words help then. */
function silent(e) {
  const why = told(e);
  return why.unfit ? new Error('The passkey gave no answer here. Import with your recovery phrase.') : why;
}

async function derive(secret, info, usage) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const how = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: bytes(info) };
  return usage
    ? crypto.subtle.deriveKey(how, base, { name: 'AES-GCM', length: 256 }, false, usage)
    : new Uint8Array(await crypto.subtle.deriveBits(how, base, 256));
}

/** What this browser can do, if its passkeys can hold a secret at all. */
async function abilities(at) {
  const Kind = globalThis.PublicKeyCredential;
  if (!globalThis.isSecureContext || !Kind?.getClientCapabilities || /^[\d.]+$|:/.test(at.hostname)) return null;
  const can = await Kind.getClientCapabilities();
  return can['extension:prf'] ? can : null;
}

/** A browser answers one question at a time. One that nobody answered would block the next, so it is taken back first. */
let open = null;
async function alone(start) {
  await takeBack();
  const stop = new AbortController();
  const answer = start(stop.signal);
  const mine = { stop, over: answer.catch(() => {}) };
  open = mine;
  try {
    return await answer;
  } finally {
    if (open === mine) open = null;
  }
}
async function takeBack() {
  const old = open;
  old?.stop.abort();
  await Promise.race([old?.over, new Promise((r) => setTimeout(r, 1000))]); // should a browser not listen
}

/** The browser's own passkeys. The Android app has the same two questions, with the same names, in Passkeys.java. */
export const browserPasskeys = (at = globalThis.location) => ({
  home: at?.hostname === 'noidsafe.com' || at?.hostname.endsWith('.noidsafe.com') ? HOME : at?.hostname,

  /** Only where it is known to work. Whoever is unsure gets the password page, and loses nothing. */
  async likely() {
    const can = await abilities(at);
    if (!can || !(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) return false;
    const system = navigator.userAgentData;
    if (!/Windows/.test(navigator.userAgent)) return true;
    // Windows learned it in 2026, and only from Windows 11 24H2 on, which browsers call 19.
    const { platformVersion } = (await system?.getHighEntropyValues(['platformVersion'])) ?? {};
    return parseInt(platformVersion, 10) >= 19;
  },

  /** Can this computer use the passkey of a phone? The phone scans a code, and both need Bluetooth. */
  async phone() {
    if (/Android|iPhone|iPad|Mobile/.test(navigator.userAgent)) return false;
    return Boolean((await abilities(at))?.hybridTransport);
  },

  async create(o) {
    const made = await alone((signal) =>
      navigator.credentials.create({
        signal,
        publicKey: {
          ...o,
          challenge: un64(o.challenge),
          user: { ...o.user, id: un64(o.user.id) },
          extensions: { prf: { eval: { first: un64(o.extensions.prf.eval.first) } } },
        },
      }),
    );
    const prf = made.getClientExtensionResults().prf;
    return { id: url64(made.rawId), enabled: prf?.enabled, secret: prf?.results?.first };
  },

  async get(o) {
    const answer = await alone((signal) =>
      navigator.credentials.get({
        signal,
        publicKey: {
          ...o,
          challenge: un64(o.challenge),
          allowCredentials: o.allowCredentials.map((c) => ({ ...c, id: un64(c.id) })),
          extensions: { prf: { eval: { first: un64(o.extensions.prf.eval.first) } } },
        },
      }),
    );
    return {
      id: url64(answer.rawId),
      user: answer.response.userHandle,
      secret: answer.getClientExtensionResults().prf?.results?.first,
    };
  },

  /** Closes the question of the browser, because the person changed their mind. */
  cancel: takeBack,

  /** Lets the password manager drop a passkey that opens nothing. */
  forget: (rpId, credentialId) =>
    globalThis.PublicKeyCredential?.signalUnknownCredential?.({ rpId, credentialId }).catch(() => {}),
});

export function passkeys(device) {
  const question = () => ({ prf: { eval: { first: url64(bytes(QUESTION)) } } });

  /** `far`: a passkey on a phone nearby, not on this device. */
  async function ask(id, far = false) {
    const answer = await device.get({
      challenge: url64(random(32)),
      rpId: device.home,
      allowCredentials: id ? [{ type: 'public-key', id }] : [],
      userVerification: 'required',
      extensions: question(),
      ...(far && { hints: ['hybrid'] }),
    });
    const secret = answer.secret && new Uint8Array(answer.secret);
    if (secret?.length !== 32) throw unfit();
    return { ...answer, secret };
  }

  /** What is kept on this device: the key, locked with another key from the same passkey. */
  async function lock(key, secret, id) {
    const iv = random(12);
    const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await derive(secret, UNLOCK, ['encrypt']), key);
    return { v: 3, kdf: 'passkey', id, iv: b64(iv), box: b64(box) };
  }

  async function wallet({ id, secret }) {
    const key = await derive(secret, WALLET);
    const vault = await lock(key, secret, id);
    secret.fill(0);
    return { key, vault };
  }

  const waiting = {}; // passkeys that still have to prove themselves, so that a second try does not make another one

  /** Makes a passkey and sees that it gives the same secret again. The device asks twice. */
  async function make(mark, what, far = false) {
    try {
      if (!waiting[mark]) {
        const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
        const name = `NoidSafe ${what}, ${day}`;
        waiting[mark] = await device.create({
          challenge: url64(random(32)),
          rp: { id: device.home, name: 'NoidSafe' },
          user: { id: url64(new Uint8Array([...bytes(mark), ...random(16)])), name, displayName: name },
          pubKeyCredParams: [-7, -257].map((alg) => ({ type: 'public-key', alg })),
          authenticatorSelection: {
            authenticatorAttachment: far ? 'cross-platform' : 'platform',
            residentKey: 'required',
            requireResidentKey: true,
            userVerification: 'required',
          },
          extensions: question(),
          ...(far && { hints: ['hybrid'] }),
        });
        if (waiting[mark].enabled === false) throw unfit();
      }
      const made = waiting[mark];
      const answer = await ask(made.id, far);
      if (made.secret && !same(answer.secret, new Uint8Array(made.secret))) throw unfit();
      delete waiting[mark];
      return answer;
    } catch (e) {
      const why = told(e);
      if (why.unfit && waiting[mark]) {
        device.forget?.(device.home, waiting[mark].id);
        delete waiting[mark];
      }
      throw why;
    }
  }

  return {
    likely: () => device.likely().catch(() => false),
    cancel: () => device.cancel?.(),
    phone: async () => Boolean(await device.phone?.().catch(() => false)),

    /** Makes a passkey and a wallet from it: { key, vault }. */
    create: async (far = false) => wallet(await make(MARK, 'wallet', far)),

    /** Makes a passkey that locks a key which exists already, and returns the vault. */
    async guard(key) {
      const { id, secret } = await make(LOCK, 'unlock');
      const vault = await lock(key, secret, id);
      secret.fill(0);
      return vault;
    },

    /** Opens a wallet that was made with a passkey, on a device that does not have it yet: { key, vault }. */
    async find(far = false) {
      try {
        const answer = await ask(null, far);
        const mark = new TextDecoder().decode(new Uint8Array(answer.user ?? []).slice(0, MARK.length));
        if (mark === LOCK)
          throw new Error('This passkey only unlocks a wallet that is on a device already. Use your recovery phrase.');
        if (mark !== MARK) throw new Error('This passkey does not belong to a NoidSafe wallet.');
        return await wallet(answer);
      } catch (e) {
        throw silent(e);
      }
    },

    /** The key of the wallet on this device. */
    async open(vault) {
      let secret;
      try {
        ({ secret } = await ask(vault.id));
      } catch (e) {
        throw silent(e);
      }
      try {
        const lock = await derive(secret, UNLOCK, ['decrypt']);
        return new Uint8Array(
          await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(vault.iv) }, lock, un64(vault.box)),
        );
      } catch {
        throw new Error('That passkey does not open this wallet.');
      } finally {
        secret.fill(0);
      }
    },
  };
}
