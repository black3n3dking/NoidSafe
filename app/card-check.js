// Checks the signature on a card (lists.js) in a thread of its own, because it takes a moment and must not hold up anybody else.
import { readFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { loadCore } from './public/js/signer.js';

const QUEUE = 50;
const PATIENCE = 30_000;

if (!isMainThread) {
  const core = await loadCore(readFileSync(new URL('./public/core.wasm', import.meta.url)));

  parentPort.on('message', ({ id, bytes }) => {
    try {
      parentPort.postMessage({ id, signed: core.signedBy(bytes) });
    } catch (e) {
      parentPort.postMessage({ id, error: String(e.message ?? e) });
    }
  });
}

/** Stands in for the wallet core where only `signedBy` is needed. */
export function cardChecker({ patience = PATIENCE } = {}) {
  const waiting = new Map();
  let thread = null;
  let count = 0;
  let alarm = null;

  /** The thread died or hangs. The next card gets a new one. */
  function fail() {
    clearTimeout(alarm);
    thread?.terminate();
    thread = null;
    for (const { no } of waiting.values()) no(new Error('The check failed.'));
    waiting.clear();
  }

  function watch() {
    clearTimeout(alarm);
    if (waiting.size) alarm = setTimeout(fail, patience).unref();
  }

  function start() {
    thread = new Worker(new URL(import.meta.url));
    thread.on('message', ({ id, signed, error }) => {
      if (!waiting.has(id)) return;
      const { yes, no } = waiting.get(id);
      waiting.delete(id);
      watch();
      if (error) no(new Error(error));
      else yes(signed);
    });
    thread.on('error', fail);
    thread.unref(); // only after the listeners, because adding one holds the program open again
  }

  return {
    signedBy(bytes) {
      if (waiting.size >= QUEUE) return Promise.reject(new Error('Too many cards at once.'));
      if (!thread) start();
      return new Promise((yes, no) => {
        waiting.set(++count, { yes, no });
        if (waiting.size === 1) watch();
        thread.postMessage({ id: count, bytes });
      });
    },
  };
}
