//! NoidSafe for Windows and macOS: the web app in a window, a full Parano1d node inside, and signing on this computer.
//! NoidSafe Lite is the same without the node. Its page asks the nodes through `node_ask`.
//! Until the built-in node has caught up, blockchain reads go through public nodes. The key is decrypted by
//! the app's own window, kept in this process while the wallet is open, and never sent anywhere.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[cfg(windows)]
mod camera;
mod passkey;
mod system;
mod update;
use serde_json::{json, Value};
use std::{
    net::TcpListener,
    process::{Child, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, RunEvent, State};
use zeroize::{Zeroize, Zeroizing};

const PUBLIC: [&str; 2] = ["https://rpc1.no1dwallet.tech", "https://rpc2.no1dwallet.tech"];
const READS: [&str; 12] = [
    "getContractProtocol",
    "getEpochAnchor",
    "estimateFeeDetailed",
    "getObjectInstances",
    "walletListObjectStates",
    "walletListObjectReceipts",
    "getSlotsByOwner",
    "getSlot",
    "getTx",
    "getMempoolEntry",
    "getSlotHintsSalted",
    "submitTxIntent",
];
/// Public nodes do not offer these, so they wait for the built-in node.
const HISTORY: [&str; 6] = [
    "walletWatchObject",
    "walletListObjectStates",
    "walletListObjectReceipts",
    "getNativeHoldings",
    "getNativeMarket",
    "prepareNativeIntent",
];
/// The same market through a second page of CoinGecko, for when the first one does not answer.
const PRICE_TOO: &str = "https://api.coingecko.com/api/v3/coins/parano1d/tickers";
const PRICE: &str = "https://api.coingecko.com/api/v3/simple/price?ids=parano1d&vs_currencies=usd,eur,gbp,jpy,cny,inr,ngn,zar,brl,aed&include_last_updated_at=true";
const MEDIA: &str = "https://tradedata.parano1d.org/metadata";

/// The person can switch the built-in node off, because it needs about 2 GB of memory. The choice is a small file beside its data.
struct Node {
    off: std::path::PathBuf,
    url: String,
    child: Mutex<Option<Child>>,
    synced: AtomicBool,
    note: Mutex<String>,
    alone: AtomicBool,
    peers: AtomicU64, // other computers it is connected to right now
}
struct Net {
    http: reqwest::Client,
    plain: reqwest::Client, // follows no address to another one
    id: AtomicU64,
    public: AtomicU64,
    tips: tokio::sync::Mutex<(Option<Instant>, [Option<u64>; PUBLIC.len()])>, // the last height of each public node
    paces: [Pace; PUBLIC.len()],
}
/// How fast one public node may be asked. Nodes refuse whoever asks many questions in one moment. The same rule as in gateway.js.
struct Pace {
    room: Mutex<(f64, Instant)>, // questions it would take right now, and since when. After a refusal that moment lies ahead
    at_once: tokio::sync::Semaphore,
}
const BURST: f64 = 20.0; // questions that a node takes in a moment, and then so many more in each second
const EACH_SECOND: f64 = 8.0;
const TIRED: Duration = Duration::from_secs(3); // a node that has refused is left alone for so long
const WAITING: Duration = Duration::from_secs(25); // for a turn, before the page hears that the network is busy
impl Default for Pace {
    fn default() -> Self {
        Self { room: Mutex::new((BURST, Instant::now())), at_once: tokio::sync::Semaphore::new(6) }
    }
}
impl Pace {
    /// Takes the room for one question, if there is any at this moment.
    fn take(&self, now: Instant) -> bool {
        let mut room = self.room.lock().unwrap();
        if now < room.1 {
            return false;
        }
        room.0 = (room.0 + (now - room.1).as_secs_f64() * EACH_SECOND).min(BURST);
        room.1 = now;
        if room.0 < 1.0 {
            return false;
        }
        room.0 -= 1.0;
        true
    }
    fn refused(&self, now: Instant) {
        *self.room.lock().unwrap() = (1.0, now + TIRED);
    }
}
/// Why a node gave nothing to go on.
#[derive(Debug, PartialEq)]
enum No {
    Answer,
    Time,
}
fn refusal(answer: &Value) -> Option<&str> {
    let e = answer.get("error").filter(|e| !e.is_null())?;
    Some(e["data"].as_str().or(e["message"].as_str()).unwrap_or("unknown error"))
}
/// Asks a public node when it has time, and again later when it says that it was asked too much.
async fn ask_public(net: &Net, pace: &Pace, url: &str, method: &str, params: &Value) -> Result<Value, No> {
    let turn = async {
        loop {
            while !pace.take(Instant::now()) {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            let _one = pace.at_once.acquire().await;
            let answer = ask(net, url, method, params).await.map_err(|_| No::Answer)?;
            if !refusal(&answer).is_some_and(|t| t.to_lowercase().contains("rate limit")) {
                return Ok(answer);
            }
            pace.refused(Instant::now());
        }
    };
    tokio::time::timeout(WAITING, turn).await.unwrap_or(Err(No::Time))
}
/// The last market price, and when to ask again.
struct Price(tokio::sync::Mutex<(Option<Instant>, Value)>);
struct Key(Mutex<Option<Zeroizing<[u8; 32]>>>);
/// A link that was opened outside. It waits here until the page asks for it, and only the page decides what it is.
struct Linked(Mutex<Option<String>>);
fn is_link(text: &str) -> bool {
    text.get(..9).is_some_and(|s| s.eq_ignore_ascii_case("noidsafe:")) && text.len() <= 60_000
}
fn keep_link(app: &tauri::AppHandle, all: impl IntoIterator<Item = String>) {
    if let Some(link) = all.into_iter().find(|t| is_link(t)) {
        *app.state::<Linked>().0.lock().unwrap() = Some(link);
        let _ = app.emit("link", ());
    }
}
#[tauri::command]
fn link_take(linked: State<'_, Linked>) -> Option<String> {
    linked.0.lock().unwrap().take()
}

/// Creation numbers can be larger than JavaScript can count, so they travel as text.
fn as_text(v: &mut Value) {
    match v {
        Value::Object(m) => {
            for (k, x) in m {
                if k == "creation_id" && x.is_u64() {
                    *x = Value::String(x.to_string())
                } else {
                    as_text(x)
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(as_text),
        _ => {}
    }
}
const MOST: usize = 8 << 20; // bytes of one answer
async fn ask(net: &Net, url: &str, method: &str, params: &Value) -> Result<Value, ()> {
    let body = json!({ "jsonrpc": "2.0", "id": net.id.fetch_add(1, Relaxed), "method": format!("paranoid_{method}"), "params": params });
    let mut answer = net.http.post(url).json(&body).send().await.map_err(|_| ())?;
    let mut all = vec![];
    while let Some(part) = answer.chunk().await.map_err(|_| ())? {
        all.extend_from_slice(&part);
        if all.len() > MOST {
            return Err(());
        }
    }
    serde_json::from_slice(&all).map_err(|_| ())
}
/// Is this block number possible now? The same rule as in clock.js.
fn believable(height: u64, now: u64) -> bool {
    let passed = (now as f64 - 1_798_104_208.0) / 30.0;
    (height as f64 - 424_000.0 - passed).abs() <= 2.0 * 2880.0 + passed.abs() * 0.01
}
/// Which public nodes keep up with the network. One can stop following it and still answer. It then knows nothing of a payment that was
/// confirmed long ago, and a new payment handed to it goes nowhere.
fn following(tips: &[Option<u64>], now: u64) -> Vec<usize> {
    let Some(newest) = tips.iter().flatten().copied().filter(|&t| believable(t, now)).max() else {
        return (0..tips.len()).collect();
    };
    (0..tips.len()).filter(|&i| tips[i].is_none_or(|t| t <= newest && newest - t <= 3)).collect()
}
/// The public nodes to ask, compared at most every fifteen seconds.
async fn public(net: &Net) -> Vec<usize> {
    let mut known = net.tips.lock().await;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    if known.0.is_none_or(|at| at.elapsed() > Duration::from_secs(15)) {
        let mut all: futures_util::stream::FuturesUnordered<_> = (0..PUBLIC.len())
            .map(|i| async move { (i, ask(net, PUBLIC[i], "getContractProtocol", &json!([])).await) })
            .collect();
        // One that hangs holds up nobody for long.
        let mut wait = Duration::from_secs(3);
        while let Ok(Some((i, answer))) = tokio::time::timeout(wait, futures_util::StreamExt::next(&mut all)).await {
            if let Some(tip) = answer.ok().and_then(|v| v["result"]["tip_height"].as_u64()) {
                known.1[i] = Some(tip);
                if believable(tip, now) {
                    wait = Duration::from_millis(700);
                }
            }
        }
        known.0 = Some(Instant::now());
    }
    following(&known.1, now)
}
async fn call(net: &Net, node: &Node, c: &Value) -> Value {
    let (method, params) = (c["method"].as_str().unwrap_or(""), &c["params"]);
    if !(READS.contains(&method) || HISTORY.contains(&method)) || !params.is_array() {
        return json!({ "error": "NoidSafe does not use that method." });
    }
    if method == "prepareNativeIntent" && params[1]["action"] != "transfer_token" {
        return json!({ "error": "NoidSafe does not use that method." });
    }
    let own = node.synced.load(Relaxed);
    if !own && HISTORY.contains(&method) {
        return json!({ "error": "The built-in node is still catching up.", "code": "unsupported" });
    }
    let first = net.public.load(Relaxed) as usize;
    // One's own node first, then the public ones. Those are not even compared before it is their turn.
    let others = if HISTORY.contains(&method) || node.alone.load(Relaxed) { 0 } else { PUBLIC.len() };
    // Without a node of one's own, every public one gets a payment, so that it does not depend on one of them to pass it on.
    let to_all = method == "submitTxIntent" && !own;
    let pause = if to_all { 0 } else { 1000 };
    let mut refused = None;
    let mut busy = false;
    // Ask the first at once and each next one a moment later. The first to answer wins, so a slow or broken node costs about a second.
    let mut race: futures_util::stream::FuturesUnordered<_> = (0..own as usize + others)
        .map(|i| async move {
            tokio::time::sleep(Duration::from_millis(pause * i as u64)).await;
            if own && i == 0 {
                return (true, ask(net, &node.url, method, params).await.map_err(|_| No::Answer));
            }
            let (nodes, turn) = (public(net).await, i - own as usize);
            if turn >= nodes.len() {
                return (false, Err(No::Answer));
            }
            let at = nodes[(first + turn) % nodes.len()];
            (false, ask_public(net, &net.paces[at], PUBLIC[at], method, params).await)
        })
        .collect();
    while let Some((mine, answer)) = futures_util::StreamExt::next(&mut race).await {
        let mut answer = match answer {
            Ok(answer) => answer,
            Err(why) => {
                busy |= why == No::Time;
                if !mine {
                    net.public.fetch_add(1, Relaxed);
                }
                continue;
            }
        };
        if let Some(text) = refusal(&answer) {
            let text: String = text.chars().take(300).collect();
            let said = json!({ "error": format!("The network said: {text}") });
            if !to_all {
                return said;
            }
            if refused.is_none() || text.contains("already admitted") {
                refused = Some(said);
            }
            continue;
        }
        if to_all {
            let others = async { while futures_util::StreamExt::next(&mut race).await.is_some() {} };
            let _ = tokio::time::timeout(Duration::from_millis(1500), others).await;
        }
        as_text(&mut answer["result"]);
        return json!({ "result": answer["result"].take() });
    }
    if let Some(said) = refused {
        return said;
    }
    if busy {
        return json!({ "error": "The network is busy. Try again in a moment.", "code": "busy" });
    }
    if node.alone.load(Relaxed) {
        return json!({ "error": "Your own node is not ready. See Settings, Network.", "code": "offline" });
    }
    json!({ "error": "The Parano1d network cannot be reached right now. NoidSafe will reconnect by itself.", "code": "offline" })
}
async fn fetch(net: &Net, url: &str) -> Option<Value> {
    // Price websites refuse programs that give no name. This one says nothing about the person.
    let r = net
        .http
        .get(url)
        .header("user-agent", "desktop-wallet/1.0")
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?;
    if r.content_length().is_some_and(|n| n > 20_000) {
        return None;
    }
    r.json().await.ok()
}
/// Two things that are not on the blockchain: the market price, and the published names of tokens.
async fn extra(net: &Net, price: &Price, c: &Value) -> Value {
    if c["method"] == "tokenInfo" {
        let hash = c["params"][0].as_str().unwrap_or("");
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            return json!({ "error": "Bad request." });
        }
        return json!({ "result": fetch(net, &format!("{MEDIA}/{hash}.json")).await });
    }
    let mut p = price.0.lock().await;
    if p.0.is_none_or(|t| Instant::now() > t) {
        let v = fetch(net, PRICE).await.unwrap_or(Value::Null);
        let (mut usd, mut at) = (
            v["parano1d"]["usd"].as_f64().unwrap_or(0.0),
            v["parano1d"]["last_updated_at"].as_u64().unwrap_or(0) * 1000,
        );
        // the same price in the other currencies that Settings offers
        let mut rates = v["parano1d"].as_object().cloned().unwrap_or_default();
        rates.retain(|k, r| k != "last_updated_at" && r.as_f64().is_some_and(|r| r > 0.0));
        if usd <= 0.0 {
            rates.clear();
            // only this coin's own page, never an exchange that lists another coin with the same name
            let v = fetch(net, PRICE_TOO).await.unwrap_or(Value::Null);
            if let Some(t) = v["tickers"].as_array().and_then(|l| {
                l.iter().find(|t| {
                    t["coin_id"] == "parano1d" && t["is_stale"] == false && t["is_anomaly"] == false
                })
            }) {
                usd = t["converted_last"]["usd"].as_f64().unwrap_or(0.0);
                at = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
            }
        }
        let good = usd > 0.0 && at > 0;
        if good {
            p.1 = json!({ "usd": usd, "rates": rates, "at": at });
        }
        p.0 = Some(Instant::now() + Duration::from_secs(if good { 300 } else { 30 }));
    }
    json!({ "result": p.1.clone() }) // with its date, so an old price is shown as old
}
#[tauri::command]
async fn rpc(
    calls: Vec<Value>,
    net: State<'_, Net>,
    node: State<'_, Node>,
    price: State<'_, Price>,
) -> Result<Vec<Value>, String> {
    if calls.len() > 64 {
        return Err("too many calls".into());
    }
    Ok(futures_util::future::join_all(calls.iter().map(|c| async {
        if c["method"] == "price" || c["method"] == "tokenInfo" {
            // the price says nothing about anybody, but the name of a token tells who holds it
            if c["method"] == "tokenInfo" && node.alone.load(Relaxed) {
                return json!({ "result": null });
            }
            extra(&net, &price, c).await
        } else {
            call(&net, &node, c).await
        }
    }))
    .await)
}
#[tauri::command]
fn node_status(node: State<'_, Node>) -> Value {
    json!({ "alone": node.alone.load(Relaxed), "synced": node.synced.load(Relaxed), "peers": node.peers.load(Relaxed), "on": !node.off.exists(), "message": *node.note.lock().unwrap() })
}

/// NoidSafe Lite has a name of its own, so that it can be installed beside the app with a node.
fn is_lite(app: &tauri::AppHandle) -> bool {
    app.config().identifier.ends_with(".lite")
}
/// Encrypted, or on this computer.
fn allowed_node(url: &str) -> bool {
    let Ok(url) = url.parse::<tauri::Url>() else { return false };
    let safe = url.scheme() == "https" || (url.scheme() == "http" && url.host_str() == Some("127.0.0.1"));
    safe && url.username().is_empty() && url.password().is_none()
}
/// Carries a question of NoidSafe Lite to a node, because nodes do not answer web pages. A status of 0 says that there was no answer.
#[tauri::command]
async fn node_ask(
    url: String,
    body: Option<String>,
    app: tauri::AppHandle,
    net: State<'_, Net>,
) -> Result<Value, String> {
    if !is_lite(&app) || !allowed_node(&url) {
        return Err("Only https.".into());
    }
    let ask = match body {
        Some(text) => net.plain.post(&url).header("content-type", "application/json").body(text),
        None => net.plain.get(&url),
    };
    let answer = async {
        // Price websites refuse programs that give no name. This one says nothing about the person.
        let mut r = ask.header("user-agent", "desktop-wallet/1.0").send().await.ok()?;
        let mut all = vec![];
        while let Some(part) = r.chunk().await.ok()? {
            all.extend_from_slice(&part);
            if all.len() > MOST {
                return None;
            }
        }
        Some((r.status().as_u16(), String::from_utf8(all).ok()?))
    };
    let (status, text) = answer.await.unwrap_or_default();
    Ok(json!({ "status": status, "text": text }))
}

/// The newest block of the built-in node, once it has caught up. The app uses it to catch a server that lies about the time.
#[tauri::command]
async fn own_height(net: State<'_, Net>, node: State<'_, Node>) -> Result<Option<u64>, String> {
    if !node.synced.load(Relaxed) {
        return Ok(None);
    }
    let nothing = json!([]);
    let question = ask(&net, &node.url, "getContractProtocol", &nothing);
    let answer = tokio::time::timeout(Duration::from_secs(4), question).await;
    Ok(answer.ok().and_then(Result::ok).and_then(|v| v["result"]["tip_height"].as_u64()))
}

/// Read nothing except one's own node: no public nodes, no price or token-name websites.
#[tauri::command]
fn node_alone(on: bool, node: State<'_, Node>) -> Result<(), String> {
    if on && node.off.exists() {
        return Err("Switch the built-in node on first.".into());
    }
    let file = node.off.with_file_name("node-alone"); // read again at the next start, before anything else happens
    if on {
        std::fs::write(&file, "").map_err(|e| e.to_string())?
    } else if file.exists() {
        std::fs::remove_file(&file).map_err(|e| e.to_string())?
    }
    node.alone.store(on, Relaxed);
    Ok(())
}
/// Takes effect at the next start.
#[tauri::command]
fn node_switch(on: bool, node: State<'_, Node>) -> Result<(), String> {
    if !on && node.alone.load(Relaxed) {
        return Err("Choose another connection first.".into());
    }
    if on {
        std::fs::remove_file(&node.off).or_else(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                Ok(())
            } else {
                Err(e)
            }
        })
    } else {
        std::fs::write(&node.off, "")
    }
    .map_err(|e| e.to_string())
}
#[tauri::command]
fn restart(app: tauri::AppHandle) {
    stop_node(&app);
    app.restart()
}

/// Forgets the open key.
fn close_wallet(app: &tauri::AppHandle) {
    *app.state::<Key>().0.lock().unwrap() = None;
}

/// Opens our email address, our download page, the network's help page or the exchange. The page can only choose between these.
#[tauri::command]
fn open_help(page: &str) -> Result<(), String> {
    let address = match page {
        "email" => "mailto:info@noidsafe.com?subject=NoidSafe%20question",
        "buy" => "https://safetrade.com/exchange/NOID-USDT",
        "get" => "https://app.noidsafe.com/get",
        "docs" => "https://docs.parano1d.org/getting-started/wallet",
        _ => return Err("unknown page".into()),
    };
    system::open(address)
}

/// Opens a transaction or an address on the public block explorer, in the person's own browser. Nothing else can be opened with it.
#[tauri::command]
fn open_explorer(kind: &str, id: &str) -> Result<(), String> {
    let known = match kind {
        "tx" | "token" => id.len() == 64 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')),
        "address" => {
            id.starts_with("o1")
                && id.len() <= 102
                && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'z'))
        }
        _ => false,
    };
    if !known {
        return Err("unknown page".into());
    }
    system::open(&format!("https://noidexplorer.org/{kind}/{id}"))
}

/// While recovery words or a key are on screen, the system leaves this window out of screenshots, recordings and remote viewing.
#[tauri::command]
fn private_screen(on: bool, window: tauri::WebviewWindow) -> Result<(), String> {
    window.set_content_protected(on).map_err(|e| e.to_string())
}

/// The slow step from a password to a key. The page cannot wait for it, so it runs beside everything else.
#[tauri::command]
async fn wallet_stretch(password: Vec<u8>, salt: Vec<u8>, memory: u32, passes: u32) -> Result<Vec<u8>, String> {
    let password = Zeroizing::new(password);
    tauri::async_runtime::spawn_blocking(move || {
        noidsafe_core::stretch(&password, &salt, memory, passes).map(|k| k.to_vec())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
fn wallet_open(mut key: Vec<u8>, state: State<'_, Key>) -> Result<(), String> {
    let copy: Result<[u8; 32], _> = key.as_slice().try_into();
    key.zeroize();
    *state.0.lock().unwrap() = Some(Zeroizing::new(copy.map_err(|_| "invalid key")?));
    Ok(())
}
#[tauri::command]
fn wallet_lock(state: State<'_, Key>) {
    *state.0.lock().unwrap() = None;
}
#[tauri::command]
fn wallet_is_open(state: State<'_, Key>) -> bool {
    state.0.lock().unwrap().is_some()
}
fn key(state: &Key) -> Result<Zeroizing<[u8; 32]>, String> {
    state.0.lock().unwrap().clone().ok_or_else(|| "locked".into())
}
#[tauri::command]
fn wallet_address(index: u32, state: State<'_, Key>) -> Result<String, String> {
    Ok(noidsafe_core::address(&*key(&state)?, index))
}
#[tauri::command]
fn wallet_describe(request: String) -> Result<String, String> {
    noidsafe_core::review(&request)
}
#[tauri::command]
fn wallet_inspect(records: String) -> Result<String, String> {
    noidsafe_core::inspect(&records)
}
#[tauri::command]
fn wallet_signed_by(intent: Vec<u8>) -> Result<String, String> {
    noidsafe_core::signed_by(&intent)
}
#[tauri::command]
fn wallet_payment(intent: Vec<u8>) -> Result<String, String> {
    noidsafe_core::payment(&intent)
}
/// Work out where a safe is from its rules and the blockchain. Takes seconds, so it runs beside the window.
#[tauri::command]
async fn wallet_find(search: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || noidsafe_core::find(&search))
        .await
        .map_err(|e| e.to_string())?
}
/// Sign exactly the transaction that was reviewed, prove it here, check the proof, and return it ready to send.
#[tauri::command]
async fn wallet_sign(
    index: u32,
    txid: String,
    request: String,
    state: State<'_, Key>,
) -> Result<String, String> {
    let k = key(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (job, pending) = noidsafe_core::begin(&k, index, &request, &txid, None)?;
        pending.finish(&noidsafe_core::prove(&job)?).map(hex::encode)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(9601)
}
/// Start the bundled node with its own data folder. It mines nothing, accepts no visitors and closes with the app.
fn start_node(app: &tauri::App) -> Node {
    let (rpc, p2p) = (free_port(), free_port());
    let new = |off, url, child, note: &str| {
        let off: std::path::PathBuf = off;
        let alone = !off.exists() && off.with_file_name("node-alone").exists();
        Node {
            off,
            url,
            child: Mutex::new(child),
            synced: AtomicBool::new(false),
            note: Mutex::new(note.into()),
            alone: AtomicBool::new(alone),
            peers: AtomicU64::new(0),
        }
    };
    let off = app.path().app_local_data_dir().unwrap_or_default().join("node-off");
    if is_lite(app.handle()) {
        return new(off, String::new(), None, "");
    }
    if off.exists() {
        return new(off, String::new(), None, "Switched off. NoidSafe reads through public nodes.");
    }
    // For people who already run a node: NOIDSAFE_NODE_URL=http://127.0.0.1:9601
    if let Ok(url) = std::env::var("NOIDSAFE_NODE_URL") {
        return new(off, url, None, "Starting…");
    }
    let run = || -> Result<Child, Box<dyn std::error::Error>> {
        let dir = app.path().app_local_data_dir()?.join("node");
        std::fs::create_dir_all(&dir)?;
        let log = std::fs::File::create(dir.join("node.log"))?;
        let child = system::node(&std::env::current_exe()?)
            .arg("--config")
            .arg(dir.join("parano1d.toml"))
            .arg("--data-dir")
            .arg(dir.join("data"))
            .args(["--p2p-listen", &format!("127.0.0.1:{p2p}"), "--rpc-listen", &format!("127.0.0.1:{rpc}")])
            .stdin(Stdio::null())
            .stdout(log.try_clone()?)
            .stderr(log)
            .spawn()?;
        system::close_with_us(&child);
        Ok(child)
    };
    let (child, note) = match run() {
        Ok(c) => (Some(c), "Starting…".to_string()),
        Err(e) => (None, format!("It could not start, so NoidSafe uses public nodes. ({e})")),
    };
    new(off, format!("http://127.0.0.1:{rpc}"), child, &note)
}
async fn follow_node(app: tauri::AppHandle) {
    let (net, node) = (app.state::<Net>(), app.state::<Node>());
    if node.child.lock().unwrap().is_none()
        && (node.url.is_empty() || std::env::var("NOIDSAFE_NODE_URL").is_err())
    {
        return;
    }
    let mut alone = 0;
    loop {
        if let Some(Ok(Some(code))) = node.child.lock().unwrap().as_mut().map(|c| c.try_wait()) {
            node.synced.store(false, Relaxed);
            *node.note.lock().unwrap() = if node.alone.load(Relaxed) {
                format!("It stopped ({code}). Restart NoidSafe to try again, or choose another connection.")
            } else {
                format!("It stopped ({code}), so NoidSafe uses public nodes. Restart NoidSafe to try again.")
            };
            return;
        }
        let status =
            tokio::time::timeout(Duration::from_secs(8), ask(&net, &node.url, "getNodeStatus", &json!([])))
                .await
                .ok()
                .and_then(Result::ok)
                .map(|v| v["result"].clone())
                .unwrap_or(Value::Null);
        // The node itself goes on saying that it is up to date after it has lost everybody who could tell.
        let peers = status["p2p_connected_peers"].as_u64().unwrap_or(0);
        node.peers.store(peers, Relaxed);
        alone = if peers > 0 { 0 } else { alone + 1 };
        let synced = status["synced"] == true && alone < 12;
        let note = if synced {
            format!("Up to date, connected to {} other computers. NoidSafe reads the blockchain directly from this computer.", status["p2p_connected_peers"])
        } else if status.is_null() {
            "Starting…".into()
        } else {
            "Catching up with the network. The first time takes about ten minutes. {}".replace(
                "{}",
                if node.alone.load(Relaxed) {
                    "You chose to use only this node, so NoidSafe waits for it."
                } else {
                    "Until then NoidSafe reads through public nodes."
                },
            )
        };
        *node.note.lock().unwrap() = note;
        node.synced.store(synced, Relaxed);
        tokio::time::sleep(Duration::from_secs(if synced { 5 } else { 2 })).await;
    }
}
fn stop_node(app: &tauri::AppHandle) {
    let (net, node) = (app.state::<Net>(), app.state::<Node>());
    let Some(mut child) = node.child.lock().unwrap().take() else { return };
    // Ask politely first, so the node can close its database.
    let _ = tauri::async_runtime::block_on(async {
        tokio::time::timeout(Duration::from_secs(2), ask(&net, &node.url, "stop", &json!([]))).await
    });
    for _ in 0..30 {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            keep_link(app, args);
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Key(Mutex::new(None)))
        .manage(Linked(Mutex::new(std::env::args().skip(1).find(|t| is_link(t)))))
        .manage(Price(tokio::sync::Mutex::new((None, Value::Null))))
        .manage(Net {
            http: reqwest::Client::builder().timeout(Duration::from_secs(20)).build().expect("network"),
            plain: reqwest::Client::builder()
                .timeout(Duration::from_secs(20))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("network"),
            id: AtomicU64::new(1),
            public: AtomicU64::new(0),
            tips: Default::default(),
            paces: Default::default(),
        })
        .manage(update::Updating::default())
        .setup(|app| {
            let node = start_node(app);
            app.manage(node);
            tauri::async_runtime::spawn(follow_node(app.handle().clone()));
            // On a Mac the system asks by itself.
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                camera::ask_natively(&window)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            rpc,
            node_status,
            node_ask,
            own_height,
            node_switch,
            node_alone,
            restart,
            link_take,
            update::update_check,
            update::update_start,
            update::update_state,
            update::update_install,
            open_help,
            open_explorer,
            private_screen,
            wallet_open,
            wallet_lock,
            wallet_is_open,
            wallet_address,
            wallet_describe,
            wallet_inspect,
            wallet_find,
            wallet_signed_by,
            wallet_payment,
            wallet_stretch,
            wallet_sign,
            passkey::passkey_can,
            passkey::passkey_create,
            passkey::passkey_get,
            passkey::passkey_forget
        ])
        .build(tauri::generate_context!())
        .expect("NoidSafe could not start")
        .run(|app, event| match event {
            RunEvent::Exit => stop_node(app),
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => keep_link(app, urls.iter().map(|u| u.to_string())),
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_public_node_that_stopped_following_the_network_is_not_asked() {
        let ask = |a, b| following(&[a, b], 1_798_303_200);
        assert_eq!(ask(Some(430_677), Some(430_365)), [0]);
        assert_eq!(ask(Some(430_365), Some(430_677)), [1]);
        assert_eq!(ask(Some(430_677), Some(430_675)), [0, 1]);
        assert_eq!(ask(Some(430_677), Some(200_000)), [0]); // stopped months ago
        assert_eq!(ask(Some(430_677), Some(900_000)), [0]); // not possible yet
        assert_eq!(ask(Some(430_677), None), [0, 1]); // nothing is known about the second one yet
        assert_eq!(ask(None, None), [0, 1]);
    }

    #[test]
    fn a_node_is_never_asked_faster_than_it_allows() {
        let (pace, start) = (Pace::default(), Instant::now());
        let asked = |from: Duration| (0..100).filter(|_| pace.take(start + from)).count();
        assert_eq!(asked(Duration::from_millis(1)), 20);
        assert_eq!(asked(Duration::from_millis(1002)), 8);
        pace.refused(start + Duration::from_secs(2));
        assert_eq!(asked(Duration::from_secs(4)), 0); // left alone for three seconds
        assert_eq!(asked(Duration::from_secs(5)), 1);
    }

    #[test]
    fn a_busy_node_is_asked_again_instead_of_telling_the_person() {
        use std::io::{Read, Write};
        let node = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", node.local_addr().unwrap());
        std::thread::spawn(move || {
            for (i, stream) in node.incoming().enumerate() {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0; 4096]);
                let text = if i == 0 {
                    r#"{"error":{"code":-32005,"message":"Rate limit exceeded; retry shortly"}}"#
                } else {
                    r#"{"result":7}"#
                };
                let head = format!("HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-length: {}\r\n\r\n", text.len());
                let _ = stream.write_all((head + text).as_bytes());
            }
        });
        let net = Net {
            http: reqwest::Client::new(),
            plain: reqwest::Client::new(),
            id: AtomicU64::new(1),
            public: AtomicU64::new(0),
            tips: Default::default(),
            paces: Default::default(),
        };
        let answer = tauri::async_runtime::block_on(ask_public(&net, &net.paces[0], &url, "getSlot", &json!([])));
        assert_eq!(answer.unwrap()["result"], 7);
    }

    #[test]
    fn only_links_of_noidsafe_reach_the_page() {
        assert!(is_link("noidsafe:open#noidsafe1:abc") && is_link("NoidSafe:open#noidsafe1:abc"));
        for bad in ["--flag", "https://noidsafe.com/open#x", "C:\\x.txt", " noidsafe:open#x", "noid", "ééééé"] {
            assert!(!is_link(bad), "{bad}");
        }
        assert!(!is_link(&format!("noidsafe:{}", "a".repeat(60_000))));
    }

    #[test]
    fn questions_go_only_to_safe_addresses() {
        for good in ["https://node.example", "https://node.example:8443/rpc", "http://127.0.0.1:9601"] {
            assert!(allowed_node(good), "{good}");
        }
        for bad in ["http://node.example", "http://127.0.0.1.example", "http://a@127.0.0.1", "file:///etc/hosts", "x"] {
            assert!(!allowed_node(bad), "{bad}");
        }
    }

    #[test]
    fn a_height_must_fit_the_time() {
        assert!(believable(430_677, 1_798_303_200));
        assert!(!believable(900_000, 1_798_303_200));
        assert!(!believable(0, 1_798_303_200));
    }
}
