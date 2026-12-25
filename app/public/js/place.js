// noidsafe.com is one page that says what NoidSafe is. The wallet, and everything else, is on app.noidsafe.com. Browsers keep
// everything apart for each address, so nothing on the front page can ever reach a wallet. Any other address, such as your own
// server, is both in one.
const FRONT = 'noidsafe.com';

/** Is this the front page's address? */
export const isFront = ({ hostname }) => hostname === FRONT;

/** Is this the address of the wallet alone, which leaves the telling to the front page? */
export const isWallet = ({ hostname }) => hostname === `app.${FRONT}`;

export const STORY = `https://${FRONT}/`;

/** The same page of the wallet's own address. */
export const inApp = ({ protocol, host }, path = '/') => `${protocol}//app.${host}${path}`;

/** Where a page asked for at the front page's address is, or `null` for the front page itself. */
export const elsewhere = (at) => {
  const name = at.pathname.replace(/^\/+|\/+$/g, '');
  if (!name) return null;
  return name === 'connect' ? '/' : inApp(at, `/${name}`);
};
