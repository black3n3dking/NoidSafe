// New versions of the installed apps, from this project's releases. The app only learns the number here. Loading
// the new version, checking who signed it and installing it are done outside the page: in desktop/src/main.rs and Updates.java.
import { VERSION } from './version.js';

const EVERY = 12 * 3_600_000;

const code = (version) => version.split('.').reduce((total, part) => total * 1000 + Number(part), 0);

/** Is `version` higher than the one that is running? Anything that is not a version number is not. */
export const newer = (version, than = VERSION) =>
  /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version ?? '') && code(version) > code(than);

/** `updater` is what the app can do outside the page, or null on the website. `quiet`: ask nobody by itself. */
export function appUpdates({ store, updater, quiet, changed }) {
  const last = () => store.read('update', {});

  /** The version that can be installed, or null. */
  const ready = () => (updater && newer(last().version) ? last().version : null);

  async function check() {
    const before = ready();
    const version = await updater.check();
    store.write('update', { ...last(), version, at: Date.now() });
    if (ready() !== before) changed();
    return ready();
  }

  let again = null;
  const auto = () => last().auto !== false;
  const look = () => {
    if (auto() && !quiet() && Date.now() - (last().at ?? 0) > EVERY) {
      clearTimeout(again);
      check().catch(() => (again = setTimeout(look, 60_000)));
    }
  };
  if (updater) {
    setTimeout(look, 5000);
    setInterval(look, 3_600_000);
  }

  return {
    possible: !!updater,
    /** Opens the download page, where the app cannot replace itself. */
    page: updater?.page,
    ready,
    check,
    start: () => updater?.start(),
    state: () => updater?.state(),
    install: () => updater?.install(),
    auto,
    setAuto: (on) => store.write('update', { ...last(), auto: on }),
  };
}
