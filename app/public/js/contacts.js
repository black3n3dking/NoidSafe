// The address book as a file for spreadsheets, and back.
import { isAddress } from './address.js';
import { sheet } from './history.js';
import { text } from './store.js';

const MOST = 1000;

export const contactsFile = (book) => sheet([['address', 'name'], ...Object.entries(book)]);

/** The cells of a file, also with quotes, commas and new lines inside them. */
function cells(text) {
  const lines = [[]];
  let value = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === ';' || c === '\n') {
      lines.at(-1).push(value.trim());
      value = '';
      if (c === '\n') lines.push([]);
    } else value += c;
  }
  lines.at(-1).push(value.trim());
  return lines;
}

/** The entries of a file that are not in the book yet. A name that is already there is never replaced. */
export function readContacts(file, book) {
  const found = {};
  let known = 0;

  for (const [address, name] of cells(file.replace(/^\ufeff/, ''))) {
    const label = text((name ?? '').replace(/(^|[;,\t])([\s"]*)'(?=[=+\-@])/g, '$1$2')).slice(0, 40);
    if (!isAddress(address) || !label) continue;
    if (Object.hasOwn(book, address)) known++;
    else found[address] = label;
  }
  const count = Object.keys(found).length;
  if (!count && !known) throw new Error('No entries found. The file needs an address and a name on each line.');
  if (count > MOST) throw new Error(`A file can hold ${MOST} entries at most.`);
  return { found, count, known };
}
