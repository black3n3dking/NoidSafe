// Where the published apps are. Only servers and scripts read this, so it is not in app/public. Written by scripts/release.mjs.
export const REPOSITORY = 'black3n3dking/NoidSafe';

/** The address of a published file. `file` is an entry of public/js/downloads.js. The Mac apps have releases of their own, because
 *  a workflow publishes them after every push. */
export const releaseFile = (repository, { version, file }) =>
  `https://github.com/${repository}/releases/download/${/_mac-|^mac\./.test(file) ? 'mac-v' : 'v'}${version}/${file}`;

/** The Mac apps of a version. NoidSafe Lite has no node inside. */
export const macNames = (version) => ({
  macAppleLite: `NoidSafe-Lite_${version}_mac-apple.dmg`,
  macIntelLite: `NoidSafe-Lite_${version}_mac-intel.dmg`,
  macApple: `NoidSafe_${version}_mac-apple.dmg`,
  macIntel: `NoidSafe_${version}_mac-intel.dmg`,
});

/** The Mac app that a path of our own website asks for, or nothing. */
export function macFile(path) {
  const [, file, version] =
    /^\/download\/(NoidSafe(?:-Lite)?_([1-9]\d*\.\d\.\d)_mac-(?:apple|intel)\.dmg)$/.exec(path) ?? [];
  return file && { version, file };
}

/** The newest Mac apps that were published, in the form of public/js/downloads.js. Empty while there are none. */
export async function newestMac(repository, fetcher = fetch) {
  const text = async (url) => {
    const answer = await fetcher(url, { signal: AbortSignal.timeout(8000) });
    if (!answer.ok) throw new Error(`Answered ${answer.status}.`);
    return answer.text();
  };

  const feed = await text(`https://github.com/${repository}/releases.atom`);
  const order = (version) => version.split('.').reduce((total, part) => total * 10 + Number(part), 0);
  const [version] = Array.from(feed.matchAll(/\/releases\/tag\/mac-v([1-9]\d*\.\d\.\d)"/g), ([, v]) => v).sort(
    (a, b) => order(b) - order(a),
  );
  if (!version) return {};

  const said = JSON.parse(await text(releaseFile(repository, { version, file: 'mac.json' })));
  return Object.fromEntries(
    Object.entries(macNames(version)).map(([id, file]) => {
      const { size, sha256 } = said[id];
      if (!Number.isSafeInteger(size) || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('Not a list of apps.');
      return [id, { version, file, size, sha256 }];
    }),
  );
}

const FRESH = 10 * 60_000;

/** Asks for the newest Mac apps at most every ten minutes, and goes on with the last answer while there is no new one.
 *  `shelf` can keep that answer for longer than this program runs. */
export function macShelf(ask, shelf = { read: async () => null, write: async () => {} }) {
  let kept = null;
  return async () => {
    kept ??= await shelf.read().catch(() => null);
    if (kept && Date.now() - kept.at < FRESH) return kept.list;
    const list = await ask().catch(() => null);
    if (!list && !kept) throw Object.assign(new Error('Not available right now.'), { status: 502 });
    kept = { at: list ? Date.now() : Date.now() - FRESH + 60_000, list: list ?? kept.list };
    if (list) await shelf.write(kept).catch(() => {});
    return kept.list;
  };
}

/** A published file, or the part of it that `range` names, passed on as it arrives. Browsers may not read GitHub's files themselves, and
 *  from many places the way through here is much faster. */
export async function releaseData(repository, file, range, fetcher = fetch) {
  const part = /^bytes=\d{1,10}-\d{0,10}$/.test(range ?? '') ? { range } : {};
  const answer = await fetcher(releaseFile(repository, file), { headers: part });
  if (![200, 206, 416].includes(answer.status)) {
    await answer.body?.cancel();
    throw Object.assign(new Error('Not available right now.'), { status: answer.status === 404 ? 404 : 502 });
  }
  const headers = { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' };
  for (const name of ['content-length', 'content-range']) {
    const value = answer.headers.get(name);
    if (value) headers[name] = value;
  }
  return { status: answer.status, headers, body: answer.body };
}
