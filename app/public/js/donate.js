// A donation to the people who make NoidSafe. It is an ordinary payment that is already filled in.
import { NOID } from './safe.js';

export const DONATE = 'o1ldud79sswetw3hup56zvp8jqjm74a80hj5j3l08uk5pu7x4nuksqgr64rg';

/** What is filled in: at most a tenth of what somebody has, and nothing if that is very little. */
export const tip = (balance) => ([50, 15, 5, 1].find((n) => balance >= n * 10 * NOID) ?? 0) * NOID;
