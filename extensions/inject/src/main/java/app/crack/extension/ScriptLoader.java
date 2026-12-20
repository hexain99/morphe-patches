package app.crack.extension;

import android.content.Context;
import android.content.res.AssetManager;
import android.util.Log;

import androidx.annotation.OptIn;

import com.facebook.react.bridge.JSBundleLoaderDelegate;
import com.facebook.react.common.annotations.FrameworkAPI;
import com.facebook.react.turbomodule.core.CallInvokerHolderImpl;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * Runs extra JavaScript in Crack's Hermes runtime right before Crack's own bundle,
 * the way Revenge's script loader does for Discord.
 * <p>
 * The patch calls {@link #onApplicationCreate} from {@code MainApplication.onCreate()}, and
 * {@link #beforeBundle} at the start of {@code loadScriptFromAssets} and {@code loadScriptFromFile}
 * of the {@code JSBundleLoaderDelegate} that {@code ReactInstance.loadJSBundle} creates, with that
 * instance's JavaScript call invoker.
 * Scripts run in this order, each through the same delegate, so React Native queues them on the
 * JS thread ahead of Crack's bundle:
 * <ol>
 *     <li>The Palace runtime, {@code assets/crack-inject/palace.hbc}. It defines {@code globalThis.palace}.</li>
 *     <li>Every chunk in {@code assets/crack-inject/chunks/}: code that several plugins share, built once.
 *     A chunk only registers with {@code palace.chunks} and runs when a plugin first requires it.</li>
 *     <li>Every Palace plugin other patches embed in {@code assets/crack-inject/plugins/}, sorted by name.</li>
 *     <li>Every enabled plugin the user installed from a URL ({@link UrlPlugins}), in the order of its index.</li>
 *     <li>Every file in {@code files/crack-inject/preloads/}, sorted by name.</li>
 *     <li>The bundle downloaded from the patch's bundle URL, cached at {@code cache/crack-inject/bundle.js}.</li>
 *     <li>Otherwise, the bundle the patch embedded at {@code assets/crack-inject/bundle.js}.</li>
 * </ol>
 * A script may be JavaScript source or Hermes bytecode.
 */
@SuppressWarnings("unused")
@OptIn(markerClass = FrameworkAPI.class)
public final class ScriptLoader {
    private static final String TAG = "CrackInject";
    private static final String ASSET_PALACE = "crack-inject/palace.hbc";
    private static final String ASSET_CHUNKS = "crack-inject/chunks";
    private static final String ASSET_PLUGINS = "crack-inject/plugins";
    private static final String ASSET_BUNDLE = "crack-inject/bundle.js";
    private static final int DOWNLOAD_TIMEOUT_MS = 10_000;
    private static final int CACHED_DOWNLOAD_TIMEOUT_MS = 5_000;

    private static Context context;
    private static Thread download;
    /** True while this class runs scripts through the delegate, whose hook calls back in here. */
    private static boolean injecting;
    /**
     * The delegate of the React instance that loaded a bundle last, for {@link #runNow}. It holds
     * that instance, which the app keeps for as long as it runs or until it reloads into a new one.
     */
    private static volatile JSBundleLoaderDelegate liveDelegate;

    static Context context() {
        return context;
    }

    /** The patch replaces this with the bundle URL option. */
    private static String bundleUrl() {
        return "";
    }

    public static void onApplicationCreate(Context appContext) {
        context = appContext.getApplicationContext() != null ? appContext.getApplicationContext() : appContext;
        String url = bundleUrl();
        if (url == null || url.isEmpty()) return;

        // Start as soon as there is a context, so a new bundle can run in this launch.
        download = new Thread(() -> downloadBundle(url), "CrackInject-download");
        download.start();
    }

    public static void beforeBundle(JSBundleLoaderDelegate delegate, CallInvokerHolderImpl jsCallInvokerHolder) {
        if (injecting) return;
        if (context == null) {
            Log.e(TAG, "No context, skipping injection");
            return;
        }

        injecting = true;
        try {
            // palace.native's Nitro module, which the Palace runtime looks for.
            Bridge.install(jsCallInvokerHolder);
            // Defines globalThis.palace for the scripts that follow.
            runAsset(delegate, ASSET_PALACE);
            runAssets(delegate, ASSET_CHUNKS);
            runAssets(delegate, ASSET_PLUGINS);
            for (File plugin : UrlPlugins.enabled()) runFile(delegate, plugin);

            File[] preloads = new File(context.getFilesDir(), "crack-inject/preloads").listFiles(File::isFile);
            if (preloads != null) {
                Arrays.sort(preloads);
                for (File preload : preloads) runFile(delegate, preload);
            }

            File bundle = cachedBundle();
            awaitDownload(bundle.isFile() ? CACHED_DOWNLOAD_TIMEOUT_MS : DOWNLOAD_TIMEOUT_MS);
            if (bundle.isFile()) {
                runFile(delegate, bundle);
            } else if (hasAsset(ASSET_BUNDLE)) {
                runAsset(delegate, ASSET_BUNDLE);
            }
        } catch (Throwable t) {
            // Never stop Crack's own bundle from loading.
            Log.e(TAG, "Injection failed", t);
        } finally {
            injecting = false;
            liveDelegate = delegate;
        }
    }

    /**
     * Runs a script in the running app, after Crack's bundle. React Native queues it on the JS
     * thread, so this returns before the script ran.
     * <p>
     * {@code loadScriptFromFile} would also make the script's path the app's source URL, which
     * React Native resolves a downloaded bundle's images against. {@code loadSplitBundleFromFile}
     * only loads the file.
     */
    static void runNow(File file) throws Exception {
        JSBundleLoaderDelegate delegate = liveDelegate;
        if (delegate == null) throw new IllegalStateException("No bundle has loaded yet");
        Log.i(TAG, "Running " + file + " in the running app");
        delegate.loadSplitBundleFromFile(file.getAbsolutePath(), file.getAbsolutePath());
    }

    private static void runFile(JSBundleLoaderDelegate delegate, File file) throws Exception {
        Log.i(TAG, "Running " + file);
        delegate.loadScriptFromFile(file.getAbsolutePath(), file.getAbsolutePath(), false);
    }

    private static void runAsset(JSBundleLoaderDelegate delegate, String name) throws Exception {
        Log.i(TAG, "Running assets://" + name);
        delegate.loadScriptFromAssets(context.getAssets(), "assets://" + name, false);
    }

    /** Runs every script in an assets directory, sorted by name. */
    private static void runAssets(JSBundleLoaderDelegate delegate, String directory) throws Exception {
        String[] names = context.getAssets().list(directory);
        if (names == null) return;
        Arrays.sort(names);
        for (String name : names) runAsset(delegate, directory + "/" + name);
    }

    private static boolean hasAsset(String name) {
        try (InputStream ignored = context.getAssets().open(name)) {
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static File cachedBundle() {
        return new File(context.getCacheDir(), "crack-inject/bundle.js");
    }

    private static void awaitDownload(int timeoutMs) {
        Thread thread = download;
        if (thread == null) return;
        try {
            thread.join(timeoutMs);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        if (thread.isAlive()) Log.w(TAG, "Bundle download timed out, using what is on disk");
    }

    /** Downloads the bundle with a conditional GET, so an unchanged bundle costs one 304 response. */
    private static void downloadBundle(String url) {
        File bundle = cachedBundle();
        File etag = new File(bundle.getParentFile(), "bundle.etag");
        HttpURLConnection connection = null;
        try {
            //noinspection ResultOfMethodCallIgnored
            bundle.getParentFile().mkdirs();
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(DOWNLOAD_TIMEOUT_MS);
            connection.setReadTimeout(DOWNLOAD_TIMEOUT_MS);
            if (bundle.isFile() && etag.isFile()) {
                connection.setRequestProperty("If-None-Match", readText(etag));
            }

            int code = connection.getResponseCode();
            if (code == HttpURLConnection.HTTP_NOT_MODIFIED) {
                Log.i(TAG, "Bundle is up to date");
                return;
            }
            if (code != HttpURLConnection.HTTP_OK) {
                Log.e(TAG, "Bundle download failed with HTTP " + code);
                return;
            }

            // Write to a temporary file so a cut-off download never replaces a working bundle.
            File temp = new File(bundle.getParentFile(), "bundle.js.tmp");
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(temp)) {
                Streams.copy(in, out);
            }
            if (!temp.renameTo(bundle)) throw new IOException("Cannot replace " + bundle);

            String newEtag = connection.getHeaderField("ETag");
            if (newEtag != null) {
                writeText(etag, newEtag);
            } else {
                //noinspection ResultOfMethodCallIgnored
                etag.delete();
            }
            Log.i(TAG, "Downloaded bundle from " + url);
        } catch (Exception e) {
            Log.e(TAG, "Bundle download failed", e);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String readText(File file) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            return new String(Streams.readAll(in), StandardCharsets.UTF_8);
        }
    }

    private static void writeText(File file, String text) throws IOException {
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }
}
