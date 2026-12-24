# Changelog

## 2.2.1 (24 December 2026)

First public version.

### Added
- With a NoidSafe server, the 24 words alone bring back every safe, contact and account. The list is kept online, encrypted on the device first, and can be deleted there at any time.
- A new safe shows up by itself in the NoidSafe of everybody it names. Codes still work.
- One page for everything that needs attention. The home page shows a single line that leads there.
- The reminder about the 24 words stays until they are proven, not until a click.
- The review shows when the limit starts again.
- A page with the Windows and Android apps, and a check that a download is exactly the published file.
- An optional Cloudflare Worker that keeps the encrypted lists.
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
