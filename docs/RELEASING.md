# Releasing the apps

A release consists of these files. The installed Windows app reads `latest.json` from the newest release, so every release needs it.

| For | To download | For updates |
| --- | --- | --- |
| Windows | `NoidSafe_<version>_x64-setup.exe` | the same file and its `.sig` |
| Android | `NoidSafe-Lite_<version>.apk` | the same file |
| Android with node | `NoidSafe_<version>_node.apk` | the same file |

## The Mac publishes itself

After every push to `main`, the **Mac** workflow runs all tests, builds four disk images (with a node and Lite, for Apple and Intel chips), starts each on a Mac of that kind, and publishes them as a release called `mac-v<version>` with a signed proof of origin. The website looks for the newest one every ten minutes, so nothing has to be committed. If anything fails, nothing is published and the website keeps offering the version before. When GitHub only had no Mac free, [`again.yml`](../.github/workflows/again.yml) starts it again by itself, up to six times within six hours.

These releases are never marked as the latest one, because installed Windows and Android apps look there for their updates. When you publish those by hand, leave “Set as the latest release” switched on.

Keep the tag `mac-v…` for this workflow only: the website trusts it.

The buttons on the website lead to the GitHub release through `/download/…` on our own address. The website stores only the fingerprints, in [`downloads.js`](../app/public/js/downloads.js). For Android, the page loads the file in small pieces through `/download/…/data`, goes on after a broken connection, and saves it only when the fingerprint is right. The apps load their updates the same way.

## Setup

1. Turn on [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) in the repository settings, so that a published file can never be replaced.
2. Create an environment called `release` that only the main branch may use.
3. Create a key for Android. Anybody can read the name in `-dname`.

   ```sh
   keytool -genkeypair -keystore noidsafe.keystore -alias noidsafe -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=NoidSafe"
   base64 -w0 noidsafe.keystore
   ```

   Store the text as the secret `KEYSTORE_BASE64` and the password as `KEYSTORE_PASS`.

4. Create a key for updates of the Windows app.

   ```sh
   cd desktop && npx tauri signer generate -w update.key
   ```

   The public half belongs in `pubkey` in [`tauri.conf.json`](../desktop/tauri.conf.json), the private half in the secrets `UPDATE_KEY` and `UPDATE_KEY_PASS`.

Keep offline copies of both keys. Without them, installed apps can never be updated. Whoever has them can sign false updates.

## Publish a version

This way the keys stay on your own computer. Both kinds of apps have to come from the same commit.

1. `node scripts/currencies.mjs` renews the exchange rates of the currencies that CoinGecko does not know. Commit the result.
2. Build the node once per version of Parano1d: `android/node/build.sh` lists what it needs.
3. Build the apps, with the address of your server:

   ```sh
   SERVER=https://your-server desktop/build.sh
   android/build.sh https://your-server
   android/build.sh https://your-server node
   ```

4. Push the commit. The Mac apps of the same version follow by themselves.
5. Put all files into one folder, with the names from the table. Sign the Windows app for updates, and both Android apps with the same key.

   ```sh
   cd desktop && npx tauri signer sign -f update.key --app-version <version> <file>
   java -jar "$ANDROID_HOME/build-tools/36.0.0/lib/apksigner.jar" sign --ks noidsafe.keystore --ks-key-alias noidsafe <file>.apk
   ```

6. Try the files. Then record the fingerprints. This checks the folder and also writes `latest.json` into it:

   ```sh
   node scripts/release.mjs owner/repository <folder>
   ```

7. Create a release on GitHub with the tag `v<version>` and upload everything in the folder.
8. Commit `downloads.js`. The website offers the new version after the next deployment.

The name of a file is part of its link, so files must not be renamed.

## For a Mac

On a Mac of your own:

```sh
desktop/get-node.sh parano1d-core-v2.1.0-macos-aarch64.tar.gz
cd desktop && npm ci && SERVER=https://your-server ./build.sh --target aarch64-apple-darwin   # LITE=1 in front leaves the node out
```

Without a certificate from Apple, macOS blocks the app the first time, until the person allows it in System Settings, Privacy & Security. With one, set `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID`, and the build is signed and checked by Apple.

## With the workflow

This needs both keys as secrets of the `release` environment.

1. Run the **Release** workflow on GitHub. It tests the source, builds and signs the Windows and Android apps, adds a [proof of origin](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds) to each file, and creates a draft. The node of the Android app comes out of a published app, and its fingerprint is checked.
2. Download the files from the draft into a folder, and try them.
3. Publish the draft.
4. Record the fingerprints with `node scripts/release.mjs owner/repository <folder>`.
5. Commit `downloads.js`. The website offers the new version after the next deployment.

## Verify a release

This proves that the workflow built a file from the main branch, and that it was not changed since. It works for releases that the workflow made. For a Mac app the workflow is `mac.yml`.

```sh
gh attestation verify NoidSafe-Lite_<version>.apk --repo black3n3dking/NoidSafe \
  --signer-workflow black3n3dking/NoidSafe/.github/workflows/release.yml --source-ref refs/heads/main
```

The proof shows which `core.wasm` went into an app. It does not show that this file matches `core/src`, because the workflow does not rebuild it.
