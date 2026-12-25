// Reads QR codes with the camera. The pictures are looked at on this device and never kept or sent.
import './jsqr.js'; // jsQR 1.4.0 by Cosmo Wolfe, Apache License 2.0, unchanged
import { button, closeDialog, h, openDialog } from './ui.js';

const WIDE = 640; // pixels are enough for a code on a phone's screen
const PAUSE = 120; // milliseconds between two looks

/** What the code in this picture says, or null. */
export const readCode = ({ data, width, height }) =>
  globalThis.jsQR(data, width, height, { inversionAttempts: 'dontInvert' })?.data || null;

export const canScan = () => !!navigator.mediaDevices?.getUserMedia;

/** Shows the camera until `use` accepts what a code says. `use` returns false to keep looking. */
export async function scan(use, back) {
  const video = h('video', { class: 'camera', playsinline: '', muted: '' });
  const note = h('p', { class: 'hint', role: 'status' }, 'Point the camera at the QR code.');
  const dialog = document.getElementById('dialog');
  let stream = null;
  let done = false;

  const stop = () => {
    done = true;
    for (const track of stream?.getTracks() ?? []) track.stop();
    dialog.removeEventListener('close', stop);
  };

  openDialog(
    'Scan QR code',
    [video, note],
    button('Back', () => {
      stop();
      if (back) back();
      else closeDialog();
    }),
  );
  dialog.addEventListener('close', stop);

  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch (e) {
    note.textContent =
      e.name === 'NotFoundError'
        ? 'This device has no camera.'
        : 'NoidSafe may not use the camera. Allow it in your settings.';
    note.className = 'bad';
    return;
  }
  if (done) return stop();
  video.srcObject = stream;
  await video.play().catch(() => {});

  const canvas = h('canvas');
  const pen = canvas.getContext('2d', { willReadFrequently: true });

  const look = () => {
    if (done) return;
    if (video.videoWidth) {
      canvas.width = Math.min(WIDE, video.videoWidth);
      canvas.height = Math.round((video.videoHeight * canvas.width) / video.videoWidth);
      pen.drawImage(video, 0, 0, canvas.width, canvas.height);
      const text = readCode(pen.getImageData(0, 0, canvas.width, canvas.height));
      if (text) {
        if (use(text) !== false) return stop();
        note.textContent = 'This is not a Parano1d address or request.';
      }
    }
    setTimeout(look, PAUSE);
  };
  look();
}
