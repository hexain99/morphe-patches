package app.crack.patches.chat

import app.crack.patches.palace.embedPalacePlugin
import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.patch.patch

/**
 * Adds tags, a memo, and linked stories to the user's chat profiles, and search and filters by them wherever a
 * profile is picked for a chat.
 *
 * The feature is the Palace plugin `profile-editor` in `crack/plugins`, which keeps what it adds on the device.
 */
@Suppress("unused")
val profileEditorPatch = patch(
    name = "Profile editor",
    description = "Adds tags, a private memo, and linked stories to your chat profiles, and finds profiles by them " +
        "when you pick one for a chat.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    dependsOn(palacePatch)

    execute {
        embedPalacePlugin("profile-editor")
    }
}
