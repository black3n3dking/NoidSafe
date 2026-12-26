// Records the finished apps of a release in app/public/js/downloads.js, so the website links to them and can check them.
// Beside the Windows app it also writes latest.json, which tells the installed apps about the new version. Publish that file too.
// It needs the signature that `npx tauri signer sign` puts beside the Windows app.
//   node scripts/release.mjs owner/repository windows=path/to/NoidSafe_<version>_x64-setup.exe android=path/to/NoidSafe_<version>.apk \
//     androidNode=path/to/NoidSafe_<version>_node.apk
// The version comes from the file's name, and the name becomes part of the link, so never rename the files.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const at = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const stop = (text) => {
  console.error(text);
  process.exit(2);
};

const [repository, ...files] = process.argv.slice(2);
if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !files.length)
  stop(
    'node scripts/release.mjs owner/repository windows=NoidSafe_<version>_x64-setup.exe android=NoidSafe_<version>.apk androidNode=NoidSafe_<version>_node.apk',
  );

const { DOWNLOADS } = await import('../app/public/js/downloads.js');
const list = { ...DOWNLOADS };
let windows = null;

for (const pair of files) {
  const [, id, path] = pair.match(/^(windows|android|androidNode)=(.+)$/) ?? stop(`Not understood: ${pair}`);
  const file = basename(path.replace(/\\/g, '/'));
  const ending = { windows: '_x64-setup.exe', android: '.apk', androidNode: '_node.apk' }[id];

  if (!/^[\w.-]+$/.test(file)) stop(`Give ${file} a name without spaces or special characters.`);
  if (!file.endsWith(ending)) stop(`The ${id} app must end in ${ending}.`);
  // Each Android app loads its own kind when it updates, so the two must never be mixed up.
  if (id === 'android' && file.endsWith('_node.apk')) stop(`${file} has the node inside: androidNode=…`);
  const [, version] = file.match(/^NoidSafe_(\d+\.\d\.\d)[_.]/) ?? stop(`${file} should be called NoidSafe_<version>…`);
  if (/[\\/]debug[\\/]/.test(path))
    stop('That is a test build. Everybody can sign one, so it must never be published.');
  const bytes = readFileSync(path);
  if (id === 'windows') windows = path;
  if (id !== 'windows' && bytes.includes('libparano1d.so') !== (id === 'androidNode'))
    stop(`${file} is the wrong kind: only androidNode has the node inside.`);
  if (id !== 'windows' && (!bytes.includes('APK Sig Block 42') || bytes.includes('NoidSafe test build')))
    stop('This Android app is not signed with your own release key. See android/build.sh.');
  list[id] = { version, file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

const entry = (id) => {
  if (!list[id]) return `  ${id}: null,`;
  const { version, file, size, sha256 } = list[id];
  return `  ${id}: {\n    version: '${version}',\n    file: '${file}',\n    size: ${size},\n    sha256: '${sha256}',\n  },`;
};

if (windows) {
  const { version, file } = list.windows;
  if (Object.values(list).some((x) => x && x.version !== version)) stop('Publish all apps with the same version.');
  if (!existsSync(`${windows}.sig`)) stop(`${file} has no signature beside it, so installed apps could not update.`);
  const out = join(dirname(windows), 'latest.json');
  const url = `https://github.com/${repository}/releases/download/v${version}/${file}`;
  const signature = readFileSync(`${windows}.sig`, 'utf8').trim();
  if (!Buffer.from(signature, 'base64').toString().includes(`version:${version}\n`))
    stop(`Sign ${file} again with --app-version ${version}. Installed apps refuse a signature for another version.`);
  writeFileSync(out, `${JSON.stringify({ version, platforms: { 'windows-x86_64': { url, signature } } }, null, 2)}\n`);
  console.log(out);
}
writeFileSync(
  at('app/public/js/downloads.js'),
  `// The published apps. Written by scripts/release.mjs, never by hand.
export const DOWNLOADS = {
${entry('windows')}
${entry('android')}
${entry('androidNode')}
};
`,
);
writeFileSync(
  at('app/repository.js'),
  readFileSync(at('app/repository.js'), 'utf8').replace(/REPOSITORY = '.*'/, `REPOSITORY = '${repository}'`),
);
for (const { version, file, sha256 } of Object.values(list).filter(Boolean))
  console.log(`v${version}  ${file}  ${sha256}`);
