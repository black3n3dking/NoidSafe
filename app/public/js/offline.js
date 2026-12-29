// Paying without internet. The person who is paid shows a request as a QR code, the other one signs it on their own device and hands
// the finished payment back as a file. Whoever is online first sends it. Until a block has it, it is a promise and not money.
import { isAddress } from './address.js';
import { readLink } from './links.js';

const LETTERS = /^[A-Za-z0-9_-]{43}$/;
const START = 'NOIDPAY1';
const MOST = 2_000_000; // bytes, more than the largest payment

export const FILE = 'payment.noidpay';

const toHex = (text) =>
  Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
    c.charCodeAt(0).toString(16).padStart(2, '0'),
  ).join('');

const fromHex = (hex) =>
  btoa(String.fromCharCode(...hex.match(/../g).map((x) => parseInt(x, 16))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** `net`: what signing needs to know about the network. It is left out if the one who asks does not know it either. */
export function requestText({ address, amount, net }) {
  const parts = [amount && `a=${amount}`];
  if (net) parts.push(`h=${net.height}`, `n=${fromHex(net.anchor)}`, `s=${net.slots.join('-')}`, `f=${net.fee}`);
  const rest = parts.filter(Boolean).join('&');
  return `parano1d:${address}${rest && `?${rest}`}`;
}

/** Reads such a request, or a plain address. Null for anything else. */
export function readRequest(text) {
  const [, address, rest = ''] = /^(?:parano1d:)?(o1[a-z0-9]+)(?:\?(.*))?$/.exec(readLink(text)) ?? [];
  if (!address || !isAddress(address)) return null;

  const all = new URLSearchParams(rest);
  const whole = (v) => (/^\d{1,15}$/.test(v ?? '') ? Number(v) : null);
  const slots = (all.get('s') ?? '').split('-').map(whole);
  const net = { height: whole(all.get('h')), anchor: all.get('n') ?? '', slots, fee: whole(all.get('f')) };
  const complete = net.height && net.fee && LETTERS.test(net.anchor) && slots.length === 2 && slots.every(Boolean);

  return {
    address,
    amount: whole(all.get('a')) || null,
    net: complete && slots[0] !== slots[1] ? { ...net, anchor: toHex(net.anchor) } : null,
  };
}

/** The file that is handed over: a few letters that say what it is, then the signed payment. */
export const paymentFile = (hex) =>
  new Uint8Array([...new TextEncoder().encode(START), ...hex.match(/../g).map((x) => parseInt(x, 16))]);

export function readPaymentFile(bytes) {
  const start = new TextDecoder().decode(bytes.slice(0, START.length));
  if (start !== START || bytes.length > MOST) throw new Error('This is not a payment file.');
  return bytes.slice(START.length);
}
