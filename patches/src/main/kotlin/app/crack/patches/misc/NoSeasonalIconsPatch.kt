package app.crack.patches.misc

import app.crack.patches.palace.embedPalacePlugin
import app.crack.patches.palace.palacePatch
import app.crack.patches.shared.Constants.COMPATIBILITY_CRACK
import app.morphe.patcher.patch.patch

/**
 * Keeps the usual launcher icon when the server turns on a seasonal icon, such as Christmas or Halloween.
 *
 * Crack switches launcher aliases from JavaScript, so the Palace plugin `no-seasonal-icons` in
 * `crack/plugins` does the work. The seasonal aliases, such as `MainActivityChristmas`, stay in the
 * manifest: removing one would leave a phone that already shows that icon with no launcher entry,
 * since `MainActivityDefault` is disabled there until Crack switches back.
 */
@Suppress("unused")
val noSeasonalIconsPatch = patch(
    name = "No seasonal app icons",
    description = "Keeps Crack's usual launcher icon instead of seasonal icons such as Christmas and " +
        "Halloween, and puts the usual icon back on a phone that already shows a seasonal one.",
    default = true,
) {
    compatibleWith(COMPATIBILITY_CRACK)

    dependsOn(palacePatch)

    execute {
        embedPalacePlugin("no-seasonal-icons")
    }
}
