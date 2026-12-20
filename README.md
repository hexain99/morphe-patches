# 🧩 hexain99 Patches

Patches for use with [Morphe](https://github.com/MorpheApp/morphe-documentation), targeting
**Crack** (`com.wrtn.character`) and **NewX** (`com.twitter.android`).

> **Current status:** The latest published release is **[v1.2.3](https://github.com/hexain99/morphe-patches/releases/tag/v1.2.3)**,
> which contains only the 3 NewX patches. The **Crack** patches (17 selectable patches plus 3
> automatic base patches) are on `main` and waiting for their first public release in
> `.changes/unreleased`. Future releases use CalVer (`YYYY.MM.MICRO` in UTC).

## ❓ About

### Crack (`com.wrtn.character`)

Standalone patches for Crack APKM (split APK) builds, targeting version `2.2.12` with experimental
support for other versions. Most features run as JavaScript plugins on the embedded Palace runtime
(`globalThis.palace`), backed by a native extension in `extensions/inject`.

Every Crack build automatically applies three base patches:

- skips PairIP's Google Play license check so a re-signed, sideloaded build can launch
- blocks analytics, crash reporting, and install attribution across Firebase, Mixpanel, Sentry,
  Airbridge, Facebook, and Wrtn's event gateway
- embeds the Palace runtime, native libraries, foreground background-task service, and the
  `Palace 정보` screen under Settings → 버전 정보

Patches that call LLMs share a single `AI 연결 설정` screen (`ai` plugin) supporting Gemini API
keys, DeepSeek, Anthropic API, OpenRouter, OpenAI-compatible servers, Firebase AI Logic, ChatGPT
(Codex), and Google Antigravity.

### NewX (`com.twitter.android`)

Companion patches applied alongside [Piko](https://github.com/crimera/piko)'s NewX patches in one
run. They target **NewX** (X Lite, the Compose rewrite of X), not old X (`12.19.1-release.0` and
earlier).

Piko's stable release (`v3.12.0`) includes NewX patches for `12.45.1-prod.01` through
`12.48.1-prod.01`. The version this bundle currently targets (`12.50.0-prod.01`) is in Piko's
pre-releases (`v3.13.0-dev.*`, from the `dev` branch), so enable pre-releases for Piko until a
stable Piko release includes it.

### How to use these patches

Add this repository as a patch source in Morphe Manager, or use the URL
`https://github.com/hexain99/morphe-patches`:

<a href="https://morphe.software/add-source?github=hexain99/morphe-patches">
  <img src=".github/assets/add-to-morphe.svg" alt="Add to Morphe" height="48">
</a>

#### Crack

Until the first release containing Crack patches is published, build the `.mpp` file locally (see
**Building locally** below) and patch a Crack APKM with Morphe CLI or
[Morphe Desktop](https://github.com/MorpheApp/morphe-desktop). No Piko bundle is required:

```sh
java -jar morphe-cli.jar patch -p hexain99.mpp Crack.apkm
```

#### NewX

1. Also add [Piko](https://morphe.software/add-source?github=crimera/piko) as a patch source in
   Morphe Manager, and enable pre-releases for Piko so Manager picks a `v3.13.0-dev.*` build that
   supports `12.50.0-prod.01`.
2. Patch the original NewX APKM from APKMirror, selecting patches from both Piko and this bundle.

With Morphe CLI, pass both bundles. Each `-e` enables a patch from the `-p` bundle before it, so
list each bundle's patches right after that bundle:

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

The block above is generated from `patches-list.json` when a release runs, so it reflects the latest
published release (`v1.2.3`). The Crack patches below are on `main` and will move into the generated
list when the next release ships.

### Crack (unreleased on `main`)

**Package name:** `com.wrtn.character`

**🎯 Supported versions:** `2.2.12` (plus 🧪 experimental support for other versions)

| 💊&nbsp;Patch | Default | 📜&nbsp;Description | ⚙️&nbsp;Options |
|---------------|:-------:|---------------------|----------------|
| Disable hot updates | On | Stops Crack from downloading JavaScript updates over the air and runs the APK bundle (or the pinned bundle with `Pin last-known-good bundle`). Category: `Hot updates`. | |
| Extract chat text | On | Adds `대화 텍스트 추출` to a story chat's settings to save turns, messages, or the whole chat as `.txt` files in `Download`. | |
| Extract native libraries | Off | Sets `android:extractNativeLibs="true"` so x86_64 emulators that translate arm64 can load Crack's native libraries. Not needed on phones. | |
| Fill cut-off footers | Off | Uses a decision model and text model from `AI 연결 설정` to complete a story reply's footer when cut off by the length limit. Off in each chat until enabled. | |
| Hide adult story chats in Recents | On | Adds `성인 스토리 최근 앱 화면 가리기` to 채팅방 설정 → 전체 설정 to blank open adult story chats in Recents while keeping screenshots working. | |
| Hyperthymesia | Off | Per-chat memory plugin (usable in place of Lore injector) with rules, reminders, background learning, semantic search, changelog, continuity checks, and encrypted backup. | • Encoder packs URL |
| Inject JavaScript | Off | Runs a custom JavaScript or Hermes bytecode bundle on the Palace runtime (`globalThis.palace`) before Crack's bundle. | • Bundle URL<br>• Embedded bundle file |
| Install plugins from URLs | On | Adds `플러그인 관리` to Settings to install Palace plugins from a manifest URL with SHA-256 verification and automatic updates on launch. | |
| Lore injector | On | Device-local lorebook injected into chat messages, with extraction, response refiner, backups, and cloud-save sync with 에리의 크랙 로어 인젝터. | |
| My works tab instead of Kuji | On | Replaces the `쿠지` tab in the bottom bar with a `내 작품` tab. | |
| No seasonal app icons | On | Keeps Crack's usual launcher icon instead of seasonal icons (such as Christmas or Halloween) and restores it if already switched. | |
| Number chat turns | On | Shows the turn number (`N턴`) below each story reply in story chats. | |
| Pin last-known-good bundle | On | Keeps Crack on the pinned hot update bundle (`crack/hot-updates/lkg.json` by default) and restarts into it if another bundle runs. Category: `Hot updates`. | • Last-known-good bundle |
| Redirect Cracker shop to web | On | Disables the in-app Cracker shop and purchase sheet, opening the web shop in the browser instead. | • Shop URL |
| Show developer tools | Off | Adds Crack's internal `개발자 도구` row to Settings, including Storybook and its example screens. | |
| Spoof package name | On | Reports `com.wrtn.character` to servers (WebView bridge, Salut, Airbridge, Channel Talk, Firebase Installations) even when installed under another package name. | |
| User note AI | On | Adds a folding section under the user note to compress and review notes with a configured AI connection. | |

### 🛠️ Building locally

Requirements:

- JDK 21
- Android SDK (`platforms;android-36` and `build-tools;36.0.0`)
- Node.js
- NDK `27.1.12297006`, CMake `3.22.1`, and Rust `1.100.1` (`aarch64-linux-android`), installed by
  `.agents/bin/install-crack-toolchain`, to build the Inject extension's native libraries

Build command:

```sh
./gradlew :patches:buildAndroid
```

This outputs `patches/build/libs/patches-*.mpp` and runs `checkAndroidApi` (AnimalSniffer against
Android API 26). The Gradle plugin in `palace-gradle-plugin` runs `npm ci` from
`crack/plugins/package-lock.json` (which pins `hermes-compiler` and its `hermesc`), compiles the
Palace runtime and plugins to Hermes bytecode, and packs `crack/hot-updates/lkg.json`.

Patch the resulting `.mpp` file with Morphe CLI or
[Morphe Desktop](https://github.com/MorpheApp/morphe-desktop) like any other patch bundle.

### 🔄 Crack upstream sync & releases

The Crack patches are developed in a separate repository and synced daily at 08:00 KST
(`cron: '0 23 * * *'`) by the `Sync Crack patches` workflow (`.github/workflows/sync_crack.yml`),
which can also be run manually. It runs `.github/scripts/sync-crack` with
[Josh](https://github.com/josh-project/josh) and the filter in `.github/crack.josh`, records the
upstream commit in `.github/crack.HEAD`, writes Changie fragments with
`.github/scripts/crack-change-fragments`, verifies `./gradlew :patches:buildAndroid`, pushes to
`sync/crack`, opens or updates a pull request to `main`, and runs the `Release` workflow on
`sync/crack` to validate the PR without publishing. The workflow reads the upstream URL from
`CRACK_SOURCE_URL` and the OpenRouter key from `OPENROUTER_API_KEY`.

The filter brings `patches/src`, `extensions`, `palace-gradle-plugin`, `crack/hot-updates`
(`lkg.json` and `*/lkg.json`), and `crack/plugins` (excluding tests, scripts, `probe/`, and
`README.md` files). Do not edit those synced Crack files here; change them upstream or the next
sync will overwrite them.

Releases are managed with Changie fragments in `.changes/unreleased` and published manually by
running the `Release` workflow on `main`. See [CONTRIBUTING.md](CONTRIBUTING.md) for details.

See the [Morphe documentation](https://github.com/MorpheApp/morphe-documentation) for more information.

## 📜 License

hexain99 Patches are licensed under the [GNU General Public License v3.0](LICENSE). See
[NOTICE](NOTICE) for project-name restrictions covering references to Morphe.
