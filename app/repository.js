// Where the published apps are. Only servers and scripts read this, so it is not in app/public. Written by scripts/release.mjs.
export const REPOSITORY = 'black3n3dking/NoidSafe';

/** The address of a published file. `file` is an entry of public/js/downloads.js. */
export const releaseFile = (repository, { version, file }) =>
  `https://github.com/${repository}/releases/download/v${version}/${file}`;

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
