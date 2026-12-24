<p align="center"><img src="brand/noidsafe-logo.svg" width="96" alt=""></p>
<h1 align="center">NoidSafe</h1>
<p align="center">Look after them, even when you're gone.</p>

NoidSafe is a family safe on the [Parano1d](https://parano1d.org) blockchain. You put NOID aside for someone you love. They can take out a little at a time, for as many years as you choose. If life needs more, the guardians you chose can approve a larger amount, or you decide that nobody can. Once a safe exists, nobody can change its rules.

> **Status:** early software on a young network, with no outside audit yet. Only put in what you can afford to lose. See [SECURITY.md](SECURITY.md).

## Features

- **Automatic limit** per day, week, 30 days or year, enforced by the blockchain.
- **Guardians** who approve larger amounts, one after another.
- **Its own wallet** with 24 recovery words. The same key opens in the official Parano1d wallet.
- **24 words bring back everything**: the wallet, the accounts and, with a NoidSafe server, the whole list of safes. A Windows app that is not connected to a server keeps the list in a safes file instead. The reminder to write them down goes away after you have typed some of them from paper, not after a click.
- **Shared by itself.** With a server, a new safe shows up in the NoidSafe of everybody it names, once they open it.
- **Independent.** The Windows app has a full Parano1d node inside and works without NoidSafe's servers.
- **Practice money**, so anyone can try it first.

## Repository

| Folder | Contents |
|---|---|
| [`app`](app) | Web app, its server, and the tests. No runtime dependencies |
| [`core`](core) | Keys, transactions and signing, in Rust. Also compiled to WebAssembly |
| [`desktop`](desktop) | Windows app (Tauri) with the built-in node |
| [`android`](android) | Android app around the same web app |
| [`contracts`](contracts) | Source of the guardian contract |
| [`hosting`](hosting) | Docker setup, an optional Cloudflare Worker, and a check that a live site matches this source |
| [`scripts`](scripts) | Version numbering |

## Quick start

Needs Node.js 22 or newer and [Rust](https://rustup.rs).

```sh
cd core && cargo build --release --bins
cd ../app && npm start
```

Open http://127.0.0.1:4747 and choose practice money. For the real network, run a Parano1d node on `127.0.0.1:9601`, or set `NOID_RPC` to a comma-separated list of nodes. Public nodes work, but keep no safe history and list no tokens. The encrypted lists go to `app/data`; choose another folder with `NOIDSAFE_DATA`, or `none` to keep none.

## Build

**Windows.** Download the official node release first; the script checks its SHA-256.

```sh
cd desktop
npm install
./get-node.sh <parano1d-core-…-windows-x86_64.zip>
./build.sh
```

**Android.** Needs the Android SDK and JDK 17. Set `KEYSTORE`, `KEY_ALIAS` and `KEYSTORE_PASS` to sign it.

```sh
cd android && ./build.sh https://your-server
```

**WebAssembly core.** `./core/build-wasm.sh` rebuilds `app/public/core.wasm`.

**Hosting.** Put the official Linux node in `hosting/node/`, then `DOMAIN=safe.example.org docker compose -f hosting/compose.yml up -d`. Run `node hosting/verify-site.mjs https://safe.example.org` regularly from another computer. Behind Cloudflare, set `TRUSTED_PROXIES` as described in the [`Caddyfile`](hosting/Caddyfile). The encrypted lists can live on Cloudflare instead of on that server, see [`wrangler.toml`](hosting/cloudflare/wrangler.toml).

## Release

The website links to the Windows and Android apps on the GitHub releases page, and lets people check their download against the fingerprint in [`downloads.js`](app/public/js/downloads.js).

1. Switch on [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) in the repository settings, so a published file can never be replaced.
2. Build both apps. Android needs your own signing key; keep it offline, because losing it means no more updates.
3. `node scripts/release.mjs owner/repository windows=setup.exe android=NoidSafe.apk` records the fingerprints.
4. Create a draft release with the tag it prints, attach exactly these files, and publish it. Then commit `downloads.js` and update the website.

Anybody can also check a download with GitHub's own tool: `gh release verify-asset v2.2.1 setup.exe --repo owner/repository`.

## Test

```sh
cd app && npm test
```

The rules in JavaScript must match `test/vectors.json`, which was produced by Parano1d's official Rust code at commit `6a483f5`. The wallet tests run whole families on a private stand-in network that verifies every real proof with the official code. The attack tests act as a thief with a stolen key.

## How it works

The rules are in [`app/public/js/safe.js`](app/public/js/safe.js): one contract for the safe and one small contract per guardian, chained.

- Up to the limit, money goes anywhere without approval. Network fees count toward the limit.
- Above the limit, money can only go to the first guardian's contract, then the next, then to the person the safe is for.
- The next reset height is stored in the slot number of the change, four blocks per slot. A signed payment therefore stays valid for about ten minutes, and a safe can run for 50 years.
- After the end date, the person chosen for it collects what is left.

The app works out every contract address and result itself and compares them with the network's answers before anything is signed. The recipient, amount and fee are read back from the finished transaction and compared with what you asked for. The current block is checked against the clock, or against your own node.

**The list of safes** ([`lists.js`](app/public/js/lists.js)) is encrypted on the device with a key made from the 24 words, and stored in a place that only those words can name. To tell the others in a safe about it, the app seals its code with their public key, which they have signed with their own wallet. The server ([`app/lists.js`](app/lists.js)) only passes sealed boxes on.

A safe's address changes with every payment. If every record is lost, the Windows app finds it again from its rules and the blockchain. To make that possible, NoidSafe rounds each payment's use of the limit to 0.01 NOID through the network fee, and keeps the change near the slot of the next reset ([`find.js`](app/public/js/find.js)).

## Limits to know about

- A safe cannot be edited, cancelled or closed early, and a stolen key cannot be replaced.
- Every guardian must approve. If one never answers, that money stays locked until the end date.
- Each new deposit has its own limit.
- Contracts can only hold NOID. Other tokens stay in the wallet, without limits.
- Safes that allow more than 20,000 NOID per period cannot be found again from the blockchain, so keep a safes file of them (Wallet settings).
- Time is counted in blocks of about 30 seconds, so dates are estimates.

## Versions

Every commit raises the version by one: 2.2.1, 2.2.2, … 2.2.9, 2.3.0, … 2.9.9, 3.0.0. After cloning, switch this on with `git config core.hooksPath .githooks`. See [CHANGELOG.md](CHANGELOG.md).

## License

[Apache License 2.0](LICENSE). The Parano1d code and node inside NoidSafe are also Apache 2.0, see [NOTICE](NOTICE).

NoidSafe is not connected to Safe or to the Parano1d project. Questions: info@noidsafe.com
