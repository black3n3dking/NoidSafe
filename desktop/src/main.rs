//! NoidSafe for Windows: the web app in a window, a full Parano1d node inside, and signing on this computer.
//! Until the built-in node has caught up, blockchain reads go through public nodes. The key is decrypted by
//! the app's own window, kept in this process while the wallet is open, and never sent anywhere.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod camera;
use serde_json::{json, Value};
use std::{
    net::TcpListener,
    os::windows::{io::AsRawHandle, process::CommandExt},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
        Mutex,
    },
    time::Duration,
};
use tauri::{Manager, RunEvent, State};
use tauri_plugin_updater::UpdaterExt;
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
const PRICE: &str = "https://api.coingecko.com/api/v3/simple/price?ids=parano1d&vs_currencies=usd&include_last_updated_at=true";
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
    id: AtomicU64,
    public: AtomicU64,
}
/// The last market price, and when to ask again.
struct Price(tokio::sync::Mutex<(Option<std::time::Instant>, Value)>);
struct Key(Mutex<Option<Zeroizing<[u8; 32]>>>);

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
    let mut urls = vec![]; // one's own node first, then the public ones
    if own {
        urls.push(node.url.as_str())
    }
    if !HISTORY.contains(&method) && !node.alone.load(Relaxed) {
        for i in 0..PUBLIC.len() {
            urls.push(PUBLIC[(first + i) % PUBLIC.len()])
        }
    }
    // Ask the first at once and each next one a moment later. The first to answer wins, so a slow or broken node costs about a second.
    let mut race: futures_util::stream::FuturesUnordered<_> = urls
        .iter()
        .enumerate()
        .map(|(i, url)| async move {
            tokio::time::sleep(Duration::from_millis(1000 * i as u64)).await;
            (*url, ask(net, url, method, params).await)
        })
        .collect();
    while let Some((url, answer)) = futures_util::StreamExt::next(&mut race).await {
        let Ok(mut answer) = answer else {
            if url != node.url {
                net.public.fetch_add(1, Relaxed);
            }
            continue;
        };
        if let Some(e) = answer.get("error").filter(|e| !e.is_null()) {
            let text: String = e["data"]
                .as_str()
                .or(e["message"].as_str())
                .unwrap_or("unknown error")
                .chars()
                .take(300)
                .collect();
            return json!({ "error": format!("The network said: {text}") });
        }
        as_text(&mut answer["result"]);
        return json!({ "result": answer["result"].take() });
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
    if p.0.is_none_or(|t| std::time::Instant::now() > t) {
        let v = fetch(net, PRICE).await.unwrap_or(Value::Null);
        let (mut usd, mut at) = (
            v["parano1d"]["usd"].as_f64().unwrap_or(0.0),
            v["parano1d"]["last_updated_at"].as_u64().unwrap_or(0) * 1000,
        );
        if usd <= 0.0 {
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
            p.1 = json!({ "usd": usd, "at": at });
        }
        p.0 = Some(std::time::Instant::now() + Duration::from_secs(if good { 300 } else { 30 }));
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
            if node.alone.load(Relaxed) {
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

/// The newest version on GitHub, or nothing when this is the newest.
#[tauri::command]
async fn update_check(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let found = tokio::time::timeout(Duration::from_secs(20), updater.check()).await;
    Ok(found.map_err(|_| "No answer.")?.map_err(|e| e.to_string())?.map(|u| u.version))
}

/// Loads the newest version and installs it. A file that is not signed with our update key is refused before anything else happens.
#[tauri::command]
async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::Error::*;
    let away = "The update could not be loaded. Check your internet connection and try again.";
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|_| away)?.ok_or("This is the newest version.")?;
    let file = update.download(|_, _| {}, || {}).await.map_err(|e| match e {
        Minisign(_) | SignatureUtf8(_) | Base64(_) | SignedVersionMismatch { .. } | MissingSignedVersion => {
            "The new version is not signed by NoidSafe, so it was thrown away."
        }
        _ => away,
    })?;
    *app.state::<Key>().0.lock().unwrap() = None;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || stop_node(&handle)).await.map_err(|e| e.to_string())?;
    update.install(file).map_err(|_| "The update could not be installed. Start NoidSafe again.".into())
    // closes the app
}

/// Opens our email address, the network's help page or the exchange. The page can only choose between these.
#[tauri::command]
fn open_help(page: &str) -> Result<(), String> {
    let address = match page {
        "email" => "mailto:info@noidsafe.com?subject=NoidSafe%20question",
        "buy" => "https://safetrade.com/exchange/NOID-USDT",
        "docs" => "https://docs.parano1d.org/getting-started/wallet",
        _ => return Err("unknown page".into()),
    };
    std::process::Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", address])
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Opens a transaction or an address on the public block explorer, in the person's own browser. Nothing else can be opened with it.
#[tauri::command]
fn open_explorer(kind: &str, id: &str) -> Result<(), String> {
    let known = match kind {
        "tx" => id.len() == 64 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')),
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
    std::process::Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", &format!("https://noidexplorer.org/{kind}/{id}")])
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// While recovery words or a key are on screen, Windows leaves this window out of screenshots, recordings and remote viewing.
#[tauri::command]
fn private_screen(on: bool, window: tauri::WebviewWindow) -> Result<(), String> {
    window.set_content_protected(on).map_err(|e| e.to_string())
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

/// If NoidSafe itself is ended abruptly, Windows closes the node with it. Only the node: a restart and an update start a program that
/// has to stay when NoidSafe closes.
fn close_with_us(node: &Child) {
    let job = win32job::Job::create().ok().and_then(|j| {
        let mut i = j.query_extended_limit_info().ok()?;
        i.limit_kill_on_job_close();
        j.set_extended_limit_info(&i).ok()?;
        j.assign_process(node.as_raw_handle() as isize).ok()?;
        Some(j)
    });
    std::mem::forget(job); // Windows closes it together with NoidSafe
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
        let exe = std::env::current_exe()?.with_file_name("parano1d.exe");
        let log = std::fs::File::create(dir.join("node.log"))?;
        let child = Command::new(exe)
            .arg("--config")
            .arg(dir.join("parano1d.toml"))
            .arg("--data-dir")
            .arg(dir.join("data"))
            .args(["--p2p-listen", &format!("127.0.0.1:{p2p}"), "--rpc-listen", &format!("127.0.0.1:{rpc}")])
            .stdin(Stdio::null())
            .stdout(log.try_clone()?)
            .stderr(log)
            .creation_flags(0x0800_0000 | 0x0000_4000)
            .spawn()?; // no console window, gentle priority
        close_with_us(&child);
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
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Key(Mutex::new(None)))
        .manage(Price(tokio::sync::Mutex::new((None, Value::Null))))
        .manage(Net {
            http: reqwest::Client::builder().timeout(Duration::from_secs(20)).build().expect("network"),
            id: AtomicU64::new(1),
            public: AtomicU64::new(0),
        })
        .setup(|app| {
            let node = start_node(app);
            app.manage(node);
            tauri::async_runtime::spawn(follow_node(app.handle().clone()));
            if let Some(window) = app.get_webview_window("main") {
                camera::ask_natively(&window)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            rpc,
            node_status,
            own_height,
            node_switch,
            node_alone,
            restart,
            update_check,
            update_install,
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
            wallet_sign
        ])
        .build(tauri::generate_context!())
        .expect("NoidSafe could not start")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                stop_node(app)
            }
        });
}
