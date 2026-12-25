// Links to the public block explorer, so anyone can check a transaction without trusting NoidSafe.
import { desktop, openExplorer } from './platform.js';
import { h, icon, toast } from './ui.js';

export const EXPLORER = 'https://noidexplorer.org';

const VALID = { tx: /^[0-9a-f]{64}$/, address: /^o1[0-9a-z]{20,100}$/ };

/** `kind` is 'tx' or 'address'. Nothing when there is no such page, as in the demo. */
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
