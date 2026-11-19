package app.hexain99.extension.newx;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.os.Bundle;
import android.util.Log;

import java.lang.ref.WeakReference;

@SuppressWarnings("unused")
public final class Utils {
    private static final String TAG = "hexain99";

    private static Context context;

    private Utils() {
    }

    /**
     * Called by the extension patch at the start of {@code Application.onCreate()}.
     */
    public static void onCreate(Application application) {
        context = application;
        application.registerActivityLifecycleCallbacks(new ActivityTracker());
        Log.i(TAG, "Extension loaded");
    }

    public static Context getContext() {
        return context;
    }

    /**
     * The activity in the foreground, or null when none is resumed.
     */
    public static Activity getResumedActivity() {
        return resumedActivity != null ? resumedActivity.get() : null;
    }

    private static WeakReference<Activity> resumedActivity;

    private static final class ActivityTracker implements Application.ActivityLifecycleCallbacks {
        @Override
        public void onActivityResumed(Activity activity) {
            resumedActivity = new WeakReference<>(activity);
        }

        @Override
        public void onActivityPaused(Activity activity) {
            if (getResumedActivity() == activity) resumedActivity = null;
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
        }
    }
}
