// When is a person really protected? Two things are needed, and each counts only after proof, never after a click on "Save".
//  1. The 24 words: typed from paper. Asked again after a month and then twice a year, without showing them.
//  2. The list of safes. It is kept by itself: encrypted, on the server, and read back complete (lists.js). Without a server, a
//     backup file does the same, once the saved copy was opened again and holds every safe and account on this device.
import { written } from './store.js';

const DAY = 86_400_000;
export const CHECK_WORDS_EVERY = 182 * DAY;

export function wordsState(store, now = Date.now()) {
  const ok = store.read('backedUp', false);
  const checked = store.read('words.checked', 0);

  let since = checked || store.read('words.since', 0);
  if (ok && !since) store.write('words.since', (since = now)); // confirmed in an older version, which kept no date
  return {
    ok,
    checked,
    due:
      ok &&
      now - since > (store.read('words.again', false) ? CHECK_WORDS_EVERY : 30 * DAY) &&
      now > store.read('words.later', 0),
  };
}

export const listOf = (safes, accounts) =>
  JSON.stringify([safes.map((r) => r.id).sort(), accounts.map((a) => a.index)]);
export function safesState(store, safes, accounts) {
  const contents = listOf(safes, accounts);
  const of = store.read('backup.of', '');
  const online = store.read('list.synced', '') === contents;
  const inFile = of === contents && store.read('backup.checked', 0) > 0;
  const ok = !safes.length || online || inFile;

  return {
    ok,
    online,
    inFile,
    contents,
    old: !ok && of !== '' && of !== contents,
    kept: !ok && (store.read('backup.keptOf', '') === contents || of === contents),
    checked: store.read('backup.checked', 0),
  };
}

/** Does an opened file hold every safe and account that is on this device? */
export const covered = (data, safes, accounts) =>
  safes.every((r) =>
    (data?.safes ?? []).some(
      (x) => x && JSON.stringify(x.terms) === JSON.stringify(written(r).terms) && x.network === r.network,
    ),
  ) && accounts.every((a) => (data?.accounts ?? []).some((x) => x?.index === a.index));
