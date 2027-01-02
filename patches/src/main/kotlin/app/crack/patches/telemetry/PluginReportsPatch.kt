package app.crack.patches.telemetry

import app.crack.patches.palace.embedPalacePlugin
import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.patch.patch

/**
 * Reports each start of the app, which plugins of this patches file run in it, at most once a day, each
 * opening of a screen of theirs, and the errors in their code, with the versions of Crack, its JavaScript
 * bundle, and Android and the CPU architecture, to the PostHog project whose token the plugins were built with.
 * Leaving the patch out leaves out the plugin that reports. One built without a token does nothing.
 */
@Suppress("unused")
val pluginReportsPatch = patch(
    name = "Plugin usage and error reports",
    description = "Reports each start of the app, which of these patches' plugins run, once a day, which of their screens you open, and errors in their code to the patches' developers through PostHog, under your Crack user ID, which they have PostHog hash before storing it, and a random install ID. Each report also has your versions of Crack and Android and your phone's CPU type. Never sends chats or other account data. Turn off to send nothing.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    dependsOn(palacePatch)

    execute { embedPalacePlugin("plugin-reports") }
}
