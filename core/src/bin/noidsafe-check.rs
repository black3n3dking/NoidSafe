//! Test helper: verifies finished transactions exactly as a node would, for the stand-in network in app/test/chain.js.
//! Each input line is "<height> <intent hex>"; each output line is the transaction as JSON, or {"error": ...}.
use noid_gkr::wallet_authorization::{
    verify_native_asset_authorization, verify_native_trade_authorization, WalletAuthorizationBundle,
};
use noid_tx::{
    experimental_object::{ObjectIntent, ObjectOpening, INTENT_MAGIC},
    native_assets::{trade::wire::TradeOwnerIntent, wire::NativeIntent},
    OwnerAuthorizationVersion, PagedSpendIntent, TxPage,
};
use std::io::{BufRead, Write};
/// A token transfer.
fn token(intent: NativeIntent, height: u64) -> Result<serde_json::Value, String> {
    let chain = intent.validate_structure().map_err(|e| e.to_string())?.chain;
    let bundle =
        WalletAuthorizationBundle::from_bytes(&intent.authorization_bytes).map_err(|e| e.to_string())?;
    let facts = intent.checked(chain, height).map_err(|e| e.to_string())?;
    verify_native_asset_authorization(&intent, chain, height, &bundle, OwnerAuthorizationVersion::V4)
        .map_err(|e| e.to_string())?;
    let (inputs, outputs) = coins(&intent.pages[1..]);
    Ok(serde_json::json!({
        "txid": hex::encode(facts.pages.logical_txid.0),
        "owner": facts.pages.authority.to_bech32(),
        "fee": facts.pages.fee,
        "anchor": hex::encode(facts.pages.epoch_anchor),
        "chain": hex::encode(chain),
        "token": true,
        "inputs": inputs,
        "outputs": outputs,
        "call": null,
    }))
}
/// A trade. It has no outputs yet, because the block decides what it brings.
fn trade(wire: TradeOwnerIntent, height: u64) -> Result<serde_json::Value, String> {
    let p = wire.intent.policy;
    let bundle =
        WalletAuthorizationBundle::from_bytes(&wire.authorization_bytes).map_err(|e| e.to_string())?;
    verify_native_trade_authorization(
        &wire.intent,
        p.chain,
        p.epoch_anchor,
        height,
        &bundle,
        OwnerAuthorizationVersion::V4,
    )
    .map_err(|e| e.to_string())?;
    let totals = wire.intent.validate_structure().map_err(|e| e.to_string())?;
    let inputs: Vec<_> = wire
        .intent
        .funding
        .iter()
        .map(|c| {
            serde_json::json!({
                "slot": c.input.slot_index,
                "root": c.root.to_bech32(),
                "creation_id": c.input.creation_id.to_string(),
                "amount": c.input.amount,
            })
        })
        .collect();
    Ok(serde_json::json!({
        "txid": hex::encode(wire.intent.authorization_id().map_err(|e| e.to_string())?.0),
        "owner": p.owner.to_bech32(),
        "anchor": hex::encode(p.epoch_anchor),
        "chain": hex::encode(p.chain),
        "inputs": inputs,
        "outputs": [],
        "trade": {
            "asset": hex::encode(p.asset.0),
            "buy": p.side as u8 == 0,
            "recipient": p.recipient.to_bech32(),
            "gross": p.gross_input.to_string(),
            "minimum": p.minimum_output.to_string(),
            "fee_limit": p.fee_limit,
            "until": p.valid_until,
            "noid": totals.noid.to_string(),
            "tokens": totals.tokens.to_string(),
        },
    }))
}
type Coins = Vec<serde_json::Value>;
fn coins(pages: &[TxPage]) -> (Coins, Coins) {
    let (mut inputs, mut outputs) = (vec![], vec![]);
    for p in pages {
        inputs.extend(p.body.live_inputs().map(|(_, i)| {
            serde_json::json!({
                "slot": i.slot_index,
                "root": p.body.input_owner.to_bech32(),
                "creation_id": i.creation_id.to_string(),
                "amount": i.amount,
            })
        }));
        outputs.extend(p.body.live_outputs().map(|(_, o)| {
            serde_json::json!({
                "slot": o.slot_index,
                "amount": o.amount,
                "address": o.owner.to_bech32(),
            })
        }));
    }
    (inputs, outputs)
}
fn check(line: &str) -> Result<serde_json::Value, String> {
    let (height, intent) = line.split_once(' ').ok_or("bad line")?;
    let (height, bytes) =
        (height.parse::<u64>().map_err(|e| e.to_string())?, hex::decode(intent).map_err(|e| e.to_string())?);
    if let Ok(i) = NativeIntent::from_bytes(&bytes) {
        return token(i, height);
    }
    if let Ok(i) = TradeOwnerIntent::from_bytes(&bytes) {
        return trade(i, height);
    }
    let txid = noidsafe_core::verify(&bytes, height)?;
    let (pages, opening) = if bytes.starts_with(INTENT_MAGIC) {
        let i = ObjectIntent::from_bytes(&bytes).map_err(|e| e.to_string())?;
        (i.spend.pages, Some(i.opening))
    } else {
        (PagedSpendIntent::from_bytes(&bytes).map_err(|e| e.to_string())?.pages, None)
    };
    let (inputs, outputs) = coins(&pages);
    let next = match &opening {
        Some(o) => {
            let c = o.check_call(&pages[0], height).map_err(|e| e.to_string())?;
            let bytes = |o: &ObjectOpening| o.to_bytes().map(hex::encode).map_err(|e| e.to_string());
            let successor = if c.terminal { None } else { Some(bytes(&o.successor(c.next))?) };
            serde_json::json!({
                "opening": bytes(o)?,
                "terminal": c.terminal,
                "authority": c.authority.to_bech32(),
                "successor": successor,
            })
        }
        None => serde_json::Value::Null,
    };
    Ok(serde_json::json!({
        "txid": txid,
        "owner": pages[0].body.input_owner.to_bech32(),
        "fee": pages[0].body.fee,
        "anchor": hex::encode(pages[0].body.epoch_anchor),
        "inputs": inputs,
        "outputs": outputs,
        "call": next,
    }))
}
fn main() {
    for line in std::io::stdin().lock().lines() {
        let out = check(line.unwrap().trim()).unwrap_or_else(|e| serde_json::json!({"error": e}));
        println!("{out}");
        std::io::stdout().flush().unwrap();
    }
}
