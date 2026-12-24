// Where the NoidSafe server keeps the sealed boxes of lists.js: one file each, in a folder that is never part of the code.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const tagOf = (body) => createHash('sha256').update(body).digest('hex');

export function fileStore(folder, { max = 10 * 2 ** 30 } = {}) {
  const busy = new Map();
  let used = null;

  /** One change at a time for each box. */
  const alone = (key, work) => {
    const turn = (busy.get(key) ?? Promise.resolve()).then(work, work);
    const rest = turn.catch(() => {}).then(() => busy.get(key) === rest && busy.delete(key));
    busy.set(key, rest);
    return turn;
  };

  const start = async () => {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const sizes = await Promise.all((await readdir(folder)).map((f) => stat(join(folder, f)).then((s) => s.size)));
    return sizes.reduce((sum, n) => sum + n, 0);
  };

  const read = async (key) => {
    // Only a missing file is an empty box. After any other failure, writing could replace a full one.
    const body = await readFile(join(folder, key), 'utf8').catch((e) => {
      if (e.code === 'ENOENT') return null;
      throw Object.assign(new Error('The storage is not answering.'), { status: 503 });
    });

    return body === null ? null : { body, tag: tagOf(body) };
  };

  return {
    read,
    remove: (key) =>
      alone(key, async () => {
        used = await (used ?? start());
        const old = await read(key);
        if (!old) return;
        await rm(join(folder, key));
        used -= Buffer.byteLength(old.body);
      }),
    /** Writes only if the box still is what the writer has seen (`tag`), or is new (null). Returns the new tag, or false. */
    write: (key, body, tag) =>
      alone(key, async () => {
        used = await (used ?? start());
        const old = await read(key);
        if ((old?.tag ?? null) !== tag) return false;

        const more = Buffer.byteLength(body) - Buffer.byteLength(old?.body ?? '');
        if (more > 0 && used + more > max) throw Object.assign(new Error('The storage is full.'), { status: 507 });

        const part = join(folder, `.${randomUUID()}`);
        await writeFile(part, body, { mode: 0o600 });
        await rename(part, join(folder, key)); // whole or not at all, even if the power fails
        used += more;
        return tagOf(body);
      }),
  };
}
