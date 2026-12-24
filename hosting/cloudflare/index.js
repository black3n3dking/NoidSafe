// The entry for Cloudflare, which loads WebAssembly as a module.
import core from '../../app/public/core.wasm';
import { worker } from './worker.js';

export default worker(core);
