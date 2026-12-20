# 🧩 hexain99 Patches

Morphe patches for NewX (X Lite, the Compose rewrite of X), designed to be applied alongside
[Piko](https://github.com/crimera/piko)'s NewX patches, and for Crack (`com.wrtn.character`).

## ❓ About

These patches add features on top of Piko's NewX patches. They target the same app (`com.twitter.android`)
and the same NewX versions as Piko, and are patched together with Piko in one run.

NewX support in Piko is currently only in its pre-releases (`v3.12.0-dev.*`, from the `dev` branch).
These patches do not support the old X (12.19.1-release.0 and earlier) that Piko's stable release targets.

### How to use these patches

1. Add [Piko](https://morphe.software/add-source?github=crimera/piko) and this repo as patch sources in Morphe Manager,
   and enable pre-releases for the Piko source so Manager uses a Piko version with NewX patches.
   Click the button below, or manually add this repo url: https://github.com/hexain99/morphe-patches

   <a href="https://morphe.software/add-source?github=hexain99/morphe-patches">
     <img src=".github/assets/add-to-morphe.svg" alt="Add to Morphe" height="48">
   </a>

2. Patch X with the original NewX APKM from APKMirror, selecting patches from both Piko and this bundle.
   Use an app version listed below; they match Piko's NewX versions.

With Morphe CLI, pass both bundles (Piko's `.mpp` from its latest pre-release). Each `-e` enables a patch
from the `-p` bundle before it, so list each bundle's patches right after that bundle:

```sh
java -jar morphe-cli.jar patch -p piko.mpp -e "NewX: Hide new posts pill" -p hexain99.mpp -e "NewX: Custom account order" X.apkm
```

## 🩹 Patches list

<!-- PATCHES_START EXPANDED -->
> **[v1.2.3](https://github.com/hexain99/morphe-patches/releases/tag/v1.2.3)**&nbsp;&nbsp;•&nbsp;&nbsp;`main`&nbsp;&nbsp;•&nbsp;&nbsp;3 patches total
<details open>
<summary>📦 NewX&nbsp;&nbsp;•&nbsp;&nbsp;3 patches</summary>
<br>

**Package name:** `com.twitter.android`

**🎯 Supported versions:**

| 12.50.0-prod.01 |
| :---: |

| 💊&nbsp;Patch | 📜&nbsp;Description | ⚙️&nbsp;Options |
|----------|----------------|-----------|
| [NewX: Custom account order](#newx-custom-account-order) | Lets you reorder your logged-in accounts in the account switcher, the side menu, and the post composer's account picker. Change the order in Piko Settings > Accounts. Requires Piko's NewX patches. |  |
| [NewX: Example patch](#newx-example-patch) | Loads this bundle's extension, which logs a message when the app starts. |  |
| [NewX: Fix composer account switcher](#newx-fix-composer-account-switcher) | Fixes the composer's account switcher opening empty when the app was opened straight into a post from a link or notification. |  |

</details>

<!-- PATCHES_END -->

### 🛠️ Building locally

- Run `./gradlew buildAndroid`
- The built patches .mpp file is found in `patches/build/libs/patches-*.mpp`
- Patch the mpp file using [Morphe-Desktop](https://github.com/MorpheApp/morphe-desktop)
  like any other patch bundle.

Building needs Node.js and `npm ci` in the repository root, which installs the `hermesc` that compiles
the Crack plugins to Hermes bytecode, and the NDK, CMake and Rust toolchain that
`.agents/bin/install-crack-toolchain` installs, which build the Inject extension's native libraries. The Gradle plugin in `palace-gradle-plugin`, which comes with the
Crack patches, installs the plugins' own packages from `crack/plugins/package-lock.json` and builds them.

### 🔄 Crack patches

The Crack patches are developed in another repository and brought into this repository once a day by the
`Sync Crack patches` workflow. It runs `.github/scripts/sync-crack`, which rewrites that repository's
history with [Josh](https://github.com/josh-project/josh) using the filter in `.github/crack.josh`
and commits what the result gained since the last sync as one commit. `.github/crack.HEAD` records
the upstream commit that sync brought. The workflow then checks that the patches file builds, and
opens a pull request to `main` from `sync/crack`, or adds the commit to the one already open, and
starts the Release workflow on that branch, which only checks it there. Once
it is merged, the synced patches ship with the next release, which someone starts by running the
Release workflow. For the release notes, `.github/scripts/crack-change-fragments` has a model write
change fragments from the upstream commits' messages. The workflow reads the repository's URL from
the `CRACK_SOURCE_URL` secret and the model's OpenRouter key from `OPENROUTER_API_KEY`.
The filter lists what comes from there (the `app/crack` patches, the `inject` extension, `palace-gradle-plugin`,
the record in `crack/hot-updates`, a copy of the license in `crack/morphe-patches`, and
`crack/plugins`). Do not edit those files here: change them
upstream, or the next sync overwrites the change.

See the [Morphe documentation](https://github.com/MorpheApp/morphe-documentation) for more information.

## 📜 License

UserXYZ Patches are licensed under the [GNU General Public License v3.0](LICENSE)
