// Where to get the apps, and a check that a download is exactly the file we published.
import { DOWNLOADS } from './downloads.js';
import { published } from './fingerprint.js';
import { openDownload } from './loading.js';
import { installed } from './platform.js';
import { action, backTitle, card, copyButton, h, icon } from './ui.js';

const APPS = [
  { id: 'windows', name: 'Windows', text: 'With its own node.', note: 'Windows 10 and 11' },
  { id: 'macApple', name: 'Mac', text: 'With its own node.', note: 'Apple chip, macOS 11 and newer' },
  { id: 'macIntel', name: 'Mac, Intel', text: 'With its own node.', note: 'Intel chip, macOS 11 and newer' },
  { id: 'android', name: 'Android Lite', text: 'Small and fast.', note: 'Android 9 and newer' },
  {
    id: 'androidNode',
    name: 'Android with node',
    text: 'Also works when every server is down.',
    note: 'Android 9 and newer, 4 GB of memory',
  },
];

/** The server knows where the file is. An installed app has no server of its own, so it asks ours. */
const download = ({ file }) => `${installed ? 'https://app.noidsafe.com' : ''}/download/${file}`;

function appCard({ id, name, text, note }) {
  const file = DOWNLOADS[id];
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
    h(
      'details',
      { class: 'more' },
      h('summary', {}, 'Verify this file'),
      h(
        'div',
        { class: 'line contact' },
        h(
          'span',
          { class: 'stack tight' },
          h('strong', {}, 'Fingerprint (SHA-256)'),
          h('small', { class: 'mono wrap' }, file.sha256),
        ),
        copyButton(file.sha256),
      ),
    ),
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
            const id = await published(await file.arrayBuffer());
            const app = APPS.find((a) => a.id === id);
            if (app) say('good', 'check', `This is NoidSafe for ${app.name}, version ${DOWNLOADS[id].version}.`);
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
  const all = APPS.filter(({ id }) => ['windows', 'macApple', 'android'].includes(id) || DOWNLOADS[id]);
  const here = device();
  const yours = all.filter(({ id }) => here && id.startsWith(here));
  const others = all.filter((app) => !yours.includes(app));
  const without = 'iPhone, iPad and Linux: use the browser.';
  const macHelp = (apps) =>
    apps.some(({ id }) => id.startsWith('mac') && DOWNLOADS[id]) && [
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
    all.some(({ id }) => DOWNLOADS[id]) && checkCard(),
  );
}
