// Is the block number that the network reports believable? A safe's end date and its next reset are block numbers, so a server
// that lies about the current one could shorten a safe or lock its limit for years, while every date on screen looks right.
import { BLOCK_SECONDS, DAY_BLOCKS } from './safe.js';

/** A real block and its time. Since the network's upgrade at block 210,537, blocks have come every 30 seconds on average. */
const KNOWN = { height: 424_000, at: Date.UTC(2026, 11, 24, 9, 23, 28) };

const DRIFT = 0.01; // far more than blocks have ever drifted
const LAG = 20; // blocks two honest nodes may differ by

export function believable(height, now = Date.now()) {
  const passed = (now - KNOWN.at) / 1000 / BLOCK_SECONDS;
  const room = 2 * DAY_BLOCKS + Math.abs(passed) * DRIFT;

  return Math.abs(height - KNOWN.height - passed) <= room;
}

/** `own` answers with the height of the person's own node, or null. That node checks every block itself, so it knows best. */
export const heightCheck =
  (own = async () => null) =>
  async (height) => {
    const mine = await own();
    if (mine ? Math.abs(height - mine) <= LAG : believable(height)) return;
    throw new Error(
      mine
        ? 'The network and your own node disagree about the current block. Nothing was sent. Try again in a minute.'
        : 'The network’s block number does not fit today’s date. Check the date on this device. If it is right, do not send anything now, and update NoidSafe.',
    );
  };
