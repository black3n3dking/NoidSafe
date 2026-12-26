// The Windows and Android apps are on GitHub, which sets no limit on downloads. The links on our site lead there.
import { releaseFile } from '../../app/repository.js';

/** `file` is an entry of app/public/js/downloads.js. */
export const download = (repository, file) =>
  new Response(null, { status: 302, headers: { location: releaseFile(repository, file) } });
