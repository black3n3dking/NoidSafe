# NoidSafe security

Found a problem? Write to info@noidsafe.com and allow time for a fix before telling others. Never send recovery words.

**So far only the latest AI models have audited NoidSafe.** Everything below comes from those reviews and the project's own tests. Until independent experts have audited it as well, only put in what you can afford to lose.

## In short

| | |
| --- | --- |
| Your key | Stays on your device, encrypted |
| Rules of a safe | On the blockchain. Nobody can change them, also not us |
| Our server | Cannot move money or open your list of safes |
| Stolen wallet | Costs that wallet, and up to the limit of its safes each period |
| Largest amounts | Use the desktop app |

## If one account is hacked

Safes share nothing. Each one is its own contract, with an address made from its own rules, and nobody can administer or upgrade it.

| Somebody gets…                                  | They can take                                                                                                                                                                                                                                                        | They cannot                                                                                           |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| One person's recovery phrase or unlocked wallet | That wallet, and up to the limit from safes that are for that person (money sent to a safe without the app's Receive has a limit of its own). From the end date also what is left, if that person was chosen to get it                                                                            | Touch any other safe, or raise the limit                                                              |
| One guardian's key                              | Nothing by itself. It can approve a waiting request, but the money still only moves on to the next guardian or to the person the safe is for                                                                                                                         | Pay themselves                                                                                        |
| The person's key **and every guardian's key**   | The whole safe                                                                                                                                                                                                                                                       | Touch any other safe                                                                                  |
| The NoidSafe server                             | No money for itself. It can refuse to work, show a wrong balance or history, and see which addresses and safes are asked about. If it lies without a break for more than three hours, or says that a payment arrived which it holds back, somebody may send it again | Sign, change a payment, move the dates of a safe by more than a few days (the older the app, the more: about 20 days after 5 years without an update), open a list, or learn a key |
| A copy of the stored lists                      | No money. It shows which addresses use NoidSafe, because the card of an address holds that address, how many sealed notes wait for each, and when they came                                                                                                          | Open a list or a note, or see a name, a safe or an amount                                             |
| **The code on the website**                     | Wallets that are used on the website while the altered code is live                                                                                                                                                                                                  | Reach the Windows and Android apps, which carry their own code                                        |
| A safe code                                     | Nothing. It shows a safe's rules and balance                                                                                                                                                                                                                         | Move money                                                                                            |
| A backup file                                   | Nothing. It is encrypted, and only the recovery phrase opens it                                                                                                                                                                                                      | Move money                                                                                            |

## Compared with Safe (formerly Gnosis Safe)

|                                    | Safe                                                    | NoidSafe                                                                 |
| ---------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------ |
| In use since                       | 2018, with very large sums                              | 2026, almost no real use                                                 |
| Outside audits                     | Many, plus formal verification and a bug bounty         | **Only by the latest AI models so far**                                  |
| Contract code                      | Shared by all safes, extendable with modules and guards | Separate rules in each safe, at most 16 steps, nothing to add or replace |
| Changing owners after a stolen key | Yes                                                     | **No. The rules are fixed for good**                                     |
| Approvals                          | Any number out of the owners                            | Every guardian, one after another                                        |
| Spending limit                     | Optional module                                         | Built into every safe                                                    |
| Keys on a separate hardware device | Yes                                                     | **Not possible yet on Parano1d**                                         |

Safe's contracts were not what failed in the Bybit theft of February 2025. Attackers changed the code of its website, so people approved something other than what they saw. That is why NoidSafe's strongest form is the Windows app: its code is on your computer, and it reads the blockchain through its own node.

## What protects a payment

1. The app works out the transaction itself, reads recipient, amount and fee back from the finished bytes, and refuses any difference from what was asked.
2. It checks what the network says about a safe against its own copy of the rules.
3. The current block must fit the device's clock, or the built-in node of the desktop app. This holds for our server, public nodes and a node of your own alike. The end and the next reset of a safe are block numbers, so this keeps them honest.
4. Blocks move on while you read, so a payment is worked out again when you press Send. It is only signed if recipient and amount are the same and the fee is not higher.
5. A signed payment is written down before it leaves. If the server says it failed, the next attempt uses one of the same coins, so the network can only ever accept one of them. Token transfers do the same. Nobody has to wait: the app looks whether the first one arrived or is on its way, and says so. If it cannot know, because those coins are gone and the network knows nothing of the payment, the last page before sending says that both may be paid, and the person decides. A safe with several deposits offers the same deposit first, and shows the same warning before it pays from another one while a payment is open. What a payment left in the safe is proof that it went through. The same happens if two of your devices pay at the same moment. After that the first payment is no longer valid. The attempt is still remembered for a month, and the app warns before the next payment if its coins turn out to be spent.
6. The server that helps with the heavy step receives a masked job. Its answer is limited in size and verified with Parano1d's official code before anything is sent.

The key is encrypted with your password (AES-256-GCM, with a key from Argon2id: 64 MiB of memory, 2 passes, above what OWASP recommends) and never leaves the device. Wallets from before version 2.5.0 used PBKDF2-SHA256 with 600,000 rounds. They get the new lock the next time they are unlocked, and it replaces the old one only after it was opened once. Everybody chooses their own password, from four characters on. None is refused because it is easy to guess. After five wrong ones in a row there is a pause that grows to five minutes. That stops somebody who holds the device, but not somebody who has copied its files: they can try four digits in about an hour. So for larger amounts use three or four random words, or a passkey. Locking also ends whatever the wallet was working on, and clears the key from memory, as far as the browser and the system allow. Copies they made themselves cannot be wiped for certain. The wallet locks after ten quiet minutes, or the time you choose from one minute to an hour, also when the device slept meanwhile. Windows and Android keep the recovery phrase out of screenshots.

**Passkeys.** On devices where passkeys can hold a secret (WebAuthn PRF), a new wallet is made from one: the wallet key is derived from that secret with HKDF-SHA256. What follows from that:

- Whoever can use the passkey can open the wallet. With Apple or Google sync, that is whoever controls that account and can unlock one of its devices.
- The passkey belongs to `app.noidsafe.com` and answers no other website. Code on that page could still ask for it, but only while you confirm it with your fingerprint, face or PIN.
- Without the passkey only the recovery phrase opens the wallet. It is an ordinary phrase, can be shown at any time in Settings, and the app keeps reminding you until you have confirmed it.
- Some devices promise the secret and do not give it. So the passkey has to answer a second time before a wallet is made. Otherwise the app asks for a password.
- A wallet that is imported can be locked with a passkey instead of a password. That passkey only unlocks it on that device, and only the recovery phrase opens the wallet elsewhere.
- A computer can also ask the passkey on a phone, by a code and Bluetooth. The wallet key is then kept on that computer, locked with a password.
- The Windows app asks Windows itself, and only ever for passkeys of `app.noidsafe.com`. The Mac app has no passkeys yet and uses a password.

**An address of its own.** The wallet is on app.noidsafe.com. Browsers keep it apart from noidsafe.com, which is a single page about NoidSafe, so a fault there cannot reach a wallet.

**Several wallets on one device.** Each has its own password or passkey, and only one is in use. The keys of the others stay encrypted. Their safes and contacts are stored on the device like those of the wallet in use, and are shown once that wallet is chosen. Whoever can use the device can see the first and last characters of each wallet's address, can choose a locked wallet and then see its safes, and can remove a wallet. So a recovery phrase that is written down matters as much as before.

**The Android app** carries all its code. Its web view loads pages only from inside the app, accepts only https, and opens every other link in the phone's browser. Other apps cannot draw over it, and the phone's backup leaves it out. For questions to nodes there is one small bridge to the phone's own network code. It only passes on text, does not follow redirects, stops after 8 MB, and cannot reach a key. The larger of the two Android apps has a node inside, which sleeps until no other server answers or you switch it on. It is a program of its own that answers only on the phone itself. Other apps on the phone could use it like any node, or stop it, and the same holds for programs on a computer. It has no key to give away, and the app checks its answers like those of any other node. To find other nodes it looks up their names at Cloudflare.

## Payments without internet

- **Never by itself.** Without a connection, the review says that you are offline. Nothing is signed before you press Sign.
- **They are a promise until a block has them.** The receiver's device checks the signature and the amount, but only the network knows whether the money is still there. A dishonest payer can spend it elsewhere first. The app says so on the screen, and never adds such a payment to the balance.
- A signed payment fits only the current stretch of 144 blocks, so it is worthless after 72 minutes at most.
- A receiver who is offline cannot always tell how long a payment is good for. The app then says that it has not been checked. It is not money before the network has it.
- A request can contain false network data. Then the payment is invalid and no money moves. The payer's device compares the block number with its clock and with what it saw last, and shows the fee before signing.
- The payer's own device does not use the same coins again until the payment is settled or over.
- A signed payment that waits on the device is sent as soon as NoidSafe is open and online, also while the wallet is locked. That needs no key.
- The payment, as a moving code or a file, holds no key. Whoever gets it can only send that one payment, to the person it names.
- The camera is used only while a code is being scanned. The pictures never leave the device.

## Swaps

- **The limits are signed.** Each swap names what you give, the least you get, the highest network fee and the last block, at most ten blocks away. The network keeps to all of them, or nothing is swapped. The result can only go to the wallet that signed.
- **The price comes from a block explorer.** If it showed a price that is too good, the swap would not happen. If it showed one that is too bad, you would be asked to accept too little. So compare what you get with its value elsewhere before a large swap.
- The least you get is 2% below the price at that moment. Somebody who sees your swap coming can use that room. In a small pool, swap small amounts.
- From one token to another there are two swaps. Between them you hold NOID, and the app must stay open.
- Anybody can make a token with any name. Compare its code. Tokens on the launchpad are new, and can lose all their value.
- NoidSafe takes no part of a swap. The 0.3% stay in the pool.

## What protects your privacy

- **Your list of safes, accounts and contacts** is encrypted on your device (AES-256-GCM) with a key made from your recovery phrase, before it is stored online. The server keeps it under the hash of a second secret, also made from the words, so nobody who copies the storage can look up whose it is. Switching this off in Settings deletes the online copy. Do that on each of your devices, because another one that still keeps the list online puts it back.
- **Telling others about a safe.** Your app seals the safe's code for each person it names (X25519, AES-256-GCM). Their public key is on a card, signed by their own wallet in a form that no payment has. Your app checks it, so neither the server nor a stranger can put a different key in its place. A new safe is only added after the person has agreed, and a note cannot change a safe that is already there. Anybody who knows an address can ask whether it has a card, and so whether it uses NoidSafe.
- **What a server can still see:** the internet address of a visitor, the wallet addresses the app asks the blockchain about, the rules of the safes in your list (for whom, how much, until when, which guardians), and how often. When a wallet is imported, or you choose “Find accounts”, the app asks about at least twenty of its next addresses together, so the server can tell that they belong together, even the unused ones. With browser notifications switched on, the app asks about each safe once a minute, also from a background tab. While you use it, it could also connect your list with your addresses, though it cannot open the list. When a page is loaded again, the server also sees which page it is, and for a safe the last eight characters of its address. Our code writes no log of any of this. The website runs on Cloudflare, which handles all its traffic and could see the same. It passes the questions about the blockchain on, without your internet address, to two public nodes that others run (`rpc1` and `rpc2.no1dwallet.tech`). We cannot promise what Cloudflare or they record. It also asks CoinGecko for the price, which says nothing about you (when CoinGecko refuses the server, your browser asks it directly, and it sees your internet address but nothing about your wallet), and `tradedata.parano1d.org` for the name and picture of a token you hold, without saying who asks. The public nodes list no tokens, so for your tokens and their prices it asks `noidexplorer.org` about your address, again without your internet address. A picture counts only if it has the hash that the explorer names. When you send a token, the app looks up on the blockchain which of the named balances are really there, and builds the transfer itself. A wrong answer can hide a token or show a wrong value, but cannot move one. For Home and Transactions it asks the same website which transactions brought your money and tokens. The app shows that answer, but nothing is ever paid because of it. App downloads and updates pass through our server too, from GitHub.
- **The apps can do without our server,** and then others see your internet address instead. The desktop app with a node asks the two public nodes, CoinGecko and the token-name site directly whenever its own node or our server is not ready or is slow. Even when its own node is ready, it also asks our server for the history of your safes, because a computer that was switched off has gaps. With “Only my built-in node” it asks nobody else, except CoinGecko for the price. The Android apps and Mac Lite ask our server first. It asks those same places directly, including `noidexplorer.org` for your tokens and what you received, when our server is slow, busy or gone, or when you choose “Public Parano1d nodes”. With a node on another computer, that node takes the place of the public ones, and the explorer is not asked. With “My own node” in the larger Android app, the phone's own node answers everything but the price. It connects to other Parano1d nodes, so they see your internet address, but your balance is looked up on the phone, so they do not learn your addresses that way.
- **The Windows and Android apps look for updates on GitHub** twice a day, so GitHub sees your internet address and that you use NoidSafe. The Mac apps ask our server instead, and only open the download page. The file itself comes through our server, or straight from GitHub when our server does not answer or is not used. Settings, Updates switches this off, and it is off while an app uses only nodes. Nothing is installed before you press the button. An update must carry our signature: on Windows it is made with a separate update key and names the version, so an old version cannot be passed off as a new one. On Android it must be the signature of the installed app, which the phone itself checks again.
- **Links to the block explorer** open `noidexplorer.org`, an independent website. It sees your internet address and which transaction or address you looked at, but only when you follow the link. The link to the exchange in Help opens `safetrade.com`, also independent, and tells it nothing about your wallet.
- **Your currency** comes from the time zone of your device. The app works it out by itself, and sends it to nobody. Settings changes it.
- **One cookie.** app.noidsafe.com leaves `wallet=yes` for noidsafe.com while there is a wallet in this browser, so that the front page can offer “Continue to your wallet”. It holds no name and no address, but our server sees it with each request.
- **On your own device** the list is not encrypted, because the app shows it before you type your password, and also after you lock the wallet by hand. Lock the device itself.
- X25519 protects the note about a safe, never money. If it were broken one day, somebody who had kept such a note could read the rules of that safe.

## What we test

| Test                                                                                                                                                           | Result on 25 December 2026                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/test/attack.test.js`: random calls by a thief who has the person's key, judged by our rules and by Parano1d's official code                               | 63,000 calls. Never more than the limit, both agree. In one harmless case (collecting exactly nothing after the end) ours is stricter       |
| Same file: calls on money that waits for a guardian                                                                                                            | 7,200 calls. It only went forward to the person, or back at the end                                                                         |
| Same file: one changed bit in a real signed payment                                                                                                            | 1,000 of 1,000 refused                                                                                                                      |
| Same file: a stolen account against another safe, another role, a repeated payment                                                                             | All refused                                                                                                                                 |
| `app/test/liar.test.js`: a server that lies about blocks, keeps or hides payments of a wallet or a safe, loses answers, raises fees or sends oversized answers | Nothing was paid twice without a warning first                                                                                                                      |
| `app/test/lists.test.js`: the online list, two devices, a lost server, deletion                                                                                | All pass                                                                                                                                    |
| `app/test/lists-attacks.test.js`: copied storage, false cards, a payment used as a card, floods of notes                                                       | All refused                                                                                                                                 |
| `app/test/wallet.test.js`: payments without internet that are damaged, late, meant for somebody else, or whose money was spent elsewhere | None was counted as money |
| `app/test/wallet.test.js`: real proofs, a dishonest prover, lost records, words, expired payments                                                              | All pass                                                                                                                                    |
| `app/test/protect.test.js`: backups, passwords, server headers and limits                                                                                      | All pass                                                                                                                                    |
| `app/test/cloudflare.test.js`: the Cloudflare Worker, foreign websites, limits, private methods                                                                | All refused                                                                                                                                 |
| `app/test/backup.test.js`: our server busy, silent or gone in the Android app | Nodes take over, and an honest refusal is never asked twice |
| `app/test/wallets.test.js`: several wallets on one device, with the window closed after every single step of a change | No wallet lost, nothing mixed |
| `app/test/keep.test.js`: several payments into one safe, invented counters, specks from strangers, decoys for the search | The money stays visible, and the search finds all of it |
| `app/test/turns.test.js`: somebody who always takes as much as they can from a safe that is filled bit by bit, 40 random lives | Never more than one limit ahead of the plan |
| `app/test/moving.test.js`: a payment as moving codes, with missed, broken and foreign ones in between | Arrives whole, or not at all |
| Known holes in all third-party packages (OSV database)                                                                                                         | None. Four are no longer maintained: `bincode`, which comes with Parano1d's code, and three `zbus`/`zvariant` packages that only Linux uses |

Run them with `cd app && npm test`.

## What we know is not solved

- **A stolen key cannot be replaced.** The thief keeps getting the limit until the safe ends. A lost key without the recovery phrase means nobody can use the limit until the end.
- **A thief can also be a nuisance.** With the person's key they can push most of a guarded safe into a request. The money stays locked until every guardian approves or the end date comes. Guardians should call the person first; the app says so.
- **Safes made before version 2.4.1 have two weak spots,** and nobody can change a safe afterwards. A thief with the person's key can move the next reset beyond the end date, which freezes the limit. And once the limit is used up completely, guardians cannot approve more before it resets, so the app keeps 0.03 NOID back in these safes. Nothing can be stolen this way, and the person chosen for the end date still collects everything. In newer safes guardians can always approve, and a reset can be delayed by 30 days or one period at most, whichever is longer.
- **A server that hides a deposit** could make the app offer the same time to a second one. Both would then have their own limit in that time. Deposits made on the same device are remembered, so this only concerns those of others.
- **Requests cost fees.** A thief with the person's key can move money to the guardians in many steps, and each one costs a network fee of up to 0.1 NOID. Every step has to move more than the limit, so there cannot be many.
- **The limit counts for each payment into a safe.** Somebody who adds money to a safe later adds a second limit with it.
- **The highest network fee is fixed** at 0.1 NOID when a safe is made. If the network ever asked for more, the safe could not be used until fees fall again.
- **A computer with a virus is not safe** while the wallet is unlocked, as with every wallet without separate hardware.
- **The website can only be as honest as its server,** and whoever controls our GitHub or Cloudflare account controls the website. `hosting/verify-site.mjs` compares the live site with this source. Use the Windows app for larger amounts, or the Android app, which carries its own code too.
- **Strangers can send you false notes.** Anybody who knows your address can fill your inbox, which delays real invitations. The app throws false notes away, senders try again, and a safe code always works.
- **The online list depends on a server.** If ours is gone, the list is still on your devices, and any of them fills a new server again. Whoever wants a copy of their own can save a backup file.
- **The Windows installer is not signed** with a publisher certificate yet, so Windows shows a warning. The Mac apps have no certificate from Apple either, so macOS blocks them until you allow them. A workflow on GitHub builds and publishes them after every push, with a signed proof of origin, and without any key of ours. They never replace themselves: a new version is a new download. The Android app is signed with our own key, so a phone only accepts updates made with the same one. The signing keys for updates and for Android are kept offline, and may also be stored as secrets on GitHub, where only the release workflow on `main` can use them. So whoever takes over our GitHub account could send out a false update. Check the download on the website under “Get the app”, and for larger amounts compare its SHA-256 with `app/public/js/downloads.js` in the public source as well, or check its signed proof of origin (see [Releasing](docs/RELEASING.md)). A website that was tampered with could show a false one.
- Parano1d itself is young. A fault in the network would affect every safe on it.

## Before large sums

1. An independent audit of the contract, the signing code and the apps.
2. A public bug bounty.
3. A publisher certificate for Windows.
4. Replaceable keys and separate signing devices, as soon as Parano1d allows them.
