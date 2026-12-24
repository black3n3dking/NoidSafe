// Turns the chain's contract records into transactions people recognise: payments, requests and their confirmations.
export function buildTransactions(record, built, safeCalls, gateCalls, waiting, funding = []) {
  const { signers, beneficiary, recovery } = record.terms;
  const count = signers.length;

  const oldest = (a, b) => a.height - b.height;

  const list = funding.map((f) => ({
    kind: 'deposit',
    amount: f.amount,
    height: f.height,
    txid: f.txid,
    status: 'done',
    steps: [{ what: 'Funded', by: f.by, height: f.height }],
  }));

  for (const c of [...safeCalls].sort(oldest)) {
    const base = { txid: c.txid, height: c.height, fee: c.fee, left: c.retained };
    if (c.terminal)
      list.push({
        ...base,
        kind: 'collect',
        amount: c.payout?.amount ?? 0,
        to: recovery,
        status: 'done',
        steps: [{ what: 'Collected', by: c.authority, height: c.height }],
      });
    else if (!c.payout) continue;
    else if (c.payout.address === built.gates[0]?.address) {
      list.push({
        ...base,
        kind: 'request',
        amount: c.payout.amount,
        to: beneficiary,
        status: 'open',
        stage: 0,
        carry: c.payout.amount,
        steps: [{ what: 'Created', by: c.authority, height: c.height }],
      });
    } else
      list.push({
        ...base,
        kind: 'payment',
        amount: c.payout.amount,
        to: c.payout.address,
        status: 'done',
        steps: [{ what: 'Paid within the limit', by: c.authority, height: c.height }],
      });
  }

  const open = (stage, amount, before = Infinity) =>
    list.find(
      (t) =>
        t.kind === 'request' &&
        t.status === 'open' &&
        !t.coin &&
        t.stage === stage &&
        t.carry === amount &&
        t.height <= before,
    );

  gateCalls.forEach((calls, stage) =>
    [...calls].sort(oldest).forEach((c) => {
      let t = open(stage, c.input, c.height);
      if (!t) {
        t = {
          kind: 'request',
          amount: c.input,
          to: beneficiary,
          status: 'open',
          stage,
          carry: c.input,
          height: c.height,
          txid: c.txid,
          steps: [],
        };
        list.push(t);
      }
      if (c.recovery) {
        t.status = 'recovered';
        t.to = recovery;
        t.steps.push({ what: 'Collected after the end date', by: c.authority, height: c.height });
        return;
      }
      t.steps.push({ what: `Confirmed (${stage + 1}/${count})`, by: c.authority, height: c.height, txid: c.txid });
      t.stage = stage + 1;
      t.carry = c.payout?.amount ?? 0;
      if (t.stage === count) {
        t.status = 'done';
        t.steps.push({ what: 'Executed', by: c.authority, height: c.height });
      }
    }),
  );
  // Live money decides what is waiting. Records only add the story behind it.
  for (const coin of waiting) {
    let t = open(coin.stage, coin.amount);
    if (!t) {
      t = {
        kind: 'request',
        amount: coin.amount,
        to: beneficiary,
        status: 'open',
        stage: coin.stage,
        carry: coin.amount,
        height: null,
        steps: [],
      };
      list.push(t);
    }
    t.coin = coin;
  }

  const newest = (a, b) => (b.height ?? Infinity) - (a.height ?? Infinity);
  return {
    queue: list.filter((t) => t.coin).sort((a, b) => (a.height ?? 0) - (b.height ?? 0)),
    history: list.filter((t) => !t.coin).sort(newest),
  };
}

const plain = (micro) =>
  micro == null ? '' : `${Math.floor(micro / 1_000_000)}.${String(micro % 1_000_000).padStart(6, '0')}`;

/** One cell. Names come from other people, and a spreadsheet would run a name that looks like a formula. So one that starts like that is
 *  defused, also after a sign that some spreadsheets take for the next cell. */
const cell = (value) =>
  `"${String(value ?? '')
    .replace(/(^|[;,\t\r\n])([\s"]*)(?=[=+\-@])/g, "$1$2'")
    .replace(/"/g, '""')}"`;

/** The first mark tells Excel that the file is UTF-8. */
export const sheet = (lines) => `\ufeff${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`;

const TYPES = { deposit: 'Received', payment: 'Sent', request: 'Sent above limit', collect: 'Collected' };
const STATES = { done: 'Success', failed: 'Not sent', recovered: 'Recovered' };

/** The history as a file that Excel and Google Sheets open. */
export function spreadsheet(list, { nameOf, dayOf }) {
  const head = [
    'Date (estimated)',
    'Type',
    'Amount (NOID)',
    'Network fee (NOID)',
    'From',
    'To',
    'To address',
    'Status',
    'Block',
    'Transaction ID',
  ];

  const lines = list.map((t) => [
    t.height ? dayOf(t.height) : '',
    TYPES[t.kind],
    plain(t.amount),
    plain(t.fee),
    t.kind === 'deposit' && t.steps[0]?.by ? nameOf(t.steps[0].by) : '',
    t.to ? nameOf(t.to) : '',
    t.to,
    STATES[t.status] ?? 'Confirming',
    t.height,
    t.txid,
  ]);

  return sheet([head, ...lines]);
}
