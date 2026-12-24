// Notifications of the browser, while NoidSafe is open in a tab or runs in the background. No server sends them: the app itself looks at every
// safe once a minute.
const EVERY = 60_000;

/** What can be announced, and the words for it in the settings. */
export const KINDS = [
  ['approval', 'Transactions that need your approval'],
  ['done', 'Completed transactions'],
  ['found', 'New safes that name you'],
];

export function browserAlerts({ store, installed, look, open }) {
  const possible = !installed && 'Notification' in window && isSecureContext;
  const chosen = () => ({ on: false, approval: true, done: true, found: true, ...store.read('alerts', {}) });
  const blocked = () => possible && Notification.permission === 'denied';
  const on = () => possible && !store.read('out', false) && chosen().on && Notification.permission === 'granted';

  async function show(title, body, tag, path) {
    const options = { body, tag, icon: '/logo.svg', data: { path } };
    const worker = await navigator.serviceWorker?.getRegistration();
    if (worker) return worker.showNotification(title, options); // phones allow it only this way
    const note = new Notification(title, options);
    note.onclick = () => {
      window.focus();
      open(path);
    };
  }

  /** Announces what was not there the last time. `look` gives a list for every safe, or null for one that could not be read. The very
   *  first look only takes note, and so does the first look at a safe, except for what still waits for an approval. */
  async function check() {
    if (!on()) return;
    const news = await look().catch(() => null);
    if (!news || !on()) return;

    const told = store.read('alerts.told', null);
    const seen = {};
    const fresh = [];
    for (const [id, list] of Object.entries(news)) {
      const before = told && Object.hasOwn(told, id) ? told[id] : null;
      if (list) seen[id] = list.map((x) => x.id);
      else if (before) seen[id] = before;
      if (list && told) fresh.push(...list.filter((x) => (before ? !before.includes(x.id) : x.kind === 'approval')));
    }
    store.write('alerts.told', seen);

    const want = chosen();
    for (const x of fresh) if (on() && want[x.kind]) await show(x.title, x.text, x.id, x.path);
  }

  async function turn(yes) {
    if (yes && (await Notification.requestPermission()) !== 'granted')
      throw new Error('Your browser blocks notifications. Allow them in the settings of the browser.');
    store.write('alerts', { ...chosen(), on: yes });
    store.drop('alerts.told');
    await check();
  }

  if (possible) {
    setInterval(() => check().catch(() => {}), EVERY);
    navigator.serviceWorker?.addEventListener('message', ({ data }) => data?.path && open(data.path));
  }

  return {
    possible,
    blocked,
    on,
    chosen,
    turn,
    choose: (kind, yes) => store.write('alerts', { ...chosen(), [kind]: yes }),
  };
}
