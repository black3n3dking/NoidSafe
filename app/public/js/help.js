// Questions people ask, answered in the app itself, so Help also works offline and without NoidSafe's servers.
import { EXPLORER } from './explorer.js';
import { copyText, desktop, openHelp } from './platform.js';
import { VERSION } from './version.js';
import { action, backTitle, card, h, icon, toast } from './ui.js';

const EMAIL = 'info@noidsafe.com';
const MAIL = `mailto:${EMAIL}?subject=NoidSafe%20question`;
const DOCS = 'https://docs.parano1d.org/getting-started/wallet';

/** Below every page. The desktop app opens no websites, so it shows only what works there. */
export function footer({ settings = true, help = '/help', privacy = '/privacy' } = {}) {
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
    !desktop && h('a', { href: EXPLORER, target: '_blank', rel: 'noopener noreferrer' }, 'Block explorer'),
    settings && h('a', { href: '/wallet' }, 'Settings'),
    h('a', { href: help }, 'Help'),
    h('a', { href: privacy }, 'Privacy'),
    mail,
    h('span', {}, `v${VERSION}`),
  );
}

/** The page where NOID is traded. We earn nothing from it. */
const buyLink = () =>
  h(
    'a',
    {
      href: 'https://safetrade.com/exchange/NOID-USDT',
      target: '_blank',
      rel: 'noopener noreferrer',
      onclick:
        openHelp &&
        ((e) => {
          e.preventDefault();
          openHelp('buy').catch(() => toast('This could not be opened.'));
        }),
    },
    'Get NOID on SafeTrade',
    icon('out'),
  );

/** [address, name, icon, questions]. Every topic is one screen, so nobody has to search a long list. */
const TOPICS = [
  [
    'safes',
    'Safes',
    'wallet',
    [
      ['What is a safe?', 'Money with a spending limit. Nobody can change the rules.'],
      ['What is a guardian?', 'Approves larger payments. Can never take money.'],
      ['When is a new safe ready?', 'After about a minute.'],
      ['How does the recipient add the safe?', 'It appears by itself: View, then Add safe. Or send them the code.'],
      ['Can I change or cancel a safe?', 'No. Try the demo first.'],
    ],
  ],
  [
    'spending',
    'Spending from a safe',
    'out',
    [
      ['How do I send more than the limit?', 'Send it. Every guardian must approve.'],
      ['Why not the full limit in one payment?', 'The network fee counts too.'],
      ['A guardian does not answer', 'The limit still works. Larger amounts stay locked.'],
      [
        'Can I add money later?',
        'Yes. Open the safe, then Receive. The limit stays the same: the new money lasts longer.',
      ],
      [
        'Can I start with nothing?',
        'Yes. Enter the full amount as your goal, and add money when you have it. Each time at least one limit.',
      ],
      ['What happens at the end date?', 'The chosen person collects what is left.'],
    ],
  ],
  [
    'payments',
    'Payments',
    'swap',
    [
      [
        'How do I get NOID?',
        'Buy it on SafeTrade, an independent exchange, mine it, or share your address (Receive). We never sell NOID.',
        buyLink,
      ],
      ['Why is my payment pending?', 'It takes a minute or two.'],
      ['Where can I check a payment?', 'Open it, then View on explorer.'],
      [
        'Can I pay without internet?',
        'Yes, from your wallet. They open Receive, you scan their code and sign, and they scan yours. One of you must go online within about an hour.',
      ],
      [
        'How do I swap?',
        'Open Swap, choose two tokens and an amount. You always see the least you get. Below that, nothing is swapped. Max slippage is how much worse than the price of this moment it may get.',
      ],
      ['Is an offline payment safe to accept?', 'Only once confirmed. Until then it can be spent elsewhere.'],
    ],
  ],
  [
    'lost',
    'Lost or stolen',
    'key',
    [
      ['I lost my device', 'Import wallet with your recovery phrase. Sync off? Add your backup file.'],
      [
        'I lost my passkey',
        'Import with your recovery phrase. Every wallet has one: Settings, Backup. Write it down before you need it.',
      ],
      ['I forgot my password', 'Import with your recovery phrase and set a new one.'],
      [
        'I lost my recovery phrase',
        'Back up again now: Settings, Backup. Without it, your device and your passkey, the wallet is gone.',
      ],
      [
        'My wallet was stolen',
        'Move your money to a new wallet at once. Tell your guardians to approve nothing. The thief can still spend up to each safe’s limit.',
      ],
    ],
  ],
  [
    'safety',
    'Is it safe?',
    'lock',
    [
      ['Has NoidSafe been audited?', 'So far only by the latest AI models. Only put in what you can afford to lose.'],
      ['What if NoidSafe shuts down?', 'Your safes are on the blockchain. The apps work without us.'],
      ['What can NoidSafe see?', 'Which addresses and safes your app asks about. Never your key or your list.'],
      [
        'What is a passkey?',
        'Your fingerprint, face or device PIN in place of a password. Apple or Google can bring it to your other devices.',
      ],
      [
        'Phrase, file, code, address?',
        'Phrase: full access, never share. File: your safes list. Code: shares one safe. Address: to get paid.',
      ],
    ],
  ],
  [
    'app',
    'Accounts and apps',
    'user',
    [
      [
        'Can I have several accounts?',
        'Yes, for free. On Home, tap your account, then Add account. All of them use the same recovery phrase.',
      ],
      [
        'Can I run my own node?',
        'Yes. On a computer: built into the app. Android: in the app with a node. It starts by itself when no server answers, or choose it in Settings, Network. The phone needs 4 GB of memory.',
      ],
      [
        'Android says “App not installed”',
        'The download was damaged. Delete the file and download it again. If Play Protect asks, choose Scan app.',
      ],
    ],
  ],
];

/** Links to one answer: /help/noid opens it. */
const DIRECT = { noid: 'How do I get NOID?' };

export function helpPage(wanted) {
  const direct = Object.hasOwn(DIRECT, wanted ?? '') ? DIRECT[wanted] : null;
  const topic = TOPICS.find(([id, , , list]) => id === wanted || list.some(([q]) => q === direct));

  if (topic) {
    const [, name, , list] = topic;
    const shown = ([q, a, link]) =>
      h(
        'details',
        { name: 'help', open: q === direct }, // one at a time
        h('summary', {}, h('span', {}, q), icon('down')),
        h('p', {}, a),
        link && h('p', {}, link()),
      );
    return h(
      'div',
      { class: 'stack help' },
      backTitle(name, '/help'),
      h('section', { class: 'card flush' }, list.map(shown)),
    );
  }
  if (wanted === 'contact') return contactPage();

  return h(
    'div',
    { class: 'stack help' },
    backTitle('Help'),
    h(
      'nav',
      { class: 'card flush setting-list', 'aria-label': 'Help topics' },
      [...TOPICS, ['contact', 'Contact support', 'pen']].map(([id, name, pic]) =>
        h('a', { class: 'line', href: `/help/${id}` }, icon(pic), name, icon('right')),
      ),
    ),
  );
}

function contactPage() {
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
    backTitle('Contact support', '/help'),
    card(
      EMAIL,
      null,
      h(
        'div',
        { class: 'stack' },
        h('p', { class: 'notice warn' }, icon('lock'), 'Never share your recovery phrase or password. We never ask.'),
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
        ),
      ),
    ),
    h('p', { class: 'center' }, outside('About Parano1d', DOCS, 'docs', 'help', 'plain')),
  );
}

/** Who sees what, in short. SECURITY.md has all of it. */
export function privacyPage() {
  const part = (pic, title, short, ...lines) =>
    h(
      'details',
      { name: 'privacy' }, // one at a time
      h('summary', {}, icon(pic), h('span', { class: 'two' }, title, h('small', {}, short)), icon('down')),
      h(
        'ul',
        {},
        lines.map((l) => h('li', {}, l)),
      ),
    );

  return h(
    'div',
    { class: 'stack help' },
    backTitle('Privacy'),
    h(
      'section',
      { class: 'card flush privacy' },
      part(
        'lock',
        'Your keys',
        'Stay on your device',
        'Recovery phrase, private key and password. We never receive them and cannot restore them.',
        'Camera pictures. Used only while you scan.',
      ),
      part(
        'eye',
        'What we see',
        'Addresses the app asks about. No log.',
        'Your internet address, and the wallet and safe addresses the app asks about. We keep no log.',
        'Your safes and contacts, encrypted on your device first. You can turn this off.',
      ),
      part(
        'globe',
        'What others see',
        'Payments are public',
        'Payments and safes are public on the blockchain.',
        'Cloudflare hosts this website.',
        'Parano1d nodes and websites, noidexplorer.org and CoinGecko give balances, tokens, transactions and prices.',
        'Installed apps look for updates twice a day where the downloads are hosted. You can turn this off.',
      ),
      part(
        'check',
        'No ads, no tracking',
        'And no account',
        'Independent. Not run by Parano1d, an exchange or another wallet.',
        'We never ask for your recovery phrase.',
        `Questions: ${EMAIL}`,
      ),
    ),
  );
}
