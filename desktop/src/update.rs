//! Updates of the app from this project's releases. A download goes on where it broke off, also after the app was closed, and nothing is
//! installed unless it carries the signature of our update key for exactly that version.
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::StreamExt;
use minisign_verify::{PublicKey, Signature};
use reqwest::{header, StatusCode};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Manager, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

const MOST: u64 = 256 << 20; // bytes of an installer
const PATIENCE: u32 = 20; // tries in a row that bring nothing, about four minutes, before the person is asked
const BAD: &str = "The file is damaged or not signed by NoidSafe, so it was deleted.";

#[derive(Default)]
struct Progress {
    stage: &'static str, // load, wait, check, ready or failed
    got: u64,
    total: u64,
    problem: String,
    busy: bool,
    ready: Option<Update>,
}
#[derive(Default)]
pub struct Updating(Mutex<Progress>);

enum Trouble {
    /// Nothing answers, or the connection broke. What was loaded stays.
    Away,
    /// Trying again would not help.
    Refused,
}

fn change(app: &AppHandle, edit: impl FnOnce(&mut Progress)) {
    edit(&mut app.state::<Updating>().0.lock().unwrap());
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("update");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    Ok(folder)
}

fn file(app: &AppHandle, version: &str) -> Result<PathBuf, String> {
    Ok(folder(app)?.join(format!("NoidSafe_{version}.part")))
}

/// The newest version on GitHub, or nothing when this is the newest.
async fn newest(app: &AppHandle) -> Result<Option<Update>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let found = tokio::time::timeout(Duration::from_secs(20), updater.check()).await;
    found.map_err(|_| "No answer.")?.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<String>, String> {
    Ok(newest(&app).await?.map(|u| u.version))
}

/// How far it is, for the page.
#[tauri::command]
pub fn update_state(updating: State<'_, Updating>) -> Value {
    let p = updating.0.lock().unwrap();
    json!({ "stage": p.stage, "got": p.got, "total": p.total, "problem": p.problem })
}

/// Loads the newest version and checks it, unless that is happening already.
#[tauri::command]
pub fn update_start(app: AppHandle, updating: State<'_, Updating>, server: String) {
    let mut p = updating.0.lock().unwrap();
    if p.busy {
        return;
    }
    *p = Progress { stage: "load", busy: true, ..Default::default() };
    drop(p);
    tauri::async_runtime::spawn(async move {
        let end = load(&app, &server).await;
        change(&app, |p| {
            p.busy = false;
            match end {
                Ok(update) => (p.stage, p.ready) = ("ready", Some(update)),
                Err(why) => (p.stage, p.problem) = ("failed", why),
            }
        });
    });
}

async fn load(app: &AppHandle, server: &str) -> Result<Update, String> {
    let mut idle = 0;
    let update = loop {
        match newest(app).await {
            Ok(found) => break found.ok_or("This is the newest version.")?,
            Err(_) => pause(app, &mut idle).await?,
        }
    };
    let part = file(app, &update.version)?;
    // Half-loaded files of other versions are only in the way.
    for other in fs::read_dir(folder(app)?).into_iter().flatten().flatten() {
        if other.path() != part {
            let _ = fs::remove_file(other.path());
        }
    }
    for _ in 0..2 {
        fetch(app, &update, &part, server).await?;
        change(app, |p| p.stage = "check");
        if read(app, &update).is_ok() {
            return Ok(update);
        }
        let _ = fs::remove_file(&part); // once more from the start, in case only the way here was bad
        change(app, |p| (p.stage, p.got) = ("load", 0));
    }
    Err(BAD.into())
}

/// The installer, only if it is ours and for the version that was announced.
fn read(app: &AppHandle, update: &Update) -> Result<Vec<u8>, String> {
    let bytes = fs::read(file(app, &update.version)?).map_err(|e| e.to_string())?;
    let key = app.config().plugins.0.get("updater").and_then(|u| u["pubkey"].as_str()).unwrap_or_default();
    if signed(&bytes, &update.signature, key, &update.version) {
        Ok(bytes)
    } else {
        Err(BAD.into())
    }
}

/// The version stands in the part of the signature that is signed itself, so an old installer cannot pass for a new one.
fn signed(bytes: &[u8], signature: &str, key: &str, version: &str) -> bool {
    let text = |t: &str| String::from_utf8(STANDARD.decode(t.trim()).ok()?).ok();
    let checked = || {
        let key = PublicKey::decode(&text(key)?).ok()?;
        let signature = Signature::decode(&text(signature)?).ok()?;
        key.verify(bytes, &signature, false).ok()?;
        Some(signature.trusted_comment().split('\t').any(|part| part.strip_prefix("version:") == Some(version)))
    };
    checked().unwrap_or(false)
}

async fn pause(app: &AppHandle, idle: &mut u32) -> Result<(), String> {
    *idle += 1;
    if *idle >= PATIENCE {
        return Err("No connection. What was loaded is kept.".into());
    }
    change(app, |p| p.stage = "wait");
    tokio::time::sleep(Duration::from_secs(u64::from((1 + 2 * *idle).min(15)))).await;
    change(app, |p| p.stage = "load");
    Ok(())
}

/// Our server first, and GitHub whenever that brings nothing.
async fn fetch(app: &AppHandle, update: &Update, part: &Path, server: &str) -> Result<(), String> {
    let github = &update.download_url;
    let name = github.path_segments().and_then(|mut s| s.next_back()).unwrap_or_default();
    let near = if server.is_empty() { None } else { format!("{server}/download/{name}/data").parse::<Url>().ok() };
    let mut ours = near.is_some();
    let size = || fs::metadata(part).map_or(0, |m| m.len());
    let mut idle = 0;
    loop {
        let before = size();
        let from = near.as_ref().filter(|_| ours).unwrap_or(github);
        let end = resume(app, from, part, before).await;
        if end.is_err() && size() == before {
            ours = !ours && near.is_some();
        }
        match end {
            Ok(()) => return Ok(()),
            Err(Trouble::Refused) if from != github => {}
            Err(Trouble::Refused) => return Err("The update is not available right now. Try again later.".into()),
            Err(Trouble::Away) => {
                if size() > before {
                    idle = 0;
                }
                pause(app, &mut idle).await?;
            }
        }
    }
}

async fn resume(app: &AppHandle, address: &Url, part: &Path, from: u64) -> Result<(), Trouble> {
    let away = |_| Trouble::Away;
    let client = reqwest::Client::builder()
        .https_only(true)
        .user_agent("noidsafe")
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| Trouble::Refused)?;
    let mut ask = client.get(address.clone());
    if from > 0 {
        ask = ask.header(header::RANGE, format!("bytes={from}-"));
    }
    let answer = ask.send().await.map_err(away)?;
    let range = answer.headers().get(header::CONTENT_RANGE).and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
    let from = match answer.status() {
        StatusCode::PARTIAL_CONTENT if range.starts_with(&format!("bytes {from}-")) => from,
        StatusCode::OK => 0,
        StatusCode::RANGE_NOT_SATISFIABLE if range.ends_with(&format!("/{from}")) => return Ok(()), // all of it is here already
        StatusCode::RANGE_NOT_SATISFIABLE => {
            let _ = fs::remove_file(part);
            return Err(Trouble::Away);
        }
        StatusCode::NOT_FOUND => return Err(Trouble::Refused),
        _ => return Err(Trouble::Away),
    };
    let total = from + answer.content_length().ok_or(Trouble::Refused)?;
    if total > MOST {
        return Err(Trouble::Refused);
    }
    let mut out = if from > 0 { fs::OpenOptions::new().append(true).open(part) } else { fs::File::create(part) }
        .map_err(|_| Trouble::Refused)?;
    let mut got = from;
    change(app, |p| (p.got, p.total) = (got, total));
    let mut stream = answer.bytes_stream();
    while let Some(piece) = stream.next().await {
        let piece = piece.map_err(away)?;
        got += piece.len() as u64;
        if got > total {
            return Err(Trouble::Refused);
        }
        out.write_all(&piece).map_err(|_| Trouble::Refused)?;
        change(app, |p| p.got = got);
    }
    if got == total {
        Ok(())
    } else {
        Err(Trouble::Away)
    }
}

/// Installs what was loaded, after one more look at the signature. The installer of Windows closes the app and starts it again. On a
/// Mac the app changes its own files, and then starts again by itself.
#[tauri::command]
pub async fn update_install(app: AppHandle, updating: State<'_, Updating>) -> Result<(), String> {
    let update = updating.0.lock().unwrap().ready.clone().ok_or("Load the update first.")?;
    let bytes = read(&app, &update)?;
    crate::close_wallet(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || crate::stop_node(&handle)).await.map_err(|e| e.to_string())?;
    update.install(bytes).map_err(|_| {
        // A Mac runs an app that was never moved from the downloads out of a place where nothing can be changed.
        if cfg!(target_os = "macos") {
            "The update could not be installed. Move NoidSafe to Applications and open it there."
        } else {
            "The update could not be installed. Start NoidSafe again."
        }
    })?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    // Made with a key that was used for this test only.
    const KEY: &str = include_str!("../test/update.pub");
    const SIGNATURE: &str = include_str!("../test/update.sig");
    const FILE: &[u8] = include_bytes!("../test/update.bin");

    #[test]
    fn only_the_whole_file_for_the_announced_version_is_installed() {
        assert!(signed(FILE, SIGNATURE, KEY, "9.9.9"));
        assert!(!signed(FILE, SIGNATURE, KEY, "9.9.8"));
        assert!(!signed(FILE, SIGNATURE, KEY, "9.9"));
        let mut hole = FILE.to_vec();
        hole[10..20].fill(0);
        assert!(!signed(&hole, SIGNATURE, KEY, "9.9.9"));
        assert!(!signed(&FILE[..FILE.len() - 1], SIGNATURE, KEY, "9.9.9"));
        assert!(!signed(FILE, "", KEY, "9.9.9"));
        assert!(!signed(FILE, SIGNATURE, "", "9.9.9"));
    }
}
