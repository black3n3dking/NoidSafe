// The Windows and Android apps are on GitHub, which sets no limit on downloads. Older links to our own address lead there.
import { releaseFile } from '../../app/public/js/fingerprint.js';

/** `file` is an entry of app/public/js/downloads.js. */
export const download = (repository, file) =>
  new Response(null, { status: 302, headers: { location: releaseFile(repository, file) } });
