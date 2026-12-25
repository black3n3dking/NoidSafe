// Questions people ask, answered in the app itself, so Help also works offline and without NoidSafe's servers.
import { EXPLORER } from './explorer.js';
import { copyText, desktop, openHelp } from './platform.js';
import { replace } from './pages.js';
import { VERSION } from './version.js';
import { action, card, h, icon, toast } from './ui.js';

const EMAIL = 'info@noidsafe.com';
const MAIL = `mailto:${EMAIL}?subject=NoidSafe%20question`;
const SOURCE = 'https://github.com/black3n3dking/NoidSafe';
const DOCS = 'https://docs.parano1d.org/getting-started/wallet';

/** Below every page. The Windows app opens no websites, so it shows only what works there. */
export function footer({ settings = true } = {}) {
  const web = (label, path, ...lead) =>
    h('a', { href: SOURCE + path, target: '_blank', rel: 'noopener' }, ...lead, label);

  const mail = h(
    'a',
    {
      href: MAIL,
      onclick: desktop
        ? (e) => {
            e.preventDefault();
            openHelp('email').catch(() => toast('This could not be opened.'));
          }
        : null,
    },
    EMAIL,
  );

  return h(
    'footer',
    { class: 'foot' },
    h('span', {}, '© 2026 NoidSafe'),
    !desktop && web('Security and privacy', '/blob/main/SECURITY.md'),
    !desktop && web('License', '/blob/main/LICENSE'),
    !desktop && h('a', { href: EXPLORER, target: '_blank', rel: 'noopener noreferrer' }, 'Block explorer'),
    settings && h('a', { href: '/wallet/appearance' }, 'Preferences'),
    h('a', { href: '/help' }, 'Help'),
    mail,
    desktop ? h('span', {}, `v${VERSION}`) : web(`v${VERSION}`, '', icon('github')),
  );
}

const TOPICS = [
  [
    'Safes',
    [
      ['When can I use a new safe?', 'Usually within a minute, once the network has confirmed it.'],
      [
        'How does the recipient add the safe?',
        'The safe shows up in their NoidSafe by itself. They open the notification, choose View, then Add safe. If it does not show up, send them the safe’s code.',
      ],
      ['Why can I not take the full limit in one payment?', 'The network fee counts toward the limit too.'],
      [
        'How do I send more than the limit?',
        'Send the larger amount, and each guardian approves it in turn. Without guardians it is not possible.',
      ],
      ['What happens at the end date?', 'The person named in the safe can collect the remaining funds.'],
    ],
  ],
  [
    'Security',
    [
      ['Can I change or cancel a safe?', 'No. Try demo mode or a small amount first.'],
      [
        'What if I lose my device?',
        'Choose “Import wallet” on another device and enter your recovery phrase. If online sync was off, add your backup file too.',
      ],
      [
        'Recovery phrase, backup file, safe code or address?',
        'Recovery phrase: full access to your wallet, never share it. Backup file: your list of safes. Safe code: shares one safe. Address: receives funds.',
      ],
      ['Why do I have to confirm my recovery phrase again?', 'To make sure you still have it.'],
      [
        'What if my wallet is stolen?',
        'What is in the wallet, and up to the limit from your safes, again each time it resets. Move your wallet’s money to a new wallet at once, and tell your guardians to approve nothing. A safe cannot be moved.',
      ],
      [
        'Can NoidSafe see my safes?',
        'We cannot open your list. But our server, and the public nodes behind it, see which addresses and safes your app asks about. The Windows app can use only its own node instead.',
      ],
      [
        'What if I forget my password?',
        'Restore the wallet with your recovery phrase and set a new password. We cannot reset it.',
      ],
      [
        'What if I lose my recovery phrase?',
        'With your device and password, back up again now: Wallet settings, then Backup. Without them, nobody can bring the wallet back.',
      ],
      ['What if a guardian does not respond?', 'The limit keeps working. Larger amounts stay locked until the end.'],
      [
        'What if NoidSafe shuts down?',
        'Your safes are on the Parano1d blockchain, not with us. The Windows app works without our servers.',
      ],
    ],
  ],
  [
    'Other',
    [
      [
        'Can I pay without internet?',
        'Yes. The person you pay chooses Receive, then Request amount. Scan the code with Send, sign, and hand them the payment file, for example with Quick Share. It is sent when one of you is online, which must be within about an hour.',
      ],
      [
        'Is a payment without internet safe to accept?',
        'Only once the network has confirmed it. Until then the same money can still be spent elsewhere. If you do not know the person, wait for the confirmation.',
      ],
      [
        'Why is my transaction pending?',
        'It usually takes a minute or two. You can close NoidSafe meanwhile. If it fails, the money stays where it was.',
      ],
      [
        'Can I check a transaction on the blockchain?',
        'Yes. Open the transaction and choose “View on explorer”. It opens noidexplorer.org, an independent website.',
      ],
      ['Does NOID keep its value?', 'Nobody can promise that. The price of NOID can rise or fall.'],
      ['Has NoidSafe been audited?', 'Not yet. Only put in what you can afford to lose.'],
    ],
  ],
];

export function helpPage() {
  const outside = (label, href, name, pic, kind = '') =>
    h(
      'a',
      {
        class: `button ${kind}`,
        href,
        target: name === 'docs' ? '_blank' : null,
        rel: 'noopener',
        onclick: desktop
          ? (e) => {
              e.preventDefault();
              openHelp(name).catch(() => toast('This could not be opened. Copy the address instead.'));
            }
          : null,
      },
      icon(pic),
      label,
    );

  return h(
    'div',
    { class: 'stack help' },
    h(
      'div',
      { class: 'title-row' },
      h('h1', {}, 'Help'),
      h('button', { type: 'button', onclick: () => (history.length > 1 ? history.back() : replace('/')) }, 'Back'),
    ),
    TOPICS.map(([title, list]) =>
      h(
        'section',
        { class: 'card flush' },
        h('h2', {}, title),
        list.map(([q, a]) => h('details', {}, h('summary', {}, h('span', {}, q), icon('down')), h('p', {}, a))),
      ),
    ),
    card(
      'Contact support',
      null,
      h(
        'div',
        { class: 'stack' },
        h('p', {}, 'Email ', h('strong', {}, EMAIL), '. Tell us what you did and what you saw.'),
        h(
          'p',
          { class: 'notice warn' },
          icon('lock'),
          h(
            'span',
            {},
            h('strong', {}, 'Never share your recovery phrase or password. '),
            'We will never ask for them. Anyone who does is trying to steal your money.',
          ),
        ),
        h(
          'div',
          { class: 'buttons' },
          outside('Send email', MAIL, 'email', 'pen', 'primary'),
          action(
            'Copy address',
            async () => {
              await copyText(EMAIL);
              toast('Email address copied.');
            },
            { lead: 'copy' },
          ),
          outside('About Parano1d', DOCS, 'docs', 'help'),
        ),
      ),
    ),
  );
}
