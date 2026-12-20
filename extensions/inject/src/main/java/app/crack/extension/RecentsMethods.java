package app.crack.extension;

import android.app.Activity;
import android.app.Application;
import android.os.Bundle;
import android.view.Window;
import android.view.WindowManager;

import java.util.Collections;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * Blanks the app's screen in the Recents list while still allowing screenshots.
 * <p>
 * While a script asks for it, each activity gets {@code FLAG_SECURE} when it pauses, before Android
 * takes the picture Recents shows, and loses it again when it resumes. The flag is on only while
 * the app is in the background, so screenshots of the app itself keep working. A flag the activity
 * had already set is left alone.
 */
final class RecentsMethods {
    private static volatile boolean hide;
    private static boolean listening;
    /** Activities this class secured. Touched only on the main thread, where lifecycle callbacks run. */
    private static final Set<Activity> secured = Collections.newSetFromMap(new WeakHashMap<>());

    private RecentsMethods() {
    }

    static synchronized void setHide(boolean hide) {
        RecentsMethods.hide = hide;
        if (!listening && ScriptLoader.context() instanceof Application) {
            ((Application) ScriptLoader.context()).registerActivityLifecycleCallbacks(new Callbacks());
            listening = true;
        }
    }

    private static final class Callbacks implements Application.ActivityLifecycleCallbacks {
        @Override
        public void onActivityPaused(Activity activity) {
            if (!hide) return;
            Window window = activity.getWindow();
            if ((window.getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0) return;
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            secured.add(activity);
        }

        @Override
        public void onActivityResumed(Activity activity) {
            if (secured.remove(activity)) activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }

        @Override
        public void onActivityCreated(Activity activity, Bundle savedInstanceState) {
        }

        @Override
        public void onActivityStarted(Activity activity) {
        }

        @Override
        public void onActivityStopped(Activity activity) {
        }

        @Override
        public void onActivitySaveInstanceState(Activity activity, Bundle outState) {
        }

        @Override
        public void onActivityDestroyed(Activity activity) {
            secured.remove(activity);
        }
    }
}
