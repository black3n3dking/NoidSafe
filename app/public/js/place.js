// noidsafe.com is one page that says what NoidSafe is. The wallet, and everything else, is on app.noidsafe.com. Browsers keep
// everything apart for each address, so nothing on the front page can ever reach a wallet. Any other address, such as your own
// server, is only the wallet.
const FRONT = 'noidsafe.com';

/** Is this the front page's address? */
export const isFront = ({ hostname }) => hostname === FRONT;

export const STORY = `https://${FRONT}/`;

/* Browsers keep everything apart for each address, so the front page cannot know whether there is a wallet. The wallet's own address
   leaves it one note, yes or no, and nothing else. Then the front page can offer the way back to it. */
const NOTE = 'wallet=yes';
export const noteWallet = (has, { hostname } = location) => {
  if (hostname !== `app.${FRONT}`) return;
  document.cookie = `${NOTE}; Domain=${FRONT}; Path=/; Secure; SameSite=Strict; Max-Age=${has ? 31_536_000 : 0}`;
};
export const walletNoted = () => document.cookie.split('; ').includes(NOTE);

/** The same page of the wallet's own address. */
export const inApp = ({ protocol, host }, path = '/') => `${protocol}//app.${host}${path}`;

/** Where a page asked for at the front page's address is, or `null` for the front page itself. */
export const elsewhere = (at) => {
  const name = at.pathname.replace(/^\/+|\/+$/g, '');
  if (!name) return null;
  return name === 'connect' ? '/' : inApp(at, `/${name}`);
};
