import { loadCore } from './signer.js';

// Prepared while it still arrives, which saves a slow phone the wait.
const core = WebAssembly.compileStreaming(fetch('/core.wasm'))
  .catch(() =>
    fetch('/core.wasm')
      .then((r) => r.arrayBuffer())
      .then((bytes) => WebAssembly.compile(bytes)),
  )
  .then(loadCore);

onmessage = async ({ data: { id, method, params } }) => {
  try {
    postMessage({ id, result: (await core)[method](...params) });
  } catch (e) {
    postMessage({ id, error: String(e?.message ?? e), locked: e?.locked });
  }
};
