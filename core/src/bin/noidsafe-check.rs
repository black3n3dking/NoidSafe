//! Test helper: verifies finished transactions exactly as a node would, for the stand-in network in app/test/chain.js.
//! Each input line is "<height> <intent hex>"; each output line is the transaction as JSON, or {"error": ...}.
use noid_tx::{
    experimental_object::{ObjectIntent, ObjectOpening, INTENT_MAGIC},
    PagedSpendIntent,
};
use std::io::{BufRead, Write};
fn check(line: &str) -> Result<serde_json::Value, String> {
    let (height, intent) = line.split_once(' ').ok_or("bad line")?;
    let (height, bytes) =
        (height.parse::<u64>().map_err(|e| e.to_string())?, hex::decode(intent).map_err(|e| e.to_string())?);
    let txid = noidsafe_core::verify(&bytes, height)?;
    let (pages, opening) = if bytes.starts_with(INTENT_MAGIC) {
        let i = ObjectIntent::from_bytes(&bytes).map_err(|e| e.to_string())?;
        (i.spend.pages, Some(i.opening))
    } else {
        (PagedSpendIntent::from_bytes(&bytes).map_err(|e| e.to_string())?.pages, None)
    };
    let (mut inputs, mut outputs) = (vec![], vec![]);
    for p in &pages {
        inputs.extend(p.body.live_inputs().map(|(_, i)| {
            serde_json::json!({
                "slot": i.slot_index,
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
