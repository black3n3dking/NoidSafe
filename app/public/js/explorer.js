// Links to the public block explorer, so anyone can check a transaction without trusting NoidSafe.
import { desktop, openExplorer } from './platform.js';
import { both, copyButton, h, icon, noid, rows, short, toast } from './ui.js';

export const EXPLORER = 'https://noidexplorer.org';

const VALID = { tx: /^[0-9a-f]{64}$/, address: /^o1[0-9a-z]{20,100}$/, token: /^[0-9a-f]{64}$/ };

/** `kind` is 'tx', 'address' or 'token'. Nothing when there is no such page, as in the demo. */
export function explorerLink(kind, id, label = 'View on explorer') {
  if (!VALID[kind].test(id ?? '')) return null;
  return h(
    'a',
    {
      class: 'more',
      href: `${EXPLORER}/${kind}/${id}`,
      target: '_blank',
      rel: 'noopener noreferrer',
      'aria-label': label ? null : 'View on explorer',
      title: 'noidexplorer.org',
      onclick: desktop
        ? (e) => {
            e.preventDefault();
            openExplorer(kind, id).catch(() => toast('The explorer could not be opened.'));
          }
        : null,
    },
    label,
    icon('out'),
  );
}

/** Everything there is to know about one transaction. `name` turns an address into a name, and `link` leads to the explorer. */
export function txDetails({ status, date, from, to, amount, fee, block, txid, name, link }) {
  const who = (a) =>
    !VALID.address.test(a)
      ? a
      : h(
          'span',
          { class: 'who' },
          name(a) !== short(a) && name(a),
          h('small', { class: 'mono wrap' }, a, copyButton(a)),
        );

  return h(
    'div',
    { class: 'stack tight' },
    rows([
      ['Status', status],
      date && ['Date', date],
      from && ['From', who(from)],
      to && ['To', who(to)],
      ['Amount', typeof amount === 'number' ? both(amount, 6) : amount],
      fee != null && ['Network fee', noid(fee, 6)],
      txid && [
        'Transaction hash',
        h('span', { class: 'mono' }, `${txid.slice(0, 10)}…${txid.slice(-6)} `, copyButton(txid, 'Transaction hash')),
      ],
      block && ['Block', block.toLocaleString('en-US')],
    ]),
    link,
  );
}
