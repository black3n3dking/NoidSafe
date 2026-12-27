// Each kind of app loads the same files. This starts the page's own code as each of them, and looks at what it offers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));

/** What platform.js offers in an app of this kind. */
function offers({ lite = false, tauri = false, phone = null, agent = 'Windows' }) {
  const folder = mkdtempSync(join(tmpdir(), 'noidsafe-kind-'));
  try {
    cpSync(join(PUBLIC, 'js'), join(folder, 'js'), { recursive: true });
    writeFileSync(join(folder, 'package.json'), '{"type":"module"}');
    const config = readFileSync(join(folder, 'js/config.js'), 'utf8');
    writeFileSync(join(folder, 'js/config.js'), config.replace('LITE = false', `LITE = ${lite}`));
    const start = `
      const kept = new Map();
      globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
      globalThis.location = { hostname: 'x', origin: 'https://x', href: 'https://x/', reload() {} };
      globalThis.setInterval = () => 0;
      Object.defineProperty(globalThis, 'navigator', { value: { userAgent: '${agent}', onLine: true } });
      if (${tauri}) globalThis.__TAURI__ = { core: { invoke: async () => ({}) } };
      if (${phone !== null}) globalThis.NoidSafeApp = { hasNode: () => ${phone}, runNode() {}, ask() {} };
      const p = await import('${pathToFileURL(join(folder, 'js/platform.js'))}');
      const said = { nodeStatus: !!p.nodeStatus, ownNode: p.ownNode?.get(), inside: !!p.insideNode, other: !!p.otherApp,
        page: !!p.updater?.page, install: !!p.updater?.install };
      console.log(JSON.stringify(said));
      process.exit(0);`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', start], { encoding: 'utf8' }));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const NONE = { nodeStatus: false, inside: false, other: false, page: false, install: false };

test('every kind of app offers its own ways to the blockchain', () => {
  assert.deepEqual(offers({}), NONE, 'the website');
  assert.deepEqual(offers({ tauri: true }), { ...NONE, nodeStatus: true, install: true }, 'Windows');
  assert.deepEqual(
    offers({ tauri: true, agent: 'Macintosh' }),
    { ...NONE, nodeStatus: true, page: true },
    'Mac with node',
  );
  assert.deepEqual(
    offers({ tauri: true, lite: true, agent: 'Macintosh' }),
    { ...NONE, ownNode: '', other: true, page: true },
    'Mac Lite',
  );
  assert.deepEqual(offers({ phone: false }), { ...NONE, ownNode: '', other: true, install: true }, 'Android Lite');
  assert.deepEqual(offers({ phone: true }), { ...NONE, ownNode: '', inside: true, install: true }, 'Android with node');
});
