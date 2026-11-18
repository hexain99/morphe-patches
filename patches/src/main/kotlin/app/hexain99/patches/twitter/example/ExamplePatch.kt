package app.hexain99.patches.twitter.example

import app.hexain99.patches.twitter.misc.extension.extensionPatch
import app.hexain99.patches.twitter.shared.Constants.COMPATIBILITY_TWITTER
import app.morphe.patcher.patch.patch

/**
 * Starting point for new patches: it only loads the extension, which logs
 * "Extension loaded" (tag `hexain99`) when the app starts.
 * Replace it with your first real patch.
 */
@Suppress("unused")
val examplePatch = patch(
    name = "Example patch",
    description = "Loads this bundle's extension, which logs a message when the app starts.",
    default = false,
) {
    compatibleWith(COMPATIBILITY_TWITTER)

    dependsOn(extensionPatch)
}
