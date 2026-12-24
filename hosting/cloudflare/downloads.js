// The Windows and Android apps from our own address. The Worker copies each published file from its GitHub release into
// Cloudflare's storage, which only accepts it with the recorded fingerprint. So both places offer the same file.
import { releaseFile } from '../../app/public/js/fingerprint.js';

const TYPES = { exe: 'application/vnd.microsoft.portable-executable', apk: 'application/vnd.android.package-archive' };

/** `file` is an entry of downloads.js. This cannot meet one of the lists in the same storage: their keys all start differently. */
const keyOf = (file) => `app-${file.sha256}`;

/** Copies what is published and not here yet. Runs every few minutes, see wrangler.toml. */
export async function collect(bucket, repository, apps) {
  for (const file of Object.values(apps).filter(Boolean)) {
    if (await bucket.head(keyOf(file))) continue;
    const found = await fetch(releaseFile(repository, file));
    if (found.ok) await bucket.put(keyOf(file), found.body, { sha256: file.sha256 }).catch(() => {}); // not our file
  }
}

/** The stored file. Until it is here, the same file on GitHub. */
export async function download(request, bucket, repository, file) {
  const kept = await (request.method === 'HEAD' ? bucket.head(keyOf(file)) : bucket.get(keyOf(file)));
  if (!kept) return new Response(null, { status: 302, headers: { location: releaseFile(repository, file) } });

  return new Response(kept.body ?? null, {
    headers: {
      'content-type': TYPES[file.file.split('.').pop()],
      'content-length': String(kept.size),
      'content-disposition': `attachment; filename="${file.file}"`,
    },
  });
}
