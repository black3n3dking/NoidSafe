// Records the finished apps of a release in app/public/js/downloads.js, so the website links to them and can check them.
//   node scripts/release.mjs owner/repository windows=path/to/NoidSafe_<version>_x64-setup.exe android=path/to/NoidSafe_<version>.apk
// The version comes from the file's name, and the name becomes part of the link, so never rename the files.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const at = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const stop = (text) => {
  console.error(text);
  process.exit(2);
};

const [repository, ...files] = process.argv.slice(2);
if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !files.length)
  stop(
    'node scripts/release.mjs owner/repository windows=NoidSafe_<version>_x64-setup.exe android=NoidSafe_<version>.apk',
  );

const { DOWNLOADS } = await import('../app/public/js/downloads.js');
const list = { ...DOWNLOADS };

for (const pair of files) {
  const [, id, path] = pair.match(/^(windows|android)=(.+)$/) ?? stop(`Not understood: ${pair}`);
  const file = basename(path.replace(/\\/g, '/'));
  const ending = { windows: '.exe', android: '.apk' }[id];

  if (!/^[\w.-]+$/.test(file)) stop(`Give ${file} a name without spaces or special characters.`);
  if (!file.endsWith(ending)) stop(`The ${id} app must end in ${ending}.`);
  const [, version] = file.match(/^NoidSafe_(\d+\.\d\.\d)[_.]/) ?? stop(`${file} should be called NoidSafe_<version>…`);
  if (/[\\/]debug[\\/]/.test(path))
    stop('That is a test build. Everybody can sign one, so it must never be published.');
  const bytes = readFileSync(path);
  if (id === 'android' && (!bytes.includes('APK Sig Block 42') || bytes.includes('NoidSafe test build')))
    stop('This Android app is not signed with your own release key. See android/build.sh.');
  list[id] = { version, file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

const entry = (id) => {
  if (!list[id]) return `  ${id}: null,`;
  const { version, file, size, sha256 } = list[id];
  return `  ${id}: {\n    version: '${version}',\n    file: '${file}',\n    size: ${size},\n    sha256: '${sha256}',\n  },`;
};

writeFileSync(
  at('app/public/js/downloads.js'),
  `// The published apps. Written by scripts/release.mjs, never by hand. The files themselves are on the project's releases page.
export const REPOSITORY = '${repository}';

export const DOWNLOADS = {
${entry('windows')}
${entry('android')}
};
`,
);
for (const { version, file, sha256 } of Object.values(list).filter(Boolean))
  console.log(`v${version}  ${file}  ${sha256}`);
