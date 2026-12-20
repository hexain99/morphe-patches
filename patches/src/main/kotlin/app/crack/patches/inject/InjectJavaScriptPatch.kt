package app.crack.patches.inject

import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.patch.PatchException
import app.morphe.patcher.patch.patch
import app.morphe.patcher.patch.resourceFile
import app.morphe.patcher.patch.stringOption
import app.morphe.patcher.util.returnEarly
import java.io.File

/** Where the extension looks for the fallback bundle, under `assets/`. */
private const val ASSET_BUNDLE = "assets/crack-inject/bundle.js"

@Suppress("unused")
val injectJavaScriptPatch = patch(
    name = "Inject JavaScript",
    description = "Runs a bundle of your own, such as a Palace plugin that is not part of these patches, " +
        "in Crack's React Native runtime before Crack's bundle: the bundle downloaded from the bundle URL, " +
        "or else the embedded bundle file. Scripts are written against the Palace runtime, globalThis.palace, " +
        "which finds and hooks Crack's modules and calls Java. Not needed for this file's own features.",
    default = false,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    // Palace's extension runs the scripts this patch embeds or downloads.
    dependsOn(palacePatch)

    val bundleUrl by stringOption(
        key = "bundleUrl",
        title = "Bundle URL",
        description = "URL of a JavaScript or Hermes bytecode bundle to download at every launch and run " +
            "before Crack's bundle, instead of the embedded bundle file when the download succeeds.",
        validator = { it.isNullOrEmpty() || it.startsWith("https://") || it.startsWith("http://") },
    )

    val bundleFile by stringOption(
        key = "bundleFile",
        title = "Embedded bundle file",
        description = "Path, on the device or computer doing the patching, of a JavaScript or Hermes " +
            "bytecode file to embed in the app. It runs when no downloaded bundle exists. " +
            "Set this, the bundle URL, or both.",
    )

    execute {
        val path = bundleFile
        if (path.isNullOrEmpty() && bundleUrl.isNullOrEmpty()) {
            throw PatchException("Inject JavaScript needs an embedded bundle file or a bundle URL")
        }
        if (!path.isNullOrEmpty()) {
            val source = File(path)
            if (!source.isFile) throw PatchException("Embedded bundle file not found: $path")
            source.copyTo(resourceFile(ASSET_BUNDLE, false), overwrite = true)
        }

        BundleUrlFingerprint.method.returnEarly(bundleUrl.orEmpty())
    }
}
