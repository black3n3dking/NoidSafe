// The moving code that hands over a payment between two devices without internet.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInThisContext } from 'node:vm';
import { collector, movingCode } from '../public/js/moving.js';
import { qr } from '../public/js/qr.js';

runInThisContext(readFileSync(new URL('../public/js/jsqr.js', import.meta.url), 'utf8'));
const readCode = ({ data, width, height }) => globalThis.jsQR(data, width, height, { inversionAttempts: 'dontInvert' });

/** What a camera would see: the code on white, four pixels for each square. */
function photo(content) {
  const cells = qr(content);
  const width = (cells.length + 8) * 4;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  cells.forEach((row, y) =>
    row.forEach((on, x) => {
      for (let i = 0; on && i < 16; i++) {
        const at = (((y + 4) * 4 + (i >> 2)) * width + (x + 4) * 4 + (i & 3)) * 4;
        data.fill(0, at, at + 3);
      }
    }),
  );
  return { data, width, height: width };
}

test('codes of every size are read back exactly', () => {
  for (const size of [1, 17, 78, 154, 230, 271, 367, 461, 586, 718, 858, 1003, 1171, 1273]) {
    const bytes = randomBytes(size);
    assert.deepEqual(Buffer.from(readCode(photo(bytes)).binaryData), bytes, `${size} bytes`);
  }
  assert.throws(() => qr(randomBytes(1274)), /Too long/);
  const text = `parano1d:o1${'x'.repeat(200)}`;
  assert.equal(readCode(photo(text)).data, text);
});

test('a payment arrives although the camera misses many codes and starts in the middle', () => {
  const payment = new Uint8Array(randomBytes(90_142));
  const code = movingCode(payment);
  const read = collector();
  let looked = 0;
  for (let n = 40; !read.whole; n++) {
    if (n % 3 === 0) continue; // missed
    looked++;
    const part = read.add(readCode(photo(code(n))).binaryData);
    read.add(code(n)); // seen twice
    assert.ok(part > 0 && part <= 1);
    assert.ok(looked < 270, 'about as many codes as there are pieces are enough');
  }
  assert.deepEqual(read.whole, payment);
});

test('foreign, broken and mixed codes do no harm', () => {
  const read = collector();
  const [a, b] = [new Uint8Array(randomBytes(3000)), new Uint8Array(randomBytes(2500))];
  for (const wrong of [null, [], [1, 2, 3], new Uint8Array(12), randomBytes(500)]) assert.equal(read.add(wrong), null);
  const huge = movingCode(a)(0);
  huge[7] = 255;
  assert.equal(read.add(huge), null, 'far too long');

  // Somebody else's payment comes in between.
  read.add(movingCode(a)(0));
  for (let n = 0; !read.whole; n++) read.add(movingCode(b)(n));
  assert.deepEqual(read.whole, b);

  // A misread piece is noticed, and collecting starts again.
  const again = collector();
  const bad = movingCode(a)(1);
  bad[500] ^= 1;
  again.add(bad);
  for (let n = 0; !again.whole && n < 40; n++) again.add(movingCode(a)(n));
  assert.deepEqual(again.whole, a);
});
