// The person's own wallet: first run, recovery words, password, sending and receiving.
import { emptyBook, tokenWorth } from './wallet.js';
import { AHEAD, findAccounts, reachable } from './accounts.js';
import { builtWith } from './built.js';
import {
  isSafesBackup,
  lockKey,
  newKey,
  openBackup,
  readBackup,
  sealBackup,
  toHexKey,
  toWords,
  renewed,
  unlockKey,
} from './keys.js';
import { passkeys } from './passkey.js';
import { badPassword } from './password.js';
import { covered, safesState, wordsState } from './backup.js';
import { keepTrying } from './again.js';
import { myLists } from './lists.js';
import { explorerLink, txDetails } from './explorer.js';
import { believable } from './clock.js';
import { DONATE, tip } from './donate.js';
import { DOWNLOADS } from './downloads.js';
import { FILE, paymentFile, readPaymentFile, readRequest, requestText } from './offline.js';
import {
  copyText,
  handOver,
  hideFromScreenshots,
  installed,
  passkeyDevice,
  pickFile,
  saveFile,
  shareText,
  stayAwake,
} from './platform.js';
import { movingCode } from './moving.js';
import { canScan, scan } from './scan.js';
import { readToken, swapping } from './swap.js';
import { parts } from './pages.js';
import { STORY, walletNoted } from './place.js';
import { readShareCode, validateRecord, written } from './store.js';
import { isAddress } from './address.js';
import { choose, pickedName, suggest } from './picker.js';
import { qr } from './qr.js';
import { NOID, tokenName } from './safe.js';
import {
  $,
  action,
  againNote,
  avatar,
  button,
  card,
  closeDialog,
  copyButton,
  empty,
  explain,
  h,
  icon,
  iconButton,
  logo,
  rem,
  money,
  noid,
  openDialog,
  parseMoney,
  rows,
  short,
  spinner,
  svg,
  toast,
  units,
  unitsOf,
  noidIcon,
  problemLine,
  bigValue,
  inUsd,
  usd,
  usdText,
  worthOf as estimate,
  dollarsFirst,
  ring,
  waiting,
} from './ui.js';

/** Minutes without a touch before the wallet locks. */
const LOCKS = [
  ['1', '1 minute'],
  ['5', '5 minutes'],
  ['10', '10 minutes'],
  ['30', '30 minutes'],
  ['60', '1 hour'],
];
const brand = () => h('p', { class: 'brand' }, logo(36), 'NoidSafe');
const NEXT_CODE = 80; // milliseconds each picture of a moving code is shown

const password = (props) => h('input', { type: 'password', autocomplete: 'off', ...props });
/** A password field with an eye that shows what was typed. */
const withEye = (input) => {
  const eye = h('button', { type: 'button', class: 'icon-button' });
  const show = (on) => {
    input.type = on ? 'text' : 'password';
    const label = on ? 'Hide password' : 'Show password';
    eye.setAttribute('aria-label', label);
    eye.title = label;
    eye.replaceChildren(icon(on ? 'eyeOff' : 'eye'));
  };
  eye.addEventListener('mousedown', (e) => e.preventDefault()); // the keyboard of a phone stays open
  eye.addEventListener('click', () => show(input.type === 'password'));
  show(false);
  return h('span', { class: 'password' }, input, eye);
};
/** The same with a label. The field carries its own name, or the name of the eye would become part of it. */
const passwordField = (label, input) => {
  input.setAttribute('aria-label', label);
  return h('label', {}, label, withEye(input));
};
const FREE_TRIES = 5; // wrong passwords in a row, before there is a pause
const hexOf = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** Token amounts can be larger than JavaScript counts exactly. */
const onEnter = (input, press) =>
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      press().click();
    }
  });

export function myWallet({ store, signer, gateway, askLists, app }) {
  const book = { read: () => store.read('wallet', emptyBook()), write: (v) => store.write('wallet', v) };
  /** Payments signed without internet, until they are settled. */
  const signed = {
    get: (txid) => store.read(`signed.${txid}`, null),
    set: (txid, hex) => store.write(`signed.${txid}`, hex),
    drop: (txid) => store.drop(`signed.${txid}`),
  };
  const exists = () => !!store.read('vault', null) && book.read().accounts.length > 0;
  const backedUp = () => store.read('backedUp', false);

  /** Accounts another device of the same wallet has made. They arrive sealed with this wallet's own key. */
  const addAccounts = (list) => {
    const b = book.read();

    const news = list.filter(
      (a) => isAddress(a.address) && Number.isInteger(a.index) && !b.accounts.some((x) => x.index === a.index),
    );

    if (!b.accounts.length || !news.length) return;
    b.accounts.push(...news.map(({ index, name, address }) => ({ index, address, name: String(name).slice(0, 40) })));
    book.write(b);
  };

  /* The addresses to look at are worked out as soon as the wallet opens. Afterwards it gets ready to sign, and other questions wait. */
  let ahead = [];
  const workOut = async () => {
    ahead = await Promise.all(Array.from({ length: 2 * AHEAD + 1 }, (_, i) => signer.address(i)));
  };

  let finding = null;
  /** Looks for addresses of this wallet that are in use and not in the list yet. The wallet has to be unlocked. */
  const find = () =>
    (finding ??= (async () => {
      const first = book.read().accounts.find((a) => a.index === 0)?.address;
      const { found, complete } = await findAccounts({
        gateway,
        known: book.read().accounts.map((a) => a.index),
        address: async (index) => {
          if (ahead[0] === first && ahead[index]) return ahead[index];
          const address = await signer.address(index);
          if ((await signer.address(0)) !== first) throw new Error('Another wallet was opened.');
          return address;
        },
      });

      const own = book.read().accounts;
      if (own.find((a) => a.index === 0)?.address !== first) throw new Error('Another wallet was opened.');
      const news = found.filter((a) => !own.some((x) => x.index === a.index));
      addAccounts(news.map((a) => ({ ...a, name: `Account ${a.index + 1}` })));
      if (complete) store.write('accounts.found', true);
      return { count: news.length, complete };
    })().finally(() => {
      finding = null;
    }));

  const foundText = (n) => `${n} more ${n === 1 ? 'account' : 'accounts'} added.`;

  /** Once for each wallet, in the background. */
  async function findOnce() {
    if (store.read('accounts.found', false)) return;
    const work = async () => {
      const { count, complete } = await find();
      if (!complete) throw Object.assign(new Error('Not everything could be checked.'), { offline: true });
      return count;
    };
    const count = await keepTrying(work, { here: () => exists() && !loggedOut() });
    if (!count) return;
    toast(foundText(count));
    app.listChanged();
  }

  const lists = myLists({
    store,
    ask: askLists,
    signer,
    introduce: app.introduce,
    accounts: () => book.read().accounts,
    addAccounts,
    changed: () => app.listChanged(),
  });

  const look = () => !document.hidden && !loggedOut() && lists.sync();
  setTimeout(look, 500);
  setInterval(look, 5 * 60_000); // and whenever somebody comes back to the app
  addEventListener('online', look);
  document.addEventListener('visibilitychange', look);
  /* Locks after some quiet minutes, ten unless the owner chose otherwise. Timers stand still while a computer sleeps or an app is in
     the background, so the clock decides, not the timer. */
  let timer = null;
  let used = 0;
  const quiet = () => {
    const chosen = store.read('lock.after', '10');
    return Number(LOCKS.some(([m]) => m === chosen) ? chosen : 10) * 60_000;
  };
  const stale = () => used > 0 && Date.now() - used >= quiet();

  const lock = () => {
    clearTimeout(timer);
    timer = null;
    used = 0;
    return signer.lock();
  };

  const touch = () => {
    clearTimeout(timer);
    used = Date.now();
    timer = setTimeout(lock, quiet());
  };

  const stir = () => {
    if (stale()) lock();
    else if (timer) touch();
  };

  addEventListener('pointerdown', stir, { passive: true, capture: true });
  addEventListener('keydown', stir, { capture: true });
  document.addEventListener('visibilitychange', () => {
    if (stale()) lock();
  });

  async function open(key) {
    await signer.open(key);
    if (!store.read('accounts.found', false)) await workOut();
    store.drop('out');
    touch();
    await lists.open(key);
    lists.sync();
    const b = book.read();
    signer.ready(b.accounts[b.active]?.index ?? 0).catch(() => {});
  }

  /** Locks a wallet from an older version the present way, in the background. Until that has worked, the old lock stays. */
  async function renew(vault, key, pass) {
    try {
      const next = await renewed(vault, key, pass, signer.stretch);
      // Meanwhile there may be a new password or another wallet.
      if (next && JSON.stringify(store.read('vault', null)) === JSON.stringify(vault)) store.write('vault', next);
    } catch {
      // tried again when the wallet is unlocked next time
    } finally {
      key.fill(0);
    }
  }

  /* ---------- passkeys ---------- */
  const passkey = passkeys(passkeyDevice);
  /** Whether new wallets are made with a passkey here. It is known long before somebody gets to that page. */
  const usual = passkey.likely();
  let touchHere = false;
  usual.then((yes) => (touchHere = yes));
  /** Whether a computer without them can ask a phone. */
  const nearby = usual.then((yes) => !yes && passkey.phone());
  const byPasskey = (vault = store.read('vault', null)) => vault?.v === 3;

  /** Waits for a passkey, or for a password to be worked out. Another tab may have changed the wallet meanwhile, and that one stays. */
  const undisturbed = async (work) => {
    const before = JSON.stringify(store.read('vault', null));
    const done = await work;
    if (JSON.stringify(store.read('vault', null)) !== before)
      throw new Error('The wallet on this device has changed. Open this page again.');
    return done;
  };

  /** The key of the wallet on this device. `pass` is only needed where it is locked with a password. */
  const takeKey = (vault, pass) => (byPasskey(vault) ? passkey.open(vault) : tryPassword(vault, pass));

  /* A simple password is fine as long as nobody can try them all. After a few wrong ones in a row there is a pause that grows. */
  async function tryPassword(vault, pass) {
    const { wrong = 0, at = 0 } = store.read('wrong', {});
    const pause = wrong < FREE_TRIES ? 0 : Math.min(300, 10 * 2 ** (wrong - FREE_TRIES)) * 1000;
    const left = Math.ceil((at + pause - Date.now()) / 1000);
    if (left > 0 && left * 1000 <= pause) throw new Error(`Wait ${left} seconds, then try again.`);
    try {
      const key = await unlockKey(vault, pass, signer.stretch);
      store.drop('wrong');
      return key;
    } catch (e) {
      if (/not right/.test(e.message)) store.write('wrong', { wrong: wrong + 1, at: Date.now() });
      throw e;
    }
  }

  /** Ask for the password or the passkey once. Resolves when the wallet is open, and rejects quietly if the person changes their mind. */
  function unlock() {
    const d = $('unlock');
    return new Promise((yes, no) => {
      let done = false;
      const touch = byPasskey();

      const input = password({ 'aria-label': 'Password', placeholder: 'Password', autocomplete: 'current-password' });
      const problem = problemLine();

      const go = action(
        'Unlock',
        async () => {
          const vault = store.read('vault', null);
          const key = await takeKey(vault, input.value);
          const copy = vault.v === 1 && Uint8Array.from(key);
          await open(key).finally(() => key.fill(0));
          if (copy) renew(vault, copy, input.value);
          done = true;
          d.close();
          findOnce().catch(() => {}); // tried again at the next unlock
          yes();
        },
        {
          kind: 'primary wide',
          problem,
          busy: touch ? 'Waiting for your passkey…' : 'Unlocking…',
          lead: touch && 'finger',
        },
      );

      onEnter(input, () => go);
      d.replaceChildren(
        h(
          'div',
          { class: 'body stack center' },
          logo(48),
          h('h2', { id: 'unlock-title' }, 'Unlock your wallet'),
          h('p', { class: 'muted' }, touch ? 'Confirm with your passkey.' : 'Your password stays on this device.'),
          !touch && withEye(input),
          problem,
          go,
          h(
            'div',
            { class: 'buttons' },
            button('Cancel', () => d.close(), 'plain'),
            button(
              touch ? 'Passkey not working?' : 'Forgot password?',
              () => {
                d.close();
                closeDialog();
                app.go('restore');
              },
              'plain',
            ),
          ),
        ),
      );
      d.onclose = () => {
        if (done) return;
        if (touch) passkey.cancel();
        no(Object.assign(new Error('Cancelled. Nothing was sent.'), { quiet: true }));
      };
      d.showModal();
      if (touch) go.click();
      else input.focus();
    });
  }

  const ensureOpen = async () => {
    if (stale()) await lock();
    if (!(await signer.isOpen())) await unlock();
    else {
      const b = book.read();
      signer.ready(b.accounts[b.active].index).catch(() => {});
    }
  };

  /* ---------- locking the wallet by hand ----------
     It stays on this device, locked with its password. Its safes can still be watched, and everything else asks to unlock it. */
  const loggedOut = () => exists() && store.read('out', false);

  async function leave() {
    await lock();
    store.write('out', true);
    store.drop('guest'); // the way in is the first page again
    store.drop('last.node'); // it holds the balance
    const { purse, ...rest } = book.read(); // and so do the remembered coins
    book.write(rest);
    app.forgetTyped();
    app.forgetLink();
    closeDialog();
    app.go('');
  }

  /** Locks at once. Only somebody without a backup is asked first. */
  const logOut = () =>
    words().ok
      ? leave()
      : openDialog(
          'Lock your wallet?',
          h('p', { class: 'notice warn' }, icon('bell'), 'Back up your recovery phrase first.'),
          button('Cancel', closeDialog),
          action('Lock wallet', leave, { kind: 'primary', busy: 'Locking…' }),
        );

  /** Is the list of safes meant to be kept online? */
  const syncing = () => askLists && !lists.missing() && !store.read('list.off', false);

  const removeWallet = () => {
    const typed = h('input', { autocomplete: 'off', autocapitalize: 'none' });
    const problem = problemLine();
    const word = file().ok ? 'remove' : 'remove everything';

    openDialog(
      'Remove your wallet?',
      [
        h(
          'p',
          {},
          backedUp()
            ? 'Make sure you have your recovery phrase.'
            : 'Not backed up. Any funds in this wallet will be lost.',
        ),
        !file().ok &&
          h(
            'p',
            { class: 'bad' },
            `Safes not backed up. ${loggedOut() ? 'Unlock, then download' : 'Download'} your backup file first.`,
          ),
        syncing() && h('p', { class: 'hint' }, 'Your online copy stays. To delete it, turn off Sync online first.'),
        h('label', {}, `Type ${word} to continue`, typed),
        problem,
      ],
      button('Cancel', closeDialog),
      action(
        'Remove',
        async () => {
          if (typed.value.trim().toLowerCase() !== word) throw new Error(`Type ${word}.`);
          await lock();
          await lists.stop(); // or it could still store a list that is already half cleared
          for (const a of book.read().accounts) for (const k of ['tokens', 'noid']) store.drop(`${k}.${a.address}`);
          lists.forget(); // while it still knows the accounts
          for (const k of [
            'vault',
            'out',
            'wallet',
            'backedUp',
            'words.checked',
            'words.later',
            'words.since',
            'words.again',
            'backup.of',
            'backup.keptOf',
            'backup.checked',
            'lock.after',
            'alerts',
            'alerts.told',
          ])
            store.drop(k);
          // Its safes and contacts go too, or the next wallet on this device would take them into its own list.
          for (const k of ['last.node', 'book.node', 'list.marks', 'list.off']) store.drop(k);
          store.clear('node');
          store.drop('guest');
          app.forgetTyped();
          app.forgetLink();
          closeDialog();
          app.go('');
        },
        { kind: 'danger', problem },
      ),
    );
  };

  addEventListener('storage', async ({ key, oldValue, newValue }) => {
    // Another tab changed to another wallet. Nothing of the one before may stay in this one.
    if (key === 'noidsafe.wallets') {
      await lock();
      return location.reload();
    }
    // Another tab locked or unlocked, or removed the wallet. A changed password is no reason to stop.
    if (key !== 'noidsafe.out' && !(key === 'noidsafe.vault' && !(oldValue && newValue))) return;
    app.forgetTyped();
    if (loggedOut() || !exists()) await lock();
    if (!exists()) lists.stop(); // or it could bring back what was just removed
    if (app.demo()) return;
    if (exists() && parts()[0] === 'restore') return; // somebody may be typing their words here
    closeDialog();
    app.route();
  });

  const HEADLINE = 'Let the blockchain keep you on budget';
  const WHAT = 'A wallet and a safe for your assets. Save for years, spend a little every month, and pay offline.';

  /**
   * One safe as the app shows it, in a phone on a phone and in a window on a computer. It opens the demo.
   * The values follow the market price, and without one they stay as on 27 December 2026. The demo safe has the same NOID.
   */
  const example = (app) => {
    const menu = (...items) =>
      items.map(([pic, name], i) => h('span', { class: i ? null : 'on' }, icon(pic), h('small', {}, name)));
    const [home, moves, people, settings] = [
      ['wallet', 'Home'],
      ['swap', 'Transactions'],
      ['book', 'Address book'],
      ['settings', 'Settings'],
    ];
    return h(
      'a',
      { class: 'tale mock', href: `${app}demo`, 'aria-label': 'Example of a safe. Try the demo' },
      h('span', { class: 'mock-bar', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      h('span', { class: 'mock-side', 'aria-hidden': 'true' }, menu(home, moves, people, settings)),
      h(
        'div',
        { class: 'mock-page' },
        h('div', { class: 'mock-head' }, logo(28), h('strong', {}, 'Sam’s safe')),
        h(
          'div',
          { class: 'card' },
          h('h3', {}, 'Total balance'),
          bigValue(125_000 * NOID, '125,000 NOID'),
          h('small', { class: 'muted' }, 'Locked for 10 years'),
        ),
        h(
          'div',
          { class: 'card' },
          h('h3', {}, 'Spending limit'),
          h(
            'div',
            { class: 'gauge' },
            ring(1, icon('out')),
            h('span', {}, dollarsFirst(1000 * NOID, '1,000 NOID'), h('small', {}, 'Every 30 days')),
          ),
        ),
        h(
          'div',
          { class: 'card' },
          rows([
            ['Need more?', 'Guardians approve'],
            ['At the end', 'Someone you choose'],
          ]),
        ),
      ),
      h('span', { class: 'mock-tabs', 'aria-hidden': 'true' }, menu(home, moves, people, settings)),
    );
  };

  /** What it does. */
  const USES = [
    ['wallet', 'Wallet', 'Send, receive and swap NOID and tokens'],
    ['lock', 'Safe', 'For you, or for someone you look after'],
    ['scan', 'Offline', 'Pay by QR code. Confirmed once online.'],
  ];
  /** What makes it worth trusting. */
  const TRUST = [
    ['check', 'Nobody can raise the limit', 'Not you, not us, not a thief'],
    ['key', 'Your keys stay with you', 'We never see them'],
    ['eye', '100% public code', 'Anyone can read it'],
  ];
  /** Each with a picture and a few words. */
  const points = (list) =>
    h(
      'div',
      { class: 'tale promises' },
      list.map(([pic, what, more]) =>
        h(
          'p',
          {},
          h('span', { class: 'round' }, icon(pic)),
          h('span', { class: 'two' }, h('strong', {}, what), h('small', {}, more)),
        ),
      ),
    );

  const wayIn = (title, content, get) =>
    h(
      'div',
      { class: 'stack way-in' },
      card(null, null, h('div', { class: 'stack connect' }, h('h1', {}, title), content)),
      !installed &&
        h(
          'a',
          { class: 'get-app', href: get },
          icon('download'),
          h('span', {}, h('strong', {}, 'Get the app'), h('small', {}, 'For Windows, Mac and Android')),
          icon('right'),
        ),
    );

  /** What NoidSafe is, with the way in beside it. */
  const told = (app, way) =>
    h(
      'div',
      { class: 'entrance' },
      h('div', { class: 'opening stack' }, h('h2', {}, HEADLINE), h('p', { class: 'moment' }, WHAT)),
      way,
      builtWith(() => noidIcon(24)),
      points(USES),
      example(app),
      points(TRUST),
    );

  /** The first page of the wallet is only the way in, because noidsafe.com tells the rest. */
  const page = (title, content, below = null) =>
    h(
      'div',
      { class: 'entrance alone' },
      brand(),
      wayIn(title, content, '/get'),
      h('a', { class: 'muted', href: STORY }, 'What is NoidSafe?'),
      below,
    );

  /** The page of noidsafe.com. Every button leads to the wallet at `app`. */
  const story = (app) =>
    told(
      app,
      wayIn(
        walletNoted() ? 'Welcome back' : 'Get started',
        [
          walletNoted() && h('a', { class: 'button primary wide', href: app }, 'Continue to your wallet'),
          h(
            'a',
            { class: `button wide ${walletNoted() ? '' : 'primary'}`, href: `${app}start` },
            'Create a new wallet',
          ),
          h('a', { class: 'button wide', href: `${app}restore` }, 'Import wallet'),
          h('a', { class: 'button plain', href: `${app}demo` }, 'Try the demo'),
        ],
        `${app}get`,
      ),
    );

  /* ---------- more than one wallet ----------
     Only one is in use. The others stay on this device as they are, each with its own lock. */
  const inUse = () => {
    const { accounts } = book.read();
    const own = accounts.find((a) => a.index === 0) ?? accounts[0];
    return exists() ? [{ id: own.address, name: own.name, current: true }] : [];
  };
  const wallets = () => [...inUse(), ...store.wallets().toReversed()];

  /** Put the wallet in use aside, and take out another one if `id` is given. */
  async function change(id = null) {
    await lock();
    await lists.stop();
    store.swapWallet(id);
    app.forgetTyped();
  }

  const select = async (w) => {
    if (!w.current) await change(w.id);
    if (!w.current) store.write('out', true);
  };

  const walletRow = (w) =>
    h(
      'div',
      { class: 'wallet-row' },
      avatar(w.id, 36),
      h('span', { class: 'grow' }, h('strong', {}, w.name), h('small', {}, short(w.id))),
      action(
        'Unlock',
        async () => {
          await select(w);
          await unlock().catch((e) => {
            app.route(); // another wallet may be in use now
            throw e;
          });
          app.done();
        },
        { kind: 'primary', busy: 'Opening…' },
      ),
      iconButton('trash', `Remove ${w.name} from this device`, async () => {
        await select(w);
        removeWallet();
      }),
    );

  /** Goes to a page that makes or restores a wallet. One that is in use is put aside first. */
  const another = (page) => async () => {
    if (exists()) await change();
    app.go(page);
  };

  const asGuest = () => {
    store.write('guest', true);
    app.go('');
  };

  /** The way in: for somebody new, for somebody whose wallet is locked, and for whoever wants to do something that needs a wallet. */
  const entrance = (why) => {
    const known = wallets();
    const reason = why && h('p', { class: 'notice' }, icon('wallet'), why);
    const back = store.read('guest', false)
      ? h('a', { class: 'button plain', href: '/' }, 'Back')
      : button('Continue as guest', asGuest, 'plain');

    if (!known.length)
      return page(
        'Get started',
        [
          reason,
          h('a', { class: 'button primary wide', href: '/start' }, 'Create a new wallet'),
          h('a', { class: 'button wide', href: '/restore' }, 'Import wallet'),
          back,
        ],
        builtWith(() => noidIcon(24)),
      );
    return page('Welcome back', [
      reason,
      h('div', { class: 'wallet-rows' }, known.map(walletRow)),
      h('p', { class: 'or' }, 'or'),
      action('Create a new wallet', another('start'), { kind: 'wide' }),
      action('Import another wallet', another('restore'), { kind: 'wide' }),
      h('p', { class: 'hint' }, 'The wallets above stay on this device.'),
      back,
    ]);
  };

  /** Somebody who already has a wallet here and wants a new one. */
  const already = () =>
    page('You have a wallet here', [
      h('a', { class: 'button primary wide', href: '/' }, 'Continue to your wallet'),
      action('Create a new wallet', another('start'), { kind: 'wide' }),
      action('Import another wallet', another('restore'), { kind: 'wide' }),
      h('p', { class: 'hint' }, 'Your wallet stays on this device.'),
    ]);

  /* ---------- first run ---------- */
  /** What the home page shows in place of the wallet, until there is one or its owner logs in. */
  const welcome = () => {
    const known = wallets().length > 0;
    return h(
      'section',
      { class: 'card welcome-card stack' },
      h('h1', {}, known ? 'Your wallet is locked' : 'Add a wallet'),
      h(
        'div',
        { class: 'buttons' },
        known
          ? h('a', { class: 'button primary', href: '/welcome' }, 'Unlock wallet')
          : h('a', { class: 'button primary', href: '/start' }, 'Create a new wallet'),
        !known && h('a', { class: 'button', href: '/restore' }, 'Import wallet'),
        button('Try the demo', () => app.practice(), 'plain'),
      ),
    );
  };

  /** `fresh`: it was made just now, so there is nothing to look for, and nobody has its words yet. */
  async function save(key, vault, fresh) {
    store.write('vault', vault);
    store.drop('out');
    await signer.open(key);
    const first = {
      index: 0,
      address: await signer.address(0),
      name: store.wallets().length ? `Wallet ${store.wallets().length + 1}` : 'Account 1',
    };
    book.write({ ...emptyBook(), accounts: [first], known: fresh ? { [first.address]: [] } : {} });
    if (fresh) store.write('accounts.found', true);
    store.write('backedUp', !fresh);
    if (!fresh) store.write('words.checked', Date.now());
    await open(key);
  }

  /* ---------- protecting the money: the 24 words (wallet and money) and the backup file (which safes, accounts and people) ---------- */
  const mySafes = () => store.list('node');

  const words = () => wordsState(store);
  const file = () => safesState(store, mySafes(), book.read().accounts);

  /** Sealing and opening again with the same key, so a file is only ever offered after it has been proven to work. */
  const makeFile = async (key) => {
    const code = await sealBackup(key, {
      v: 1,
      accounts: book.read().accounts.map(({ index, name }) => ({ index, name })),
      people: store.read('book.node', {}),
      safes: mySafes().map(written),
    });

    if (!covered(await openBackup(key, code), mySafes(), book.read().accounts))
      throw new Error('The file could not be made correctly. Nothing was saved. Please try again.');
    return code;
  };

  const saveBackup = () =>
    withKey('Download backup file', async (key) => {
      const mine = Uint8Array.from(key);
      const code = await makeFile(key);
      const next = button('Next', () => checkFile(mine), 'primary');

      const kept = () => {
        store.write('backup.keptOf', file().contents);
        next.disabled = false;
        next.focus();
      };

      next.disabled = true;
      openDialog(
        'Download backup file',
        [
          stepper(1, ['Download', 'Verify']),
          h('p', {}, 'Encrypted. Opens with your recovery phrase.'),
          h(
            'div',
            { class: 'buttons' },
            saveFile &&
              button(
                'Save file',
                () => {
                  saveFile(`noidsafe-safes-${new Date().toISOString().slice(0, 10)}.txt`, code);
                  kept();
                  toast('File saved to your downloads.');
                },
                'primary',
              ),
            shareText &&
              action(
                'Share',
                async () => {
                  await shareText(code);
                  kept();
                },
                { lead: 'share', kind: saveFile ? '' : 'primary' },
              ),
            app.linkButton(() => (kept(), code)),
            action(
              'Copy as text',
              async () => {
                await copyText(code);
                kept();
                toast('Copied. Paste it somewhere you will find again.');
              },
              { lead: 'copy' },
            ),
          ),
          h('p', { class: 'hint' }, 'Keep it outside this device.'),
        ],
        next,
      );
      $('dialog').addEventListener(
        'close',
        () => {
          if (!checking) mine.fill(0);
        },
        { once: true },
      );
    });

  let checking = false;

  /** The reminder goes away only here: when the saved copy itself has been opened and holds every safe. */
  function checkFile(key) {
    checking = true;

    const pasted = h('textarea', {
      placeholder: 'noidsafebackup1:…',
      spellcheck: 'false',
      autocapitalize: 'none',
      autocomplete: 'off',
      'aria-label': 'Backup file',
    });

    const problem = problemLine();
    const picked = h('span', { class: 'hint' });

    const pick =
      saveFile &&
      h(
        'label',
        { class: 'button primary pick' },
        icon('right'),
        'Open the saved file',
        h('input', {
          type: 'file',
          accept: '.txt,text/plain',
          'aria-label': 'Open the saved file',
          onchange: async (e) => {
            const f = e.target.files[0];
            if (!f || f.size > 1_000_000) return;
            pasted.value = (await f.text()).trim();
            picked.textContent = f.name;
            go.click();
          },
        }),
      );
    const go = action(
      'Check',
      async () => {
        if (!isSafesBackup(pasted.value))
          throw new Error(
            pasted.value.trim() ? 'Not a NoidSafe backup file.' : 'Open the file you saved, or paste its text.',
          );
        const inside = await openBackup(key, pasted.value);
        if (!covered(inside, mySafes(), book.read().accounts))
          throw new Error('This copy works, but it is older and misses something. Save a new one.');
        store.write('backup.of', file().contents);
        store.write('backup.checked', Date.now());
        const n = mySafes().length;
        closeDialog();
        toast(`Checked. ${n === 1 ? 'Your safe is' : `All ${n} safes are`} in it.`);
        app.route();
      },
      { kind: pick ? '' : 'primary', problem, busy: 'Opening…' },
    );

    openDialog(
      'Verify backup file',
      [
        stepper(2, ['Download', 'Verify']),
        h('p', {}, 'Open the file you downloaded.'),
        pick && h('div', { class: 'buttons' }, pick, picked),
        h(
          'label',
          {},
          pick ? 'Or paste its text' : 'Go to where you saved it, copy the text and paste it here',
          pasted,
        ),
        problem,
      ],
      button('Later', closeDialog, 'plain'),
      go,
    );
    $('dialog').addEventListener(
      'close',
      () => {
        key.fill(0);
        checking = false;
        if (!file().ok) app.route();
      },
      { once: true },
    );
  }

  const stepper = (now, names) =>
    h(
      'ol',
      { class: 'steps' },
      names.map((n, i) =>
        h(
          'li',
          { class: i + 1 < now ? 'done' : i + 1 === now ? 'now' : null },
          h('b', {}, i + 1 < now ? icon('check') : String(i + 1)),
          n,
        ),
      ),
    );

  /** What the wallet needs from its owner, for the attention page. Each item stays until it is proven, not until it is clicked. */
  function tasks() {
    if (app.demo() || !exists() || loggedOut()) return [];
    const list = [];
    const w = words();
    const f = file();

    if (!w.ok)
      list.push({
        title: 'Back up your recovery phrase',
        text: `Without it, you lose access if you lose ${byPasskey() ? 'your passkey' : 'this device'}.`,
        actions: () => button('Back up now', backup, 'primary'),
      });
    else if (w.due)
      list.push({
        title: 'Confirm your recovery phrase',
        text: `${w.checked ? `Last confirmed ${dayOf(w.checked)}. ` : ''}Make sure you still have it.`,
        actions: () => [button('Confirm', recheck, 'primary'), button('Remind me later', later, 'plain')],
      });

    if (!f.ok && f.kept)
      list.push({
        title: 'Verify backup file',
        text: 'Open the file once to make sure it works.',
        actions: () => [
          button('Verify', () => withKey('Verify backup file', openCheck), 'primary'),
          button('Save a new one', saveBackup),
        ],
      });
    else if (!f.ok && lists.late())
      list.push({
        title: f.old ? 'Update your backup file' : 'Download backup file',
        text: f.old ? 'Your backup file is out of date.' : 'Restores your safes if you lose this device.',
        actions: () => button('Download', saveBackup, 'primary'),
      });
    return list;
  }

  const openCheck = async (key) => checkFile(Uint8Array.from(key));

  const later = () => {
    store.write('words.later', Date.now() + 7 * 86_400_000);
    app.route();
  };

  const dayOf = (at) =>
    `on ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`;

  /** Bring back safes from a backup, or from one or more safe codes. Returns how many. */
  async function bringBack(text, key) {
    const s = text.trim();
    if (!s) return 0;
    if (!isSafesBackup(s)) {
      const list = s
        .split(/\s+/)
        .map(readShareCode)
        .filter((r) => r.network === 'node');

      for (const r of list) store.merge(r);
      return list.length;
    }

    const data = await openBackup(key, s);
    const safes = (data.safes ?? []).map(validateRecord).filter((r) => r.network === 'node');

    for (const r of safes) store.merge(r);
    store.write('book.node', {
      ...Object.fromEntries(
        Object.entries(data.people ?? {})
          .filter(([a, n]) => isAddress(a) && typeof n === 'string')
          .map(([a, n]) => [a, n.slice(0, 40)]),
      ),
      ...store.read('book.node', {}),
    });
    const b = book.read(); // addresses are worked out again here, never taken from the backup
    await signer.open(key);
    touch();
    for (const { index, name } of (data.accounts ?? []).slice(0, 50)) {
      if (!Number.isInteger(index) || index < 0 || index > 1000) continue;

      const own = b.accounts.find((a) => a.index === index);
      const label = String(name).slice(0, 40);

      if (own) own.name = label;
      else b.accounts.push({ index, address: await signer.address(index), name: label });
    }
    book.write(b);
    if (covered(data, mySafes(), b.accounts)) {
      store.write('backup.of', file().contents);
      store.write('backup.checked', Date.now());
    } // only if it holds everything on this device
    return safes.length;
  }

  const addBackup = (text, then) =>
    withKey('Import backup file', async (key) => {
      const n = await bringBack(text, key);
      closeDialog();
      toast(`${n} ${n === 1 ? 'safe' : 'safes'} added.`);
      then();
    });

  /** One touch where the device has passkeys. Everybody else, or whoever prefers it, chooses a password. */
  function start() {
    const box = h('div', { class: 'small-page' });
    usual.then((yes) => box.replaceChildren(yes ? withPasskey(box) : withPassword(box)));
    return box;
  }

  const firstPage = (...inside) => card(null, null, h('div', { class: 'stack' }, brand(), ...inside));

  function withPasskey(box) {
    const problem = problemLine();
    const instead = (why) => box.replaceChildren(withPassword(box, why));
    return firstPage(
      h('h1', {}, 'Create your wallet'),
      h('p', { class: 'muted' }, 'Use your fingerprint, face or device PIN. It asks twice.'),
      problem,
      action(
        'Create with passkey',
        async () => {
          if (exists()) throw new Error('This device already has a wallet.');
          let made;
          try {
            made = await undisturbed(passkey.create());
          } catch (e) {
            if (e.unfit) return instead(e.message);
            throw e;
          }
          await save(made.key, made.vault, true).finally(() => made.key.fill(0));
          toast('Your wallet is ready.');
          app.done();
        },
        { kind: 'primary wide', lead: 'finger', problem, busy: 'Waiting for your passkey…' },
      ),
      button('Use a password instead', () => instead(), 'wide'),
      h('a', { class: 'button plain', href: '/' }, 'Back'),
    );
  }

  /** The passkey stays on the phone. This computer gets a password, so that nobody needs the phone for every unlock. */
  function withPhone(box) {
    const problem = problemLine();
    const instead = (why) => box.replaceChildren(withPassword(box, why));
    return firstPage(
      h('h1', {}, 'Use your phone'),
      h('p', { class: 'muted' }, 'Scan the code with your phone. It asks twice. Bluetooth has to be on.'),
      problem,
      action(
        'Continue',
        async () => {
          if (exists()) throw new Error('This device already has a wallet.');
          let made;
          try {
            made = await passkey.create(true);
          } catch (e) {
            if (e.unfit) return instead('Passkeys on that phone cannot hold a wallet. Choose a password instead.');
            throw e;
          }
          box.replaceChildren(withPassword(box, '', made.key));
        },
        { kind: 'primary wide', lead: 'finger', problem, busy: 'Waiting for your phone…' },
      ),
      button('Use a password instead', () => instead(), 'wide'),
      h('a', { class: 'button plain', href: '/' }, 'Back'),
    );
  }

  /** `made`: the key of a wallet that a phone's passkey already opens. */
  function withPassword(box, why, made = null) {
    const pass = password({ placeholder: 'At least 4 characters', autocomplete: 'new-password' });
    const problem = problemLine();
    pass.addEventListener('input', () => (problem.textContent = ''));
    const go = action(
      'Create wallet',
      async () => {
        if (exists()) throw new Error('This device already has a wallet.');
        const key = made ?? newKey();
        await save(key, await lockKey(key, pass.value, signer.stretch), true);
        if (made) {
          toast('Your wallet is ready.');
          app.done();
        } else app.show(await wordsPage(key));
        key.fill(0);
      },
      { kind: 'primary wide', problem, busy: 'Creating…' },
    );

    const other = h('div', { class: 'stack' });
    if (!made)
      nearby.then((yes) => {
        if (yes) other.append(button('Use a passkey on your phone', () => box.replaceChildren(withPhone(box)), 'wide'));
      });

    onEnter(pass, () => go);
    return firstPage(
      h('h1', {}, 'Choose a password'),
      why && h('p', { class: 'notice' }, icon('help'), why),
      h('p', { class: 'muted' }, 'It unlocks your wallet on this device.'),
      passwordField('Password', pass),
      problem,
      go,
      other,
      h('a', { class: 'button plain', href: '/' }, 'Back'),
    );
  }

  /** What another device of the same wallet knows, and accounts with money. A slow network does not hold up the wallet. */
  async function gather(key, saved = '') {
    const patient = (work) => Promise.race([work, new Promise((r) => setTimeout(r, 15_000))]);
    await patient(lists.sync());
    await bringBack(saved, key);
    await patient(find().catch(() => {})); // last, so that names from other devices win
    findOnce().catch(() => {}); // goes on in the background if something could not be asked
  }

  function sayReady() {
    const n = mySafes().length;
    const all = book.read().accounts.length;
    const here = [all > 1 && `${all} accounts`, n > 0 && `${n} ${n === 1 ? 'safe' : 'safes'}`].filter(Boolean);
    toast(here.length ? `Your wallet is ready, with ${here.join(' and ')}.` : 'Your wallet is ready.');
  }

  /** The words were not needed, so nobody knows whether they are written down. */
  const unsaved = () => {
    store.write('backedUp', false);
    store.drop('words.checked');
  };

  /** The same for a wallet that was on this device already: what it knew about its words stays true. */
  const keepingBackup = async (work) => {
    const backedUp = store.read('backedUp', false);
    const checked = store.read('words.checked', null);
    await work();
    store.write('backedUp', backedUp);
    if (checked === null) store.drop('words.checked');
    else store.write('words.checked', checked);
  };

  /** For a wallet that was made with a passkey, on another device or in another browser. */
  const usePasskey = async () => {
    if (exists()) throw new Error('This device already has a wallet.');
    const { key, vault } = await passkey.find();
    try {
      const again = await putAside(key);
      if (again) {
        await change(again);
        const before = book.read();
        await keepingBackup(() => save(key, vault, false));
        book.write(before);
      } else {
        await save(key, vault, false);
        unsaved();
        await gather(key);
      }
    } finally {
      key.fill(0);
    }
    sayReady();
    app.done();
  };

  async function sameWallet(key) {
    await signer.open(key);
    const same = (await signer.address(0)) === book.read().accounts[0].address;
    await signer.lock();
    if (!same) throw new Error('These words belong to a different wallet. Go back and choose “Import another wallet”.');
  }

  /** The wallet of this key, if it is one of those that were put aside. */
  async function putAside(key) {
    if (!store.wallets().length) return null;
    await signer.open(key);
    const address = await signer.address(0);
    await signer.lock();
    return store.wallets().some((w) => w.id === address) ? address : null;
  }

  /** `brought`: a backup that came with a link. */
  function restore(brought = '') {
    const words = h('textarea', {
      placeholder: 'word one, word two, …',
      spellcheck: 'false',
      autocapitalize: 'none',
      autocomplete: 'off',
    });

    const pass = password({ placeholder: 'At least 4 characters', autocomplete: 'new-password' });
    const problem = problemLine();
    pass.addEventListener('input', () => (problem.textContent = ''));
    let old = exists();
    let fromPhone = null; // the key of a wallet that a phone's passkey opened

    const saved = h('textarea', {
      placeholder: 'noidsafebackup1:…',
      spellcheck: 'false',
      autocapitalize: 'none',
      autocomplete: 'off',
    });
    saved.value = brought;
    const file =
      saveFile &&
      h('input', {
        type: 'file',
        accept: '.txt,text/plain',
        'aria-label': 'Import backup file',
        onchange: async (e) => {
          const f = e.target.files[0];
          if (f && f.size < 1_000_000) saved.value = (await f.text()).trim();
        },
      });
    /** `lockUp` gives the vault that keeps the key on this device. */
    const bringIn = async (lockUp) => {
      const key = fromPhone ? Uint8Array.from(fromPhone) : await readBackup(words.value);
      try {
        if (exists() !== old) throw new Error('The wallet on this device has changed. Open this page again.');
        const again = old ? null : await putAside(key);
        if (again) {
          await change(again);
          old = true; // it is on this device already, so only its lock changes
        }
        if (old) await sameWallet(key);
        else if (isSafesBackup(saved.value)) await openBackup(key, saved.value);
        else if (saved.value.trim()) saved.value.trim().split(/\s+/).forEach(readShareCode); // say so before anything is stored

        const before = book.read();
        const vault = await undisturbed(lockUp(key));
        if (old && fromPhone) {
          await keepingBackup(() => save(key, vault, false));
          book.write(before);
        } else if (old) {
          await save(key, vault, false);
          book.write(before);
          store.write('backedUp', true);
        } else {
          await save(key, vault, false);
          if (fromPhone) unsaved();
          await gather(key, saved.value);
        }
      } finally {
        key.fill(0);
      }
      words.value = '';
      fromPhone?.fill(0);
      fromPhone = null;
      if (old) toast('Your wallet is ready.');
      else sayReady();
      app.done();
    };

    const go = action(
      old ? 'Save password' : 'Import wallet',
      () => {
        const bad = badPassword(pass.value);
        if (bad) throw new Error(bad);
        return bringIn((key) => lockKey(key, pass.value, signer.stretch));
      },
      { kind: 'primary wide', problem, busy: old ? 'Saving…' : 'Importing…' },
    );
    onEnter(pass, () => go);

    // The last step: how the wallet is locked on this device. With a passkey where there are any.
    const title = h('h1', {}, old ? 'Set a new password' : 'Import your wallet');
    const lockBox = h('div', { class: 'stack' });
    const withPass = () => {
      if (old) title.textContent = 'Set a new password';
      lockBox.replaceChildren(passwordField('New password', pass), problem, go);
    };
    const withTouch = () => {
      if (old) title.textContent = 'Use your recovery phrase';
      lockBox.replaceChildren(
        problem,
        action(
          old ? 'Continue with passkey' : 'Import with passkey',
          () =>
            bringIn(passkey.guard).catch((e) => {
              if (e.unfit) withPass();
              throw e;
            }),
          { kind: 'primary wide', lead: 'finger', problem, busy: 'Waiting for your passkey…' },
        ),
        h('p', { class: 'hint center' }, 'Your fingerprint, face or device PIN. It asks twice.'),
        button('Use a password instead', withPass, 'wide'),
      );
    };
    usual.then((yes) => (yes ? withTouch() : withPass()));

    const byTouch = h('div', { class: 'stack' });
    const byPhone = h('div', { class: 'stack' });
    usual.then((yes) => {
      if (!yes || old) return;
      const wrong = problemLine();
      byTouch.append(
        action('Use my passkey', usePasskey, {
          kind: 'wide',
          lead: 'finger',
          problem: wrong,
          busy: 'Waiting for your passkey…',
        }),
        wrong,
        h('p', { class: 'or' }, 'or'),
      );
    });
    nearby.then((yes) => {
      if (!yes || old) return;
      const wrong = problemLine();
      byPhone.append(
        action(
          'Use a passkey on your phone',
          async () => {
            fromPhone = (await passkey.find(true)).key;
            byWords.hidden = true;
            byPhone.replaceChildren();
            byTouch.replaceChildren(h('p', { class: 'muted' }, 'Wallet found. Choose a password for this device.'));
            pass.focus();
          },
          { kind: 'wide', lead: 'finger', problem: wrong, busy: 'Waiting for your phone…' },
        ),
        wrong,
      );
    });

    const byWords = h(
      'label',
      {},
      'Recovery phrase',
      h('span', { class: 'hint' }, '24 words, or a private key'),
      words,
    );

    return h(
      'div',
      { class: 'small-page secret' },
      card(
        null,
        null,
        h(
          'div',
          { class: 'stack' },
          brand(),
          title,
          byTouch,
          byWords,
          !old &&
            h(
              'details',
              { class: 'more', open: !!brought },
              h('summary', {}, 'Add a backup file or safe code'),
              h('span', { class: 'hint' }, 'Only needed if a safe is missing.'),
              saved,
              file,
            ),
          !old &&
            mySafes().length > 0 &&
            h('p', { class: 'hint' }, 'Safes already on this device are added to this wallet.'),
          lockBox,
          byPhone,
          h('a', { class: 'button plain', href: '/' }, 'Back'),
        ),
      ),
    );
  }

  /** `again`: ask for the words without showing them first. */
  async function wordsPage(key, again = false) {
    const words = await toWords(key);
    const box = h('div', { class: 'small-page secret' });

    const list = h(
      'ol',
      { class: 'words' },
      words.map((w) => h('li', {}, w)),
    );
    const leave = () => {
      words.fill('');
      app.done();
    };
    const first = () =>
      box.replaceChildren(
        card(
          null,
          null,
          h(
            'div',
            { class: 'stack' },
            h('h1', {}, 'Your recovery phrase'),
            h('p', { class: 'muted' }, 'Write these down, in order. No photos.'),
            h('p', { class: 'notice warn' }, icon('lock'), h('span', {}, 'Never share it. We never ask for it.')),
            list,
            button('Continue', quiz, 'primary wide'),
            button('Remind me later', leave, 'plain'),
          ),
        ),
      );

    function quiz() {
      const ask = new Set();
      while (ask.size < (again ? 6 : 4)) ask.add(Math.floor(Math.random() * 24));

      const at = [...ask].sort((a, b) => a - b);

      const fields = at.map((i) =>
        h('input', {
          'aria-label': `Word ${i + 1}`,
          autocapitalize: 'none',
          autocomplete: 'off',
          spellcheck: 'false',
        }),
      );

      const problem = problemLine();

      const go = action(
        'Check',
        async () => {
          const wrong = at.findIndex((i, k) => fields[k].value.trim().toLowerCase() !== words[i]);
          if (wrong >= 0) throw new Error(`Word ${at[wrong] + 1} is not correct. Try again.`);
          store.write('backedUp', true);
          store.write('words.checked', Date.now());
          if (again) store.write('words.again', true);
          toast('Recovery phrase confirmed.');
          leave();
        },
        { kind: 'primary wide', problem },
      );

      onEnter(fields.at(-1), () => go);
      box.replaceChildren(
        card(
          null,
          null,
          h(
            'div',
            { class: 'stack' },
            h('h1', {}, 'Confirm recovery phrase'),
            h('p', { class: 'muted' }, 'Enter the missing words.'),
            at.map((i, k) => h('label', {}, `Word ${i + 1}`, fields[k])),
            problem,
            go,
            button(
              'Show recovery phrase',
              () => {
                again = false;
                first();
              },
              'plain',
            ),
            again && button('Remind me later', leave, 'plain'),
          ),
        ),
      );
      fields[0].focus();
    }

    if (again) quiz();
    else first();
    return box;
  }

  /** Access to the key itself, for backups, after the password or the passkey. */
  function withKey(title, use) {
    const touch = byPasskey();
    const pass = password({ autocomplete: 'current-password' });
    const problem = problemLine();

    const go = action(
      'Continue',
      async () => {
        const key = await takeKey(store.read('vault', null), pass.value);
        try {
          await use(key);
        } finally {
          key.fill(0);
        }
      },
      { kind: 'primary', problem, busy: touch ? 'Waiting…' : 'Checking…', lead: touch && 'finger' },
    );

    onEnter(pass, () => go);
    const how = touch ? h('p', { class: 'muted' }, 'Confirm with your passkey.') : passwordField('Password', pass);
    openDialog(title, [how, problem], button('Cancel', closeDialog), go);
    if (touch) go.click();
    else pass.focus();
  }

  /** Months later: the words are asked for without being shown, which is the only real proof that the paper still exists. */
  const recheck = () =>
    withKey('Confirm recovery phrase', async (key) => {
      const page = await wordsPage(key, true);
      closeDialog();
      app.show(page);
    });
  const backup = () =>
    withKey('Back up your wallet', async (key) => {
      const page = await wordsPage(key);
      closeDialog();
      app.show(page);
    });

  /** Also takes a wallet from its passkey to a password. The passkey still opens it on other devices. */
  const changePassword = () => {
    const [title, said] = byPasskey() ? ['Use a password', 'Password set.'] : ['Change password', 'Password changed.'];
    return withKey(title, async (key) => {
      const copy = Uint8Array.from(key);
      const pass = password({ placeholder: 'At least 4 characters', autocomplete: 'new-password' });
      const problem = problemLine();
      pass.addEventListener('input', () => (problem.textContent = ''));

      openDialog(
        title,
        [passwordField('New password', pass), problem],
        button('Cancel', closeDialog),
        action(
          'Save',
          async () => {
            store.write('vault', await lockKey(copy, pass.value, signer.stretch));
            closeDialog();
            toast(said);
            app.route();
          },
          { kind: 'primary', problem, busy: 'Saving…' },
        ),
      );
      $('dialog').addEventListener('close', () => copy.fill(0), { once: true });
    });
  };

  /** The other way round: a passkey in place of the password. */
  const usePasskeyInstead = () =>
    withKey('Use a passkey', async (key) => {
      store.write('vault', await undisturbed(passkey.guard(key)));
      closeDialog();
      toast('Passkey set.');
      app.route();
    });

  /* ---------- wallet home ---------- */
  function picture(text, label) {
    const cells = qr(text);
    const n = cells.length;
    const path = cells.map((r, y) => r.map((on, x) => (on ? `M${x + 2} ${y + 2}h1v1h-1z` : '')).join('')).join('');
    const look = {
      viewBox: `0 0 ${n + 4} ${n + 4}`,
      role: 'img',
      'aria-label': label,
      'shape-rendering': 'crispEdges',
    };
    return h('div', { class: 'qr' }, svg('svg', look, svg('path', { d: path, fill: '#121312' })));
  }

  const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  /** Asks for an amount. The code also tells the other device what it needs to pay without internet. */
  function request() {
    const problem = problemLine();
    const value = h('input', { inputmode: 'decimal', placeholder: '0', autocomplete: 'off' });

    const go = action(
      'Create request',
      async () => {
        const asked = parseMoney(value.value);
        if (!asked) throw new Error('Enter an amount, for example 6 or 6.5.');
        const { address, net, until } = await app.net().rpc('walletAsk', [app.offline()]);
        const said = requestText({ address, amount: asked, net });
        const pass = async () => {
          if (shareText) return shareText(said);
          await copyText(said);
          toast('Request copied.');
        };
        openDialog(
          'Payment request',
          h(
            'div',
            { class: 'stack center' },
            bigValue(asked),
            picture(said, 'QR code of your request'),
            h('p', { class: 'hint' }, net ? `Works offline until ${clock(until)}.` : 'The payer needs internet.'),
            canScan() && h('button', { type: 'button', onclick: () => scanAny() }, icon('scan'), 'Scan payment'),
            app.linkButton(() => said),
            button('Open payment file', openPayment, 'plain'),
          ),
          button('Done', closeDialog),
          action(shareText ? 'Share' : 'Copy', pass, { kind: 'primary', lead: shareText ? 'share' : 'copy' }),
        );
      },
      { kind: 'primary', problem, busy: 'Creating…' },
    );

    onEnter(value, () => go);
    openDialog(
      'Request NOID',
      [h('label', {}, 'Amount', h('span', { class: 'suffix' }, value, 'NOID'), estimate(value)), problem],
      button('Back', receive),
      go,
    );
    value.focus();
  }

  const openPayment = () =>
    pickFile()
      .then((bytes) => bytes && takePayment(bytes))
      .catch((e) => toast(e.message));

  /** One line about a payment that is on the screen. It keeps up while the window is open. `look` returns [text, icon, kind]. */
  function live(look) {
    const line = h('p', { class: 'notice' });
    let shown = '';
    const draw = () => {
      const [text, sign, kind = ''] = look();
      if (text === shown) return;
      shown = text;
      line.className = `notice ${kind}`;
      line.replaceChildren(icon(sign), h('span', {}, text));
    };
    const step = () => {
      draw();
      setTimeout(() => line.isConnected && step(), 1000);
    };
    step();
    return line;
  }

  const SOON = 'On its way. Usually confirmed in a minute.';

  /** Somebody handed over a signed payment. */
  async function takePayment(bytes) {
    try {
      const p = await app.net().rpc('walletAccept', [readPaymentFile(bytes)]);
      const title = p.status === 'done' ? 'Payment arrived' : 'Incoming payment';
      const look = () => {
        // One that has arrived is ordinary money, and no longer on this list.
        const now = p.status === 'done' ? null : (book.read().incoming ?? []).find((x) => x.txid === p.txid);
        if (!now) return ['Confirmed. The money is yours.', 'check'];
        if (now.status === 'sent') return [slow(now) ? SLOW : SOON, 'clock'];
        if (now.status === 'refused') return ['Refused. Do not hand anything over.', 'clock', 'warn'];
        if (now.status === 'failed') return ['It came too late. Nothing was paid.', 'clock', 'warn'];
        return app.offline()
          ? [`Not your money yet. Go online${p.until ? ` before ${clock(p.until)}` : ' to check it'}.`, 'clock', 'warn']
          : ['Sending…', 'clock'];
      };
      openDialog(
        title,
        [bigValue(p.amount), h('p', { class: 'muted' }, `From ${app.payerName(p.from)}`), live(look)],
        button('Done', closeDialog, 'primary'),
      );
    } catch (e) {
      openDialog('Payment not taken', h('p', { class: 'bad' }, e.message), button('Done', closeDialog, 'primary'));
      return;
    }
    await app.route();
  }

  /** The payer's side: the signed payment as a moving code. The other person scans it, so neither device needs a connection. */
  async function giveDialog({ txid, to, amount }) {
    const file = paymentFile(hexOf(await app.net().rpc('walletSigned', [txid])));
    const code = movingCode(file);
    const canvas = h('canvas', { role: 'img', 'aria-label': 'Moving QR code of the payment' });
    const pen = canvas.getContext('2d');

    const draw = (n) => {
      const cells = qr(code(n));
      canvas.width = canvas.height = cells.length + 8;
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.fillStyle = '#000';
      cells.forEach((r, y) => r.forEach((on, x) => on && pen.fillRect(x + 4, y + 4, 1, 1)));
    };

    openDialog(
      'Let them scan this',
      h(
        'div',
        { class: 'stack center' },
        h('div', { class: 'qr moving' }, canvas),
        bigValue(amount, noid(amount, 6)),
        h('p', { class: 'muted' }, `To ${app.nameOf(to)}`),
        live(() => {
          const b = book.read();
          const now = b.pending.find((p) => p.txid === txid);
          if (now?.taken) return [slow(now) ? SLOW : SOON, 'clock'];
          if (now) return [signedText(now), 'clock'];
          const done = b.activity.find((a) => a.txid === txid)?.status === 'done';
          return done ? ['Confirmed. Paid.', 'check'] : ['It came too late. Nothing was paid.', 'clock', 'warn'];
        }),
      ),
      action('Share file', () => handOver(FILE, file), { lead: 'share' }),
      button('Done', closeDialog, 'primary'),
    );

    const rest = stayAwake();
    const step = (n) => {
      if (!canvas.isConnected) return rest();
      draw(n);
      setTimeout(step, NEXT_CODE, n + 1);
    };
    step(0);
  }

  /** Looks at any code: an address or a request goes to Send, and a payment is taken. Nothing is paid without Sign or Send. */
  const scanAny = (people) =>
    scan((text) => {
      const asset = readToken(text);
      if (asset) return swap({ get: asset });
      const found = readRequest(text);
      if (!found) return false;
      send(people, { scanned: found });
    }, takePayment);

  async function receive() {
    const { address } = app.status().addresses.find((a) => a.address === app.status().active);
    const known = !app.demo() && app.offline();
    const body = await receiveBody(address, known);
    openDialog('Receive NOID', body);
    if (known || app.demo() || (await app.online())) return;
    const offline = await receiveBody(address, true);
    if (body.isConnected) body.replaceWith(offline);
  }

  /** Without internet the code also brings what the payer's device needs to know about the network. */
  async function receiveBody(address, alone) {
    const net =
      alone &&
      (
        await app
          .net()
          .rpc('walletAsk', [true])
          .catch(() => null)
      )?.net;
    return h(
      'div',
      { class: 'stack center' },
      picture(net ? requestText({ address, net }) : address, 'QR code of your address'),
      h('p', { class: 'mono wrap' }, address),
      h(
        'div',
        { class: 'buttons receive' },
        action(
          'Copy address',
          async () => {
            await copyText(address);
            toast('Address copied.');
          },
          { kind: 'primary', lead: 'copy' },
        ),
        shareText && action('Share', () => shareText(address), { lead: 'share' }),
        !app.demo() && app.linkButton(() => address),
        alone && canScan() && button('Scan payment', () => scanAny()),
        !app.demo() && button('Request amount', request),
      ),
      h('p', { class: 'hint' }, 'Only NOID or Parano1d tokens.'),
    );
  }

  /** Money of this account that waits for the network after a payment. */
  const onItsWay = () => Math.max(0, (app.status().total ?? 0) - app.status().balance);
  const haveText = () => {
    const { balance } = app.status();
    if (!onItsWay()) return noid(balance);
    return balance
      ? `${noid(balance)}, and ${noid(onItsWay())} in about a minute`
      : `${noid(onItsWay())}, ready in about a minute`;
  };

  /** Reads an address with the camera and hands it to `use`. */
  const scanAddress = (use, back = null) =>
    scan(
      (text) => {
        const found = readRequest(text);
        if (!found) return false;
        closeDialog();
        use(found.address);
      },
      takePayment,
      back,
      false,
    );

  /** One that could not be signed or came too late. The person looks at it once more, and it is an ordinary payment. */
  const sendAgain = (a) =>
    send([], {
      scanned: { address: a.to, amount: Number.isSafeInteger(a.amount) ? a.amount : null },
      later: a.status === 'later' ? a.id : null,
    });

  /** Sends NOID or a token. `asset` is the token to start with, and `later` the note that is done once this is paid. */
  function send(people, { scanned = null, asset = '', later = null, title = 'Send' } = {}) {
    const net = app.net();
    const { active } = app.status();
    const problem = problemLine();
    const patience = h(
      'p',
      { class: 'hint', role: 'status', hidden: true },
      'Signing on this phone. Older ones need a minute or two. Keep it open.',
    );
    const d = { to: '', amount: '', units: 0n };
    let asked = null; // the request that was scanned

    let token = null; // or NOID
    const label = () => (!token ? 'NOID' : token.symbol ? tokenName(token) : 'tokens');

    const field = h('input', {
      placeholder: 'o1… or choose from your address book',
      spellcheck: 'false',
      autocomplete: 'off',
      autocapitalize: 'none',
    });
    const safes = new Map();
    const isSafe = (address) => {
      if (!safes.has(address)) safes.set(address, app.isSafe(address));
      return safes.get(address);
    };
    const to = suggest(field, people, (address) => !token || !isSafe(address));
    const named = pickedName(field, people);

    const value = h('input', { inputmode: 'decimal', placeholder: '0', autocomplete: 'off' });
    const unit = h('span', { class: 'unit' }); // what is sent, next to how much
    const worth = h('small', { class: 'usd num' });
    const have = h('span', { class: 'hint' });
    const caution = h('p', { class: 'hint' }, 'Never send tokens to a safe.');

    const showWorth = () => {
      const v = token ? tokenWorth(unitsOf(value.value), token.price) : parseMoney(value.value);
      worth.textContent = v ? usdText(v) : '';
    };

    let max = false;
    const fillAmount = (text) => {
      value.value = text.replace(/,/g, '');
      showWorth();
    };
    value.addEventListener('input', () => {
      max = false;
      problem.textContent = '';
      showWorth();
    });

    /** Only what this account has, and a list only when there is something to choose. */
    function drawAssets() {
      const list = app.demo() ? [] : tokensOf(active).filter((t) => BigInt(t.units) > 0n);
      token = list.find((t) => t.asset === asset) ?? null;
      have.textContent = `You have ${token ? units(token.units) : haveText()}`;
      caution.hidden = !token;
      showWorth();

      const { balance, total } = app.status();
      const items = [
        (!token || (total ?? balance) > 0) && { value: '', label: 'NOID', note: money(balance), picture: noidIcon },
        ...list.map((t) => ({
          value: t.asset,
          label: tokenName(t),
          note: `${units(t.units)} · ${short(t.asset)}`, // names can be copied
          picture: (size) => tokenIcon(t, size),
        })),
      ].filter(Boolean);
      if (items.length < 2) return unit.replaceChildren(items[0].picture(22), label());
      const picker = choose(items, token?.asset ?? '', chooseAsset);
      picker.setAttribute('aria-label', `Asset: ${label()}`);
      unit.replaceChildren(picker);
    }

    function chooseAsset(next) {
      if (next === asset) return;
      asset = next;
      max = false;
      value.value = problem.textContent = '';
      drawAssets();
      unit.querySelector('button')?.focus();
    }

    const fill = (found) => {
      asked = found;
      field.value = found.address;
      field.dispatchEvent(new Event('input'));
      if (!found.amount) return;
      max = false;
      asset = ''; // a request is for NOID
      drawAssets();
      fillAmount(money(found.amount));
    };
    field.addEventListener('input', () => {
      problem.textContent = '';
      const found = readRequest(field.value.trim()); // a request that somebody sent as text
      if (found && found.address !== field.value.trim()) fill(found);
    });

    const look = () =>
      scan(
        (text) => {
          const found = readRequest(text);
          if (!found) return false;
          fill(found);
          first();
        },
        takePayment,
        first,
      );

    const first = () =>
      openDialog(
        title,
        [
          h('label', {}, 'To', to, named),
          scanned?.address !== DONATE &&
            canScan() &&
            !app.demo() &&
            h(
              'div',
              { class: 'buttons' },
              h('button', { type: 'button', class: 'small', onclick: look }, icon('scan'), 'Scan QR code'),
            ),
          h('label', {}, 'Amount', h('span', { class: 'suffix' }, value, unit), worth),
          h(
            'div',
            { class: 'title-row' },
            have,
            button(
              'Max',
              () => {
                max = !token;
                fillAmount(token ? units(token.units) : money(app.status().balance));
              },
              'small',
            ),
          ),
          caution,
          problem,
        ],
        button('Cancel', closeDialog),
        action('Next', next, { kind: 'primary', problem, busy: 'Checking…' }),
      );

    async function next() {
      d.to = to.value.trim();
      d.token = token;
      d.amount = max ? 'max' : parseMoney(value.value);
      if (!isAddress(d.to)) throw new Error('Check the recipient. A Parano1d address starts with o1.');
      if (d.to === active) throw new Error('That is your own address.');
      if (token) return nextToken();
      if (!d.amount) throw new Error('Enter an amount, for example 6 or 6.5.');
      if (onItsWay() && (d.amount === 'max' ? !app.status().balance : d.amount > app.status().balance))
        throw new Error('Your last payment is still being confirmed. Try again in about a minute.');
      const seen = await net.previewPay(d.to, d.amount).catch((e) => {
        if (!e.offline || app.demo()) throw e;
      });
      return seen ? review(seen) : goOffline();
    }

    async function nextToken() {
      d.units = unitsOf(value.value);
      if (!d.units) throw new Error('Enter an amount, for example 6 or 6.5.');
      if (d.units > BigInt(token.units)) throw new Error(`You have ${units(token.units)} ${label()}.`);
      if (isSafe(d.to)) throw new Error('That is a safe. Tokens sent there would be lost.');
      const seen = await net.rpc('walletPreviewToken', [token.asset, String(d.units), d.to]);
      await review({ ...seen, fee: seen.fee_micronoid });
    }

    /** Without internet the payment is signed here and handed over as a file. Nothing is signed before the person presses Sign. */
    async function goOffline() {
      const known = asked?.address === d.to ? asked.net : null;
      if (known && !believable(known.height))
        throw new Error('This request does not fit today’s date. Check the date on this device.');
      const p = await net.rpc('walletPreviewOffline', [d.to, d.amount, known]).catch((e) => {
        if (!e.stale) throw e;
      });
      if (!p) return keepForLater();
      await review({ ...p, to: d.to, fee: p.fee_micronoid, amount: p.amount_micronoid }, true);
    }

    /** Without the newest stamp of the network nobody can sign. That is no reason to lose what was typed. */
    const keepForLater = () =>
      openDialog(
        'Send when online',
        [
          h('p', { class: 'headline num' }, d.amount === 'max' ? 'Everything' : noid(d.amount, 6)),
          h('p', { class: 'muted' }, `To ${app.nameOf(d.to)}`),
          h(
            'p',
            { class: 'notice' },
            icon('clock'),
            'This phone needs internet for a moment to sign. Nothing was sent yet.',
          ),
          h('p', { class: 'hint' }, 'Or scan a new request of somebody who was online in the last minutes.'),
          problem,
        ],
        button('Back', first),
        action(
          'Keep it for later',
          async () => {
            await net.rpc('walletLater', [d.to, d.amount]);
            closeDialog();
            toast('Kept under Transactions.');
            await app.route();
          },
          { kind: 'primary', problem },
        ),
      );

    async function review(seen, offline = false) {
      await app.ensureOpen();
      problem.textContent = '';
      const price = d.token && tokenWorth(d.units, d.token.price);
      openDialog(
        'Review',
        [
          h('p', { class: 'headline num' }, `Send ${d.token ? `${units(d.units)} ${label()}` : noid(seen.amount, 6)}`),
          d.token ? price > 0 && usd(price) : usd(seen.amount),
          h(
            'div',
            { class: 'person boxed' },
            avatar(d.to, 36),
            h('span', {}, h('strong', {}, app.nameOf(d.to)), h('small', { class: 'mono wrap' }, d.to)),
          ),
          app.nameNote(d.to),
          rows([
            d.token && ['Token', h('span', { class: 'mono' }, short(d.token.asset))],
            ['Network fee', noid(seen.fee, 6)],
            offline && ['Valid until', clock(seen.until)],
          ]),
          offline && h('p', { class: 'notice' }, icon('clock'), h('span', {}, 'Offline. Sign, then let them scan it.')),
          againNote(seen),
          h('p', { class: 'hint' }, d.token ? 'Names can be copied. Check the token’s code. No undo.' : 'No undo.'),
          patience,
          problem,
        ],
        button('Back', first),
        action(
          offline ? 'Sign' : 'Send',
          async () => {
            // A phone can take minutes for this. It must not go to sleep meanwhile.
            const rest = stayAwake();
            const slow = setTimeout(() => (patience.hidden = false), 4000);
            try {
              if (offline) await net.rpc('walletSignOffline', [seen.txid]);
              else if (d.token) await net.rpc('walletPayToken', [seen.txid]);
              else await net.pay(seen);
              if (later) await net.rpc('walletForgetLater', [later]);
            } finally {
              clearTimeout(slow);
              patience.hidden = true;
              rest();
            }
            if (offline) {
              giveDialog(seen);
              await app.route();
              return;
            }
            closeDialog();
            toast(app.demo() ? 'Sent.' : 'Sent. It is confirmed in about a minute.', app.addContact(d.to) || null);
            await app.route();
          },
          { kind: 'primary', problem, busy: offline ? 'Signing…' : 'Sending…' },
        ),
      );
    }

    drawAssets();
    if (scanned) fill(scanned);
    first();
    to.focus();
    // Whoever is quicker than the first list of tokens still gets to choose.
    if (!app.demo() && !store.read(`tokens.${active}`, null))
      keepTrying(() => loadTokens(active), { here: () => unit.isConnected }).then(
        () => unit.isConnected && drawAssets(),
        () => {},
      );
  }

  /** The same page, filled in. The person can change everything, and nothing is sent before they have looked at it. */
  const donate = (people) =>
    send([...people, [DONATE, 'NoidSafe']], {
      title: 'Donate',
      scanned: { address: DONATE, amount: tip(app.status().balance) },
    });

  /** Few people expect that a payment works without internet, so the wallet says it and shows how. */
  const offlineHelp = (people) =>
    openDialog(
      'Pay without internet',
      [
        h(
          'ol',
          { class: 'numbered' },
          ['They open Receive.', 'You scan their code, then sign.', 'They scan your code.'].map((t) => h('li', {}, t)),
        ),
        h('p', { class: 'hint' }, 'One of you must go online within about an hour to confirm it.'),
      ],
      button('Receive', receive),
      button('Scan', () => scanAny(people), 'primary'),
    );

  const offlineRow = (people) =>
    h(
      'button',
      { type: 'button', class: 'get-app', onclick: () => offlineHelp(people) },
      icon('scan'),
      h('span', {}, h('strong', {}, 'Pay without internet'), h('small', {}, 'Scan each other’s QR code')),
      icon('right'),
    );

  function walletCard(people) {
    const s = app.status();
    const b = app.demo() ? emptyBook() : book.read();
    const some = s.total ?? s.balance;
    const waiting = b.pending.filter(
      (p) => !p.doubt && (!p.offline || p.taken) && p.from === s.active && (!p.call || p.token),
    ).length;

    const sum = (list) => list.reduce((n, p) => n + p.amount, 0);
    const signedOnes = sum(b.pending.filter((p) => p.offline && !p.taken && !p.doubt && p.from === s.active));
    const promised = sum((b.incoming ?? []).filter((p) => ['waiting', 'refused'].includes(p.status)));

    return [
      h(
        'section',
        { class: 'card balance' },
        h(
          'div',
          {},
          everything(),
          waiting > 0 && h('p', { class: 'hint' }, `${waiting} payment${waiting > 1 ? 's' : ''} being confirmed`),
          signedOnes > 0 && h('p', { class: 'hint' }, inUsd(signedOnes), ' signed, not sent yet'),
          promised > 0 && h('p', { class: 'hint' }, inUsd(promised), ' promised to you, not confirmed'),
          !some &&
            !s.unknown &&
            !waiting &&
            !promised &&
            !app.demo() &&
            h('p', { class: 'hint' }, h('a', { href: '/help/noid' }, 'How do I get NOID?')),
        ),
        h(
          'div',
          { class: 'buttons' },
          h(
            'button',
            { type: 'button', class: some ? 'primary' : '', onclick: () => send(people) },
            icon('out'),
            'Send',
          ),
          h('button', { type: 'button', class: some ? '' : 'primary', onclick: receive }, icon('in'), 'Receive'),
          !app.demo() && h('button', { type: 'button', onclick: () => swap() }, icon('swap'), 'Swap'),
          canScan() &&
            !app.demo() &&
            h('button', { type: 'button', onclick: () => scanAny(people) }, icon('scan'), 'Scan'),
        ),
      ),
      canScan() && !app.demo() && offlineRow(people),
    ];
  }

  /** The picture of a token. Until it is here, and if it has none, the pattern of its code. */
  const pictures = new Map();
  function tokenIcon({ asset, picture }, size) {
    const box = h('span', { class: 'token' }, avatar(asset, size));
    if (!picture) return box;
    if (!pictures.has(picture))
      pictures.set(
        picture,
        app
          .net()
          .rpc('walletPicture', [picture])
          .then((file) => createImageBitmap(file, { resizeWidth: 96, resizeHeight: 96, resizeQuality: 'high' }))
          .catch(() => {
            pictures.delete(picture); // tried again next time
            return null;
          }),
      );
    pictures.get(picture).then((image) => {
      if (!image) return;
      const canvas = h('canvas', { width: 96, height: 96, 'aria-hidden': 'true' });
      canvas.style.width = canvas.style.height = rem(size);
      canvas.getContext('2d').drawImage(image, 0, 0);
      box.replaceChildren(canvas);
    });
    return box;
  }

  const tokensOf = (address) => store.read(`tokens.${address}`, []) ?? [];
  const worthOf = (list) => list.reduce((n, t) => n + (tokenWorth(t.units, t.price) ?? 0), 0);

  /** Asks the network, and remembers the answer for the next time. */
  async function loadTokens(address) {
    const list = await app.net().rpc('walletTokens', [address]);
    store.write(`tokens.${address}`, list);
    return list;
  }

  /** How a swap ended, or nothing while it is on its way. */
  const swapEnded = (txid) => {
    const b = book.read();
    return b.pending.some((p) => p.txid === txid) ? null : b.activity.find((a) => a.txid === txid);
  };
  const swap = swapping({
    app,
    store,
    tokenIcon,
    held: tokensOf,
    loadHeld: loadTokens,
    ended: swapEnded,
    open: () => exists() && !loggedOut(),
  });

  /* ---------- what all accounts of this recovery phrase hold ---------- */
  /** Every account with its NOID, or null while nobody has said, and its tokens. */
  const holdings = () => {
    const s = app.status();
    const now = s.unknown ? null : (s.total ?? s.balance);
    if (app.demo()) return [{ address: s.active, noids: now, tokens: [] }];
    // Still known after switching to another account.
    if (now !== null && store.read(`noid.${s.active}`, null) !== now) store.write(`noid.${s.active}`, now);
    return book.read().accounts.map(({ address }) => ({
      address,
      noids: address === s.active ? now : store.read(`noid.${address}`, null),
      tokens: tokensOf(address),
    }));
  };
  const worthHere = (a) => (a.noids ?? 0) + worthOf(a.tokens);
  const heldText = (list) => {
    const kinds = new Set(list.flatMap((a) => a.tokens).map((t) => t.asset)).size;
    const noids = noid(list.reduce((n, a) => n + (a.noids ?? 0), 0));
    return kinds ? `${noids} + ${kinds} token${kinds > 1 ? 's' : ''}` : noids;
  };
  /** Tokens that nobody trades. The total cannot count them, so it says so. */
  const unpriced = (list) =>
    new Set(list.flatMap((a) => a.tokens.filter((t) => tokenWorth(t.units, t.price) === null)).map((t) => t.asset))
      .size;

  /** The account in use, for the menu at the top. */
  const accountNow = () => {
    const here = holdings().find((a) => a.address === app.status().active);
    return h(
      'span',
      { id: 'account-worth' },
      here && (here.noids === null ? '—' : dollarsFirst(worthHere(here), heldText([here]))),
    );
  };

  const askedHoldings = new Map();
  let missing = false; // the last time, somebody did not answer
  let drawTotal = () => {};

  /** Asks at most once a minute for the account in use, and every five minutes for each of the others. A few at a time. */
  async function loadHoldings() {
    const { active } = app.status();
    const due = book
      .read()
      .accounts.map((a) => a.address)
      .filter((a) => Date.now() - (askedHoldings.get(a) ?? 0) > (a === active ? 60_000 : 300_000));
    if (!due.length) return;
    for (const a of due) askedHoldings.set(a, Date.now());

    let failed = false;
    while (due.length) {
      const some = due.splice(0, 5);
      const answers = await Promise.allSettled(
        some.flatMap((a) => [
          loadTokens(a),
          a !== active &&
            app
              .net()
              .rpc('walletNoidOf', [a])
              .then((n) => exists() && store.write(`noid.${a}`, n)),
        ]),
      );
      if (!exists() || loggedOut()) return;
      answers.forEach((answer, i) => {
        if (answer.status === 'fulfilled') return;
        if (i % 2 || !store.read(`tokens.${some[i >> 1]}`, null)) failed = true;
        askedHoldings.delete(some[i >> 1]);
      });
      missing = failed;
      drawTotal();
    }
  }

  /** The first thing on the home page: everything together, and which account pays. */
  function everything() {
    const box = h('div', { class: 'everything' });
    const draw = () => {
      const { active } = app.status();
      const list = holdings();
      const here = list.find((a) => a.address === active);
      const open = list.filter((a) => a.noids === null).length;
      const held = heldText(list);
      const odd = unpriced(list);
      const real = app.demo() ? held : h('a', { href: '/assets' }, held);
      if (list.every((a) => a.noids === null))
        return box.replaceChildren(
          h('h2', {}, 'Total balance'),
          h('div', { class: 'worth value' }, h('span', { class: 'amount num' }, '—')),
          h('p', { class: 'hint' }, 'Shown once you are online.'),
        );
      box.replaceChildren(
        h('h2', {}, 'Total balance'),
        bigValue(
          list.reduce((n, a) => n + worthHere(a), 0),
          real,
        ),
        ...(odd ? [h('p', { class: 'hint no-price' }, `${odd} token${odd > 1 ? 's have' : ' has'} no price`)] : []),
        // Without a connection the line above the page says enough.
        ...((open || missing) && !app.offline()
          ? [h('p', { class: 'hint' }, missing ? 'Some balances could not be loaded.' : 'Adding your other accounts…')]
          : []),
        // Also with a single account, because this is where more are added. Its value is the total above.
        ...((list.length > 1 || !app.demo()) && here
          ? [
              h(
                'button',
                { type: 'button', class: 'account-now', onclick: accountValues },
                avatar(active, 26),
                h('span', {}, app.nameOf(active)),
                list.length > 1 &&
                  (here.noids === null ? h('strong', {}, '—') : dollarsFirst(worthHere(here), heldText([here]))),
                icon('right'),
              ),
            ]
          : []),
      );
    };
    missing = false; // whoever did not answer is asked again now
    draw();
    drawTotal = () => {
      if (box.isConnected) draw();
      document.getElementById('account-worth')?.replaceWith(accountNow());
    };
    if (!app.demo()) loadHoldings().catch(() => {});
    return box;
  }

  /** What each account holds, and a way to use another one. */
  function accountValues() {
    const { active } = app.status();
    openDialog(
      'Accounts',
      [
        h(
          'div',
          { class: 'account-values' },
          holdings().map((a) =>
            h(
              'button',
              {
                type: 'button',
                'aria-pressed': String(a.address === active),
                onclick: async () => {
                  closeDialog();
                  if (a.address !== active) await app.actAs(a.address);
                },
              },
              avatar(a.address, 36),
              h(
                'span',
                { class: 'two' },
                h('strong', {}, app.nameOf(a.address)),
                h('small', {}, a.address === active ? 'Pays when you send' : short(a.address)),
              ),
              a.noids === null ? h('span', { class: 'muted' }, '…') : dollarsFirst(worthHere(a), heldText([a])),
            ),
          ),
        ),
      ],
      button('Close', closeDialog),
      !app.demo() && h('button', { type: 'button', onclick: addAccount }, icon('plus'), 'Add account'),
    );
  }

  /* NOID, and tokens other people created on Parano1d. Tokens live only in the wallet, because a safe can hold nothing but NOID. */
  function assetsPage(people) {
    const s = app.status();
    const demo = app.demo();
    const at = `tokens.${s.active}`;
    const total = s.total ?? s.balance;
    const table = h('section', { class: 'card flush assets' });
    const note = h('p', { class: 'hint', role: 'status' });
    const sum = h('span', { class: 'usd-total num' });

    /* The whole row opens the asset. A wide screen has room for Send as well. */
    const line = (a) =>
      h(
        'div',
        { class: 'asset' },
        h(
          'button',
          { type: 'button', class: 'person', onclick: () => openAsset(a) },
          a.picture(36),
          h('span', {}, h('strong', {}, a.name), h('small', {}, a.about)),
        ),
        h('span', { class: 'num' }, a.price()),
        a.worth === null ? h('strong', { class: 'num' }, a.balance) : dollarsFirst(a.worth, a.balance),
        h('button', { type: 'button', class: 'small', 'aria-label': `Send ${a.name}`, onclick: a.send }, 'Send'),
      );
    const priced = (micro) => () => (micro === null ? '' : usd(micro));

    const draw = (list) => {
      sum.replaceChildren(s.unknown ? '' : usd(total + worthOf(list ?? [])));
      table.replaceChildren(
        h(
          'div',
          { class: 'asset head' },
          ['Asset', 'Price', 'Balance', ''].map((x) => h('span', {}, x)),
        ),
        line({
          picture: noidIcon,
          name: 'NOID',
          about: 'Parano1d',
          balance: s.unknown ? '—' : money(total),
          price: priced(1_000_000),
          worth: s.unknown ? null : total,
          send: () => send(people),
        }),
        ...(list ?? []).map((t) =>
          line({
            picture: (size) => tokenIcon(t, size),
            name: tokenName(t),
            about: short(t.asset),
            balance: units(t.units),
            price: priced(tokenWorth(1_000_000, t.price)),
            worth: tokenWorth(t.units, t.price),
            send: () => send(people, { asset: t.asset }),
            asset: t.asset,
          }),
        ),
      );
    };

    const before = demo ? [] : store.read(at, null);
    draw(before);
    if (!before) note.replaceChildren(waiting('Loading tokens…'));
    if (!demo)
      keepTrying(() => loadTokens(s.active), {
        here: () => note.isConnected,
        waiting: () => note.replaceChildren(waiting('Waiting for the network…')),
      })
        .then((list) => {
          draw(list);
          note.textContent = list.length ? '' : 'Parano1d tokens you receive appear here.';
        })
        .catch((e) => {
          if (e.quiet) return;
          note.replaceChildren(
            store.read(at, []).length ? 'Tokens as last seen. ' : 'Tokens could not be loaded. ',
            h('button', { type: 'button', class: 'small', onclick: () => app.route() }, 'Try again'),
          );
        });

    return h(
      'div',
      { class: 'stack' },
      h(
        'div',
        { class: 'title-row' },
        h(
          'span',
          { class: 'two' },
          h('h1', {}, 'Assets'),
          !demo && book.read().accounts.length > 1 && h('small', {}, app.nameOf(s.active)),
        ),
        sum,
      ),
      table,
      note,
    );
  }

  function openAsset(a) {
    openDialog(
      a.name,
      [
        h(
          'div',
          { class: 'asset-top' },
          a.picture(48),
          h('span', { class: 'headline num' }, `${a.balance} ${a.name}`),
          a.worth !== null && usd(a.worth),
        ),
        rows([
          a.price() && ['Price', a.price()],
          a.asset && ['Token', h('span', { class: 'mono' }, short(a.asset), copyButton(a.asset, 'Copy token'))],
        ]),
        a.asset && explorerLink('token', a.asset),
      ],
      button('Receive', receive),
      button('Send', a.send, 'primary'),
    );
  }

  /* Blocks come every half a minute on average, and now and then after three. */
  const SLOW = 'Taking longer than usual. Still on its way.';
  const slow = (p) => Date.now() - (p.takenAt ?? p.at ?? Date.now()) > (p.swap ? 1.5 : 4) * 60_000; // a swap ends sooner

  /** A payment that was signed without internet, and that the network does not have yet. */
  const signedText = (p) => {
    if (app.offline()) return 'Signed. Waiting for internet.';
    return p.taken === false ? 'Not accepted yet. Trying again.' : 'Signed. Sending…';
  };

  const TEXT = {
    confirming: 'Confirming…',
    refused: 'Refused. Not paid.',
    failed: 'Too late. Not paid.',
    expired: 'Not sent.',
    later: 'Waiting for you to send it',
    unsure: 'Unclear. Ask them.',
  };
  const textOf = (a) => {
    if (a.status === 'signed') return signedText(a);
    if (a.status === 'waiting') return app.offline() ? 'Not confirmed. Go online.' : 'Sending…';
    if (a.status === 'confirming' && a.swap && slow(a)) return 'Waiting for the price. Ends in a few minutes.';
    if (a.status === 'confirming' && slow(a)) return 'Taking longer than usual';
    if (a.kind === 'swap' && a.status === 'expired') return 'Price moved. Not swapped.';
    if (a.kind === 'swap' && a.status === 'unsure') return 'Unclear. Check your balance.';
    return TEXT[a.status];
  };
  const BAD = ['expired', 'unsure', 'refused', 'failed', 'later'];
  const opened = new Set(); // transactions that stay open when the page is drawn again

  /** What the active account sent and received, newest first. */
  function activity() {
    const s = app.status();
    const b = book.read();
    if (app.demo()) return [];
    return [
      ...(b.later ?? [])
        .filter((p) => p.from === s.active)
        .map((p) => ({ ...p, txid: `later ${p.id}`, kind: 'sent', height: null, status: 'later' })),
      ...(b.incoming ?? []).map((p) => ({
        ...p,
        kind: 'received',
        height: null,
        status: p.status === 'sent' ? 'confirming' : p.status,
      })),
      ...b.pending
        .filter((p) => (!p.doubt || p.lost) && (!p.call || p.token) && p.from === s.active)
        .map((p) => ({
          ...p,
          kind: p.swap ? 'swap' : 'sent',
          height: null, // the block it was made after, not the one it is in
          status: p.lost && p.doubt ? 'unsure' : p.offline && !p.taken ? 'signed' : 'confirming',
        })),
      ...b.activity.filter((a) => a.address === s.active),
    ];
  }

  const keyOf = (a) => a.txid ?? `${a.height} ${a.amount}`;
  const face = (a) =>
    a.status === 'confirming'
      ? spinner(36)
      : h('span', { class: 'round' }, icon({ sent: 'out', swap: 'swap' }[a.kind] ?? 'in'));
  const title = (a) => ({ sent: 'Sent', swap: 'Swapped' })[a.kind] ?? 'Received';
  /** What was given in a swap, and what came for it. */
  const sides = (a) => {
    const [noids, tokens] = a.swap.buy ? [a.swap.spent, a.swap.output] : [a.swap.output, a.swap.spent];
    const token = `${units(tokens)} ${tokenName(a.token)}`;
    return a.swap.buy ? [noid(Number(noids), 6), token] : [token, noid(Number(noids), 6)];
  };
  const other = (a) => {
    if (a.kind === 'swap') return `From ${sides(a)[0]}`;
    if (a.kind === 'sent') return `To ${app.nameOf(a.to)}`;
    return a.from && `From ${app.payerName(a.from)}`;
  };
  const sum = (a) =>
    a.kind === 'swap'
      ? `${a.status === 'done' ? '+' : '≈ '}${sides(a)[1]}`
      : a.token
        ? `${a.kind === 'sent' ? '-' : '+'}${units(a.token.units)} ${a.token.symbol ? tokenName(a.token) : 'tokens'}`
        : `${a.kind === 'sent' ? '-' : '+'}${noid(a.amount)}`;

  const worth = (a) => (a.token ? h('strong', { class: 'num' }, sum(a)) : dollarsFirst(a.amount, sum(a)));

  /* Asked at most once a minute for each account, because it is a question to somebody else's website. */
  const askedAt = new Map();
  function lookUp() {
    const { active } = app.status();
    if (app.demo() || !active || Date.now() - (askedAt.get(active) ?? 0) < 60_000) return;
    askedAt.set(active, Date.now());
    const here = location.pathname;
    const still = () => location.pathname === here && app.status().active === active;
    // A moment later, so that no other question has to wait for this answer. If it fails, the list stays as it is.
    setTimeout(async () => {
      const news =
        still() &&
        (await app
          .net()
          .rpc('walletReceived')
          .catch(() => false));
      if (news && still()) app.route();
    }, 500);
  }

  function activityCard() {
    lookUp();
    const list = activity();
    return (
      list.length > 0 &&
      card(
        'Recent transactions',
        h('a', { class: 'more', href: '/transactions' }, 'View all', icon('right')),
        list
          .slice(0, 5)
          .map((a) =>
            h(
              'a',
              { class: 'line brief', href: '/transactions', onclick: () => opened.add(keyOf(a)) },
              face(a),
              h(
                'span',
                { class: 'two' },
                h('strong', {}, title(a)),
                h(
                  'small',
                  { class: BAD.includes(a.status) ? 'bad' : null },
                  textOf(a) ?? [other(a), app.dayText(a.height)].filter(Boolean).join(' · '),
                ),
              ),
              worth(a),
            ),
          ),
      )
    );
  }

  function transactionsPage() {
    lookUp();
    const { active } = app.status();
    const days = new Map();

    for (const a of activity()) {
      const day = a.status === 'done' && a.height ? app.dayText(a.height) : 'Not confirmed';
      days.set(day, [...(days.get(day) ?? []), a]);
    }

    return h(
      'div',
      { class: 'stack' },
      h(
        'div',
        { class: 'title-row' },
        h('h1', {}, 'Transactions'),
        !app.demo() && explorerLink('address', active, 'All on explorer'),
      ),
      days.size
        ? [...days].map(([day, list]) =>
            h('section', { class: 'stack tight' }, h('h2', { class: 'day' }, day), list.map(transaction)),
          )
        : empty('swap', 'No transactions yet'),
    );
  }

  function transaction(a) {
    const key = keyOf(a);
    const known = a.status === 'done' || a.status === 'confirming' || a.status === 'unsure'; // the network may have it

    return h(
      'details',
      {
        class: 'tx',
        open: opened.has(key),
        ontoggle: (e) => opened[e.target.open ? 'add' : 'delete'](key),
      },
      h(
        'summary',
        {},
        face(a),
        h('span', { class: 'two' }, h('strong', {}, title(a)), other(a) && h('small', {}, other(a))),
        worth(a),
        h('span', { class: 'muted hide-small' }, a.status === 'done' && a.height ? app.timeText(a.height) : ''),
        h('span', { class: 'hide-small' }),
        h('span', { class: `state ${a.status === 'done' ? 'good' : 'warn'}` }, textOf(a) ?? 'Success'),
        icon('down'),
      ),
      h(
        'div',
        { class: 'tx-body one' },
        h(
          'div',
          { class: 'stack' },
          txDetails({
            status: textOf(a) ?? 'Success',
            date: a.height
              ? `${app.dayText(a.height)}, ${app.timeText(a.height)}`
              : a.at && new Date(a.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
            from: a.kind === 'swap' ? null : a.kind === 'sent' ? (a.address ?? a.from) : a.from,
            to: a.kind === 'swap' ? null : a.kind === 'sent' ? a.to : a.address,
            amount: a.kind === 'swap' ? sides(a).join(' → ') : a.token ? sum(a).slice(1) : a.amount,
            fee: a.fee,
            block: a.status === 'done' && a.height,
            txid: a.swap?.block ?? a.txid,
            name: app.nameOf,
            // Until it is known which transaction brought the money, the explorer's list of the address has it.
            link: a.swap
              ? explorerLink(a.swap.block ? 'tx' : 'address', a.swap.block ?? a.address ?? a.from)
              : a.txid
                ? known && explorerLink('tx', a.txid)
                : explorerLink('address', a.address),
          }),
          h(
            'div',
            { class: 'buttons' },
            a.status === 'signed' && button('Show payment code', () => giveDialog(a)),
            a.kind !== 'swap' && app.addContact(a.kind === 'sent' ? a.to : a.from),
            (a.status === 'later' || (a.status === 'expired' && !a.token)) &&
              button('Send now', () => sendAgain(a), 'primary'),
            a.status === 'later' &&
              action('Remove', async () => {
                await app.net().rpc('walletForgetLater', [a.id]);
                await app.route();
              }),
            a.status === 'failed' &&
              action('Remove from the list', async () => {
                await app.net().rpc('walletForget', [a.txid]);
                await app.route();
              }),
          ),
        ),
      ),
    );
  }

  function listText() {
    const f = file();
    if (lists.state() === 'saved') return 'Up to date.';
    if (f.inFile) return `Backup file verified ${dayOf(f.checked)}.`;
    if (lists.state() === 'waiting') return waiting('Being saved…');
    if (!syncing()) return 'Only on this device. Download a backup file.';
    return 'Starts the next time you unlock your wallet.';
  }

  function rename({ address, name }) {
    const typed = h('input', { value: name, maxlength: 40 });
    const problem = problemLine();

    const save = action(
      'Save',
      async () => {
        const next = typed.value.trim();
        if (!next) throw new Error('Enter a name.');
        const now = book.read();
        now.accounts.find((a) => a.address === address).name = next;
        book.write(now);
        lists.soon();
        closeDialog();
        await app.route();
      },
      { kind: 'primary', problem },
    );

    onEnter(typed, () => save);
    openDialog('Rename account', [h('label', {}, 'Name', typed), problem], button('Cancel', closeDialog), save);
  }

  /** The next address of the same recovery phrase. It is used from then on, until the person switches back. */
  function addAccount() {
    if (!exists() || loggedOut()) return app.go('welcome');
    const next = () => Math.max(...book.read().accounts.map((a) => a.index)) + 1;
    const name = h('input', { value: `Account ${next() + 1}`, maxlength: '40', autocomplete: 'off' });
    const problem = problemLine();
    const add = action(
      'Add account',
      async () => {
        const typed = name.value.trim();
        if (!typed) throw new Error('Enter a name.');
        await ensureOpen();
        const index = next();
        // Accounts nobody has asked about yet count as used, so that this never stops anybody without a reason.
        const empty = (a) => a.noids === 0 && store.read(`tokens.${a.address}`, null)?.length === 0;
        const used = holdings().map((a, i) => (empty(a) ? 0 : book.read().accounts[i].index));
        if (!reachable(index, used)) throw new Error(`You have ${AHEAD} empty accounts. Use one of them first.`);
        const address = await signer.address(index);

        const now = book.read();
        now.accounts.push({ index, address, name: typed });
        now.known[address] = [];
        now.active = now.accounts.length - 1;
        book.write(now);
        closeDialog();
        toast(`${typed} added.`);
        await app.route();
      },
      { kind: 'primary', problem, busy: 'Adding…' },
    );

    onEnter(name, () => add);
    openDialog(
      'Add account',
      [
        h('label', {}, 'Name', name),
        h('p', { class: 'hint' }, 'A new address in this wallet. Same recovery phrase.'),
        problem,
      ],
      button('Cancel', closeDialog),
      add,
    );
    name.select();
  }

  /** Without a wallet, or with it locked, the pages are the same but show nothing of its owner. */
  function settingsParts(setting, open) {
    const b = open ? book.read() : emptyBook();
    const safeWords = open && words().ok;

    const parts = [
      setting(
        'Accounts',
        h(
          'div',
          {},
          !open && h('p', { class: 'muted' }, 'Your accounts and their addresses.'),
          b.accounts.map((a) =>
            h(
              'div',
              { class: 'line contact' },
              h(
                'span',
                { class: 'person' },
                avatar(a.address, 36),
                h('span', {}, h('strong', {}, a.name), h('small', { class: 'mono wrap' }, a.address)),
              ),
              h(
                'span',
                { class: 'tools' },
                copyButton(a.address),
                iconButton('pen', `Rename ${a.name}`, () => rename(a)),
              ),
            ),
          ),
        ),
        h(
          'div',
          { class: 'buttons' },
          h('button', { type: 'button', onclick: addAccount }, icon('plus'), 'Add account'),
          open &&
            action(
              'Find accounts',
              async () => {
                await ensureOpen();
                const { count, complete } = await find();
                if (!complete && !count)
                  throw Object.assign(new Error('Not everything could be checked.'), { offline: true });
                toast(count ? foundText(count) : 'No other accounts with money.');
                await app.route();
              },
              { busy: 'Looking…' },
            ),
        ),
      ),
      setting(
        'Recovery phrase',
        open &&
          h(
            'p',
            { class: safeWords ? 'hint' : 'bad' },
            safeWords ? `Confirmed ${words().checked ? dayOf(words().checked) : 'before'}.` : 'Not confirmed yet.',
          ),
        h('div', { class: 'buttons' }, safeWords ? button('Show', backup) : button('Back up now', backup, 'primary')),
        h(
          'details',
          { class: 'more' },
          h('summary', {}, 'More'),
          h(
            'div',
            { class: 'buttons' },
            safeWords && button('Confirm again', recheck),
            button('Export private key', () =>
              withKey('Export private key', async (key) => {
                const code = toHexKey(key);
                hideFromScreenshots(true);
                openDialog(
                  'Private key',
                  [
                    h('p', { class: 'notice warn' }, icon('help'), 'Never share it.'),
                    h('p', { class: 'mono wrap boxed secret' }, code),
                  ],
                  button('Done', closeDialog, 'primary'),
                );
                $('dialog').addEventListener('close', () => hideFromScreenshots(false), { once: true });
              }),
            ),
          ),
        ),
      ),
      setting(
        'Safes list',
        open &&
          h('p', { class: ['saved', 'waiting'].includes(lists.state()) || file().inFile ? 'hint' : 'bad' }, listText()),
        askLists &&
          h(
            'label',
            { class: 'choice' },
            h('input', {
              type: 'checkbox',
              checked: !open || !store.read('list.off', false),
              onchange: async (e) => {
                if (e.target.checked) {
                  store.write('list.off', false);
                  await lists.sync();
                } else
                  await keepTrying(lists.erase, {
                    here: () => e.target.isConnected,
                    waiting: () => toast('Waiting for the network…'),
                  }).then(
                    () => toast('Online copy deleted.'),
                    (x) => x.quiet || toast(x.message),
                  );
                await app.route();
              },
            }),
            'Sync online',
          ),
        askLists && h('p', { class: 'hint' }, 'Encrypted. Off deletes the online copy.'),
        h(
          'details',
          { class: 'more', open: open && !syncing() },
          h('summary', {}, 'Backup file'),
          h(
            'div',
            { class: 'buttons' },
            button('Download backup file', saveBackup),
            button('Import backup file', app.importBackup),
          ),
        ),
      ),
      setting(
        'Auto-lock',
        h(
          'label',
          {},
          'Lock after',
          choose(LOCKS, open ? String(quiet() / 60_000) : '10', (v) => {
            if (!open) return;
            store.write('lock.after', v);
            if (timer) touch();
          }),
        ),
        h('div', { class: 'buttons' }, button('Lock wallet', logOut)),
      ),
      byPasskey()
        ? setting(
            'Passkey',
            h('p', { class: 'muted' }, 'Unlocks this wallet.'),
            h('div', { class: 'buttons' }, button('Use a password instead', changePassword)),
          )
        : setting(
            'Password',
            h(
              'div',
              { class: 'buttons' },
              button('Change password', changePassword),
              touchHere && button('Use a passkey instead', usePasskeyInstead),
            ),
          ),
      setting(
        'Remove wallet',
        h('p', { class: 'muted' }, 'You need your recovery phrase to restore it.'),
        h('div', { class: 'buttons' }, button('Remove wallet from this device', removeWallet, 'danger')),
      ),
    ];

    const [accounts, seed, list, ...security] = parts;
    return { accounts: [accounts], backup: [seed, list], security };
  }

  return {
    book,
    signed,
    exists,
    loggedOut,
    known: () => wallets().length > 0,
    logOut,
    unlock,
    ensureOpen,
    entrance,
    already,
    story,
    welcome,
    start,
    restore,
    receive,
    picture,
    takePayment,
    send,
    donate,
    haveText,
    walletCard,
    accountNow,
    assetsPage,
    activityCard,
    transactionsPage,
    scanAddress,
    settingsParts,
    addAccount,
    tasks,
    lists,
    addBackup,
    explain,
  };
}
