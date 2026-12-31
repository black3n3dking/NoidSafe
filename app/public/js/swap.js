// Swapping NOID and tokens, on the DEX and on the launchpad. Only this wallet's own money, and only ever into this wallet.
import { keepTrying } from './again.js';
import { choose } from './picker.js';
import { stayAwake } from './platform.js';
import { NOID, tokenName } from './safe.js';
import {
  action,
  againNote,
  button,
  closeDialog,
  copyButton,
  explain,
  h,
  icon,
  iconButton,
  money,
  noid,
  noidIcon,
  openDialog,
  parseMoney,
  problemLine,
  rows,
  short,
  spinner,
  toast,
  units,
  unitsOf,
  usd,
  usdText,
} from './ui.js';

const FRESH = 15_000; // milliseconds between two looks at the prices, while somebody types
const LARGE = 0.05; // a swap that moves the price this much gets a warning
const FEE_ROOM = 20_000; // a network fee, with some to spare
const percent = (n) => (n < 0.0001 ? 'under 0.01%' : `${(n * 100).toFixed(n < 0.01 ? 2 : 1)}%`);

/** The code of a token, from a QR code or a link of the block explorer. */
export const readToken = (text) =>
  /^(?:https:\/\/noidexplorer\.org\/token\/)?([0-9a-f]{64})\/?$/.exec(text.trim())?.[1] ?? null;

/** `held` lists the tokens of the account in use, and `ended` tells how a swap ended, or nothing while it is on its way. */
export function swapping({ app, held, loadHeld, tokenIcon, ended, open }) {
  const rpc = (...a) => app.net().rpc(...a);
  let known = []; // every token that can be swapped, the busiest first

  /** Two empty strings stand for NOID. `amount` is filled in after a swap that got only half way. */
  function swap({ pay = '', get = null, amount = 0 } = {}) {
    const problem = problemLine();
    const { active } = app.status();
    let max = false;

    const market = (asset) => known.find((t) => t.asset === asset);
    const mine = (asset) => BigInt(held(active).find((t) => t.asset === asset)?.units ?? 0);
    const name = (asset) => (asset ? tokenName(market(asset) ?? { asset }) : 'NOID');
    const much = (asset, n) => `${asset ? units(n) : money(Number(n), 6)} ${name(asset)}`;

    const value = h('input', { inputmode: 'decimal', placeholder: '0', autocomplete: 'off', 'aria-label': 'You pay' });
    const result = h('output', { class: 'num', 'aria-label': 'You get' }, '0');
    const worth = h('small', { class: 'usd num' });
    const note = h('small', { class: 'hint', role: 'status' });
    const have = h('span', { class: 'hint' });
    const [from, to] = [h('span', { class: 'unit' }), h('span', { class: 'unit' })];

    const typed = () => (pay ? unitsOf(value.value) : BigInt(parseMoney(value.value) ?? 0));

    /** From one token to another there is NOID in between. */
    const steps = () => [pay && { asset: pay, buy: false }, get && { asset: get, buy: true }].filter(Boolean);

    let turn = 0;
    async function draw() {
      const now = ++turn;
      const gross = typed();
      note.textContent = worth.textContent = '';
      if (!gross) return (result.textContent = '0');
      if (!pay) worth.textContent = usdText(Number(gross));
      let n = String(gross);
      let impact = 0;
      try {
        for (const s of steps()) {
          const q = await rpc('walletQuote', [market(s.asset).market, s.buy, n]);
          n = q.output;
          impact = 1 - (1 - impact) * (1 - q.impact);
          if (!s.buy && now === turn) worth.textContent = usdText(Number(n));
        }
      } catch {
        if (now === turn) result.textContent = '—';
        return;
      }
      if (now !== turn) return;
      result.textContent = get ? units(n) : money(Number(n), 6);
      const large = impact > LARGE && `Moves the price by ${percent(impact)}. Try less.`;
      const young = steps().some((s) => market(s.asset).market.kind === 'curve') && 'Launchpad token: new and risky.';
      note.textContent = [large, young].filter(Boolean).join(' ');
    }

    function item(asset) {
      if (!asset) return { value: '', label: 'NOID', note: money(app.status().balance), picture: noidIcon };
      const t = market(asset);
      const own = mine(asset);
      const place = t.market.kind === 'curve' && 'Launchpad';
      return {
        value: asset,
        label: name(asset),
        note: [own > 0n && units(own), place, short(asset)].filter(Boolean).join(' · '), // names can be copied
        words: asset,
        picture: (size) => tokenIcon(t, size),
      };
    }

    function drawSides() {
      const own = known.filter((t) => mine(t.asset) > 0n);
      const rest = known.filter((t) => !own.includes(t));
      const side = (box, list, asset, pick, what) => {
        const picker = choose(list.map(item), asset, pick, 'Search tokens');
        picker.setAttribute('aria-label', `${what}: ${name(asset)}`);
        box.replaceChildren(picker);
      };
      side(from, ['', ...own.map((t) => t.asset)], pay, (x) => sides(x, x === get ? pay : get), 'You pay');
      side(to, ['', ...[...own, ...rest].map((t) => t.asset)], get, (x) => sides(x === pay ? get : pay, x), 'You get');
      have.textContent = `You have ${pay ? units(mine(pay)) : money(app.status().balance)}`;
      draw();
    }

    function sides(nextPay, nextGet) {
      if (nextPay !== pay) value.value = '';
      max = false;
      problem.textContent = '';
      [pay, get] = [nextPay, nextGet];
      if (pay && !mine(pay)) pay = '';
      if (pay === get) get = pay ? '' : known[0].asset;
      drawSides();
    }

    value.addEventListener('input', () => {
      max = false;
      problem.textContent = '';
      draw();
    });

    const first = () =>
      openDialog(
        'Swap',
        [
          h('label', {}, 'You pay', h('span', { class: 'suffix' }, value, from), worth),
          h(
            'div',
            { class: 'title-row' },
            have,
            button(
              'Max',
              () => {
                max = !pay;
                value.value = (pay ? units(mine(pay)) : money(app.status().balance)).replace(/,/g, '');
                draw();
              },
              'small',
            ),
          ),
          h(
            'div',
            { class: 'flip' },
            iconButton('swap', 'Turn around', () => sides(get, pay)),
          ),
          h('div', { class: 'field' }, 'You get', h('span', { class: 'suffix' }, result, to), note),
          problem,
        ],
        button('Cancel', closeDialog),
        action('Next', next, { kind: 'primary', problem, busy: 'Checking…' }),
      );

    async function next() {
      const gross = typed();
      if (!gross) throw new Error('Enter an amount, for example 6 or 6.5.');
      if (pay && gross > mine(pay)) throw new Error(`You have ${much(pay, mine(pay))}.`);
      const [one, two] = steps();
      const seen = await rpc('walletPreviewSwap', [
        one.asset,
        one.buy,
        max ? 'max' : pay ? String(gross) : Number(gross),
      ]);
      const plan = { seen, two, output: seen.output, minimum: seen.minimum, impact: seen.impact };
      if (two) {
        const at = (n) => rpc('walletQuote', [market(two.asset).market, true, n]);
        const [usual, worst] = [await at(seen.output), await at(seen.minimum)];
        plan.output = usual.output;
        plan.minimum = String((BigInt(worst.output) * 98n) / 100n || 1n);
        plan.impact = 1 - (1 - seen.impact) * (1 - usual.impact);
      }
      await review(plan);
    }

    async function review({ seen, two, output, minimum, impact }) {
      await app.ensureOpen();
      problem.textContent = '';
      const code = get || pay;
      const young = steps().some((s) => market(s.asset).market.kind === 'curve');
      const pools = steps().filter((s) => market(s.asset).market.kind === 'pool').length;
      openDialog(
        'Review',
        [
          h('p', { class: 'headline num' }, `Swap ${much(pay, seen.gross)}`),
          usd(Number(pay ? seen.output : seen.gross)),
          rows([
            ['You get about', much(get, output)],
            ['You get at least', h('strong', {}, much(get, minimum))],
            ['Network fee', `up to ${noid(seen.fee_micronoid * (two ? 2 : 1), 6)}`],
            pools > 0 && ['Pool fee', pools > 1 ? '0.3% twice' : '0.3%'],
            ['Price impact', percent(impact)],
            [name(code), h('span', { class: 'mono' }, short(code), copyButton(code, 'Copy token'))],
          ]),
          impact > LARGE &&
            h(
              'p',
              { class: 'notice warn' },
              icon('help'),
              `Moves the price by ${percent(impact)}. Less gets a better price.`,
            ),
          young && h('p', { class: 'notice warn' }, icon('help'), 'Launchpad token: new and risky.'),
          two &&
            h('p', { class: 'notice' }, icon('clock'), 'Two swaps in a row. Keep the app open for about 2 minutes.'),
          againNote(seen),
          h('p', { class: 'hint' }, 'If the price moves too far, nothing is swapped. Names can be copied. No undo.'),
          problem,
        ],
        button('Back', first),
        action(
          'Swap',
          async () => {
            const rest = stayAwake();
            try {
              const { txid } = await rpc('walletSwap', [seen]);
              if (two) return secondStep(txid, minimum); // goes on by itself
            } finally {
              rest();
            }
            closeDialog();
            toast('Swapping. Done in about a minute.');
            await app.route();
          },
          { kind: 'primary', problem, busy: 'Signing…' },
        ),
      );
    }

    /** The NOID of the first swap becomes the other token, for at least what was shown. If anything is in the way, it stays NOID. */
    async function secondStep(txid, minimum) {
      const step = h('p', { class: 'headline', role: 'status' }, 'Step 1 of 2');
      const body = h(
        'div',
        { class: 'stack center' },
        spinner(56),
        step,
        h('p', { class: 'hint' }, 'Keep the app open.'),
      );
      openDialog('Swapping', body);
      const rest = stayAwake();
      const same = () => app.status().active === active && open();
      let got = null;
      try {
        while (!(got = ended(txid))) {
          await new Promise((yes) => setTimeout(yes, 3000));
          if (!same()) return;
          if (!ended(txid)) await rpc('walletGetBalance').catch(() => {});
        }
        if (got.status !== 'done') throw new Error('The price moved. Nothing was swapped.');
        step.textContent = 'Step 2 of 2';
        const { spendable_micronoid: free } = await keepTrying(() => rpc('walletGetBalance'), { here: same });
        const all = Number(got.swap.output);
        const seen = await keepTrying(
          () => rpc('walletPreviewSwap', [get, true, free < all + FEE_ROOM ? 'max' : all, minimum]),
          { here: same },
        );
        if (!same()) return;
        await rpc('walletSwap', [seen]);
        if (body.isConnected) closeDialog();
        toast('Swapping. Done in about a minute.');
      } catch (e) {
        if (e.quiet) return;
        const half = got?.status === 'done';
        const text = half ? `You have ${noid(Number(got.swap.output), 6)} now. ${explain(e)}` : explain(e);
        if (!body.isConnected) toast(text);
        else
          openDialog(
            'Swap stopped',
            h('p', {}, text),
            button('Close', closeDialog),
            half && button('Swap the NOID', () => swap({ get, amount: Number(got.swap.output) }), 'primary'),
          );
      } finally {
        rest();
        if (app.status().active === active) app.route();
      }
    }

    const loading = h('p', { class: 'hint center', role: 'status' }, spinner(36), 'Loading tokens…');
    const load = async () => {
      const [list] = await Promise.all([rpc('walletMarkets'), loadHeld(active).catch(() => {})]);
      if (list.length) known = list;
    };
    const show = () => {
      if (get === null) get = pay ? '' : (known[0]?.asset ?? '');
      for (const asset of [pay, get]) if (asset && !market(asset)) throw new Error('This token cannot be swapped.');
      sides(pay, get);
      if (amount) value.value = money(amount).replace(/,/g, '');
      first();
      draw();
      value.focus();
    };

    async function begin() {
      openDialog('Swap', loading, button('Cancel', closeDialog));
      try {
        await keepTrying(load, { here: () => loading.isConnected && loading.closest('dialog').open });
        if (!loading.isConnected) return;
        if (!known.length) throw new Error('No token can be swapped right now.');
        show();
      } catch (e) {
        if (!e.quiet && loading.isConnected) loading.replaceChildren(explain(e));
        return;
      }
      const timer = setInterval(async () => {
        if (!value.isConnected && !loading.isConnected && !document.getElementById('dialog').open)
          return clearInterval(timer);
        if (!value.isConnected || document.hidden) return;
        const list = await rpc('walletMarkets').catch(() => []);
        if (list.length) known = list;
        if (value.isConnected && market(pay || get)) draw();
      }, FRESH);
    }
    return begin();
  }

  return swap;
}
