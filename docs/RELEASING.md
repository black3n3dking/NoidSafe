# Releasing the apps

A release consists of the Windows app, its `.sig` file, the two Android apps and `latest.json`. Installed apps read `latest.json` from the newest release, so every release needs all five.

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

The workflow cannot build the node of the Android app yet, so for now the apps are built and signed on your own computer.

1. Build the node once per version of Parano1d: `android/node/build.sh` lists what it needs.
2. Build the apps, with the address of your server:

   ```sh
   SERVER=https://your-server desktop/build.sh
   android/build.sh https://your-server
   android/build.sh https://your-server node
   ```

3. Name the Android apps `NoidSafe-Lite_<version>.apk` and `NoidSafe_<version>_node.apk`. They are two apps with their own ids, so that both fit on one phone. Sign the Windows app for updates, and both Android apps with the same key.

   ```sh
   cd desktop && npx tauri signer sign -f update.key NoidSafe_<version>_x64-setup.exe
   java -jar "$ANDROID_HOME/build-tools/36.0.0/lib/apksigner.jar" sign --ks noidsafe.keystore --ks-key-alias noidsafe NoidSafe-Lite_<version>.apk
   ```

4. Try the files. Then record the fingerprints, with the `.sig` file beside the Windows app. This also writes `latest.json`:

   ```sh
   node scripts/release.mjs owner/repository \
     windows=NoidSafe_<version>_x64-setup.exe android=NoidSafe-Lite_<version>.apk \
     androidNode=NoidSafe_<version>_node.apk
   ```

5. Create a release on GitHub with the tag `v<version>` and upload the five files.
6. Commit `downloads.js`. The website offers the new version after the next deployment.

The name of a file is part of its link, so files must not be renamed.

## For a Mac

There is no Mac app to download yet. The **Mac** workflow on GitHub builds one for Apple chips and one for Intel, starts the first, and keeps both for a week. Nothing is published. On a Mac of your own:

```sh
desktop/get-node.sh parano1d-core-v2.1.0-macos-aarch64.tar.gz
cd desktop && npm ci && SERVER=https://your-server ./build.sh --target aarch64-apple-darwin
```

Without a certificate from Apple, macOS warns before it opens the app the first time. With one, set `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID`, and the build is signed and checked by Apple.

## With the workflow

This works once the workflow can build the node.

1. Run the **Release** workflow on GitHub. It tests the source, builds and signs both apps, adds a [proof of origin](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds) to each file, and creates a draft.
2. Download the files from the draft, and try them.
3. Publish the draft.
4. With the `.sig` file beside the Windows app, record the fingerprints:

   ```sh
   node scripts/release.mjs owner/repository \
     windows=NoidSafe_<version>_x64-setup.exe android=NoidSafe-Lite_<version>.apk \
     androidNode=NoidSafe_<version>_node.apk
   ```

5. Commit `downloads.js`. The website offers the new version after the next deployment.

## Verify a release

This proves that the workflow built a file from the main branch, and that it was not changed since. It works for releases that the workflow made.

```sh
gh attestation verify NoidSafe-Lite_<version>.apk --repo black3n3dking/NoidSafe \
  --signer-workflow black3n3dking/NoidSafe/.github/workflows/release.yml --source-ref refs/heads/main
```

The proof shows which `core.wasm` went into an app. It does not show that this file matches `core/src`, because the workflow does not rebuild it.
