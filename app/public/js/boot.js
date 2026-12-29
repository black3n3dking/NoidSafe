// Runs before everything else and needs nothing else. If the app cannot start, for example because a VPN, a firewall or an old browser
// keeps one of its files away, this says so and offers a way on. Without it the loading picture would turn for ever.
(() => {
  const PATIENCE = 25_000; // a slow phone needs its time. If it starts after all, its page takes the place of this one
  const AGAIN = 'noidsafe.again';
  let told = false;

  /** Once by itself, because most of these troubles are gone a moment later. */
  function reload() {
    try {
      if (sessionStorage.getItem(AGAIN)) return false;
      sessionStorage.setItem(AGAIN, '1');
    } catch {
      return false; // without storage it could go on for ever
    }
    location.reload();
    return true;
  }

  function tell() {
    const main = document.getElementById('main');
    if (globalThis.noidSafeStarted || told || !main) return;
    told = true;
    const make = (tag, className, ...inside) => {
      const e = document.createElement(tag);
      e.className = className;
      e.append(...inside);
      return e;
    };
    const again = make('button', 'primary', 'Try again');
    again.type = 'button';
    again.onclick = () => location.reload();
    const box = make('div', 'loading');
    box.append(
      make('strong', '', 'NoidSafe could not start'),
      make(
        'p',
        'muted',
        'Your connection keeps part of it away. If you use a VPN, switch it off or choose another place.',
      ),
      make('p', 'muted', 'Your wallet and your money are safe.'),
      make('div', 'buttons middle', again),
    );
    main.replaceChildren(box);
    // And it keeps trying: after a minute, or as soon as the internet is back.
    const anew = () => globalThis.noidSafeStarted || location.reload();
    setTimeout(anew, 60_000);
    addEventListener('online', anew);
  }

  const failed = () => {
    if (!globalThis.noidSafeStarted && !told && !reload()) tell();
  };
  // A file that did not arrive, or a mistake before the first page.
  addEventListener('error', (e) => (e.target?.tagName === 'SCRIPT' || e.message) && failed(), true);
  addEventListener('unhandledrejection', failed);
  setTimeout(tell, PATIENCE);
  addEventListener('noidsafe-started', () => {
    try {
      sessionStorage.removeItem(AGAIN);
    } catch {
      /* then not */
    }
  });
})();
