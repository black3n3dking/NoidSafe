<p align="center"><img src="brand/noidsafe-logo.svg" width="96" alt=""></p>
<h1 align="center">NoidSafe</h1>
<p align="center">Look after them, even when you’re gone.</p>
<p align="center"><a href="https://noidsafe.com">noidsafe.com</a> · <a href="SECURITY.md">Security</a> · <a href="CHANGELOG.md">Changes</a></p>

NoidSafe is a safe on the [Parano1d](https://parano1d.org) blockchain. A safe holds NOID for a recipient, who can spend up to a limit in every period until the end date. Guardians can approve larger amounts, or you can create a safe without them. A safe cannot be changed after it is created.

> **Status:** early software on a young network, with no outside audit yet. Only put in what you can afford to lose. See [SECURITY.md](SECURITY.md).

## What it does

- The recipient can spend up to a limit per day, week, 30 days, year or any number of days. The contract checks it.
- Guardians approve larger amounts, one after another.
- The wallet is built in. Its 24 words also open the official Parano1d wallet. One device can hold several wallets, and you can look around without any.
- The 24 words bring back the wallet, its accounts and the list of safes. If you do not use a NoidSafe server, keep a backup file for the list.
- With a server, a new safe appears by itself for everybody it names.
- The apps for Windows and Android contain all their code. Windows has a full Parano1d node inside. Android uses NoidSafe's server first and public nodes when that is down. In Settings, Network you can choose nodes only, your own node or another server.
- Pay without internet: scan a request, sign, and hand over the payment as a file. Whoever is online first sends it. It is final only once the network has confirmed it.
- Transactions link to a public block explorer.
- The demo uses pretend money.

## Repository

| Folder                   | Contents                                                                                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| [`app`](app)             | Web app, its server, and the tests. No runtime dependencies                                          |
| [`core`](core)           | Keys, transactions and signing, in Rust. Also compiled to WebAssembly                                |
| [`desktop`](desktop)     | Windows app (Tauri) with the built-in node                                                           |
| [`android`](android)     | Android app: the same code packed inside, and its own way to the nodes                               |
| [`contracts`](contracts) | Source of the guardian contract                                                                      |
| [`hosting`](hosting)     | The website as a Cloudflare Worker, a Docker setup, and a check that a live site matches this source |
| [`scripts`](scripts)     | Version numbering, and the fingerprints of released apps                                             |

## Quick start

Needs Node.js 22 or newer and [Rust](https://rustup.rs).

```sh
cd core && cargo build --release --bins
cd ../app && npm start
```

Open the address it prints, choose **Continue as guest** and then **Try the demo**. For the real network, run a Parano1d node next to it, or set `NOID_RPC` to a comma-separated list of nodes. Public nodes work, but keep no safe history and list no tokens. The encrypted lists go to `app/data`; choose another folder with `NOIDSAFE_DATA`, or `none` to keep none.

## Build

**Windows.** Download the official node release first; the script checks its SHA-256.

```sh
cd desktop
npm install
./get-node.sh <parano1d-core-…-windows-x86_64.zip>
SERVER=https://your-server ./build.sh
```

**Android.** Needs the Android SDK and JDK 17. Set `KEYSTORE`, `KEY_ALIAS` and `KEYSTORE_PASS` to sign it.

```sh
cd android && ./build.sh https://your-server
```

The app asks this server first. When it is slow, busy or gone, it asks the public nodes itself.

**WebAssembly core.** `./core/build-wasm.sh` rebuilds `app/public/core.wasm`. The finished file is in the repository, and the workflows on GitHub do not rebuild it yet. So the proof of origin of a release shows which file went in, not that it matches `core/src`.

## Hosting

**Cloudflare.** The Worker in [`hosting/cloudflare`](hosting/cloudflare) is the whole website: the app, the connection to public Parano1d nodes, and the encrypted lists. People's own devices do the proving, in a second or two on a computer. [`wrangler.toml`](wrangler.toml) says what to prepare first. Connect the repository in Cloudflare with the build command `npm --prefix app test` and the deploy command `npx wrangler@4.177.0 deploy`, and every push to `main` updates the site. That build runs the tests that need no Rust; look at GitHub for the result of all of them. To try it on your own computer: `npx wrangler@4.177.0 dev --var HTTPS:off`.

noidsafe.com is the front page and app.noidsafe.com the wallet, see [`place.js`](app/public/js/place.js). On any other address the wallet has its own first page. Every push sets the Worker's addresses to exactly the ones in `wrangler.toml`, so add new ones there and not in the dashboard.

**Your own server.** Put the official Linux node in `hosting/node/`, then `DOMAIN=safe.example.org docker compose -f hosting/compose.yml up -d`. This also runs a node of your own. Behind Cloudflare, set `TRUSTED_PROXIES` as described in the [`Caddyfile`](hosting/Caddyfile).

Run `node hosting/verify-site.mjs https://safe.example.org` regularly from another computer.

## Release

The website offers the Windows and Android apps, and lets people check their download against the fingerprint in [`downloads.js`](app/public/js/downloads.js). The buttons lead straight to the GitHub release, which needs no account and has no limit on downloads.

1. Once: switch on [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) in the repository settings, so a published file can never be replaced. Make an environment called `release` that only `main` may use, with the Android signing key as the secrets `KEYSTORE_BASE64` and `KEYSTORE_PASS` (alias `noidsafe`).

   ```sh
   keytool -genkeypair -keystore noidsafe.keystore -alias noidsafe -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=NoidSafe"
   base64 -w0 noidsafe.keystore   # this text is KEYSTORE_BASE64
   ```

   Everybody can read the name in `-dname`, so put nothing personal there. Keep copies of the key offline: without it, installed apps can never be updated, and whoever has it can sign false ones.

   The Windows app has an update key of its own. Keep it just as safe. Its public half goes into `pubkey` in [`tauri.conf.json`](desktop/tauri.conf.json), the private one into the secrets `UPDATE_KEY` and `UPDATE_KEY_PASS`.

   ```sh
   cd desktop && npx tauri signer generate -w update.key
   ```

2. On GitHub, run the **Release** workflow. It builds both apps from this source, signs a [proof of origin](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds) for each file, and makes a draft release.
3. Download the files from the draft, check and try them, then publish it.
4. Put `NoidSafe_<version>_x64-setup.exe.sig` from the draft beside the Windows app. `node scripts/release.mjs owner/repository windows=NoidSafe_<version>_x64-setup.exe android=NoidSafe_<version>.apk` records the fingerprints of exactly these files. Do not rename them. Commit and push `downloads.js`. The website offers them at once.

Installed apps look at `latest.json` in the newest release, so every release needs both apps, the `.sig` file and `latest.json`. The workflow makes them.

Anybody can check that a file was built by that workflow, from the `main` branch, and never changed. The name of the file tells the version.

```sh
gh attestation verify NoidSafe_<version>.apk --repo black3n3dking/NoidSafe \
  --signer-workflow black3n3dking/NoidSafe/.github/workflows/release.yml --source-ref refs/heads/main
```

## Test

```sh
cd app && npm test
```

Without the programs from `core`, the tests that need real proofs are skipped. GitHub runs all of them on every push.

The rules in JavaScript must match `test/vectors.json`, which was produced by Parano1d's official Rust code at commit `6a483f5`. The wallet tests run complete safes, with every member, on a private stand-in network that verifies every real proof with the official code. The attack tests act as a thief with a stolen key.

## How it works

The rules are in [`app/public/js/safe.js`](app/public/js/safe.js): one contract for the safe and one small contract per guardian, chained.

- Up to the limit, money goes anywhere without approval. Network fees count toward the limit.
- Above the limit, money can only go to the first guardian's contract, then the next, then to the person the safe is for.
- The next reset height is stored in the slot number of the change, four blocks per slot. A signed payment therefore stays valid for about ten minutes, and a safe can run for 50 years.
- After the end date, the person chosen for it collects what is left.

The app works out every contract address and result itself and compares them with the network's answers before anything is signed. The recipient, amount and fee are read back from the finished transaction and compared with what you asked for. The current block is checked against the clock, or against your own node.

**Reaching the blockchain** ([`platform.js`](app/public/js/platform.js)).

| | First | When that does not answer | In Settings, Network |
| --- | --- | --- | --- |
| Website | The server it came from | “Offline”, with what was last seen | No choice |
| Windows | Our server until the built-in node has caught up, then the node | The other of the two, and public nodes. Our server also fills gaps in the history of a safe | Only the built-in node, or a NoidSafe server of your own |
| Android | Our server | Public nodes, or your own node. Signing then happens on the phone alone | Public nodes, a node of your own, or a NoidSafe server of your own |

Whichever of them answers can only show something wrong or nothing. It never gets a key, and the checks above are the same.

**Several wallets on one device** ([`store.js`](app/public/js/store.js)). One wallet is in use. The others are kept as they are, each with its own safes and contacts, and its key encrypted with its own password. A change of wallets is written down before it starts, so a closed window cannot lose one.

**The list of safes** ([`lists.js`](app/public/js/lists.js)) is encrypted on the device with a key made from the recovery phrase, and stored in a place that only those words can name. To tell the others in a safe about it, the app seals its code with their public key, which they have signed with their own wallet. The server ([`app/lists.js`](app/lists.js)) only passes sealed boxes on.

A safe's address changes with every payment. If every record is lost, the Windows app finds it again from its rules and the blockchain. To make that possible, NoidSafe rounds each payment's use of the limit to 0.01 NOID through the network fee, and keeps the change near the slot of the next reset ([`find.js`](app/public/js/find.js)).

## Limits to know about

- A safe cannot be edited, cancelled or closed early, and a stolen key cannot be replaced.
- Every guardian must approve. If one never answers, that money stays locked until the end date.
- Each new deposit has its own limit.
- Contracts can only hold NOID. Other tokens stay in the wallet, without limits.
- Safes that allow more than 20,000 NOID per period cannot be found again from the blockchain, so keep a backup file of them (Wallet settings).
- Time is counted in blocks of about 30 seconds, so dates are estimates.

## Versions

Every commit raises the version by one: 2.2.1, 2.2.2, … 2.2.9, 2.3.0, … 2.9.9, 3.0.0. After cloning, switch this on with `git config core.hooksPath .githooks`. See [CHANGELOG.md](CHANGELOG.md).

## License

| You want to…                                             | You may                                                                                                                                                                      |
| --- | --- |
| Read, study, change or use NoidSafe without earning money | Yes, for free, under the [PolyForm Noncommercial License 1.0.0](LICENSE)                                                                                                      |
| Use it in a business or a paid product                   | Yes, for free, if people can see “Uses NoidSafe” with a link to noidsafe.com. See [commercial use](LICENSE-COMMERCIAL.md)                                                     |
| Use it in a business without that credit                 | Write to info@noidsafe.com                                                                                                                                                   |

The source is open for everybody to read and check. Because of the condition for commercial use, the exact term is “source available”, not “open source”. Versions up to 2.2.4 were published under the Apache License 2.0 and stay available under it. The Parano1d code and node inside NoidSafe remain under Apache 2.0, see [NOTICE](NOTICE).

NoidSafe is not connected to Safe or to the Parano1d project. Questions: info@noidsafe.com
