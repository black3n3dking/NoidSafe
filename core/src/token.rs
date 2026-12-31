//! Token transfers made on the person's own device, for when no full node can be asked to plan one.
//!
//! A token balance sits on the blockchain under an address that only its token, owner and amount decide. So anybody may tell what an
//! address holds: a wrong answer has an address where nothing is, and the network refuses to spend it.
use crate::{anchor, coin, number, output, owner, Coin, Output, Result};
use noid_poseidon2b::primitives::Address;
use noid_tx::{
    native_assets::{
        transition::{NativeContext, NativeInputClaim, NativeOperation, NativeOutputClaim},
        wire::{validate_native_pages, NativeIntent},
        AssetId, NativeOpening, TokenBalance,
    },
    types::{TxInput, TxOutput},
};
use parano1d_authorization::native::{
    header,
    types::{NativeClientIntentKind, NativeClientPlan, NativeClientReview, NativeWalletRequest},
    NativeOperationPlan,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Note {
    pub(crate) slot: u32,
    pub(crate) creation_id: String,
    pub(crate) units: String,
    pub(crate) unlock_height: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transfer {
    chain: String,
    from: String,
    to: String,
    asset: String,
    units: String,
    notes: Vec<Note>,
    coins: Vec<Coin>,
    /// Where the tokens for `to` go, and what is left of them if there is a rest.
    slot: u32,
    rest_slot: u32,
    change: Option<Output>,
    fee: String,
    anchor: String,
    height: String,
}

pub(crate) fn balance(asset: &str, of: &str, units: &str, unlock_height: &str) -> Result<NativeOpening> {
    let opening = NativeOpening::TokenBalance(TokenBalance {
        asset: AssetId(anchor(asset)?),
        owner: owner(of)?,
        units: number(units)?,
        unlock_height: number(unlock_height)?,
    });
    opening.validate().map_err(|e| e.to_string())?;
    Ok(opening)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Balance {
    asset: String,
    owner: String,
    units: String,
    unlock_height: String,
}

/// The address of each balance on the blockchain.
pub fn places(list: Vec<Balance>) -> Result<Vec<String>> {
    if list.len() > 256 {
        return Err("too many balances".into());
    }
    list.iter()
        .map(|b| Ok(balance(&b.asset, &b.owner, &b.units, &b.unlock_height)?.root().to_bech32()))
        .collect()
}

impl Transfer {
    /// The same plan a node would make, so that the official checks can look through it before it is signed.
    pub fn plan(self) -> Result<NativeOperationPlan> {
        let (from, fee, height) = (owner(&self.from)?, number(&self.fee)?, number(&self.height)?);
        let (chain, epoch, asset) =
            (anchor(&self.chain)?, anchor(&self.anchor)?, AssetId(anchor(&self.asset)?));
        if self.notes.is_empty() || self.notes.len() + self.coins.len() > 504 {
            return Err("too many coins in one payment".into());
        }

        let mut inputs = vec![];
        let mut held = 0u64;
        for n in &self.notes {
            let opening = balance(&self.asset, &self.from, &n.units, &n.unlock_height)?;
            held = held.checked_add(number(&n.units)?).ok_or("amount overflow")?;
            let input = TxInput { slot_index: n.slot, amount: 0, creation_id: number(&n.creation_id)? };
            inputs.push(NativeInputClaim { input, root: opening.root(), opening: Some(opening) });
        }
        let mut paid = 0u64;
        for c in &self.coins {
            let input = coin(c)?;
            paid = paid.checked_add(input.amount).ok_or("amount overflow")?;
            inputs.push(NativeInputClaim { input, root: from, opening: None });
        }

        let rest = held.checked_sub(number(&self.units)?).ok_or("not enough tokens")?;
        let mut outputs = vec![];
        let mut give = |slot: u32, to: &str, units: &str| -> Result<()> {
            let opening = balance(&self.asset, to, units, "0")?;
            let output = TxOutput { slot_index: slot, amount: 0, owner: opening.root() };
            outputs.push(NativeOutputClaim { output, opening: Some(opening) });
            Ok(())
        };
        give(self.slot, &self.to, &self.units)?;
        if rest > 0 {
            give(self.rest_slot, &self.from, &rest.to_string())?;
        }
        let mut back = 0;
        if let Some(o) = &self.change {
            let output = output(o)?;
            if output.owner != from {
                return Err("the change belongs to the sender".into());
            }
            back = output.amount;
            outputs.push(NativeOutputClaim { output, opening: None });
        }
        if back.checked_add(fee) != Some(paid) {
            return Err("amounts do not add up".into());
        }

        let context = NativeContext { chain, height, authority: from, fee };
        let (input_count, output_count) = (inputs.len(), outputs.len());
        let intent = NativeIntent::from_claims(
            &context,
            epoch,
            NativeOperation::TransferToken { asset },
            inputs,
            outputs,
        )
        .map_err(|e| e.to_string())?;
        let id =
            validate_native_pages(&intent.pages).map_err(|e| e.to_string())?.canonical_auth().tx_body_hash;
        let bytes = intent.to_bytes().map_err(|e| e.to_string())?;

        let request = NativeWalletRequest::TransferToken {
            asset_id: self.asset,
            units: self.units,
            recipient: self.to,
        };
        let review = NativeClientReview {
            fee_micronoid: self.fee.clone(),
            noid_debit_micronoid: fee.to_string(),
            input_count,
            output_count,
            ..no_review(&request)
        };
        planned(Draft {
            kind: NativeClientIntentKind::Operation,
            id: id.0,
            bytes,
            owner: from,
            height,
            chain: self.chain,
            epoch,
            request,
            review,
            most: self.fee,
        })
    }
}

/// What a node would add to a plan, for one that was made here.
pub(crate) struct Draft {
    pub kind: NativeClientIntentKind,
    pub id: [u8; 32],
    pub bytes: Vec<u8>,
    pub owner: Address,
    pub height: u64,
    pub chain: String,
    pub epoch: [u8; 32],
    pub request: NativeWalletRequest,
    pub review: NativeClientReview,
    /// The highest network fee.
    pub most: String,
}

pub(crate) fn no_review(request: &NativeWalletRequest) -> NativeClientReview {
    NativeClientReview {
        parent_hash: String::new(),
        state_root: hex::encode([0; 32]),
        request: request.clone(),
        fee_micronoid: "0".into(),
        fee_limit_micronoid: None,
        noid_debit_micronoid: "0".into(),
        noid_credit_micronoid: "0".into(),
        reserve_deposit_micronoid: None,
        initial_buy_cost_micronoid: None,
        redemption_micronoid: None,
        quoted_output: None,
        minimum_output: None,
        valid_until: None,
        asset_id: None,
        collection_id: None,
        serial: None,
        last_serial: None,
        input_count: 0,
        output_count: 0,
        pending_quote: None,
    }
}

pub(crate) fn planned(d: Draft) -> Result<NativeOperationPlan> {
    // The official plan names the block it was made after. Nothing here depends on it, so one with only a height stands in.
    let mut parent = [0; 212];
    parent[104..112].copy_from_slice(&d.height.checked_sub(1).ok_or("invalid height")?.to_le_bytes());
    let parent_hash = hex::encode(header::block_id(&header::BlockHeader::from_bytes(&parent)?));

    let asked = serde_json::to_vec(&d.request).map_err(|e| e.to_string())?;
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"NOIDNativeClientPlan1").update(&parent).update(&d.owner.0).update(&d.epoch);
    hasher.update(&(asked.len() as u32).to_le_bytes()).update(&asked).update(&d.bytes);

    Ok(NativeOperationPlan {
        native_plan: NativeClientPlan {
            schema_version: 1,
            plan_id: hasher.finalize().to_hex().to_string(),
            intent_id: hex::encode(d.id),
            owner: d.owner.to_bech32(),
            candidate_height: d.height,
            parent_header_hex: hex::encode(parent),
            chain_id: d.chain.clone(),
            epoch_anchor: hex::encode(d.epoch),
            owner_authorization_version: 4,
            intent_kind: d.kind,
            unsigned_intent_hex: hex::encode(d.bytes),
            review: NativeClientReview { parent_hash: parent_hash.clone(), ..d.review },
        },
        expected_request: d.request,
        expected_chain: d.chain,
        expected_parent_hash: parent_hash,
        maximum_fee_micronoid: d.most,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    const CHAIN: &str = "1111111111111111111111111111111111111111111111111111111111111111";
    const ASSET: &str = "cec13a18cbd63889a1b6f34732eefdd0ae80706479fe23e6cd7f72bc3477d384";
    const TO: &str = "o1wzcymnzl9ex75j3vt7wh2yzyjc4qzsae5n0delu8gjhhguzkjyjs8wh5a6";
    const KEY: [u8; 32] = [7; 32];

    fn transfer() -> Value {
        let me = crate::address(&KEY, 0);
        json!({
            "kind": "transfer", "chain": CHAIN, "from": me, "to": TO, "asset": ASSET, "units": "1500",
            "notes": [
                { "slot": 10, "creation_id": "4611686018428428580", "units": "1000", "unlock_height": "0" },
                { "slot": 11, "creation_id": "4611686018428428581", "units": "1000", "unlock_height": "0" },
            ],
            "coins": [{ "slot": 12, "creation_id": "77", "amount": "50000" }],
            "slot": 20, "rest_slot": 21, "change": { "slot": 22, "amount": "40200", "address": me },
            "fee": "9800", "anchor": CHAIN, "height": "430000",
        })
    }

    /// The blockchain itself holds this balance at this address (block 428111, a0f7100a…).
    #[test]
    fn a_balance_has_the_address_the_blockchain_gave_it() {
        let q = json!({ "balances": [{ "asset": ASSET, "owner": TO, "units": "1005361074", "unlock_height": "0" }] });
        assert_eq!(
            crate::inspect(&q.to_string()).unwrap(),
            r#"["o10m7rxfz3ucezg5d9t3q7z4gek9qerqaex54llazep4lhhkv9mm0qfgy7u7"]"#
        );
    }

    #[test]
    fn a_transfer_is_signed_and_does_what_was_asked() {
        let asked = transfer().to_string();
        let seen: Value = serde_json::from_str(&crate::review(&asked).unwrap()).unwrap();
        assert_eq!(seen["fee_micronoid"], "9800");
        assert_eq!(
            seen["request"],
            json!({ "action": "transfer_token", "asset_id": ASSET, "units": "1500", "recipient": TO })
        );

        let (job, pending) = crate::begin(&KEY, 0, &asked, seen["txid"].as_str().unwrap(), None).unwrap();
        let bytes = pending.finish(&crate::prove(&job).unwrap()).unwrap();
        let sent = noid_tx::native_assets::wire::NativeIntent::from_bytes(&bytes).unwrap();
        assert_eq!(hex::encode(sent.logical_txid().unwrap().0), seen["txid"].as_str().unwrap());
        assert!(!sent.authorization_bytes.is_empty());
    }

    #[test]
    fn a_transfer_that_does_not_add_up_is_refused() {
        let with = |path: &str, v: Value| {
            let mut t = transfer();
            *t.pointer_mut(path).unwrap() = v;
            crate::review(&t.to_string())
        };
        assert!(with("/units", "2001".into()).is_err());
        assert!(with("/units", "0".into()).is_err());
        assert!(with("/fee", "9801".into()).is_err());
        assert!(with("/change/address", TO.into()).is_err());
        assert!(with("/notes/0/unlock_height", "430001".into()).is_err(), "still locked");
        assert!(with("/notes", json!([])).is_err());
        assert!(with("/slot", 12.into()).is_err(), "over a coin that is spent");
        assert!(with("/units", "2000".into()).is_ok(), "everything, without a rest");
    }
}
