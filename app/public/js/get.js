// Where to get the Windows and Android apps, and a check that a download is exactly the file we published.
import { DOWNLOADS, REPOSITORY } from './downloads.js';
import { published, releaseFile } from './fingerprint.js';
import { action, card, copyButton, h, icon } from './ui.js';

const APPS = [
  { id: 'windows', name: 'Windows', text: 'With its own node.', note: 'Windows 10 and 11' },
  { id: 'android', name: 'Android', text: 'Small and fast.', note: 'Android 9 and newer' },
  {
    id: 'androidNode',
    name: 'Android with node',
    text: 'Also works when every server is down.',
    note: 'Android 9 and newer, 2 GB of free memory',
  },
];

const release = (version) => `https://github.com/${REPOSITORY}/releases/tag/v${version}`;
const outside = { target: '_blank', rel: 'noopener noreferrer' };

function appCard({ id, name, text, note }) {
  const file = REPOSITORY && DOWNLOADS[id];
  const about = h(
    'div',
    { class: 'stack tight' },
    h('h2', {}, name),
    h('p', { class: 'muted' }, text),
    h('small', { class: 'hint' }, file ? `${note}, ${Math.ceil(file.size / 1_000_000)} MB` : 'Not published yet.'),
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
          href: releaseFile(REPOSITORY, file),
          rel: 'noreferrer',
          'aria-label': `Download for ${name}`,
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
      h('p', { class: 'hint' }, h('a', { href: release(file.version), ...outside }, 'See it on GitHub')),
    ),
  );
}

function checkCard() {
  const answer = h('p', { role: 'status' });
  const say = (kind, pic, text) => {
    answer.className = `notice ${kind}`;
    answer.replaceChildren(icon(pic), h('span', {}, text));
  };

  const pick = h('input', { type: 'file', accept: '.exe,.apk', 'aria-label': 'Choose file' });

  return card(
    'Verify download',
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
  );
}

/** The app for the device somebody is on comes first. */
const yoursFirst = () => (/Android/i.test(navigator.userAgent) ? [...APPS.slice(1), APPS[0]] : APPS);

export function getPage() {
  const some = REPOSITORY && APPS.some(({ id }) => DOWNLOADS[id]);

  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'title-row' }, h('h1', {}, 'Get the app'), h('a', { class: 'button', href: '/' }, 'Back')),
    some &&
      h(
        'p',
        { class: 'verified' },
        h('span', { class: 'tag good' }, icon('check'), 'Official release'),
        'From our GitHub',
      ),
    yoursFirst()
      .filter(({ id }) => id !== 'androidNode' || DOWNLOADS[id])
      .map(appCard),
    h('p', { class: 'hint' }, 'iPhone, Mac, Linux: use the browser.'),
    some && checkCard(),
  );
}
