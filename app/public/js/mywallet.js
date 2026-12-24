// The person's own wallet: first run, recovery words, password, sending and receiving.
import { emptyBook } from './wallet.js';
import {
  isSafesBackup,
  lockKey,
  newKey,
  openBackup,
  readBackup,
  sealBackup,
  toHexKey,
  toWords,
  unlockKey,
  weakPassword,
} from './keys.js';
import { covered, safesState, wordsState } from './backup.js';
import { myLists } from './lists.js';
import { copyText, hideFromScreenshots, installed, saveFile, shareText } from './platform.js';
import { readShareCode, validateRecord } from './store.js';
import { isAddress } from './address.js';
import { qr } from './qr.js';
import {
  $,
  action,
  amount,
  avatar,
  button,
  card,
  closeDialog,
  both,
  copyButton,
  explain,
  h,
  icon,
  logo,
  money,
  noid,
  openDialog,
  parseMoney,
  rows,
  short,
  svg,
  toast,
  usd,
  usdText,
} from './ui.js';

const IDLE = 10 * 60_000;
const password = (props) => h('input', { type: 'password', autocomplete: 'off', ...props });
const problemLine = () => h('p', { class: 'bad', role: 'alert' });

/** Token amounts can be larger than JavaScript counts exactly. */
const units = (n) => {
  const v = BigInt(n);

  const part = String(v % 1_000_000n)
    .padStart(6, '0')
    .replace(/0+$/, '');

  return (v / 1_000_000n).toLocaleString('en-US') + (part && `.${part}`);
};

const onEnter = (input, press) =>
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      press().click();
    }
  });

export function myWallet({ store, signer, gateway, askLists, app }) {
  const book = { read: () => store.read('wallet', emptyBook()), write: (v) => store.write('wallet', v) };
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

  const lists = myLists({
    store,
    ask: askLists,
    signer,
    introduce: app.introduce,
    accounts: () => book.read().accounts,
    addAccounts,
    changed: () => app.listChanged(),
  });

  const look = () => !document.hidden && lists.sync();
  setTimeout(look, 500);
  setInterval(look, 60_000);
  document.addEventListener('visibilitychange', look);
  /* Locks after ten quiet minutes. Timers stand still while a computer sleeps or an app is in the background, so the clock decides, not the timer. */
  let timer = null;
  let used = 0;
  const stale = () => used > 0 && Date.now() - used >= IDLE;

  const lock = () => {
    clearTimeout(timer);
    timer = null;
    used = 0;
    return signer.lock();
  };

  const touch = () => {
    clearTimeout(timer);
    used = Date.now();
    timer = setTimeout(lock, IDLE);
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
    touch();
    await lists.open(key);
    lists.sync();
    const b = book.read();
    signer.ready(b.accounts[b.active]?.index ?? 0).catch(() => {});
  }

  /** Ask for the password once. Resolves when the wallet is open, and rejects quietly if the person changes their mind. */
  function unlock() {
    const d = $('unlock');
    return new Promise((yes, no) => {
      let done = false;

      const input = password({ 'aria-label': 'Password', placeholder: 'Password', autocomplete: 'current-password' });
      const problem = problemLine();

      const go = action(
        'Unlock',
        async () => {
          const key = await unlockKey(store.read('vault', null), input.value);
          await open(key).finally(() => key.fill(0));
          done = true;
          d.close();
          yes();
        },
        { kind: 'primary wide', problem, busy: 'Unlocking…' },
      );

      onEnter(input, () => go);
      d.replaceChildren(
        h(
          'div',
          { class: 'body stack center' },
          logo(48),
          h('h2', { id: 'unlock-title' }, 'Unlock your wallet'),
          h('p', { class: 'muted' }, 'Your password stays on this device.'),
          input,
          problem,
          go,
          h(
            'div',
            { class: 'buttons' },
            button('Cancel', () => d.close(), 'plain'),
            button(
              'Forgot password?',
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
        if (!done) no(Object.assign(new Error('Your wallet stayed locked, so nothing was sent.'), { quiet: true }));
      };
      d.showModal();
      input.focus();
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

  /* ---------- first run ---------- */
  const welcome = () =>
    h(
      'div',
      { class: 'welcome stack' },
      logo(72),
      h('h1', {}, 'Look after them, even when you’re gone'),
      h(
        'p',
        { class: 'muted lead' },
        'You worked hard for this. Put it aside for your children, your family or your friends, and it reaches them a little at a time, for as many years as you choose.',
      ),
      h(
        'div',
        { class: 'stack tight actions' },
        h('a', { class: 'button primary wide', href: '#/start' }, 'Create a wallet'),
        h('a', { class: 'button wide', href: '#/restore' }, 'I already have one'),
        button('Try it with practice money', () => app.practice(), 'plain'),
        !installed && h('a', { class: 'button plain', href: '#/get' }, 'Get the Windows or Android app'),
        h('a', { class: 'button plain', href: '#/help' }, 'Questions?'),
      ),
      h(
        'ul',
        { class: 'points' },
        [
          ['heart', 'They always have something, and it can’t all be spent at once'],
          ['lock', 'Nobody can change your wishes later. Not them, not us'],
          ['clock', 'It keeps its promise without you, because the blockchain enforces it'],
        ].map(([i, t]) => h('li', {}, icon(i), t)),
      ),
    );

  async function save(key, pass, fresh) {
    store.write('vault', await lockKey(key, pass));
    await signer.open(key);
    const found = [{ index: 0, address: await signer.address(0), name: 'My wallet' }];
    if (!fresh)
      for (let i = 1; i < 5; i++) {
        const address = await signer.address(i);
        if ((await gateway('getSlotsByOwner', [address]).catch(() => [])).length)
          found.push({ index: i, address, name: `Account ${i + 1}` });
      }
    book.write({ ...emptyBook(), accounts: found, known: fresh ? { [found[0].address]: [] } : {} });
    store.write('backedUp', !fresh);
    if (!fresh) store.write('words.checked', Date.now());
    await open(key);
  }

  /* ---------- protecting the money: the 24 words (wallet and money) and the safes file (which safes, accounts and people) ---------- */
  const mySafes = () => store.list('node');

  const words = () => wordsState(store);
  const file = () => safesState(store, mySafes(), book.read().accounts);

  /** Sealing and opening again with the same key, so a file is only ever offered after it has been proven to work. */
  const makeFile = async (key) => {
    const code = await sealBackup(key, {
      v: 1,
      accounts: book.read().accounts.map(({ index, name }) => ({ index, name })),
      people: store.read('book.node', {}),
      safes: mySafes(),
    });

    if (!covered(await openBackup(key, code), mySafes(), book.read().accounts))
      throw new Error('The file could not be made correctly. Nothing was saved. Please try again.');
    return code;
  };

  const saveBackup = () =>
    withKey('Save your safes file', async (key) => {
      const mine = Uint8Array.from(key);
      const code = await makeFile(key);
      const next = button('Next: check it', () => checkFile(mine), 'primary');

      const kept = () => {
        store.write('backup.keptOf', file().contents);
        next.disabled = false;
        next.focus();
      };

      next.disabled = true;
      openDialog(
        'Save your safes file',
        [
          stepper(1, ['Save it', 'Check it']),
          h(
            'p',
            {},
            'This file remembers which safes, accounts and contacts are yours. It holds no money and no key, and only your 24 words can open it, so you may email it to yourself.',
          ),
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
          h('p', { class: 'hint' }, 'Good places: your email, a cloud folder, a USB stick, or printed with your will.'),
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
      'aria-label': 'Your saved copy',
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
            pasted.value.trim()
              ? 'That is not your safes file. It starts with noidsafebackup1.'
              : 'Open the file you saved, or paste its text.',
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
      'Check your safes file',
      [
        stepper(2, ['Save it', 'Check it']),
        h(
          'p',
          {},
          'Now find the copy you just saved and open it here. This proves that it is really there and that it works.',
        ),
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
    if (app.demo()) return [];
    const list = [];
    const w = words();
    const f = file();

    if (!w.ok)
      list.push({
        title: 'Write down your 24 words',
        text: 'They bring back your wallet and your money. Without them, a lost device means lost money.',
        actions: () => button('Write them down', backup, 'primary'),
      });
    else if (w.due)
      list.push({
        title: 'Do you still have your 24 words?',
        text: `${w.checked ? `You last checked them ${dayOf(w.checked)}. ` : ''}It takes a minute, and we do not show them.`,
        actions: () => [button('Check now', recheck, 'primary'), button('Remind me next week', later, 'plain')],
      });

    if (!f.ok && f.kept)
      list.push({
        title: 'Check your safes file',
        text: 'You saved it. Now open your copy once, to be sure that it is there and works.',
        actions: () => [
          button('Check it', () => withKey('Check your safes file', openCheck), 'primary'),
          button('Save a new one', saveBackup),
        ],
      });
    else if (!f.ok && lists.late())
      list.push({
        title: f.old ? 'Save your safes file again' : 'Save your safes file',
        text: f.old
          ? 'You added something new, so your saved copy is out of date.'
          : 'NoidSafe cannot keep your list of safes online right now. This file brings it back if this device is lost.',
        actions: () => button('Save it', saveBackup, 'primary'),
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
    withKey('Open your safes file', async (key) => {
      const n = await bringBack(text, key);
      closeDialog();
      toast(`${n} ${n === 1 ? 'safe' : 'safes'} added.`);
      then();
    });

  function start() {
    const pass = password({ placeholder: 'At least 8 characters', autocomplete: 'new-password' });
    const problem = problemLine();

    const show = h('input', {
      type: 'checkbox',
      onchange: (e) => {
        pass.type = e.target.checked ? 'text' : 'password';
      },
    });
    const go = action(
      'Create wallet',
      async () => {
        if (exists()) throw new Error('This device already has a wallet.');
        const key = newKey();
        await save(key, pass.value, true);
        app.show(await wordsPage(key));
        key.fill(0);
      },
      { kind: 'primary wide', problem, busy: 'Creating…' },
    );

    onEnter(pass, () => go);
    return h(
      'div',
      { class: 'small-page' },
      card(
        null,
        null,
        h(
          'div',
          { class: 'stack' },
          h('h1', {}, 'Choose a password'),
          h('p', { class: 'muted' }, 'You will type it when you send money. It locks the wallet on this device only.'),
          h('label', {}, 'Password', pass),
          h('label', { class: 'choice' }, show, 'Show password'),
          problem,
          go,
          h('a', { class: 'button plain', href: '#/' }, 'Back'),
        ),
      ),
    );
  }

  async function sameWallet(key) {
    await signer.open(key);
    const same = (await signer.address(0)) === book.read().accounts[0].address;
    await signer.lock();
    if (!same)
      throw new Error('These words belong to a different wallet. Remove the current wallet in Settings first.');
  }

  function restore() {
    const words = h('textarea', {
      placeholder: 'word one, word two, …',
      spellcheck: 'false',
      autocapitalize: 'none',
      autocomplete: 'off',
    });

    const pass = password({ placeholder: 'At least 8 characters', autocomplete: 'new-password' });
    const problem = problemLine();
    const old = exists();

    const saved = h('textarea', {
      placeholder: 'noidsafebackup1:…',
      spellcheck: 'false',
      autocapitalize: 'none',
      autocomplete: 'off',
    });
    const file =
      saveFile &&
      h('input', {
        type: 'file',
        accept: '.txt,text/plain',
        'aria-label': 'Open your safes file',
        onchange: async (e) => {
          const f = e.target.files[0];
          if (f && f.size < 1_000_000) saved.value = (await f.text()).trim();
        },
      });
    const go = action(
      'Restore wallet',
      async () => {
        const weak = weakPassword(pass.value);
        if (weak) throw new Error(weak);
        const key = await readBackup(words.value);
        try {
          if (old) await sameWallet(key);
          else if (isSafesBackup(saved.value)) await openBackup(key, saved.value);
          else if (saved.value.trim()) saved.value.trim().split(/\s+/).forEach(readShareCode); // say so before anything is stored

          const before = book.read();
          await save(key, pass.value, false);
          if (old) {
            book.write(before);
            store.write('backedUp', true);
          } else {
            await Promise.race([lists.sync(), new Promise((r) => setTimeout(r, 15_000))]);
            await bringBack(saved.value, key);
          }
        } finally {
          key.fill(0);
        }
        const n = old ? 0 : mySafes().length;
        words.value = '';
        toast(n ? `Welcome back. ${n} ${n === 1 ? 'safe is' : 'safes are'} here too.` : 'Your wallet is ready.');
        app.go('');
      },
      { kind: 'primary wide', problem, busy: 'Restoring…' },
    );

    onEnter(pass, () => go);
    return h(
      'div',
      { class: 'small-page secret' },
      card(
        null,
        null,
        h(
          'div',
          { class: 'stack' },
          h('h1', {}, old ? 'Set a new password' : 'Restore your wallet'),
          h(
            'label',
            {},
            'Your 24 recovery words',
            h('span', { class: 'hint' }, 'Or the 64-character key from the official Parano1d wallet.'),
            words,
          ),
          !old &&
            h(
              'details',
              { class: 'more' },
              h('summary', {}, 'I also have a safes file or a safe code'),
              h(
                'span',
                { class: 'hint' },
                'Your words bring your safes back by themselves. You only need this if one is missing.',
              ),
              saved,
              file,
            ),
          h('label', {}, 'New password for this device', pass),
          problem,
          go,
          h('a', { class: 'button plain', href: '#/' }, 'Back'),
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
      app.go('');
    };
    const first = () =>
      box.replaceChildren(
        card(
          null,
          null,
          h(
            'div',
            { class: 'stack' },
            h('h1', {}, 'Write down these 24 words'),
            h(
              'p',
              { class: 'muted' },
              'They are the only way back to your money if you lose this device. Write them on paper, in order. No photo, no email.',
            ),
            h(
              'p',
              { class: 'notice warn' },
              icon('lock'),
              h('span', {}, 'Anyone who has these words can take your money. We will never ask for them.'),
            ),
            list,
            button('I wrote them down', quiz, 'primary wide'),
            button('Do this later', leave, 'plain'),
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
          if (wrong >= 0) throw new Error(`Word ${at[wrong] + 1} does not match. Look at your paper again.`);
          store.write('backedUp', true);
          store.write('words.checked', Date.now());
          if (again) store.write('words.again', true);
          toast(again ? 'Good. Your words are right.' : 'Your 24 words are checked.');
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
            h('h1', {}, again ? 'Check your 24 words' : 'Quick check'),
            h('p', { class: 'muted' }, 'Type these words from your paper. The reminder goes away once they are right.'),
            at.map((i, k) => h('label', {}, `Word ${i + 1}`, fields[k])),
            problem,
            go,
            button(
              again ? 'I can’t find them. Show the words' : 'Show the words again',
              () => {
                again = false;
                first();
              },
              'plain',
            ),
            again && button('Not now', leave, 'plain'),
          ),
        ),
      );
      fields[0].focus();
    }

    if (again) quiz();
    else first();
    return box;
  }

  /** Password-checked access to the key itself, for backups. */
  function withKey(title, use) {
    const pass = password({ autocomplete: 'current-password' });
    const problem = problemLine();

    const go = action(
      'Continue',
      async () => {
        const key = await unlockKey(store.read('vault', null), pass.value);
        try {
          await use(key);
        } finally {
          key.fill(0);
        }
      },
      { kind: 'primary', problem, busy: 'Checking…' },
    );

    onEnter(pass, () => go);
    openDialog(title, [h('label', {}, 'Password', pass), problem], button('Cancel', closeDialog), go);
    pass.focus();
  }

  /** Months later: the words are asked for without being shown, which is the only real proof that the paper still exists. */
  const recheck = () =>
    withKey('Check your 24 words', async (key) => {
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

  const changePassword = () =>
    withKey('Change password', async (key) => {
      const copy = Uint8Array.from(key);
      const pass = password({ placeholder: 'At least 8 characters', autocomplete: 'new-password' });
      const problem = problemLine();

      openDialog(
        'Change password',
        [h('label', {}, 'New password', pass), problem],
        button('Cancel', closeDialog),
        action(
          'Save',
          async () => {
            store.write('vault', await lockKey(copy, pass.value));
            closeDialog();
            toast('Password changed.');
          },
          { kind: 'primary', problem, busy: 'Saving…' },
        ),
      );
      $('dialog').addEventListener('close', () => copy.fill(0), { once: true });
    });

  /* ---------- wallet home ---------- */
  function receive() {
    const { address } = app.status().addresses.find((a) => a.address === app.status().active);
    const cells = qr(address);
    const n = cells.length;

    const path = cells.map((r, y) => r.map((on, x) => (on ? `M${x + 2} ${y + 2}h1v1h-1z` : '')).join('')).join('');
    openDialog(
      'Receive NOID',
      h(
        'div',
        { class: 'stack center' },
        h(
          'div',
          { class: 'qr' },
          svg(
            'svg',
            {
              viewBox: `0 0 ${n + 4} ${n + 4}`,
              role: 'img',
              'aria-label': 'QR code of your address',
              'shape-rendering': 'crispEdges',
            },
            svg('path', { d: path, fill: '#121312' }),
          ),
        ),
        h('p', { class: 'mono wrap' }, address),
        h(
          'div',
          { class: 'buttons' },
          action(
            'Copy address',
            async () => {
              await copyText(address);
              toast('Address copied.');
            },
            { kind: 'primary', lead: 'copy' },
          ),
          shareText && action('Share', () => shareText(address), { lead: 'share' }),
        ),
        h('p', { class: 'hint' }, 'This is your own wallet. Money in it has no limit and needs no confirmations.'),
      ),
    );
  }

  function send(people) {
    const net = app.net();
    const problem = problemLine();
    const d = { to: '', amount: '' };

    const to = h('input', {
      list: 'contacts',
      placeholder: 'o1… or choose a contact',
      spellcheck: 'false',
      autocomplete: 'off',
      autocapitalize: 'none',
    });

    const value = h('input', { inputmode: 'decimal', placeholder: '0', autocomplete: 'off' });
    const worth = h('span', { class: 'num' });

    const showWorth = () => {
      const v = parseMoney(value.value);
      worth.textContent = v ? usdText(v) : '';
    };

    let max = false;
    value.addEventListener('input', () => {
      max = false;
      showWorth();
    });

    const first = () =>
      openDialog(
        'Send NOID',
        [
          h('label', {}, 'Amount', h('span', { class: 'suffix' }, value, 'NOID')),
          h(
            'div',
            { class: 'title-row' },
            h('span', { class: 'hint' }, `You have ${noid(app.status().balance)} `, worth),
            button(
              'Send all',
              () => {
                max = true;
                value.value = money(app.status().balance).replace(/,/g, '');
                showWorth();
              },
              'small',
            ),
          ),
          h('label', {}, 'To', to),
          h(
            'datalist',
            { id: 'contacts' },
            people.map(([a, n]) => h('option', { value: a }, n)),
          ),
          problem,
        ],
        button('Cancel', closeDialog),
        action('Next', next, { kind: 'primary', problem, busy: 'Checking…' }),
      );

    async function next() {
      d.to = to.value.trim();
      d.amount = max ? 'max' : parseMoney(value.value);
      if (!d.amount) throw new Error('Enter an amount, for example 6 or 6.5.');
      if (!isAddress(d.to)) throw new Error('Check the recipient. A Parano1d address starts with o1.');
      if (d.to === app.status().active) throw new Error('That is your own address.');
      const seen = await net.previewPay(d.to, d.amount);
      await app.ensureOpen();
      problem.textContent = '';
      openDialog(
        'Review',
        [
          h('p', { class: 'headline num' }, `Send ${noid(seen.amount, 6)}`),
          usd(seen.amount),
          h(
            'div',
            { class: 'person boxed' },
            avatar(d.to, 36),
            h('span', {}, h('strong', {}, app.nameOf(d.to)), h('small', { class: 'mono wrap' }, d.to)),
          ),
          app.nameNote(d.to),
          rows([['Network fee', noid(seen.fee, 6)]]),
          h('p', { class: 'hint' }, 'Payments cannot be undone.'),
          problem,
        ],
        button('Back', first),
        action(
          'Send',
          async () => {
            await net.pay(seen);
            closeDialog();
            toast(app.demo() ? 'Sent.' : 'Sent. It is confirmed in about a minute.');
            await app.route();
          },
          { kind: 'primary', problem, busy: 'Sending…' },
        ),
      );
    }

    first();
    value.focus();
  }

  function walletCard(people) {
    const s = app.status();
    const b = app.demo() ? emptyBook() : book.read();
    const waiting = b.pending.filter((p) => !p.doubt && p.from === s.active && (!p.call || p.token)).length;

    return [
      h(
        'section',
        { class: 'card balance' },
        h(
          'div',
          {},
          h('h2', {}, app.nameOf(s.active)),
          amount(s.total ?? s.balance),
          waiting > 0 && h('p', { class: 'hint' }, `${waiting} payment${waiting > 1 ? 's' : ''} being confirmed`),
        ),
        h(
          'div',
          { class: 'buttons' },
          h(
            'button',
            { type: 'button', class: s.balance ? 'primary' : '', onclick: () => send(people) },
            icon('out'),
            'Send',
          ),
          h('button', { type: 'button', class: s.balance ? '' : 'primary', onclick: receive }, icon('in'), 'Receive'),
        ),
      ),
    ];
  }

  /* Tokens other people created on Parano1d. They live in the wallet; the network cannot put limits on them. */
  function tokensCard() {
    const s = app.status();
    const at = `tokens.${s.active}`;
    const box = h('div', { class: 'stack' });

    const draw = (list) =>
      box.replaceChildren(
        ...(list?.length
          ? [
              card(
                'Tokens',
                h('span', { class: 'hint' }, 'No spending limits'),
                list.map((t) =>
                  h(
                    'div',
                    { class: 'line contact' },
                    h(
                      'span',
                      { class: 'person' },
                      avatar(t.asset, 36),
                      h(
                        'span',
                        {},
                        h('strong', {}, t.symbol ?? 'Unnamed token'),
                        h('small', {}, t.name ?? short(t.asset)),
                      ),
                    ),
                    h(
                      'span',
                      { class: 'both' },
                      h('strong', { class: 'num' }, units(t.units)),
                      t.price && usd(Math.round(Number(t.units) * t.price)),
                    ),
                    button('Send', () => sendToken(t), 'small'),
                  ),
                ),
              ),
            ]
          : []),
      );

    draw(store.read(at, null));
    app
      .net()
      .rpc('walletTokens')
      .then((list) => {
        store.write(at, list);
        draw(list);
      })
      .catch(() => {}); // servers without their own node cannot list tokens
    return box;
  }

  function sendToken(t) {
    const net = app.net();
    const problem = problemLine();
    const label = t.symbol ?? 'tokens';
    const to = h('input', { placeholder: 'o1…', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'none' });
    const value = h('input', { inputmode: 'decimal', placeholder: '0', autocomplete: 'off' });

    const first = () =>
      openDialog(
        `Send ${label}`,
        [
          h('label', {}, 'Amount', h('span', { class: 'suffix' }, value, label)),
          h(
            'div',
            { class: 'title-row' },
            h('span', { class: 'hint' }, `You have ${units(t.units)}`),
            button(
              'Send all',
              () => {
                value.value = units(t.units).replace(/,/g, '');
              },
              'small',
            ),
          ),
          h('label', {}, 'To', to),
          h(
            'p',
            { class: 'hint' },
            'Send tokens to a person’s wallet, never to a safe. A safe can only hold NOID, and tokens sent there would be lost.',
          ),
          problem,
        ],
        button('Cancel', closeDialog),
        action('Next', next, { kind: 'primary', problem, busy: 'Checking…' }),
      );

    async function next() {
      const m = /^(\d{1,11})(?:\.(\d{1,6}))?$/.exec(value.value.trim().replace(/,/g, ''));
      const n = m ? BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0')) : 0n;
      const who = to.value.trim();

      if (!n) throw new Error('Enter an amount, for example 6 or 6.5.');
      if (n > BigInt(t.units)) throw new Error(`You have ${units(t.units)} ${label}.`);
      if (!isAddress(who)) throw new Error('Check the recipient. A Parano1d address starts with o1.');
      if (who === app.status().active) throw new Error('That is your own address.');
      if (app.isSafe(who)) throw new Error('That is a safe. Tokens sent there would be lost.');
      const seen = await net.rpc('walletPreviewToken', [t.asset, String(n), who]);
      await app.ensureOpen();
      openDialog(
        'Review',
        [
          h('p', { class: 'headline num' }, `Send ${units(n)} ${label}`),
          h(
            'div',
            { class: 'person boxed' },
            avatar(who, 36),
            h('span', {}, h('strong', {}, app.nameOf(who)), h('small', { class: 'mono wrap' }, who)),
          ),
          rows([
            ['Token', h('span', { class: 'mono' }, short(t.asset))],
            ['Network fee', noid(seen.fee_micronoid, 6)],
          ]),
          h(
            'p',
            { class: 'hint' },
            'Different tokens can share a name. Check the token’s code if it matters. Payments cannot be undone.',
          ),
          problem,
        ],
        button('Back', first),
        action(
          'Send',
          async () => {
            await net.rpc('walletPayToken', [seen.txid]);
            closeDialog();
            toast('Sent. It is confirmed in about a minute.');
            await app.route();
          },
          { kind: 'primary', problem, busy: 'Sending…' },
        ),
      );
    }

    first();
    value.focus();
  }

  function activityCard() {
    const s = app.status();
    const b = book.read();

    const list = [
      ...b.pending
        .filter((p) => (!p.doubt || p.lost) && (!p.call || p.token) && p.from === s.active)
        .map((p) => ({ ...p, kind: 'sent', status: p.lost && p.doubt ? 'unsure' : 'waiting' })),
      ...b.activity.filter((a) => a.address === s.active),
    ].slice(0, 8);

    const text = {
      waiting: 'Confirming…',
      expired: 'Not sent. Your money did not move.',
      unsure: 'Not known if it arrived. Ask the person.',
      done: null,
    };
    return (
      list.length > 0 &&
      card(
        'Wallet activity',
        null,
        list.map((a) =>
          h(
            'div',
            { class: 'line brief' },
            h('span', { class: 'round' }, icon(a.status === 'waiting' ? 'clock' : a.kind === 'sent' ? 'out' : 'in')),
            h(
              'span',
              { class: 'two' },
              h('strong', {}, a.kind === 'sent' ? `To ${app.nameOf(a.to)}` : 'Received'),
              h(
                'small',
                { class: ['expired', 'unsure'].includes(a.status) ? 'bad' : null },
                text[a.status] ?? app.dayText(a.height),
              ),
            ),
            a.token
              ? h('strong', { class: 'num' }, `-${units(a.token.units)} ${a.token.symbol ?? 'tokens'}`)
              : h('strong', { class: 'num' }, `${a.kind === 'sent' ? '-' : '+'}${noid(a.amount)}`),
          ),
        ),
      )
    );
  }

  function listText() {
    const f = file();
    if (lists.state() === 'saved') return 'Up to date.';
    if (f.inFile) return `In your own file, checked ${dayOf(f.checked)}.`;
    if (lists.state() === 'waiting') return 'Being saved…';
    if (!askLists || store.read('list.off', false)) return 'Only on this device. Save a file, so you do not lose it.';
    return 'Not online yet. It starts the next time you open your wallet with your password.';
  }

  function settingsParts(setting) {
    const b = book.read();
    return [
      setting(
        'Accounts',
        h(
          'div',
          {},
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
              copyButton(a.address),
            ),
          ),
        ),
        h(
          'div',
          { class: 'buttons' },
          action(
            'Add account',
            async () => {
              await ensureOpen();

              const now = book.read();
              const index = Math.max(...now.accounts.map((a) => a.index)) + 1;
              const address = await signer.address(index);

              now.accounts.push({ index, address, name: `Account ${index + 1}` });
              now.known[address] = [];
              book.write(now);
              toast('Account added.');
              await app.route();
            },
            { lead: 'plus' },
          ),
        ),
      ),
      setting(
        '1. Your 24 words',
        h('p', { class: 'muted' }, 'They bring back your wallet and your money on any device.'),
        h(
          'p',
          { class: words().ok ? 'hint' : 'bad' },
          words().ok
            ? `Checked ${words().checked ? dayOf(words().checked) : 'before'}.`
            : 'Not checked yet. Without them, a lost device means lost money.',
        ),
        h(
          'div',
          { class: 'buttons' },
          words().ok
            ? [button('Check my paper', recheck, 'primary'), button('Show words', backup)]
            : button('Write them down', backup, 'primary'),
          button('Export key', () =>
            withKey('Export key', async (key) => {
              const code = toHexKey(key);
              hideFromScreenshots(true);
              openDialog(
                'Your key',
                [
                  h(
                    'p',
                    { class: 'notice warn' },
                    icon('help'),
                    'Anyone with this key can take your money. It opens this wallet in the official Parano1d app.',
                  ),
                  h('p', { class: 'mono wrap boxed secret' }, code),
                ],
                button('Done', closeDialog, 'primary'),
              );
              $('dialog').addEventListener('close', () => hideFromScreenshots(false), { once: true });
            }),
          ),
        ),
      ),
      setting(
        '2. Your list of safes',
        h(
          'p',
          { class: 'muted' },
          'Your 24 words bring this back too. NoidSafe keeps the list online, locked on this device with your own key first. We cannot open it.',
        ),
        h('p', { class: lists.state() === 'saved' || file().inFile ? 'hint' : 'bad' }, listText()),
        askLists &&
          h(
            'label',
            { class: 'choice' },
            h('input', {
              type: 'checkbox',
              checked: !store.read('list.off', false),
              onchange: async (e) => {
                if (e.target.checked) {
                  store.write('list.off', false);
                  await lists.sync();
                } else
                  await lists.erase().then(
                    () => toast('Your list is deleted from our server.'),
                    (x) => toast(x.message),
                  );
                await app.route();
              },
            }),
            'Keep my list online',
          ),
        askLists &&
          h(
            'p',
            { class: 'hint' },
            'Switching this off deletes the online copy. Do it on each of your devices, or another one puts it back.',
          ),
        h(
          'p',
          { class: 'hint' },
          'You can also keep a copy yourself. It works even if our service ever stops, and only your 24 words open it.',
        ),
        h('div', { class: 'buttons' }, button('Save safes file', saveBackup)),
      ),
      setting(
        'Lock',
        h('p', { class: 'muted' }, 'The wallet locks by itself after 10 quiet minutes, also while this device sleeps.'),
        h(
          'div',
          { class: 'buttons' },
          button('Lock now', async () => {
            await lock();
            toast('Wallet locked.');
          }),
          button('Change password', changePassword),
        ),
      ),
      setting(
        'Remove wallet',
        h(
          'p',
          { class: 'muted' },
          'Takes your key, your list of safes and your contacts off this device. Only your 24 words can bring them back.',
        ),
        h(
          'div',
          { class: 'buttons' },
          button(
            'Remove from this device',
            () => {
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
                      ? 'Make sure you still have your 24 words.'
                      : 'You have not backed up. If this wallet holds money, it will be lost.',
                  ),
                  !file().ok &&
                    h(
                      'p',
                      { class: 'bad' },
                      'Your list of safes is not saved anywhere else. Save your safes file first, or you may not find your safes again.',
                    ),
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
                    for (const a of book.read().accounts) store.drop(`tokens.${a.address}`);
                    lists.forget(); // while it still knows the accounts
                    for (const k of [
                      'vault',
                      'wallet',
                      'backedUp',
                      'words.checked',
                      'words.later',
                      'words.since',
                      'words.again',
                      'backup.of',
                      'backup.keptOf',
                      'backup.checked',
                    ])
                      store.drop(k);
                    // Its safes and contacts go too, or the next wallet on this device would take them into its own list.
                    for (const { id } of mySafes())
                      for (const k of ['handed', 'last', 'place', 'sent', 'funding.node']) store.drop(`${k}.${id}`);
                    for (const k of ['last.node', 'book.node', 'list.marks', 'list.off']) store.drop(k);
                    store.clear('node');
                    closeDialog();
                    app.go('');
                  },
                  { kind: 'danger', problem },
                ),
              );
            },
            'danger',
          ),
        ),
      ),
    ];
  }

  return {
    book,
    exists,
    unlock,
    ensureOpen,
    welcome,
    start,
    restore,
    receive,
    send,
    walletCard,
    tokensCard,
    activityCard,
    settingsParts,
    tasks,
    lists,
    addBackup,
    explain,
  };
}
