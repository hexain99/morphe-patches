package app.crack.patches.memory

import app.crack.patches.palace.AI_PLUGIN
import app.crack.patches.palace.embedEncoderLibrary
import app.crack.patches.palace.embedPalacePlugin
import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.patch.patch
import app.morphe.patcher.patch.stringOption

/**
 * Adds Hyperthymesia, a memory plugin a story chat can use in place of the lore injector.
 *
 * The feature is the Palace plugin `hyperthymesia` in `crack/plugins`. A chat opts in from its own
 * settings screen, and the lore injector then leaves that chat alone. Without the lore injector in
 * the build, every story chat uses it and there is no opt-in. The plugin keeps the chat's
 * choice and the rules the player writes for it, in its own database, and previews above the chat's
 * input which of them a draft calls for. A chat can also allow reminders in its messages, and allow
 * a model to read its completed turns through the `ai` plugin, which this patch embeds too.
 */
@Suppress("unused")
val hyperthymesiaPatch = patch(
    name = "Hyperthymesia",
    description = "Adds a memory plugin that a story chat can choose in place of the lore injector, from the " +
        "chat's settings, or that every story chat uses when Lore injector is not applied. A chat can opt in, " +
        "keep rules, preview and send them as reminders, and let a model of an AI " +
        "connection learn from its completed turns in the background; each of these is off until the chat turns it on.",
    default = false,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    dependsOn(palacePatch)

    val encoderPacksUrl by stringOption(
        key = "encoderPacksUrl",
        title = "Encoder packs URL",
        description = "HTTPS URL of the directory the plugin downloads its on-device encoder models from, as " +
            "<URL>/<pack>/<file>, when the player asks for one in the chat's settings. Leave empty to offer no download.",
        validator = { it.isNullOrEmpty() || it.startsWith("https://") },
    )

    execute {
        embedPalacePlugin("hyperthymesia", encoderPacksUrl.takeUnless { it.isNullOrEmpty() }?.let { mapOf("encoderPacksUrl" to it) } ?: emptyMap())
        embedPalacePlugin(AI_PLUGIN)
        // The on-device text encoders the plugin searches by meaning with, once the player downloads a model.
        embedEncoderLibrary()
    }
}
