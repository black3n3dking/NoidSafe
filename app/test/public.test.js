// Everything in this repository is public. Nothing in it may come from somebody's own computer, or only work there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** The text files that Git keeps, or nothing when this is a copy without Git. */
function publicFiles() {
  try {
    const listed = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
    return listed
      .split('\0')
      .filter((file) => file && existsSync(root + file))
      .map((file) => ({ file, text: readFileSync(root + file, 'utf8') }))
      .filter(({ text }) => !text.includes('\0'));
  } catch {
    return [];
  }
}

const files = publicFiles();
const skip = !files.length && 'needs Git';

/** Where a pattern is found, except in files that have a reason for it. */
const found = (pattern, allowed = () => false) =>
  files
    .filter(({ file }) => !allowed(file))
    .flatMap(({ file, text }) =>
      text
        .split('\n')
        .flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1} ${line.trim().slice(0, 100)}`] : [])),
    );

test('addresses of one computer stay out of the documents, the website and the settings', { skip }, () => {
  // These run a server or a node that only their own computer may reach, and so have to name it.
  const reasons = [
    'android/build.sh', // the node inside the app
    'android/src/app/noidsafe/Node.java',
    'app/server.js',
    'app/gateway.js', // the Windows app calls itself tauri.localhost
    'app/public/js/app.js', // the settings accept a server on the same computer
    'desktop/src/main.rs',
    'desktop/tauri.conf.json',
    'hosting/Caddyfile',
    'hosting/Dockerfile',
    'hosting/compose.yml',
  ];
  const allowed = (file) => file.startsWith('app/test/') || reasons.includes(file);
  assert.deepEqual(found(/localhost|\b127\.0\.0\.1\b/i, allowed), []);
});

test('no private network, folder of a person, address or key is published', { skip }, () => {
  const self = (file) => file === 'app/test/public.test.js';
  assert.deepEqual(
    found(/\b(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)\b/),
    [],
    'private networks',
  );
  assert.deepEqual(found(/[A-Z]:[\\/]+Users[\\/]|\/home\/\w|\/Users\/\w/, self), [], 'folders of a person');
  assert.deepEqual(found(/-----BEGIN [A-Z ]*PRIVATE KEY/, self), [], 'private keys');
  assert.deepEqual(found(/\b(TODO|FIXME)\b/, self), [], 'unfinished work');

  const mail = /[\w.+-]+@(?!noidsafe\.com\b)[a-z\d-]+(\.[a-z]{2,})+\b/i;
  assert.deepEqual(found(mail), [], 'mail addresses other than ours');

  const secret = /(^|\/)(\.env.*|\.dev\.vars)$|\.(keystore|jks|pfx|pem|log)$/;
  assert.deepEqual(
    files.map((x) => x.file).filter((file) => secret.test(file)),
    [],
    'files that hold secrets',
  );
});
