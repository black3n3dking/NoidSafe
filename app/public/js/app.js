import { demoTransport } from './demo.js';
import { Network } from './network.js';
import { walletTransport } from './wallet.js';
import { myWallet } from './mywallet.js';
import {
  alone,
  copyText,
  desktop,
  askLists,
  checkHeight,
  gateway,
  hideFromScreenshots,
  installed,
  nodeStatus,
  nodeSwitch,
  prove,
  server,
  setDark,
  shareText,
  signer,
} from './platform.js';
import { getPage } from './get.js';
import { helpPage } from './help.js';
import { buildTransactions } from './history.js';
import { Store, readSafe, settled, readShareCode, shareCode, validateRecord } from './store.js';
import { BLOCK_SECONDS, DAY_BLOCKS, NOID, NO_CAP, buildSafe, withState } from './safe.js';
import { contractAddress } from './contract.js';
import { windowFrame } from './frame.js';
import { findSafe } from './find.js';
import { isSafesBackup } from './keys.js';
import { isAddress } from './address.js';
import {
  $,
  PERIODS,
  action,
  amount,
  avatar,
  both,
  button,
  card,
  closeDialog,
  copyButton,
  dial,
  empty,
  explain,
  h,
  icon,
  iconButton,
  logo,
  menu,
  money,
  noid,
  openDialog,
  parseMoney,
  periodText,
  rows,
  setPrice,
  short,
  span,
  toast,
  usd,
  usdText,
} from './ui.js';

const store = new Store(localStorage, () => mine?.lists.soon());

const demoRpc = demoTransport(
  () => store.read('demo', null),
  (s) => store.write('demo', s),
);

const MAX_FEE = NOID / 10;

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
    practice: () => setMode('demo'),
    status: () => status,
    net: () => net,
    demo: () => mode === 'demo',
    route: () => route(),
    ensureOpen: () => ready(),
    nameOf: (a) => nameOf(a),
    nameNote: (a) => nameNote(a),
    dayText: (x) => dayText(x),
    isSafe: (a) =>
      store
        .list('node')
        .some((r) =>
          [
            r.id,
            ...buildSafe(r.terms).gates.map((g) => g.address),
            ...r.states.map((s) => contractAddress(withState(buildSafe(r.terms).definition, s))),
          ].includes(a),
        ),
  },
});
const networks = {
  demo: new Network(demoRpc),
  node: new Network(walletTransport({ gateway, prove, signer, book: mine.book, unlock: mine.unlock }), { checkHeight }),
};

let net = networks[mode];
/** Ask for the password while the person is still deciding, so sending itself is quick. */
const ready = () => (mode === 'node' ? mine.ensureOpen() : null);
let status = null;
let safe = null;
let view = null; // wallet, open safe, and its live position
let stale = null; // when the numbers on screen were saved, if they are not live
let ticket = 0; // ignores results from a screen the person has already left
let drafts = {};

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
          document.documentElement.dataset.theme = id;
          setDark(id === 'dark');
        },
      }),
      label,
    );

  return setting('Theme', pick('light', 'Light'), pick('dark', 'Dark'));
};

const theme = () => store.read('theme', 'light');
document.documentElement.dataset.theme = theme();
setDark(theme() === 'dark');
const parts = () => location.hash.replace(/^#\//, '').split('/');

const go = (path) => {
  if (location.hash === `#/${path}`) return route();
  location.hash = `#/${path}`;
};

const link = (tab) => `#/safe/${safe.id}/${tab}`;

/* ---------- people ---------- */
const book = () => store.read(`book.${mode}`, {});

function nameOf(address, record = safe) {
  return (
    book()[address] ||
    store.read('safes', []).find((r) => r.id === address)?.name ||
    record?.names[address] ||
    (!record && store.list(mode).find((r) => r.names[address])?.names[address]) ||
    status?.addresses.find((a) => a.address === address)?.name ||
    short(address)
  );
}

/** Did the person on this device choose this name themselves? Names inside somebody else's safe code are only what that person claims. */
const vouched = (address) =>
  mode === 'demo' ||
  !!book()[address] ||
  !!status?.addresses.some((a) => a.address === address) ||
  store.list(mode).some((r) => r.names[address] && store.read(`funding.${mode}.${r.id}`, null));
const nameNote = (address) =>
  vouched(address)
    ? null
    : h(
        'p',
        { class: 'notice warn' },
        icon('help'),
        nameOf(address) === short(address)
          ? 'This address is not in your contacts. Compare it with the one they gave you.'
          : h(
              'span',
              {},
              'The name ',
              h('strong', {}, nameOf(address)),
              ' comes from a safe code, not from you. Check the address with them before you send.',
            ),
      );
const person = (address, sub, record) =>
  h(
    'span',
    { class: 'person' },
    avatar(address),
    h('span', {}, h('strong', {}, nameOf(address, record)), h('small', {}, sub ?? short(address))),
  );

const isBeneficiary = () => status.active === safe.terms.beneficiary;
const ended = () => status.height + 1 >= safe.terms.endHeight;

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

const monthText = (height) => dateAt(height).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const timeText = (height) => dateAt(height).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/* ---------- frame ---------- */
const NAV = [
  ['home', 'overview', 'Home'],
  ['queue', 'swap', 'Activity'],
  ['book', 'book', 'People'],
  ['settings', 'settings', 'Settings'],
];

const GROUP = { history: 'queue', data: 'settings' };

function sidebar(tab) {
  const current = GROUP[tab] ?? tab;

  const item = ([id, pic, label]) =>
    h(
      'a',
      { href: link(id), 'aria-current': current === id ? 'page' : null },
      icon(pic),
      label,
      id === 'queue' && view?.queue.length > 0 && h('span', { class: 'count' }, view.queue.length),
    );

  return h(
    'aside',
    { id: 'sidebar' },
    h('div', { class: 'side-top' }, h('a', { class: 'home', href: '#/' }, logo(28), 'NoidSafe')),
    isBeneficiary()
      ? h('button', { type: 'button', class: 'primary wide', onclick: startTransaction }, icon('out'), 'Send')
      : h('a', { class: 'button primary wide', href: link('data') }, icon('share'), 'Share'),
    h('nav', { 'aria-label': 'Safe' }, NAV.map(item), item(['planner', 'plan', 'Planner'])),
    h(
      'nav',
      { class: 'side-foot', 'aria-label': 'Help' },
      !installed && h('a', { href: '#/get' }, icon('in'), 'Get the app'),
      h('a', { href: '#/help' }, icon('help'), 'Help'),
    ),
  );
}

function bottomBar(tab) {
  const current = GROUP[tab] ?? tab;

  const item = ([id, pic, label]) =>
    h(
      'a',
      { href: link(id), 'aria-current': current === id ? 'page' : null },
      h(
        'span',
        {},
        icon(pic),
        id === 'queue' && view?.queue.length > 0 && h('span', { class: 'count' }, view.queue.length),
      ),
      label,
    );

  return h(
    'nav',
    { class: 'bottom', 'aria-label': 'Safe' },
    NAV.slice(0, 2).map(item),
    isBeneficiary()
      ? h('button', { type: 'button', class: 'primary', 'aria-label': 'Send', onclick: startTransaction }, icon('out'))
      : h(
          'button',
          { type: 'button', class: 'primary', 'aria-label': 'Share', onclick: () => go(`safe/${safe.id}/data`) },
          icon('share'),
        ),
    NAV.slice(2).map(item),
  );
}

function startTransaction() {
  if (ended())
    return openDialog(
      'This safe has ended',
      h('p', {}, `No new transactions are possible. ${nameOf(safe.terms.recovery)} can collect what is left.`),
      button('Close', closeDialog),
    );
  if (!isBeneficiary())
    return needPerson(
      safe.terms.beneficiary,
      'Send',
      `Only ${nameOf(safe.terms.beneficiary)} can spend from this safe. ${safe.terms.signers.length ? 'Guardians approve anything larger.' : ''}`,
    );
  go(`safe/${safe.id}/send`);
}

function topbar() {
  const mine = view?.queue.filter((t) => t.coin.signer === status?.active).length ?? 0;
  const demo = mode === 'demo';

  const wallet =
    status &&
    menu(
      [
        avatar(status.active, 26),
        h(
          'span',
          { class: 'two' },
          h('strong', {}, nameOf(status.active)),
          h('small', { class: 'num' }, noid(status.total ?? status.balance)),
        ),
      ],
      'Wallet',
      [
        h('p', { class: 'menu-note' }, demo ? 'Act as' : 'Your accounts'),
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
        h('hr'),
        demo
          ? [button('Skip 1 month', () => skip(DAY_BLOCKS * 30)), button('Use real NOID', () => setMode('node'))]
          : [
              h('a', { href: '#/wallet' }, icon('settings'), 'Wallet settings'),
              !installed && h('a', { href: '#/get' }, icon('in'), 'Get the app'),
              h('a', { href: '#/help' }, icon('help'), 'Help'),
              button('Practice money', () => setMode('demo')),
            ],
      ],
      'right wallet-menu',
    );

  return h(
    'div',
    { class: 'pill' },
    demo &&
      h(
        'button',
        {
          type: 'button',
          class: 'chip',
          title: 'Move the practice network forward one day',
          onclick: () => skip(DAY_BLOCKS),
        },
        icon('skip'),
        h('span', {}, 'Skip 1 day'),
      ),
    demo && h('span', { class: 'chip still hide-small' }, h('span', { class: 'net practice' }), 'Practice'),
    safe &&
      h(
        'a',
        { class: 'chip hide-small', href: link('queue'), 'aria-label': `${mine} waiting for you` },
        icon('bell'),
        mine > 0 && h('span', { class: 'count' }, mine),
      ),
    wallet,
  );
}

const guardTag = ({ signers: { length: n } }) =>
  h(
    'span',
    {
      class: 'tag',
      title: n ? `${n} guardian${n > 1 ? 's' : ''} approve larger amounts` : 'Nobody can approve more than the limit',
    },
    icon(n ? 'user' : 'lock'),
    n || 'Fixed',
  );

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
        view && !lost() && h('strong', { class: 'num hide-small' }, noid(view.total)),
      ],
      'Choose a safe',
      [
        store
          .list(mode)
          .map((r) =>
            h(
              'a',
              { href: `#/safe/${r.id}/home`, 'aria-current': r.id === safe.id ? 'true' : null },
              avatar(r.id, 28),
              h('span', { class: 'two' }, h('strong', {}, r.name), h('small', {}, short(r.id))),
            ),
          ),
        h('hr'),
        h('a', { href: '#/new' }, icon('plus'), 'Create safe'),
        button('Add a shared safe', importDialog),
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
  hideFromScreenshots(secretShown());
}

function draw(content) {
  if (mode === 'node' && !mine.exists())
    return $('shell').replaceChildren(h('main', { id: 'main', tabindex: '-1' }, content));

  const [page, , tab = 'home'] = parts();
  const inSafe = page === 'safe' && safe && status;

  const shell = $('shell');
  shell.className = inSafe ? 'with-side' : '';
  shell.replaceChildren(
    ...[
      inSafe && sidebar(tab),
      h(
        'div',
        { class: 'page' },
        h(
          'header',
          { class: 'top' },
          inSafe
            ? [h('a', { class: 'home only-small', href: '#/', 'aria-label': 'All safes' }, logo(32)), safePicker()]
            : h('a', { class: 'home', href: '#/' }, logo(32), 'NoidSafe'),
          status && topbar(),
        ),
        stale &&
          h(
            'p',
            { class: 'offline', role: 'status' },
            icon('clock'),
            `Offline. Showing what was saved ${moment(stale)}.`,
          ),
        h('main', { id: 'main', tabindex: '-1' }, content),
      ),
      inSafe && tab !== 'send' && bottomBar(tab),
    ].filter(Boolean),
  );
}

async function skip(blocks) {
  demoRpc.skip(blocks);
  await route();
  toast(`Moved forward ${span(blocks)}.`);
}

function setMode(next) {
  if (next === mode) return;
  mode = next;
  store.write('mode', mode);
  status = safe = view = stale = null;
  drafts = {};
  net = networks[mode];
  go('');
}

/* Screens open at once from what was last seen, then update when the network answers. Practice needs neither. */
const TYPING = new Set(['send', 'planner', 'book']);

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
    mode === 'node' && mine.book.read().pending.length,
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

  if (!last || last.status.active !== mine.book.read().accounts[mine.book.read().active]?.address || (record && !seen))
    return null;
  if (seen?.place === 'lost') seen.place = 'settling'; // only a fresh answer may say so
  return { at: last.at, status: last.status, record, view: seen && { ...seen, built: buildSafe(record.terms) } };
}

const inSafePage = () => {
  const [page, id] = parts();
  return page === 'safe' && !!store.get(mode, id) && id;
};

/** The live position, with what is still on its way. */
const look = async (record, height) =>
  settled(
    store,
    record,
    await readSafe(net, store, record, height),
    height,
    mode === 'node' ? mine.book.read() : undefined,
  );

async function route() {
  const turn = ++ticket;
  const [page, , tab = 'home'] = parts();
  const id = inSafePage();

  if (page === 'help') {
    safe = view = null;
    return frame(helpPage());
  }
  if (page === 'get' && !installed) {
    safe = view = null;
    return frame(getPage());
  }
  if (mode === 'node' && !mine.exists()) {
    status = safe = view = stale = null;
    return frame(page === 'start' ? mine.start() : page === 'restore' ? mine.restore() : mine.welcome());
  }
  if (page === 'restore') {
    safe = view = null;
    return frame(mine.restore());
  }

  const show = async () => {
    if (id) return drawSafe(tab);
    if (page === 'new') return createPage();
    if (page === 'todo') return frame(todoPage());
    if (page === 'wallet' && mode === 'node') return frame(walletPage());
    const list = await accountsPage();
    if (turn === ticket) frame(list);
  };

  const old = recall(id);
  let shown = null;
  if (old) {
    ({ status } = old);
    safe = old.record || null;
    view = old.view || null;
    stale = null;
    shown = viewKey(view, status);
    if (page !== 'new') await show();
    if (turn !== ticket) return;
  }
  try {
    const s = await net.status();
    const record = id ? store.get(mode, id) : null;
    const position = record ? await look(record, s.height) : null;

    if (turn !== ticket) return;
    const wasStale = stale;
    status = s;
    safe = record;
    view = position;
    stale = null;
    remember();
    if (
      shown !== null &&
      page !== 'new' &&
      !wasStale &&
      (TYPING.has(tab) || page === 'wallet' || (page === 'todo' && todoKey() === todoShown) || $('dialog').open) &&
      (viewKey(view, status) === shown ||
        document.activeElement?.matches('input, textarea, select') ||
        $('dialog').open)
    )
      return;
    await show();
  } catch (e) {
    if (turn !== ticket) return;
    if (old && e.offline) {
      stale = old.at;
      await show();
      return;
    }
    if (e.offline || !status) return offline(e);
    frame(
      h(
        'div',
        { class: 'narrow stack' },
        h('h1', {}, 'This could not be loaded'),
        h('p', { class: 'bad' }, explain(e)),
        action('Try again', route),
      ),
    );
  }
}

function drawSafe(tab) {
  const screens = {
    home: overview,
    queue: () => transactionsPage(true),
    history: () => transactionsPage(false),
    book: bookPage,
    settings: setupPage,
    data: dataPage,
    planner: plannerPage,
    send: sendPage,
  };

  frame((screens[tab] ?? overview)());
}

function offline(e) {
  status = safe = view = null;
  const text = h('p', { class: 'muted' }, explain(e));
  frame(
    h(
      'div',
      { class: 'small-page' },
      card(
        null,
        null,
        empty('clock', 'Not connected yet', text),
        h(
          'div',
          { class: 'buttons middle' },
          action('Try again', route, { kind: 'primary' }),
          button('Use practice money', () => setMode('demo')),
        ),
      ),
    ),
  );
  if (nodeStatus)
    nodeStatus()
      .then((n) => {
        text.textContent = n.synced ? 'Connecting…' : `The built-in node is getting ready. ${n.message}`;
      })
      .catch(() => {});
}

/** Settings that belong to the wallet rather than to one safe. */
function walletPage() {
  const address = h('input', {
    value: server.get(),
    placeholder: 'https://…',
    spellcheck: 'false',
    autocapitalize: 'none',
  });

  const problem = h('p', { class: 'bad', role: 'alert' });
  const node = h('p', { class: 'muted' }, 'Checking…');
  const toggle = h('div', { class: 'buttons' });

  if (nodeStatus)
    nodeStatus()
      .then((n) => {
        node.textContent = n.message;
        toggle.replaceChildren(
          action(n.on ? 'Switch off and restart' : 'Switch on and restart', () => nodeSwitch(!n.on)),
          ...(n.on
            ? [
                h(
                  'label',
                  { class: 'choice' },
                  h('input', {
                    type: 'checkbox',
                    checked: alone.get(),
                    onchange: (e) => alone.set(e.target.checked).catch((x) => toast(explain(x))),
                  }),
                  'Use only this node, nothing else',
                ),
              ]
            : []),
        );
      })
      .catch((e) => {
        node.textContent = explain(e);
      });
  return h(
    'div',
    { class: 'wide-narrow stack' },
    h('div', { class: 'title-row' }, h('h1', {}, 'Wallet settings'), h('a', { class: 'button', href: '#/' }, 'Done')),
    mine.settingsParts(setting),
    themeSetting(),
    setting(
      'US dollars',
      h(
        'label',
        { class: 'choice' },
        h('input', {
          type: 'checkbox',
          checked: store.read('dollars', true),
          onchange: (e) => {
            store.write('dollars', e.target.checked);
            followPrice();
          },
        }),
        'Show approximate dollar values',
      ),
      h('p', { class: 'hint' }, priceNote()),
    ),
    nodeStatus &&
      setting(
        'Built-in node',
        node,
        h(
          'p',
          { class: 'hint' },
          'NoidSafe works without our company or any website: this node talks to the Parano1d network directly. It uses about 2 GB of memory and 1 GB of disk space.',
        ),
        toggle,
      ),
    setting(
      desktop ? 'NoidSafe cloud' : 'Server',
      h(
        'p',
        { class: 'muted' },
        desktop
          ? 'The cloud keeps NoidSafe quick while your own node catches up, and remembers what others did while this computer was off. It is optional: if it is ever gone, your node does everything. It never sees your key.'
          : 'NoidSafe reads the blockchain through this server. It never sees your key and cannot move your money.',
      ),
      h('label', {}, 'Address', address),
      problem,
      h(
        'div',
        { class: 'buttons' },
        action(
          'Save',
          async () => {
            const v = address.value.trim().replace(/\/+$/, '');
            if (v && !/^https:\/\/[^/]+$|^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?$/.test(v))
              throw new Error('Enter an address that starts with https://');
            server.set(v === server.fixed ? '' : v);
            location.reload();
          },
          { problem },
        ),
      ),
    ),
  );
}

const tabs = (list, current) =>
  h(
    'nav',
    { class: 'tabs', 'aria-label': 'Sections' },
    list.map(([id, label]) => h('a', { href: link(id), 'aria-current': id === current ? 'page' : null }, label)),
  );

/* ---------- accounts ---------- */
/* ---------- what needs attention ----------
   The home page shows one line of fixed height, however much there is to do. Everything is explained and solved on its own page. */
function attention() {
  if (mode !== 'node' || !status) return [];
  const mineToo = (address) => status.addresses.some((a) => a.address === address);
  const list = [];

  for (const r of store.list(mode)) {
    if (status.height >= r.terms.endHeight) continue;
    const asked = (store.read(`last.${r.id}`, null)?.queue ?? []).filter((t) => mineToo(t.coin.signer)).length;

    if (asked)
      list.push({
        title: asked === 1 ? 'A payment needs your approval' : `${asked} payments need your approval`,
        text: `${r.name}: ${nameOf(r.terms.beneficiary, r)} asks for more than the limit.`,
        actions: () => h('a', { class: 'button primary', href: `#/safe/${r.id}/queue` }, 'Look at it'),
      });
    if (!store.read(`handed.${r.id}`, true) && !mineToo(r.terms.beneficiary)) list.push(handOver(r));
  }
  const named = mine.lists.waiting();
  if (named.length > 3)
    list.push({
      title: `${named.length} safes name you`,
      text: 'If you did not expect them, somebody may only want to bother you. You can put them all away at once.',
      actions: () =>
        button('None of them is mine', () => {
          named.forEach(mine.lists.decline);
          route();
        }),
    });
  for (const r of named)
    list.push({
      title: 'A safe names you',
      text: `Somebody made “${r.name}” with your address. Look at it before you add it to your list.`,
      actions: () => [
        button('Look at it', () => checkImport(r), 'primary'),
        button('Not mine', () => {
          mine.lists.decline(r);
          route();
        }),
      ],
    });
  return [...mine.tasks(), ...list];
}

function attentionLine() {
  const list = attention();
  const line = h('div', { id: 'attention' });

  if (list.length)
    line.append(
      h(
        'a',
        { class: 'attention', href: '#/todo' },
        icon('bell'),
        h('span', {}, list.length === 1 ? list[0].title : `${list.length} things need your attention`),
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
    { class: 'narrow stack' },
    h(
      'div',
      { class: 'title-row' },
      h('h1', {}, 'Needs your attention'),
      h('a', { class: 'button', href: '#/' }, 'Back'),
    ),
    list.length
      ? list.map(({ title, text, actions }) =>
          h(
            'section',
            { class: 'card stack' },
            h('h2', {}, title),
            h('p', { class: 'muted' }, text),
            h('div', { class: 'buttons' }, actions()),
          ),
        )
      : card(null, null, empty('check', 'Nothing to do. You are all set.')),
  );
}

async function accountsPage() {
  const list = store.list(mode);
  const demo = mode === 'demo';

  const people = Object.entries(book())
    .concat(list.flatMap((r) => Object.entries(r.names)))
    .filter(
      ([a], i, all) => isAddress(a) && vouched(a) && a !== status.active && all.findIndex((x) => x[0] === a) === i,
    );
  // Safes appear at once and fill in as they are read.
  const lines = list.map((r) => {
    const last = demo ? null : store.read(`last.${r.id}`, null);
    const total = h('strong', { class: 'num' }, last ? both(last.total) : '…');
    const wait = h('span');

    const mark = (v) => {
      const count = v.queue.filter((t) => t.coin.signer === status.active).length;
      if (v.place === 'lost') total.textContent = desktop ? 'Open to find it' : 'Needs its code';
      else if (v.place === 'failed') total.textContent = 'Not created';
      else if (v.place === 'arriving' && !v.total) total.textContent = 'On its way';
      else total.replaceChildren(both(v.total));
      wait.className = count ? 'tag warn' : '';
      wait.textContent = count ? `${count} to approve` : '';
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
    return h(
      'a',
      { class: 'line account', href: `#/safe/${r.id}/home` },
      h(
        'span',
        { class: 'person' },
        avatar(r.id, 40),
        h('span', {}, h('strong', {}, r.name), h('small', {}, `${noid(r.terms.limit)} ${periodText(r.terms.period)}`)),
      ),
      wait,
      guardTag(r.terms),
      total,
      icon('right'),
    );
  });

  return h(
    'div',
    { class: 'narrow stack' },
    attentionLine(),
    mine.walletCard(people),
    h(
      'div',
      { class: 'title-row' },
      h('h2', {}, 'Safes'),
      h(
        'div',
        { class: 'buttons' },
        button('Add', importDialog),
        h('a', { class: 'button', href: '#/new' }, icon('plus'), 'Create safe'),
      ),
    ),
    lines.length
      ? h('section', { class: 'card flush' }, lines)
      : card(
          null,
          null,
          empty(
            'wallet',
            'No safes yet',
            h(
              'p',
              { class: 'muted' },
              'Choose someone you love. They get a little at a time, even when you’re gone, and the rest stays protected.',
            ),
            demo && action('Try a sample safe', sampleSafe, { kind: 'primary', busy: 'Setting up…' }),
          ),
        ),
    !demo && mine.tokensCard(),
    !demo && mine.activityCard(),
  );
}

function saveNew(record, deposit, by, result) {
  store.save(record);
  const funding = [{ amount: deposit, height: status.height + 1, txid: result.txid, by }];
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
  const [parent, child, aunt, uncle, recovery] = status.addresses.map((a) => a.address);
  await net.rpc('walletSetActiveAddress', [0]);
  const names = Object.fromEntries(status.addresses.slice(1).map((a) => [a.address, a.name]));

  const record = validateRecord({
    name: 'Child’s future',
    network: 'demo',
    states: [],
    names,
    terms: {
      beneficiary: child,
      recovery,
      signers: [aunt, uncle],
      start: status.height,
      period: DAY_BLOCKS * 30,
      endHeight: status.height + monthBlocks(120),
      limit: 30 * NOID,
      maxFee: MAX_FEE,
      maxRequest: NO_CAP,
    },
  });

  if (store.get('demo', record.id)) return go(`safe/${record.id}/home`);
  saveNew(record, 3650 * NOID, parent, await net.fund(buildSafe(record.terms).definition, 3650 * NOID));
  await net.rpc('walletSetActiveAddress', [1]);
  go(`safe/${record.id}/home`);
}

function importDialog() {
  const box = h('textarea', { placeholder: 'noidsafe1:…', spellcheck: 'false' });
  const problem = h('p', { class: 'bad', role: 'alert' });

  openDialog(
    'Add a safe',
    [
      h(
        'label',
        {},
        'Safe code or your safes file',
        h(
          'span',
          { class: 'hint' },
          'A safe code comes from the person who created the safe. It holds the rules, never a key.',
        ),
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
              ? 'This is a practice safe. Switch the network to Practice first.'
              : 'This safe holds real NOID. Switch the network to Parano1d first.',
          );
        if (store.get(mode, r.id)) {
          store.merge(r);
          closeDialog();
          return go(`safe/${r.id}/home`);
        }
        checkImport(r);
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
    ? 'It is for you.'
    : t.signers.some((s) => me.includes(s))
      ? 'You are a guardian of this safe.'
      : me.includes(t.recovery)
        ? 'You get what is left at the end.'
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
    'Is this the right safe?',
    [
      h('p', { class: 'headline' }, r.name),
      role
        ? h('p', { class: 'notice good' }, icon('check'), role)
        : h(
            'p',
            { class: 'notice warn' },
            icon('help'),
            'Your wallet is not named in this safe. You can watch it, but you cannot take money from it. Never pay into a safe that somebody else sent you.',
          ),
      rows([
        ['Limit', `${noid(t.limit)} ${periodText(t.period)}`],
        ['Ends', monthText(t.endHeight)],
      ]),
      h(
        'div',
        {},
        who(t.beneficiary, 'It is for them'),
        t.signers.map((s) => who(s, 'Guardian')),
        t.recovery !== t.beneficiary && who(t.recovery, 'Gets the rest'),
      ),
    ],
    button('Cancel', closeDialog),
    button(
      'Add safe',
      () => {
        store.merge(r);
        closeDialog();
        go(`safe/${r.id}/home`);
      },
      'primary',
    ),
  );
}

/* What was just sent from this device, until the chain shows it. */
const mark = () => JSON.stringify([view.total, view.queue.length, view.history.length, view.queue.map((t) => t.stage)]);
const arriving = () => view?.place === 'arriving';

const confirming = () => {
  if (arriving()) return true;
  const s = mode === 'node' && store.read(`sent.${safe.id}`, null);
  return !!s && s.mark === mark() && status.height - s.height < 6;
};

const confirmingNote = () =>
  confirming() &&
  h(
    'p',
    { class: 'notice live' },
    icon('clock'),
    h(
      'span',
      {},
      h('strong', {}, arriving() ? 'Your money is on its way in. ' : 'Being confirmed. '),
      arriving()
        ? status.height > safe.terms.start + 8
          ? 'The network is busy, so this takes longer than usual. Your money is not lost.'
          : 'It can be used after the network’s next block, usually within a minute.'
        : 'This usually takes about a minute.',
    ),
  );

/* A safe always keeps a little money until it ends. So when none is found, this device has lost track of it: payments were made
   elsewhere and nobody kept a record. The Windows app then follows the safe's trail through the blockchain by itself. */
const searches = new Map();
const lost = () => view.place === 'lost';

function lookFor(record, bar, note) {
  if (searches.get(record.id)?.running) return;
  const s = { running: true, share: 0 };
  searches.set(record.id, s);

  const show = () => {
    bar.style.width = `${Math.max(2, s.share * 100)}%`;
    note.textContent = s.running
      ? `Looking through the blockchain, ${Math.floor(s.share * 100)}%. You can keep using NoidSafe.`
      : s.text;
  };

  (async () => {
    try {
      const state = await findSafe({
        gateway,
        signer,
        record,
        height: status.height,
        progress: (x) => {
          s.share = x;
          show();
        },
      });

      if (state) {
        store.addState(store.get('node', record.id) ?? record, state);
        toast(`${record.name} was found.`);
      }
      s.text = state
        ? 'Found.'
        : 'No money was found for these rules. If the safe was created moments ago, wait a minute and look again.';
    } catch (e) {
      s.text = explain(e);
    }
    s.running = false;
    show();
    if (safe?.id === record.id) route();
  })();
}

function lostCard() {
  if (!lost()) return null;
  if (!desktop)
    return h(
      'section',
      { class: 'card hand-over stack' },
      h('h2', {}, 'This safe moved on without this device'),
      h(
        'p',
        {},
        'The money is still protected. Ask someone in this safe to share its code again, or open it in NoidSafe for Windows, which can find it on the blockchain by itself.',
      ),
    );

  const bar = h('i', { style: 'width:0' });
  const note = h('p', { class: 'muted', role: 'status' });
  const s = searches.get(safe.id);
  const r = safe;

  const again = h(
    'div',
    { class: 'buttons' },
    button('Look again', () => {
      searches.delete(r.id);
      route();
    }),
  );
  const box = h(
    'section',
    { class: 'card hand-over stack' },
    h('h2', {}, 'Finding your safe'),
    h(
      'p',
      {},
      'Your money is safe. The safe was used somewhere else since this device last saw it, so NoidSafe is looking it up on the blockchain.',
    ),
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
    note.textContent = 'Looking through the blockchain…';
    bar.style.width = `${s.share * 100}%`;
    return box;
  }
  note.textContent = 'Waiting for the built-in node to catch up…';
  nodeStatus()
    .then((n) => {
      if (n.synced) lookFor(r, bar, note);
    })
    .catch(() => {});
  return box;
}

/** The payment into a new safe never made it into a block, so there is no safe and the money never left. */
function failedCard() {
  const r = safe;
  return h(
    'section',
    { class: 'card hand-over stack' },
    h('h2', {}, 'This safe was not created'),
    h('p', {}, 'The network did not accept the payment in time. Your money did not move and is still in your wallet.'),
    h(
      'div',
      { class: 'buttons' },
      h('a', { class: 'button primary', href: '#/new' }, 'Create it again'),
      button('Remove this one', () => {
        store.remove(r);
        go('');
      }),
    ),
  );
}

/* ---------- overview ---------- */
function overview() {
  if (view.place === 'failed') return h('div', { class: 'narrow' }, failedCard());

  const t = safe.terms;
  const coin = view.coins[0];
  const left = ended() ? 0 : coin ? Math.min(coin.available, coin.amount) : arriving() ? t.limit : 0;

  return h(
    'div',
    { class: 'columns' },
    h(
      'div',
      { class: 'stack' },
      confirmingNote(),
      attentionLine(),
      lostCard(),
      ended() && !lost() && collectCard(),
      !lost() &&
        h(
          'section',
          { class: 'card balance' },
          h(
            'div',
            {},
            h('h2', {}, 'In the safe'),
            arriving() && !view.total ? h('p', { class: 'headline' }, 'On its way') : amount(view.total),
            view.coins.length > 1 &&
              h('p', { class: 'hint' }, `${view.coins.length} deposits, each with its own limit`),
          ),
          h(
            'div',
            { class: 'buttons hide-small' },
            !ended() &&
              isBeneficiary() &&
              h('button', { type: 'button', class: 'primary', onclick: startTransaction }, icon('out'), 'Send'),
            h('a', { class: 'button', href: link('data') }, icon('share'), 'Share'),
          ),
        ),
      view.queue.length > 0 &&
        !ended() &&
        card(
          view.queue.some((t) => t.coin.signer === status.active) ? 'Needs your approval' : 'Waiting for approval',
          view.queue.length > 1 && h('a', { href: link('queue'), class: 'more' }, 'View all', icon('right')),
          view.queue.slice(0, 3).map(pendingLine),
        ),
      !lost() &&
        card(
          `${isBeneficiary() ? 'You' : nameOf(t.beneficiary)} can take ${arriving() ? 'in a moment' : 'now'}`,
          h('span', { class: 'muted' }, `${noid(t.limit)} ${periodText(t.period)}`),
          h(
            'div',
            { class: 'limit' },
            dial(
              left / t.limit,
              [h('strong', { class: 'num' }, money(left, 2)), h('small', {}, 'NOID'), usd(left)],
              `${money(left, 2)} of ${money(t.limit)} NOID left`,
            ),
            rows([
              [
                'Next full amount',
                ended()
                  ? 'Ended'
                  : !coin
                    ? arriving()
                      ? 'Ready once confirmed'
                      : 'Not known yet'
                    : coin.resetsAt
                      ? `in ${span(coin.resetsAt - status.height)}`
                      : 'Ready now',
              ],
              [
                'Above that',
                t.signers.length
                  ? `Needs ${t.signers.map((s) => nameOf(s)).join(' and ')}`
                  : 'Not possible, for anyone',
              ],
              !ended() &&
                view.total > t.limit && [
                  'The money lasts',
                  `until ${monthText(Math.min(t.endHeight, status.height + Math.floor(view.total / t.limit) * t.period))}`,
                ],
              ['Protected', ended() ? 'Ended' : `until ${monthText(t.endHeight)}`],
            ]),
          ),
        ),
      card(
        'Recent activity',
        view.history.length > 0 && h('a', { href: link('history'), class: 'more' }, 'View all', icon('right')),
        view.history.length
          ? view.history.slice(0, 5).map((x) => brief(x))
          : empty('swap', 'Payments will appear here'),
      ),
    ),
    card(
      'People',
      h('a', { href: link('settings'), class: 'more' }, 'Rules', icon('right')),
      [
        [
          t.beneficiary,
          `It is for ${isBeneficiary() ? 'you' : 'them'}${t.recovery === t.beneficiary ? ', and so is what is left at the end' : ''}`,
        ],
        ...t.signers.map((s, i) => [
          s,
          t.signers.length > 1
            ? `Guardian, approves ${['first', 'second', 'third', 'fourth', 'fifth'][i]}`
            : 'Guardian, approves larger amounts',
        ]),
        ...(t.recovery === t.beneficiary ? [] : [[t.recovery, 'Gets what is left at the end']]),
      ].map(([a, role]) =>
        h('div', { class: 'line' }, person(a, role), a === status.active && h('span', { class: 'tag good' }, 'You')),
      ),
    ),
  );
}

const codeOf = (record = safe) =>
  shareCode({
    ...record,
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
    title: `Make sure ${name} can find the safe`,
    text: `As soon as ${name}${signers.length ? ' and the guardians open' : ' opens'} their own NoidSafe, “${record.name}” appears there and this reminder goes away. You can also send the code yourself, and keep a copy with your will. It cannot move money.`,
    actions: () => [
      action('Copy code', copy, { kind: 'primary', lead: 'copy' }),
      shareText && action('Share', () => shareText(codeOf(record)), { lead: 'share' }),
      button('I have sent it', done),
    ],
  };
}

/** One waiting payment. The person who can confirm it does so right here. */
function pendingLine(t) {
  const yours = t.coin.signer === status.active;
  const n = safe.terms.signers.length;

  return h(
    'div',
    { class: 'line pending' },
    h('span', { class: 'round' }, icon(yours ? 'pen' : 'clock')),
    h(
      'span',
      { class: 'two' },
      h('strong', {}, `${noid(t.amount)} to ${nameOf(t.to)}`),
      h(
        'small',
        {},
        yours
          ? `${nameOf(safe.terms.beneficiary)} asks for more than the limit`
          : `Waiting for ${nameOf(t.coin.signer)}`,
      ),
    ),
    h(
      'span',
      { class: 'dots', role: 'img', 'aria-label': `${t.stage} of ${n} confirmed` },
      Array.from({ length: n }, (_, i) => h('i', { class: i < t.stage ? 'on' : null })),
    ),
    action(
      'Approve',
      () =>
        yours
          ? confirmRequest(t)
          : needPerson(t.coin.signer, 'Approve', `${nameOf(t.coin.signer)} approves next. Guardians approve in order.`),
      { kind: yours ? 'primary' : '', busy: 'Checking…' },
    ),
  );
}

const KIND = {
  deposit: ['in', 'Received'],
  payment: ['out', 'Sent'],
  request: ['out', 'Sent above limit'],
  collect: ['out', 'Collected'],
};

const steps = (t) => `${t.stage}/${safe.terms.signers.length}`;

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
      h('strong', { class: 'num' }, `${t.kind === 'deposit' ? '+' : '-'}${noid(t.amount)}`),
      h('small', {}, queued ? `${steps(t)} approved` : t.status === 'arriving' ? 'Confirming' : dayText(t.height)),
    ),
  );
}

function collectCard() {
  const all = [
    ...view.coins.map((coin) => ({ coin, label: 'Left in the safe' })),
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
        h('span', { class: 'two' }, h('strong', { class: 'num' }, noid(coin.amount)), h('small', {}, label)),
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
function transactionsPage(queued) {
  const list = queued ? view.queue : view.history;
  const days = new Map();

  for (const t of list) {
    const day = queued ? 'Next' : dayText(t.height);
    days.set(day, [...(days.get(day) ?? []), t]);
  }
  return h(
    'div',
    { class: 'stack' },
    tabs(
      [
        ['queue', 'Queue'],
        ['history', 'History'],
      ],
      queued ? 'queue' : 'history',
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
      : empty(
          queued ? 'clock' : 'swap',
          queued ? 'Queued transactions will appear here' : 'Past transactions will appear here',
        ),
    !queued && list.length > 0 && h('p', { class: 'hint' }, 'Dates are estimated from block numbers.'),
  );
}

function transaction(t, queued, open) {
  const [pic, label] = KIND[t.kind];
  const count = safe.terms.signers.length;
  const mine = queued && !ended() && t.coin.signer === status.active;

  const state = queued
    ? ended()
      ? 'Ended'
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
          .map((s, i) => ({ what: i === 0 ? 'Waiting for approval' : 'Approves next', by: s, wait: true }))
      : []),
  ];

  const mark = (s) => (s.wait ? 'clock' : /^Confirmed/.test(s.what) ? 'pen' : s.what === 'Created' ? 'plus' : 'check');
  return h(
    'details',
    { class: 'tx', open },
    h(
      'summary',
      {},
      h('span', { class: 'round' }, icon(pic)),
      h('strong', {}, queued ? 'Send' : label),
      h('span', { class: 'num' }, `${t.kind === 'deposit' ? '+' : '-'}${noid(t.amount)}`),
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
        h(
          'p',
          {},
          t.kind === 'deposit' ? 'Received ' : 'Send ',
          h('strong', { class: 'num' }, noid(t.amount, 6)),
          t.kind === 'deposit' ? ' into the safe' : ' to',
        ),
        t.kind !== 'deposit' &&
          h(
            'div',
            { class: 'person boxed' },
            avatar(t.to, 36),
            h('span', {}, h('strong', {}, nameOf(t.to)), h('small', { class: 'mono wrap' }, t.to)),
            copyButton(t.to),
          ),
        rows([
          t.fee != null && ['Network fee', noid(t.fee, 6)],
          t.height && ['Block', t.height.toLocaleString('en-US')],
          t.txid && [
            'Transaction',
            h(
              'span',
              { class: 'mono' },
              `${t.txid.slice(0, 10)}…${t.txid.slice(-6)} `,
              copyButton(t.txid, 'Transaction ID'),
            ),
          ],
        ]),
        queued &&
          h(
            'p',
            { class: 'hint' },
            'A request cannot be cancelled. If a guardian never approves, the money is released when the safe ends.',
          ),
        queued &&
          !ended() &&
          h(
            'div',
            { class: 'buttons' },
            action(
              'Approve',
              () =>
                mine
                  ? confirmRequest(t)
                  : needPerson(
                      t.coin.signer,
                      'Approve',
                      `${nameOf(t.coin.signer)} approves next. Guardians approve in order.`,
                    ),
              { kind: 'primary', busy: 'Checking…' },
            ),
          ),
      ),
      h(
        'div',
        { class: 'audit' },
        h('h3', {}, 'Audit log', t.kind === 'request' && h('span', { class: 'tag' }, icon('check'), steps(t))),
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
    'Approve this?',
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
    `Call ${nameOf(safe.terms.beneficiary)} first and hear it from them. If someone stole their wallet, your approval is what stops the thief. This cannot be undone.`,
    next ? 'Approved.' : 'Approved and paid.',
    'Approve',
  );
}

function review(title, coin, act, seen, list, note, done, label = title) {
  const problem = h('p', { class: 'bad', role: 'alert' });
  openDialog(
    title,
    [rows(list), note && h('p', { class: 'hint' }, note), problem],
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
  const r = await net.submit(coin, act, seen);
  if (r.successor) store.addState(safe, r.successor.state);
  store.write(`sent.${safe.id}`, { height: r.height, mark: mark() });
  toast(mode === 'demo' ? done : `${done} The network confirms it in about a minute.`);
  if (then) then();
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
      { class: 'narrow' },
      card(
        'Send',
        null,
        empty(
          'clock',
          'Almost ready',
          h(
            'p',
            { class: 'muted' },
            'The network is confirming this safe’s money. This page opens by itself, usually within a minute.',
          ),
        ),
      ),
    );
  if (ended() || !isBeneficiary() || !coin)
    return h(
      'div',
      { class: 'narrow' },
      card(
        'Send',
        null,
        empty(
          'out',
          !coin
            ? 'There is no money in this safe to send.'
            : ended()
              ? 'This safe has ended.'
              : `Only ${nameOf(t.beneficiary)} can start a transaction.`,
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
  const value = () => parseMoney(d.amount);
  const large = () => t.signers.length > 0 && value() > t.limit;

  const people = Object.entries({ ...safe.names, ...book() }).filter(([a]) => isAddress(a));

  function drawSide() {
    const v = value();
    const over = large();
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
      h('h3', {}, 'What happens'),
      h(
        'ol',
        {},
        step('plus', 'Ask', `By ${nameOf(status.active)}`),
        over
          ? t.signers.map((s, i) => step('pen', `Approval ${i + 1} of ${t.signers.length}`, nameOf(s), false))
          : step('check', 'No approval needed', 'Within your limit'),
        step('out', 'Paid', over ? 'After the last approval' : 'Straight away', !over),
      ),
      wait
        ? h(
            'p',
            { class: 'notice warn' },
            icon('clock'),
            `Only ${noid(coin.available)} is left. It resets ${coin.resetsAt ? `in ${span(coin.resetsAt - status.height)}` : 'soon'}.`,
          )
        : rows([
            ['Left in your limit', noid(coin.available)],
            ['In the safe', noid(coin.amount)],
          ]),
    );
    recipient.replaceChildren(
      ...(over
        ? [
            h('strong', {}, 'Recipient'),
            h(
              'div',
              { class: 'person boxed' },
              avatar(status.active, 36),
              h(
                'span',
                {},
                h('strong', {}, `${nameOf(status.active)} (you)`),
                h('small', {}, 'Amounts above the limit can only be paid to you.'),
              ),
            ),
          ]
        : [
            h(
              'label',
              {},
              'Recipient',
              h('input', {
                value: d.to,
                list: 'people',
                placeholder: 'o1… or choose from your address book',
                spellcheck: 'false',
                autocomplete: 'off',
                oninput: (e) => {
                  d.to = e.target.value.trim();
                },
              }),
              h(
                'datalist',
                { id: 'people' },
                people.map(([a, n]) => h('option', { value: a }, n)),
              ),
            ),
          ]),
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
    coin = view.coins[0]; // the newest position, in case it changed while typing

    const v = value();
    const over = large();
    const to = over ? view.built.gates[0].address : d.to;

    if (!v) throw new Error('Enter an amount, for example 6 or 6.5.');
    if (!to) throw new Error('Choose who receives the money.');
    if (!isAddress(to)) throw new Error('Check the recipient. A Parano1d address starts with o1.');
    if (v > t.maxRequest)
      throw new Error(
        t.signers.length
          ? `The largest amount this safe allows is ${noid(t.maxRequest)}.`
          : `This safe never allows more than ${noid(t.limit)} ${periodText(t.period)}.`,
      );
    if (v > coin.amount - MAX_FEE)
      throw new Error(`The safe has ${noid(coin.amount)}, and ${noid(MAX_FEE)} of it is kept for network fees.`);
    if (!over && v > coin.available)
      throw new Error(
        `Only ${noid(coin.available)} is left in your limit. ${t.signers.length ? `Wait for the reset, or ask your guardians for more than ${noid(t.limit)}.` : 'Wait for the reset.'}`,
      );
    const act = { payout: { address: to, amount: v } };

    const seen = await net.preview(coin, act).catch((e) => {
      throw e.kind === 'underflow'
        ? new Error('The network fee also counts towards your limit. Try a slightly smaller amount.')
        : e;
    });

    await ready();
    drawSide();
    second(act, seen, over, v);
  }

  const main = h('section', { class: 'card flush' });

  const head = (n, title) => [
    h('div', { class: 'progress' }, h('span', { class: n === 1 ? 'half' : 'full' })),
    h('div', { class: 'step-head' }, h('span', { class: 'step-no' }, n), h('h2', {}, title)),
  ];

  function first() {
    worth.textContent = usdText(value() ?? undefined);
    main.replaceChildren(
      ...head(1, 'Send NOID'),
      h(
        'div',
        { class: 'step-body stack' },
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
            'NOID',
          ),
          worth,
        ),
        h(
          'div',
          { class: 'buttons' },
          button(
            'Everything I can',
            () => {
              d.amount = money(Math.max(0, Math.min(coin.available, coin.amount - MAX_FEE) - 20_000)).replace(/,/g, '');
              first();
              redraw();
            },
            'small',
          ),
        ),
        recipient,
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
          ['Left in the safe', noid(seen.retained)],
          ['Limit starts again', dayText(seen.resetsAt)],
        ]),
        over &&
          h(
            'p',
            { class: 'notice warn' },
            icon('clock'),
            'The money leaves the safe now and stays locked until every guardian approves. It cannot be cancelled.',
          ),
        problem,
      ),
      h(
        'div',
        { class: 'step-foot' },
        button('Back', first),
        action(
          over ? 'Ask for approval' : 'Send',
          () =>
            submit(coin, act, seen, over ? 'Request sent.' : 'Sent.', () => {
              delete drafts[safe.id];
              go(`safe/${safe.id}/${over ? 'queue' : 'history'}`);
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
function bookPage() {
  const entries = Object.entries({ ...safe.names, ...book() })
    .filter(([a]) => isAddress(a))
    .sort((a, b) => a[1].localeCompare(b[1]));

  const saved = book();
  const t = safe.terms;

  const role = (a) =>
    a === t.beneficiary
      ? 'It is for them'
      : t.signers.includes(a)
        ? 'Guardian'
        : a === t.recovery
          ? 'Gets the rest'
          : 'Contact';
  const save = (all) => {
    store.write(`book.${mode}`, all);
    drawSafe('book');
  };

  function edit(address = '', name = '') {
    const n = h('input', { value: name, maxlength: 40 });
    const a = h('input', { value: address, placeholder: 'o1…', spellcheck: 'false', disabled: !!address });
    const problem = h('p', { class: 'bad', role: 'alert' });

    openDialog(
      address ? 'Edit entry' : 'Create entry',
      [h('label', {}, 'Name', n), h('label', {}, 'Address', a), problem],
      button('Cancel', closeDialog),
      action(
        'Save',
        async () => {
          if (!n.value.trim()) throw new Error('Enter a name.');
          const key = a.value.trim();
          if (!isAddress(key)) throw new Error('Check the address. It should start with o1.');
          closeDialog();
          save({ ...book(), [key]: n.value.trim() });
        },
        { kind: 'primary', problem },
      ),
    );
  }

  return h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'buttons' },
      h('button', { type: 'button', class: 'primary', onclick: () => edit() }, icon('plus'), 'New entry'),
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
                h('span', {}, h('strong', {}, n), h('small', { class: 'mono wrap' }, a)),
              ),
              h('span', { class: 'tag' }, role(a)),
              h(
                'span',
                { class: 'tools' },
                copyButton(a),
                iconButton('pen', `Edit ${n}`, () => edit(a, n)),
                Object.hasOwn(saved, a) &&
                  iconButton('trash', `Remove ${n}`, () => {
                    const rest = book();
                    delete rest[a];
                    save(rest);
                  }),
              ),
            ),
          )
        : empty('book', 'No entries yet'),
    ),
  );
}

/* ---------- settings ---------- */
const settingTabs = (current) =>
  tabs(
    [
      ['settings', 'Rules'],
      ['data', 'Share'],
    ],
    current,
  );
const setting = (title, ...body) =>
  h('section', { class: 'card setting' }, h('h2', {}, title), h('div', { class: 'stack' }, body));

function setupPage() {
  const t = safe.terms;

  const member = (a) =>
    h(
      'div',
      { class: 'line contact' },
      h(
        'span',
        { class: 'person' },
        avatar(a, 36),
        h('span', {}, h('strong', {}, nameOf(a)), h('small', { class: 'mono wrap' }, a)),
      ),
      a === status.active ? h('span', { class: 'tag good' }, 'You') : h('span'),
      copyButton(a),
    );

  return h(
    'div',
    { class: 'stack' },
    settingTabs('settings'),
    setting(
      'People',
      h('h3', {}, 'It is for'),
      member(t.beneficiary),
      t.signers.length > 0 && [
        h('h3', {}, 'Guardians'),
        h('p', { class: 'muted' }, 'They approve anything above the limit, in this order.'),
        h('div', {}, t.signers.map(member)),
      ],
      h('h3', {}, 'What is left at the end goes to'),
      member(t.recovery),
    ),
    setting(
      'More than the limit',
      h(
        'p',
        {},
        t.signers.length
          ? h(
              'strong',
              {},
              t.signers.length === 1 ? 'The guardian must approve' : `All ${t.signers.length} guardians must approve`,
            )
          : h('strong', {}, 'Not possible for anyone'),
      ),
    ),
    setting(
      'Spending limit',
      rows([
        ['Limit', `${noid(t.limit)} ${periodText(t.period)}`],
        t.signers.length > 0 && [
          'Largest approved amount',
          t.maxRequest === NO_CAP ? 'No maximum' : noid(t.maxRequest),
        ],
        ['Highest network fee', noid(t.maxFee)],
      ]),
    ),
    setting(
      'Contract',
      rows([
        ['Ends at block', t.endHeight.toLocaleString('en-US')],
        ['Time left', ended() ? 'Ended' : span(t.endHeight - status.height)],
        ['Contract type', 'Parano1d ABI 3'],
      ]),
      h(
        'div',
        { class: 'person boxed' },
        h('span', { class: 'mono wrap' }, view.built.address),
        copyButton(view.built.address),
      ),
      h('p', { class: 'hint' }, 'These rules are fixed on the blockchain. Nobody can change them, not even NoidSafe.'),
    ),
  );
}

function dataPage() {
  const code = codeOf();
  return h(
    'div',
    { class: 'stack' },
    settingTabs('data'),
    setting(
      'Share this safe',
      h(
        'p',
        { class: 'muted' },
        'Send this code to everyone in this safe, and keep a copy with your will. It shows the rules and balance, but cannot move money.',
      ),
      h('textarea', { readonly: true, 'aria-label': 'Safe code', value: code }),
      h(
        'div',
        { class: 'buttons' },
        action(
          'Copy code',
          async () => {
            await copyText(code);
            toast('Code copied.');
          },
          { kind: 'primary', lead: 'copy' },
        ),
        shareText && action('Share', () => shareText(code), { lead: 'share' }),
      ),
      mode === 'node' &&
        h(
          'p',
          { class: 'hint' },
          'They open NoidSafe, choose Add, and paste this code. It works for the life of the safe.',
        ),
    ),
    setting(
      'Remove from this device',
      h('p', { class: 'muted' }, 'This only takes the safe off your list. The money and rules stay on the network.'),
      h(
        'div',
        { class: 'buttons' },
        button(
          'Remove safe',
          () =>
            openDialog(
              `Remove ${safe.name}?`,
              h(
                'p',
                {},
                'Without its code you cannot find this safe again. Copy the code first if it still holds money.',
              ),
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
  );
}

/* ---------- planner ---------- */
function planLines(deposit, limit, period, total) {
  if (!deposit || !limit)
    return [h('p', { class: 'muted' }, 'Enter an amount and a limit to see how long the money lasts.')];

  const lasts = Math.floor(deposit / limit) * period;
  const enough = lasts > total - period;
  const fit = Math.floor(deposit / Math.max(1, Math.floor(total / period)) / 10_000) * 10_000;

  const bar = h('span');
  bar.style.width = `${Math.min(100, Math.max(2, (lasts / total) * 100))}%`;
  return [
    h(
      'p',
      { class: 'headline' },
      lasts < period ? 'Less than one limit' : enough ? `The full ${span(total)}` : span(lasts),
    ),
    h('div', { class: `bar ${enough ? 'good' : ''}` }, bar),
    h(
      'p',
      { class: 'muted' },
      `If ${noid(limit)} is spent ${periodText(period)}, not counting larger amounts that guardians approve.`,
    ),
    !enough
      ? h('p', {}, `To last ${span(total)}, the limit should be `, h('strong', { class: 'num' }, noid(fit)), '.')
      : h(
          'p',
          {},
          'About ',
          h('strong', { class: 'num' }, noid(Math.max(0, deposit - Math.floor(total / period) * limit))),
          ' would be left at the end.',
        ),
  ];
}

const LENGTHS = [
  ['3', '3 months'],
  ['6', '6 months'],
  ['12', '1 year'],
  ['24', '2 years'],
  ['60', '5 years'],
  ['120', '10 years'],
  ['180', '15 years'],
  ['240', '20 years'],
  ['360', '30 years'],
  ['600', '50 years'],
];

const monthBlocks = (m) => Math.round(Number(m) * 30.4375 * DAY_BLOCKS);

function choose(options, value, onchange) {
  const s = h(
    'select',
    { onchange: (e) => onchange(e.target.value) },
    options.map(([v, t]) => h('option', { value: v }, t)),
  );

  s.value = String(value);
  return s;
}

const periodOptions = PERIODS.map(([name, blocks]) => [blocks, `Every ${name}`]);

function plannerPage() {
  const d = {
    amount: money(view.total, 2).replace(/,/g, ''),
    limit: money(safe.terms.limit).replace(/,/g, ''),
    period: safe.terms.period,
    months: '12',
  };

  const out = h('section', { class: 'card stack' });

  const draw = () =>
    out.replaceChildren(
      h('h2', {}, 'How long it lasts'),
      ...planLines(parseMoney(d.amount), parseMoney(d.limit), d.period, monthBlocks(d.months)),
    );
  const field = (key) =>
    h('input', {
      value: d[key],
      inputmode: 'decimal',
      oninput: (e) => {
        d[key] = e.target.value;
        draw();
      },
    });

  draw();
  return h(
    'div',
    { class: 'stack' },
    h('h1', {}, 'Planner'),
    h(
      'div',
      { class: 'columns even' },
      card(
        'Your plan',
        null,
        h(
          'div',
          { class: 'stack' },
          h('label', {}, 'Amount in NOID', field('amount')),
          h('label', {}, 'Limit in NOID', field('limit')),
          h(
            'label',
            {},
            'Limit resets',
            choose(periodOptions, d.period, (v) => {
              d.period = Number(v);
              draw();
            }),
          ),
          h(
            'label',
            {},
            'Should last',
            choose(LENGTHS, d.months, (v) => {
              d.months = v;
              draw();
            }),
          ),
        ),
      ),
      out,
    ),
  );
}

/* ---------- create ---------- */
function createPage() {
  const blank = () => ({ name: '', address: '' });

  const d = (drafts.create ??= {
    step: 1,
    name: '',
    spender: blank(),
    signers: [blank()],
    recovery: blank(),
    limit: '',
    period: DAY_BLOCKS * 30,
    deposit: '',
    months: '120',
    cap: '',
    guards: true,
    rest: 'them',
  });

  const people = status.addresses.filter((a) => a.name);
  const problem = h('p', { class: 'bad', role: 'alert' });
  const side = h('aside', { class: 'card preview stack' });
  const main = h('section', { class: 'card flush' });

  const text = (key, props = {}) =>
    h('input', {
      ...props,
      value: d[key],
      oninput: (e) => {
        d[key] = e.target.value;
        drawSide();
      },
    });

  function who(p, title, hint) {
    if (mode === 'demo')
      return h(
        'label',
        {},
        title,
        hint && h('span', { class: 'hint' }, hint),
        choose([['', 'Choose a person'], ...people.map((x) => [x.address, x.name])], p.address, (v) => {
          p.address = v;
          p.name = people.find((x) => x.address === v)?.name ?? '';
          drawSide();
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
            drawSide();
          },
        }),
        h('input', {
          value: p.address,
          'aria-label': `${title} address`,
          placeholder: 'o1…',
          list: 'known',
          spellcheck: 'false',
          autocomplete: 'off',
          autocapitalize: 'none',
          oninput: (e) => {
            p.address = e.target.value.trim();
            if (!p.name && knownNames[p.address]) {
              p.name = knownNames[p.address];
              e.target.parentNode.firstChild.value = p.name;
            }
            drawSide();
          },
        }),
      ),
      !p.address &&
        h(
          'div',
          {},
          button(
            'Use my address',
            () => {
              p.address = status.active;
              p.name ||= 'Me';
              draw();
            },
            'small',
          ),
        ),
    );
  }

  const knownNames = { ...book(), ...Object.fromEntries(status.addresses.map((a) => [a.address, a.name])) };

  const known = h(
    'datalist',
    { id: 'known' },
    Object.entries(knownNames).map(([a, n]) => h('option', { value: a }, n)),
  );
  const need = (ok, message) => {
    if (!ok) throw new Error(message);
  };

  const personOk = (p, label) =>
    need(
      isAddress(p.address),
      mode === 'demo' ? `Choose ${label}.` : `Check the address of ${label}. It should start with o1.`,
    );
  /** An even share of the deposit for every period, rounded down, unless the person typed their own limit. */
  const share = () => {
    const total = parseMoney(d.deposit);
    const times = Math.floor(monthBlocks(d.months) / d.period);

    if (!total || times < 1) return null;

    const v = total / times;
    const unit = v >= 100 * NOID ? NOID : 10_000;

    return Math.floor(v / unit) * unit;
  };

  const limitNow = () => (d.limit.trim() ? parseMoney(d.limit) : share());

  const them = () => d.spender.name.trim() || 'They';
  const whose = () => d.spender.name.trim() || 'them';

  const title = () =>
    d.name.trim() ||
    (d.spender.name.trim() && d.spender.name !== 'Me' ? `${d.spender.name.trim()}’s future` : 'Family safe');

  function collect() {
    const signers = d.guards ? d.signers : [];
    const rest = d.rest === 'them' ? d.spender : d.recovery;
    const names = {};
    const limit = limitNow();

    for (const p of [d.spender, rest, ...signers]) if (p.name) names[p.address] ??= p.name;
    return validateRecord({
      name: title(),
      network: mode,
      names,
      states: [],
      terms: {
        beneficiary: d.spender.address,
        signers: signers.map((s) => s.address),
        recovery: rest.address,
        start: status.height,
        period: d.period,
        endHeight: status.height + monthBlocks(d.months),
        limit,
        maxFee: MAX_FEE,
        maxRequest: !d.guards ? limit : d.cap.trim() ? parseMoney(d.cap) : NO_CAP,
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
  /** The whole arrangement in one sentence. */
  const story = () => {
    const limit = limitNow();
    return h(
      'p',
      { class: 'story' },
      d.spender.name.trim() === 'Me' ? 'Whatever happens, ' : 'Even when you’re gone, ',
      h('strong', {}, d.spender.name.trim() === 'Me' ? 'you' : d.spender.name.trim() || 'they'),
      ' can take up to ',
      h('strong', {}, limit ? noid(limit) : 'a set amount'),
      limit && usdText(limit) ? h('span', { class: 'nowrap' }, ` (${usdText(limit)})`) : '',
      ` ${periodText(d.period)}, until `,
      h('strong', {}, monthText(status.height + monthBlocks(d.months))),
      '. ',
      d.guards ? 'Your guardians can approve more if life needs it.' : 'Nobody can take more, whatever happens.',
    );
  };

  const auto = () => (share() ? money(share()).replace(/,/g, '') : '');

  const limitBox = () =>
    h('input', {
      value: d.limit || auto(),
      inputmode: 'decimal',
      'aria-label': 'Limit',
      placeholder: '10',
      oninput: (e) => {
        d.limit = e.target.value;
        drawSide();
      },
    });
  const STEPS = [
    [
      'Who is it for?',
      'A child, a parent, a friend. Anyone you want to be all right, even when you’re gone.',
      () => [
        who(d.spender, 'Their name and address'),
        h(
          'p',
          { class: 'notice' },
          icon('help'),
          h(
            'span',
            {},
            'Their address is in their own NoidSafe, under Receive. ',
            h('strong', {}, 'Too young for a wallet?'),
            ' Create one for them on another device, and keep its 24 words with your will.',
          ),
        ),
      ],
      () => personOk(d.spender, 'the person'),
    ],
    [
      'How much, and for how long?',
      'We share it out evenly, so there is still something for them years from now. You can change the limit.',
      () => {
        const limit = limitBox();

        const refresh = () => {
          if (!d.limit.trim()) limit.value = auto();
        };

        return [
          h(
            'div',
            { class: 'pair' },
            h(
              'label',
              {},
              'Amount to put aside',
              h(
                'span',
                { class: 'suffix' },
                h('input', {
                  value: d.deposit,
                  inputmode: 'decimal',
                  placeholder: '1000',
                  'aria-label': 'Amount to put aside',
                  oninput: (e) => {
                    d.deposit = e.target.value;
                    refresh();
                    drawSide();
                  },
                }),
                'NOID',
              ),
              worth,
              h('small', { class: 'usd' }, `You have ${noid(status.balance)}`),
            ),
            h(
              'label',
              {},
              'Make it last',
              choose(LENGTHS, d.months, (v) => {
                d.months = v;
                refresh();
                drawSide();
              }),
            ),
          ),
          h(
            'div',
            { class: 'pair' },
            h('label', {}, 'They can take up to', h('span', { class: 'suffix' }, limit, 'NOID')),
            h(
              'label',
              {},
              'How often',
              choose(periodOptions, d.period, (v) => {
                d.period = Number(v);
                refresh();
                drawSide();
              }),
            ),
          ),
        ];
      },
      () => {
        const limit = limitNow();
        const deposit = parseMoney(d.deposit);

        need(deposit, 'Enter how much to put aside.');
        need(limit, 'Enter the limit as a number, for example 10.');
        need(
          limit > MAX_FEE,
          `Each payment costs a small network fee, so the limit must be more than ${noid(MAX_FEE)}. Put more aside, or let them take it less often.`,
        );
        need(deposit > limit, 'Put aside more than one limit, otherwise there is nothing to protect.');
        need(
          deposit < status.balance,
          status.total > status.balance
            ? `Only ${noid(status.balance)} is free right now, because your last payment is still being confirmed. Try again in a minute.`
            : `This wallet has ${noid(status.balance)}. Enter a smaller amount.`,
        );
      },
    ],
    [
      'If life needs more',
      'School, hospital, a first home. Decide who can say yes when you are not there to ask.',
      () => [
        pick(
          'guards',
          d.guards,
          'People I trust can approve more',
          'Every guardian must say yes, one after another.',
          () => {
            d.guards = true;
          },
        ),
        pick('guards', !d.guards, 'Nobody can approve more, ever', 'Not even in an emergency. Not even you.', () => {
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
          h(
            'p',
            { class: 'hint' },
            'Choose people who are likely to outlive you. If one never answers, larger amounts stay locked until the end.',
          ),
        ],
        h('hr'),
        h('h3', {}, 'What is left at the end goes to'),
        pick(
          'rest',
          d.rest === 'them',
          d.spender.name.trim() || 'The same person',
          'They get everything that is left, with no limit.',
          () => {
            d.rest = 'them';
          },
        ),
        pick('rest', d.rest !== 'them', 'Someone else', 'For example a brother, a sister or a charity.', () => {
          d.rest = 'other';
        }),
        d.rest !== 'them' && who(d.recovery, 'Who gets the rest'),
        d.guards &&
          h(
            'details',
            { class: 'more-options' },
            h('summary', {}, 'More options'),
            h(
              'label',
              {},
              'Largest amount guardians can approve',
              text('cap', { inputmode: 'decimal', placeholder: 'No maximum' }),
            ),
          ),
      ],
      () => {
        if (d.guards) {
          d.signers.forEach((s, i) => personOk(s, `guardian ${i + 1}`));
          const all = d.signers.map((s) => s.address);
          need(new Set(all).size === all.length, 'Each guardian must be a different person.');
          need(
            !all.includes(d.spender.address),
            `${them()} cannot be a guardian too, or they could approve their own requests.`,
          );
          need(!d.cap.trim() || parseMoney(d.cap), 'Enter the largest amount as a number, or leave it empty.');
        }
        if (d.rest !== 'them') personOk(d.recovery, 'the person who gets the rest');
        collect();
      },
    ],
    [
      'Check it once more',
      'This is your promise to them. After this, nobody can change it.',
      () => {
        const r = collect();
        const t = r.terms;

        return [
          story(),
          h('label', {}, 'Name of the safe', text('name', { maxlength: 40, placeholder: title() })),
          rows([
            ['You put aside', both(parseMoney(d.deposit))],
            ['Guardians', t.signers.length ? t.signers.map((s) => nameOf(s, r)).join(', then ') : 'None'],
            t.signers.length > 0 && t.maxRequest !== NO_CAP && ['Largest approved amount', noid(t.maxRequest)],
            ['What is left at the end', nameOf(t.recovery, r)],
            ['Ends', monthText(t.endHeight)],
          ]),
          h(
            'p',
            { class: 'notice warn' },
            icon('lock'),
            'You cannot take this money back, even if you change your mind.',
          ),
        ];
      },
      () => {},
    ],
  ];

  const worth = h('small', { class: 'usd num' });

  function drawSide() {
    problem.textContent = '';
    worth.textContent = usdText(parseMoney(d.deposit) ?? undefined);
    side.replaceChildren(
      h('div', { class: 'preview-head' }, logo(36), h('h2', {}, title())),
      story(),
      ...(parseMoney(d.deposit)
        ? [
            h('hr'),
            h('h3', {}, 'How long it lasts'),
            ...planLines(parseMoney(d.deposit), limitNow(), d.period, monthBlocks(d.months)),
          ]
        : []),
    );
  }

  function draw() {
    problem.textContent = '';

    const [heading, intro, body, check] = STEPS[d.step - 1];
    const fill = h('span');

    fill.style.width = `${d.step * 25}%`;

    const sender = status.active;
    const last = d.step === 4;

    main.replaceChildren(
      h('div', { class: 'progress' }, fill),
      h(
        'div',
        { class: 'step-head' },
        h('span', { class: 'step-no' }, d.step),
        h('div', {}, h('h2', {}, heading), h('p', { class: 'muted' }, intro)),
      ),
      h('div', { class: 'step-body stack' }, body(), problem),
      h(
        'div',
        { class: 'step-foot' },
        d.step === 1
          ? h('a', { class: 'button', href: '#/' }, 'Cancel')
          : button('Back', () => {
              d.step--;
              draw();
            }),
        action(
          last ? 'Create safe' : 'Next',
          async () => {
            check();
            if (d.step === 3) await ready(); // the password is asked for before the last look, not after
            if (!last) {
              d.step++;
              return draw();
            }

            const record = collect();
            const deposit = parseMoney(d.deposit);

            store.save(record); // saved first, so the rules are never lost if the answer is
            saveNew(record, deposit, sender, await net.fund(buildSafe(record.terms).definition, deposit));
            delete drafts.create;
            toast(mode === 'demo' ? 'Safe created.' : 'Your safe is open. The network is confirming its money.');
            go(`safe/${record.id}/home`);
          },
          { kind: 'primary', problem, busy: last ? 'Creating…' : 'Checking…' },
        ),
      ),
    );
    drawSide();
  }

  draw();
  frame(
    h(
      'div',
      { class: 'wide-narrow stack' },
      h('h1', {}, 'Look after someone'),
      known,
      h('div', { class: 'columns' }, main, side),
    ),
  );
}

/* ---------- US dollars ---------- */
function priceNote() {
  const p = store.read('price', null);
  return p
    ? `1 NOID ≈ $${p.usd.toPrecision(3)}, seen ${moment(p.at)}. This is the SafeTrade market price, read through CoinGecko. It changes a lot, so treat it as a guide.`
    : 'No price could be reached yet. NoidSafe keeps trying.';
}

async function followPrice() {
  if (!store.read('dollars', true)) return setPrice(null);
  setPrice(store.read('price', null));
  const p = await gateway('price').catch(() => null);
  if (p && p.at >= (store.read('price', null)?.at ?? 0)) {
    store.write('price', p);
    setPrice(p);
  }
}

setInterval(followPrice, 60_000); // the app or server behind it asks the price website far less often
followPrice();

/* ---------- start ---------- */
if (desktop) windowFrame(nodeStatus);
window.addEventListener('hashchange', () => {
  if ($('dialog').open) closeDialog();
  route().then(() => {
    $('main').focus({ preventScroll: true });
    scrollTo(0, 0);
    $('shell').scrollTop = 0;
  });
});
$('dialog').addEventListener('click', (e) => {
  if (e.target === $('dialog')) closeDialog();
});

async function follow() {
  // Follow the real network, but never redraw while someone is typing, reading a menu or reviewing.
  const [page, , tab = 'home'] = parts();
  const id = inSafePage();

  if (
    mode !== 'node' ||
    document.hidden ||
    !status ||
    ['new', 'wallet', 'restore', 'start', 'help', 'get'].includes(page) ||
    $('dialog').open ||
    $('unlock').open ||
    document.querySelector('details.menu[open]') ||
    secretShown()
  )
    return; // the 24 words stay until the person leaves them
  const turn = ticket;
  try {
    const s = await net.status();
    const record = id ? store.get(mode, id) : null;
    const position = record ? await look(record, s.height) : null;

    if (turn !== ticket || $('dialog').open || secretShown()) return;
    const waited = tab === 'send' && view && !view.coins.length && position?.coins.length > 0; // the Send page was waiting for this
    const changed = stale || viewKey(position, s) !== viewKey(view, status);
    status = s;
    safe = record;
    view = position;
    stale = null;
    remember();
    if (waited) return drawSafe(tab);
    if (!TYPING.has(tab) && (changed || (id && tab === 'home'))) {
      if (id) drawSafe(tab);
      else if (page === 'todo') {
        if (todoKey() !== todoShown) frame(todoPage());
      } else {
        const list = await accountsPage();
        if (turn === ticket) frame(list);
      }
    }
  } catch (e) {
    if (e.offline && !stale && turn === ticket && !TYPING.has(tab)) route();
  }
}

// Look often while something is being confirmed, and less often otherwise.
let beat = 0;
setInterval(() => {
  if (
    ++beat % 2 === 0 ||
    (safe && confirming()) ||
    (mode === 'node' && mine.exists() && mine.book.read().pending.length)
  )
    follow();
}, 3000);
for (const event of ['online', 'focus'])
  window.addEventListener(event, () => {
    if (status || !navigator.onLine) follow();
    else route();
  });
if (!installed && isSecureContext) navigator.serviceWorker?.register('/sw.js').catch(() => {}); // the installed apps already carry their files
route();
