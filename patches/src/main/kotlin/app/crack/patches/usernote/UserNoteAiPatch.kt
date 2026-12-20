package app.crack.patches.usernote

import app.crack.patches.palace.AI_PLUGIN
import app.crack.patches.palace.embedPalacePlugin
import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.patch.patch

/**
 * Adds AI writing, compression, and review to the user note screen, a port of the userscript
 * "Crack 유저노트 AI 정리·압축기".
 *
 * The feature is the Palace plugin `usernote-ai` in `crack/plugins`, which calls models through the `ai` plugin,
 * with one of the credentials that plugin holds for all plugins. Both store their data through the
 * `palace.native` bridge of the Palace extension.
 */
@Suppress("unused")
val userNoteAiPatch = patch(
    name = "User note AI",
    description = "Adds a section under the user note that compresses and reviews the note with your own " +
        "Gemini, DeepSeek, OpenAI-compatible, or Firebase AI Logic key, ported from the userscript " +
        "Crack 유저노트 AI 정리·압축기.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    dependsOn(palacePatch)

    execute {
        embedPalacePlugin(AI_PLUGIN)
        embedPalacePlugin("usernote-ai")
    }
}
