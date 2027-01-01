import { keepTrying } from './again.js';
import { browserAlerts, KINDS } from './alerts.js';
import { contactsFile, readContacts } from './contacts.js';
import { demoTransport, PEOPLE } from './demo.js';
import { Network } from './network.js';
import { walletTransport } from './wallet.js';
import { myWallet } from './mywallet.js';
import {
  alone,
  copyText,
  linkFor,
  LONGEST_FOR_APP,
  maybeApp,
  onLink,
  desktop,
  mac,
  askLists,
  checkHeight,
  gateway,
  hideFromScreenshots,
  installed,
  saveFile,
  noNetwork,
  allDown,
  steppedIn,
  nodeStatus,
  ownNode,
  nodeSwitch,
  prove,
  server,
  setDark,
  shareText,
  signer,
  testNode,
  testServer,
  onHanded,
  openHelp,
  insideNode,
  otherApp,
  updater,
} from './platform.js';
import { appUpdates } from './updates.js';
import { openUpdate } from './loading.js';
import { VERSION } from './version.js';
import { getPage } from './get.js';
import { DONATE } from './donate.js';
import { footer, helpPage, privacyPage } from './help.js';
import { canScan } from './scan.js';
import { appLink, readLink } from './links.js';
import { readRequest } from './offline.js';
import { byShortId, followLinks, open as openPage, parts, replace, shortId } from './pages.js';
import { homeCurrency } from './currencies.js';
import { askPrice } from './gateway.js';
import { elsewhere, inApp, isFront, noteWallet } from './place.js';
import { explorerLink, txDetails } from './explorer.js';
import { buildTransactions, spreadsheet } from './history.js';
import {
  Store,
  hasEnded,
  isOver,
  paidIn,
  readSafe,
  sameFirst,
  settled,
  readShareCode,
  shareCode,
  validateRecord,
} from './store.js';
import {
  BLOCK_SECONDS,
  DAY_BLOCKS,
  LAST_HEIGHT,
  NOID,
  NO_CAP,
  RULES,
  buildSafe,
  requestNeedsLimit,
  withState,
} from './safe.js';
import { contractAddress } from './contract.js';
import { windowFrame } from './frame.js';
import { pullToRefresh } from './pull.js';
import { dateField, dayFrom, daysUntil } from './calendar.js';
import { findSafe } from './find.js';
import { leastDeposit, nextTurn, turnAddress, turnAt, turnDefinition, turnOf } from './turns.js';
import { isSafesBackup } from './keys.js';
import { isAddress } from './address.js';
import { choose, closeList, pickedName, suggest } from './picker.js';
import {
  $,
  PERIODS,
  action,
  againNote,
  amount,
  avatar,
  backTitle,
  both,
  dollarsFirst,
  inUsd,
  button,
  card,
  choices,
  closeDialog,
  copyButton,
  empty,
  explain,
  h,
  icon,
  iconButton,
  loading,
  logo,
  menu,
  menuButton,
  money,
  noid,
  openDialog,
  parseMoney,
  periodText,
  ring,
  rows,
  setPrice,
  setUnit,
  rateText,
  rateDay,
  unitChoices,
  short,
  span,
  spinner,
  stepRing,
  toast,
  bigValue,
  usd,
  usdText,
  worthOf,
  waiting,
} from './ui.js';

/** A signed payment whose connection breaks is handed over again after so many milliseconds, for about two minutes. */
const RESEND = [1000, 2000, 4000, 8000, 15_000, 15_000, 30_000, 30_000];

const store = new Store(localStorage, () => mine?.lists.soon());
store.settle();

/** A demo that an older version left in this browser has other people in it. */
const oldDemo = !!store.read('demo', null)?.people.some((p) => !PEOPLE.includes(p.name));
if (oldDemo) store.drop('demo');

const demoRpc = demoTransport(
  () => store.read('demo', null),
  (s) => store.write('demo', s),
);

const MAX_FEE = NOID / 10;
const FEES = 3 * (NOID / 100); // more than the network asks for one payment out of a safe

/** Is this an address of a safe on this device, or of its guardians' approvals? */
const isSafe = (a) =>
  store.list('node').some((r) => {
    const { definition, gates, address } = buildSafe(r.terms);
    return [
      address,
      ...gates.map((g) => g.address),
      ...store.known(r).map((s) => contractAddress(withState(definition, s))),
      ...store.read(`asked.${r.id}`, []).map((turn) => turnAddress(r.terms, turn)),
    ].includes(a);
  });

let mode = store.read('mode', 'node');

const mine = myWallet({
  store,
  signer,
  gateway,
  askLists,
  app: {
    introduce: (index, anchor) => networks.node.rpc('walletIntroduce', [index, anchor]),
    listChanged: () => {
      const [page] = parts();
      if ((page === '' || page === 'todo') && !secretShown() && !$('dialog').open) route();
    },
    go: (p) => go(p),
    show: (page) => {
      ticket++;
      frame(page);
    },
    /** A wallet was made or restored: go on where it was needed, with nothing left from before. */
    done: () => {
      const link = waitingLink();
      if (link?.used) forgetLink();
      const path = link?.here && !link.used ? 'open' : wanted;
      forgetTyped();
      go(path);
    },
    forgetTyped: () => forgetTyped(),
    forgetLink: () => forgetLink(),
    importBackup,
    practice: () => setMode('demo'),
    status: () => status,
    net: () => net,
    demo: () => mode === 'demo',
    offline: () => noNetwork() || !!stale?.offline,
    /** Does the network answer right now? Nobody waits long for it. */
    online: () =>
      Promise.race([
        gateway('estimateFeeDetailed', [1, 2]).then(
          () => true,
          () => false,
        ),
        new Promise((r) => setTimeout(r, 3000, false)),
      ]),
    route: () => route(),
    linkButton: (text, kind) => linkButton(text, kind),
    actAs: (address) => actAs(address),
    ensureOpen: () => ready(),
    nameOf: (a) => nameOf(a),
    addContact: (a) => addContact(a),
    /** Who paid. A name that only came with somebody's safe code could be a stranger's idea, so then it is the address. */
    payerName: (a) => (vouched(a) || store.read(`funding.${mode}.${a}`, null) ? nameOf(a) : short(a)),
    nameNote: (a) => [!store.read(`funding.${mode}.${a}`, null) && nameNote(a), safeNote(a)], // a safe made here needs no doubt
    dayText: (x) => dayText(x),
    timeText: (x) => timeText(x),
    isSafe: (a) => isSafe(a),
  },
});

if (oldDemo) {
  store.clear('demo');
  store.drop('book.demo');
}
const networks = {
  demo: new Network(demoRpc),
  node: new Network(
    walletTransport({
      gateway,
      prove,
      signer,
      book: mine.book,
      unlock: mine.unlock,
      keep: mine.signed,
      resend: RESEND,
    }),
    { checkHeight },
  ),
};

let net = networks[mode];
/** Ask for the password while the person is still deciding, so sending itself is quick. */
const ready = () => (mode === 'node' ? mine.ensureOpen() : null);
let status = null;
let safe = null;
let view = null; // wallet, open safe, and its live position
let stale = null; // { at, offline }: when the numbers on screen were saved, if they are not live, and whether we gave up asking
let ticket = 0; // ignores results from a screen the person has already left
let drafts = {};

/** Dark, until the person chooses light. */
const theme = () => (store.read('theme', '') === 'light' ? 'light' : 'dark');

function applyTheme() {
  const dark = theme() === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').content = dark ? '#0d0d0d' : '#f4f4f4';
  setDark(dark);
}

applyTheme();

/** Our own larger size, in place of the font settings of a device, which would tear the pages apart. */
const SIZES = [
  ['1', 'Normal'],
  ['1.1', 'Large'],
  ['1.2', 'Larger'],
];
const applySize = () => {
  const size = store.read('size', '1');
  document.documentElement.style.setProperty('--size', SIZES.some(([s]) => s === size) ? size : '1');
};
applySize();
const sizeSetting = () =>
  setting(
    'Size',
    h(
      'label',
      {},
      'Text and buttons',
      choose(SIZES, store.read('size', '1'), (v) => {
        store.write('size', v);
        applySize();
      }),
    ),
  );

const themeSetting = () => {
  const pick = (id, label) =>
    h(
      'label',
      { class: 'choice' },
      h('input', {
        type: 'radio',
        name: 'theme',
        checked: theme() === id,
        onchange: () => {
          store.write('theme', id);
          applyTheme();
        },
      }),
      label,
    );

  return setting('Theme', pick('light', 'Light'), pick('dark', 'Dark'));
};

const go = (path) => {
  if (location.pathname === `/${path}`) return route();
  openPage(`/${path}`);
};

/** The address of a safe's page. Its first page needs no name. */
const at = (id, tab = 'home') => `safe/${shortId(id, store.list(mode))}${tab === 'home' ? '' : `/${tab}`}`;
const link = (tab) => `/${at(safe.id, tab)}`;

/* ---------- people ---------- */
const book = () => store.read(`book.${mode}`, {});

/** A later deposit went to an address of its own. */
const paidTo = (r, address) => store.read(`funding.${r.network}.${r.id}`, []).some((f) => f.to === address);

function nameOf(address, record = safe) {
  if (address === DONATE) return 'NoidSafe';
  return (
    (mode === 'node' && status?.addresses.find((a) => a.address === address)?.name) ||
    store.ownNames(mode, record)[address] ||
    store.read('safes', []).find((r) => r.id === address || paidTo(r, address))?.name ||
    record?.names[address] ||
    (!record && store.list(mode).find((r) => r.names[address])?.names[address]) ||
    status?.addresses.find((a) => a.address === address)?.name ||
    short(address)
  );
}

/** Is the name shown for this address one the person on this device chose, or is it their own address? */
const vouched = (address) =>
  mode === 'demo' ||
  address === DONATE ||
  !!store.ownNames(mode)[address] ||
  !!status?.addresses.some((a) => a.address === address);

const nameNote = (address) =>
  vouched(address)
    ? null
    : h(
        'p',
        { class: 'notice warn' },
        icon('help'),
        nameOf(address) === short(address)
          ? 'New address. Check it with them.'
          : h('span', {}, 'Name from a safe code. Check the address with them.'),
      );
/** More money for a safe is a deposit of its own, and every deposit has the full limit. */
const safeNote = (address) => {
  const r = store.list(mode).find((x) => x.id === address);
  if (!r) return null;
  const { limit, period, beneficiary } = r.terms;
  return h(
    'p',
    { class: 'notice warn' },
    icon('lock'),
    `A safe. ${nameOf(beneficiary, r)} can spend ${noid(limit)} more ${periodText(period)}. To keep one limit, use Receive in the safe.`,
  );
};

/** The whole address where there is room, and its ends on a phone. The copy button always gives all of it. */
const longOrShort = (address) =>
  !store.read('addresses.full', true)
    ? h('small', { class: 'mono' }, short(address))
    : [
        h('small', { class: 'mono wrap hide-small' }, address),
        h('small', { class: 'mono only-small' }, short(address)),
      ];

const person = (address, sub, record) =>
  h(
    'span',
    { class: 'person' },
    avatar(address),
    h('span', {}, h('strong', {}, nameOf(address, record)), h('small', {}, sub ?? short(address))),
  );

const isBeneficiary = () => status.active === safe.terms.beneficiary;
const ended = () => hasEnded(safe.terms, status.height);

async function actAs(address) {
  const own = status.addresses.find((a) => a.address === address);
  if (!own) throw new Error('That address is not in this wallet.');
  await net.rpc('walletSetActiveAddress', [own.key_index]);
  await route();
}

const canActAs = (address) => status.addresses.some((a) => a.address === address);

const needPerson = (address, title, text) =>
  openDialog(
    title,
    h('p', {}, text),
    guest() && button('Use my wallet', () => needWallet(), 'primary'),
    canActAs(address) &&
      action(
        `Continue as ${nameOf(address)}`,
        async () => {
          closeDialog();
          await actAs(address);
        },
        { kind: 'primary' },
      ),
    button('Close', closeDialog),
  );

/* ---------- time: the chain counts blocks, so dates are estimates ---------- */
const dateAt = (height) => new Date(Date.now() - (status.height - height) * BLOCK_SECONDS * 1000);

const dayText = (height) =>
  dateAt(height).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const timeText = (height) => dateAt(height).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/* ---------- frame ---------- */
const NAV = [
  ['home', 'overview', 'Home'],
  ['queue', 'swap', 'Transactions'],
  ['book', 'book', 'Address book'],
  ['settings', 'settings', 'Settings'],
];

const GROUP = {
  assets: 'home', // a page of its own until version 2.3.7
  history: 'queue',
  setup: 'settings',
  look: 'settings',
  security: 'settings',
  notifications: 'settings',
  data: 'settings',
  network: 'settings',
};

/** The menu on a computer can be made narrow, with only the pictures. */
const narrow = () => store.read('menu.narrow', false);

const foldButton = () =>
  iconButton('panel', narrow() ? 'Expand menu' : 'Collapse menu', () => {
    store.write('menu.narrow', !narrow());
    $('shell').classList.toggle('narrow', narrow());
    $('sidebar').querySelector('.side-top').lastChild.replaceWith(foldButton());
    for (const a of $('sidebar').querySelectorAll('nav a')) a.title = narrow() ? a.textContent : '';
  });

/** How many requests still wait for someone. */
const open = () => view?.queue.filter((t) => !moving(t)).length ?? 0;

/** The same places on every page outside a safe: at the side on a computer, at the bottom on a phone. */
function walletNav(page) {
  const current = page === 'todo' || page === 'new' ? '' : page;

  const item = ([id, pic, label]) =>
    h(
      'a',
      { href: `/${id}`, title: narrow() ? label : null, 'aria-current': current === id ? 'page' : null },
      h('span', {}, icon(pic)),
      label,
    );

  const places = [
    ['', 'overview', 'Home'],
    ['assets', 'coins', 'Assets'],
    ['transactions', 'swap', 'Transactions'],
    ['wallet', 'settings', 'Settings'],
    ...(installed ? [] : [['get', 'download', 'Get the app']]),
    ['help', 'help', 'Help'],
  ];
  const few = places.slice(0, 5); // the last one of a longer list is at the foot of every page

  return [
    h(
      'aside',
      { id: 'sidebar' },
      h(
        'div',
        { class: 'side-top' },
        h('a', { class: 'home', href: '/', 'aria-label': 'NoidSafe, home' }, logo(28), h('span', {}, 'NoidSafe')),
        foldButton(),
      ),
      h('nav', { 'aria-label': 'Wallet' }, places.map(item)),
    ),
    h('nav', { class: 'bottom', 'aria-label': 'Wallet' }, few.map(item)),
  ];
}

function sidebar(tab) {
  const current = GROUP[tab] ?? tab;

  const item = ([id, pic, label]) =>
    h(
      'a',
      { href: link(id), title: narrow() ? label : null, 'aria-current': current === id ? 'page' : null },
      icon(pic),
      label,
      id === 'queue' && open() > 0 && h('span', { class: 'count' }, open()),
    );

  return h(
    'aside',
    { id: 'sidebar' },
    h(
      'div',
      { class: 'side-top' },
      h('a', { class: 'home', href: '/', 'aria-label': 'NoidSafe, home' }, logo(28), h('span', {}, 'NoidSafe')),
      foldButton(),
    ),
    h('nav', { 'aria-label': 'Safe' }, NAV.map(item)),
    h(
      'nav',
      { class: 'side-foot', 'aria-label': 'Help' },
      !installed && h('a', { href: '/get' }, icon('download'), 'Get the app'),
      h('a', { href: '/help' }, icon('help'), 'Help'),
    ),
  );
}

function bottomBar(tab) {
  const current = GROUP[tab] ?? tab;

  const item = ([id, pic, label]) =>
    h(
      'a',
      { href: link(id), 'aria-current': current === id ? 'page' : null },
      h('span', {}, icon(pic), id === 'queue' && open() > 0 && h('span', { class: 'count' }, open())),
      label,
    );

  return h('nav', { class: 'bottom', 'aria-label': 'Safe' }, NAV.map(item));
}

function startTransaction() {
  if (ended())
    return openDialog(
      'This safe has ended',
      h('p', {}, `${nameOf(safe.terms.recovery)} can collect what is left.`),
      button('Close', closeDialog),
    );
  if (view.place === 'empty')
    return openDialog('Send', h('p', {}, 'This safe is still empty.'), button('Close', closeDialog));
  if (guest() && owns(safe.terms.beneficiary)) return needWallet(`safe/${safe.id}/send`);
  if (!isBeneficiary())
    return needPerson(
      safe.terms.beneficiary,
      'Send',
      `Only ${nameOf(safe.terms.beneficiary)} can spend from this safe.`,
    );
  go(at(safe.id, 'send'));
}

/* ---------- adding money: each deposit follows the ones before it, so the limit stays the same (turns.js) ---------- */
const deposits = () => paidIn(store, safe, mode === 'node' ? mine.book.read() : undefined);
const sum = (list) => list.reduce((n, x) => n + x.amount, 0);

/** How much of the goal is still missing. Without a goal there is always room. */
const missing = () => (safe.goal ? Math.max(0, safe.goal - Math.max(view.total, sum(deposits()))) : Infinity);
const reached = () => missing() < leastDeposit(safe.terms);

const nextDeposit = (amount) =>
  nextTurn(safe.terms, { coins: view.coins, noted: deposits(), height: status.height, amount });
const fromText = (turn) =>
  turn > turnAt(safe.terms, status.height)
    ? `Can be spent from ${dayText(safe.terms.start + turn * safe.terms.period)}.`
    : 'Can be spent at once.';

/** This device looks there from now on, whoever pays it in. */
const expect = (turn) => {
  const key = `asked.${safe.id}`;
  if (turn > 0) store.write(key, [...new Set([turn, ...store.read(key, [])])].slice(0, 6));
};

const tooLate = () =>
  openDialog('Receive', h('p', {}, 'This safe ends too soon for another deposit.'), button('Close', closeDialog));

/** The address for the next deposit, from this wallet or from anywhere else. */
function receiveInto() {
  const { turn, turns } = nextDeposit();
  if (!turns) return tooLate();
  const address = turnAddress(safe.terms, turn);
  expect(turn);
  openDialog(
    'Receive',
    h(
      'div',
      { class: 'stack center' },
      mine.picture(address, 'QR code of the address for the next deposit'),
      h('p', { class: 'mono wrap' }, address),
      h(
        'div',
        { class: 'buttons receive' },
        !guest() && button('From my wallet', topUp, 'primary'),
        action(
          'Copy address',
          async () => {
            await copyText(address);
            toast('Address copied.');
          },
          { kind: guest() ? 'primary' : '', lead: 'copy' },
        ),
      ),
      h('p', { class: 'hint' }, `For one deposit of at least ${noid(leastDeposit(safe.terms), 6)}. ${fromText(turn)}`),
      h('p', { class: 'hint' }, 'The next deposit gets a new address. Only NOID, no tokens.'),
    ),
  );
}

function topUp() {
  const record = safe;
  const least = leastDeposit(safe.terms);
  const left = missing();
  const problem = h('p', { class: 'bad', role: 'alert' });
  const input = h('input', {
    inputmode: 'decimal',
    placeholder: '0',
    autocomplete: 'off',
    value: left < status.balance ? money(left, 6).replace(/,/g, '') : '',
  });
  const info = h('p', { class: 'hint' });
  const about = () => {
    problem.textContent = '';
    const value = parseMoney(input.value);
    if (!value || value < least) return (info.textContent = `At least ${noid(least, 6)}.`);
    const { turn, turns, late } = nextDeposit(value);
    const rest =
      late > 0 && turns
        ? ` ${noid(late, 2)} comes too late and goes to ${nameOf(safe.terms.recovery)} at the end.`
        : '';
    info.textContent = `${fromText(turn)}${rest}`;
  };
  input.addEventListener('input', about);
  about();

  const form = () =>
    openDialog(
      'Add money',
      [
        h('label', {}, 'Amount', h('span', { class: 'suffix' }, input, 'NOID'), worthOf(input)),
        h('p', { class: 'hint' }, `You have ${mine.haveText()}`),
        info,
        problem,
      ],
      button('Cancel', closeDialog),
      action('Next', look, { kind: 'primary', problem, busy: 'Checking…' }),
    );

  async function look() {
    const value = parseMoney(input.value);
    if (!value || value < least) throw new Error(`Enter at least ${noid(least, 6)}.`);
    if (value > left) throw new Error(`Only ${noid(left, 6)} is missing.`);
    if (left < Infinity && value !== left && left - value < least)
      throw new Error(`Add all ${noid(left, 6)}, or leave at least ${noid(least, 6)} for later.`);
    const { turn, turns, late } = nextDeposit(value);
    if (!turns) throw new Error('This safe ends too soon for another deposit.');
    const definition = turnDefinition(safe.terms, turn);
    await net.register(definition);
    const seen = await net.previewPay(contractAddress(definition), value);
    await ready();
    openDialog(
      'Review',
      [
        h('p', { class: 'headline num' }, `Add ${noid(value, 6)}`),
        usd(value),
        h(
          'div',
          { class: 'person boxed' },
          avatar(record.id, 36),
          h('span', {}, h('strong', {}, record.name), h('small', {}, fromText(turn))),
        ),
        rows([
          ['Limit', limitOf(record.terms)],
          late > 0 && ['Too late to spend', noid(late, 2)],
          ['Network fee', noid(seen.fee, 6)],
        ]),
        againNote(seen),
        h('p', { class: 'hint' }, 'No undo.'),
        problem,
      ],
      button('Back', form),
      action(
        'Add money',
        async () => {
          // Another deposit may have come in while this window was open.
          if (safe?.id !== record.id || nextDeposit(value).turn !== turn)
            throw new Error('Something changed meanwhile. Go back and look again.');
          expect(turn); // written down first, so the money is found even if the answer is lost
          const { txid } = await net.pay(seen);
          const key = `funding.${record.network}.${record.id}`;
          const to = contractAddress(definition);
          const note = { amount: value, height: status.height + 1, txid, by: status.active, turn, to };
          store.write(key, [...store.read(key, []), note]);
          store.addState(record, definition.state);
          mine.lists.soon(); // the others in this safe hear of it
          closeDialog();
          toast(mode === 'demo' ? 'Money added.' : 'Sent. It is confirmed in about a minute.');
          await route();
        },
        { kind: 'primary', problem, busy: 'Sending…' },
      ),
    );
  }
  form();
}

/** The same two buttons as for the wallet. After the end nobody can spend, and new money would only go to whoever collects it. */
function safeButtons(left) {
  if (ended() || lost()) return null;
  const mayPay = owns(safe.terms.beneficiary) && left > 0;
  const empty_ = view.place === 'empty';
  return h(
    'div',
    { class: 'buttons' },
    h('button', { type: 'button', class: mayPay ? 'primary' : '', onclick: startTransaction }, icon('out'), 'Send'),
    !reached() &&
      h('button', { type: 'button', class: empty_ ? 'primary' : '', onclick: receiveInto }, icon('in'), 'Receive'),
  );
}

function topbar() {
  const waiting = view?.queue.filter((t) => t.coin.signer === status?.active && !moving(t)).length ?? 0;
  const demo = mode === 'demo';

  if (guest())
    return h(
      'div',
      { class: 'pill' },
      h(
        'a',
        { class: 'button', href: '/welcome' },
        icon('wallet'),
        // Beside the name of a safe there is little room on a phone.
        h('span', {}, mine.known() ? 'Unlock' : 'Add', h('span', { class: safe ? 'hide-small' : null }, ' wallet')),
      ),
    );

  const wallet =
    status &&
    menu(
      [
        avatar(status.active, 26),
        h('span', { class: 'two' }, h('strong', {}, nameOf(status.active)), mine.accountNow()),
      ],
      'Wallet',
      [
        h('p', { class: 'menu-note' }, demo ? 'Switch account' : 'Your accounts'),
        status.addresses.map((a) =>
          h(
            'button',
            {
              type: 'button',
              'aria-pressed': String(a.address === status.active),
              onclick: () => actAs(a.address).catch((e) => toast(explain(e))),
            },
            avatar(a.address, 26),
            h('span', { class: 'two' }, h('strong', {}, nameOf(a.address)), h('small', {}, short(a.address))),
          ),
        ),
        !demo && menuButton('plus', 'Add account', mine.addAccount),
        h('hr'),
        demo
          ? [
              h('a', { href: '/wallet' }, icon('settings'), 'Settings'),
              h('a', { href: '/help' }, icon('help'), 'Help'),
              menuButton('close', 'Exit demo', () => setMode('node')),
            ]
          : [
              h('a', { href: '/wallet' }, icon('settings'), 'Settings'),
              !installed && h('a', { href: '/get' }, icon('download'), 'Get the app'),
              h('a', { href: '/help' }, icon('help'), 'Help'),
              menuButton('eye', 'Demo mode', () => setMode('demo')),
              h('hr'),
              menuButton('lock', 'Lock wallet', mine.logOut),
            ],
      ],
      'right wallet-menu',
    );

  return h(
    'div',
    { class: 'pill' },
    !safe &&
      canDonate() &&
      h(
        'button',
        { type: 'button', class: 'chip donate', onclick: () => mine.donate(knownPeople()) },
        icon('heart'),
        'Donate',
      ),
    demo &&
      menu(
        [h('span', { class: 'net practice' }), h('span', { class: 'word' }, 'Demo')],
        'Demo',
        [
          h('p', { class: 'menu-note' }, 'Demo funds. Skip time to see limits reset.'),
          menuButton('clock', 'Skip 1 day', () => skip(DAY_BLOCKS)),
          menuButton('clock', 'Skip 1 month', () => skip(DAY_BLOCKS * 30)),
          menuButton('close', 'Exit demo', () => setMode('node')),
        ],
        'right practice',
      ),
    safe &&
      h(
        'a',
        { class: 'chip hide-small', href: link('queue'), 'aria-label': `${waiting} pending` },
        icon('bell'),
        waiting > 0 && h('span', { class: 'count' }, waiting),
      ),
    wallet,
  );
}

const guardTag = ({ signers: { length: n } }) =>
  h(
    'span',
    {
      class: 'tag',
      title: n
        ? `${n} guardian${n > 1 ? 's approve' : ' approves'} larger amounts`
        : 'Nobody can approve more than the limit',
    },
    icon(n ? 'user' : 'lock'),
    n || 'No guardians',
  );

/** Narrows the list of safes below it. */
const safeSearch = () =>
  h('input', {
    type: 'search',
    placeholder: 'Search safes',
    'aria-label': 'Search safes',
    oninput: (e) => {
      const typed = e.target.value.trim().toLowerCase();
      for (const a of e.target.parentNode.querySelectorAll('a[href$="/home"]'))
        a.hidden = !a.textContent.toLowerCase().includes(typed) && !a.href.toLowerCase().includes(typed);
    },
  });

function safePicker() {
  const t = safe.terms;
  return h(
    'div',
    { class: 'pill' },
    menu(
      [
        avatar(safe.id, 34),
        h('span', { class: 'two' }, h('strong', {}, safe.name), h('small', { class: 'mono' }, short(safe.id))),
        guardTag(t),
        view && !lost() && h('span', { class: 'hide-middle' }, dollarsFirst(view.total)),
      ],
      'Choose a safe',
      [
        store.list(mode).length > 5 && safeSearch(),
        store
          .list(mode)
          .filter((r) => r.id === safe.id || !isOver(r, store.read(`last.${r.id}`, null), status.height))
          .map((r) =>
            h(
              'a',
              { href: `/${at(r.id)}`, 'aria-current': r.id === safe.id ? 'true' : null },
              avatar(r.id, 28),
              h('span', { class: 'two' }, h('strong', {}, r.name), h('small', {}, short(r.id))),
            ),
          ),
        h('hr'),
        h('a', { href: '/new' }, icon('plus'), 'Create safe'),
        menuButton('download', 'Add existing safe', importDialog),
      ],
    ),
  );
}

const moment = (at) =>
  new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const secretShown = () =>
  !!$('shell').querySelector('.secret') || ($('dialog').open && !!$('dialog').querySelector('.secret'));

function frame(...content) {
  draw(content);
  const tab = $('main').querySelector('.tabs [aria-current]'); // on a phone the tabs can be wider than the screen
  if (tab) tab.parentNode.scrollLeft = tab.offsetLeft - tab.parentNode.offsetLeft - 24;
  hideFromScreenshots(secretShown());
}

function drawFront(content) {
  $('shell').className = 'front';
  $('shell').replaceChildren(
    h(
      'header',
      { class: 'front-top' },
      h('a', { class: 'home', href: '/' }, logo(32), 'NoidSafe'),
      // no buttons here: the card below has them, and twice is once too often
      h('nav', { 'aria-label': 'Main' }, h('a', { href: inApp(location, '/help') }, 'Help')),
    ),
    h('main', { id: 'main', tabindex: '-1' }, content),
    footer({ settings: false, help: inApp(location, '/help'), privacy: inApp(location, '/privacy') }),
  );
}

/** The one page of noidsafe.com. Everything else is on the wallet's own address. */
function routeFront() {
  const place = elsewhere(location);
  if (place) return location.replace(place);
  drawFront(mine.story(inApp(location)));
}

/** The owner of the wallet on this device locked it and left. */
const away = () => mode === 'node' && mine.loggedOut();

/** Without a wallet, or with it locked away, the safes on this device can still be opened and watched. */
const guest = () => mode === 'node' && (!mine.exists() || mine.loggedOut());

/** One of this wallet's accounts, also while it is locked away. */
const owns = (address) => canActAs(address) || (away() && mine.book.read().accounts.some((a) => a.address === address));
const NOBODY = { height: 0, active: null, addresses: [], balance: 0, total: 0 };

/** Where the person was when they needed a wallet, so that they can go on from there. */
let wanted = '';
const REASONS = {
  new: 'Creating a safe needs a wallet.',
  open: 'Your link opens once you have a wallet.',
  locked: 'Unlock to open your link.',
};

/** Nothing typed or filtered may wait here for the next person who uses this window. */
function forgetTyped() {
  drafts = {};
  filters = {};
  wanted = '';
}

/** Opens the page that adds a wallet. Afterwards the person is back at `path`. */
function needWallet(path = parts().join('/')) {
  wanted = path;
  closeDialog();
  if (path === 'new')
    replace('/welcome'); // so that Back does not lead here again
  else go('welcome');
}

const ALONE = ['welcome', 'start', 'restore', 'open'];

function draw(content) {
  closeList();
  const single = ALONE.includes(parts()[0]); // one task, so without the menus
  if (single) {
    $('shell').className = '';
    return $('shell').replaceChildren(h('main', { id: 'main', tabindex: '-1' }, content), footer());
  }

  const [page, , tab = 'home'] = parts();
  const inSafe = page === 'safe' && safe && status;

  const shell = $('shell');
  const around = inSafe ? null : walletNav(page);
  shell.className = `with-side ${narrow() ? 'narrow' : ''} ${inSafe ? 'in-safe' : ''}`;
  shell.replaceChildren(
    ...[
      inSafe ? sidebar(tab) : around[0],
      h(
        'div',
        { class: 'page' },
        h(
          'header',
          { class: 'top' },
          inSafe
            ? [h('a', { class: 'button to-wallet', href: '/' }, icon('left'), 'Wallet'), safePicker()]
            : h('a', { class: 'home only-small', href: '/' }, logo(32), 'NoidSafe'),
          (status || guest()) && topbar(),
        ),
        stale && staleLine(),
        h('main', { id: 'main', tabindex: '-1' }, content),
        footer(),
      ),
      inSafe ? tab !== 'send' && bottomBar(tab) : page !== 'new' && around[1],
    ].filter(Boolean),
  );
  // the page itself offers the way to a wallet, and twice is once too often
  if (guest() && $('main').querySelector('.welcome-card')) shell.querySelector('.top .pill')?.remove();
}

/** One line above every page while its numbers are not live. */
function staleLine() {
  const own = navigator.onLine && alone.get(); // it asks nobody but its own node
  const says =
    own || steppedIn()
      ? 'Your node is starting.'
      : !stale.offline
        ? 'Connecting…'
        : allDown()
          ? 'No server answers.'
          : 'Offline.';
  return h(
    'div',
    { id: 'stale' },
    h(
      'p',
      { class: 'offline', role: 'status' },
      own || steppedIn() || !stale.offline ? spinner(18) : icon('clock'),
      h('span', {}, stale.at ? `${says} Last updated ${moment(stale.at)}.` : says),
    ),
    stale.offline && ownWay(),
  );
}

/** Changes only that line, so that nothing somebody is typing or reading moves away. */
function setStale(next) {
  stale = next;
  document.getElementById('stale')?.remove();
  if (stale && !$('main').querySelector('.connecting')) $('main').before(staleLine());
}

async function skip(blocks) {
  demoRpc.skip(blocks);
  await route();
  toast(`Skipped ${span(blocks)}.`);
}

function changeMode(next) {
  mode = next;
  store.write('mode', mode);
  status = safe = view = stale = null;
  drafts = {};
  net = networks[mode];
}

function setMode(next) {
  if (next === mode) return;
  changeMode(next);
  go('');
}

/* Screens open at once from what was last seen, then update when the network answers. The demo needs neither. */
const TYPING = new Set(['send', 'book', 'look', 'security', 'notifications', 'data', 'network']);

const viewKey = (v, x) =>
  JSON.stringify([
    v?.place,
    v?.coins.map((c) => [c.slot, c.creationId, c.available, c.amount]),
    v?.queue.map((t) => t.stage),
    v?.history.length,
    x.active,
    x.balance,
    x.total,
    x.addresses.length,
    mode === 'node' && paymentKey(),
    mode === 'node' && !guest() && mine.lists.waiting().map((r) => r.id),
  ]);
const remember = () => {
  if (mode === 'node') {
    store.write('last.node', { at: Date.now(), status });
    if (safe) {
      const { built, ...rest } = view;
      store.write(`last.${safe.id}`, rest);
    }
  }
};

function recall(id) {
  const last = mode === 'node' ? store.read('last.node', null) : null;
  const record = id && store.get(mode, id);
  const seen = record && store.read(`last.${id}`, null);

  const { accounts, active } = mine.book.read();
  if (!last || last.status.active !== ((!guest() && accounts[active]?.address) || null) || (record && !seen))
    return null;
  // Only a fresh answer may say so. An ended safe is not searched for, so nothing flickers there.
  if (seen?.place === 'lost' && !isOver(record, seen, last.status.height)) seen.place = 'settling';
  return { at: last.at, status: last.status, record, view: seen && { ...seen, built: buildSafe(record.terms) } };
}

/** The wallet as this device knows it, for when nothing was saved yet for this account and nobody answers. */
function saved(id) {
  if (mode !== 'node') return null;
  const last = store.read('last.node', null);
  const record = id && store.get(mode, id);
  const seen = record && store.read(`last.${id}`, null);
  const height = last?.status.height ?? 0;
  const found = { at: last?.at, record, view: seen && { ...seen, built: buildSafe(record.terms) } };
  if (guest()) return { ...found, status: { ...NOBODY, height } };

  const { accounts, active } = mine.book.read();
  const { address } = accounts[active];
  const noids = store.read(`noid.${address}`, null);
  return {
    ...found,
    at: noids === null ? undefined : found.at,
    status: {
      height,
      active: address,
      addresses: accounts.map((a, i) => ({ address: a.address, key_index: i, is_active: i === active, name: a.name })),
      balance: noids ?? 0,
      total: noids ?? 0,
      unknown: noids === null, // so that nobody reads it as zero
    },
  };
}

const inSafePage = () => {
  const [page, id] = parts();
  return page === 'safe' && byShortId(id, store.list(mode))?.id;
};

/* Blocks come every 30 seconds, so somebody who only moves between pages gets the answers of a moment ago instead of asking the
   network for everything again. What this wallet has on its way is part of the key, so nothing it just did is missed. */
const REUSE = 10_000;
const answers = new Map();
let reuse = 0;

async function recent(name, ask) {
  if (mode !== 'node') return ask();
  const { active, accounts, pending } = mine.book.read();
  const key = JSON.stringify([
    guest(),
    active,
    accounts.map((a) => a.address),
    pending.map((p) => [p.txid, p.doubt, p.lost]),
  ]);
  const last = answers.get(name);
  if (last?.key === key && Date.now() - last.at < reuse && !noNetwork()) return last.answer;

  const next = { key, at: Date.now(), answer: ask() };
  answers.set(name, next);
  next.answer.catch(() => answers.get(name) === next && answers.delete(name));
  return next.answer;
}

/** The live position, with what is still on its way. */
const look = (record, height) =>
  recent(`${record.id} ${record.states.length}`, async () =>
    settled(
      store,
      record,
      await readSafe(net, store, record, height),
      height,
      mode === 'node' ? mine.book.read() : undefined,
    ),
  );

/** The screen shows less than is known, because a dialog was open when the answer came. */
let behind = false;

/** The pages about the wallet itself. */
const WALLET_PAGES = {
  assets: () => (guest() ? mine.welcome() : mine.assetsPage(knownPeople())),
  transactions: () => (guest() ? mine.welcome() : mine.transactionsPage()),
};

/** Also when the page is left, because a wallet may have been made or removed on it. */
const tellFront = () => noteWallet(mine.exists() || store.wallets().length > 0);
window.addEventListener('pagehide', () => !isFront(location) && tellFront());

/** `moving` is true when somebody only went to another page. */
async function route(moving = false) {
  const turn = ++ticket;
  reuse = moving ? REUSE : 0;
  if (isFront(location)) return routeFront();
  const [page, , tab = 'home'] = parts();
  const id = inSafePage();

  if (page === 'connect') return replace('/welcome'); // its name until version 2.3.5
  if (page === 'demo') {
    history.replaceState(null, '', '/'); // so that Back does not lead here again
    return mode === 'demo' ? route() : setMode('demo');
  }
  if (!ALONE.includes(page)) wanted = '';
  else if (mode === 'demo') changeMode('node'); // these pages are for a real wallet
  tellFront();
  if (page === 'welcome' && !guest()) return go('');
  if (page === 'start' && away()) return replace('/welcome');
  if (page === 'new' && guest()) return needWallet('new');
  if (!page && guest() && !store.read('guest', false)) return replace('/welcome'); // the first page
  if (guest() && status?.active) {
    status = safe = view = stale = null; // just locked: the balance leaves the screen at once
    frame(loading());
  }

  if (page === 'help') {
    safe = view = null;
    return frame(helpPage(parts()[1]));
  }
  if (page === 'privacy') {
    safe = view = null;
    return frame(privacyPage());
  }
  if (page === 'get' && !installed) {
    safe = view = null;
    return frame(getPage());
  }
  if (page === 'welcome' && guest()) {
    safe = view = null;
    return frame(mine.entrance(waitingLink()?.here ? REASONS[away() ? 'locked' : 'open'] : REASONS[wanted]));
  }
  if (page === 'start') {
    safe = view = null;
    return frame(guest() ? mine.start() : mine.already());
  }
  if (page === 'restore') {
    safe = view = null;
    const link = waitingLink();
    const backup = link?.here && isSafesBackup(link.text);
    if (backup) store.write('link', { ...link, used: true }); // it is brought in together with the wallet
    return frame(mine.restore(backup ? link.text : ''));
  }

  if (page === 'open') {
    safe = view = null;
    return openedLink();
  }

  const gaveUp = noNetwork() || !!stale?.offline;
  const cut = gaveUp || !!stale; // the page before this one had no answer either, so do not wait for it again
  const show = async () => {
    if ((id && !view) || (page === 'new' && !status.height)) return offline(); // never seen, so there is nothing to show
    if (id) return drawSafe(tab);
    if (page === 'new') return createPage();
    if (page === 'todo') return frame(todoPage());
    if (page === 'wallet') return frame(walletPage());
    if (WALLET_PAGES[page]) return frame(WALLET_PAGES[page]());
    const list = await accountsPage();
    if (turn === ticket) frame(list);
  };

  let old = recall(id) ?? (cut ? saved(id) : null);
  let shown = null;
  const use = () => {
    ({ status } = old);
    safe = old.record || null;
    view = old.view || null;
    shown = viewKey(view, status);
  };
  if (old) {
    use();
    stale = cut ? { at: old.at, offline: gaveUp } : null;
    if (page !== 'new' || cut) await show();
    if (turn !== ticket) return;
  }

  // Nothing to show yet: our own loading picture, but only when the answer is not there at once.
  // The page that says there is no connection has that picture already, and stays while we try again.
  const slow =
    (!old || page === 'new') &&
    setTimeout(() => {
      if (turn !== ticket || $('main').querySelector('.connecting')) return;
      $('main').replaceChildren(loading(h('span', { class: 'late muted' }, 'Connecting…')));
      hideFromScreenshots(secretShown());
    }, 200);

  // Nobody waits longer than this: what was saved comes on the screen, and the answer replaces it.
  const enough = setTimeout(async () => {
    if (turn !== ticket || cut) return;
    const first = !old || page === 'new';
    old ??= saved(id);
    if (!old) return;
    if (first) {
      use();
      stale = { at: old.at, offline: false };
      await show();
    } else setStale({ at: old.at, offline: false });
  }, 3000);

  try {
    const s = await walletStatus();
    const record = id ? store.get(mode, id) : null;
    const position = record ? await look(record, s.height) : null;

    if (turn !== ticket) return;
    const wasStale = stale;
    status = s;
    safe = record;
    view = position;
    stale = null;
    remember();
    if (wasStale && (busyHere() || page === 'new')) {
      setStale(null);
      behind = page !== 'new';
      return;
    }
    if (
      shown !== null &&
      page !== 'new' &&
      !wasStale &&
      (TYPING.has(tab) ||
        ['wallet', 'assets'].includes(page) ||
        (page === 'todo' && todoKey() === todoShown) ||
        $('dialog').open) &&
      (viewKey(view, status) === shown || document.activeElement?.matches('input, textarea') || $('dialog').open)
    ) {
      behind = viewKey(view, status) !== shown;
      return;
    }
    behind = false;
    await show();
  } catch (e) {
    if (turn !== ticket) return;
    if (old && e.busy) return page === 'new' ? show() : undefined; // what is on the screen stays, and is updated in a moment
    // A busy network, or a node that refuses for a reason of its own, is no reason to take the wallet off the screen.
    const later = e.busy || /^The network said/.test(e.message);
    if (e.offline || later) {
      const gone = !!e.offline;
      const first = !old || (page === 'new' && !stale);
      old ??= saved(id);
      if (!old) return offline();
      const already = !!stale;
      if (first) use();
      if (!first && (already || busyHere())) return setStale({ at: old.at, offline: gone });
      stale = { at: old.at, offline: gone };
      await show();
      return;
    }
    frame(
      h(
        'div',
        { class: 'stack connecting' },
        h('h1', {}, 'This could not be loaded'),
        h('p', { class: 'bad' }, explain(e)),
        action('Try again', route),
      ),
    );
  } finally {
    clearTimeout(slow);
    clearTimeout(enough);
  }
}

const SAFE_SETTINGS = [
  ['setup', 'Setup', 'settings'],
  ['security', 'Security', 'lock'],
  ['notifications', 'Notifications', 'bell'],
  ['look', 'Appearance', 'sun'],
  ['data', 'Share', 'share'],
  ['network', 'Network', 'globe'],
];

/** One page of the settings of a safe. Without `open`, the start of them. */
const settingsPage = (open, body) =>
  settingsFrame({ root: link('settings'), pages: SAFE_SETTINGS, to: link, open, body });

function drawSafe(tab) {
  const screens = {
    home: overview,
    queue: () => transactionsPage(true),
    history: () => transactionsPage(false),
    book: () => h('div', { class: 'stack' }, contactsSetting()),
    settings: () => settingsPage(undefined, setupParts()),
    setup: () => settingsPage('setup', setupParts()),
    data: () => settingsPage('data', dataParts()),
    look: () => settingsPage('look', appearance()),
    security: () => settingsPage('security', walletParts().security),
    notifications: () => settingsPage('notifications', notificationSettings()),
    network: () => settingsPage('network', networkPart()),
    send: sendPage,
  };

  frame((screens[tab] ?? overview)());
}

/** With internet, but without any server that answers. The app with a node goes on by itself, and the other one says where to get it. */
const ownWay = () => {
  if (!allDown()) return null;
  if (!otherApp) return steppedIn() && h('p', { class: 'hint inset' }, 'No server answers, so this phone takes over.');
  return h(
    'p',
    { class: 'hint inset' },
    'Your money is safe. ',
    desktop
      ? h('button', { type: 'button', class: 'small', onclick: () => openHelp('get') }, 'Get the app with its own node')
      : h('a', { href: otherApp }, 'Get the app with its own node'),
  );
};

/** For the few things that this device never saw, so that there is nothing saved to show. */
function offline() {
  if ($('main').querySelector('.connecting')?.dataset.at === location.pathname) return; // it is there already
  frame(
    h(
      'div',
      { class: 'small-page connecting', 'data-at': location.pathname },
      loading(
        h('strong', {}, 'Connecting…'),
        h('p', { class: 'muted' }, 'This opens once you are online. A VPN or firewall may be in the way.'),
        h('div', { class: 'buttons middle' }, h('a', { class: 'button', href: '/' }, 'Home')),
        ownWay(),
      ),
    ),
  );
  document.getElementById('stale')?.remove(); // this page says it already
}

/** Settings that belong to the wallet rather than to one safe. */
const appearance = () => [
  themeSetting(),
  sizeSetting(),
  setting(
    'Currency',
    h(
      'label',
      {},
      'Show values in',
      choose(
        unitChoices(),
        unitNow(),
        (v) => {
          store.write('unit', v);
          setUnit(v);
          route();
        },
        'Search currency or country',
      ),
    ),
    h('p', { class: 'hint' }, priceNote()),
  ),
  // A phone always shows them short.
  h(
    'div',
    { class: 'off-phone' },
    setting(
      'Addresses',
      h(
        'label',
        { class: 'choice' },
        h('input', {
          type: 'checkbox',
          checked: store.read('addresses.full', true),
          onchange: (e) => store.write('addresses.full', e.target.checked),
        }),
        'Show full addresses in lists',
      ),
    ),
  ),
];

const SECURE = /^https:\/\/[^\s/@]+(\/[^\s@]*)?$/;

/** Where the app gets the blockchain from. One choice, and only the choices that need an address have a field for it. */
function connectionSetting() {
  const locked = serverLocked();
  const ownServer = !locked && server.get() !== server.fixed;
  const nodeOnly = insideNode && insideNode.on() ? 'inside' : ownNode?.get() ? 'node' : 'only';
  const now = locked ? 'ours' : alone.get() ? nodeOnly : ownServer ? 'server' : 'ours';

  const use = async ({ only = false, node = '', at = '', inside = false }) => {
    if (!only || ownNode) server.set(at);
    ownNode?.set(node);
    if (insideNode) insideNode.choose(inside);
    await alone.set(only); // starts the app again
  };

  /** The field of a choice, and what is checked before it is used. */
  const field = (label, value, hint, test, save) => {
    const problem = h('p', { class: 'bad', role: 'alert' });
    const input = h('input', { value, placeholder: 'https://…', spellcheck: 'false', autocapitalize: 'none' });
    return h(
      'div',
      { class: 'stack under' },
      h('label', {}, label, input),
      h('p', { class: 'hint' }, hint),
      problem,
      h(
        'div',
        { class: 'buttons' },
        action(
          'Save',
          async () => {
            const v = input.value
              .trim()
              .replace(/\/+$/, '')
              .replace(/^http:\/\/localhost\b/, 'http://127.0.0.1');
            if (!SECURE.test(v) && !(desktop && /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(v)))
              throw new Error('Enter a whole address that starts with https://');
            await test(v).catch(() => {
              throw new Error('This address does not answer. Check it and try again.');
            });
            await save(v);
          },
          { problem, busy: 'Checking…' },
        ),
      ),
    );
  };

  const ways = nodeStatus
    ? [
        ['ours', 'Automatic (recommended)', 'Your node first, then our server and public nodes.', () => use({})],
        ['only', 'Only my built-in node', 'Most private. No online sync.', () => use({ only: true })],
      ]
    : [
        ['ours', 'NoidSafe server (recommended)', 'Fast. Safes list synced.', () => use({})],
        ['only', 'Public Parano1d nodes', 'Without our server. No online sync.', () => use({ only: true })],
        insideNode && [
          'inside',
          'My own node',
          'Runs on this phone. Needs 4 GB memory, 1 GB storage. No online sync.',
          () => use({ only: true, inside: true }),
          () => h('div', { class: 'stack under' }, now === 'inside' ? insideNodeLine() : waiting('Starting…')),
        ],
        otherApp && [
          'other',
          'My own node',
          `Runs on this ${desktop ? 'computer' : 'phone'}, in the app with a node.`,
          null,
          () =>
            h(
              'div',
              { class: 'stack under' },
              h('p', { class: 'muted' }, 'A second app beside this one. Import your recovery phrase there.'),
              h(
                'div',
                { class: 'buttons' },
                desktop
                  ? action('Get it', () => openHelp('get'))
                  : h('a', { class: 'button', href: otherApp }, icon('download'), 'Get it'),
              ),
            ),
        ],
        [
          'node',
          'A node on another computer',
          'You enter its address. No online sync.',
          null,
          () =>
            field(
              'Node address (RPC)',
              locked ? '' : ownNode.get(),
              'For example https://node.example.com',
              testNode,
              (v) => use({ only: true, node: v }),
            ),
        ],
      ].filter(Boolean);
  ways.push([
    'server',
    'My own NoidSafe server',
    'If you host NoidSafe yourself.',
    null,
    () =>
      field('Server address', ownServer ? server.get() : '', 'For example https://safe.example.com', testServer, (v) =>
        use({ at: v === server.fixed ? '' : v }),
      ),
  ]);

  // What belongs to a choice opens right below it.
  const places = Object.fromEntries(ways.map(([id]) => [id, h('div', {})]));
  const open = (chosen) => {
    for (const [id, , , , more] of ways) places[id].replaceChildren(...(id === chosen && more ? [more()] : []));
  };
  open(now);

  return setting(
    'Connection',
    h('p', { class: 'muted' }, 'None of these can see your key.'),
    ways.map(([id, name, note, choose]) => [
      h(
        'label',
        { class: 'choice' },
        h('input', {
          type: 'radio',
          name: 'way',
          checked: now === id,
          onchange: () => {
            open(id);
            choose?.().catch((e) => {
              toast(explain(e));
              route();
            });
          },
        }),
        h('span', {}, name, h('small', {}, note)),
      ),
      places[id],
    ]),
  );
}

function networkSettings() {
  if (!installed)
    return setting(
      'Network',
      rows([
        ['Network', 'Parano1d'],
        ['Connection', 'NoidSafe server'],
      ]),
      h('p', { class: 'hint' }, 'To use your own node, get the app.'),
      h('div', { class: 'buttons' }, h('a', { class: 'button', href: '/get' }, icon('download'), 'Get the app')),
    );

  const node = h('p', { class: 'muted' }, waiting('Checking…'));
  const toggle = h('div', { class: 'buttons' });

  if (nodeStatus)
    nodeStatus()
      .then((n) => {
        node.textContent = n.message;
        toggle.replaceChildren(
          n.alone
            ? h('p', { class: 'hint' }, 'To switch it off, choose another connection above first.')
            : action(n.on ? 'Switch off and restart' : 'Switch on and restart', () => nodeSwitch(!n.on)),
        );
      })
      .catch((e) => {
        node.textContent = explain(e);
      });
  return [
    connectionSetting(),
    nodeStatus &&
      setting(
        'Built-in node',
        node,
        h('p', { class: 'hint' }, 'Works without our servers. About 2 GB memory, 1 GB disk.'),
        toggle,
      ),
  ];
}

const SIZE = (bytes) => (bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

const STAGES = {
  starting: 'Starting',
  headers: 'Catching up: checking the blocks (step 1 of 3)',
  state: 'Catching up: loading the balances (step 2 of 3)',
  tip: 'Catching up: the newest blocks (step 3 of 3)',
  synced: 'Up to date',
};

/** How far the node on this phone is. `ready` is called once it has caught up. */
function insideNodeLine(ready) {
  const box = h('div', { class: 'stack', role: 'status' }, waiting('Starting…'));
  let shown = '';

  const draw = async () => {
    const n = await insideNode.status();
    const peers = n.peers ? `, ${n.peers} connections` : '';
    const text = n.problem || `${STAGES[n.stage] ?? STAGES.starting}${peers}. Uses ${SIZE(n.bytes)}.`;
    if (n.stage === 'synced' && ready) return ready();
    if (text === shown) return;
    shown = text;
    if (n.problem)
      box.replaceChildren(
        h('p', { class: 'bad' }, text),
        h(
          'div',
          { class: 'buttons' },
          button('Start again', () => insideNode.again()),
        ),
      );
    else box.replaceChildren(n.stage === 'synced' ? h('p', { class: 'hint' }, text) : waiting(text));
  };

  const follow = async () => {
    await draw().catch(() => {});
    setTimeout(() => box.isConnected && follow(), 2000);
  };
  setTimeout(follow, 0);
  return box;
}

/** Shows a part of the settings as it is. Whatever is pressed in it first leads to the page that adds a wallet. */
function needsWallet(missing, ...body) {
  if (!missing) return body;
  const box = h('div', { class: 'stack' }, body);

  const stop = (e) => {
    if (!e.target.closest('button, input, label, a')) return;
    // Moving on, and shortcuts of the browser such as Ctrl+C. A key like Alt+Down would open a list, so that one is stopped.
    const shortcut = (e.ctrlKey || e.metaKey) && /^[a-z]$/i.test(e.key);
    if (e.type === 'keydown' && (shortcut || ['Tab', 'Shift', 'Escape', 'Control', 'Meta', 'Alt'].includes(e.key)))
      return;
    e.preventDefault();
    e.stopPropagation();
    if (mode !== 'demo') return needWallet();
    openDialog(
      'Not part of the demo',
      h('p', {}, 'The demo has no real wallet.'),
      button('Close', closeDialog),
      button('Exit demo', () => setMode('node'), 'primary'),
    );
  };

  for (const event of ['click', 'keydown']) box.addEventListener(event, stop, true);
  return box;
}

const walletless = () => mode === 'demo' || guest();

/** The settings of the wallet itself, by subject. */
function walletParts() {
  const own = mine.settingsParts(setting, !walletless());
  return Object.fromEntries(Object.entries(own).map(([id, body]) => [id, needsWallet(walletless(), body)]));
}

/** The apps can reach the network by themselves, also before there is a wallet. While one is locked, only its owner may change this. */
const serverLocked = () => installed && (mode === 'demo' || (guest() && away()));
const networkPart = () => needsWallet(serverLocked(), networkSettings());

function notificationSettings() {
  const problem = h('p', { class: 'bad', role: 'alert' });
  const c = alerts.chosen();

  const choice = (label, checked, onchange) =>
    h('label', { class: 'choice' }, h('input', { type: 'checkbox', checked, onchange }), label);

  return needsWallet(
    walletless(),
    setting(
      installed ? 'Notifications' : 'Browser notifications',
      alerts.possible && h('p', { class: 'muted' }, 'Only while NoidSafe is open.'),
      alerts.possible
        ? choice('Show notifications', alerts.on(), async (e) => {
            const box = e.target;
            problem.textContent = '';
            try {
              await alerts.turn(box.checked);
            } catch (x) {
              box.checked = false;
              problem.textContent = explain(x);
            }
          })
        : h('p', { class: 'hint' }, 'Not available here. Everything new appears under Notifications on Home.'),
      alerts.blocked() && h('p', { class: 'hint' }, 'Blocked in the settings of your browser.'),
      problem,
    ),
    alerts.possible &&
      setting(
        'Notify me about',
        KINDS.map(([id, label]) => choice(label, c[id], (e) => alerts.choose(id, e.target.checked))),
      ),
  );
}

/* ---------- new versions of the installed apps ---------- */
const updates = appUpdates({
  store,
  updater,
  quiet: () => alone.get(),
  changed: () => {
    if (['', 'todo'].includes(parts()[0]) && !secretShown() && !$('dialog').open) route();
  },
});

const HOW = updates.page
  ? 'Opens the download page. Your wallet stays.'
  : desktop
    ? 'NoidSafe restarts. Your wallet stays.'
    : 'Android asks you to confirm. Your wallet stays.';

const updateButton = () =>
  updates.page
    ? action('Download', updates.page, { kind: 'primary' })
    : button('Update now', () => openUpdate({ updates, version: updates.ready(), how: HOW }), 'primary');

function updatesPart() {
  const problem = h('p', { class: 'bad', role: 'alert' });
  const version = updates.ready();
  return setting(
    'NoidSafe app',
    h('p', {}, version ? `Version ${version} is available. You have ${VERSION}.` : `You have version ${VERSION}.`),
    version && h('p', { class: 'hint' }, HOW),
    h(
      'div',
      { class: 'buttons' },
      version && updateButton(),
      action(
        'Check for updates',
        async () => {
          const found = await updates.check().catch(() => {
            throw Object.assign(new Error('No answer.'), { offline: true });
          });
          if (!found) toast('This is the newest version.');
          route();
        },
        { busy: 'Checking…', problem },
      ),
    ),
    problem,
    h(
      'label',
      { class: 'choice' },
      h('input', { type: 'checkbox', checked: updates.auto(), onchange: (e) => updates.setAuto(e.target.checked) }),
      'Check automatically',
    ),
    h(
      'p',
      { class: 'hint' },
      updates.page ? 'Twice a day.' : 'Twice a day. Only an update signed by NoidSafe can be installed.',
    ),
  );
}

/** Settings outside a safe, one short page per subject. */
/** Settings: tabs on a wide screen. On a phone, a list where each row opens a page of its own with a way back, as in other apps. */
function settingsFrame({ title, root, pages, open, body, to = (id) => `${root}/${id}` }) {
  const [, label] = pages.find(([id]) => id === open) ?? pages[0];

  const back = (e) => {
    if (history.state?.from !== root) return;
    e.preventDefault(); // so that Back of the phone does not lead here again
    history.back();
  };

  return h(
    'div',
    { class: 'stack' },
    title && h('div', { class: 'title-row off-phone' }, h('h1', {}, title)),
    open
      ? h(
          'div',
          { class: 'back-row on-phone' },
          h('a', { class: 'icon-button', href: root, 'aria-label': 'Back to Settings', onclick: back }, icon('left')),
          h('h1', {}, label),
        )
      : [
          h('h1', { class: 'on-phone' }, title || 'Settings'),
          h(
            'nav',
            { class: 'card flush setting-list on-phone', 'aria-label': 'Settings' },
            pages.map(([id, name, pic]) => h('a', { class: 'line', href: to(id) }, icon(pic), name, icon('right'))),
          ),
        ],
    h('div', { class: 'off-phone' }, tabs(pages, open ?? pages[0][0], to)),
    h('div', { class: `stack ${open ? '' : 'off-phone'}` }, body),
  );
}

function walletPage() {
  const pages = [
    ['accounts', 'Accounts', 'user', () => walletParts().accounts],
    ['security', 'Security', 'lock', () => walletParts().security],
    ['backup', 'Backup', 'key', () => walletParts().backup],
    ['notifications', 'Notifications', 'bell', notificationSettings],
    ['appearance', 'Appearance', 'sun', appearance],
    ['network', 'Network', 'globe', networkPart],
    ['data', 'Address book', 'book', contactsSetting],
    ...(updates.possible ? [['updates', 'Updates', 'download', updatesPart]] : []),
  ];

  const page = pages.find(([id]) => id === parts()[1]);
  return settingsFrame({
    title: 'Settings',
    root: '/wallet',
    pages,
    open: page?.[0],
    body: (page ?? pages[0])[3](),
  });
}

const tabs = (list, current, to = link) =>
  h(
    'nav',
    { class: 'tabs', 'aria-label': 'Sections' },
    list.map(([id, label]) => h('a', { href: to(id), 'aria-current': id === current ? 'page' : null }, label)),
  );

/* ---------- what needs attention ----------
   The home page shows one line of fixed height, however much there is to do. Everything is explained and solved on its own page. */
function attention() {
  if (mode !== 'node' || !status) return [];
  const list = [];

  for (const r of store.list(mode)) {
    if (status.height >= r.terms.endHeight) continue;
    const asked = (store.read(`last.${r.id}`, null)?.queue ?? []).filter((t) => owns(t.coin.signer)).length;

    if (asked)
      list.push({
        title: asked === 1 ? '1 transaction needs your approval' : `${asked} transactions need your approval`,
        text: `${r.name}: requested by ${nameOf(r.terms.beneficiary, r)}`,
        actions: () => h('a', { class: 'button primary', href: `/${at(r.id, 'queue')}` }, 'View'),
      });
    if (!store.read(`handed.${r.id}`, true) && !owns(r.terms.beneficiary)) list.push(handOver(r));
  }
  const named = guest() ? [] : mine.lists.waiting();
  if (named.length > 3)
    list.push({
      title: `${named.length} safes shared with you`,
      text: 'Dismiss any you do not recognize.',
      actions: () =>
        button('Dismiss all', () => {
          named.forEach(mine.lists.decline);
          route();
        }),
    });
  for (const r of named)
    list.push({
      title: 'Safe shared with you',
      text: `“${r.name}”. Not expecting it? Dismiss.`,
      actions: () => [
        button('View', () => checkImport(r), 'primary'),
        button('Dismiss', () => {
          mine.lists.decline(r);
          route();
        }),
      ],
    });
  const later = guest() ? [] : (mine.book.read().later ?? []);
  if (later.length && !noNetwork() && !stale)
    list.unshift({
      title: later.length === 1 ? '1 payment waits for you' : `${later.length} payments wait for you`,
      text: 'You are online again. Look at it and send it.',
      actions: () => h('a', { class: 'button primary', href: '/transactions' }, 'View'),
    });
  if (updates.ready())
    list.unshift({ title: `NoidSafe ${updates.ready()} is available`, text: HOW, actions: updateButton });
  return [...mine.tasks(), ...list];
}

function attentionLine() {
  const list = attention();
  const line = h('div', { id: 'attention' });

  if (list.length)
    line.append(
      h(
        'a',
        { class: 'attention', href: '/todo' },
        icon('bell'),
        h('span', {}, list.length === 1 ? list[0].title : `${list.length} notifications`),
        icon('right'),
      ),
    );
  return line;
}

/** What the attention page shows now, so it is only drawn again when that changes and a button never moves under a finger. */
let todoShown = '';
const todoKey = () => JSON.stringify(attention().map(({ title, text }) => [title, text]));

function todoPage() {
  const list = attention();
  todoShown = todoKey();

  return h(
    'div',
    { class: 'stack' },
    backTitle('Notifications'),
    list.length
      ? list.map(({ title, text, actions }, i) =>
          h(
            'section',
            { class: `card stack ${i ? 'later' : ''}` },
            h('h2', {}, title),
            h('p', { class: 'muted' }, text),
            h('div', { class: 'buttons' }, actions()),
          ),
        )
      : card(null, null, empty('check', 'No notifications')),
  );
}

const howItWorks = () =>
  card(
    'How it works',
    null,
    h(
      'ul',
      { class: 'points' },
      [
        ['clock', 'Within the limit: spend freely'],
        ['check', 'Above it: guardians approve'],
        ['lock', 'Nobody can change the rules'],
      ].map(([i, t]) => h('li', {}, icon(i), t)),
    ),
  );

/** Whom this wallet can pay by name. */
const canDonate = () => mode !== 'demo' && !guest() && status && status.active !== DONATE;
/** NoidSafe itself is in everybody's address book. */
const ourselves = () => (mode === 'demo' ? {} : { [DONATE]: 'NoidSafe' });
const knownPeople = () =>
  Object.entries({ ...store.ownNames(mode), ...ourselves() }).filter(([a]) => isAddress(a) && a !== status.active);

/* ---------- accounts ---------- */
async function accountsPage() {
  const list = store.list(mode);
  const demo = mode === 'demo';

  const people = knownPeople();
  // Safes that name this wallet. Many at once are most likely unwanted, and stay under Notifications.
  const named = demo || guest() ? [] : mine.lists.waiting();
  const shared = named.length > 3 ? [] : named;
  // Safes appear at once and fill in as they are read.
  const current = h('section', { class: 'card flush' });
  const finished = h('section', { class: 'card flush' });
  const lines = list.map((r) => {
    const last = demo ? null : store.read(`last.${r.id}`, null);
    const total = h('strong', { class: 'num' }, last ? dollarsFirst(last.total) : '…');
    const wait = h('span');

    const mark = (v) => {
      const count = v.queue.filter((t) => t.coin.signer === status.active).length;
      const over = isOver(r, v, status.height);
      if (over !== finished.contains(line)) {
        (over ? finished : current).append(line);
        arrange();
      }
      if (over) total.textContent = v.place === 'lost' ? 'No money found' : 'Closed';
      else if (v.place === 'lost') total.textContent = 'Not synced';
      else if (v.place === 'failed') total.textContent = 'Failed';
      else if (v.place === 'arriving' && !v.total) total.textContent = 'Pending';
      else total.replaceChildren(dollarsFirst(v.total));
      wait.className = count ? 'tag warn' : '';
      wait.textContent = count ? `${count} pending` : '';
    };

    look(r, status.height)
      .then((v) => {
        mark(v);
        if (!demo) {
          const { built, ...rest } = v;
          store.write(`last.${r.id}`, rest);
          $('attention')?.replaceWith(attentionLine());
        }
      })
      .catch(() => {
        if (last) mark(last);
        else total.textContent = 'Unavailable';
      });
    const line = h(
      'a',
      { class: 'line account', href: `/${at(r.id)}` },
      h(
        'span',
        { class: 'person' },
        avatar(r.id, 40),
        h('span', {}, h('strong', {}, r.name), h('small', {}, inUsd(r.terms.limit), ` ${periodText(r.terms.period)}`)),
      ),
      wait,
      guardTag(r.terms),
      total,
      icon('right'),
    );
    const over = isOver(r, last, status.height);
    (over ? finished : current).append(line);
    if (over) mark(last);
    return line;
  });

  const noSafes = card(
    null,
    null,
    empty(
      'wallet',
      'No safes yet',
      h(
        'div',
        { class: 'buttons' },
        demo
          ? action('Create demo safe', sampleSafe, { kind: 'primary', busy: 'Setting up…' })
          : h('a', { class: 'button', href: '/new' }, 'Create safe'),
        button('Add existing safe', importDialog),
      ),
    ),
  );
  const count = h('span');
  const past = h('details', { class: 'more' }, h('summary', {}, count), finished);
  /** Ended safes wait folded below the others, so that nothing is in the way and nothing is gone either. */
  function arrange() {
    const open = current.childElementCount;
    const done = finished.childElementCount;
    current.hidden = !open;
    past.hidden = !done;
    count.textContent = `Ended safes (${done})`;
    noSafes.hidden = open + done + shared.length > 0;
  }
  arrange();

  const main = h(
    'div',
    { class: 'stack' },
    attentionLine(),
    guest() ? mine.welcome() : mine.walletCard(people),
    h(
      'div',
      { class: 'title-row' },
      h('h2', {}, 'Safes'),
      lines.length + shared.length > 0 &&
        menu(
          [icon('plus'), 'Add safe'],
          'Add safe',
          [
            h('a', { href: '/new' }, icon('plus'), 'Create safe'),
            menuButton('download', 'Add existing safe', importDialog),
          ],
          'below',
        ),
    ),
    shared.map((r) =>
      h(
        'section',
        { class: 'card' },
        h(
          'div',
          { class: 'title-row' },
          h('span', { class: 'two' }, h('strong', {}, r.name), h('small', {}, 'Shared with you')),
          button('View', () => checkImport(r)),
        ),
      ),
    ),
    current,
    noSafes,
    past,
  );

  const side = (!demo && !guest() && mine.activityCard()) || (!lines.length && howItWorks());
  return h('div', { class: side ? 'columns' : 'stack' }, main, side);
}

/** `result` is the payment, or null if the money comes later. */
function saveNew(record, deposit, by, result) {
  store.save(record);
  const funding = result ? [{ amount: deposit, height: status.height + 1, txid: result.txid, by }] : [];
  store.write(`funding.${record.network}.${record.id}`, funding);
  store.write(`handed.${record.id}`, false);
  // Opens at once, before the network has answered anything.
  if (record.network === 'node')
    store.write(
      `last.${record.id}`,
      settled(
        store,
        record,
        {
          coins: [],
          total: 0,
          requests: [],
          ...buildTransactions(record, buildSafe(record.terms), [], [], [], funding),
        },
        status.height,
        mine.book.read(),
      ),
    );
}

async function sampleSafe() {
  const [giver, recipient, first, second, last] = status.addresses.map((a) => a.address);
  await net.rpc('walletSetActiveAddress', [0]);
  const { balance } = await net.status();
  const limit = balance > 125_000 * NOID ? 1000 * NOID : 30 * NOID; // a demo started before 2.6.2 has less
  const deposit = 125 * limit;
  const names = Object.fromEntries(status.addresses.slice(1).map((a) => [a.address, a.name]));

  const record = validateRecord({
    name: 'Demo safe',
    network: 'demo',
    states: [],
    names,
    terms: {
      beneficiary: recipient,
      recovery: last,
      signers: [first, second],
      start: status.height,
      period: DAY_BLOCKS * 30,
      endHeight: status.height + monthBlocks(120),
      limit,
      maxFee: MAX_FEE,
      maxRequest: NO_CAP,
      rules: RULES,
    },
  });

  if (store.get('demo', record.id)) return go(at(record.id));
  saveNew(record, deposit, giver, await net.fund(buildSafe(record.terms).definition, deposit));
  await net.rpc('walletSetActiveAddress', [1]);
  toast(`You are now ${status.addresses[1].name}, the recipient.`);
  go(at(record.id));
}

/** One more way to pass something on: a link that opens in the app, or in the browser of whoever has no app. */
const linkButton = (text, kind = '') =>
  mode !== 'demo' && // a practice safe exists on this device only
  action(
    shareText ? 'Share link' : 'Copy link',
    async () => {
      const link = linkFor(text());
      if (shareText) return shareText(link);
      await copyText(link);
      toast('Link copied.');
    },
    { kind, lead: shareText ? 'share' : 'copy' },
  );

/* What an opened link carries waits on this device until it is used, because a wallet may have to be made first, and a phone may end the
   app meanwhile. The newest link counts. `here`: it is to be opened here, and not in the app beside this browser. */
const LINK_WAITS = 86_400_000; // milliseconds, one day
const keepLink = (text, here) => store.write('link', { text, here, at: Date.now() });
const forgetLink = () => store.drop('link');
function waitingLink() {
  const link = store.read('link', null);
  if (link && Math.abs(Date.now() - link.at) < LINK_WAITS) return link;
  if (link) forgetLink();
  return null;
}

/** What is it, and what does the button say? Null for anything that NoidSafe did not make. */
function meaning(text) {
  if (isSafesBackup(text)) return { kind: 'backup', title: 'Open your backup' };
  if (readRequest(text)) return { kind: 'pay', title: 'Send a payment' };
  try {
    const record = readShareCode(text);
    return record.network === 'node' ? { kind: 'safe', title: 'Open a safe', safe: record } : null;
  } catch {
    return null;
  }
}

/** The page behind every link. In the app it goes on at once. In a browser the person chooses, because a web page cannot know about the app. */
function openedLink() {
  if (location.hash) {
    keepLink(readLink(location.href), chosenHere || !maybeApp);
    history.replaceState(null, '', '/open'); // so that it does not stay in the history
  }
  const link = waitingLink();
  if (!link) return replace('/'); // it was used, or is too old
  const what = meaning(link.text);
  if (!what) {
    forgetLink();
    return frame(
      linkPage(
        h('h1', {}, 'This link is incomplete'),
        h('p', { class: 'muted' }, 'Ask for it to be sent again.'),
        h('a', { class: 'button', href: '/' }, 'Home'),
      ),
    );
  }
  const inApp = appLink(link.text);
  if (link.here || inApp.length > LONGEST_FOR_APP) return useLink(what, link.text);
  frame(
    linkPage(
      h('h1', {}, what.title),
      h('a', { class: 'button primary wide', href: inApp }, 'Open in the app'),
      button(
        'Continue in browser',
        () => {
          chosenHere = true;
          useLink(what, link.text);
        },
        'wide',
      ),
    ),
  );
}
let chosenHere = false; // to stay in the browser
const linkPage = (...inside) =>
  h('div', { class: 'small-page' }, card(null, null, h('div', { class: 'stack center' }, ...inside)));

/** Shows what the link carries. Nothing is added, opened or paid before the person says so. */
async function useLink({ kind, safe: record }, text) {
  keepLink(text, true);
  if (kind === 'backup' && !mine.exists()) {
    history.replaceState(null, '', '/restore');
    return route();
  }
  if (mode !== 'node') changeMode('node');
  if (kind === 'safe' ? away() : guest()) return needWallet('open');

  forgetLink();
  // Straight to the first page: moving on from Home would close the window that opens below.
  history.replaceState(null, '', guest() && !store.read('guest', false) ? '/welcome' : '/');
  // The home page first. Its answer from the network may come later, when the window is open already.
  const home = route();
  if (guest()) await home;
  else while (!status?.active && location.pathname === '/') await new Promise((r) => setTimeout(r, 100));
  if (kind === 'backup') return mine.addBackup(text, () => go(''));
  if (kind === 'pay') return status?.active && mine.send(knownPeople(), { scanned: readRequest(text) });

  const old = kind === 'safe' && store.get(mode, record.id);
  if (old && !store.adds(record)) return go(at(record.id));
  if (old)
    return openDialog(
      'Update safe',
      h('p', {}, `This link knows a newer state of “${old.name}”.`),
      button('Cancel', closeDialog),
      action('Update', () => addSafe(record), { kind: 'primary' }),
    );

  // Somebody without a wallet has no block height yet, and the end of the safe is counted from it.
  if (guest() && !status?.height) openDialog('Open a safe', loading(h('span', { class: 'muted' }, 'Connecting…')));
  const asking = $('dialog').open;
  await keepTrying(() => addSafe(record, () => !asking || $('dialog').open), { here: () => $('dialog').open }).catch(
    (e) => {
      if (e.quiet) return;
      closeDialog();
      toast(e.message);
    },
  );
}

async function addSafe(r, here = () => true) {
  if (store.get(mode, r.id)) {
    store.merge(r);
    closeDialog();
    return go(at(r.id));
  }
  if (guest() && !status?.height) status = { ...NOBODY, height: await net.height() }; // to tell when it ends
  if (!here()) return;
  checkImport(r);
}

function importDialog() {
  if (away()) return needWallet(); // it would join the list of a wallet whose owner is not here

  const box = h('textarea', { placeholder: 'noidsafe1:…', spellcheck: 'false' });
  const problem = h('p', { class: 'bad', role: 'alert' });

  openDialog(
    'Add existing safe',
    [
      h(
        'label',
        {},
        'Link, safe code or backup file',
        h('span', { class: 'hint' }, 'From the person who created the safe.'),
        box,
      ),
      problem,
    ],
    button('Cancel', closeDialog),
    action(
      'Add safe',
      async () => {
        if (mode === 'node' && isSafesBackup(box.value)) return mine.addBackup(box.value, () => go(''));
        const r = readShareCode(box.value);
        if (r.network !== mode)
          throw new Error(
            r.network === 'demo'
              ? 'This is a demo safe. Open the demo first.'
              : 'This safe holds real NOID. Choose Exit demo in the menu first.',
          );
        return addSafe(r);
      },
      { kind: 'primary', problem },
    ),
  );
}

/** What a code really says, before it joins the list. The names in it were typed by whoever sent it. */
function checkImport(r) {
  const t = r.terms;
  const me = status?.addresses.map((a) => a.address) ?? [];

  const role = me.includes(t.beneficiary)
    ? 'You are the recipient.'
    : t.signers.some((s) => me.includes(s))
      ? 'You are a guardian.'
      : me.includes(t.recovery)
        ? 'You receive the remaining funds.'
        : null;
  const who = (a, sub) =>
    h(
      'div',
      { class: 'line' },
      h(
        'span',
        { class: 'person' },
        avatar(a, 36),
        h(
          'span',
          {},
          h('strong', {}, me.includes(a) ? 'You' : r.names[a] || short(a)),
          h('small', {}, `${sub}, ${short(a)}`),
        ),
      ),
      me.includes(a) && h('span', { class: 'tag good' }, 'You'),
    );

  openDialog(
    'Review safe',
    [
      h('p', { class: 'headline' }, r.name),
      role
        ? h('p', { class: 'notice good' }, icon('check'), role)
        : h(
            'p',
            { class: 'notice warn' },
            icon('help'),
            guest() ? 'Watch only. Do not pay into it.' : 'Watch only. Do not pay into it.',
          ),
      rows([
        ['Limit', limitOf(t)],
        ['Ends', dayText(t.endHeight)],
      ]),
      h(
        'div',
        {},
        who(t.beneficiary, 'Recipient'),
        t.signers.map((s) => who(s, 'Guardian')),
        t.recovery !== t.beneficiary && who(t.recovery, 'Remaining funds go to'),
      ),
    ],
    button('Cancel', closeDialog),
    button(
      'Add safe',
      () => {
        store.merge(r);
        closeDialog();
        go(at(r.id));
      },
      'primary',
    ),
  );
}

/* What was just sent from this device, until the chain shows it. */
const mark = (v = view) => JSON.stringify([v.total, v.queue.length, v.history.length, v.queue.map((t) => t.stage)]);
const arriving = () => view?.place === 'arriving';

/** What this device sent last from the open safe, until the network has confirmed it. */
const sent = () => {
  const s = mode === 'node' && safe && view ? store.read(`sent.${safe.id}`, null) : null;
  return s && s.mark === mark() && status.height - s.height < 6 && Date.now() - s.at < 600_000 ? s : null;
};

const confirming = () => arriving() || !!sent();
const coinKey = (coin) => `${coin.slot}/${coin.creationId}`;
/** This request was approved here a moment ago. The network still shows it as waiting. */
const moving = (t) => !!sent()?.coins?.includes(coinKey(t.coin));

const sentText = () => {
  const { pay } = sent();
  if (!pay) return 'Pending.';
  return pay.to ? `Sending ${noid(pay.amount)} to ${nameOf(pay.to)}.` : `Requesting ${noid(pay.amount)}.`;
};

const confirmingNote = () =>
  confirming() &&
  h(
    'p',
    { class: 'notice' },
    spinner(22),
    h(
      'span',
      {},
      h('strong', {}, arriving() ? 'Deposit pending. ' : `${sentText()} `),
      arriving()
        ? status.height > safe.terms.start + 8
          ? 'Network busy. Your money is safe.'
          : 'About a minute.'
        : 'About a minute.',
    ),
  );

/* A safe always keeps a little money until it ends. So when none is found, this device has lost track of it: payments were made
   elsewhere and nobody kept a record. The Windows app then follows the safe's trail through the blockchain by itself. */
const searches = new Map();
const lost = () => view.place === 'lost';

function lookFor(record, bar, note) {
  if (searches.get(record.id)?.running) return;
  const s = { running: true, share: 0, nothing: false };
  searches.set(record.id, s);

  const show = () => {
    bar.style.width = `${Math.max(2, s.share * 100)}%`;
    note.textContent = s.running ? `Searching the blockchain, ${Math.floor(s.share * 100)}%` : s.text;
  };

  (async () => {
    try {
      const states = await findSafe({
        gateway,
        signer,
        record,
        height: status.height,
        progress: (x) => {
          s.share = x;
          show();
        },
      });

      const kept = store.get('node', record.id) ?? record;
      // The largest last, because the last ones stay longest.
      const added = states.reverse().filter((x) => !kept.states.some((y) => y.join() === x.join()));
      for (const state of added) store.addState(kept, state);
      store.swept.delete(record.id); // look at all of them now
      if (added.length) toast(`${record.name}: found on the blockchain.`);
      s.nothing = !states.length;
      s.text = states.length ? 'Done. Everything is shown.' : 'Nothing found. New safe? Try again in a minute.';
    } catch (e) {
      s.text = explain(e);
    }
    s.running = false;
    show();
    if (safe?.id === record.id) route();
  })();
}

/** Ended, and there is nothing to collect as far as this device can tell. Only what is known for sure is said. */
const overCard = () =>
  h(
    'section',
    { class: 'card stack' },
    h('h2', {}, 'This safe has ended'),
    h(
      'p',
      {},
      view.place === 'closed'
        ? 'All its money was collected.'
        : view.place === 'empty'
          ? 'Nothing was ever paid in.'
          : 'No money found. Expected some? Enter its latest safe code.',
    ),
    lost() && h('div', { class: 'buttons' }, button('Enter safe code', importDialog)),
  );

function lostCard() {
  if (!lost()) return null;
  // With its own node the app looks once whether something is left. Without one, an ended safe is most likely just finished.
  if (isOver(safe, view, status.height) && (!canSearch() || searches.get(safe.id)?.nothing)) return null;
  if (!canSearch())
    return h(
      'section',
      { class: 'card hand-over stack' },
      h('h2', {}, 'Not synced'),
      h('p', {}, 'Your money is safe. This device needs the latest safe code. Any member can share it.'),
      h('div', { class: 'buttons' }, button('Enter safe code', importDialog, 'primary')),
    );

  const bar = h('i', { style: 'width:0' });
  const note = h('p', { class: 'muted', role: 'status' });
  const s = searches.get(safe.id);
  const r = safe;

  const again = h(
    'div',
    { class: 'buttons' },
    button('Try again', () => {
      searches.delete(r.id);
      route();
    }),
  );
  const box = h(
    'section',
    { class: 'card hand-over stack' },
    h('h2', {}, ended() ? 'This safe has ended' : 'Syncing safe'),
    h('p', {}, ended() ? 'Checking if money is left…' : 'Your money is safe. Looking it up…'),
    h('div', { class: 'meter' }, bar),
    note,
    again,
  );

  if (s && !s.running) {
    bar.style.width = '100%';
    note.textContent = s.text;
    return box;
  }
  again.hidden = true;
  if (s) {
    note.replaceChildren(waiting('Searching the blockchain…'));
    bar.style.width = `${s.share * 100}%`;
    return box;
  }
  note.replaceChildren(waiting('Waiting for the built-in node to catch up…'));
  ownNodeReady()
    .then((yes) => {
      if (yes) lookFor(r, bar, note);
    })
    .catch(() => {});
  return box;
}

/** Following the trail takes a full node, and that is one's own. */
const canSearch = () => mode === 'node' && (nodeStatus || (insideNode && insideNode.on()));
const ownNodeReady = async () =>
  nodeStatus ? (await nodeStatus()).synced : (await insideNode.status()).stage === 'synced';

/** A safe can hold several payments. If this device missed one, only its own search tells. */
function searchSetting() {
  if (mode !== 'node') return null;
  if (!canSearch())
    return setting(
      'Money missing?',
      h(
        'p',
        { class: 'muted' },
        installed
          ? 'Choose your own node in Settings, Network, to search.'
          : 'Search for it in the app, with its own node.',
      ),
    );
  const r = safe;
  const bar = h('i', { style: 'width:0' });
  const meter = h('div', { class: 'meter', hidden: true }, bar);
  const note = h(
    'p',
    { class: 'muted', role: 'status' },
    searches.get(r.id)?.text ?? 'Searches the blockchain for every payment into this safe.',
  );
  return setting(
    'Money missing?',
    note,
    meter,
    h(
      'div',
      { class: 'buttons' },
      action('Search', async () => {
        if (!(await ownNodeReady())) throw new Error('Your node is still catching up. Try again in a few minutes.');
        meter.hidden = false;
        lookFor(r, bar, note);
      }),
    ),
  );
}

/** The payment into a new safe never made it into a block, so there is no safe and the money never left. */
function failedCard() {
  const r = safe;
  return h(
    'section',
    { class: 'card hand-over stack' },
    h('h2', {}, 'Safe creation failed'),
    h('p', {}, 'Not paid. Your money is still in your wallet.'),
    h(
      'div',
      { class: 'buttons' },
      h('a', { class: 'button primary', href: '/new' }, 'Create again'),
      !away() &&
        button('Remove', () => {
          store.remove(r);
          go('');
        }),
    ),
  );
}

/* ---------- overview ---------- */
const madeHere = () => store.read(`handed.${safe.id}`, null) !== null;

/** This wallet has no part in the safe, and this device did not create it. */
const watching = () =>
  mode === 'node' && !madeHere() && ![safe.terms.beneficiary, safe.terms.recovery, ...safe.terms.signers].some(owns);

/** Beside the address money could be sent to, also when this wallet has a part in the safe. */
const foreignNote = () =>
  mode === 'node' &&
  !madeHere() &&
  h('p', { class: 'notice warn' }, icon('help'), 'Not created here. Pay in only if it is yours.');

const watchNote = () => watching() && h('p', { class: 'notice warn' }, icon('help'), 'Watch only. Do not pay into it.');

/** What can be sent at this moment without anybody's approval. */
const availableNow = () => {
  const [coin] = view.coins; // the one that can pay most now
  return coin ? Math.min(coin.available, coin.amount) : arriving() ? safe.terms.limit : 0;
};
/** The most that one payment can take from this deposit. Its fee uses up the limit too. `guarded`: something stays for
 *  the fees of requests, which older safes take from the limit. */
const mostFrom = (coin, guarded) =>
  Math.max(0, Math.min(coin.available - (guarded ? 2 * FEES : FEES), coin.amount - MAX_FEE));

function overview() {
  if (view.place === 'failed') return failedCard();

  const searching = lostCard();
  const over = isOver(safe, view, status.height);

  const t = safe.terms;
  const coin = view.coins[0];
  const left = ended() ? 0 : availableNow();

  const resets = () => {
    if (ended()) return 'Ended';
    if (view.place === 'empty') return 'Starts with the first deposit';
    if (!coin) return arriving() ? 'Pending' : 'Unknown';
    return coin.resetsAt ? `Resets in ${span(coin.resetsAt - status.height)}` : 'Available now';
  };

  return h(
    'div',
    { class: 'columns' },
    h(
      'div',
      { class: 'stack' },
      confirmingNote(),
      attentionLine(),
      watchNote(),
      searching,
      over ? !searching && overCard() : ended() && (!lost() || view.queue.length > 0) && collectCard(),
      !lost() &&
        !over &&
        h(
          'div',
          { class: 'widgets' },
          view.more &&
            h(
              'p',
              { class: 'hint' },
              'Somebody sent this safe thousands of tiny payments. Some money may not be shown.',
            ),
          h(
            'section',
            { class: 'card balance' },
            h(
              'div',
              {},
              h('h2', {}, 'Total balance'),
              arriving() && !view.total ? h('p', { class: 'headline' }, 'Pending') : bigValue(view.total),
              goalLine(),
            ),
            safeButtons(left),
          ),
          h(
            'section',
            { class: 'card' },
            h('h2', {}, 'Spending limit'),
            h(
              'div',
              { class: 'gauge' },
              ring(left / t.limit, icon(ended() ? 'lock' : 'out')),
              h(
                'span',
                {},
                h('strong', {}, inUsd(left), ' left'),
                h(
                  'small',
                  {},
                  `${money(left, 2)} of ${noid(t.limit)}${view.coins.filter((c) => c.available > MAX_FEE).length > 1 ? ', in one payment' : ''}`,
                ),
                h('small', {}, resets()),
              ),
            ),
            h(
              'details',
              { class: 'more' },
              h('summary', {}, 'Details'),
              rows([
                ['Limit', limitOf(t)],
                ['Above the limit', t.signers.length ? 'Guardians approve' : 'Not allowed'],
                view.coins.length > 1 && [
                  'Deposits',
                  `${view.coins.length}, ${view.coins.some((c) => turnOf(t, c.definition.state) > 0) ? 'one after the other' : 'one limit each'}`,
                ],
                !ended() && view.total > left && ['Locked now', dollarsFirst(view.total - left)],
                ['Ends', ended() ? 'Ended' : dayText(t.endHeight)],
              ]),
            ),
          ),
        ),
      view.queue.length > 0 &&
        !ended() &&
        !lost() &&
        card(
          'Pending transactions',
          view.queue.length > 1 && h('a', { href: link('queue'), class: 'more' }, 'View all', icon('right')),
          view.queue.slice(0, 3).map(pendingLine),
        ),
      card(
        'Recent transactions',
        view.history.length > 0 && h('a', { href: link('history'), class: 'more' }, 'View all', icon('right')),
        view.history.length
          ? view.history.slice(0, 3).map((x) => brief(x))
          : empty(confirming() ? 'loading' : 'swap', confirming() ? 'Confirming' : 'No transactions yet'),
      ),
    ),
    card(
      'Members',
      h('a', { href: link('setup'), class: 'more' }, 'Setup', icon('right')),
      h(
        'a',
        { class: 'members', href: link('setup') },
        h(
          'span',
          { class: 'faces' },
          [...new Set([t.beneficiary, ...t.signers, t.recovery])].map((a) => avatar(a, 36)),
        ),
        h('small', {}, membersText(t)),
      ),
    ),
  );
}

/** How far the saving has come. Whoever did not pay in cannot tell once something was spent. */
function goalLine() {
  if (!safe.goal) return null;
  const saved = safe.goal - Math.min(safe.goal, missing());
  if (!deposits().length && view.history.some((x) => x.kind !== 'deposit')) return null;
  if (reached()) return h('p', { class: 'hint' }, 'Goal reached: ', inUsd(safe.goal));
  const bar = h('i');
  bar.style.width = `${(saved / safe.goal) * 100}%`;
  return h(
    'div',
    { class: 'goal' },
    h('div', { class: 'meter' }, bar),
    h('small', {}, inUsd(saved), ' of ', inUsd(safe.goal), ' saved'),
  );
}

const limitOf = (t) => dollarsFirst(t.limit, `${noid(t.limit)} ${periodText(t.period)}`);

/** Who may spend, and how many approve. Everybody by name is under Setup. */
const membersText = (t) =>
  [
    `${t.beneficiary === status.active ? 'You' : nameOf(t.beneficiary)} can spend`,
    t.signers.length > 0 &&
      `${t.signers.length} ${t.signers.length > 1 ? 'guardians approve' : 'guardian approves'} more`,
  ]
    .filter(Boolean)
    .join(' · ');

const codeOf = (record = safe) =>
  shareCode({
    ...record,
    states: store.known(record, record.id === safe?.id ? view?.coins : []),
    names: {
      ...record.names,
      ...Object.fromEntries(Object.entries(book()).filter(([a]) => JSON.stringify(record.terms).includes(a))),
    },
  });

/** Whoever creates a safe must pass on its code, or the others could never find the money. */
function handOver(record) {
  const { signers, beneficiary } = record.terms;
  const name = nameOf(beneficiary, record);

  const done = () => {
    store.write(`handed.${record.id}`, true);
    route();
  };

  const copy = async () => {
    await copyText(codeOf(record));
    toast('Code copied.');
  };

  return {
    title: `Share this safe with ${name}`,
    text: 'It appears in their NoidSafe. You can also send a link.',
    actions: () => [
      linkButton(() => codeOf(record), 'primary'),
      action('Copy code', copy, { kind: mode === 'demo' ? 'primary' : '', lead: 'copy' }),
      button('Done', done),
    ],
  };
}

/** One waiting payment. The person who can confirm it does so right here. */
function pendingLine(t) {
  const yours = t.coin.signer === status.active;
  const n = safe.terms.signers.length;
  const done = moving(t);

  return h(
    'div',
    { class: 'line pending' },
    done ? spinner(36) : h('span', { class: 'round' }, icon(yours ? 'pen' : 'clock')),
    h(
      'span',
      { class: 'two' },
      h('strong', {}, inUsd(t.amount), ` to ${nameOf(t.to)}`),
      h(
        'small',
        {},
        done
          ? 'Approved, pending'
          : yours
            ? `Requested by ${nameOf(safe.terms.beneficiary)}`
            : `Waiting for ${nameOf(t.coin.signer)}`,
      ),
    ),
    h(
      'span',
      { class: 'dots', role: 'img', 'aria-label': `${given(t)} of ${n} approved` },
      Array.from({ length: n }, (_, i) => h('i', { class: i < given(t) ? 'on' : null })),
    ),
    !done &&
      owns(t.coin.signer) &&
      action(
        yours || guest() ? 'Approve' : `Continue as ${nameOf(t.coin.signer)}`,
        () => (guest() ? needWallet() : yours ? confirmRequest(t) : actAs(t.coin.signer)),
        { kind: yours ? 'primary' : '', busy: 'Checking…' },
      ),
  );
}

const KIND = {
  deposit: ['in', 'Received'],
  payment: ['out', 'Sent'],
  request: ['out', 'Sent'],
  collect: ['out', 'Collected'],
};

const opened = new Set(); // transactions that stay open when the page is updated

/** The demo's transactions are on no blockchain. */
const onChain = (...page) => mode !== 'demo' && explorerLink(...page);

/** An approval that was just given here counts at once. */
const given = (t) => t.stage + (t.coin && moving(t) ? 1 : 0);
const steps = (t) => `${given(t)}/${safe.terms.signers.length}`;

/** What a transaction moved: dollars first, and its sign with the real amount. */
const signed = (t) => dollarsFirst(t.amount, `${t.kind === 'deposit' ? '+' : '-'}${noid(t.amount)}`);

function brief(t, queued = false) {
  const [pic, label] = KIND[t.kind];
  return h(
    'a',
    { class: 'line brief', href: link(queued ? 'queue' : 'history') },
    h('span', { class: 'round' }, icon(pic)),
    h(
      'span',
      { class: 'two' },
      h('strong', {}, queued ? 'Send' : label),
      h('small', {}, t.kind === 'deposit' ? `From ${nameOf(t.steps[0].by)}` : `To ${nameOf(t.to)}`),
    ),
    h(
      'span',
      { class: 'two end' },
      signed(t),
      h('small', {}, queued ? `${steps(t)} approved` : t.status === 'arriving' ? 'Confirming' : dayText(t.height)),
    ),
  );
}

function collectCard() {
  const all = [
    ...view.coins.map((coin) => ({ coin, label: 'Remaining balance' })),
    ...view.queue.map((t) => ({ coin: t.coin, label: 'Unconfirmed request' })),
  ];

  const who = safe.terms.recovery;

  if (!all.length)
    return h('p', { class: 'notice good' }, icon('check'), 'This safe has ended and all its money was collected.');
  return card(
    'This safe has ended',
    null,
    h('p', { class: 'muted' }, `${nameOf(who)} can collect what is left.`),
    all.map(({ coin, label }) =>
      h(
        'div',
        { class: 'line' },
        h('span', { class: 'two' }, dollarsFirst(coin.amount), h('small', {}, label)),
        action(
          'Collect',
          async () => {
            if (status.active !== who) return needPerson(who, 'Collect', `Only ${nameOf(who)} can collect this money.`);
            const seen = await net.preview(coin, { terminal: true });
            await ready();
            review(
              'Collect',
              coin,
              { terminal: true },
              seen,
              [
                ['Amount', noid(coin.amount)],
                ['To', nameOf(who)],
                ['Network fee', noid(seen.fee, 6)],
                ['You receive', noid(seen.retained)],
              ],
              null,
              'Collected.',
            );
          },
          { kind: 'primary', busy: 'Checking…' },
        ),
      ),
    ),
  );
}

/* ---------- transactions ---------- */
let filters = {}; // one per safe, until the app is closed

const isoDay = (height) => {
  const d = dateAt(height);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

/** Everybody a transaction went to, came from or was approved by. */
const partners = (t) => [t.to, ...t.steps.map((s) => s.by)].filter(Boolean);

function filtered(list) {
  const { kind, days, person: who, from, to } = filters[safe.id] ?? {};
  const least = parseMoney(from ?? '') ?? 0;
  const most = parseMoney(to ?? '') ?? Infinity;
  const since = days ? status.height - Number(days) * DAY_BLOCKS : 0;
  return list.filter(
    (t) =>
      (!kind || t.kind === kind) &&
      (!t.height || t.height >= since) &&
      (!who || partners(t).includes(who)) &&
      t.amount >= least &&
      t.amount <= most,
  );
}

function filterDialog() {
  const f = { kind: '', days: '', person: '', from: '', to: '', ...filters[safe.id] };
  const people = [...new Set(view.history.flatMap(partners))];
  const problem = h('p', { class: 'bad', role: 'alert' });

  const sum = (key, label) =>
    h(
      'label',
      {},
      label,
      h(
        'span',
        { class: 'suffix' },
        h('input', {
          value: f[key],
          inputmode: 'decimal',
          'aria-label': label,
          oninput: (e) => {
            f[key] = e.target.value.trim();
          },
        }),
        'NOID',
      ),
    );

  const apply = (next) => {
    filters[safe.id] = next;
    closeDialog();
    drawSafe('history');
  };

  openDialog(
    'Filter transactions',
    [
      h(
        'label',
        {},
        'Type',
        choose([['', 'All'], ...Object.entries(KIND).map(([id, [, label]]) => [id, label])], f.kind, (v) => {
          f.kind = v;
        }),
      ),
      h(
        'label',
        {},
        'Period',
        choose(
          [
            ['', 'All time'],
            ['30', 'Last 30 days'],
            ['90', 'Last 3 months'],
            ['365', 'Last year'],
          ],
          f.days,
          (v) => {
            f.days = v;
          },
        ),
      ),
      h(
        'label',
        {},
        'Person',
        choose([['', 'Everyone'], ...people.map((a) => [a, nameOf(a), a])], f.person, (v) => {
          f.person = v;
        }),
      ),
      h('div', { class: 'pair' }, sum('from', 'Minimum amount'), sum('to', 'Maximum amount')),
      problem,
    ],
    button('Clear', () => apply(null)),
    action(
      'Apply',
      async () => {
        for (const x of [f.from, f.to]) if (x && parseMoney(x) === null) throw new Error('Enter amounts as numbers.');
        apply(f);
      },
      { kind: 'primary', problem },
    ),
  );
}

async function exportHistory(list) {
  const text = spreadsheet(list, { nameOf, dayOf: isoDay });
  if (saveFile) {
    saveFile(`noidsafe-transactions-${new Date().toISOString().slice(0, 10)}.csv`, text);
    toast('Transactions exported.');
  } else await shareText(text);
}

function historyTools(list) {
  const f = filters[safe.id];
  const on = f ? [f.kind, f.days, f.person, f.from, f.to].filter(Boolean).length : 0;
  return h(
    'div',
    { class: 'buttons' },
    h(
      'button',
      { type: 'button', class: 'small', onclick: filterDialog },
      icon('filter'),
      on ? `Filter (${on})` : 'Filter',
    ),
    action('Export', () => exportHistory(list), {
      kind: 'small',
      lead: 'download',
      busy: 'Exporting…',
      disabled: !list.length,
    }),
  );
}

function transactionsPage(queued) {
  const list = queued ? view.queue : filtered(view.history);
  const days = new Map();

  for (const t of list) {
    const day = queued ? 'Next' : dayText(t.height);
    days.set(day, [...(days.get(day) ?? []), t]);
  }
  return h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'tabs-row' },
      tabs(
        [
          ['queue', 'Queue'],
          ['history', 'History'],
        ],
        queued ? 'queue' : 'history',
      ),
      !queued && view.history.length > 0 && historyTools(list),
    ),
    confirmingNote(),
    list.length
      ? [...days].map(([day, items]) =>
          h(
            'section',
            { class: 'stack tight' },
            h('h2', { class: 'day' }, day),
            items.map((t, i) => transaction(t, queued, queued && i === 0)),
          ),
        )
      : !(queued && confirming()) &&
          empty(
            queued ? 'clock' : 'swap',
            queued
              ? 'No queued transactions'
              : view.history.length
                ? 'No transactions match this filter'
                : 'No transactions yet',
          ),
  );
}

function transaction(t, queued, open) {
  const [pic, label] = KIND[t.kind];
  const sentNow = queued && moving(t);
  const mine = queued && !ended() && !sentNow && t.coin.signer === status.active;

  const state = queued
    ? ended()
      ? 'Ended'
      : sentNow
        ? 'Approved, confirming'
        : mine
          ? 'Needs your approval'
          : `Needs ${nameOf(t.coin.signer)}`
    : { done: 'Success', open: 'Confirming', arriving: 'Confirming', failed: 'Not sent', recovered: 'Recovered' }[
        t.status
      ];
  const log = [
    ...t.steps,
    ...(queued
      ? safe.terms.signers
          .slice(t.stage)
          .map((s, i) =>
            i === 0 && sentNow
              ? { what: 'Approved, confirming', by: s }
              : { what: i === (sentNow ? 1 : 0) ? 'Waiting for approval' : 'Approves next', by: s, wait: true },
          )
      : []),
  ];

  const mark = (s) => (s.wait ? 'clock' : /^Confirmed/.test(s.what) ? 'pen' : s.what === 'Created' ? 'plus' : 'check');
  return h(
    'details',
    {
      class: 'tx',
      open: open || opened.has(t.txid),
      ontoggle: (e) => t.txid && opened[e.target.open ? 'add' : 'delete'](t.txid),
    },
    h(
      'summary',
      {},
      h('span', { class: 'round' }, icon(pic)),
      h('strong', {}, queued ? 'Send' : label),
      signed(t),
      h('span', { class: 'muted hide-small' }, t.height ? timeText(t.height) : ''),
      t.kind === 'request' ? h('span', { class: 'tag' }, icon('user'), steps(t)) : h('span', { class: 'hide-small' }),
      h('span', { class: `state ${queued ? 'warn' : t.status === 'done' ? 'good' : ''}` }, state),
      icon('down'),
    ),
    h(
      'div',
      { class: 'tx-body' },
      h(
        'div',
        { class: 'stack' },
        txDetails({
          status: state,
          date: t.height && `${dayText(t.height)}, ${timeText(t.height)}`,
          from: t.kind === 'deposit' ? t.steps[0].by : safe.name,
          to: t.kind === 'deposit' ? safe.name : t.to,
          amount: t.amount,
          fee: t.fee,
          block: t.height,
          txid: t.txid,
          name: nameOf,
          link: onChain('tx', t.txid),
        }),
        queued && h('p', { class: 'hint' }, 'Cannot be cancelled.'),
        queued &&
          !ended() &&
          !sentNow &&
          owns(t.coin.signer) &&
          h(
            'div',
            { class: 'buttons' },
            action(
              mine || guest() ? 'Approve' : `Continue as ${nameOf(t.coin.signer)}`,
              () => (guest() ? needWallet() : mine ? confirmRequest(t) : actAs(t.coin.signer)),
              { kind: mine || guest() ? 'primary' : '', busy: 'Checking…' },
            ),
          ),
      ),
      h(
        'div',
        { class: 'audit' },
        h('h3', {}, 'Steps', t.kind === 'request' && h('span', { class: 'tag' }, icon('check'), steps(t))),
        log.length
          ? h(
              'ol',
              {},
              log.map((s) =>
                h(
                  'li',
                  { class: s.wait ? 'wait' : null },
                  h('span', { class: 'round' }, icon(mark(s))),
                  h('span', { class: 'two' }, h('strong', {}, s.what), h('small', {}, `By ${nameOf(s.by)}`)),
                  s.txid !== t.txid && onChain('tx', s.txid, ''),
                  s.height && h('small', { class: 'muted' }, `${dayText(s.height)}, ${timeText(s.height)}`),
                ),
              ),
            )
          : h('p', { class: 'hint' }, 'This wallet has no record of earlier steps.'),
      ),
    ),
  );
}

async function confirmRequest(t) {
  const seen = await net.preview(t.coin, { terminal: true });
  await ready();
  const next = safe.terms.signers[t.stage + 1];
  review(
    'Approve transaction',
    t.coin,
    { terminal: true },
    seen,
    [
      ['Amount', both(t.coin.amount, 6)],
      ['To', nameOf(safe.terms.beneficiary)],
      ['Your approval', `${t.stage + 1} of ${safe.terms.signers.length}`],
      ['Then', next ? `${nameOf(next)} approves` : 'It is paid at once'],
      ['Network fee', noid(seen.fee, 6)],
    ],
    `Check with ${nameOf(safe.terms.beneficiary)} before you approve. This cannot be undone.`,
    next ? 'Approved.' : 'Approved and paid.',
    'Approve',
  );
}

function review(title, coin, act, seen, list, note, done, label = title) {
  const problem = h('p', { class: 'bad', role: 'alert' });
  openDialog(
    title,
    [rows(list), note && h('p', { class: 'notice warn' }, icon('bell'), note), problem],
    button('Cancel', closeDialog),
    action(
      label,
      async () => {
        await submit(coin, act, seen, done);
        closeDialog();
      },
      { kind: 'primary', problem, busy: 'Sending…' },
    ),
  );
}

async function submit(coin, act, seen, done, then) {
  const from = safe; // the person may open another page while this is on its way
  const before = mark();
  const ask = act.payout?.address === view.built.gates[0]?.address;
  const r = await net.submit(coin, act, seen).catch((e) => {
    if (e.signed && act.payout && safe === from)
      view.coins = sameFirst(view.coins, [`${coin.slot}:${coin.creationId}`], from.terms.maxFee);
    throw e;
  });

  if (r.successor) store.addState(from, r.successor.state);
  const earlier = store.read(`sent.${from.id}`, null);
  store.write(`sent.${from.id}`, {
    at: Date.now(),
    height: r.height,
    mark: before,
    coins: [...(earlier?.mark === before ? (earlier.coins ?? []) : []), coinKey(coin)],
    pay: act.payout ? { amount: act.payout.amount, to: ask ? null : act.payout.address } : null,
  });
  toast(mode === 'demo' ? done : `${done} The network confirms it in about a minute.`);
  if (then) then(from);
  else await route();
}

/* ---------- send ---------- */
function sendPage() {
  const t = safe.terms;
  const d = (drafts[safe.id] ??= { amount: '', to: '', seen: null });

  let coin = view.coins[0];
  if (!coin && !ended() && (arriving() || view.place === 'settling'))
    return h(
      'div',
      {},
      card(
        'Send',
        null,
        empty(
          'loading',
          'Almost ready',
          h('p', { class: 'muted' }, 'Confirming. This page opens by itself, usually within a minute.'),
        ),
      ),
    );
  if (ended() || !isBeneficiary() || !coin)
    return h(
      'div',
      {},
      card(
        'Send',
        null,
        empty(
          'out',
          !coin
            ? lost()
              ? 'Not synced yet, so nothing can be sent.'
              : 'There is no money in this safe to send.'
            : ended()
              ? 'This safe has ended.'
              : `Only ${nameOf(t.beneficiary)} can start a transaction.`,
          coin && !ended() && guest() && button('Use my wallet', () => needWallet(), 'primary'),
          coin &&
            !ended() &&
            canActAs(t.beneficiary) &&
            action(`Continue as ${nameOf(t.beneficiary)}`, () => actAs(t.beneficiary), { kind: 'primary' }),
        ),
      ),
    );

  const side = h('aside', { class: 'card flow' });
  const problem = h('p', { class: 'bad', role: 'alert' });
  const recipient = h('div', { class: 'stack tight' });
  const withName = (input, list) => [suggest(input, list), pickedName(input, list)];
  const value = () => parseMoney(d.amount);
  const large = () => t.signers.length > 0 && value() > t.limit;
  /** One payment takes its money from one deposit: the fullest for a large amount, otherwise the one that can pay most now.
   *  After an unfinished payment it is the same one again. */
  const source = () =>
    large()
      ? (view.coins.find((c) => c.again && c.amount - MAX_FEE >= value()) ??
        [...view.coins].sort((a, b) => b.amount - a.amount)[0])
      : view.coins[0];

  // Names this person chose come first. The others say where they come from.
  const people = [...new Set([...Object.keys(store.ownNames(mode, safe)), ...Object.keys(safe.names)])]
    .filter(isAddress)
    .map((a) => [a, nameOf(a), vouched(a) ? '' : 'name from the safe code']);

  function drawSide() {
    const v = value();
    const over = large();
    coin = source();
    const wait = v && !over && v > coin.available;

    const step = (pic, title, text, on = true) =>
      h(
        'li',
        { class: on ? null : 'wait' },
        h('span', { class: 'round' }, icon(pic)),
        h('span', { class: 'two' }, h('strong', {}, title), h('small', {}, text)),
      );

    side.classList.toggle('hide-small', !over && !wait);
    side.replaceChildren(
      h('h3', {}, 'Transaction status'),
      h(
        'ol',
        {},
        step('plus', 'Request', `By ${nameOf(status.active)}`),
        over
          ? t.signers.map((s, i) => step('pen', `Approval ${i + 1} of ${t.signers.length}`, nameOf(s), false))
          : step('check', 'No approval needed', 'Within the spending limit'),
        step('out', 'Paid', over ? 'After the last approval' : 'Immediately', !over),
      ),
      wait
        ? h(
            'p',
            { class: 'notice warn' },
            icon('clock'),
            `Only ${noid(coin.available)} is left. It resets ${coin.resetsAt ? `in ${span(coin.resetsAt - status.height)}` : 'soon'}.`,
          )
        : rows([
            ['Available', noid(mostFrom(coin, requestNeedsLimit(t)))],
            ['Total balance', noid(view.total)],
          ]),
    );
    recipient.replaceChildren(
      ...(over
        ? [
            h('strong', {}, 'To'),
            h(
              'div',
              { class: 'person boxed' },
              avatar(status.active, 36),
              h(
                'span',
                {},
                h('strong', {}, `${nameOf(status.active)} (you)`),
                h('small', {}, `Above ${noid(t.limit)}, only to yourself`),
              ),
            ),
            d.to &&
              d.to !== status.active &&
              h(
                'p',
                { class: 'notice warn' },
                icon('help'),
                `Above ${noid(t.limit)} you cannot send to ${nameOf(d.to)}.`,
              ),
          ]
        : [
            h(
              'label',
              {},
              'To',
              ...withName(
                h('input', {
                  value: d.to,
                  placeholder: 'o1… or choose from your address book',
                  spellcheck: 'false',
                  autocomplete: 'off',
                  oninput: (e) => {
                    d.to = e.target.value.trim();
                    problem.textContent = '';
                  },
                }),
                people,
              ),
            ),
          ]
      ).filter(Boolean),
    );
  }

  let was = null;
  const worth = h('small', { class: 'usd num' });

  const redraw = () => {
    const now = large();
    if (now !== was || !now) {
      was = now;
      drawSide();
    }
  };

  async function next() {
    coin = source(); // the newest position, in case it changed while typing

    const v = value();
    const over = large();
    const to = over ? view.built.gates[0].address : d.to;

    if (!to) throw new Error('Choose who receives the money.');
    if (!isAddress(to)) throw new Error('Check the recipient. A Parano1d address starts with o1.');
    if (!v) throw new Error('Enter an amount, for example 6 or 6.5.');
    if (v > t.maxRequest)
      throw new Error(
        t.signers.length
          ? `The largest amount this safe allows is ${noid(t.maxRequest)}.`
          : `This safe never allows more than ${noid(t.limit)} ${periodText(t.period)}.`,
      );
    if (v > coin.amount - MAX_FEE)
      throw new Error(
        view.coins.length > 1
          ? `Up to ${noid(Math.max(0, coin.amount - MAX_FEE))} per payment. Send the rest separately.`
          : `The safe has ${noid(coin.amount)}. ${noid(MAX_FEE)} is kept for network fees.`,
      );
    if (!over && v > coin.available)
      throw new Error(
        `Only ${noid(coin.available)} is available within the limit. ${t.signers.length && (!requestNeedsLimit(t) || coin.available >= FEES) ? `Wait for the reset, or ask your guardians for more than ${noid(t.limit)}.` : 'Wait for the reset.'}`,
      );
    const act = { payout: { address: to, amount: v } };

    const seen = await net.preview(coin, act).catch((e) => {
      if (e.kind !== 'underflow') throw e;
      throw new Error(
        over
          ? `The limit also pays the fee of a request, and it is used up. Try again ${coin.resetsAt ? `in ${span(coin.resetsAt - status.height)}` : 'soon'}.`
          : `You can send up to ${noid(mostFrom(coin, requestNeedsLimit(t)))}. The rest covers the network fee.`,
      );
    });
    // Without anything left for a fee, not even all guardians together could release money before the next reset.
    if (!over && requestNeedsLimit(t) && Number(seen.successor.state[0]) < FEES)
      throw new Error(
        `Send up to ${noid(mostFrom(coin, true))}. The rest pays the fees if guardians have to approve more.`,
      );

    await ready();
    drawSide();
    second(act, seen, over, v);
  }

  const main = h('section', { class: 'card flush' });

  const head = (n, title) => [h('div', { class: 'step-head' }, stepRing(n, 2), h('h2', {}, title))];

  function first() {
    worth.textContent = usdText(value() ?? undefined);
    main.replaceChildren(
      ...head(1, 'Send NOID'),
      h(
        'div',
        { class: 'step-body stack' },
        recipient,
        h(
          'label',
          {},
          'Amount',
          h(
            'span',
            { class: 'suffix' },
            h('input', {
              value: d.amount,
              inputmode: 'decimal',
              placeholder: '0',
              autocomplete: 'off',
              oninput: (e) => {
                d.amount = e.target.value;
                problem.textContent = '';
                worth.textContent = usdText(value() ?? undefined);
                redraw();
              },
            }),
            h('span', { class: 'unit' }, h('img', { src: '/noid.svg', alt: '', width: 22, height: 22 }), 'NOID'),
          ),
          worth,
        ),
        h(
          'div',
          { class: 'title-row' },
          h('span', { class: 'hint' }, `Available ${noid(mostFrom(view.coins[0], requestNeedsLimit(t)))}`),
          button(
            'Max',
            () => {
              d.amount = money(mostFrom(view.coins[0], requestNeedsLimit(t))).replace(/,/g, '');
              first();
              redraw();
            },
            'small',
          ),
        ),
        problem,
      ),
      h(
        'div',
        { class: 'step-foot' },
        h('a', { class: 'button', href: link('home') }, 'Cancel'),
        action('Next', next, { kind: 'primary', problem, busy: 'Checking…' }),
      ),
    );
  }

  function second(act, seen, over, v) {
    const to = over ? status.active : act.payout.address;
    main.replaceChildren(
      ...head(2, 'Review'),
      h(
        'div',
        { class: 'step-body stack' },
        h('p', { class: 'headline num' }, `Send ${noid(v, 6)}`),
        usd(v),
        h(
          'div',
          { class: 'person boxed' },
          avatar(to, 36),
          h('span', {}, h('strong', {}, nameOf(to)), h('small', { class: 'mono wrap' }, to)),
        ),
        !over && nameNote(to),
        rows([
          ['Network fee', noid(seen.fee, 6)],
          ['Remaining balance', noid(seen.retained)],
          ['Limit resets', dayText(seen.resetsAt)],
        ]),
        over && h('p', { class: 'notice warn' }, icon('clock'), 'Needs every guardian. Cannot be cancelled.'),
        againNote(seen),
        !over && h('p', { class: 'hint' }, 'No undo.'),
        problem,
      ),
      h(
        'div',
        { class: 'step-foot' },
        button('Back', first),
        action(
          over ? 'Request approval' : 'Send',
          () =>
            submit(coin, act, seen, over ? 'Request sent.' : 'Sent.', (from) => {
              delete drafts[from.id];
              if (safe?.id === from.id) go(at(from.id, over ? 'queue' : 'history'));
            }),
          { kind: 'primary', problem, busy: 'Sending…' },
        ),
      ),
    );
  }

  first();
  redraw();
  return h('div', { class: 'stack' }, h('div', { class: 'columns' }, main, side));
}

/* ---------- address book ---------- */
const saveBook = (all) => {
  store.write(`book.${mode}`, all);
  route();
};

/** `found` is an address that is known already, from a QR code or a payment, so that only the name is missing. */
function editContact(address = '', name = '', found = '') {
  const n = h('input', { value: name, maxlength: 40 });
  const a = h('input', { value: address || found, placeholder: 'o1…', spellcheck: 'false', disabled: !!address });
  const look = () =>
    mine.scanAddress(
      (seen) => editContact('', book()[seen] ?? n.value, seen),
      () => editContact('', n.value, a.value),
    );
  const problem = h('p', { class: 'bad', role: 'alert' });

  openDialog(
    address ? 'Edit contact' : 'Add contact',
    [
      h('label', {}, 'Name', n),
      h('label', {}, 'Address', a),
      !address &&
        !found &&
        canScan() &&
        h(
          'div',
          { class: 'buttons' },
          h('button', { type: 'button', class: 'small', onclick: look }, icon('scan'), 'Scan QR code'),
        ),
      problem,
    ],
    button('Cancel', closeDialog),
    action(
      'Save',
      async () => {
        if (!n.value.trim()) throw new Error('Enter a name.');
        const key = a.value.trim();
        if (!isAddress(key)) throw new Error('Check the address. It should start with o1.');
        if (canActAs(key)) throw new Error('This is your own account.');
        closeDialog();
        saveBook({ ...book(), [key]: n.value.trim() });
      },
      { kind: 'primary', problem },
    ),
  );
  if (found && !n.value) n.focus();
}

/** For somebody who was paid, or who paid, and has no name here yet. */
const addContact = (address) =>
  isAddress(address) &&
  mode === 'node' &&
  !guest() &&
  !vouched(address) &&
  !store.read('safes', []).some((r) => r.id === address || paidTo(r, address)) &&
  button('Add contact', () => editContact('', '', address), 'small');

function bookPage() {
  const entries = Object.entries({ ...(safe ? safe.names : { ...store.ownNames(mode), ...ourselves() }), ...book() })
    .filter(([a]) => isAddress(a) && (safe || !canActAs(a))) // one's own accounts have a page of their own
    .sort((a, b) => a[1].localeCompare(b[1]));

  const saved = book();
  const t = safe?.terms;

  const role = (a) =>
    !t
      ? null
      : a === t.beneficiary
        ? 'Recipient'
        : t.signers.includes(a)
          ? 'Guardian'
          : a === t.recovery
            ? 'Remaining funds go to'
            : 'Contact';

  return h(
    'div',
    { class: 'stack' },
    safe && h('h1', {}, 'Address book'),
    h(
      'div',
      { class: 'buttons book-tools' },
      h(
        'button',
        {
          type: 'button',
          onclick: () => (guest() ? needWallet() : editContact()),
        },
        icon('plus'),
        'Add contact',
      ),
    ),
    h(
      'section',
      { class: 'card flush' },
      entries.length
        ? entries.map(([a, n]) =>
            h(
              'div',
              { class: 'line contact' },
              h(
                'span',
                { class: 'person' },
                avatar(a, 36),
                h(
                  'span',
                  {},
                  h('strong', {}, n),
                  longOrShort(a),
                  !vouched(a) && h('small', {}, 'Name from the safe code'),
                ),
              ),
              role(a) && h('span', { class: 'tag' }, role(a)),
              h(
                'span',
                { class: 'tools' },
                copyButton(a),
                a !== DONATE && iconButton('pen', `Edit ${n}`, () => (guest() ? needWallet() : editContact(a, n))),
                !guest() &&
                  Object.hasOwn(saved, a) &&
                  iconButton('trash', `Remove ${n}`, () => {
                    const rest = book();
                    delete rest[a];
                    saveBook(rest);
                  }),
              ),
            ),
          )
        : empty('book', 'No contacts yet'),
    ),
  );
}

/** Asks for a file and reads it. */
function pickFile(title, accept, use) {
  if (!saveFile) return pasteFile(title, use);
  const input = h('input', { type: 'file', accept });
  input.onchange = async () => {
    const [file] = input.files;
    if (!file) return;
    try {
      if (file.size > 1_000_000) throw new Error('This file is too large.');
      await use(await file.text());
    } catch (e) {
      toast(explain(e));
    }
  };
  input.click();
}

/** The Android app cannot open files, so what is in the file is pasted. */
function pasteFile(title, use) {
  const box = h('textarea', { spellcheck: 'false' });
  const problem = h('p', { class: 'bad', role: 'alert' });
  openDialog(
    title,
    [h('label', {}, 'Paste the content of the file', box), problem],
    button('Cancel', closeDialog),
    action('Next', async () => use(box.value), { kind: 'primary', problem }),
  );
}

function importBackup() {
  pickFile('Import backup file', '.txt,text/plain', (text) => {
    if (!isSafesBackup(text)) throw new Error('This is not a NoidSafe backup file.');
    mine.addBackup(text, () => go(''));
  });
}

function importContacts() {
  if (guest()) return needWallet();
  pickFile('Import address book', '.csv,text/csv,text/plain', (text) => {
    const { found, count, known } = readContacts(text, { ...store.ownNames(mode), ...book() });
    const plain = (name) => name.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
    const accounts = mode === 'node' ? mine.book.read().accounts.map((a) => a.name ?? '') : [];
    const names = [...Object.values({ ...store.ownNames(mode), ...book(), ...found }), ...accounts].map(plain);
    const times = new Map();
    for (const n of names) times.set(n, (times.get(n) ?? 0) + 1);
    const used = (name) => times.get(plain(name)) > 1; // it is in the list once itself
    openDialog(
      'Import address book',
      [
        h('p', {}, count === 1 ? '1 new contact.' : `${count} new contacts.`),
        known > 0 && h('p', { class: 'muted' }, `${known} already in your address book. Their names stay.`),
        count > 0 && h('p', { class: 'notice warn' }, icon('help'), 'Only import a file that you made yourself.'),
        count > 0 &&
          h(
            'div',
            { class: 'long-list' },
            Object.entries(found).map(([a, n]) =>
              h(
                'div',
                { class: 'line contact' },
                h(
                  'span',
                  { class: 'person' },
                  avatar(a, 32),
                  h('span', {}, h('strong', {}, n), h('small', { class: 'mono wrap' }, a)),
                ),
                used(n) && h('span', { class: 'tag warn' }, 'Name already used'),
              ),
            ),
          ),
      ],
      button('Cancel', closeDialog),
      count > 0 &&
        button(
          'Import',
          () => {
            store.write(`book.${mode}`, { ...found, ...book() });
            closeDialog();
            toast('Address book imported.');
            route();
          },
          'primary',
        ),
    );
  });
}

async function exportContacts(list) {
  const text = contactsFile(list);
  if (saveFile) {
    saveFile(`noidsafe-address-book-${new Date().toISOString().slice(0, 10)}.csv`, text);
    toast('Address book exported.');
  } else await shareText(text);
}

/** In a safe its members belong to the address book too. */
const contactTools = (
  list = Object.fromEntries(Object.entries({ ...safe?.names, ...book() }).filter(([a]) => isAddress(a) && vouched(a))),
) => [
  h('button', { type: 'button', onclick: importContacts }, icon('upload'), 'Import'),
  action('Export', () => exportContacts(list), { lead: 'download', disabled: !Object.keys(list).length }),
];

const contactsSetting = () => [
  bookPage(),
  setting(
    'Import and export',
    h('p', { class: 'muted' }, 'Spreadsheet file, not encrypted.'),
    h('div', { class: 'buttons' }, contactTools()),
  ),
];

/* ---------- settings ---------- */
const setting = (title, ...body) =>
  h('section', { class: 'card setting' }, h('h2', {}, title), h('div', { class: 'stack' }, body));

function setupParts() {
  const t = safe.terms;

  const member = (a) =>
    h(
      'div',
      { class: 'line contact' },
      h('span', { class: 'person' }, avatar(a, 36), h('span', {}, h('strong', {}, nameOf(a)), longOrShort(a))),
      a === status.active ? h('span', { class: 'tag good' }, 'You') : h('span'),
      copyButton(a),
    );

  return [
    setting(
      'Members',
      h('h3', {}, 'Recipient'),
      member(t.beneficiary),
      t.signers.length > 0 && [h('h3', {}, 'Guardians'), h('div', {}, t.signers.map(member))],
      h('h3', {}, 'Remaining funds go to'),
      member(t.recovery),
    ),
    setting(
      'Rules',
      watchNote() || foreignNote(),
      rows([
        ['Spending limit', limitOf(t)],
        ['Above the limit', t.signers.length ? 'Guardians approve' : 'Not allowed'],
        t.signers.length > 0 && t.maxRequest !== NO_CAP && ['Maximum per transaction', dollarsFirst(t.maxRequest)],
        ['Ends', ended() ? 'Ended' : dayText(t.endHeight)],
      ]),
      h('p', { class: 'hint' }, 'Nobody can change these rules.'),
      onChain('address', view.built.address),
      h(
        'details',
        { class: 'more' },
        h('summary', {}, 'Contract'),
        h(
          'div',
          { class: 'person boxed' },
          h('span', { class: 'mono wrap' }, view.built.address),
          copyButton(view.built.address),
        ),
        rows([
          ['Maximum network fee', noid(t.maxFee)],
          ['Ends at block', t.endHeight.toLocaleString('en-US')],
          ['Contract type', 'Parano1d ABI 3'],
        ]),
      ),
    ),
  ];
}

function dataParts() {
  const code = codeOf();
  return [
    setting(
      'Share safe',
      h('p', { class: 'muted' }, 'Shows rules and balance. Cannot move money.'),
      h(
        'div',
        { class: 'buttons' },
        linkButton(() => code, 'primary'),
        action(
          'Copy code',
          async () => {
            await copyText(code);
            toast('Code copied.');
          },
          { lead: 'copy' },
        ),
      ),
      h(
        'details',
        { class: 'more' },
        h('summary', {}, 'Show code'),
        h('textarea', { readonly: true, 'aria-label': 'Safe code', value: code }),
      ),
    ),
    searchSetting(),
    needsWallet(
      away(),
      setting(
        'Remove safe',
        h('p', { class: 'muted' }, 'The money stays in the safe.'),
        h(
          'div',
          { class: 'buttons' },
          button(
            'Remove from my list',
            () =>
              openDialog(
                `Remove ${safe.name}?`,
                h('p', {}, 'Copy its code first. You need it to add the safe again.'),
                button('Cancel', closeDialog),
                button(
                  'Remove',
                  () => {
                    store.remove(safe);
                    closeDialog();
                    go('');
                  },
                  'danger',
                ),
              ),
            'danger',
          ),
        ),
      ),
    ),
  ];
}

/* ---------- how long the money lasts ---------- */
const LENGTHS = [
  ['12', '1 year'],
  ['60', '5 years'],
  ['120', '10 years'],
];

const monthBlocks = (m) => Math.round(Number(m) * 30.4375 * DAY_BLOCKS);

/** The limit resets at least once a day, and has to reset once before the end. */
const SHORTEST = 2;
/** In days: 50 years, or less once the network is old. */
const longest = () => Math.min(18_262, Math.floor((LAST_HEIGHT - status.height) / DAY_BLOCKS) - 366);

/* ---------- create ---------- */
/** What a safe comes down to: how much, how much at a time, and until when. */
/** Before signing the real amount leads, afterwards what it is worth. */
const lockedSum = (record, deposit, done = false) =>
  h(
    'div',
    { class: 'locked-sum' },
    h('span', { class: 'round' }, icon('lock')),
    done ? bigValue(deposit) : amount(deposit),
    h(
      'div',
      { class: 'tiles' },
      h(
        'span',
        {},
        h('small', {}, 'Spending limit'),
        done
          ? dollarsFirst(record.terms.limit, noid(record.terms.limit, 6))
          : [h('strong', { class: 'num' }, noid(record.terms.limit, 6)), usd(record.terms.limit)],
        h('small', {}, periodText(record.terms.period)),
      ),
      h(
        'span',
        {},
        h('small', {}, 'Locked until'),
        h('strong', {}, dayText(record.terms.endHeight)),
        h('small', {}, span(record.terms.endHeight - record.terms.start)),
      ),
    ),
  );

/** The moment it is done. */
const lockedPage = (record, amount_, paid) =>
  h(
    'section',
    { class: 'card focus locked-page' },
    h('h1', {}, 'Safe created'),
    h('p', { class: 'muted' }, record.name),
    lockedSum(record, amount_, true),
    record.goal &&
      h('p', { class: 'hint' }, paid ? [inUsd(paid), ' is in. Add the rest with Receive.'] : 'Add money with Receive.'),
    paid > 0 && record.network === 'node' && h('p', { class: 'hint' }, 'Confirming, about a minute.'),
    paid > 0 && onChain('tx', store.read(`funding.${record.network}.${record.id}`, [])[0]?.txid),
    h('a', { class: 'button primary wide', href: `/${at(record.id)}` }, 'Open safe'),
  );

function createPage() {
  const blank = () => ({ name: '', address: '' });

  const d = (drafts.create ??= {
    step: 1,
    name: '',
    spender: blank(),
    signers: [blank()],
    recovery: blank(),
    limit: '',
    reset: '', // what was picked, and the number of days if it was Custom
    days: '',
    period: 0,
    deposit: '',
    now: null, // how much of it is paid in right away, once somebody has typed that
    months: '',
    cap: '',
    guards: null,
    rest: 'them',
    until: 0, // the end date, if the length is Custom
  });

  const people = status.addresses.filter((a) => a.name);
  const problem = h('p', { class: 'bad', role: 'alert' });
  const main = h('section', { class: 'card flush' });

  const text = (key, props = {}) =>
    h('input', {
      ...props,
      value: d[key],
      oninput: (e) => {
        d[key] = e.target.value;
        clear();
      },
    });

  function who(p, title, hint) {
    if (mode === 'demo')
      return h(
        'label',
        {},
        title,
        hint && h('span', { class: 'hint' }, hint),
        choose([['', 'Select a contact'], ...people.map((x) => [x.address, x.name, x.address])], p.address, (v) => {
          p.address = v;
          p.name = people.find((x) => x.address === v)?.name ?? '';
          clear();
        }),
      );
    return h(
      'div',
      { class: 'stack tight' },
      h('strong', {}, title),
      hint && h('span', { class: 'hint' }, hint),
      h(
        'div',
        { class: 'pair' },
        h('input', {
          value: p.name,
          'aria-label': `${title} name`,
          placeholder: 'Name',
          maxlength: 40,
          oninput: (e) => {
            p.name = e.target.value;
            clear();
          },
          onpaste: (e) => {
            const pasted = e.clipboardData?.getData('text').trim();
            if (!isAddress(pasted)) return;
            e.preventDefault(); // an address goes where it belongs, whichever field it is pasted into
            const field = e.target.parentNode.querySelector(`[aria-label="${title} address"]`);
            field.value = pasted;
            field.dispatchEvent(new Event('input', { bubbles: true }));
          },
        }),
        suggest(
          h('input', {
            value: p.address,
            'aria-label': `${title} address`,
            placeholder: 'Address, o1…',
            spellcheck: 'false',
            autocomplete: 'off',
            autocapitalize: 'none',
            oninput: (e) => {
              p.address = e.target.value.trim();
              const known = ownAccount(p.address) || (!p.name && knownNames[p.address]);
              if (known) {
                p.name = known;
                e.target.parentNode.firstChild.value = p.name;
              }
              clear();
            },
          }),
          Object.entries(knownNames),
        ),
      ),
      canScan() &&
        h(
          'div',
          { class: 'buttons' },
          h(
            'button',
            {
              type: 'button',
              class: 'small',
              onclick: () =>
                mine.scanAddress((address) => {
                  const typed = p.address ? '' : p.name; // a name that belonged to another address does not stay
                  p.address = address;
                  p.name = ownAccount(address) || knownNames[address] || typed;
                  draw();
                }),
            },
            icon('scan'),
            'Scan QR code',
          ),
        ),
    );
  }

  /** An own account keeps its name everywhere, or the same address would show under two names. */
  const ownAccount = (address) => status.addresses.find((a) => a.address === address)?.name;
  const knownNames = { ...book(), ...Object.fromEntries(status.addresses.map((a) => [a.address, a.name])) };

  const need = (ok, message) => {
    if (!ok) throw new Error(message);
  };

  const personOk = (p, label) => {
    // Nobody can sign for a contract, so its share would be locked for ever.
    need(!isSafe(p.address), `Choose a person as ${label}. This address belongs to a safe.`);
    if (mode === 'demo') return need(isAddress(p.address), `Choose ${label}.`);
    p.name = ownAccount(p.address) || p.name;
    need(p.name.trim(), `Enter a name for ${label}.`);
    need(isAddress(p.address), `Check the address of ${label}. It should start with o1.`);
  };
  /** An even share of the deposit for every period, rounded down, unless the person typed their own limit. */
  const share = () => {
    const total = parseMoney(d.deposit);
    if (!d.period) return null;
    const times = Math.floor(lockBlocks() / d.period);

    if (!total || times < 1) return null;

    const v = total / times;
    const unit = v >= 100 * NOID ? NOID : 10_000;

    return Math.floor(v / unit) * unit;
  };

  /** How long it is locked, in blocks. Zero until it is chosen. */
  const lockBlocks = () =>
    d.months === 'own' ? (d.until ? Math.max(0, daysUntil(d.until)) * DAY_BLOCKS : 0) : monthBlocks(d.months);

  const ownPeriod = () => (/^\d{1,5}$/.test(d.days.trim()) ? Number(d.days) * DAY_BLOCKS : 0);

  const limitNow = () => (d.limit.trim() ? parseMoney(d.limit) : share());

  /** What is paid in at once: everything if the wallet has it, unless somebody types something else. */
  const payNow = () => {
    const goal = parseMoney(d.deposit) ?? 0;
    if (d.now === null) return goal < status.balance ? goal : 0;
    return d.now.trim() ? parseMoney(d.now) : 0;
  };

  /** The person who can take money out, as a sentence starts with them. */
  const taker = () => d.spender.name.trim() || 'The recipient';

  const title = () => d.name.trim() || 'New safe';

  function collect() {
    const signers = d.guards ? d.signers : [];
    const rest = d.rest === 'them' ? d.spender : d.recovery;
    const names = {};
    const limit = limitNow();
    const goal = parseMoney(d.deposit);

    // “Account 1” means nothing to the others, who have an Account 1 of their own.
    for (const p of [d.spender, rest, ...signers])
      if (p.name && !(ownAccount(p.address) && /^Account \d+$/.test(p.name))) names[p.address] ??= p.name;
    return validateRecord({
      name: title(),
      network: mode,
      names,
      states: [],
      goal: payNow() < goal ? goal : undefined,
      terms: {
        beneficiary: d.spender.address,
        signers: signers.map((s) => s.address),
        recovery: rest.address,
        start: status.height,
        period: d.period,
        endHeight: status.height + lockBlocks(),
        limit,
        maxFee: MAX_FEE,
        maxRequest: !d.guards ? limit : d.cap.trim() ? parseMoney(d.cap) : NO_CAP,
        rules: RULES,
      },
    });
  }

  const pick = (group, on, title_, note, choose_) =>
    h(
      'label',
      { class: 'pick' },
      h('input', {
        type: 'radio',
        name: group,
        checked: on,
        onchange: () => {
          choose_();
          draw();
        },
      }),
      h('span', {}, h('strong', {}, title_), h('small', {}, note)),
    );
  const auto = () => (share() ? money(share()).replace(/,/g, '') : '');

  /* The limit follows from the three answers above it. It can still be typed over. */
  const worth = h('span');
  const gauge = h('span');
  const lasts = h('small');
  const limitBox = h('input', {
    inputmode: 'decimal',
    'aria-label': 'Spending limit',
    onclick: (e) => !d.limit.trim() && e.target.select(),
    oninput: (e) => {
      d.limit = e.target.value;
      showPlan();
    },
  });
  const cap = text('cap', { inputmode: 'decimal', placeholder: 'No maximum' });
  const limitWorth = worthOf(limitBox, () => limitNow());
  const plan = h(
    'div',
    { class: 'plan' },
    gauge,
    h('label', {}, 'Spending limit', h('span', { class: 'suffix' }, limitBox, 'NOID'), limitWorth, lasts),
  );

  function showPlan() {
    clear();
    worth.textContent = usdText(parseMoney(d.deposit) ?? undefined) || '';
    if (!d.limit.trim()) limitBox.value = auto();
    limitWorth.show();
    const [deposit, limit, total] = [parseMoney(d.deposit), limitNow(), lockBlocks()];
    plan.hidden = !(deposit && d.period && total);
    if (plan.hidden) return;

    const time = limit ? Math.floor(deposit / limit) * d.period : 0;
    const enough = time > total - d.period;
    gauge.replaceChildren(ring(enough ? 1 : time / total, icon('clock')));
    lasts.textContent = !limit
      ? ''
      : time < d.period
        ? `${periodText(d.period)}, more than you lock`
        : `${periodText(d.period)}, lasts ${span(enough ? total : time)}`;
  }

  const STEPS = [
    [
      'How much?',
      () => {
        showPlan();
        return [
          h(
            'label',
            { class: 'lock-amount' },
            h(
              'span',
              { class: 'suffix' },
              h('input', {
                value: d.deposit,
                inputmode: 'decimal',
                placeholder: '0',
                'aria-label': 'Amount',
                autocomplete: 'off',
                oninput: (e) => {
                  d.deposit = e.target.value;
                  showPlan();
                },
              }),
              'NOID',
            ),
            h('small', { class: 'limit-foot' }, worth, h('span', {}, `Balance ${mine.haveText()}`)),
          ),
          choices('Lock for', 'months', [...LENGTHS, ['own', 'Custom']], d.months, (v) => {
            const redraw = d.months === 'own' || v === 'own';
            d.months = v;
            if (redraw) draw();
            else showPlan();
          }),
          d.months === 'own' &&
            dateField({
              label: 'End date',
              value: d.until,
              min: dayFrom(SHORTEST),
              max: dayFrom(longest()),
              pick: (day) => {
                d.until = day;
                showPlan();
              },
            }),
          choices(
            'Spend every',
            'reset',
            [
              ...PERIODS.map(([name, blocks]) => [
                blocks,
                name.replace(/^d/, 'D').replace(/^w/, 'W').replace(/^y/, 'Y'),
              ]),
              ['own', 'Custom'],
            ],
            d.reset,
            (v) => {
              const redraw = d.reset === 'own' || v === 'own';
              d.reset = v;
              d.period = v === 'own' ? ownPeriod() : Number(v);
              if (redraw) draw();
              else showPlan();
            },
          ),
          d.reset === 'own' &&
            h(
              'span',
              { class: 'suffix' },
              h('input', {
                value: d.days,
                inputmode: 'numeric',
                placeholder: '14',
                'aria-label': 'Spend every, in days',
                oninput: (e) => {
                  d.days = e.target.value;
                  d.period = ownPeriod();
                  showPlan();
                },
              }),
              'days',
            ),
          plan,
        ];
      },
      () => {
        const limit = limitNow();
        const deposit = parseMoney(d.deposit);

        need(deposit, 'Enter an amount.');
        need(d.months, 'Choose how long to lock it.');
        need(d.months !== 'own' || d.until, 'Select an end date.');
        need(lockBlocks() >= SHORTEST * DAY_BLOCKS, 'Select a later end date.');
        need(d.reset, 'Choose how often to spend.');
        need(d.period, 'Enter a whole number of days.');
        need(d.period < lockBlocks(), 'Spend more often, or lock it for longer.');
        need(limit, 'Enter a spending limit, for example 10.');
        need(limit > MAX_FEE, `The limit must be more than the network fee of ${noid(MAX_FEE)}.`);
        need(deposit > limit, 'The amount must be more than one limit.');
      },
    ],
    [
      'Who can spend it?',
      () => [
        h('label', {}, 'Safe name', text('name', { maxlength: 40, placeholder: 'Name' })),
        who(d.spender, 'Recipient'),
      ],
      () => {
        need(d.name.trim(), 'Enter a safe name.');
        personOk(d.spender, 'the recipient');
      },
    ],
    [
      'Who approves larger amounts?',
      () => [
        pick('guards', d.guards === true, 'Guardians', 'Every guardian must approve.', () => {
          d.guards = true;
        }),
        pick('guards', d.guards === false, 'Nobody', 'Nothing above the limit.', () => {
          d.guards = false;
        }),
        d.guards && [
          d.signers.map((s, i) =>
            h(
              'div',
              { class: 'signer' },
              who(s, `Guardian ${i + 1}`),
              d.signers.length > 1 &&
                iconButton('trash', `Remove guardian ${i + 1}`, () => {
                  d.signers.splice(i, 1);
                  draw();
                }),
            ),
          ),
          d.signers.length < 5 &&
            h(
              'div',
              {},
              h(
                'button',
                {
                  type: 'button',
                  class: 'small',
                  onclick: () => {
                    d.signers.push(blank());
                    draw();
                  },
                },
                icon('plus'),
                'Add guardian',
              ),
            ),
        ],
        d.guards !== null &&
          h(
            'details',
            { class: 'more-options', open: d.rest !== 'them' || !!d.cap.trim() },
            h('summary', {}, 'Advanced'),
            d.guards &&
              h('label', {}, 'Maximum per transaction', h('span', { class: 'suffix' }, cap, 'NOID'), worthOf(cap)),
            h('h3', {}, 'Remaining funds go to'),
            pick('rest', d.rest === 'them', taker(), 'At the end date', () => {
              d.rest = 'them';
            }),
            pick('rest', d.rest !== 'them', 'Someone else', 'Another address', () => {
              d.rest = 'other';
            }),
            d.rest !== 'them' && who(d.recovery, 'Remaining funds recipient'),
          ),
      ],
      () => {
        need(d.guards !== null, 'Choose an option.');
        if (d.guards) {
          d.signers.forEach((s, i) => personOk(s, `guardian ${i + 1}`));
          const all = d.signers.map((s) => s.address);
          need(new Set(all).size === all.length, 'Each guardian must be a different person.');
          need(!all.includes(d.spender.address), 'The recipient cannot be a guardian too.');
          need(!d.cap.trim() || parseMoney(d.cap), 'Enter the largest amount as a number, or leave it empty.');
        }
        if (d.rest !== 'them') personOk(d.recovery, 'the person who gets the rest');
        collect();
      },
    ],
    [
      'Review',
      () => {
        const r = collect();
        const t = r.terms;
        const member = (a, role) =>
          h(
            'div',
            { class: 'line' },
            h(
              'span',
              { class: 'person' },
              avatar(a, 36),
              h('span', {}, h('strong', {}, nameOf(a, r)), h('small', { class: 'mono wrap' }, a)),
            ),
            h('span', { class: 'tag' }, role),
          );

        return [
          lockedSum(r, parseMoney(d.deposit)),
          nowField(leastDeposit(t)),
          h(
            'div',
            {},
            member(t.beneficiary, 'Recipient'),
            t.signers.map((s) => member(s, 'Guardian')),
            t.recovery !== t.beneficiary && member(t.recovery, 'Remaining funds'),
          ),
          rows([
            ['Safe name', r.name],
            ['Above the limit', t.signers.length ? 'Every guardian approves' : 'Not allowed'],
            t.signers.length > 0 && t.maxRequest !== NO_CAP && ['Maximum per transaction', both(t.maxRequest, 6)],
            t.recovery === t.beneficiary && ['Remaining funds go to', nameOf(t.recovery, r)],
          ]),
          h(
            'p',
            { class: 'notice' },
            icon('lock'),
            status.addresses.some((a) => a.address === t.beneficiary)
              ? 'Cannot be changed until the end date.'
              : 'You cannot take this money back.',
          ),
        ];
      },
      () => {
        const goal = parseMoney(d.deposit);
        const now = payNow();
        const least = leastDeposit(collect().terms);
        need(now !== null, 'Enter the deposit as a number, or leave it empty.');
        need(now <= goal, `The safe is for ${noid(goal, 6)}. Deposit that much or less.`);
        if (now && now < goal) {
          need(now >= least, `Deposit at least ${noid(least, 6)}, or nothing for now.`);
          need(goal - now >= least, `Deposit all of it, or leave at least ${noid(least, 6)} for later.`);
        }
        need(
          !now || now < status.balance,
          status.total > status.balance
            ? `Only ${noid(status.balance)} is free until your last payment is confirmed. Try again in a minute.`
            : `This wallet has ${noid(status.balance)}. Deposit less, or leave it empty.`,
        );
      },
    ],
  ];

  function nowField(least) {
    const input = h('input', {
      inputmode: 'decimal',
      placeholder: '0',
      autocomplete: 'off',
      value: d.now ?? (payNow() ? money(payNow(), 6).replace(/,/g, '') : ''),
      oninput: (e) => {
        d.now = e.target.value;
        clear();
        about();
      },
    });
    const note = h('small', { class: 'hint' });
    const about = () => {
      const now = payNow();
      note.textContent =
        now === parseMoney(d.deposit)
          ? `Balance ${mine.haveText()}`
          : `Rest later, at least ${noid(least, 6)} each time.`;
    };
    about();
    return h('label', {}, 'Deposit now', h('span', { class: 'suffix' }, input, 'NOID'), worthOf(input), note);
  }

  function clear() {
    problem.textContent = '';
  }

  function draw() {
    clear();

    const [heading, body, check] = STEPS[d.step - 1];
    const sender = status.active;
    const last = d.step === 4;

    main.replaceChildren(
      h('div', { class: 'step-head' }, stepRing(d.step, STEPS.length), h('h2', {}, heading)),
      h('div', { class: 'step-body stack' }, body(), problem),
      h(
        'div',
        { class: 'step-foot' },
        d.step === 1
          ? h('a', { class: 'button', href: '/' }, 'Cancel')
          : button('Back', () => {
              d.step--;
              draw();
            }),
        action(
          last ? 'Create safe' : 'Next',
          async () => {
            check();
            if (d.step === 3) await ready(); // the password is asked for before the last look, not after
            if (d.step >= 3) {
              // The end date counts from the current block, and this page may have been open for days.
              const turn = ticket;
              const now = await net.status();
              if (turn !== ticket || d.step !== (last ? 4 : 3)) return; // the person went back or left meanwhile
              status = now;
              const moved = last && Math.abs(status.height - d.height) > DAY_BLOCKS / 4; // the day that is shown stays the same
              if (d.step === 3 || moved) d.height = status.height;
              if (moved) {
                draw();
                throw new Error('The end date has changed. Review it again.');
              }
            }
            if (!last) {
              d.step++;
              return draw();
            }

            const record = collect();
            const deposit = payNow();

            store.save(record); // saved first, so the rules are never lost if the answer is
            const paid = deposit ? await net.fund(buildSafe(record.terms).definition, deposit) : null;
            saveNew(record, deposit, sender, paid);
            const all = parseMoney(d.deposit);
            delete drafts.create;
            frame(lockedPage(record, all, deposit));
          },
          { kind: 'primary', problem, busy: last ? 'Creating…' : 'Checking…' },
        ),
      ),
    );
  }

  draw();
  frame(h('div', { class: 'stack focus' }, h('h1', {}, 'Create safe'), main));
}

/* ---------- what the money is worth ---------- */
/** Until somebody chooses, it is the currency of their country. Whoever had switched values off, when that was possible, sees NOID. */
const unitNow = () => store.read('unit', store.read('dollars', true) ? homeCurrency() : 'NOID');

function priceNote() {
  const p = store.read('price', null);
  if (!p) return 'No price could be reached yet. NoidSafe keeps trying.';
  const day = rateDay();
  return [
    `${rateText()}, CoinGecko, ${moment(p.at)}.`,
    day && `Exchange rate of ${new Date(day).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** The last price. The example on the front page always has one, if need be that of 27 December 2026. */
const lastPrice = () => {
  const p = store.read('price', null);
  return isFront(location) ? { usd: 0.133, ...p, at: Date.now() } : p;
};

let askedDirectly = 0;
let pricedAt = 0;
async function followPrice() {
  setUnit(unitNow()); // it may have been changed in another tab
  setPrice(lastPrice());
  if (Date.now() - pricedAt < 4.5 * 60_000) return; // the server asks for a new one every five minutes
  let p = await gateway('price').catch(() => null);
  if (p) pricedAt = Date.now();
  // The price website often refuses servers, because many of them share an address. Then this device asks it.
  if (!nodeStatus && Date.now() - (p?.at ?? 0) > 15 * 60_000 && Date.now() - askedDirectly > 5 * 60_000) {
    askedDirectly = Date.now();
    p = (await askPrice()) ?? p;
  }
  if (p && p.at >= (store.read('price', null)?.at ?? 0)) {
    store.write('price', p);
    setPrice(lastPrice());
  }
}

setInterval(followPrice, 60_000); // the app or server behind it asks the price website far less often
followPrice();

/* ---------- start ---------- */
if (desktop && !mac) windowFrame(nodeStatus); // a Mac draws its own
followLinks();
window.addEventListener('moved', () => {
  if ($('dialog').open) closeDialog();
  route(true).then(() => {
    $('main').focus({ preventScroll: true });
    scrollTo(0, 0);
    $('shell').scrollTop = 0;
  });
});
$('dialog').addEventListener('click', (e) => {
  if (e.target === $('dialog')) closeDialog();
});
$('dialog').addEventListener('close', () => behind && follow()); // a payment got further while the window was open

/** The wallet and the height of the chain. Without a wallet only the height is asked, and only when there are safes to watch. */
async function walletStatus() {
  if (!guest()) return recent('status', () => net.status());
  return store.list(mode).length ? { ...NOBODY, height: await recent('height', () => net.height()) } : NOBODY;
}

/** Is there a payment that still has to reach the network, or a block? */
const onTheWay = () => {
  if (mode !== 'node' || !mine.exists()) return false;
  const { pending, incoming } = mine.book.read();
  return pending.length > 0 || (incoming ?? []).some((p) => !['done', 'failed'].includes(p.status));
};

/** Changes when a payment gets further. */
const paymentKey = () => {
  const { pending, incoming } = mine.book.read();
  return JSON.stringify([...pending.map((p) => [p.txid, p.taken]), ...(incoming ?? []).map((p) => [p.txid, p.status])]);
};

/** Sends what was signed without internet, and looks what became of it, behind whatever is on the screen. That needs no key. */
let settling = false;
async function settle() {
  if (settling || !onTheWay()) return;
  settling = true;
  const before = paymentKey();
  await net.rpc('walletGetBalance').catch(() => {});
  settling = false;
  if (mine.exists() && guest()) {
    const { purse, ...rest } = mine.book.read(); // a locked wallet remembers no coins
    mine.book.write(rest);
  }
  if (paymentKey() !== before) behind = true;
}

/** Somebody is in the middle of something that a new drawing of the page would take away. */
const busyHere = () =>
  $('dialog').open ||
  $('unlock').open ||
  secretShown() ||
  !!document.activeElement?.matches('input, textarea') ||
  typedHere();

/** The same as `follow` for pages that are left alone. Once somebody answers, the line above the page goes. */
async function recover() {
  await settle();
  const turn = ticket;
  const s = await walletStatus().catch(() => null);
  if (!s || turn !== ticket || !stale) return;
  status = s;
  behind = true;
  setStale(null);
  if (parts()[0] === 'wallet' && !busyHere()) route(true);
}

async function follow() {
  if (isFront(location)) return;
  // Follow the real network, but never redraw while someone is typing, reading a menu or reviewing.
  const [page, , tab = 'home'] = parts();
  const id = inSafePage();

  if (
    mode !== 'node' ||
    document.hidden ||
    !status ||
    ['new', 'wallet', 'welcome', 'restore', 'start', 'help', 'privacy', 'get'].includes(page) ||
    $('dialog').open ||
    $('unlock').open ||
    $('main').querySelector('button.busy') || // it goes on by itself, so it must stay
    document.querySelector('details.menu[open]') ||
    secretShown()
  )
    return stale ? recover() : settle(); // the 24 words stay until the person leaves them, and so does the code of a payment
  if (guest()) await settle(); // locked, but what was signed before still goes out
  const turn = ticket;
  reuse = 0;
  try {
    const s = await walletStatus();
    const record = id ? store.get(mode, id) : null;
    const position = record ? await look(record, s.height) : null;

    if (turn !== ticket || $('dialog').open || secretShown()) return;
    const waited = tab === 'send' && view && !view.coins.length && position?.coins.length > 0; // the Send page was waiting for this
    const wasStale = stale;
    const changed = stale || behind || viewKey(position, s) !== viewKey(view, status);
    status = s;
    safe = record;
    view = position;
    stale = null;
    remember();
    if (wasStale) setStale(null);
    if (waited) return drawSafe(tab);
    if (!TYPING.has(tab) && (changed || (id && tab === 'home'))) {
      behind = false;
      if (id) drawSafe(tab);
      else if (page === 'todo') {
        if (todoKey() !== todoShown) frame(todoPage());
      } else if (WALLET_PAGES[page]) frame(WALLET_PAGES[page]());
      else {
        const list = await accountsPage();
        if (turn === ticket) frame(list);
      }
    }
  } catch (e) {
    if (e.offline && !stale && turn === ticket && !TYPING.has(tab)) route();
  }
}

const typedHere = () =>
  [...$('main').querySelectorAll('input, textarea')].some((x) => !/^(checkbox|radio)$/.test(x.type) && x.value);

/** Somebody pulled the page down. What they have typed stays. */
async function refresh() {
  if (isFront(location)) return location.reload();
  await Promise.all([followPrice(), typedHere() ? follow() : route()]);
}

/** Not over a question, and not where words, a password or a new safe are being filled in. */
const refreshable = () =>
  !document.querySelector('dialog[open], details.menu[open], main button .spinner') &&
  !secretShown() &&
  !['new', 'start', 'restore'].includes(parts()[0]);

/** What there is to announce now, by safe. Texts carry no amounts, because others may see the screen. */
async function news() {
  if (mode !== 'node' || guest()) return null;
  const height = await net.height();
  const found = mine.lists.waiting().map((r) => ({
    id: r.id,
    kind: 'found',
    title: 'New safe found',
    text: 'Your address was added to a safe.',
    path: '/todo',
  }));
  const all = { found };

  for (const r of store.list('node')) {
    const v = await look(r, height).catch(() => null);
    if (mode !== 'node' || guest()) return null; // somebody left while this was looking
    const list = v && [];
    all[r.id] = list;
    if (!v) continue;
    for (const t of v.queue)
      if (height < r.terms.endHeight && mine.book.read().accounts.some((a) => a.address === t.coin.signer))
        list.push({
          id: `approval:${t.coin.slot}/${t.coin.creationId}`,
          kind: 'approval',
          title: 'Approval needed',
          text: `A transaction in “${r.name}” needs your approval.`,
          path: `/${at(r.id, 'queue')}`,
        });
    for (const t of v.history)
      if (t.status === 'done' && t.kind !== 'deposit')
        list.push({
          id: `done:${t.txid}`,
          kind: 'done',
          title: 'Transaction completed',
          text: `In “${r.name}”.`,
          path: `/${at(r.id, 'history')}`,
        });
  }
  return all;
}

const alerts = browserAlerts({
  store,
  installed,
  look: news,
  open: (path) => {
    // Never away from a recovery phrase or a form that is being filled in.
    if (secretShown() || $('dialog').open || $('unlock').open || ['new', 'start', 'restore'].includes(parts()[0]))
      return;
    if (/^\/(todo|safe\/[^/]+\/(queue|history))$/.test(path)) openPage(path);
  },
});

pullToRefresh(refreshable, refresh);

// Look often while something is being confirmed, and otherwise as often as there are new blocks, which is every half a minute.
let beat = 0;
let tries = 0;
let nextTry = 0;
let retrying = false;
/** Tries again by itself while the page says there is no connection. One try at a time, because one can take long. */
async function retry() {
  if (retrying || document.hidden || $('dialog').open || $('unlock').open) return;
  retrying = true;
  // Slower each time, and not all devices at once, or a server that comes back would be overrun.
  nextTry = Date.now() + Math.min(45_000, 6000 * 1.5 ** tries++) * (0.7 + Math.random() * 0.6);
  await route().catch(() => {});
  retrying = false;
}
/** Says it on the page as soon as it is known that no server answers, or that the phone takes over. */
let outage = 'false false';
function tellOutage() {
  const now = `${allDown()} ${steppedIn()}`;
  if (now === outage) return;
  outage = now;
  const waits = $('main').querySelector('.connecting');
  if (waits) {
    delete waits.dataset.at;
    offline();
  } else if (stale) setStale(stale);
}
setInterval(() => {
  tellOutage();
  if ($('main').querySelector('.connecting')) return Date.now() >= nextTry ? retry() : undefined;
  tries = 0;
  const moving = (safe && confirming()) || (!away() && onTheWay());
  if (++beat % (moving ? 2 : 10) === 0) follow();
}, 3000);
// The line above the page follows the internet at once, not with the next question.
window.addEventListener('offline', () => {
  if (mode === 'node' && status) setStale({ at: store.read('last.node', null)?.at, offline: true });
});
window.addEventListener('online', () => {
  tries = nextTry = 0;
  if (stale) setStale({ ...stale, offline: false });
});
window.addEventListener('online', followPrice);
for (const event of ['online', 'focus'])
  window.addEventListener(event, () => {
    // Coming back to the window must not clear the words or the password somebody is typing or writing down.
    const typing = ['start', 'restore'].includes(parts()[0]) && $('shell').querySelector('input, textarea');
    if (secretShown() || typing) return;
    if (status || !navigator.onLine) follow();
    else route();
  });
if (!installed && isSecureContext) navigator.serviceWorker?.register('/sw.js').catch(() => {}); // the installed apps already carry their files
route()
  .then(() => guest() && settle())
  .catch((e) =>
    frame(
      h(
        'div',
        { class: 'stack connecting' },
        h('h1', {}, 'This could not be loaded'),
        h('p', { class: 'bad' }, explain(e)),
        action('Try again', () => location.reload()),
      ),
    ),
  );
globalThis.noidSafeStarted = true; // from here on the pages tell about their own troubles, see boot.js
dispatchEvent(new Event('noidsafe-started'));

/** What was opened outside never takes a window or secret words away. It waits until they are gone. */
const inTheWay = () => secretShown() || $('dialog').open || $('unlock').open;
function whenFree(run, ready = () => true) {
  if (inTheWay() || !ready()) return void setTimeout(whenFree, 500, run, ready);
  run();
}

const openLink = () => {
  if (!waitingLink()) return;
  history.pushState(null, '', '/open');
  route();
};
onLink((text) => {
  keepLink(readLink(text), true);
  if (inTheWay()) toast('The link opens when you are done here.');
  setTimeout(whenFree, 0, openLink); // after a change of page that is still on its way, because that closes every window
});
// One from before the app was closed. Without a wallet the first page says that it waits.
if (parts()[0] !== 'open' && waitingLink()?.here && !guest()) setTimeout(whenFree, 0, openLink);

// Last, once the page is there: a payment file that was opened with the Android app.
onHanded((bytes) => {
  const ready = () => mode === 'node' && mine.exists();
  if (!ready()) toast('Add or unlock your wallet first. The payment waits for it.');
  else if (inTheWay()) toast('The payment opens when you are done here.');
  whenFree(() => mine.takePayment(bytes), ready);
});
