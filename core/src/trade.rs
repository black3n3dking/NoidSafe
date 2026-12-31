//! Trades made on the person's own device. The network has one kind of trade for its DEX and for its launchpad: the person signs what
//! they give, the least they accept, the highest network fee and the last block it may happen in. The block then trades at the price
//! of that moment, or not at all.
use crate::{
    anchor, coin, number, owner,
    token::{balance, no_review, planned, Draft, Note},
    Coin, Result,
};
use noid_poseidon2b::primitives::Address;
use noid_tx::{
    native_assets::{
        launch::{sequential::SequentialLaunch, LaunchDefinition, LaunchSide, LaunchState, LAUNCH_PROFILE},
        market::{sequential::quote_exact_input, MarketDefinition, PoolState, MARKET_PROFILE, NOID_ASSET},
        trade::{wire::TradeOwnerIntent, TradeIntent, TradePolicy},
        transition::NativeInputClaim,
        AssetId,
    },
    types::TxInput,
};
use parano1d_authorization::native::{
    types::{NativeClientIntentKind, NativeClientReview, NativeWalletRequest},
    NativeOperationPlan,
};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Trade {
    chain: String,
    from: String,
    asset: String,
    /// Tokens for NOID, or the other way round.
    buy: bool,
    gross: String,
    minimum: String,
    notes: Vec<Note>,
    coins: Vec<Coin>,
    /// The highest network fee. The block takes what is due, and the rest comes back.
    fee: String,
    anchor: String,
    height: String,
    until: String,
}

impl Trade {
    /// The same plan a node would make, so that the official checks can look through it before it is signed.
    pub fn plan(self) -> Result<NativeOperationPlan> {
        let from = owner(&self.from)?;
        let (height, until) = (number(&self.height)?, number(&self.until)?);
        let epoch = anchor(&self.anchor)?;

        let mut funding = vec![];
        for n in &self.notes {
            let opening = balance(&self.asset, &self.from, &n.units, &n.unlock_height)?;
            let input = TxInput { slot_index: n.slot, amount: 0, creation_id: number(&n.creation_id)? };
            funding.push(NativeInputClaim { input, root: opening.root(), opening: Some(opening) });
        }
        for c in &self.coins {
            funding.push(NativeInputClaim { input: coin(c)?, root: from, opening: None });
        }
        funding.sort_by_key(|f| f.input.slot_index);

        let intent = TradeIntent {
            policy: TradePolicy {
                chain: anchor(&self.chain)?,
                epoch_anchor: epoch,
                owner: from,
                asset: AssetId(anchor(&self.asset)?),
                recipient: from,
                side: if self.buy { LaunchSide::Buy } else { LaunchSide::Sell },
                gross_input: number(&self.gross)?,
                minimum_output: number(&self.minimum)?,
                fee_limit: number(&self.fee)?,
                valid_from: height,
                valid_until: until,
            },
            funding,
        };
        let id = intent.authorization_id().map_err(|e| e.to_string())?;
        let input_count = intent.funding.len();
        let bytes =
            TradeOwnerIntent { intent, authorization_bytes: vec![] }.to_bytes().map_err(|e| e.to_string())?;

        let request = NativeWalletRequest::Trade {
            asset_id: self.asset,
            buy: self.buy,
            gross_input: self.gross,
            minimum_output: Some(self.minimum.clone()),
            slippage_bps: None,
            valid_until: Some(until),
        };
        let review = NativeClientReview {
            fee_micronoid: self.fee.clone(),
            fee_limit_micronoid: Some(self.fee.clone()),
            quoted_output: Some(self.minimum.clone()),
            minimum_output: Some(self.minimum),
            valid_until: Some(until),
            input_count,
            ..no_review(&request)
        };
        planned(Draft {
            kind: NativeClientIntentKind::Trade,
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

/// What is in the market of a token right now.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Market {
    /// The DEX, with this much of both in the pool.
    Pool { noid: String, tokens: String },
    /// The launchpad, with this many of its tokens not sold yet.
    Curve { supply: String, left: String },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Quote {
    market: Market,
    buy: bool,
    gross: String,
}

/// What a trade would bring, worked out with the rules of the network: `spent` may be less than was offered. `fee` is what stays in
/// the pool, and `price` is the price of a very small trade before this one.
pub fn quote(q: Quote) -> Result<serde_json::Value> {
    let gross = number(&q.gross)?;
    let token = AssetId([1; 32]); // the result does not depend on which one
    let (spent, output, fee, noid, tokens) = match q.market {
        Market::Pool { noid, tokens } => {
            let d = MarketDefinition {
                genesis: [1; 32],
                base: NOID_ASSET,
                quote: token,
                profile: MARKET_PROFILE,
            };
            let (noid, tokens) = (number(&noid)?, number(&tokens)?);
            let pool = PoolState::bootstrap_permanent(d, noid, tokens).map_err(|e| e.to_string())?;
            let give = if q.buy { NOID_ASSET } else { token };
            let r = quote_exact_input(d, pool, give, gross, 1).map_err(|e| e.to_string())?;
            (gross, r.output(), r.fee(), noid, tokens)
        }
        Market::Curve { supply, left } => {
            let d = LaunchDefinition {
                asset: token,
                market_genesis: [1; 32],
                initial_supply: number(&supply)?,
                definition_root: Address([1; 32]),
                profile: LAUNCH_PROFILE,
            };
            let left = number(&left)?;
            let sold = d.initial_supply.checked_sub(left).ok_or("invalid record")?;
            let state = LaunchState {
                inventory_units: left,
                market_noid: d.curve_cash(sold).map_err(|e| e.to_string())?,
                ..LaunchState::initial(d).map_err(|e| e.to_string())?
            };
            let price = d.marginal_price(sold).map_err(|e| e.to_string())?;
            let side = if q.buy { LaunchSide::Buy } else { LaunchSide::Sell };
            let r = SequentialLaunch::new(d, state)
                .and_then(|mut s| s.apply(side, gross, 1))
                .map_err(|e| format!("{e:?}"))?;
            (r.spent_input(), r.output(), r.market_fee(), price.numerator, price.denominator)
        }
    };
    Ok(serde_json::json!({
        "spent": spent.to_string(),
        "output": output.to_string(),
        "fee": fee.to_string(),
        "price": { "noid": noid.to_string(), "tokens": tokens.to_string() },
    }))
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    const CHAIN: &str = "1111111111111111111111111111111111111111111111111111111111111111";
    const ASSET: &str = "cec13a18cbd63889a1b6f34732eefdd0ae80706479fe23e6cd7f72bc3477d384";
    const KEY: [u8; 32] = [7; 32];

    fn quote(market: Value, buy: bool, gross: &str) -> Value {
        let q = json!({ "quote": { "market": market, "buy": buy, "gross": gross } });
        serde_json::from_str(&crate::inspect(&q.to_string()).unwrap()).unwrap()
    }

    /// Two trades that really happened, one after the other in the same pool (blocks 440306 and 441942).
    #[test]
    fn a_quote_is_what_the_blockchain_paid() {
        let after = json!({ "kind": "pool", "noid": "324467774", "tokens": "49873594308" });
        let sold = quote(after, false, "6000000000");
        assert_eq!((sold["output"].as_str(), sold["fee"].as_str()), (Some("34749719"), Some("18000000")));
    }

    #[test]
    fn a_launchpad_has_its_own_price_and_no_fee() {
        let curve = json!({ "kind": "curve", "supply": "150000000000", "left": "119736437362" });
        let bought = quote(curve.clone(), true, "10000000");
        assert_eq!(bought["fee"], "0");
        assert!(bought["spent"].as_str().unwrap().parse::<u64>().unwrap() <= 10_000_000);
        let output: u64 = bought["output"].as_str().unwrap().parse().unwrap();
        // Selling the same again brings the same money back, or a millionth less.
        let left = (119_736_437_362 - output).to_string();
        let back = quote(
            json!({ "kind": "curve", "supply": "150000000000", "left": left }),
            false,
            &output.to_string(),
        );
        let (out, paid) = (&back["output"], &bought["spent"]);
        let n = |v: &Value| v.as_str().unwrap().parse::<u64>().unwrap();
        assert!(n(paid) - n(out) <= 1);
        assert!(crate::inspect(
            &json!({ "quote": { "market": curve, "buy": false, "gross": "40000000000" } }).to_string()
        )
        .is_err());
    }

    fn trade(buy: bool) -> Value {
        json!({
            "kind": "trade", "chain": CHAIN, "from": crate::address(&KEY, 0), "asset": ASSET, "buy": buy,
            "gross": "1500", "minimum": "20",
            "notes": if buy { json!([]) } else { json!([{ "slot": 14, "creation_id": "4611686018428428580", "units": "2000", "unlock_height": "0" }]) },
            "coins": [{ "slot": 12, "creation_id": "77", "amount": "50000" }],
            "fee": "13000", "anchor": CHAIN, "height": "430000", "until": "430010",
        })
    }

    #[test]
    fn a_trade_passes_the_official_checks() {
        for buy in [true, false] {
            let seen: Value = serde_json::from_str(&crate::review(&trade(buy).to_string()).unwrap()).unwrap();
            assert_eq!(seen["authority"], crate::address(&KEY, 0));
            assert_eq!((&seen["request"]["buy"], &seen["minimum_output"]), (&json!(buy), &json!("20")));
        }
    }

    #[test]
    fn a_trade_that_cannot_be_paid_is_refused() {
        for (field, value) in [
            ("gross", json!("60000")),
            ("minimum", json!("0")),
            ("fee", json!("60000")),
            ("until", json!("429999")),
        ] {
            for buy in [true, false] {
                let mut t = trade(buy);
                t[field] = value.clone();
                assert!(crate::review(&t.to_string()).is_err(), "{field}");
            }
        }
        let mut t = trade(true);
        t["coins"] = json!([{ "slot": 12, "creation_id": "77", "amount": "50000" }, { "slot": 12, "creation_id": "77", "amount": "50000" }]);
        assert!(crate::review(&t.to_string()).is_err(), "the same coin twice");
    }
}
