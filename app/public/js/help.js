// Questions people ask, answered in the app itself, so Help also works offline and without NoidSafe's servers.
import { copyText, desktop, openHelp } from './platform.js';
import { VERSION } from './version.js';
import { action, card, h, icon, toast } from './ui.js';

export const EMAIL = 'info@noidsafe.com';
const DOCS = 'https://docs.parano1d.org/getting-started/wallet';

const TOPICS = [
  [
    'Using a safe',
    [
      [
        'I just created a safe. When can I use it?',
        'It opens straight away and shows its money. The network then confirms it with its next block, usually within a minute. After that, money can be taken out.',
      ],
      [
        'How does my child or friend get the money?',
        'They create their own NoidSafe wallet and give you its address. After you create the safe, it shows up in their NoidSafe by itself, and they choose Add safe. Then they can take money up to the limit whenever they like. If it does not show up, send them the safe’s code.',
      ],
      [
        'Why can I not take the full limit in one payment?',
        'The network fee also counts toward the limit, so the largest single payment is slightly smaller. NoidSafe tells you before anything is sent.',
      ],
      [
        'What if more than the limit is needed?',
        'If the safe has guardians, ask for the larger amount and each of them approves, one after another. If you chose “Nobody can approve more, ever”, it is not possible for anyone.',
      ],
      [
        'What happens at the end date?',
        'The limit ends. The person named in the safe’s rules can collect everything that is left.',
      ],
    ],
  ],
  [
    'Keeping it safe',
    [
      [
        'Can I change a safe or take my money back?',
        'No. Once a safe exists, nobody can change its rules, and that includes you and us. If you made the safe for yourself, you can take money out only up to its limit until it ends. Try practice money or a small amount first.',
      ],
      [
        'I lost my device. Is the money gone?',
        'No. Install NoidSafe on another device, choose “I already have one”, then enter your 24 words. Your wallet and your accounts come back, and so does your list of safes if it was kept online (Wallet settings shows that). Otherwise add your safes file as well.',
      ],
      [
        'What is the difference between my 24 words, my safes file, a safe code and my address?',
        'Your 24 words are the key to your wallet and money: keep them secret, on paper. They bring back your list of safes too. A safes file is an extra copy of that list, for people who do not want to depend on us. A safe code shows one safe to somebody else. Your address, which starts with o1, is only for receiving money, and it cannot bring anything back.',
      ],
      [
        'Why does NoidSafe ask me to check them?',
        'Because clicking Save proves nothing. The reminder goes away once you have typed some of your words from paper. Later we ask again now and then, so you find out about a lost paper while you can still fix it.',
      ],
      [
        'Somebody stole my wallet. What can they take?',
        'Whatever is in the wallet itself, and up to the limit from safes that are for you. The rest of a safe stays out of reach, and larger amounts need every guardian. Move the money in your wallet to a new one at once and tell your guardians to approve nothing. A safe cannot be moved to a new wallet, so protect your words well.',
      ],
      [
        'Can NoidSafe see my safes?',
        'Your list is locked on your device before it is stored, with a key made from your 24 words. We cannot open it, and neither can somebody who copies our storage. When the app reads the blockchain through our server, that server, and the public nodes behind it, do see which addresses and which safes it asks about. The Windows app can use only its own node instead.',
      ],
      [
        'I forgot my password.',
        'Restore the wallet with your 24 words and choose a new password. Nobody can reset it for you, because we never have it.',
      ],
      [
        'What if I lose my 24 words?',
        'If you still have your device and password, open Wallet settings and back up again now. If you have lost the device too, nobody can bring the wallet back.',
      ],
      [
        'What if a guardian dies or stops answering?',
        'The limit keeps working as before. Larger amounts stay locked until the end date, because every guardian must approve.',
      ],
      [
        'What if NoidSafe closes?',
        'Your safes live on the Parano1d blockchain, not with us. The Windows app has its own node and works without our servers. Your device keeps your list of safes, and in Wallet settings you can save your own copy of it.',
      ],
    ],
  ],
  [
    'Good to know',
    [
      [
        'A payment is still confirming.',
        'A new block comes about every 30 seconds, and a busy network can take a few of them. You can close NoidSafe meanwhile. If a payment does not go through, the money stays where it was.',
      ],
      [
        'Will the money keep its value?',
        'Nobody can promise that. The amount in NOID is protected by the rules, but the price of NOID can rise or fall. The dollar amounts are estimates.',
      ],
      [
        'Has NoidSafe been checked by outside experts?',
        'Not yet. It is new software on a young network, so only put in what you can afford to lose.',
      ],
    ],
  ],
];

export function helpPage() {
  const mail = `mailto:${EMAIL}?subject=NoidSafe%20question`;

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
    { class: 'narrow stack help' },
    h(
      'div',
      { class: 'title-row' },
      h('h1', {}, 'Help'),
      h(
        'button',
        { type: 'button', onclick: () => (history.length > 1 ? history.back() : location.replace('#/')) },
        'Back',
      ),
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
      'Still have a question?',
      null,
      h(
        'div',
        { class: 'stack' },
        h('p', {}, 'Write to us at ', h('strong', {}, EMAIL), '. Tell us what you did and what you saw.'),
        h(
          'p',
          { class: 'notice warn' },
          icon('lock'),
          h(
            'span',
            {},
            h('strong', {}, 'Never send your 24 words or your password. '),
            'We will never ask for them. Anyone who does is trying to steal your money.',
          ),
        ),
        h(
          'div',
          { class: 'buttons' },
          outside('Write an email', mail, 'email', 'pen', 'primary'),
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
    h('p', { class: 'hint' }, `NoidSafe ${VERSION}`),
  );
}
