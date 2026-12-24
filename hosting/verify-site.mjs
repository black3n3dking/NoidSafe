// Is the live website exactly the code in this folder? Run it from another computer than the server, for example every hour:
//   node hosting/verify-site.mjs https://your-noidsafe-server
// It compares every file, and the security headers, and ends with an error when anything differs.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const site = process.argv[2]?.replace(/\/$/, '');
const root = fileURLToPath(new URL('../app/public/', import.meta.url));

if (!site) {
  console.error('Which site? node hosting/verify-site.mjs https://…');
  process.exit(2);
}

const hash = (b) => createHash('sha256').update(b).digest('hex');
const wrong = [];

const files = (await readdir(root, { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile())
  .map((f) =>
    `${f.parentPath ?? f.path}/${f.name}`.replace(/\\/g, '/').slice(root.replace(/\\/g, '/').length).replace(/^\//, ''),
  );

for (const f of files) {
  const r = await fetch(`${site}/${f}`, { redirect: 'error', cache: 'no-store' }).catch((e) => ({
    ok: false,
    status: e.message,
  }));

  if (!r.ok) wrong.push(`${f}: no answer (${r.status})`);
  else if (hash(Buffer.from(await r.arrayBuffer())) !== hash(await readFile(root + f)))
    wrong.push(`${f}: DIFFERENT from the source`);
}

const home = await fetch(site, { redirect: 'error' });
const page = Buffer.from(await home.arrayBuffer());

if (hash(page) !== hash(await readFile(`${root}index.html`))) wrong.push('/: DIFFERENT from index.html');

const { HEADERS } = await import('../app/gateway.js');
for (const [name, value] of Object.entries(HEADERS))
  if (home.headers.get(name) !== value) wrong.push(`the header ${name} is missing or different`);

console.log(
  wrong.length
    ? `WARNING: ${site} is not the code in this folder\n${wrong.join('\n')}`
    : `${site} serves exactly these ${files.length} files.`,
);
process.exitCode = wrong.length ? 1 : 0;
