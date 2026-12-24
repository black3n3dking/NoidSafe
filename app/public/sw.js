// Keeps a copy of the app on this device, so NoidSafe opens without internet. Blockchain data is never stored here.
const CACHE = 'noidsafe-app';

const FILES = [
  '/',
  '/style.css',
  '/logo.svg',
  '/core.wasm',
  '/app.webmanifest',
  ...[
    'address',
    'app',
    'backup',
    'clock',
    'config',
    'contract',
    'demo',
    'downloads',
    'find',
    'fingerprint',
    'frame',
    'get',
    'help',
    'history',
    'keys',
    'lists',
    'mywallet',
    'network',
    'platform',
    'poseidon',
    'qr',
    'safe',
    'signer',
    'store',
    'ui',
    'version',
    'wallet',
    'words',
    'worker',
  ].map((n) => `/js/${n}.js`),
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !FILES.includes(url.pathname)) return;
  // Newest first, so every file of a page comes from the same version. The copy is for when there is no answer.
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok) {
          const copy = r.clone();
          e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)));
        }
        return r;
      })
      .catch(() => caches.match(url.pathname)),
  );
});
