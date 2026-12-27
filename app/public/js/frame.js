// The Windows app draws its own slim header instead of the standard title bar: where NoidSafe is reading from, and small window buttons.
import { h, svg } from './ui.js';

export function windowFrame(nodeStatus) {
  const w = globalThis.__TAURI__.window.getCurrentWindow();
  const root = document.documentElement;

  const picture = (d) => svg('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' }, svg('path', { d }));

  const key = (label, d, act, kind = '') =>
    h('button', { type: 'button', class: kind, 'aria-label': label, title: label, onclick: act }, picture(d));

  const FULL = 'M2.500 2.500h7v7h-7z';
  const BACK = 'M2.500 4.500h5v5h-5zM4.500 4.500v-2h5v5h-2';

  const size = key('Maximize', FULL, () => w.toggleMaximize());

  const keys = h(
    'div',
    { class: 'keys' },
    key('Minimize', 'M2.500 6h7', () => w.minimize()),
    size,
    key('Close', 'M3 3l6 6M9 3l-6 6', () => w.close(), 'close'),
  );

  const dot = h('i');
  const note = h('span', {}, 'Starting…');
  const bar = h('header', { id: 'frame' }, h('p', { role: 'status' }, dot, note), keys);

  document.body.prepend(bar);
  root.classList.add('framed');

  const sized = async () => {
    const big = await w.isMaximized();
    size.replaceChildren(picture(big ? BACK : FULL));
    size.title = big ? 'Restore' : 'Maximize';
    size.setAttribute('aria-label', size.title);
  };

  w.onResized(sized);
  sized();

  const read = async () => {
    const n = await nodeStatus().catch(() => null);
    dot.className = n?.synced || (n && !n.alone && n.message !== '') ? 'good' : '';
    note.textContent = !n
      ? ''
      : n.synced
        ? 'Reading your own node'
        : !n.on
          ? 'Connected'
          : n.alone
            ? 'Your node is catching up'
            : 'Connected. Your own node is catching up';
    note.title = n?.message ?? '';
  };

  if (nodeStatus) {
    read();
    setInterval(read, 5000);
  } else bar.firstChild.replaceChildren();

  // While a dialog is open the browser gives every click to the dialog, even clicks up here. A window must still move and close, so go by position.
  const inside = (e, box) => {
    const r = box.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
  };

  const target = (e) => [...keys.children].find((k) => inside(e, k));
  const blocked = () => !!document.querySelector('dialog[open]');
  addEventListener(
    'mousedown',
    (e) => {
      if (e.button !== 0 || !inside(e, bar) || target(e)) return;
      if (e.detail === 2) w.toggleMaximize();
      else w.startDragging();
    },
    true,
  );
  addEventListener(
    'click',
    (e) => {
      if (!inside(e, bar) || !e.isTrusted || !blocked()) return;
      e.stopPropagation();
      e.preventDefault();
      target(e)?.click();
    },
    true,
  );
}
