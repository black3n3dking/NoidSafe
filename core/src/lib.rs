//! NoidSafe wallet core: keys, transaction building and masked signing.
//!
//! The key stays on the person's device. `begin` turns a reviewed transaction into a masked job, any prover can run the
//! heavy `prove` step on it without learning the key, and `finish` checks the answer before a transaction can leave.
use noid_core::{Block128, TowerField};
use noid_poseidon2b::{
    native::{capacity_iv, compression::Poseidon2bSponge, DomainTag},
    primitives::{derive_address, Address, SpendSecret},
};
use noid_tx::{
    experimental_object::ObjectOpening,
    output_bitmap_bit,
    types::{TxBody, TxInput, TxOutput},
    PagedSpendIntent, TxPage, PAGED_SPEND_END_BIT, PAGED_SPEND_START_BIT, TX_INPUTS, TX_OUTPUTS,
};
use parano1d_authorization::{
    media,
    native::{view, NativeOperationPlan},
    prepare, Operation, Prepared, WalletOperation,
};
pub use parano1d_authorization::{prove_job as prove, verify_intent as verify, Pending};
use serde::Deserialize;
use zeroize::Zeroize;

pub use parano1d_authorization::MAX_JOB_BYTES as MAX_JOB;

mod password;
mod token;
mod trade;
pub use password::stretch;

type Result<T> = std::result::Result<T, String>;

/// The same derivation the official Parano1d wallet uses, so a key works in both.
pub fn spend_secret(master: &[u8; 32], index: u32) -> SpendSecret {
    let word = |i: usize| Block128::from(u128::from_le_bytes(master[i..i + 16].try_into().unwrap()));
    let mut sponge = Poseidon2bSponge::with_iv([Block128::ZERO; 2]);
    sponge.absorb(word(0));
    sponge.absorb(word(16));
    sponge.absorb(Block128::from(index as u128));
    sponge.absorb(Block128::from(0x6E6F69642D64657269_u128)); // "noid-deri"
    let mut digest = sponge.finalize();
    let secret = SpendSecret::from_bytes(digest);
    digest.zeroize();
    secret
}
pub fn address(master: &[u8; 32], index: u32) -> String {
    derive_address(&spend_secret(master, index)).to_bech32()
}

// Whole numbers travel as text, because some of them do not fit a JavaScript number.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Coin {
    slot: u32,
    creation_id: String,
    amount: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Output {
    slot: u32,
    amount: String,
    address: String,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    /// A token transfer. A node plans it, and the official checks insist that it does exactly what was asked.
    Token { plan: Box<NativeOperationPlan> },
    /// The same, planned here.
    Transfer(Box<token::Transfer>),
    /// Buys or sells a token, on the DEX or on its launchpad.
    Trade(Box<trade::Trade>),
    /// An ordinary payment: every coin belongs to `from`.
    Pay { from: String, inputs: Vec<Coin>, outputs: Vec<Output>, fee: String, anchor: String },
    /// A contract call on one coin. `keep_slot` receives what stays (or everything, when closing).
    Call {
        opening: String,
        input: Coin,
        keep_slot: u32,
        payout: Option<Output>,
        terminal: bool,
        height: String,
        fee: String,
        anchor: String,
    },
}
fn number(s: &str) -> Result<u64> {
    s.parse().map_err(|_| "invalid number".to_string())
}
fn owner(s: &str) -> Result<Address> {
    Address::parse(s).map_err(|_| "invalid address".to_string())
}
fn anchor(s: &str) -> Result<[u8; 32]> {
    hex::decode(s).ok().and_then(|b| b.try_into().ok()).ok_or_else(|| "invalid anchor".into())
}
fn coin(c: &Coin) -> Result<TxInput> {
    Ok(TxInput { slot_index: c.slot, amount: number(&c.amount)?, creation_id: number(&c.creation_id)? })
}
fn output(o: &Output) -> Result<TxOutput> {
    Ok(TxOutput { slot_index: o.slot, amount: number(&o.amount)?, owner: owner(&o.address)? })
}

fn operation(json: &str) -> Result<WalletOperation> {
    Ok(WalletOperation::Spend(match serde_json::from_str(json).map_err(|_| "invalid request")? {
        Request::Token { plan } => return Ok(WalletOperation::Native(*plan)),
        Request::Transfer(t) => return Ok(WalletOperation::Native(t.plan()?)),
        Request::Trade(t) => return Ok(WalletOperation::Native(t.plan()?)),
        Request::Pay { from, inputs, outputs, fee, anchor: a } => {
            let (from, a, fee) = (owner(&from)?, anchor(&a)?, number(&fee)?);
            if inputs.is_empty() || inputs.len() > 504 || outputs.is_empty() || outputs.len() > TX_OUTPUTS {
                return Err("too many coins in one payment".into());
            }
            let coins = inputs.iter().map(coin).collect::<Result<Vec<_>>>()?;
            let outs = outputs.iter().map(output).collect::<Result<Vec<_>>>()?;
            let sum = |mut it: Box<dyn Iterator<Item = u64> + '_>| {
                it.try_fold(0u64, |t, n| t.checked_add(n)).ok_or("amount overflow")
            };
            if sum(Box::new(coins.iter().map(|c| c.amount)))?
                != sum(Box::new(outs.iter().map(|o| o.amount)))?.checked_add(fee).ok_or("amount overflow")?
            {
                return Err("amounts do not add up".into());
            }
            let pages = coins.len().div_ceil(TX_INPUTS);
            let mut bytes = vec![];
            for (n, chunk) in coins.chunks(TX_INPUTS).enumerate() {
                let (mut ins, mut os, mut bits) =
                    ([TxInput::dummy(); TX_INPUTS], [TxOutput::dummy(); TX_OUTPUTS], 0u16);
                for (i, c) in chunk.iter().enumerate() {
                    ins[i] = *c;
                    bits |= 1 << i;
                }
                if n == 0 {
                    bits |= PAGED_SPEND_START_BIT;
                    for (i, o) in outs.iter().enumerate() {
                        os[i] = *o;
                        bits |= output_bitmap_bit(i);
                    }
                }
                if n + 1 == pages {
                    bits |= PAGED_SPEND_END_BIT;
                }
                let body = TxBody {
                    epoch_anchor: a,
                    fee: if n == 0 { fee } else { 0 },
                    input_owner: from,
                    inputs: ins,
                    outputs: os,
                    validity_bitmap: bits,
                    is_coinbase: false,
                };
                bytes.extend(TxPage::new(body).and_then(|p| p.to_bytes()).map_err(|e| e.to_string())?);
            }
            Operation { pages_hex: hex::encode(bytes), opening_hex: None, call_height: None }
        }
        Request::Call { opening, input, keep_slot, payout, terminal, height, fee, anchor: a } => {
            let o = ObjectOpening::from_bytes(&hex::decode(&opening).map_err(|_| "invalid contract")?)
                .map_err(|e| e.to_string())?;
            let (input, a, h, fee) = (coin(&input)?, anchor(&a)?, number(&height)?, number(&fee)?);
            let page = match payout {
                Some(p) if !terminal => o.build_payment(input, keep_slot, fee, a, h, output(&p)?),
                Some(_) => return Err("closing has no separate payment".into()),
                None => o.build_call(input, keep_slot, fee, a, h, terminal),
            }
            .map_err(|e| e.to_string())?;
            Operation {
                pages_hex: hex::encode(page.to_bytes().map_err(|e| e.to_string())?),
                opening_hex: Some(opening),
                call_height: Some(height),
            }
        }
    }))
}

/// Build and describe a transaction. The description comes from the finished bytes, not from the request.
pub fn review(json: &str) -> Result<String> {
    serde_json::to_string(&operation(json)?.review()?).map_err(|e| e.to_string())
}

/// Read token records after checking them against their own commitments: `{"holdings":[…]}`, `{"items":[…]}` or `{"manifest":…}`.
/// `{"picture":"<hex>"}` tells the hash that a token's record names its picture by, and `{"balances":[…]}` under which addresses these amounts of tokens would be.
/// `{"quote":{…}}` tells what a trade would bring right now.
pub fn inspect(json: &str) -> Result<String> {
    let v: serde_json::Value = serde_json::from_str(json).map_err(|_| "invalid record")?;
    let out = if v["balances"].is_array() {
        token::places(serde_json::from_value(v["balances"].clone()).map_err(|_| "invalid record")?)?.into()
    } else if v["quote"].is_object() {
        trade::quote(serde_json::from_value(v["quote"].clone()).map_err(|_| "invalid record")?)?
    } else if let Some(picture) = v["picture"].as_str() {
        media::image_hash(&hex::decode(picture).map_err(|_| "invalid picture")?).into()
    } else if v["items"].is_array() {
        view::inspect_items(&v)?
    } else if let Some(list) = v["holdings"].as_array() {
        list.iter().map(view::inspect_holding).collect::<Result<Vec<_>>>()?.into()
    } else {
        media::checked_manifest(&v["manifest"])?
    };
    serde_json::to_string(&out).map_err(|e| e.to_string())
}

/// Who signed a card (app/public/js/lists.js), and over which anchor. A card is signed like a payment, but it always spends the
/// same coin that does not exist, over an anchor that no block has. So it can never move money, and no real payment, whatever
/// anchor a server made somebody sign, is ever taken for a card.
pub fn signed_by(intent: &[u8]) -> Result<String> {
    let spend = PagedSpendIntent::from_bytes(intent).map_err(|e| e.to_string())?;
    let [page] = &spend.pages[..] else { return Err("not a card".into()) };
    let body = &page.body;
    let bytes = |b: TxBody| TxPage::new(b).and_then(|p| p.to_bytes()).map_err(|e| e.to_string());
    let given = page.to_bytes().map_err(|e| e.to_string())?;
    if given != bytes(card_body(body.input_owner, body.epoch_anchor))? {
        return Err("not a card".into());
    }
    verify(intent, 0)?;
    Ok(serde_json::json!({ "owner": body.input_owner.to_bech32(), "anchor": hex::encode(body.epoch_anchor) })
        .to_string())
}

/// The one shape of a card. `introduce` in app/public/js/wallet.js asks for exactly this.
fn card_body(owner: Address, anchor: [u8; 32]) -> TxBody {
    let (mut inputs, mut outputs) = ([TxInput::dummy(); TX_INPUTS], [TxOutput::dummy(); TX_OUTPUTS]);
    inputs[0] = TxInput { slot_index: 0, amount: 2, creation_id: 0 };
    outputs[0] = TxOutput { slot_index: 1, amount: 1, owner };
    TxBody {
        epoch_anchor: anchor,
        fee: 1,
        input_owner: owner,
        inputs,
        outputs,
        validity_bitmap: 1 | output_bitmap_bit(0) | PAGED_SPEND_START_BIT | PAGED_SPEND_END_BIT,
        is_coinbase: false,
    }
}

/// What a finished ordinary payment does, for the person it is handed to without internet. Fails unless its proof is perfect.
/// Whether its coins still exist is something only the network knows.
pub fn payment(intent: &[u8]) -> Result<String> {
    let pages = PagedSpendIntent::from_bytes(intent).map_err(|_| "not a payment")?.pages;
    let first = &pages.first().ok_or("not a payment")?.body;
    if pages
        .iter()
        .any(|p| p.body.input_owner != first.input_owner || p.body.epoch_anchor != first.epoch_anchor)
    {
        return Err("not a payment".into());
    }
    let txid = verify(intent, 0)?;
    let outputs: Vec<_> = pages
        .iter()
        .flat_map(|p| p.body.live_outputs())
        .map(|(_, o)| serde_json::json!({ "slot": o.slot_index, "address": o.owner.to_bech32(), "amount": o.amount.to_string() }))
        .collect();
    Ok(serde_json::json!({
        "txid": txid,
        "from": first.input_owner.to_bech32(),
        "anchor": hex::encode(first.epoch_anchor),
        "outputs": outputs,
    })
    .to_string())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Place {
    slot: u32,
    owner: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Search {
    opening: String,
    limit: u64,
    unit: u64,
    first_reset: u64,
    near: u32,
    places: Vec<Place>,
}

/// The part of a contract's address that does not depend on its counters. The same steps as `ObjectOpening::root`.
fn policy_root(o: &ObjectOpening) -> Address {
    let r = o.rules.fields();
    let f = [
        Address(o.code_id()),
        o.claim_authority,
        o.recovery_authority,
        o.claim_recipient,
        o.recovery_recipient,
    ]
    .map(|a| a.as_fields());
    let mut h = Poseidon2bSponge::with_iv(capacity_iv(DomainTag::new(b"CNTPOL__")));
    for (a, b) in [
        (f[0][0], f[0][1]),
        (Block128(o.deadline as u128), f[1][0]),
        (f[1][1], f[2][0]),
        (f[2][1], f[3][0]),
        (f[3][1], f[4][0]),
        (f[4][1], Block128(noid_tx::experimental_object::OBJECT_VERSION as u128)),
        (r[0], r[1]),
        (r[2], r[3]),
    ] {
        h.absorb_pair(a, b);
    }
    Address(h.finalize_no_pad())
}

/// Work out a safe's counters from the blockchain alone, for when every record of its payments is gone.
/// The address of a safe depends on what is left of the limit and on the next reset. NoidSafe keeps the first a whole number of
/// `unit`s below the limit, and keeps the change in a slot at most `near` above the one that stands for the reset (four blocks each).
pub fn find(json: &str) -> Result<String> {
    let q: Search = serde_json::from_str(json).map_err(|_| "invalid search")?;
    if q.unit == 0 || q.limit / q.unit > 2_000_000 || q.near > 256 || q.places.len() > 64 {
        return Err("search too large".into());
    }
    let o = ObjectOpening::from_bytes(&hex::decode(&q.opening).map_err(|_| "invalid contract")?)
        .map_err(|e| e.to_string())?;
    let policy = policy_root(&o).as_fields();
    let mut start = Poseidon2bSponge::with_iv(capacity_iv(DomainTag::new(b"CNTOBJ__")));
    start.absorb_pair(policy[0], policy[1]);
    let look = |p: &Place| -> Result<Option<serde_json::Value>> {
        let target = owner(&p.owner)?.0;
        for reset in (0..=q.near.min(p.slot)).map(|n| u64::from(p.slot - n) * 4).chain([q.first_reset]) {
            for n in 0..=q.limit / q.unit {
                let left = q.limit - n * q.unit;
                let mut h = start.clone();
                h.absorb_pair(Block128(u128::from(left) | u128::from(reset) << 64), Block128(0));
                if h.finalize_no_pad() == target {
                    return Ok(Some(
                        serde_json::json!({ "slot": p.slot, "state": [left.to_string(), reset.to_string()] }),
                    ));
                }
            }
        }
        Ok(None)
    };
    #[cfg(target_arch = "wasm32")]
    let all: Vec<_> = q.places.iter().map(look).collect::<Result<_>>()?;
    #[cfg(not(target_arch = "wasm32"))]
    let all: Vec<_> = std::thread::scope(|s| {
        let look = &look; // a few processors at a time, so the computer stays usable
        q.places
            .chunks(q.places.len().div_ceil(4).max(1))
            .map(|c| s.spawn(move || c.iter().map(look).collect::<Result<Vec<_>>>()))
            .collect::<Vec<_>>()
            .into_iter()
            .map(|t| t.join().map_err(|_| "the search stopped".to_string())?)
            .collect::<Result<Vec<_>>>()
    })?
    .into_iter()
    .flatten()
    .collect();
    let found: Vec<_> = all.into_iter().flatten().collect();
    serde_json::to_string(&found).map_err(|e| e.to_string())
}

/// Masks for one signature. They do not depend on the transaction, so the slow part can be done before it is needed.
pub struct Ready {
    index: u32,
    inner: Prepared,
}
pub fn ready(master: &[u8; 32], index: u32) -> Result<Ready> {
    Ok(Ready { index, inner: prepare(&spend_secret(master, index))? })
}

/// Sign the one transaction whose ID was reviewed. Returns the masked proving job. `early` is used up, never shared.
pub fn begin(
    master: &[u8; 32],
    index: u32,
    json: &str,
    reviewed_txid: &str,
    early: Option<Ready>,
) -> Result<(Vec<u8>, Pending)> {
    let op = operation(json)?;
    let r = op.review()?;
    if r["txid"] != reviewed_txid {
        return Err("the reviewed transaction has changed".into());
    }
    if r["authority"] != address(master, index).as_str() {
        return Err("this key is not allowed to sign this".into());
    }
    let masks = match early {
        Some(e) if e.index == index => e.inner,
        _ => ready(master, index)?.inner,
    };
    masks.begin(op)
}

#[cfg(target_arch = "wasm32")]
mod web;

#[cfg(test)]
mod tests {
    /// `cargo test --release -- --nocapture`, with a real contract from the app's test vectors.
    #[test]
    fn speed_and_match() {
        let v: serde_json::Value = serde_json::from_str(include_str!("../../app/test/vectors.json")).unwrap();
        let opening = std::env::var("OPENING")
            .unwrap_or_else(|_| first_opening(&v).expect("an opening in the vectors"));
        let mut o = super::ObjectOpening::from_bytes(&hex::decode(&opening).unwrap()).unwrap();
        o.state = super::Block128(1_230_000u128 | (4 * 120_000u128) << 64);
        let q = serde_json::json!({
            "opening": opening,
            "limit": 30_000_000,
            "unit": 10_000,
            "first_reset": 1,
            "near": 16,
            "places": [{ "slot": 120_016, "owner": o.root().to_bech32() }],
        });
        let t = std::time::Instant::now();
        let r = super::find(&q.to_string()).unwrap();
        println!("{r} after {:?} for about {} tries", t.elapsed(), 16 * 3001 + 2878);
        assert_eq!(r, r#"[{"slot":120016,"state":["1230000","480000"]}]"#);
    }
    fn first_opening(v: &serde_json::Value) -> Option<String> {
        match v {
            serde_json::Value::String(s)
                if s.len() > 400 && super::ObjectOpening::from_bytes(&hex::decode(s).ok()?).is_ok() =>
            {
                Some(s.clone())
            }
            serde_json::Value::Array(a) => a.iter().find_map(first_opening),
            serde_json::Value::Object(m) => m.values().find_map(first_opening),
            _ => None,
        }
    }
}
