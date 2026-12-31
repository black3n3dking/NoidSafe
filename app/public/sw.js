// Keeps a copy of the app on this device, so NoidSafe opens without internet. Blockchain data is never stored here.
const CACHE = 'noidsafe-app';

const FILES = [
  '/',
  '/style.css',
  '/logo.svg',
  '/noid.svg',
  '/core.wasm',
  '/app.webmanifest',
  ...[
    'accounts',
    'address',
    'again',
    'alerts',
    'app',
    'backup',
    'boot',
    'built',
    'calendar',
    'clock',
    'config',
    'contacts',
    'contract',
    'currencies',
    'demo',
    'donate',
    'downloads',
    'explorer',
    'find',
    'fingerprint',
    'frame',
    'gateway',
    'get',
    'help',
    'history',
    'jsqr',
    'moving',
    'keys',
    'links',
    'lists',
    'loading',
    'mywallet',
    'network',
    'offline',
    'pages',
    'passkey',
    'password',
    'picker',
    'pieces',
    'place',
    'platform',
    'poseidon',
    'pull',
    'qr',
    'safe',
    'scan',
    'signer',
    'store',
    'swap',
    'turns',
    'ui',
    'updates',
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
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const path = e.notification.data?.path ?? '/';
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async ([open]) => {
      if (!open) return self.clients.openWindow(path);
      await open.focus();
      open.postMessage({ path: e.notification.data?.path }); // the page knows whether it may leave what it shows
    }),
  );
});
/** The same rule as in js/pages.js: every page is the same file. */
const isPage = (path) => path === '/' || /^(?!\/download\b)(\/[\w-]+)+\/?$/.test(path);

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const file = e.request.mode === 'navigate' && isPage(url.pathname) ? '/' : url.pathname;
  if (e.request.method !== 'GET' || url.origin !== location.origin || !FILES.includes(file)) return;
  // Newest first, so every file of a page comes from the same version. The copy is for when there is no answer.
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok) {
          const copy = r.clone();
          e.waitUntil(caches.open(CACHE).then((c) => c.put(file, copy)));
        }
        return r;
      })
      .catch(() => caches.match(file)),
  );
});
