// Which page is open, taken from an ordinary address such as /help or /safe/k3x9q7wd/send. Servers answer every one of them with
// index.html. Addresses used to look like /#/help, and those still work.

/** Pages have no dot in their address, and files always do. Below /download there are only files. */
export const isPage = (path) => path === '/' || /^(?!\/download\b)(\/[\w-]+)+\/?$/.test(path);

const NAMES = [
  '',
  'welcome',
  'connect',
  'demo',
  'start',
  'restore',
  'open',
  'help',
  'privacy',
  'get',
  'new',
  'todo',
  'assets',
  'transactions',
  'wallet',
  'safe',
];

/** Does the app really have this page? A person who mistypes still sees Home, but a program that looks for secrets gets a 404. */
export const exists = (path) => NAMES.includes(path.split('/')[1]);

/** The parts of the address: ['wallet', 'security'], or [''] on the first page. */
export const parts = () => location.pathname.replace(/^\/+|\/+$/g, '').split('/');

const tell = () => setTimeout(() => dispatchEvent(new Event('moved')));

/** Opens a page of the app, such as '/help'. */
export function open(path) {
  if (path === location.pathname) return;
  history.pushState({ from: location.pathname }, '', path);
  tell();
}

/** The same, but Back does not lead to the page before it. */
export function replace(path) {
  history.replaceState(null, '', path);
  tell();
}

/** Turns an old address into the new one. Only pages of the app can come out of it. */
function renew() {
  if (!location.hash.startsWith('#/')) return;
  const path = `/${location.hash.replace(/^#\/+/, '')}`;
  history.replaceState(null, '', isPage(path) ? path : '/');
}

/** Follows links inside the app without loading it again. Files and other websites are left to the browser. */
export function followLinks() {
  renew();
  addEventListener('popstate', () => {
    renew();
    tell();
  });
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href]');
    if (!a || a.target || a.hasAttribute('download') || a.origin !== location.origin || !isPage(a.pathname)) return;
    e.preventDefault();
    open(a.pathname);
  });
}

/** What stands for a safe in the address: the end of its own address, or all of it if two safes ended alike. */
export function shortId(id, safes) {
  const end = id.slice(-8);
  return safes.filter((s) => s.id.endsWith(end)).length > 1 ? id : end;
}

/** The safe that such a part of the address means, also when it is written out in full. */
export function byShortId(text, safes) {
  const found = text?.length >= 8 ? safes.filter((s) => s.id === text || s.id.endsWith(text)) : [];
  return found.length === 1 ? found[0] : null;
}
