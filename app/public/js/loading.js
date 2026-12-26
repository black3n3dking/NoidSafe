// The window that shows how far a download is: an update of the app, or the Android app on the website.
import { loadFile } from './pieces.js';
import { action, button, closeDialog, h, openDialog } from './ui.js';

const mb = (bytes) => (bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0);
const SAYS = { load: 'Downloading', wait: 'No connection. It goes on by itself.', check: 'Checking' };

/** `show` takes { stage, got, total }. */
function bar() {
  const line = h('progress', { max: 1, 'aria-label': 'Downloaded' });
  const size = h('span', {}, '\u00a0');
  const share = h('strong', {}, '');
  const note = h('p', { class: 'hint', role: 'status' }, '');
  const node = h('div', { class: 'stack tight' }, h('div', { class: 'load-line' }, size, share), line, note);
  const show = ({ stage, got, total }) => {
    if (total) line.value = got / total;
    else line.removeAttribute('value');
    size.textContent = total ? `${mb(got)} of ${mb(total)} MB` : '\u00a0';
    share.textContent = total ? `${Math.floor((100 * got) / total)}\u00a0%` : '';
    const says = SAYS[stage] ?? '';
    if (note.textContent !== says) note.textContent = says; // read aloud only when it changes
  };
  return { node, show };
}

/** Updates the installed app. The download goes on when the window is closed, and the window can be opened again. */
export async function openUpdate({ updates, version, how }) {
  const { node, show } = bar();
  const body = h('div', { class: 'stack' }, h('p', {}, `Version ${version}`), node);
  const problem = h('p', { class: 'bad', role: 'alert' });
  let shown = '';

  const install = () => action('Install', () => updates.install(), { kind: 'primary', busy: 'Opening…', problem });
  const again = async () => {
    await updates.start();
    shown = '';
    look();
  };

  async function look() {
    if (!body.isConnected) return;
    const now = await updates.state().catch(() => null);
    if (!body.isConnected) return;
    if (now) {
      show(now);
      if (now.stage !== shown) {
        shown = now.stage;
        problem.textContent = now.problem;
        if (shown === 'ready')
          body.replaceChildren(
            h('p', {}, `Version ${version} is ready.`),
            h('p', { class: 'hint' }, how),
            problem,
            install(),
          );
        else if (shown === 'failed') body.replaceChildren(node, problem, button('Continue', again, 'primary'));
        else body.replaceChildren(h('p', {}, `Version ${version}`), node);
      }
      if (shown === 'ready' || shown === 'failed') return;
    }
    setTimeout(look, 500);
  }

  openDialog('Update NoidSafe', body);
  const { stage } = await updates.state().catch(() => ({}));
  if (stage !== 'ready') await updates.start();
  look();
}

/** Gives the browser a finished file to save. It comes from this device, so no connection can damage it any more. */
function save(name, blob) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 600_000);
}

/** Loads an Android app on the website. `direct` is the ordinary link, for when this does not work. */
export async function openDownload(file, direct) {
  const { node, show } = bar();
  const body = h('div', { class: 'stack' }, node);
  const stop = new AbortController();
  document.getElementById('dialog').addEventListener('close', () => stop.abort(), { once: true });
  openDialog(`NoidSafe ${file.version}`, body, button('Cancel', closeDialog));
  show({ stage: 'load', got: 0, total: file.size });

  try {
    const blob = await loadFile(file, { tell: show, stop: stop.signal });
    if (stop.signal.aborted) return;
    save(file.file, blob);
    openDialog(
      `NoidSafe ${file.version}`,
      h(
        'div',
        { class: 'stack' },
        h('p', {}, 'Complete and verified.'),
        h('p', { class: 'hint' }, 'Open it from your downloads. If Play Protect asks, choose Scan app.'),
      ),
      button('Save again', () => save(file.file, blob)),
      button('Done', closeDialog, 'primary'),
    );
  } catch (e) {
    if (stop.signal.aborted) return;
    body.replaceChildren(
      h('p', { class: 'bad', role: 'alert' }, e.message),
      h('a', { href: direct }, 'Download without checking'),
    );
  }
}
