// One version number for the whole product. It goes up by one with every commit (see .githooks/pre-commit).
//   node scripts/version.mjs          show it, and fail if any file disagrees
//   node scripts/version.mjs next     2.2.1 -> 2.2.2, 2.2.9 -> 2.3.0, 2.9.9 -> 3.0.0
//   node scripts/version.mjs 3.1.0    set it
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const code = (version) => version.split('.').reduce((total, part) => total * 10 + Number(part), 0); // Android wants a rising whole number

const PLACES = [
  ['app/package.json', /("version": ")([^"]+)(")/],
  ['app/public/js/version.js', /(VERSION = ')([^']+)(')/],
  ['desktop/Cargo.toml', /(name = "noidsafe"\nversion = ")([^"]+)(")/],
  ['desktop/Cargo.lock', /(name = "noidsafe"\nversion = ")([^"]+)(")/],
  ['desktop/tauri.conf.json', /("version": ")([^"]+)(")/],
  ['android/AndroidManifest.xml', /(android:versionName=")([^"]+)(")/],
  ['android/AndroidManifest.xml', /(android:versionCode=")([^"]+)(")/, code],
];

export const files = [...new Set(PLACES.map(([file]) => file))];
const read = (file) => readFileSync(at(file), 'utf8').replace(/\r\n/g, '\n');

const [, , wish] = process.argv;
const now = JSON.parse(read('app/package.json')).version;

let version = now;
if (wish === 'next') {
  const [major, minor, patch] = now.split('.').map(Number);
  const total = major * 100 + minor * 10 + patch + 1;

  version = [Math.floor(total / 100), Math.floor(total / 10) % 10, total % 10].join('.');
} else if (wish) version = wish;
if (!/^[1-9]\d*\.\d\.\d$/.test(version)) {
  console.error('A version looks like 2.2.1. The last two numbers go from 0 to 9.');
  process.exit(2);
}
const wrong = [];
for (const [file, pattern, form = (v) => v] of PLACES) {
  const text = read(file);
  const found = text.match(pattern);

  if (!found) wrong.push(`${file}: no version found`);
  else if (wish)
    writeFileSync(
      at(file),
      text.replace(pattern, (_, before, __, after) => before + form(version) + after),
    );
  else if (found[2] !== String(form(version))) wrong.push(`${file}: ${found[2]}`);
}
if (wrong.length) {
  console.error(`These files do not match ${version}:\n${wrong.join('\n')}`);
  process.exit(1);
}
console.log(version);
