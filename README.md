# 🧩 hexain99 Patches

Morphe patches for Twitter/X, designed to be applied alongside [Piko](https://github.com/crimera/piko).

## ❓ About

These patches add features on top of Piko. They target the same app (`com.twitter.android`)
and the same app version as Piko, and are patched together with Piko in one run.

### How to use these patches

1. Add [Piko](https://morphe.software/add-source?github=crimera/piko) and this repo as patch sources in Morphe Manager.
   Click the button below, or manually add this repo url: https://github.com/hexain99/morphe-patches

   <a href="https://morphe.software/add-source?github=hexain99/morphe-patches">
     <img src=".github/assets/add-to-morphe.svg" alt="Add to Morphe" height="48">
   </a>

2. Patch X with the original APKM from APKMirror, selecting patches from both Piko and this bundle.
   Use the app version listed below; it matches Piko's.

With Morphe CLI, pass both bundles:

```sh
java -jar morphe-cli.jar patch -p piko.mpp -p hexain99.mpp -e "Example patch" X.apkm
```

## 🩹 Patches list

<!-- PATCHES_START EXPANDED -->
> **[v1.0.0](https://github.com/hexain99/morphe-patches/releases/tag/v1.0.0)**&nbsp;&nbsp;•&nbsp;&nbsp;`main`&nbsp;&nbsp;•&nbsp;&nbsp;1 patches total
<details open>
<summary>📦 Twitter&nbsp;&nbsp;•&nbsp;&nbsp;1 patch</summary>
<br>

**Package name:** `com.twitter.android`

**🎯 Supported versions:**

| 12.19.1-release.0 |
| :---: |

| 💊&nbsp;Patch | 📜&nbsp;Description | ⚙️&nbsp;Options |
|----------|----------------|-----------|
| [Example patch](#example-patch) | Loads this bundle's extension, which logs a message when the app starts. |  |

</details>

<!-- PATCHES_END -->

### 🛠️ Building locally

- Run `./gradlew buildAndroid`
- The built patches .mpp file is found in `patches/build/libs/patches-*.mpp`
- Patch the mpp file using [Morphe-Desktop](https://github.com/MorpheApp/morphe-desktop)
  like any other patch bundle.

See the [Morphe documentation](https://github.com/MorpheApp/morphe-documentation) for more information.

## 📜 License

UserXYZ Patches are licensed under the [GNU General Public License v3.0](LICENSE)
