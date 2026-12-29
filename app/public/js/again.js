// Nothing gives up because the network is away. It is tried again until it works, or until the person has gone on to something else.
const LONGEST = 15_000; // milliseconds between two tries

/** Waits a little longer each time, but no longer than until the internet is back. */
const comeback = (n) =>
  new Promise((yes) => {
    const done = () => {
      clearTimeout(timer);
      globalThis.removeEventListener?.('online', done);
      yes();
    };
    const timer = setTimeout(done, Math.min(LONGEST, 1000 * 2 ** n));
    globalThis.addEventListener?.('online', done);
  });

/** Would another try help, and is it harmless? Not once a payment is signed: the wallet itself sends that same one again. */
export const worthAgain = (e) => !!(e?.offline || e?.busy) && !e.signed;

/** `here`: does the person still wait for this? `waiting` is called after every try that found no network. */
export async function keepTrying(work, { here = () => true, waiting = () => {}, pause = comeback } = {}) {
  for (let n = 0; ; n++)
    try {
      return await work();
    } catch (e) {
      if (!worthAgain(e)) throw e;
      if (here()) {
        waiting();
        await pause(n);
      }
      if (!here()) throw Object.assign(new Error('Nobody waits for this any more.'), { quiet: true });
    }
}
