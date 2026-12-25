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
export function footer({ settings = true, help = '/help' } = {}) {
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
    h('a', { href: help }, 'Help'),
    mail,
    desktop ? h('span', {}, `v${VERSION}`) : web(`v${VERSION}`, '', icon('github')),
  );
}

const TOPICS = [
  [
    'Safes',
    [
      ['What is a safe?', 'Money with a spending limit. Nobody can change the rules.'],
      ['What is a guardian?', 'Approves larger payments. Can never take money.'],
      ['How do I send more than the limit?', 'Send it. Every guardian must approve.'],
      ['How does the recipient add the safe?', 'It appears by itself: View, then Add safe. Or send them the code.'],
      ['Can I add money later?', 'Yes. Each deposit has its own limit, so more can be spent.'],
      ['When is a new safe ready?', 'After about a minute.'],
      ['Why not the full limit in one payment?', 'The network fee counts too.'],
      ['What happens at the end date?', 'The chosen person collects what is left.'],
      ['Can I change or cancel a safe?', 'No. Try the demo first.'],
    ],
  ],
  [
    'Security',
    [
      ['I lost my device', 'Import wallet with your recovery phrase. Sync off? Add your backup file.'],
      ['I forgot my password', 'Import with your recovery phrase and set a new one.'],
      [
        'I lost my recovery phrase',
        'Back up again now: Settings, Backup. Without password and device, the wallet is gone.',
      ],
      [
        'My wallet was stolen',
        'Move your money to a new wallet at once. Tell your guardians to approve nothing. The thief can still spend up to each safe’s limit.',
      ],
      [
        'Phrase, file, code, address?',
        'Phrase: full access, never share. File: your safes list. Code: shares one safe. Address: to get paid.',
      ],
      ['What can NoidSafe see?', 'Which addresses and safes your app asks about. Never your key or your list.'],
      ['A guardian does not answer', 'The limit still works. Larger amounts stay locked.'],
      ['What if NoidSafe shuts down?', 'Your safes are on the blockchain. The apps work without us.'],
      ['Has NoidSafe been audited?', 'Not yet. Only put in what you can afford to lose.'],
    ],
  ],
  [
    'Payments',
    [
      ['How do I get NOID?', 'Share your address (Receive), mine it, or buy it on an exchange. We never sell NOID.'],
      [
        'Can I pay offline?',
        'Yes. Scan their Receive code, sign, and let them scan yours. One of you must go online within about an hour.',
      ],
      ['Is an offline payment safe to accept?', 'Only once confirmed. Until then it can be spent elsewhere.'],
      ['Why is my payment pending?', 'It takes a minute or two.'],
      [
        'Can I run my own node?',
        'Windows: built in. Android: in the app with its own node, under Settings, Network. It needs about 2 GB of free memory.',
      ],
      ['Where can I check a payment?', 'Open it, then View on explorer.'],
      ['Does NOID keep its value?', 'Nobody can promise that.'],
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
