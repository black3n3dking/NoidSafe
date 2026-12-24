// Where to get the Windows and Android apps, and a check that a download is exactly the file we published.
import { DOWNLOADS, REPOSITORY } from './downloads.js';
import { published } from './fingerprint.js';
import { action, card, copyButton, h, icon } from './ui.js';

const APPS = [
  {
    id: 'windows',
    name: 'Windows',
    text: 'The strongest choice. Its code is on your computer, and it has its own Parano1d node.',
    note: 'For Windows 10 and 11. We have no publisher certificate yet, so Windows will say that it does not know us. Check the file below before you continue.',
  },
  {
    id: 'android',
    name: 'Android',
    text: 'NoidSafe on your phone, with its own code.',
    note: 'For Android 9 and newer. Your phone will ask whether you want to install apps from your browser.',
  },
];

const release = (version) => `https://github.com/${REPOSITORY}/releases/tag/v${version}`;
const address = ({ version, file }) => `https://github.com/${REPOSITORY}/releases/download/v${version}/${file}`;
const outside = { target: '_blank', rel: 'noopener noreferrer' };

function appCard({ id, name, text, note }) {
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
              h('a', { class: 'button primary', href: address(file), ...outside }, icon('in'), `Download for ${name}`),
            ),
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
            h(
              'p',
              { class: 'hint' },
              h('a', { href: release(file.version), ...outside }, 'See this release on GitHub'),
            ),
          ]
        : h('p', { class: 'hint' }, 'Not published yet. Only trust a download that this page links to.'),
    ),
  );
}

function checkCard() {
  const answer = h('p', { role: 'status' });
  const say = (kind, pic, text) => {
    answer.className = `notice ${kind}`;
    answer.replaceChildren(icon(pic), h('span', {}, text));
  };

  const pick = h('input', { type: 'file', accept: '.exe,.apk', 'aria-label': 'Choose the downloaded file' });

  return card(
    'Check your download',
    null,
    h(
      'div',
      { class: 'stack' },
      h('p', {}, 'Choose the file you downloaded. It is compared on this device and is not sent anywhere.'),
      pick,
      action(
        'Check this file',
        async () => {
          const [file] = pick.files;
          if (!file) throw new Error('Choose the file first.');
          const id = await published(await file.arrayBuffer());
          const app = APPS.find((a) => a.id === id);
          if (app) say('good', 'check', `This is NoidSafe for ${app.name}, version ${DOWNLOADS[id].version}.`);
          else
            say(
              'warn',
              'help',
              'This is not the current version of NoidSafe. It is either older or not ours, so do not open it. Download it again from this page.',
            );
        },
        { kind: 'primary', busy: 'Checking…' },
      ),
      answer,
      h(
        'p',
        { class: 'hint' },
        'The fingerprints are also in our public source code. For larger amounts, compare them there as well, because a website that was tampered with could show false ones.',
      ),
    ),
  );
}

export function getPage() {
  const some = REPOSITORY && APPS.some(({ id }) => DOWNLOADS[id]);

  return h(
    'div',
    { class: 'narrow stack' },
    h('div', { class: 'title-row' }, h('h1', {}, 'Get the app'), h('a', { class: 'button', href: '#/' }, 'Back')),
    APPS.map(appCard),
    some && checkCard(),
  );
}
