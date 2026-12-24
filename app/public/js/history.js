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
