import { loadCore } from './signer.js';

const core = fetch('/core.wasm')
  .then((r) => r.arrayBuffer())
  .then(loadCore);

onmessage = async ({ data: { id, method, params } }) => {
  try {
    postMessage({ id, result: (await core)[method](...params) });
  } catch (e) {
    postMessage({ id, error: String(e?.message ?? e), locked: e?.locked });
  }
};
