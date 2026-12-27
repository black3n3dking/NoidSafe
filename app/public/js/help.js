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

const TOPICS = [
  [
    'Safes',
    [
      ['What is a safe?', 'A timelock safe with periodic releases like a salary. Nobody can change the rules.'],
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
      [
        'What is a passkey?',
        'Your fingerprint, face or device PIN in place of a password. Apple or Google can bring it to your other devices.',
      ],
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
      [
        'How do I get NOID?',
        'Buy it on SafeTrade, an independent exchange, mine it, or share your address (Receive). We never sell NOID.',
        buyLink,
      ],
      [
        'Can I pay without internet?',
        'Yes, from your wallet. They open Receive, you scan their code and sign, and they scan yours. One of you must go online within about an hour.',
      ],
      ['Is an offline payment safe to accept?', 'Only once confirmed. Until then it can be spent elsewhere.'],
      [
        'Can I have several accounts?',
        'Yes. Open the wallet menu and choose Add account. One recovery phrase brings them all back.',
      ],
      ['Why is my payment pending?', 'It takes a minute or two.'],
      [
        'Can I run my own node?',
        'Yes. On a computer: built into the app. Android: in the app with a node. Choose it in Settings, Network. The phone needs 4 GB of memory.',
      ],
      ['Where can I check a payment?', 'Open it, then View on explorer.'],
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
  const shown = ([q, a, link]) => {
    const item = h(
      'details',
      { open: q === direct },
      h('summary', {}, h('span', {}, q), icon('down')),
      h('p', {}, a),
      link && h('p', {}, link()),
    );
    if (q === direct) setTimeout(() => item.scrollIntoView({ block: 'center' }));
    return item;
  };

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
    backTitle('Help'),
    TOPICS.map(([title, list]) => h('section', { class: 'card flush' }, h('h2', {}, title), list.map(shown))),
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

/** Who sees what, in short. SECURITY.md has all of it. */
export function privacyPage() {
  const part = (title, ...lines) =>
    card(
      title,
      null,
      h(
        'ul',
        {},
        lines.map((l) => h('li', {}, l)),
      ),
    );

  return h(
    'div',
    { class: 'stack' },
    backTitle('Privacy'),
    part(
      'Stays on your device',
      'Your recovery phrase, private key and password. We never receive them and cannot restore them.',
      'Pictures from the camera. It is used only while you scan.',
    ),
    part(
      'What our server sees',
      'Your internet address, and the wallet and safe addresses the app asks the blockchain about. We keep no log of them.',
      'Your list of safes and contacts, encrypted on your device first. You can switch this off in Settings.',
    ),
    part(
      'Others involved',
      'Cloudflare hosts this website and handles its traffic.',
      'Parano1d nodes and websites, noidexplorer.org and CoinGecko answer for balances, tokens, transactions and prices.',
      'The installed apps look for updates twice a day where the downloads are hosted. You can switch this off in Settings.',
      'Payments and safes are public on the blockchain, as on any other.',
    ),
    part(
      'About NoidSafe',
      'No account, no ads and no tracking.',
      'NoidSafe is independent. It is not run by Parano1d, by any exchange or by another wallet.',
      'Nobody from NoidSafe will ever ask for your recovery phrase.',
      `Questions: ${EMAIL}`,
    ),
  );
}
