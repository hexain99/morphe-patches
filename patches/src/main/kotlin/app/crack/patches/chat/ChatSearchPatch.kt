package app.crack.patches.chat

import app.crack.patches.palace.embedPalacePlugin
import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.patch.patch

/**
 * Searches the messages of all story and character chats at once.
 *
 * The Palace plugin `chat-search` in `crack/plugins` adds the button to the chat list, keeps the
 * messages it searches on the device, and opens a chat at the message found.
 */
@Suppress("unused")
val chatSearchPatch = patch(
    name = "Chat search",
    description = "Adds a search button to the chat list that searches every message of all your story and character chats, and opens the chat at the message you pick.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    dependsOn(palacePatch)

    execute {
        embedPalacePlugin("chat-search")
    }
}
