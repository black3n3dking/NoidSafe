# How it works

The rules are in [`app/public/js/safe.js`](../app/public/js/safe.js): one contract for the safe and one small contract per guardian, chained.

- Up to the limit, money goes anywhere without approval. Network fees count toward the limit. A request to the guardians also works when nothing of the limit is left.
- Above the limit, money can only go to the first guardian's contract, then the next, then to the person the safe is for.
- The next reset height is stored in the slot number of the change, four blocks per slot. A signed payment therefore stays valid for about ten minutes, and a safe can run for 50 years.
- A reset has to be at least one period away, and at most 30 days or one more period later than that, so nobody can put it out of reach.
- Safes made before version 2.4.1 follow the first rules for good. The app knows both (`rules` in [`safe.js`](../app/public/js/safe.js)).
- After the end date, the person chosen for it collects what is left.

**Adding money** ([`turns.js`](../app/public/js/turns.js)). The network counts a limit for every deposit, so two deposits side by side could be spent twice as fast. NoidSafe therefore puts them one after the other. The life of a safe is a row of periods, and Receive gives the address of the next free ones. That address says that nothing is left of the limit before its first period begins, and the network refuses every payment until then. Guardians can release more at any time.

- The address follows from the rules and the number of the period, so every device finds the money by itself. About once an hour the app looks at the place where the next deposit belongs, and at a few of the others in turn, and at once when the online list tells it to.
- What somebody did not spend stays theirs. So after a pause two deposits can be used side by side, but never more in total than one limit for each period since the start, give or take one.
- The goal is a note of the app, not a rule of the network. The app stops offering an address once it is reached, but nobody can keep others from sending money.
- The end date does not move. The app says when a deposit comes too late to be spent before it.

The app works out every contract address and result itself and compares them with the network's answers before anything is signed. The recipient, amount and fee are read back from the finished transaction and compared with what you asked for. The current block is checked against the clock, or against your own node.

**Reaching the blockchain** ([`platform.js`](../app/public/js/platform.js)).

| | First | When that does not answer | In Settings, Network |
| --- | --- | --- | --- |
| Website | The server it came from | “Offline”, with what was last seen | No choice |
| Windows, and Mac with node | The NoidSafe server until the built-in node has caught up, then the node | The other of the two, and public nodes. The NoidSafe server also fills gaps in the history of a safe | Only the built-in node, or a NoidSafe server of your own |
| Android, and Mac Lite | The NoidSafe server | Public nodes. Signing then happens on the device alone | Public nodes, the node on the phone (not in the Lite apps), a node on another computer, or a NoidSafe server of your own |

**The node inside the Android app** (NoidSafe Lite does without) ([`Node.java`](../android/src/app/noidsafe/Node.java)) is Parano1d's own node, built for phones. It sleeps, so that the phone stays fast. When neither our server nor a public node has answered for a minute, although there is internet, it starts by itself, catches up and answers until one of them is back. If you choose “My own node” in Settings, Network, the app asks nothing else. It runs only while the app is open, stops a minute after the app has left the screen, and answers once it has caught up. It mines nothing, accepts no connections from outside and never gets a key of yours.

Whichever of them answers can only show something wrong or nothing. It never gets a key, and the checks above are the same.

**Several wallets on one device** ([`store.js`](../app/public/js/store.js)). One wallet is in use. The others are kept as they are, each with its own safes and contacts, and its key encrypted with its own password. A change of wallets is written down before it starts, so a closed window cannot lose one.

**The list of safes** ([`lists.js`](../app/public/js/lists.js)) is encrypted on the device with a key made from the recovery phrase, and stored in a place that only those words can name. To tell the others in a safe about it, the app seals its code with their public key, which they have signed with their own wallet. The server ([`app/lists.js`](../app/lists.js)) only passes sealed boxes on.

A safe's address changes with every payment. If every record is lost, an app with its own node finds every payment into it again from its rules and the blockchain (in a safe under Settings, Share, “Money missing?”). To make that possible, NoidSafe rounds each payment's use of the limit to 0.01 NOID through the network fee, and keeps the change near the slot of the next reset ([`find.js`](../app/public/js/find.js)).

**Swaps** ([`swap.js`](../app/public/js/swap.js), [`trade.rs`](../core/src/trade.rs)). The network has one kind of trade for its DEX and for its launchpad. The block explorer says how much is in a pool, and the app works out the rest with the network's own rules. Then it makes and signs the trade on the device. A block settles many trades in one transaction of its own, so a node does not know a swap by its number. The app sees that it went through because the coins behind it are gone, and asks the explorer what it brought. After its last block a swap that did not happen never can.

**Payments without internet** ([`offline.js`](../app/public/js/offline.js)). For NOID in the wallet, not in a safe. In the app: Home, “Pay without internet”.

1. The receiver opens Receive.
2. The payer scans the code, enters the amount and signs.
3. The receiver scans the payer's code.
4. One of them goes online within about an hour. Once a block has the payment, it is final.

When a payment cannot reach the network, the review says so, and Sign signs it on the device, with what it last saw of the network or with what the request of the receiver says. The signed payment, about 90 KB, is shown as a series of QR codes ([`moving.js`](../app/public/js/moving.js)). The receiver's camera collects them in any order, and missed ones do not matter. It can also be handed over as a file. Whoever is online first sends it, with NoidSafe open, through any connection: our server, a public node or a node of their own. It fits only the current stretch of 144 blocks, so at most 72 minutes, and nobody can know the stamp of the next stretch before it begins. So a phone that has been offline since then cannot sign. The app keeps such a payment, and the person sends it with one tap once there is a connection. A receiver's phone does not turn a payment away because of its clock, or because it does not know the stamp: the network decides. No node is involved: a node also needs the internet to do anything.

**Without internet** the app opens as always, with the last balances it saw and one line that says how old they are. A balance this device never saw is shown as “—”, not as zero.

**Values** ([`currencies.js`](../app/public/js/currencies.js)). What is shown has its rough value first and the NOID small below it. What you type, review or sign has the exact amount first. The currency comes from the time zone of the device, and Settings, Appearance changes it. Prices are from CoinGecko. For currencies it does not know, the exchange rate that came with the release is used.

**Nodes that fall behind** ([`gateway.js`](../app/public/js/gateway.js)). A node can stop following the network and still answer, with old balances and without the newest payments. So the server and the apps compare the public nodes every 15 seconds while they use them. One that is more than three blocks behind is not asked, and a height that does not fit the date does not count. A payment goes to every node that keeps up.

**Nodes that take few questions.** The public nodes refuse whoever asks many questions in one moment, and some kinds of questions altogether. So the app spreads its questions out, uses both nodes, and waits quietly when they are busy. It needs none of the refused kinds for payments: instead of asking what is at a place, it asks what an address has.

**Every screen in proportion** ([`style.css`](../app/public/style.css)). All sizes follow the width of the screen alone, so a small phone shows the same picture as a large one. The font setting of a device does not change it, because it would tear the pages apart. Settings, Appearance has two larger sizes instead.

**Two addresses** ([`place.js`](../app/public/js/place.js)). noidsafe.com is a single page that explains NoidSafe. Every other page, and every wallet, is on app.noidsafe.com. On any other address, such as a server of your own, both are in one place.
