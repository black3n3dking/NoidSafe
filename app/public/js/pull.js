// Pull down at the top of a page to refresh it, as in other phone apps. The browser's own way loads everything again, which locks the wallet.
import { h, spinner } from './ui.js';

const FAR = 70; // how far the picture has to come down
const MOST = 100;

/** `ready` says whether this page may be refreshed now. `refresh` does it. */
export function pullToRefresh(ready, refresh) {
  const round = h('div', { class: 'pull', role: 'status' }, spinner(26));
  let start = null;
  let down = 0;
  let busy = false;

  const place = (y) => {
    down = y;
    round.style.transform = `translate(-50%, ${y}px)`;
    round.style.opacity = Math.min(1, y / FAR);
    round.classList.toggle('far', busy || y >= FAR);
  };

  /** Is everything under the finger scrolled to its top? */
  const atTop = (node) => {
    for (let x = node; x; x = x.parentElement) if (x.scrollTop > 0) return false;
    return true;
  };

  const drop = () => {
    start = null;
    round.classList.remove('held');
    if (!busy) place(0);
  };

  document.body.append(round);
  place(0);

  addEventListener(
    'touchstart',
    (e) => {
      if (start) return drop(); // a second finger
      if (busy || e.touches.length > 1 || !atTop(e.target) || !ready()) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY, target: e.target };
    },
    { passive: true },
  );

  addEventListener(
    'touchmove',
    (e) => {
      if (!start) return;
      const x = Math.abs(e.touches[0].clientX - start.x);
      const y = e.touches[0].clientY - start.y;
      if (!down && Math.max(x, Math.abs(y)) < 10) return; // a tap that is not quite still
      if ((!down && x > y) || !atTop(start.target)) return drop();
      round.classList.add('held');
      place(Math.min(MOST, Math.max(0, y / 2)));
    },
    { passive: true },
  );

  addEventListener('touchcancel', drop);
  addEventListener('touchend', async () => {
    if (!start) return;
    const go = down >= FAR && ready();
    if (!go) return drop();
    busy = true;
    drop();
    place(FAR);
    round.setAttribute('aria-label', 'Refreshing');
    try {
      await Promise.all([refresh(), new Promise((r) => setTimeout(r, 600))]); // long enough to be seen
    } finally {
      busy = false;
      round.removeAttribute('aria-label');
      place(0);
    }
  });
}
