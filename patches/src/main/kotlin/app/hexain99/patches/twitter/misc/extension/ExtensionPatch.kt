package app.hexain99.patches.twitter.misc.extension

import app.hexain99.patches.twitter.shared.Constants.EXTENSION_PACKAGE
import app.morphe.patcher.Fingerprint
import app.morphe.patcher.extensions.InstructionExtensions.addInstruction
import app.morphe.patcher.patch.patch

/**
 * Same hook point Piko uses for its own extension (`twitterInitHook`).
 * Both bundles insert at index 0, so the hooks coexist in either patching order.
 */
internal object ApplicationOnCreateFingerprint : Fingerprint(
    superclass = "Landroid/app/Application;",
    name = "onCreate",
    returnType = "V",
    parameters = listOf(),
)

/**
 * Adds this bundle's extension and gives it the application context at startup.
 * Every patch that calls extension code must depend on this patch.
 */
val extensionPatch = patch {
    extendWith("extensions/twitter.mpe")

    execute {
        ApplicationOnCreateFingerprint.method.addInstruction(
            0,
            "invoke-static { p0 }, $EXTENSION_PACKAGE/Utils;->onCreate(Landroid/app/Application;)V",
        )
    }
}
