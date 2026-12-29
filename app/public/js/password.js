// Everybody chooses their own password, also a simple one. Nothing is said about it.

const LEAST = 4; // characters

/** Why a password cannot be used at all, or null. */
export const badPassword = (password) =>
  [...password.normalize('NFKC')].length < LEAST ? `Use at least ${LEAST} characters.` : null;
