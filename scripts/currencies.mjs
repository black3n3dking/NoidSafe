// Writes app/public/js/currencies.js: which currency is used in which time zone, and what a dollar is worth in each.
//   node scripts/currencies.mjs
// Run it before a release. The values only have to be about right, because the app shows them with “≈”.
import { writeFileSync } from 'node:fs';

const get = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.text();
};
const [rates, places, zones] = await Promise.all([
  get('https://latest.currency-api.pages.dev/v1/currencies/usd.json').then(JSON.parse),
  get(
    'https://raw.githubusercontent.com/unicode-org/cldr-json/main/cldr-json/cldr-core/supplemental/currencyData.json',
  ).then(JSON.parse),
  get('https://data.iana.org/time-zones/tzdb/zone.tab'),
]);

// Where two currencies are legal, the one that prices are in.
const USUAL = { BT: 'BTN', HT: 'HTG', LS: 'LSL', NA: 'NAD', PA: 'USD', PS: 'ILS', SV: 'USD', TL: 'USD', ZW: 'USD' };
const names = new Intl.DisplayNames('en', { type: 'currency', fallback: 'none' });
const currencyOf = (country) => {
  const now = (places.supplemental.currencyData.region[country] ?? [])
    .flatMap(Object.entries)
    .filter(([, { _to, _tender }]) => !_to && _tender !== 'false')
    .map(([code]) => code);
  if (now.length > 1 && !USUAL[country]) console.log(`${country} has ${now.join(', ')}: ${now.at(-1)} is taken.`);
  return USUAL[country] ?? now.at(-1);
};

const found = {};
const add = (country, zone) => {
  const code = currencyOf(country);
  if (code && code !== 'USD' && rates.usd[code.toLowerCase()] > 0 && names.of(code))
    (found[code] ??= new Set()).add(zone);
};
const countries = new Set();
const used = {};
for (const line of zones.split('\n')) {
  if (!line || line.startsWith('#')) continue;
  const [country, , zone] = line.split('\t');
  if (!countries.has(country) && currencyOf(country)) (used[currencyOf(country)] ??= []).push(country);
  countries.add(country);
  add(country, zone);
}
// Browsers still use some older names, such as Asia/Calcutta.
for (const country of countries)
  for (const zone of new Intl.Locale(`und-${country}`).getTimeZones()) add(country, zone);

const codes = Object.keys(found).sort();
const lines = (value) => codes.map((c) => `  ${c}: ${value(c)},`).join('\n');
writeFileSync(
  new URL('../app/public/js/currencies.js', import.meta.url),
  `// Written by scripts/currencies.mjs.
export const TAKEN = '${rates.date}';

/** What one US dollar was worth on that day. */
export const PER_DOLLAR = {
${lines((c) => Number(rates.usd[c.toLowerCase()].toPrecision(4)))}
};

/** The time zones where each currency is used. Everywhere else it is the US dollar. */
export const ZONES = {
${lines((c) => `'${[...found[c]].sort().join(' ')}'`)}
};

/** The countries that use each currency, for the search in Settings. */
export const COUNTRIES = {
${['USD', ...codes].map((c) => `  ${c}: '${used[c].join(' ')}',`).join('\n')}
};

/** The currency of the country whose time zone this device is set to. Nothing is asked, and nothing is sent. */
export function homeCurrency(zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  return Object.keys(ZONES).find((code) => ZONES[code].split(' ').includes(zone)) ?? 'USD';
}
`,
);
console.log(`${codes.length} currencies, rates of ${rates.date}.`);
