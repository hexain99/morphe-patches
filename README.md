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

<!-- Do not modify this section by hand. The patch list is generated when release.yml creates a new release.
     
     If you wish for the patches list to be collapsed, then remove the word 'EXPANDED' from the comment tag above.

     If you wish to manually keep this list updated then remove the PATCHES_START and PATCHES_END 
     comment blocks entirely. -->

#### A list of your patches will automatically be shown here after your first patches release is created.

&nbsp;

## 🐦 Developing alongside Piko

Piko patches and these patches are applied in the same patching run, in either order.
Patches in this repo cannot depend on Piko's patches, so keep each patch self-contained:

- **App version**: keep `COMPATIBILITY_TWITTER` in
  [Constants.kt](patches/src/main/kotlin/app/hexain99/patches/twitter/shared/Constants.kt)
  on the same version as Piko's `COMPATIBILITY_X`, and bump it when Piko does.
- **Extension classes**: put them only under `app.hexain99.extension.twitter`. Piko's extension
  uses `app.morphe.extension.*`; a class with the same name in both bundles would conflict.
- **Extension code**: patches that call extension code depend on
  [`extensionPatch`](patches/src/main/kotlin/app/hexain99/patches/twitter/misc/extension/ExtensionPatch.kt),
  which merges `extensions/twitter.mpe` and calls `Utils.onCreate(Application)` at startup
  (the same hook point Piko uses).
- **Overlapping methods**: before patching a method Piko also patches, check Piko's patch for it.
  Insert instructions rather than replace methods, and do not rely on instruction indexes
  that Piko's insertions shift.
- **Testing**: patch with Piko's latest `.mpp` and this bundle together, as in the CLI example above.

## 🧑‍💻 Dev usage

To develop and release your Patches using this template:

- One-time repo setup: enable "Allow GitHub Actions to create and approve pull requests" in Settings > Actions > General,
  and optionally sign releases (run `./gradlew generateSigningKey`, commit `morphe-signing.pub`, and add
  `morphe-signing.key` as the `MORPHE_SIGNING_KEY` Actions secret; never commit the key).
- **Make all changes to the `dev` branch.**
- For local development work build your patches using the gradle task `./gradlew buildAndroid` to generate the mpp file found in `patches/build/libs/patches-*.mpp`. Apply your patches locally using Morphe Desktop tool like any other patch bundle.
- Always use [Semantic commit](https://kapeli.com/cheat_sheets/Semantic_Commits.docset/Contents/Resources/Documents/index) messages for commits. To keep it simple use only 3 commit message types: 
  - `feat: Added a new feature`
  - `fix: Some problem now fixed`
  - `chore: Random change you do not want in the user facing changelog`
- Commits of `fix:` and `feat:` will automatically generate new pre-releases and `chore:` will not create a new release.
- Users can apply your dev branch releases by enabling `pre-release` in Morphe Manager patch sources.
- When your dev branch is ready, and you want a stable release, merge dev branch to main (do not squash, and only merge).
- **Always use semantic release (release.yml)**. Do not manually upload or create releases by hand
  because many files must be updated and release.yml handles everything.

## 🤓 Tips
- See the [patcher documentation](https://github.com/MorpheApp/morphe-patcher/blob/main/docs/1_patcher_intro.md) for more examples of creating patches and fingerprints.
- Do not use AI to create new release scripts. The `release.yml` here already handles everything.
  If you need something custom with your releases then modify the existing `release.yml`
  and `.releaserc` instead of writing everything new from scratch.
- Do not manually edit or manually commit any generated files such as: `patches-list.json`,
  `patches-bundle.json`, `CHANGELOG.md`.  These files will be automatically updated by `release.yml`.
- Do not force push any semantic release commits as that will break all future releases.
  If you need to fix a broken release, it's always easiest to create a new release instead of 
  fixing an existing release.


<!-- The patches end tag is intentionally placed here so the first release will clean up 
     this readme of all developer instructions above. -->
<!-- PATCHES_END -->

### 🛠️ Building locally

- Run `./gradlew buildAndroid`
- The built patches .mpp file is found in `patches/build/libs/patches-*.mpp`
- Patch the mpp file using [Morphe-Desktop](https://github.com/MorpheApp/morphe-desktop)
  like any other patch bundle.

See the [Morphe documentation](https://github.com/MorpheApp/morphe-documentation) for more information.

## 📜 License

UserXYZ Patches are licensed under the [GNU General Public License v3.0](LICENSE)
