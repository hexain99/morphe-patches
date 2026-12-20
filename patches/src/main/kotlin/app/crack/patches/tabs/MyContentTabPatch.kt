package app.crack.patches.tabs

import app.crack.patches.palace.embedPalacePlugin
import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.patch.patch

/**
 * Replaces the 쿠지 tab of the bottom tab bar with a 내 작품 tab.
 *
 * Crack's application logic is JavaScript, so the feature is the Palace plugin
 * `my-content-tab` in `crack/plugins`. This patch embeds it.
 */
@Suppress("unused")
val myContentTabPatch = patch(
    name = "My works tab instead of Kuji",
    description = "Removes the 쿠지 tab from the bottom bar and adds a 내 작품 tab in its place.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    dependsOn(palacePatch)

    execute {
        embedPalacePlugin("my-content-tab")
    }
}
