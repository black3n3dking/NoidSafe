// A safe, a backup, a payment request or an address as one link. A phone or computer opens it in the app, or else in the browser.
// What the link carries stands behind the #, and browsers never send that part to a server.
const PLACE = '/open';
const SCHEME = 'noidsafe:'; // how a web page calls the app on this device
const MOST = 60_000; // letters
// Chat apps add things: words around the link, a mark such as ?fbclid=1 before the #, or %23 in its place.
const LINK = /(?:https?:\/\/[^\s/?#%]+\/open\/?(?:\?[^\s#]*)?|noidsafe:(?:\/\/)?open\/?)(?:#|%23)([^\s<>"'”’)\]]+)/i;
const SEALED = /^noidsafebackup1:/; // its letters + / = would be cut off or changed by some chat apps

export const linkTo = (text, base) => {
  const s = String(text).trim();
  return `${base}${PLACE}#${SEALED.test(s) ? s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : s}`;
};

/** The same link for the app on this device. */
export const appLink = (text) => linkTo(text, SCHEME).replace(`${SCHEME}/`, SCHEME);

/** What a link carries. Anything that is not such a link comes back as it is, so every field takes both. */
export function readLink(text) {
  const s = String(text ?? '').trim();
  let inside = s.length <= MOST && LINK.exec(s)?.[1];
  if (!inside) return s;
  try {
    inside = decodeURIComponent(inside);
  } catch {
    // it was not written in that way
  }
  inside = inside.replace(/[.,;:!?]+$/, ''); // the end of a sentence
  return SEALED.test(inside) ? inside.replace(/-/g, '+').replace(/_/g, '/') : inside;
}
