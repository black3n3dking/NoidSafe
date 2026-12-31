// Small building blocks: elements, icons, avatars, menus, dialogs and number formats.
import { keepTrying } from './again.js';
import { copyText } from './platform.js';
import { COUNTRIES, PER_DOLLAR, TAKEN, homeCurrency } from './currencies.js';
import { replace } from './pages.js';
import { BLOCK_SECONDS, DAY_BLOCKS, NOID } from './safe.js';

export const $ = (id) => document.getElementById(id);
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'value') node.value = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat(9).filter((c) => c != null && c !== false && c !== ''));
  return node;
}

export function svg(tag, props, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/** On the last look, if an earlier payment that nobody knows the end of could still arrive as well. */
export const againNote = (seen, words = 'Your earlier payment may still arrive. Then both are paid.') =>
  seen.again && h('p', { class: 'notice warn' }, icon('clock'), words);

/** How far somebody is: the ring of our logo, with one arc for each step. */
export function stepRing(step, of) {
  const gap = 0.36; // of a radian on each side, with room for the round ends
  const at = (turn) => [24 + 19 * Math.sin(turn), 24 - 19 * Math.cos(turn)].map((n) => n.toFixed(2)).join(' ');
  const arcs = Array.from({ length: of }, (_, i) => {
    const [from, to] = [(i / of) * 2 * Math.PI + gap / 2, ((i + 1) / of) * 2 * Math.PI - gap / 2];
    const d = `M${at(from)}A19 19 0 0 1 ${at((from + to) / 2)}A19 19 0 0 1 ${at(to)}`;
    return [
      svg('path', { d, class: 'open' }),
      ...(i < step ? [svg('path', { d, class: i === step - 1 ? 'now' : '', pathLength: 100 })] : []),
    ];
  });
  return svg(
    'svg',
    { class: 'step-ring', viewBox: '0 0 48 48', role: 'img', 'aria-label': `Step ${step} of ${of}` },
    ...arcs.flat(),
    svg('text', { x: 24, y: 24, dy: '0.36em' }, String(step)),
  );
}

const ICONS = {
  overview: 'M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11M16 13.5h.01',
  coins: 'M9 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10M14.500 8.100A5 5 0 1 1 10 15.900',
  panel: 'M4 5h16v14H4zM9 5v14',
  swap: 'M4 8h15l-4-4M20 16H5l4 4',
  book: 'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M12 11.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4M8.5 16.5c.7-3 6.300-3 7 0',
  settings:
    'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5M9 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5',
  heart: 'M12 20l-7.500-7.300a4.700 4.700 0 0 1 6.700-6.600l.8.8.8-.8a4.700 4.700 0 0 1 6.700 6.600z',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.300-1 .8-1 1.700M12 16.800h.01',
  plus: 'M12 5v14M5 12h14',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 21h4',
  wallet: 'M4 7h15a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2h11M16 13.500h.01',
  down: 'M7 10l5 5 5-5',
  right: 'M10 7l5 5-5 5',
  left: 'M14 6l-6 6 6 6',
  key: 'M8 19a4 4 0 1 0 0-8 4 4 0 0 0 0 8M11 12l9-8M16.500 7l2.500 3',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M3 12h18M12 3c4.500 5 4.500 13 0 18M12 3c-4.500 5-4.500 13 0 18',
  out: 'M7 17L17 7M9 7h8v8',
  in: 'M17 7L7 17M15 17H7V9',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  pen: 'M5 19l1-4L16 5l3 3L9 18z',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16',
  eye: 'M2.500 12C6 5.500 18 5.500 21.500 12 18 18.500 6 18.500 2.500 12M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  eyeOff:
    'M2.500 12C6 5.500 18 5.500 21.500 12 18 18.500 6 18.500 2.500 12M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M4.500 19.500l15-15',
  close: 'M6 6l12 12M18 6L6 18',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M5 20c1-6 13-6 14 0',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  finger:
    'M5.500 9.500A7 7 0 0 1 18.800 9M19.300 12.500c0 1.700-.1 3.100-.5 4.700M4.900 13v2.200M8 17.800c.5-1.500.6-3 .6-5.300a3.500 3.500 0 0 1 7 0c0 3-.3 5.300-1.200 7.500M12.100 12.500c0 3.300-.3 5.300-1.200 7.700',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2',
  filter: 'M4 7h16M7 12h10M10 17h4',
  download: 'M12 4v11M8 11l4 4 4-4M5 19h14',
  upload: 'M12 15V4M8 8l4-4 4 4M5 19h14',
  share: 'M12 15V4M8 8l4-4 4 4M5 13v6h14v-6',
};

export const icon = (name) =>
  svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));
/** Pictures grow with the text, see the start of style.css. */
export const rem = (size) => `${size / 16}rem`;

export function logo(size) {
  const node = h('img', { src: '/logo.svg', alt: '', width: size, height: size });
  node.style.width = node.style.height = rem(size);
  return node;
}

/** A picture derived from the address, so a swapped address looks different at a glance. */
export function avatar(address, size = 32) {
  let seed = 2166136261;
  for (const c of address) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619) >>> 0;

  const next = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>>= 0) / 2 ** 32;
  };

  const hue = () => Math.floor(next() * 360);
  const colors = [`hsl(${hue()} 38% 68%)`, `hsl(${hue()} 42% 40%)`, `hsl(${hue()} 45% 54%)`];
  const cells = [svg('rect', { width: 8, height: 8, fill: colors[0] })];
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 4; x++) {
      const pick = Math.floor(next() * 2.4);
      if (pick)
        for (const at of [x, 7 - x])
          cells.push(svg('rect', { x: at, y, width: 1.02, height: 1.02, fill: colors[pick] }));
    }
  return svg(
    'svg',
    {
      viewBox: '0 0 8 8',
      width: rem(size),
      height: rem(size),
      class: 'avatar',
      'aria-hidden': 'true',
      'shape-rendering': 'crispEdges',
    },
    ...cells,
  );
}

/** The logo with its ring turning. This is what NoidSafe shows wherever it is loading. index.html has the same picture for the first moment. */
export const spinner = (size) =>
  svg(
    'svg',
    { viewBox: '0 0 512 512', width: rem(size), height: rem(size), class: 'spinner', 'aria-hidden': 'true' },
    svg('rect', { width: 512, height: 512, rx: 112, fill: '#0d0d0d' }),
    svg(
      'g',
      { class: 'turn', fill: 'none', 'stroke-width': 34, 'stroke-linecap': 'round' },
      svg('path', { d: 'M375.94 367.85A164 164 0 0 1 136.05 367.85', stroke: '#F0B34A' }),
      svg('path', { d: 'M99.17 303.95A164 164 0 0 1 219.11 96.20', stroke: '#F0B34A' }),
      svg('path', { d: 'M292.89 96.20A164 164 0 0 1 412.83 303.95', stroke: '#404040' }),
    ),
    svg('path', {
      d: 'M199 328V184L313 328V184',
      fill: 'none',
      stroke: '#F6F2E9',
      'stroke-width': 36,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  );

/** Words beside the turning logo, for a small part of a page that is still coming. */
export const waiting = (text) => h('span', { class: 'waiting' }, spinner(20), text);
/** The loading picture of a whole page. What is given comes below it, for when it takes long. */
export const loading = (...below) =>
  h('div', { class: 'loading', role: 'status', 'aria-label': 'Loading' }, spinner(72), below);

export function money(micro, places = 6) {
  const n = Math.floor(micro / 10 ** (6 - places));

  const part = String(n % 10 ** places)
    .padStart(places, '0')
    .replace(/0+$/, '');

  const whole = Math.floor(n / 10 ** places).toLocaleString('en-US');
  return part && places ? `${whole}.${part}` : whole;
}

/** An amount of a token, whose parts are millionths like those of NOID. */
export const units = (n) => {
  const v = BigInt(n);

  const part = String(v % 1_000_000n)
    .padStart(6, '0')
    .replace(/0+$/, '');

  return (v / 1_000_000n).toLocaleString('en-US') + (part && `.${part}`);
};

/** What was typed, in the smallest parts of a token, or zero. */
export const unitsOf = (text) => {
  const m = /^(\d{1,11})(?:\.(\d{1,6}))?$/.exec(text.trim().replace(/,/g, ''));
  return m ? BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0')) : 0n;
};

export const noidIcon = (size) => h('img', { src: '/noid.svg', alt: '', width: size, height: size });

export const noid = (micro, places = 2) => `${money(micro, micro < NOID / 100 ? 6 : places)} NOID`;
/* Whatever tells how much there is shows US dollars first, or the currency chosen in Settings, as an estimate, with the real amount below. What is typed, sent or signed shows the real amount first. When no newer price can be reached, the last one stays, with its date. */
const DAY = 86_400_000;
let price = null;

const isCurrency = (code) => code === 'USD' || Object.hasOwn(PER_DOLLAR, code);

/** What values can be shown in: the person's own currency, the most used ones, NOID, and all others by name. */
export function unitChoices() {
  const names = new Intl.DisplayNames('en', { type: 'currency' });
  const places = new Intl.DisplayNames('en', { type: 'region' });
  const named = (code) => ({
    value: code,
    label: names.of(code),
    code,
    words: COUNTRIES[code]
      .split(' ')
      .map((c) => places.of(c))
      .join(' '),
  });
  const first = [...new Set([homeCurrency(), ...COMMON])];
  const others = Object.keys(PER_DOLLAR)
    .filter((code) => !first.includes(code))
    .map(named)
    .sort((a, b) => a.label.localeCompare(b.label));
  return [...first.map(named), ['NOID', 'NOID'], ...others];
}
const COMMON = ['USD', 'EUR', 'GBP', 'JPY', 'CNY', 'INR', 'KES', 'NGN', 'ZAR', 'BRL', 'AED'];

/** With 'NOID' the real amount comes first, and its value goes below it. */
let unit = 'USD';
export const setUnit = (v) => {
  unit = v === 'NOID' || isCurrency(v) ? v : 'USD';
};
/** The price in the chosen currency. The price website knows some of them, the others follow from the dollar. */
const rate = () => {
  if (unit === 'NOID' || unit === 'USD') return ['USD', price.usd];
  return [unit, price.rates?.[unit.toLowerCase()] ?? price.usd * PER_DOLLAR[unit]];
};
/** Which day the exchange rate is from, where it is one of ours. */
export const rateDay = () => (PER_DOLLAR[unit] && !price?.rates?.[unit.toLowerCase()] ? TAKEN : null);

/** “$”, “£” and “¥” alone are for the currency that most people know by them. */
const sign = (currency) => {
  const [short] = (0)
    .toLocaleString('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    .match(/^[^\d\s]+/);
  return /[$£¥]|^kr$/.test(short) && !['USD', 'GBP', 'JPY'].includes(currency) ? 'symbol' : 'narrowSymbol';
};
const show = (v, currency, digits) =>
  v.toLocaleString('en-US', { style: 'currency', currency, currencyDisplay: sign(currency), ...digits });
export const rateText = () => {
  const [currency, v] = rate();
  return `1 NOID ≈ ${show(v, currency, { maximumSignificantDigits: 3 })}`;
};

/** Cents only matter for small amounts. Long ones are cut short, as in 4.55M, and sooner where the currency is written in letters. */
const digitsFor = (v, currency) => {
  const long = /^[A-Z]{3}/.test(show(0, currency)) ? 100_000 : 1_000_000;
  if (v >= long) return { notation: 'compact', maximumSignificantDigits: 3 };
  const digits = v >= 1000 ? 0 : 2;
  return { maximumFractionDigits: digits, minimumFractionDigits: digits };
};

export function usdText(micro) {
  if (!price || !(micro >= 0)) return '';

  const [currency, one] = rate();
  const v = (micro / NOID) * one;

  const old =
    Date.now() - price.at > DAY
      ? ` on ${new Date(price.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
      : '';

  return (
    (v > 0 && v < 0.01
      ? `≈ under ${show(0.01, currency, digitsFor(0.01, currency))}`
      : `≈ ${show(v, currency, digitsFor(v, currency))}`) + old
  );
}

export const usd = (micro) => h('small', { class: 'usd num', 'data-micro': String(micro ?? 'none') }, usdText(micro));
/** Roughly what the amount in a field is worth, small below it, while somebody types. */
export function worthOf(input, amount = () => parseMoney(input.value)) {
  const line = usd();
  line.show = () => {
    const micro = amount();
    line.dataset.micro = String(micro || 'none');
    line.textContent = micro ? usdText(micro) : '';
  };
  input.addEventListener('input', line.show);
  line.show();
  return line;
}
/** Dollars as the main figure. It is empty without a price, and then style.css shows the amount below it in its place. */
const mainUsd = (micro, name) =>
  h('span', { class: `${name} num main-usd`, 'data-micro': String(micro) }, usdText(micro));
/** The two lines of a value: the chosen one large, the other one small. */
const twoLines = (micro, name, real) =>
  unit === 'NOID'
    ? [h('span', { class: `${name} num main-usd` }, real), usd(micro)]
    : [mainUsd(micro, name), h('small', { class: 'num' }, real)];
export function setPrice(p) {
  price = p?.usd > 0 && Date.now() - p.at < 30 * DAY ? p : null;
  for (const e of document.querySelectorAll('[data-micro]'))
    e.textContent = usdText(Number(e.dataset.micro)) || (e.dataset.real ?? '');
}

/** Dollars within a line of text, or the real amount without a price. */
export const inUsd = (micro) =>
  unit === 'NOID'
    ? h('span', { class: 'num' }, noid(micro))
    : h('span', { class: 'num', 'data-micro': String(micro), 'data-real': noid(micro) }, usdText(micro) || noid(micro));

export const both = (micro, places) => h('span', { class: 'both' }, noid(micro, places), usd(micro));
/** The same for a balance: dollars first. */
export const dollarsFirst = (micro, real = noid(micro)) =>
  h('span', { class: 'both value' }, twoLines(micro, 'usd-first', real));
/** A balance as the largest figure of a card. */
export const bigValue = (micro, real = noid(micro)) =>
  h('div', { class: 'worth value' }, twoLines(micro, 'amount', real));
/** Large amounts with quieter decimals. */
export function amount(micro) {
  const [whole, part] = money(micro, 2).split('.');
  return h(
    'div',
    { class: 'worth' },
    h('span', { class: 'amount num' }, whole, h('span', {}, `${part ? `.${part}` : ''} NOID`)),
    usd(micro),
  );
}

export function parseMoney(text) {
  const s = String(text).trim().replace(/,/g, '');
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(s)) return null;
  const [a, b = ''] = s.split('.');
  return Number(a) * NOID + Number(b.padEnd(6, '0'));
}

export const PERIODS = [
  ['day', DAY_BLOCKS, 'per day'],
  ['week', DAY_BLOCKS * 7, 'per week'],
  ['30 days', DAY_BLOCKS * 30, 'every 30 days'],
  ['year', DAY_BLOCKS * 365, 'per year'],
];
export const periodText = (blocks) =>
  PERIODS.find((p) => p[1] === blocks)?.[2] ??
  (blocks % DAY_BLOCKS ? `per ${blocks.toLocaleString('en-US')} blocks` : `every ${blocks / DAY_BLOCKS} days`);
export function span(blocks) {
  const minutes = Math.max(1, Math.round((blocks * BLOCK_SECONDS) / 60));
  const days = Math.round(minutes / 1440);

  const say = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (minutes < 60) return say(minutes, 'minute');
  if (minutes < 48 * 60) return say(Math.round(minutes / 60), 'hour');
  return days < 90
    ? say(days, 'day')
    : days < 730
      ? say(Math.round(days / 30.44), 'month')
      : `${(days / 365.25).toFixed(1).replace(/\.0$/, '')} years`;
}

export const short = (a) => `${a.slice(0, 7)}…${a.slice(-5)}`;
export const explain = (e) => e?.message || 'Something went wrong.';

/** `more` is a button beside the message, which then stays a little longer. */
export function toast(message, more = null) {
  $('toast').replaceChildren(h('p', {}, message, more));
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('toast').replaceChildren(), more ? 10_000 : 4000);
}

/** A button that runs once at a time and reports any problem. Without network it waits and goes on by itself, unless its window is closed. */
export function action(
  label,
  run,
  { kind = '', disabled = false, busy = 'Working…', lead = null, problem = null } = {},
) {
  const button = h('button', { type: 'button', class: kind, disabled }, lead && icon(lead), h('span', {}, label));
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    button.lastChild.textContent = busy;
    const turning = spinner(20);
    button.prepend(turning);
    button.classList.add('busy');
    if (problem) problem.textContent = '';
    const around = button.closest('dialog');
    try {
      await keepTrying(run, {
        here: () => button.isConnected && (!around || around.open),
        waiting: () => (button.lastChild.textContent = 'Waiting for the network…'),
      });
    } catch (e) {
      if (e.quiet) return;
      if (problem) problem.textContent = explain(e);
      else toast(explain(e));
    } finally {
      turning.remove();
      button.classList.remove('busy');
      button.disabled = disabled;
      button.lastChild.textContent = label;
    }
  });
  return button;
}

export const iconButton = (name, label, run) =>
  h('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, onclick: run }, icon(name));
export const copyButton = (text, what = 'Address') =>
  iconButton('copy', `Copy ${what.toLowerCase()}`, async () => {
    try {
      await copyText(text);
      toast(`${what} copied.`);
    } catch {
      toast('Your browser blocked copying. Select the text instead.');
    }
  });
export function openDialog(title, body, ...buttons) {
  const d = $('dialog');
  d.replaceChildren(
    h('header', {}, h('h2', { id: 'dialog-title' }, title), iconButton('close', 'Close', closeDialog)),
    h('div', { class: 'body stack' }, body),
    ...(buttons.length ? [h('footer', {}, buttons)] : []),
  );
  if (!d.open) d.showModal();
}

export const closeDialog = () => $('dialog').close();
/** Where a dialog says what went wrong. */
export const problemLine = () => h('p', { class: 'bad', role: 'alert' });
export const button = (label, run, kind = '') => h('button', { type: 'button', class: kind, onclick: run }, label);
/** A line in a menu. All of them have a picture, so that their words start at the same place. */
export const menuButton = (pic, label, run) => h('button', { type: 'button', onclick: run }, icon(pic), label);
/** A ring that is filled as far as `share`, with something in the middle. */
export const ring = (share, ...middle) =>
  h(
    'span',
    { class: 'ring' },
    svg(
      'svg',
      { viewBox: '0 0 100 100', 'aria-hidden': 'true' },
      svg('circle', { cx: 50, cy: 50, r: 44 }),
      svg('circle', {
        cx: 50,
        cy: 50,
        r: 44,
        class: 'filled',
        pathLength: 100,
        'stroke-dasharray': `${Math.min(100, Math.max(0, share * 100))} 100`,
      }),
    ),
    h('span', {}, middle),
  );

/** A question with a few answers side by side. `options` holds [value, label]. */
export const choices = (title, name, options, value, pick) =>
  h(
    'fieldset',
    { class: 'choices' },
    h('legend', {}, title),
    options.map(([v, label]) =>
      h(
        'label',
        {},
        h('input', { type: 'radio', name, checked: String(v) === String(value), onchange: () => pick(v) }),
        h('span', {}, label),
      ),
    ),
  );

export const rows = (list) =>
  h(
    'dl',
    {},
    list.filter(Boolean).map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', { class: 'num' }, v))),
  );
/**
 * The title of a page that is opened from another one, with the way back where every app has it.
 * `up`: where Back leads for somebody who came here by a link.
 */
export const backTitle = (title, up = '/') =>
  h(
    'div',
    { class: 'back-title' },
    iconButton('left', 'Back', () => (history.length > 1 ? history.back() : replace(up))),
    h('h1', {}, title),
  );
export const card = (title, aside, ...body) =>
  h('section', { class: 'card' }, title && h('div', { class: 'card-head' }, h('h2', {}, title), aside), body);
export const empty = (name, text, ...more) =>
  h(
    'div',
    { class: 'empty' },
    name === 'loading' ? spinner(56) : h('span', { class: 'round' }, icon(name)),
    h('p', {}, text),
    more,
  );
export function menu(face, label, items, cls = '') {
  return h(
    'details',
    { class: `menu ${cls}` },
    h('summary', { 'aria-label': label }, face, icon('down')),
    h('div', { class: 'menu-list' }, items),
  );
}
document.addEventListener('click', (e) => {
  for (const m of document.querySelectorAll('details.menu[open]'))
    if (!m.contains(e.target) || e.target.closest('.menu-list a, .menu-list button')) m.open = false;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape')
    for (const m of document.querySelectorAll('details.menu[open]')) {
      m.open = false;
      m.firstChild.focus();
    }
});
