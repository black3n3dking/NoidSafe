// Checks the finished Mac apps of this version and writes mac.json beside them, from which the website learns about them.
//   node scripts/mac.mjs <folder with the files>
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { macNames } from '../app/repository.js';

const [folder] = process.argv.slice(2);
const { version } = JSON.parse(readFileSync(new URL('../app/package.json', import.meta.url), 'utf8'));
const names = macNames(version);

const wanted = Object.values(names).sort().join(' ');
const there = readdirSync(folder)
  .filter((file) => file !== 'mac.json')
  .sort()
  .join(' ');
if (there !== wanted) {
  console.error(`The folder should hold ${wanted}\nIt holds ${there}`);
  process.exit(1);
}

const list = {};
for (const [id, file] of Object.entries(names)) {
  const bytes = readFileSync(join(folder, file));
  list[id] = { version, file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  console.log(`${list[id].sha256}  ${file}`);
}
writeFileSync(join(folder, 'mac.json'), `${JSON.stringify(list, null, 2)}\n`);
