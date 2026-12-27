// Records the finished apps of a release in app/public/js/downloads.js, so the website links to them and can check them.
// It also writes latest.json, which tells the installed desktop apps about the new version. Publish that file too.
//   node scripts/release.mjs owner/repository <folder with the files> [--without-mac]
// The folder holds, for one version:
//   NoidSafe_<version>_x64-setup.exe and .exe.sig          Windows, with the signature from `npx tauri signer sign`
//   NoidSafe_<version>_mac-apple.dmg and _mac-intel.dmg    to download, and for updates _mac-apple.app.tar.gz and so on, each with its .sig
//   NoidSafe-Lite_<version>.apk and NoidSafe_<version>_node.apk
// The Mac belongs to every release, so that no list falls behind. With --without-mac the website does not offer it.
// The name of a file becomes part of its link, so never rename one.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const at = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const stop = (text) => {
  console.error(text);
  process.exit(2);
};

const [repository, folder, option] = process.argv.slice(2);
if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') || !folder)
  stop('node scripts/release.mjs owner/repository <folder with the files>');
if (/[\\/]debug([\\/]|$)/.test(folder))
  stop('Those are test builds. Everybody can sign one, so they must never be published.');

const there = readdirSync(folder);
const version = there.map((file) => /^NoidSafe_(\d+\.\d\.\d)_x64-setup\.exe$/.exec(file)?.[1]).filter(Boolean);
if (version.length !== 1) stop(`${folder} should hold the Windows app of one version.`);
const [now] = version;

// Each Android app loads its own kind when it updates, and each Mac the one for its chip, so they must never be mixed up.
const ALL = {
  windows: `NoidSafe_${now}_x64-setup.exe`,
  macApple: `NoidSafe_${now}_mac-apple.dmg`,
  macIntel: `NoidSafe_${now}_mac-intel.dmg`,
  android: `NoidSafe-Lite_${now}.apk`,
  androidNode: `NoidSafe_${now}_node.apk`,
};
const mac = option !== '--without-mac';
if (mac && !there.some((file) => file.includes('_mac-')))
  stop(`The Mac files are missing in ${folder}. Load them from the Mac workflow, or add --without-mac.`);
const NAMES = Object.fromEntries(Object.entries(ALL).filter(([id]) => mac || !id.startsWith('mac')));
/** What the desktop apps load to update themselves, by the names the updater gives to computers. */
const UPDATES = {
  'windows-x86_64': NAMES.windows,
  ...(mac && {
    'darwin-aarch64': `NoidSafe_${now}_mac-apple.app.tar.gz`,
    'darwin-x86_64': `NoidSafe_${now}_mac-intel.app.tar.gz`,
  }),
};

const known = new Set([
  'latest.json',
  ...Object.values(NAMES),
  ...Object.values(UPDATES).flatMap((f) => [f, `${f}.sig`]),
]);
for (const file of there) if (!known.has(file)) stop(`${file} does not belong to version ${now}.`);
for (const file of known) if (file !== 'latest.json' && !there.includes(file)) stop(`${file} is missing in ${folder}.`);

const list = {};
for (const [id, file] of Object.entries(NAMES)) {
  const bytes = readFileSync(join(folder, file));
  if (id.startsWith('android')) {
    if (bytes.includes('libparano1d.so') !== (id === 'androidNode'))
      stop(`${file} is the wrong kind: only NoidSafe_${now}_node.apk has the node inside.`);
    if (!bytes.includes('APK Sig Block 42') || bytes.includes('NoidSafe test build'))
      stop(`${file} is not signed with your own release key. See android/build.sh.`);
  }
  list[id] = { version: now, file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

const platforms = {};
for (const [computer, file] of Object.entries(UPDATES)) {
  const signature = readFileSync(join(folder, `${file}.sig`), 'utf8').trim();
  if (!Buffer.from(signature, 'base64').toString().includes(`version:${now}\n`))
    stop(`Sign ${file} again with --app-version ${now}. Installed apps refuse a signature for another version.`);
  platforms[computer] = { url: `https://github.com/${repository}/releases/download/v${now}/${file}`, signature };
}
writeFileSync(join(folder, 'latest.json'), `${JSON.stringify({ version: now, platforms }, null, 2)}\n`);

const entry = (id) => {
  const { version, file, size, sha256 } = list[id];
  return `  ${id}: {\n    version: '${version}',\n    file: '${file}',\n    size: ${size},\n    sha256: '${sha256}',\n  },`;
};

writeFileSync(
  at('app/public/js/downloads.js'),
  `// The published apps. Written by scripts/release.mjs, never by hand.
export const DOWNLOADS = {
${Object.keys(NAMES).map(entry).join('\n')}
};
`,
);
writeFileSync(
  at('app/repository.js'),
  readFileSync(at('app/repository.js'), 'utf8').replace(/REPOSITORY = '.*'/, `REPOSITORY = '${repository}'`),
);
if (!mac) console.log('Without the Mac app.');
for (const { file, sha256 } of Object.values(list)) console.log(`${sha256}  ${file}`);
