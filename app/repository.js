// Where the published apps are. Only servers and scripts read this, so it is not in app/public. Written by scripts/release.mjs.
export const REPOSITORY = 'black3n3dking/NoidSafe';

/** The address of a published file. `file` is an entry of public/js/downloads.js. */
export const releaseFile = (repository, { version, file }) =>
  `https://github.com/${repository}/releases/download/v${version}/${file}`;
