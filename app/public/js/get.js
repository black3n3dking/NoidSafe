// Where to get the apps, and a check that a download is exactly the file we published.
import { DOWNLOADS } from './downloads.js';
import { published } from './fingerprint.js';
import { openDownload } from './loading.js';
import { alone, installed } from './platform.js';
import { action, backTitle, card, copyButton, h, icon } from './ui.js';

const APPS = [
  { id: 'windows', name: 'Windows', text: 'With its own node.', note: 'Windows 10 and 11' },
  {
    id: 'mac',
    name: 'Mac Lite',
    text: 'Small and fast.',
    note: 'macOS 11 and newer',
    chips: { macAppleLite: 'Apple chip', macIntelLite: 'Intel chip' },
  },
  {
    id: 'macNode',
    name: 'Mac with node',
    text: 'Also works when every server is down.',
    note: 'macOS 11 and newer, 4 GB of memory',
    chips: { macApple: 'Apple chip', macIntel: 'Intel chip' },
  },
  { id: 'android', name: 'Android Lite', text: 'Small and fast.', note: 'Android 9 and newer' },
  {
    id: 'androidNode',
    name: 'Android with node',
    text: 'Also works when every server is down.',
    note: 'Android 9 and newer, 4 GB of memory',
  },
];

/** The server knows where the files are. An installed app has no server of its own, so it asks ours. */
const HOME = installed ? 'https://app.noidsafe.com' : '';
const download = ({ file }) => `${HOME}/download/${file}`;

/* The Mac apps are published by themselves, so the server knows the newest ones, and this page asks for them. */
let list = DOWNLOADS;
let known = 'asking'; // then yes, no or alone
async function look() {
  try {
    if (alone.get()) return (known = 'alone');
    const answer = await fetch(`${HOME}/downloads`, { signal: AbortSignal.timeout(15_000) });
    if (!answer.ok) throw new Error('No answer.');
    list = await answer.json();
    known = 'yes';
  } catch {
    if (known !== 'yes') known = 'no';
  }
}

const MISSING = {
  asking: 'Looking for the newest version…',
  yes: 'Coming with the next version.',
  no: 'Waiting for the network…',
  alone: 'This app does without our server.',
};

function macCard({ name, text, note, chips }) {
  const files = Object.entries(chips).filter(([id]) => list[id]);
  const about = h(
    'div',
    { class: 'stack tight' },
    h('h2', {}, name),
    h('p', { class: 'muted' }, text),
    h(
      'small',
      { class: 'hint' },
      files.length ? `${note}, ${Math.ceil(list[files[0][0]].size / 1_000_000)} MB` : `${note}. ${MISSING[known]}`,
    ),
  );
  if (!files.length) return card(null, null, about);

  return card(
    null,
    null,
    h(
      'div',
      { class: 'stack' },
      about,
      h(
        'div',
        { class: 'buttons' },
        files.map(([id, chip]) =>
          h(
            'a',
            {
              class: 'button',
              href: download(list[id]),
              rel: 'noreferrer',
              'aria-label': `Download for ${name}, ${chip}`,
            },
            icon('download'),
            chip,
          ),
        ),
      ),
    ),
    fingerprints(files.map(([id, chip]) => [chip, list[id]])),
  );
}

const fingerprints = (files) =>
  h(
    'details',
    { class: 'more' },
    h('summary', {}, files.length > 1 ? 'Verify these files' : 'Verify this file'),
    files.map(([label, { sha256 }]) =>
      h(
        'div',
        { class: 'line contact' },
        h('span', { class: 'stack tight' }, h('strong', {}, label), h('small', { class: 'mono wrap' }, sha256)),
        copyButton(sha256),
      ),
    ),
  );

function appCard(app) {
  if (app.chips) return macCard(app);
  const { id, name, text, note } = app;
  const file = list[id];
  const about = h(
    'div',
    { class: 'stack tight' },
    h('h2', {}, name),
    h('p', { class: 'muted' }, text),
    h(
      'small',
      { class: 'hint' },
      file ? `${note}, ${Math.ceil(file.size / 1_000_000)} MB` : `${note}. Coming with the next version.`,
    ),
  );
  if (!file) return card(null, null, about);

  return card(
    null,
    null,
    h(
      'div',
      { class: 'app-row' },
      about,
      h(
        'a',
        {
          class: 'button',
          href: download(file),
          rel: 'noreferrer',
          'aria-label': `Download for ${name}`,
          // Browsers on phones sometimes call a broken download finished. So the page loads it in pieces, and checks it.
          onclick:
            id.startsWith('android') &&
            !installed &&
            ((e) => {
              e.preventDefault();
              openDownload(file, download(file));
            }),
        },
        icon('download'),
        'Download',
      ),
    ),
    fingerprints([['Fingerprint (SHA-256)', file]]),
  );
}

function checkCard() {
  const answer = h('p', { role: 'status' });
  const say = (kind, pic, text) => {
    answer.className = `notice ${kind}`;
    answer.replaceChildren(icon(pic), h('span', {}, text));
  };

  const pick = h('input', { type: 'file', accept: '.exe,.dmg,.apk', 'aria-label': 'Choose file' });

  return h(
    'details',
    { class: 'more-options' },
    h('summary', {}, 'Verify a download'),
    card(
      null,
      null,
      h(
        'div',
        { class: 'stack' },
        h('p', { class: 'muted' }, 'The file stays on this device.'),
        pick,
        action(
          'Verify file',
          async () => {
            const [file] = pick.files;
            if (!file) throw new Error('Choose the file first.');
            const id = await published(await file.arrayBuffer(), list);
            const app = APPS.find((a) => a.id === id || a.chips?.[id]);
            if (app) say('good', 'check', `This is NoidSafe for ${app.name}, version ${list[id].version}.`);
            else say('warn', 'help', 'Not our current file. Do not open it.');
          },
          { busy: 'Checking…' },
        ),
        answer,
      ),
    ),
  );
}

/** Which apps are for this device. An iPad calls itself a Mac, but no Mac has a touch screen. */
function device() {
  if (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) return null;
  const [found] = /Android|Macintosh|Windows/.exec(navigator.userAgent) ?? [];
  return { Android: 'android', Macintosh: 'mac', Windows: 'windows' }[found] ?? null;
}

export function getPage() {
  const page = h('div', {}, body());
  const ask = async () => {
    const before = known;
    await look();
    if (known !== before) page.replaceChildren(body());
    if (known === 'no') setTimeout(() => page.isConnected && ask(), 10_000);
  };
  ask();
  return page;
}

function body() {
  const all = APPS.filter(({ id, chips }) => chips || ['windows', 'android'].includes(id) || list[id]);
  const here = device();
  const yours = all.filter(({ id }) => here && id.startsWith(here));
  const others = all.filter((app) => !yours.includes(app));
  const without = 'iPhone, iPad and Linux: use the browser.';
  const macHelp = (apps) =>
    apps.some(({ chips }) => Object.keys(chips ?? {}).some((id) => list[id])) && [
      h('p', { class: 'hint inset' }, 'Which chip? Apple menu, About This Mac.'),
      h('p', { class: 'hint inset' }, 'First start: System Settings, Privacy & Security, Open Anyway.'),
    ];

  return h(
    'div',
    { class: 'stack' },
    backTitle('Get the app'),
    !yours.length && h('p', { class: 'notice' }, icon('help'), without),
    yours.map(appCard),
    macHelp(yours),
    h(
      'details',
      { class: 'more-options', open: !yours.length },
      h('summary', {}, yours.length ? 'Other devices' : 'Apps'),
      h(
        'div',
        { class: 'stack' },
        others.map(appCard),
        macHelp(others),
        yours.length > 0 && h('p', { class: 'hint inset' }, without),
      ),
    ),
    all.some(({ id }) => list[id]) && checkCard(),
  );
}
