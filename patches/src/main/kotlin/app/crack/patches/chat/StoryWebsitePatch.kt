package app.crack.patches.chat

import app.crack.patches.misc.qualityOfLifePatch
import app.crack.patches.palace.embedPalacePlugin
import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.patch.patch

/**
 * Opens a story's website inside the app, from a button in the header of the story's chats.
 *
 * The Palace plugin `story-page` in `crack/plugins` does the work. Its switch, off at first, is on the screen of the
 * plugin `qol`, so this patch brings Quality of life with it.
 */
@Suppress("unused")
val storyWebsitePatch = patch(
    name = "Story website",
    description = "Adds a button to story chats that opens the website the story's author linked, over the chat. " +
        "Includes Quality of life, whose settings under \"편의 기능\" turn it on.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    dependsOn(palacePatch, qualityOfLifePatch)

    execute {
        embedPalacePlugin("story-page")
    }
}
