// Where to get the Windows and Android apps, and a check that a download is exactly the file we published.
import { SERVER } from './config.js';
import { DOWNLOADS, REPOSITORY } from './downloads.js';
import { published } from './fingerprint.js';
import { action, card, copyButton, h, icon } from './ui.js';

const APPS = [
  {
    id: 'windows',
    name: 'Windows',
    text: 'A full Parano1d node is inside. Once it has caught up, your own computer checks the blockchain.',
    note: 'For Windows 10 and 11. Windows will say that it does not know us yet, so check the file below first.',
    proof: 'The same file as on GitHub, checked by its fingerprint.',
  },
  {
    id: 'android',
    name: 'Android',
    text: 'You’re on the bus, and somebody you look after needs more this month. Open NoidSafe, read the request, give your approval.',
    note: 'For Android 9 and newer.',
    proof: 'Signed with our key. The same file as on GitHub, checked by its fingerprint.',
  },
];

const release = (version) => `https://github.com/${REPOSITORY}/releases/tag/v${version}`;
const outside = { target: '_blank', rel: 'noopener noreferrer' };

function appCard({ id, name, text, note, proof }) {
  const file = REPOSITORY && DOWNLOADS[id];

  return card(
    name,
    null,
    h(
      'div',
      { class: 'stack' },
      h('p', {}, text),
      file
        ? [
            h(
              'div',
              { class: 'buttons' },
              h(
                'a',
                { class: 'button primary', href: `${SERVER}/download/${file.file}`, ...(SERVER && outside) },
                icon('download'),
                `Download for ${name}`,
              ),
            ),
            h('p', { class: 'verified' }, h('span', { class: 'tag good' }, icon('check'), 'Verified'), proof),
            h('p', { class: 'hint' }, `Version ${file.version}, ${Math.ceil(file.size / 1_000_000)} MB. ${note}`),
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
            h('p', { class: 'hint' }, h('a', { href: release(file.version), ...outside }, 'Also on GitHub')),
          ]
        : h('p', { class: 'hint' }, 'Not published yet.'),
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
      h('p', {}, 'Choose the file you downloaded. It stays on this device.'),
      pick,
      action(
        'Verify file',
        async () => {
          const [file] = pick.files;
          if (!file) throw new Error('Choose the file first.');
          const id = await published(await file.arrayBuffer());
          const app = APPS.find((a) => a.id === id);
          if (app) say('good', 'check', `This is NoidSafe for ${app.name}, version ${DOWNLOADS[id].version}.`);
          else say('warn', 'help', 'Not the current NoidSafe. Do not open it. Download it again from this page.');
        },
        { kind: 'primary', busy: 'Checking…' },
      ),
      answer,
      h('p', { class: 'hint' }, 'For larger amounts, also compare the fingerprint in our public source code.'),
    ),
  );
}

export function getPage() {
  const some = REPOSITORY && APPS.some(({ id }) => DOWNLOADS[id]);

  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'title-row' }, h('h1', {}, 'Get the app'), h('a', { class: 'button', href: '/' }, 'Back')),
    APPS.map(appCard),
    some && checkCard(),
  );
}
