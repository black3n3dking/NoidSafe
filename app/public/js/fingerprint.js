// Is a downloaded file exactly one that we published? Its name proves nothing, so only the content counts.
import { DOWNLOADS } from './downloads.js';

/** The entry that a path of our own website asks for, or nothing. */
export const requested = (path, list = DOWNLOADS) =>
  Object.values(list).find((x) => x && path === `/download/${x.file}`);

/** The same for its content, which our own server passes on. */
export const requestedData = (path, list = DOWNLOADS) =>
  Object.values(list).find((x) => x && path === `/download/${x.file}/data`);

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** 'windows', 'macApple', 'android' and so on, or null. */
export async function published(bytes, list = DOWNLOADS) {
  const sum = hex(await crypto.subtle.digest('SHA-256', bytes));
  return Object.keys(list).find((id) => list[id]?.sha256 === sum) ?? null;
}
