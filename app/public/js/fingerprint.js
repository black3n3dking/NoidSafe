// Is a downloaded file exactly one that we published? Its name proves nothing, so only the content counts.
import { DOWNLOADS } from './downloads.js';

/** The address of a published file on GitHub. `file` is an entry of downloads.js. */
export const releaseFile = (repository, { version, file }) =>
  `https://github.com/${repository}/releases/download/v${version}/${file}`;

/** The entry that a path of our own website asks for, or nothing. */
export const requested = (path, list = DOWNLOADS) =>
  Object.values(list).find((x) => x && path === `/download/${x.file}`);

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** 'windows', 'android' or null. */
export async function published(bytes, list = DOWNLOADS) {
  const sum = hex(await crypto.subtle.digest('SHA-256', bytes));
  return Object.keys(list).find((id) => list[id]?.sha256 === sum) ?? null;
}
