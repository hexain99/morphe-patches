package app.hexain99.patches.twitter.shared

import app.morphe.patcher.patch.ApkFileType
import app.morphe.patcher.patch.AppTarget
import app.morphe.patcher.patch.Compatibility

object Constants {
    /**
     * Matches Piko's Twitter compatibility (crimera/piko, `COMPATIBILITY_X`),
     * so Morphe Manager offers both bundles for the same app and version.
     * When Piko moves to a new app version, update [AppTarget.version] here too.
     */
    val COMPATIBILITY_TWITTER = Compatibility(
        name = "Twitter",
        packageName = "com.twitter.android",
        apkFileType = ApkFileType.APKM,
        appIconColor = 0x000000,
        targets = listOf(
            AppTarget(
                version = "12.19.1-release.0",
            ),
        ),
    )

    /**
     * Extension classes live under their own package so they never collide with
     * Piko's extension classes (`app.morphe.extension.*`) when both bundles are applied.
     */
    const val EXTENSION_PACKAGE = "Lapp/hexain99/extension/twitter"
}
