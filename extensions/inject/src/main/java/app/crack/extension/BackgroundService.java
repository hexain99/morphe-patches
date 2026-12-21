package app.crack.extension;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import com.facebook.react.ReactApplication;
import com.facebook.react.ReactHost;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactContext;
import com.facebook.react.jstasks.HeadlessJsTaskConfig;
import com.facebook.react.jstasks.HeadlessJsTaskContext;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Keeps the app running while a script's task does, also after the user leaves the app.
 * <p>
 * Android freezes an app's process soon after it leaves the foreground, which cuts off the requests
 * a script waits on, such as a model call. While any task holds it, this foreground service keeps
 * the process running and the CPU awake, and Android shows its notification. It also runs the
 * headless JS task {@code PalaceKeepRunning}, which Palace registers: React Native pauses
 * JavaScript timers when the app leaves the foreground unless a headless task runs. A script holds it with
 * {@code holdBackground(id, title)}, which answers whether Android let the service start,
 * says what it is doing and which page a tap opens with {@code setBackgroundProgress} and {@code setBackgroundLink},
 * and lets go with {@code releaseBackground(id)}. Android lets an app start it only while the
 * app is in the foreground, so a task holds it when it starts.
 * <p>
 * The patch declares the service with the {@code dataSync} type. From Android 15 on, Android allows
 * such a service six hours a day; after that it stops, and a task still going is frozen as before.
 */
public final class BackgroundService extends Service {
    private static final String TAG = "CrackInject";
    private static final String CHANNEL = "crack_inject_background";
    private static final int NOTIFICATION_ID = 0x7a1ace;
    /** A wake lock that is never released by mistake still ends. */
    private static final long WAKE_LOCK_TIMEOUT_MS = 6 * 60 * 60 * 1000L;

    /** Android drops a notification's updates beyond a few a second, which could lose the last one. */
    private static final long UPDATE_INTERVAL_MS = 1000;

    /** What a task holding the service shows. Guarded by the class. */
    private static final class Task {
        final String title;
        /** What the task is doing now, or null. */
        String text;
        /** How far it is, when it counts its steps: {@code done} of {@code total}, or 0 of 0. */
        int done, total;
        /** The page a tap on the notification opens, or null for the app as the user left it. */
        String link;

        Task(String title) {
            this.title = title;
        }
    }

    /** The tasks holding the service, by ID. Guarded by the class. */
    private static final Map<String, Task> tasks = new LinkedHashMap<>();
    /** The service while it is in the foreground. Guarded by the class. */
    private static BackgroundService running;
    /** Whether the service was asked to start and has not run its start command yet. Guarded by the class. */
    private static boolean starting;

    private static final String HEADLESS_TASK = "PalaceKeepRunning";
    private static final Handler main = new Handler(Looper.getMainLooper());
    /** The running headless task and the context it runs in. Touched only on the main thread. */
    private static HeadlessJsTaskContext headless;
    private static int headlessTask;

    private PowerManager.WakeLock wakeLock;
    private int lastStartId;
    /** When the notification last changed, and whether a change waits to show. Guarded by the class. */
    private long shownAt;
    private boolean showPending;

    static synchronized boolean hold(String id, String title) {
        tasks.put(id, new Task(title));
        syncHeadlessTask();
        if (running != null) {
            running.show();
            return true;
        }
        if (starting) return true;
        Context context = ScriptLoader.context();
        Intent intent = new Intent(context, BackgroundService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
            else context.startService(intent);
        } catch (RuntimeException e) {
            // Android refuses while the app is in the background (ForegroundServiceStartNotAllowedException).
            Log.w(TAG, "Cannot keep the app running for " + id, e);
            tasks.remove(id);
            return false;
        }
        starting = true;
        return true;
    }

    /** What a task is doing now, and how far it is when it counts its steps: {@code done} of {@code total}, or 0 of 0. */
    static synchronized void setProgress(String id, String text, int done, int total) {
        Task task = tasks.get(id);
        if (task == null) return;
        task.text = text;
        task.done = done;
        task.total = total;
        if (running != null) running.show();
    }

    /** The page a tap on a task's notification opens. */
    static synchronized void setLink(String id, String link) {
        Task task = tasks.get(id);
        if (task == null) return;
        task.link = link;
        if (running != null) running.show();
    }

    static synchronized void release(String id) {
        if (tasks.remove(id) == null) return;
        syncHeadlessTask();
        if (running == null) return;
        if (tasks.isEmpty()) running.finish();
        else running.show();
    }

    /**
     * Whether Android exempts the app from battery optimization. Without the exemption, Doze and the
     * phone maker's own battery savers may still stop the app while the service runs.
     */
    static boolean ignoresBatteryOptimizations() {
        Context context = ScriptLoader.context();
        PowerManager power = (PowerManager) context.getSystemService(POWER_SERVICE);
        return power.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    /**
     * Opens Android's dialog that asks the user to exempt the app, which needs the permission
     * REQUEST_IGNORE_BATTERY_OPTIMIZATIONS the patch declares. A phone without that dialog gets the
     * list of exempt apps, and one without either the app's own settings.
     */
    @SuppressLint("BatteryLife")
    static void requestIgnoreBatteryOptimizations() {
        Context context = ScriptLoader.context();
        Uri app = Uri.parse("package:" + context.getPackageName());
        Intent[] intents = {
                new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, app),
                new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS),
                new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app),
        };
        for (int i = 0; ; i++) {
            try {
                context.startActivity(intents[i].addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return;
            } catch (ActivityNotFoundException e) {
                if (i == intents.length - 1) throw e;
            }
        }
    }

    /** Runs the headless task while any task holds the service, on the main thread as React Native requires. */
    private static void syncHeadlessTask() {
        main.post(() -> {
            boolean wanted;
            synchronized (BackgroundService.class) {
                wanted = !tasks.isEmpty();
            }
            if (wanted == (headless != null)) return;
            try {
                if (wanted) {
                    HeadlessJsTaskContext context = HeadlessJsTaskContext.getInstance(reactContext());
                    headlessTask = context.startTask(new HeadlessJsTaskConfig(HEADLESS_TASK, Arguments.createMap(), 0, true));
                    headless = context;
                } else {
                    HeadlessJsTaskContext context = headless;
                    headless = null;
                    context.finishTask(headlessTask);
                }
            } catch (Throwable t) {
                Log.w(TAG, "Cannot keep JavaScript timers running", t);
            }
        });
    }

    /** The React context the app runs in now, from its React host. */
    private static ReactContext reactContext() {
        ReactHost host = ((ReactApplication) ScriptLoader.context()).getReactHost();
        ReactContext context = host != null ? host.getCurrentReactContext() : null;
        if (context == null) throw new IllegalStateException("React has not started");
        return context;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        synchronized (BackgroundService.class) {
            starting = false;
            lastStartId = startId;
            // Android requires the foreground even when every task let go before the service started.
            try {
                Notification notification = notification();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
            } catch (RuntimeException e) {
                Log.e(TAG, "Cannot keep the app running", e);
                stopSelf(startId);
                return START_NOT_STICKY;
            }
            running = this;
            if (wakeLock == null) {
                PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
                wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "CrackInject:background");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
            }
            if (tasks.isEmpty()) finish();
        }
        // An app that Android killed has no tasks left to run.
        return START_NOT_STICKY;
    }

    /** Called by Android 15 and later when the day's time for the service is up. */
    @SuppressWarnings("unused")
    public void onTimeout(int startId, int foregroundServiceType) {
        Log.w(TAG, "Android stopped keeping the app running: the day's time is up");
        synchronized (BackgroundService.class) {
            finish();
        }
    }

    @Override
    public void onDestroy() {
        synchronized (BackgroundService.class) {
            if (running == this) running = null;
            releaseWakeLock();
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** Leaves the foreground and stops, unless a newer start is on its way. Called with the class locked. */
    private void finish() {
        if (running == this) running = null;
        releaseWakeLock();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        stopSelfResult(lastStartId);
    }

    private void releaseWakeLock() {
        if (wakeLock == null) return;
        if (wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
    }

    /**
     * Shows the tasks holding the service now. Called with the class locked. Crack's manifest asks for
     * POST_NOTIFICATIONS; without it Android still runs the service and only hides its notification.
     */
    @SuppressLint("NotificationPermission")
    private void show() {
        if (showPending) return;
        long wait = shownAt + UPDATE_INTERVAL_MS - SystemClock.elapsedRealtime();
        if (wait > 0) {
            // The change shows once the interval is up, with whatever changed in between.
            showPending = true;
            main.postDelayed(() -> {
                synchronized (BackgroundService.class) {
                    showPending = false;
                    if (running == this) show();
                }
            }, wait);
            return;
        }
        shownAt = SystemClock.elapsedRealtime();
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        manager.notify(NOTIFICATION_ID, notification());
    }

    /**
     * Shows the oldest task: a task's own steps, such as its model calls, hold the service too. Its
     * title, what it is doing, a bar when it counts its steps, and a tap opens its page, which Crack
     * opens as it opens a link to it. Called with the class locked.
     */
    private Notification notification() {
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "백그라운드 작업", NotificationManager.IMPORTANCE_LOW));
            builder = new Notification.Builder(this, CHANNEL);
        } else {
            //noinspection deprecation
            builder = new Notification.Builder(this).setPriority(Notification.PRIORITY_LOW);
        }
        Task task = tasks.isEmpty() ? new Task("작업 마무리 중") : tasks.values().iterator().next();
        builder.setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle(task.title)
                .setContentText(task.text != null ? task.text : "앱을 나가도 계속 진행됩니다")
                .setOngoing(true)
                .setOnlyAlertOnce(true);
        if (task.total > 0) builder.setProgress(task.total, Math.min(task.done, task.total), false);
        Intent open = openIntent(task.link);
        if (open != null) {
            builder.setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        return builder.build();
    }

    /** What a tap opens: the link in Crack's own activity that takes such links, or else the app as the user left it. */
    private Intent openIntent(String link) {
        if (link != null) {
            Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(getPackageName()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (view.resolveActivity(getPackageManager()) != null) return view;
        }
        return getPackageManager().getLaunchIntentForPackage(getPackageName());
    }
}
