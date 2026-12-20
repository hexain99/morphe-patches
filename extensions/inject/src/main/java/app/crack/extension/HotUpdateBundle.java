package app.crack.extension;

/**
 * Which bundle hot-updater's {@code prepareLaunch} launches in a patched Crack.
 * <p>
 * The Disable hot updates patch makes {@code prepareLaunch} ask {@link #launchesApkBundle} before it
 * chooses a bundle. The Pin last-known-good bundle patch, which has hot-updater download one bundle
 * and launch it from its own store, replaces the answer with false.
 */
@SuppressWarnings("unused")
public final class HotUpdateBundle {
    private HotUpdateBundle() {
    }

    /** Whether Crack launches the bundle in the APK, whatever hot-updater downloaded earlier. */
    public static boolean launchesApkBundle() {
        return true;
    }
}
