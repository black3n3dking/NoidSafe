// Loads a published file in pieces, so a broken connection costs one piece at most. Pieces are kept until the file is whole, also when the
// page is closed in between. The file is only handed over if it is exactly the one we published.
import { published } from './fingerprint.js';

export const PIECE = 1024 * 1024; // bytes
const STALL = 20_000; // milliseconds without any data before a piece is asked for again
const SHELF = 'noidsafe-download';

const pieceSize = ({ size }, n) => Math.min(PIECE, size - n * PIECE);
const pieces = ({ size }) => Math.ceil(size / PIECE);

/** Where pieces wait for the others. A browser that keeps nothing still gets its file, but starts again when the page is closed. */
async function openShelf({ file }) {
  const cache = await caches.open(SHELF).catch(() => null);
  const at = (n) => `/download/${file}/${n}`;
  for (const old of (await cache?.keys()) ?? [])
    if (!new URL(old.url).pathname.startsWith(`/download/${file}/`)) await cache.delete(old);
  return {
    get: async (n) => (await cache?.match(at(n)))?.blob(),
    put: async (n, blob) => cache?.put(at(n), new Response(blob)).catch(() => {}),
    clear: () => caches.delete(SHELF).catch(() => {}),
  };
}

/** One piece, or an error. `count` hears how much of it has arrived. */
async function ask(file, n, count, stop, fetcher) {
  const broken = new AbortController();
  const end = () => broken.abort();
  stop?.addEventListener('abort', end);
  let timer = setTimeout(end, STALL);
  try {
    const from = n * PIECE;
    const answer = await fetcher(`/download/${file.file}/data`, {
      cache: 'no-store',
      headers: { range: `bytes=${from}-${from + pieceSize(file, n) - 1}` },
      signal: broken.signal,
    });
    if (answer.status === 404) throw Object.assign(new Error('This file is not available right now.'), { final: true });
    if (answer.status !== 206) throw new Error('No answer.');
    const parts = [];
    let got = 0;
    for (const reader = answer.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = setTimeout(end, STALL);
      parts.push(value);
      count((got += value.length));
    }
    if (got !== pieceSize(file, n)) throw new Error('It broke off.');
    return new Blob(parts);
  } finally {
    clearTimeout(timer);
    stop?.removeEventListener('abort', end);
  }
}

const pause = (ms) =>
  new Promise((yes) => {
    const timer = setTimeout(yes, ms);
    globalThis.addEventListener?.('online', () => (clearTimeout(timer), yes()), { once: true });
  });

/** Loads `file`, an entry of downloads.js, and returns it as a Blob. It never gives up by itself: `stop` ends it.
 *  `tell` hears { stage: 'load' | 'wait' | 'check', got, total }. */
export async function loadFile(file, { tell = () => {}, stop, fetcher = fetch, shelf, wait = pause } = {}) {
  shelf ??= await openShelf(file);
  const total = file.size;

  for (let round = 0; round < 2; round++) {
    const parts = [];
    let done = 0;
    for (let n = 0; n < pieces(file); n++) {
      let part = await shelf.get(n);
      if (part?.size !== pieceSize(file, n)) part = null;
      for (let tries = 0; !part; tries++) {
        stop?.throwIfAborted();
        try {
          tell({ stage: 'load', got: done, total });
          part = await ask(file, n, (got) => tell({ stage: 'load', got: done + got, total }), stop, fetcher);
          await shelf.put(n, part);
        } catch (e) {
          stop?.throwIfAborted();
          if (e.final) throw e;
          tell({ stage: 'wait', got: done, total });
          await wait(Math.min(15, 1 + 2 * tries) * 1000);
        }
      }
      parts.push(part);
      done += part.size;
    }

    tell({ stage: 'check', got: total, total });
    const whole = new Blob(parts, { type: 'application/vnd.android.package-archive' });
    const right = await published(await whole.arrayBuffer(), { file });
    await shelf.clear();
    if (right) return whole;
  }
  throw new Error('The file arrived damaged twice, so it was not saved. Try again later.');
}
