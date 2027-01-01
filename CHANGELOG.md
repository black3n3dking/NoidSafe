# Changelog

## 3.0.4 (1 January 2027)

### Changed

- The website offers the 3.0.2 apps for Windows and Android.

## 3.0.3 (1 January 2027)

### Security

- `zbus` is updated to 5.19.3 (RUSTSEC-2026-0752). Only a Linux build would use it. The apps for Windows, Mac and Android do not contain it.

## 3.0.2 (1 January 2027)

### Added

- Inside a safe, a button at the top leads back to your wallet.

### Fixed

- A safe that has ended no longer says “Not synced”. Once its money was collected it is closed, and waits folded under “Ended safes”.
- Requests that were still open when a safe ended can be collected even if nothing else is left in it.

## 3.0.1 (31 December 2026)

### Changed

- The website offers the 3.0.0 apps for Windows and Android.

## 3.0.0 (31 December 2026)

### Added

- Add contact, right after a payment to a new address and next to every payment with one. Only the name is missing.
- Scan the QR code of somebody to add them to your address book. NoidSafe itself is in it from the start.

### Fixed

- Cancelling while the browser waits for a passkey no longer blocks the next try.
- A swap that nobody can tell about for a while is called unclear after about 15 minutes, not after more than an hour. It is cleared up once the block explorer answers again.
- A swap whose price ran away ends after about 6 minutes, and the money is free again.
- The wallet remembers the token balances that its own swaps left, so they can be swapped again at once.
- From one token to another: cancelling before the second swap tells you that you have the NOID, and offers to go on.

### Changed

- You choose the max slippage of a swap: 1%, 3%, 5% or 10%. Above it the swap cannot go on, and the network keeps to it as well. It starts at 1%.
- The list of tokens to swap starts with those that were traded much, and on many days, in the last 30 days. Each one shows how much that was.
- Swap starts with NOIDSAFE, the token of NoidSafe. Any other token is one tap away.
- An open app asks the server about three times less, and the server asks the network about seven times less. After an outage not all devices come back at the same moment.
- Swapping all NOID leaves 0.02 NOID behind, for the network fee of the way back.

## 2.9.9 (31 December 2026)

### Added

- Donate, at the top of the page: a payment to NoidSafe that is already filled in. You can change it, and you look at it before it is sent.

### Fixed

- The Windows and Mac apps with a node ask the server for tokens and their prices, because a node does not know them.

## 2.9.8 (31 December 2026)

### Added

- Swap, next to Send and Receive: NOID and every token on the DEX or the launchpad, in any direction.
- The review shows the least you get, the network fee, the pool's fee and how much you move the price. If the price falls below that least amount, nothing is swapped.
- From one token to another the app makes two swaps in a row. If the second one is not possible, you keep the NOID.
- Swaps are in the list of transactions. Scan finds a token by its code.

## 2.9.7 (31 December 2026)

### Fixed

- A payment or token transfer that broke off can be sent again at once. There is no waiting for hours any more.
- The app looks first whether the earlier one arrived or is on its way, and says so.
- If that cannot be known, the last page before sending says that both may be paid, and you decide.
- Paying without internet works after an attempt that broke off.

## 2.9.6 (30 December 2026)

### Changed

- The website offers the 2.9.5 apps for Windows and Android.
- Two packages with newly reported problems are updated. They are only used on Linux, so no published app contained them.

## 2.9.5 (30 December 2026)

### Changed

- Send and Create safe show the step in the ring of the logo, with one arc for each step.
- Send from a safe shows the NOID icon beside the amount, as in the wallet.

## 2.9.4 (30 December 2026)

### Fixed

- A payment from a safe that went through is recognised by what it left in the safe, also when a node has not caught up. Before, the next payment could be held up for three hours.
- A second try from a deposit that was just spent no longer holds up the safe for three hours.
- The history of a safe shows the payments made on this device, also where nodes keep no list of them. Payments from before this version are not added.
- A payment from a safe with several deposits that was signed but not finished no longer holds up the next one for three hours. The next payment uses the same deposit, so only one of the two can go through.

## 2.9.3 (29 December 2026)

### Changed

- The row of what NoidSafe is built alongside begins with Windows, Apple and Android, for which there are apps, and shows Docker.

## 2.9.2 (29 December 2026)

### Changed

- noidsafe.com shows what NoidSafe is built alongside on the first screen, below the button for the app.

## 2.9.1 (29 December 2026)

### Changed

- Send: what to send is chosen inside the Amount field. The list shows only what the account has.

## 2.9.0 (29 December 2026)

### Changed

- The website offers the 2.8.9 apps for Windows and Android.

## 2.8.9 (29 December 2026)

### Added

- Safes, backups, payment requests and addresses can also be sent as a link. It opens in the NoidSafe app, or in the browser of whoever has no app. Codes and files still work, and every field that takes a code takes a link too. A link that needs a wallet waits for a day while one is created, imported or unlocked, also when the app is closed meanwhile.

### Changed

- Without network nothing gives up any more. Buttons, links, tokens, account search and updates wait and go on by themselves. A payment that is already signed is only ever sent again as the same payment, so it cannot pay twice.

### Fixed

- A payment from a safe could, by rare chance, choose the place its money came from, and then failed before it was sent.

## 2.8.8 (29 December 2026)

### Fixed

- A busy network no longer replaces the wallet with an error. The last balances stay on the screen and NoidSafe keeps trying.
- The apps for Windows and macOS with a node inside ask the public nodes at a steady pace, and wait or use another one when a node has too much to do.

## 2.8.7 (29 December 2026)

### Changed

- The first sentence of noidsafe.com says that NoidSafe is for your assets, and that you can pay offline.

## 2.8.6 (29 December 2026)

### Changed

- noidsafe.com says in a few short lines what NoidSafe is: a wallet, a safe and payments without internet.
- The picture shown with shared links has the same message.

## 2.8.5 (29 December 2026)

### Changed

- The website offers the 2.8.4 apps for Windows and Android.

## 2.8.4 (29 December 2026)

### Changed

- Choose any password from four characters. After five wrong ones in a row there is a short pause.

## 2.8.3 (29 December 2026)

### Fixed

- Payments from a safe, and payments received without internet, failed when the app had to use the public nodes, because these no longer answer one of the questions the app asked. It does without that question now.
- A payment made without internet was called too old although the network would still have taken it.
- “Rate limit exceeded”: the app spreads its questions out and waits quietly instead of showing an error.
- Creating a safe, or sending, no longer starts over because a few minutes have passed or the network fee moved a little.
- When a VPN or firewall keeps a part of the app away, the loading picture no longer turns for ever. The page tries once more by itself and then says what is wrong.

### Added

- When a phone cannot sign without internet, it keeps the payment, and you send it with one tap once you are online.
- Settings, Appearance: Size.

### Changed

- Every screen keeps the same proportions on every phone, whatever its size and font settings.
- Slow phones and connections get more time, and the screen stays on while they sign.

## 2.8.2 (28 December 2026)

### Changed

- The website offers the 2.8.1 apps for Windows and Android.

## 2.8.1 (28 December 2026)

### Changed

- The row “Built alongside” shows the marks without the names.

## 2.8.0 (28 December 2026)

### Added

- The first page of the wallet shows what NoidSafe is built alongside, also in the apps.

### Changed

- Send, Receive and Scan are larger, and grow with the screen.

## 2.7.9 (28 December 2026)

### Changed

- Send, Receive and Scan are round on large screens too, as they are on a phone.

## 2.7.8 (28 December 2026)

### Added

- noidsafe.com shows the technology that NoidSafe is built alongside.

## 2.7.7 (28 December 2026)

### Added

- A safe can start with nothing, or with a part. Enter the full amount as the goal, and add money until it is reached.

### Changed

- Money added with Receive no longer raises what can be spent at a time. It lasts longer instead: every deposit starts where the one before it ends. Every device finds it, also a deposit from somebody else.
- Later deposits are in the list of transactions.

## 2.7.6 (28 December 2026)

### Added

- Every safe has Send and Receive right under its balance. Receive shows its address, and adds money from the wallet.

### Changed

- The website offers the 2.7.5 apps for Windows and Android.

## 2.7.5 (28 December 2026)

### Added

- Android with node: when neither our server nor a public node answers for a minute, the node on the phone starts by itself and takes over once it has caught up. It sleeps again as soon as one of them is back.
- The Lite apps say when no server answers, and where to get the app with its own node.

## 2.7.4 (28 December 2026)

### Added

- Home shows the account in use, also when there is only one. Tap it to see all accounts, and to add another one with the same recovery phrase.

### Changed

- A new account is refused after 20 empty ones, because a recovery phrase alone would not find it again.

## 2.7.3 (28 December 2026)

### Fixed

- Building the Mac apps is tried up to three times, because packing them sometimes fails on GitHub's Macs. The reason is shown on the page of the run.

## 2.7.2 (28 December 2026)

### Changed

- The value also comes first, and the NOID small below it, for the limit of a new or an added safe, for payment requests and for payments without internet. What you type or sign still shows the exact amount first.
- When GitHub has no Mac free, the Mac apps are tried again by themselves, up to six times within six hours.
- The README has pictures of the current app, and the documents describe the two Mac apps, currencies and opening without internet.

## 2.7.1 (28 December 2026)

### Fixed

- Settings, Network opens in the Windows app and in the Mac app with a node. In 2.7.0, which was never released, it did not.

## 2.7.0 (28 December 2026)

### Added

- Two apps for the Mac, each for Apple and Intel chips. NoidSafe Lite is small and uses our server, public nodes or a node whose address you enter. The other one has its own node inside. Both fit on one Mac, each with its own wallet.
- The Mac apps are published by themselves after every push, once all tests have passed and both apps have started on a real Mac. The download page always offers the newest ones.

### Changed

- The Mac app looks for new versions and opens the download page. It no longer replaces itself.

## 2.6.9 (28 December 2026)

### Changed

- The website, the help page and the README say who has audited NoidSafe so far: the latest AI models.

### Fixed

- The line above the page says “Offline” the moment the internet goes, also while an own node is starting.

## 2.6.8 (28 December 2026)

### Fixed

- Without internet the home page no longer says that some accounts could not be loaded. The line at the top says it already.

## 2.6.7 (28 December 2026)

### Changed

- Without internet NoidSafe opens as always, with the last known balances and one line that says how old they are. Before, a new wallet, another account or an own node that was still starting had to wait for a connection.
- With a slow connection the last known numbers appear after 3 seconds.
- A balance this device never saw is shown as “—”, not as zero.

### Fixed

- NoidSafe also reconnects by itself when the device has internet and only the server could not be reached.
- A connection that does not answer is given up after 20 seconds instead of 40.
- Android: after the recovery phrase was shown, screenshots stayed blocked while the next page was loading.

## 2.6.6 (28 December 2026)

### Changed

- Every field for an amount shows below it, in small, roughly what that is worth while you type. New are the spending limit, the maximum per transaction and payment requests.

## 2.6.5 (28 December 2026)

### Added

- The list of currencies has a search field. It finds a currency by its name, its code or a country, for example “Kenya” or “KES”.

## 2.6.4 (28 December 2026)

### Added

- Values are shown in the currency of your country from the start, for example Kenyan shillings. The time zone of the device says which, and nothing is sent.
- Settings, Appearance: 151 currencies to choose from. Where CoinGecko has no price, an exchange rate from the release is used, and its day is shown.

### Changed

- Long values are cut short, as in “KES 4.55M”, so that they fit on every screen. The exact amount stays below.

## 2.6.3 (27 December 2026)

### Added

- The Mac is in the list of apps for everybody.
- The front page knows whether this browser has a wallet, and then says “Continue to your wallet”.

### Changed

- Each button is on a page once. “Open wallet” at the top of the front page is gone, and so is “Add wallet” where the page itself offers it.
- “Create a new wallet” asks first when there is already a wallet, instead of opening it.
- A release cannot be prepared without its Mac files by mistake.

### Fixed

- “Create a new wallet” and “Import wallet” no longer open the demo after somebody has tried it.
- Dollar values also appear when the price website refuses our server, and with “Only my built-in node” in the desktop app.

## 2.6.2 (27 December 2026)

### Added

- Settings, Appearance: show values in dollars, euros and eight other currencies, or in NOID.
- The front page shows a safe as the app does, on a phone or in a window, with live dollar values.

### Changed

- Every screen says less at once. Help opens by topic, Privacy shows four lines that open, and rarely needed buttons are folded away.
- Safes, limits and transactions show their value first and the NOID below. What you type or sign still shows the exact amount first.
- Values can no longer be switched off. Whoever had done so sees NOID first.
- A field stays plain while you type in it.
- The demo safe has larger amounts.

## 2.6.1 (27 December 2026)

### Fixed

- The test of the Mac app no longer looks for a button that only the website has.

## 2.6.0 (27 December 2026)

### Added

- An imported wallet can be locked with a passkey instead of a password. Unlocking, sending and backing up then ask for your fingerprint, face or device PIN.
- Settings, Security: change from a password to a passkey.

## 2.5.9 (27 December 2026)

### Added

- Home shows what all accounts of your recovery phrase are worth together, in dollars, with the NOID and tokens below.
- A computer without passkeys can use the one on your phone, by scanning a code.
- Passkeys in the Windows app.

### Changed

- Balances show dollars first and the exact amount below. Payments still show the exact amount first.
- The first page of the wallet is only the way in. What NoidSafe is stands on noidsafe.com.

## 2.5.8 (27 December 2026)

### Changed

- The Mac app has a rounded icon, and it says why macOS asks about the local network.

### Fixed

- The window of the desktop app no longer opens larger than the screen.

## 2.5.7 (27 December 2026)

### Changed

- Every push builds and tries the Mac apps on GitHub.

### Fixed

- The icon of the Mac app was missing in the repository.

## 2.5.6 (27 December 2026)

### Changed

- The start page is one line shorter.

## 2.5.5 (27 December 2026)

### Added

- Create a wallet with a passkey: fingerprint, face or device PIN, and no password. It is the first choice wherever the device can do it, and a password is offered everywhere. The recovery phrase and the private key are in Settings, Backup, as before.
- “Use my passkey” on the import page opens such a wallet on another device with the same Apple or Google account.
- A release can include the Mac app, for Apple and for Intel chips, and that app updates itself.

### Changed

- The start page says what a safe is in one sentence: “A timelock safe with periodic releases like a salary makes a lot of sense, especially for long term holders who do not want to sell everything at once.” Fewer words around it.
- “Get the app” shows the apps for the device you are on first.
- The release script takes one folder and checks that everything belongs together.

### Fixed

- The line “No server answers” touched the edge of the screen on phones.
- The copy for use without internet lacked one file, so accounts could be missing offline in the browser.

## 2.5.4 (27 December 2026)

### Added

- Importing a wallet brings all its addresses that hold NOID or tokens, also those made in the official Parano1d wallet. Wallets that are here already are searched once at the next unlock, and Settings, Accounts has “Find accounts”.
- “Add account” in the wallet menu makes another address of the same recovery phrase.
- Send can choose between NOID and the tokens of the account.
- The desktop app can be built for macOS.

### Changed

- The two Android apps no longer replace each other. The light one is now NoidSafe Lite, an app of its own. The one with a node keeps its place and its updates.
- If you have the light app from 2.5.2 or before, it cannot update to NoidSafe Lite. Either install the app with a node over it, which keeps your wallet, or install NoidSafe Lite and import your recovery phrase.

## 2.5.3 (27 December 2026)

### Changed

- The website offers version 2.5.2 of the apps.

## 2.5.2 (26 December 2026)

### Fixed

- A confirmed payment could look unconfirmed for hours. One of the public nodes had stopped following the network but still answered, and the server kept asking it. Nodes are now compared every 15 seconds, and one that is behind is not asked.
- A payment of the whole balance is recognised as confirmed, even after the nodes have forgotten it.
- A payment is handed to every node that keeps up, not only to one.
- A payment signed without internet goes out as soon as there is a connection, also while its code is on the screen, after a change of accounts, or when the wallet is locked.
- After such a payment was sent, the payer still read “Waiting for internet”. Both sides now see “On its way” and then “Confirmed”, without closing the window.

## 2.5.1 (26 December 2026)

### Changed

- The website offers version 2.5.0 of the apps.

## 2.5.0 (26 December 2026)

### Changed

- The password now locks the wallet with Argon2id, which makes guessing far more expensive. Existing wallets change over at the next unlock. The password stays the same.
- Keyboard patterns and common phrases, such as “1q2w3e4r5t” and “i love my wife”, are refused as new passwords. Random letters are no longer mistaken for a word.

### Added

- All third-party packages are compared with the lists of known security problems every week.

## 2.4.9 (26 December 2026)

### Added

- Tokens can be sent from the website and the Android app too, not only from the Windows app with its own node.
- Assets shows the icon of NOID and of each token, what each is worth, and the total. Home shows the total with tokens.
- Updating opens a window with the progress. After a broken connection or a restart it goes on where it stopped.
- The website loads the Android app in pieces, waits when the connection breaks, and saves it only when it is complete and genuine.
- Help, “Android says App not installed”.

### Changed

- On phones, Send, Receive and Scan are small round buttons with the name below.
- A tap on an asset opens its amount, value and price, with Receive and Send.

### Fixed

- An update that could not be loaded gives a reason. Before, nothing seemed to happen.
- A payment right after a token transfer no longer picks the same coin.

## 2.4.8 (26 December 2026)

### Added

- Search engines and other readers without JavaScript get the front page in plain words, a list of pages and a few facts.
- A shared link shows a preview picture.
- The front page says that the source is available.

## 2.4.7 (26 December 2026)

### Changed

- The website offers version 2.4.6 of the apps.

## 2.4.6 (26 December 2026)

### Added

- Help, “How do I get NOID?” links to the page where NOID is traded. An empty wallet opens this answer.
- Without a camera, Scan offers to open a payment file.
- Windows: a normal Windows dialog asks for the camera. After a no, the next scan asks again.

### Fixed

- Own node: without internet, a payment is signed for scanning at once. It no longer looks sent for up to a minute, on either side.
- Receive shows the offline code and “Scan payment” within seconds, also when Wi-Fi is on but has no internet.
- Android notices at once that it is offline.
- Scanning finds a code faster when the first look fails.

## 2.4.5 (26 December 2026)

### Added

- A Privacy page: what stays on your device, what our server sees and who else is involved.
- Name and logo on the pages that ask for a recovery phrase or a password, and what NoidSafe is in the page description.

## 2.4.4 (26 December 2026)

### Fixed

- The connection can be changed in Settings while your own node is still starting.
- Android: without internet, Receive again shows a code that the payer can use offline, and “Scan payment”.

## 2.4.3 (26 December 2026)

### Added

- “Pay without internet” on Home shows how to pay phone to phone with a QR code.
- “Enter safe code” right where a safe is not synced.
- Your contacts under Settings, Address book.
- Scan an address when you create a safe.

### Changed

- One “Add safe” menu on Home, for new and existing safes.
- Send shows the name you picked, and the exact amount you can send.
- Review lists the safe name, what happens above the limit, and who gets the remaining funds.
- Plainer words, such as “Create safe”, “Add contact” and “Not synced”. Back is at the top left of every page.

## 2.4.2 (26 December 2026)

### Added

- Tokens you receive appear under Transactions, with the sender and the amount.

### Fixed

- NOID you receive in the wallet links to its exact transaction, and shows who sent it.

### Changed

- Transaction details say “Transaction hash”, as other wallets do.

## 2.4.1 (26 December 2026)

New rules for new safes. Nobody can change a safe, so safes made before keep their rules, and the app handles both. Update the app on every device before you make a new safe: older versions cannot open safes with the new rules.

### Fixed

- Guardians can approve more than the limit at any time, also when the limit is used up completely.
- A stolen key can no longer freeze the limit until the end date. The next reset can be at most 30 days or one period late.

## 2.4.0 (26 December 2026)

### Added

- Pull down to refresh.
- A safe can be locked until any day you pick in a calendar, from 2 days on.
- The wallet has a Transactions page. Every transaction shows its details and links to the block explorer.
- The Assets page shows your Parano1d tokens on the website and on Android too.

### Fixed

- The node inside the Android app stopped at once on most phones, because it reserved more address space than Android allows.
- The Assets page no longer jumps to Home when your balance changes.
- A safe that received money several times could show too little after many payments. The money was always there. Now everything stays visible, and “Money missing?” under Data searches the blockchain for it.
- Tiny payments from strangers no longer hide that a safe is out of sync, and no longer look like requests.
- The app keeps 0.03 NOID of the limit back, because guardians can approve nothing once it is used up completely.
- A safe can no longer be made for the address of another safe.
- A node without connections no longer counts as up to date.

### Changed

- Android: “My own node” is one choice in Settings, Network. It runs on the phone, needs no address, and then the app asks nothing else.
- If that node stops, the app says why.
- The node on the phone stops by itself before Android would close the app for its memory.
- Faster on cheap phones: a safe opens several times quicker, and the app loads its files at once and heavy parts only when needed.
- Every loading state shows the NoidSafe icon.
- Downloads start from our own address.

## 2.3.9 (26 December 2026)

### Changed

- The website offers version 2.3.8 of the apps, including the Android app with its own node.

## 2.3.8 (26 December 2026)

### Added

- The wallet has an Assets page with NOID and your Parano1d tokens. A token that calls itself NOID is marked as fake.
- On phones, Settings is a list, and each row opens its own page.

### Fixed

- A block that arrived while a safe was being read could show the same money twice for a moment.
- Opening many safes one after another no longer stops with “Too many safes were opened at once”.
- Long names and large amounts no longer run over buttons or get cut off.

### Changed

- Creating a safe starts with the amount, asks one thing at a time, and ends with a clear “locked” page.
- Home of a safe shows the balance and what is left of the limit at a glance. Details open with a tap.
- The layout keeps its proportions from a small phone to a television.
- Calmer colours, one main button per page, and fewer words.

## 2.3.7 (25 December 2026)

### Added

- Two Android apps to choose from: a small one, and one with its own Parano1d node. Changing between them keeps the wallet.

## 2.3.6 (25 December 2026)

### Added

- The Android app has a Parano1d node inside. It is off until you choose “Run my own node” in Settings, Network. Then it runs while the app is open, and answers when neither our server nor the public nodes do.
- Two devices without internet can pay each other by scanning only. The payer scans the Receive code and signs, and the receiver scans the payment. No file is needed.
- Scan on Home recognises addresses, requests and payments by itself.
- A safe that somebody shared with you shows up on Home, above your own.
- A payment request can be shared or copied as text.
- Help explains what a safe and a guardian are, and how to get NOID.

### Fixed

- A safe with more than one deposit shows what one payment can really take, and larger amounts use the fullest deposit.
- Paying into a safe says that the new deposit has its own limit, which the recipient can spend as well.
- Right after a payment, Send shows how much is ready in about a minute, instead of 0 NOID.
- The password field fills the Unlock window.
- An approval counts at once, and the page no longer waits for a reload.

### Changed

- noidsafe.com is a single page about NoidSafe. The wallet, the demo, Help and “Get the app” are all on app.noidsafe.com, and links to the old pages lead there.
- The first page of the wallet shows only the ways in: create, import, unlock, or continue as a guest.
- The Windows and Android apps use app.noidsafe.com as their server.
- Texts are much shorter everywhere, and hints no longer sit in coloured boxes.
- Send works offline without asking first. Nothing is signed before you press Sign.
- Guides for hosting and releasing are in a folder of their own.

## 2.3.5 (25 December 2026)

### Added

- Pay without internet. The receiver shows a request, the payer scans and signs it, and hands back a payment file.
- Scan an address or a request with the camera.

## 2.3.4 (25 December 2026)

### Changed

- The download buttons lead straight to our GitHub release. The website no longer keeps a copy of its own.

## 2.3.3 (25 December 2026)

### Changed

- noidsafe.com is now the front page, and the wallet has its own address: app.noidsafe.com. Browsers keep the two apart, so nothing on the front page can reach a wallet. A wallet that was made on noidsafe.com still works there, and the page says how to move it.

### Security

- Every other port that Cloudflare listens on leads to the ordinary address.
- Other websites cannot load our files into their pages.

## 2.3.2 (25 December 2026)

### Changed

- Addresses that NoidSafe does not have are answered with “not found”, so programs that search websites for secrets see at once that there is nothing here. A person still sees Home.

## 2.3.1 (25 December 2026)

### Fixed

- www.noidsafe.com stays connected after an update of the website, and leads to noidsafe.com.

## 2.3.0 (25 December 2026)

### Changed

- The website offers version 2.2.9 of the Windows and Android apps.

## 2.2.9 (25 December 2026)

### Added

- The Windows app carries the public key that every update must be signed for.

## 2.2.8 (25 December 2026)

### Changed

- The first page, Home and “Get the app” show a moment from the life a safe is for, before they explain what NoidSafe is.
- The first page says that NOID is a cryptocurrency and that its price can fall.
- On a computer, short messages appear at the bottom, so they never cover the name of a safe.

## 2.2.7 (25 December 2026)

### Added

- The Windows and Android apps update themselves. They look for a new version on GitHub twice a day, show it on Home, and install it when you press “Update now”. Only an update signed by NoidSafe is accepted. Settings, Updates can switch the search off.
- “Get the app” is in the main menu and on the first page of the website.

### Changed

- Every password field has an eye to show what was typed.
- Settings, Network explains each way to reach the blockchain, and shows a field only for the one that needs an address. On the website it says that this choice is in the apps.
- NoidSafe starts dark on every device. Light is under Settings, Appearance.

### Fixed

- The Windows app opens again after its own node is switched on or off.

## 2.2.6 (25 December 2026)

### Changed

- Pages have ordinary addresses, such as noidsafe.com/help, without a # in them. Old links and bookmarks still work.
- The address of a safe's page shows only the last eight characters of the safe.

## 2.2.5 (25 December 2026)

### Added

- NoidSafe opens with a first page: create a wallet, import one, or continue as a guest. It tells what NoidSafe is for, with an example of a safe over ten years.
- Several wallets on one device. Whoever comes back can unlock a wallet, create a new one or import another. The others stay as they are.
- Transactions and safe addresses link to the public block explorer, noidexplorer.org, so anyone can check them on the blockchain.
- The Android app reaches the blockchain without our server. The public nodes take over when it cannot be reached, and Settings, Network can use only nodes, or a node of your own.
- The website offers version 2.2.4 for Windows and Android, with a note on how the files are verified.

### Changed

- On a phone, the main buttons fill the width, small links and buttons are easier to press, and the name of a safe is no longer cut off in the demo.
- The review of a new safe says its rules once, not twice.
- **New license.** Free for noncommercial use, and for commercial use with a visible “Uses NoidSafe”. Versions up to 2.2.4 stay under Apache 2.0.
- “Log in” and “Log out” are now “Unlock” and “Lock wallet”, the words other wallets use.

### Fixed

- On a phone, the role of a contact could cover its address, and a message could cover half of the safe's name.
- Moving quickly between pages no longer leads to “Too many requests”. Answers are reused for ten seconds, and the limit is higher.
- A transaction that somebody opened stays open when the page is updated.
- An address pasted into the name field of a new safe goes into the address field.
- The Android app follows the dark mode of the phone.
- An iPhone no longer zooms in while typing.
- A server of your own answers a request that is too large before it closes the connection. One test could fail because of this.
- Locking the wallet is immediate, also while it prepares a payment.

## 2.2.4 (24 December 2026)

### Added

- The Windows and Android apps can be downloaded from the website itself. Its copy is only accepted with the fingerprint of the file on GitHub.

### Changed

- The recipient field says that one of your own accounts can be chosen.

### Fixed

- Typing into the calculated spending limit replaces it. Before, the new digits were mixed into the old ones.
- An own account shows under one name while a safe is created. Before, the review could show two.

## 2.2.3 (24 December 2026)

### Added

- Accounts can be renamed.
- The app opens without a wallet. Anyone can look around and watch a shared safe. What needs a wallet leads to a page that adds one, and goes on from there.
- Log out, from the account menu and the settings. The key stays on the device, locked. Your safes can still be opened and watched, and you log in to send, approve, or create or add a safe.
- The transaction history can be filtered by type, period, person and amount, and exported for a spreadsheet.
- Settings have their own pages: accounts, appearance, security, notifications, backup, data and network. All of them can be opened without a wallet and in the demo, and a safe has most of them too.
- Browser notifications for approvals, completed transactions and new safes, while NoidSafe is open.
- An Assets page for each safe, with what is available now and what is locked.
- The address book can be exported and imported.
- The auto-lock time can be chosen, from one minute to an hour.
- The menu can be collapsed, and a long list of safes can be searched.
- Home, settings and help stay in reach on every page outside a safe.
- A footer with security and privacy, license, preferences, help, email and the version.
- The spending limit can reset after any number of days, and neither the reset time nor the duration is filled in beforehand.
- Our own loading picture, the logo with its ring turning, and our own drop-down lists.

### Changed

- Light and dark theme, with a true dark. Until you choose one, the app follows your device.
- Shorter texts, and the usual names for things: recovery phrase, backup file, spending limit, reset time, demo mode.
- A safe is for whoever you choose, also for one of your own accounts. You name the safe and the people in it, and nothing is filled in beforehand.
- Pages start at the top left and use the whole width next to the menu.
- Sending asks for the person first, then for the amount.
- Familiar names: Transactions, Address book and Create safe. The spending limit shows what is left, and when it resets.
- The last step of creating a safe shows every address in full, and counts the end date again if the page was open for a while.
- A safe your wallet has no part in is marked as watch only.
- Pending transactions always have their place in a safe, and show at once what was approved or sent.
- The advice to call the person before approving stands out.
- The planner page is gone. Creating a safe shows how long the money lasts.

### Fixed

- A demo left by an older version starts again with the current names.
- A name in a safe that somebody sent you can no longer replace a name you chose yourself.
- Removing a safe or the wallet also removes the notes this device kept about it.
- Coming back to the window no longer clears recovery words that are being typed.
- The dollar value next to the balance was that of the amount being sent.

## 2.2.2 (24 December 2026)

### Added

- The whole website can run as one Cloudflare Worker, updated by every push.
- GitHub runs all tests on every push, and builds the apps with a signed proof of origin.

### Fixed

- Somebody who knew an address could fill its inbox so that its online list stopped working.
- Somebody could swap a person's public card for an altered copy, so that new safes did not reach that person until their app repaired it.
- Limits could be avoided with a request in an unusual form.

### Changed

- Practice: moving time forward is now in the Practice menu, away from the real functions.
- When the server cannot prove a payment, the device proves the one already prepared. Before, it started again and took twice as long.
- The server and the Worker share the code that talks to the network.

## 2.2.1 (24 December 2026)

First public version.

### Added

- With a NoidSafe server, the 24 words alone bring back every safe, contact and account. The list is kept online, encrypted on the device first, and can be deleted there at any time.
- A new safe shows up by itself in the NoidSafe of everybody it names. Codes still work.
- One page for everything that needs attention. The home page shows a single line that leads there.
- The reminder about the 24 words stays until they are proven, not until a click.
- The review shows when the limit starts again.
- A page with the Windows and Android apps, and a check that a download is exactly the published file.
- The words are asked for again after a month, then twice a year.
- A look at who and what is in a safe code before it is added.
- A warning when a recipient's name comes from somebody else's code.
- Attack tests, and a check that a live website matches the source.

### Changed

- Easy passwords are refused, and so is one word with a number behind it.
- Windows and Android keep recovery words and keys out of screenshots. From Android 12, other apps cannot draw over NoidSafe.
- Guardians are asked to call the person before they approve.

### Fixed

- A server that lies about the current block can no longer change when a safe ends or when its limit resets.
- A server that keeps a payment and calls it failed can no longer make a wallet or a safe pay twice while that payment is still valid.
- A lost answer no longer blocks the next payment or shows one that never happened.
- A payment is never sent for a higher fee than the one on screen.
- An oversized answer from a server can no longer overwrite the memory of the signer.
- The 24 words could disappear from the screen when the wallet received money.
- The wallet could stay unlocked after the device had been asleep.
- Opening an old safes file could mark newer safes as saved.
