// Reads QR codes with the camera. The pictures are looked at on this device and never kept or sent.
import { collector } from './moving.js';
import { button, closeDialog, h, openDialog } from './ui.js';

const WIDE = 720; // pixels. More makes it slower and finds less, because the noise of the camera counts too
const NEAR = 460; // the same once it is known where the code is
const MISSES = 3; // before the whole picture is searched again
const PAUSE = 10; // milliseconds between two looks

/** jsQR 1.4.0 by Cosmo Wolfe, Apache License 2.0, unchanged. It is large, so it is only read when somebody scans. */
const reader = () => import('./jsqr.js');

/** The code in this picture as { data, binaryData }, or null. */
export const readCode = ({ data, width, height }) =>
  globalThis.jsQR(data, width, height, { inversionAttempts: 'dontInvert' });

/** The square around a code with some room to move, as parts of the whole picture. `seen` is the square that was looked at. */
function around(corners, seen, wide) {
  const spots = ['topLeftCorner', 'topRightCorner', 'bottomLeftCorner', 'bottomRightCorner'].map((k) => corners[k]);
  const [xs, ys] = [spots.map((s) => s.x / wide), spots.map((s) => s.y / wide)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [w, t] = [Math.max(...xs) - x, Math.max(...ys) - y];
  const size = Math.min(1, Math.max(w, t) * 1.3 * seen.size);
  const inside = (v) => Math.min(1 - size, Math.max(0, v - size / 2));
  return { x: inside(seen.x + (x + w / 2) * seen.size), y: inside(seen.y + (y + t / 2) * seen.size), size };
}

export const canScan = () => !!navigator.mediaDevices?.getUserMedia;

/** Shows the camera until `use` accepts the text of a code, or until the moving code of a payment is complete, which goes to `take`.
 *  `use` returns false to keep looking. */
export async function scan(use, take, back) {
  const video = h('video', { class: 'camera', playsinline: '', muted: '' });
  const note = h('p', { class: 'hint', role: 'status' }, 'Point the camera at the QR code.');
  const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': 'Payment read' });
  const dialog = document.getElementById('dialog');
  const payment = collector();
  let stream = null;
  let done = false;

  const stop = () => {
    done = true;
    for (const track of stream?.getTracks() ?? []) track.stop();
    dialog.removeEventListener('close', stop);
  };

  openDialog(
    'Scan QR code',
    [video, bar, note],
    button('Back', () => {
      stop();
      if (back) back();
      else closeDialog();
    }),
  );
  dialog.addEventListener('close', stop);

  const reading = reader();
  reading.catch(() => {}); // told below
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
  } catch (e) {
    note.textContent =
      e.name === 'NotFoundError'
        ? 'This device has no camera.'
        : 'NoidSafe may not use the camera. Allow it in your settings.';
    note.className = 'bad';
    return;
  }
  try {
    await reading;
  } catch {
    stop();
    note.textContent = 'The scanner did not load. Check your connection and try again.';
    note.className = 'bad';
    return;
  }
  if (done) return stop();
  video.srcObject = stream;
  await video.play().catch(() => {});

  const canvas = h('canvas');
  const pen = canvas.getContext('2d', { willReadFrequently: true });

  let misses = 0;
  let near = null; // where the last code was, so that only this part is looked at next

  const look = () => {
    if (done) return;
    const side = Math.min(video.videoWidth, video.videoHeight); // the same square that the person sees
    if (side) {
      const [left, top] = [(video.videoWidth - side) / 2, (video.videoHeight - side) / 2];
      const part = near ?? { x: 0, y: 0, size: 1 };
      canvas.width = canvas.height = Math.min(near ? NEAR : WIDE, side * part.size);
      const size = side * part.size;
      pen.drawImage(video, left + part.x * side, top + part.y * side, size, size, 0, 0, canvas.width, canvas.height);
      const code = readCode(pen.getImageData(0, 0, canvas.width, canvas.height));
      misses = code ? 0 : misses + 1;
      if (code) near = around(code.location, part, canvas.width);
      else if (misses >= MISSES) near = null;
      const read = code && payment.add(code.binaryData);
      if (payment.whole) {
        stop();
        return take(payment.whole);
      }
      if (typeof read === 'number') {
        bar.hidden = false;
        bar.value = read;
        note.textContent = `Hold still. ${Math.floor(read * 100)} %`;
      } else if (code?.data) {
        if (use(code.data) !== false) return stop();
        note.textContent = 'Not a Parano1d code.';
      }
    }
    setTimeout(look, PAUSE);
  };
  look();
}
