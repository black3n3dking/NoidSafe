// noidsafe.com tells people what NoidSafe is, and app.noidsafe.com is the wallet. Browsers keep everything apart for each
// address, so nothing on the front page can ever reach a wallet. Any other address, such as your own server, is both in one.
const FRONT = 'noidsafe.com';

/** Is this the front page's address? */
export const isFront = ({ hostname }) => hostname === FRONT;

/** The same page of the wallet's own address. */
export const inApp = ({ protocol, host }, path = '/') => `${protocol}//app.${host}${path}`;

/** What the front page's address shows for a path: the page itself, or `null` when that belongs to the wallet. */
export const frontPage = (path) => {
  const name = path.replace(/^\/+|\/+$/g, '');
  if (['', 'connect'].includes(name)) return 'story';
  return ['get', 'help'].includes(name) ? name : null;
};
