// An app loaded in pieces arrives whole, however often the connection breaks, or it does not arrive at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { PIECE, loadFile } from '../public/js/pieces.js';
import { requestedData } from '../public/js/fingerprint.js';
import { releaseData } from '../repository.js';

const bytes = randomBytes(2 * PIECE + 12_345);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const file = { file: 'NoidSafe_9.9.9.apk', version: '9.9.9', size: bytes.length, sha256 };

/** Keeps pieces like the browser does. */
function memory() {
  const kept = new Map();
  return {
    kept,
    get: async (n) => kept.get(n),
    put: async (n, blob) => kept.set(n, blob),
    clear: async () => kept.clear(),
  };
}

const number = (range) => Number(range.match(/^bytes=(\d+)-/)[1]) / PIECE;
/** A server that answers with what `give` returns for a piece. */
const server =
  (give) =>
  (path, { headers }) => {
    assert.equal(path, '/download/NoidSafe_9.9.9.apk/data');
    return give(number(headers.range));
  };
const part = (body) => new Response(body, { status: 206 });
const right = (n) => bytes.subarray(n * PIECE, (n + 1) * PIECE);
const quick = { wait: async () => {} };

test('the file is whole although the connection breaks again and again', async () => {
  const asked = [];
  const stages = new Set();
  const fetcher = server(async (n) => {
    asked.push(n);
    const times = asked.filter((x) => x === n).length;
    if (times === 1) throw new TypeError('Failed to fetch');
    if (times === 2) return part(right(n).subarray(0, 1000)); // cut short, but it looks finished
    if (times === 3) return new Response('busy', { status: 503 });
    return part(right(n));
  });
  const shelf = memory();
  const whole = await loadFile(file, { fetcher, shelf, ...quick, tell: ({ stage }) => stages.add(stage) });
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), bytes);
  assert.deepEqual(asked, [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2]); // never again what is here already
  assert.deepEqual([...stages], ['load', 'wait', 'check']);
  assert.equal(shelf.kept.size, 0);
});

test('it goes on where it stopped after the page was closed', async () => {
  const shelf = memory();
  const stop = new AbortController();
  const first = loadFile(file, {
    shelf,
    stop: stop.signal,
    ...quick,
    fetcher: server(async (n) => {
      if (n === 1) stop.abort();
      return part(right(n));
    }),
  });
  await assert.rejects(first, { name: 'AbortError' });
  assert.ok(shelf.kept.size > 0);

  const asked = [];
  const fetcher = server(async (n) => (asked.push(n), part(right(n))));
  await loadFile(file, { shelf, fetcher, ...quick });
  assert.ok(!asked.includes(0));
});

test('a damaged file is loaded once more, and never handed over', async () => {
  const hole = (n) => (n === 1 ? new Uint8Array(PIECE) : right(n)); // the right size, but empty
  let asked = 0;
  const bad = server(async (n) => (asked++, part(hole(n))));
  await assert.rejects(loadFile(file, { shelf: memory(), fetcher: bad, ...quick }), /damaged twice/);
  assert.equal(asked, 6);

  asked = 0;
  const better = server(async (n) => part(asked++ < 3 ? hole(n) : right(n)));
  assert.equal((await loadFile(file, { shelf: memory(), fetcher: better, ...quick })).size, bytes.length);
});

test('a file that is not there ends it at once', async () => {
  let asked = 0;
  const fetcher = async () => (asked++, new Response('', { status: 404 }));
  await assert.rejects(loadFile(file, { shelf: memory(), fetcher, ...quick }), /not available/);
  assert.equal(asked, 1);
});

test('only published files are passed on, and only the part that was asked for', async () => {
  const list = { windows: null, android: file };
  assert.equal(requestedData('/download/NoidSafe_9.9.9.apk/data', list), file);
  for (const path of [
    'NoidSafe_9.9.9.apk',
    'NoidSafe_9.9.9.apk/data/',
    'NoidSafe_9.9.9.apk/0',
    'other.apk/data',
    'data',
  ])
    assert.equal(requestedData(`/download/${path}`, list), undefined, path);

  const seen = [];
  const answer = (status, headers) => async (url, init) => {
    seen.push([url, init.headers.range]);
    return new Response('part', { status, headers });
  };
  const good = answer(206, { 'content-length': '4', 'content-range': 'bytes 5-8/9', 'set-cookie': 'a=b' });
  const got = await releaseData('some/where', file, 'bytes=5-', good);
  assert.equal(got.status, 206);
  assert.deepEqual(Object.keys(got.headers).sort(), [
    'cache-control',
    'content-length',
    'content-range',
    'content-type',
  ]);
  const from = 'https://github.com/some/where/releases/download/v9.9.9/NoidSafe_9.9.9.apk';
  assert.deepEqual(seen, [[from, 'bytes=5-']]);
  for (const range of [null, 'bytes=-5', 'bytes=0-1,3-4', 'x']) {
    await releaseData('some/where', file, range, good);
    assert.deepEqual(seen.pop(), [from, undefined], range);
  }
  await assert.rejects(releaseData('some/where', file, null, answer(404)), { status: 404 });
  await assert.rejects(releaseData('some/where', file, null, answer(500)), { status: 502 });
});
