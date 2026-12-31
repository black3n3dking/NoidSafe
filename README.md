<p align="center"><img src="brand/noidsafe-logo.svg" width="96" alt=""></p>
<h1 align="center">NoidSafe</h1>
<p align="center">Let the blockchain keep you on budget.</p>
<p align="center">
  <a href="https://noidsafe.com">Website</a> ·
  <a href="https://app.noidsafe.com">Open the wallet</a> ·
  <a href="https://github.com/black3n3dking/NoidSafe/releases/latest">Download</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CHANGELOG.md">Changes</a>
</p>

A timelock safe with periodic releases like a salary makes a lot of sense, especially for long term holders who do not want to sell everything at once.

For NOID on the [Parano1d](https://parano1d.org) blockchain. Nobody can change the rules.

<p align="center"><img src="brand/screens.png" width="760" alt="A wallet with its safes, a safe that was just created, and its balance and spending limit"></p>

```mermaid
flowchart LR
  You -->|money + rules| Safe
  Safe -->|within the limit| Recipient
  Safe -->|above the limit| Guardians -->|all approve| Recipient
  Safe -->|end date| Rest[Remaining funds]
```

> **Early software.** So far only the latest AI models have audited it. Only put in what you can afford to lose. See [SECURITY.md](SECURITY.md).

## Features

| | |
| --- | --- |
| **Spending limits** | Per day, week, month or year |
| **Savings goal** | Start a safe with nothing or a part, and add money until the goal is reached |
| **Guardians** | Approve larger amounts |
| **Built-in wallet** | Made with a passkey or a password. 24 words, also open the official wallet |
| **Several accounts** | Add more for free, all with the same recovery phrase |
| **Guest and demo** | Look around without a wallet |
| **Your currency** | Balances in the money of your country, 151 to choose from, with the NOID below |
| **Tokens** | See and send Parano1d tokens from the wallet |
| **Swap** | NOID and every token on the DEX or the launchpad. You see the least you get, and we take no fee |
| **Encrypted sync** | Your safes on every device |
| **Opens offline** | With your last known balances |
| **Pay without internet** | Scan each other's QR code, on phones or computers. [How](#pay-without-internet) |
| **Own node** | In the Windows app, and in the larger Mac and Android apps |

## Pay without internet

From your wallet, on the web or in the app:

1. They open **Receive**.
2. You tap **Scan**, scan their code, and sign.
3. They tap **Scan** and scan your code.
4. One of you goes online within about an hour. Once confirmed, it is final.

Until then it is a promise, not money. See [SECURITY.md](SECURITY.md#payments-without-internet).

## Get NoidSafe

| | |
| --- | --- |
| Web | [app.noidsafe.com](https://app.noidsafe.com) |
| Windows 10 and 11 | [Latest release](https://github.com/black3n3dking/NoidSafe/releases/latest) |
| macOS 11 and newer | [app.noidsafe.com/get](https://app.noidsafe.com/get): Mac Lite, or Mac with its own node, each for Apple and Intel chips |
| Android 9 and newer | [Latest release](https://github.com/black3n3dking/NoidSafe/releases/latest): NoidSafe Lite, `NoidSafe-Lite_<version>.apk` |
| Android with node | The same: `NoidSafe_<version>_node.apk`. Both apps fit on one phone, each with its own wallet |

Check a download on [app.noidsafe.com/get](https://app.noidsafe.com/get), or compare its SHA-256 with [`downloads.js`](app/public/js/downloads.js), or for a Mac with the notes of its [release](https://github.com/black3n3dking/NoidSafe/releases).

## Repository

| Folder                   | Contents                                                                                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| [`app`](app)             | Web app, its server, and the tests. No runtime dependencies                                          |
| [`core`](core)           | Keys, transactions and signing, in Rust. Also compiled to WebAssembly                                |
| [`desktop`](desktop)     | Windows app and two Mac apps (Tauri), with a built-in node or without one (Lite)                     |
| [`android`](android)     | Android app: the same code packed inside, and its own way to the nodes                               |
| [`contracts`](contracts) | Source of the guardian contract                                                                      |
| [`hosting`](hosting)     | The website as a Cloudflare Worker, a Docker setup, and a check that a live site matches this source |
| [`docs`](docs)           | Hosting, releasing, and how it works                                                                 |
| [`scripts`](scripts)     | Version numbering, and the fingerprints of released apps                                             |

## Run it locally

Requires Node.js 22 or newer and [Rust](https://rustup.rs).

```sh
cd core && cargo build --release --bins
cd ../app && npm start
```

Open the address it prints, choose **Continue as guest**, then **Try the demo**.

| Variable | Meaning |
| --- | --- |
| `NOID_RPC` | Comma-separated list of Parano1d nodes. By default, a node on the same computer. Public nodes work, but keep no history of safes and list no tokens |
| `NOIDSAFE_EXPLORER_URL` | Block explorer that is asked which tokens an address holds, what it received and what tokens trade at. `https://noidexplorer.org/api/v1` by default. Empty asks none |
| `NOIDSAFE_DATA` | Folder for the encrypted lists, `app/data` by default. `none` keeps none |

## Build the apps

**Windows.** Requires Rust, Node.js and the official Parano1d node release, whose SHA-256 the script checks.

```sh
cd desktop
npm install
./get-node.sh <parano1d-core-…-windows-x86_64.zip>
SERVER=https://your-server ./build.sh
```

**Mac.** On a Mac, see [Releasing](docs/RELEASING.md#for-a-mac). GitHub builds and publishes both Mac apps after every push.

**Android.** Requires the Android SDK, JDK 17 and the node, which `android/node/build.sh` builds from Parano1d's official source. That script lists what it needs. Set `KEYSTORE`, `KEY_ALIAS` and `KEYSTORE_PASS` to sign the app.

```sh
cd android && ./build.sh https://your-server
```

**WebAssembly core.** `./core/build-wasm.sh` rebuilds `app/public/core.wasm`. The finished file is part of the repository, and the workflows do not rebuild it.

## Test

```sh
cd app && npm test
```

Tests that need real proofs are skipped when the programs from `core` have not been built. GitHub runs all of them on every push. The rules in JavaScript are checked against `test/vectors.json`, which was produced by Parano1d's official Rust code, version 2.1.0.

## Documentation

- [How it works](docs/HOW-IT-WORKS.md): contracts, connections, sync and payments without internet
- [Hosting](docs/HOSTING.md): on Cloudflare or on a server
- [Releasing](docs/RELEASING.md): signing, publishing and verifying the apps
- [Security](SECURITY.md): what is protected, what is not, and how to report a problem

## Limits to know about

- A safe cannot be edited, cancelled or closed early.
- Every guardian must approve. If one never answers, that money waits for the end date.
- Money added with Receive follows what is there, so the limit stays the same. Money sent to a safe's first address in any other way has a limit of its own.
- Safes hold NOID only. Tokens and swaps stay in the wallet.
- A link such as `app.noidsafe.com/open#…` carries a safe, an encrypted backup or a payment request. Everything after the `#` stays on the device, but whoever sees the link sees what is in it.
- Above 20,000 NOID per period, keep a backup file: these safes cannot be found from the blockchain.
- Dates are estimates, counted in blocks of about 30 seconds.

## Contributing

Bug reports and pull requests are welcome. Report security problems privately, as described in [SECURITY.md](SECURITY.md).

Every commit raises the version by one: 2.2.9, 2.3.0, … 2.9.9, 3.0.0. The hook does this after `git config core.hooksPath .githooks`.

## License

| You want to…                                             | You may                                                                                                                                                                      |
| --- | --- |
| Read, study, change or use NoidSafe without earning money | Yes, for free, under the [PolyForm Noncommercial License 1.0.0](LICENSE)                                                                                                      |
| Use it in a business or a paid product                   | Yes, for free, if people can see “Uses NoidSafe” with a link to noidsafe.com. See [commercial use](LICENSE-COMMERCIAL.md)                                                     |
| Use it in a business without that credit                 | Contact info@noidsafe.com                                                                                                                                                  |

The source is open for everybody to read and check. Because of the condition for commercial use, the exact term is “source available”, not “open source”. Versions up to 2.2.4 were published under the Apache License 2.0 and stay available under it. The Parano1d code and node inside NoidSafe remain under Apache 2.0, see [NOTICE](NOTICE).

NoidSafe is not connected to Safe or to the Parano1d project. Questions: info@noidsafe.com
