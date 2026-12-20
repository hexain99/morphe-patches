package app.crack.extension;

import android.util.Base64;
import android.util.Log;

import androidx.annotation.OptIn;

import com.facebook.react.common.annotations.FrameworkAPI;
import com.facebook.react.modules.systeminfo.ReactNativeVersion;
import com.facebook.react.turbomodule.core.CallInvokerHolderImpl;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPInputStream;

import javax.crypto.Cipher;

import static app.crack.extension.Streams.readAll;

/**
 * Lets injected JavaScript call Java, as {@code palace.native}.
 * <p>
 * {@code palace.native} is CrackBridge, a Nitro module that the extension's native library,
 * {@code libpalace.so}, registers with the app's Nitro Modules and puts on
 * {@code globalThis.__palaceNative} in each React instance's runtime, before the Palace runtime
 * runs. Its methods are those of {@code nitro/src/CrackBridge.nitro.ts}, and each calls the static
 * method of the same name here, with strings as {@code String}, numbers as {@code double},
 * ArrayBuffers as {@code byte[]}, and SQLite values as {@code Object}. A method that answers a
 * Promise runs on a background thread, through {@link #execute}; the others run on the JS thread.
 * What a method throws reaches JavaScript as an Error holding {@link #describe}.
 */
@SuppressWarnings("unused")
@OptIn(markerClass = FrameworkAPI.class)
public final class Bridge {
    private static final String TAG = "CrackInject";
    private static final String LIBRARY = "palace";

    private static final ExecutorService executor = Executors.newCachedThreadPool();
    private static boolean libraryLoaded;

    private Bridge() {
    }

    /**
     * Installs {@code globalThis.__palaceNative} in the runtime of the React instance whose
     * JavaScript call invoker this is. The install is queued on the JS thread, ahead of every script
     * loaded after this call. Without it the app still runs, and {@code palace.native} throws.
     */
    static synchronized void install(CallInvokerHolderImpl jsCallInvokerHolder) {
        try {
            if (!libraryLoaded) {
                System.loadLibrary(LIBRARY);
                libraryLoaded = true;
            }
            Map<String, Object> version = ReactNativeVersion.VERSION;
            installNative(jsCallInvokerHolder, version.get("major") + "." + version.get("minor"));
        } catch (Throwable t) {
            Log.e(TAG, "Cannot install palace.native", t);
        }
    }

    /** Throws when the library is built for another React Native than {@code major.minor}, or another Nitro Modules than the app's. */
    private static native void installNative(CallInvokerHolderImpl jsCallInvokerHolder, String reactNativeVersion);

    /** Runs a task of the native library's and frees it. Call it exactly once per task. */
    private static native void runTask(long task);

    /** Called by the native library on the JS thread. Runs the task on a background thread. */
    static void execute(long task) {
        executor.execute(() -> runTask(task));
    }

    /** Called by the native library with what a method threw. Answers what JavaScript's Error says: the stack trace. */
    static String describe(Throwable t) {
        Log.e(TAG, "A native method failed", t);
        StringWriter stack = new StringWriter();
        t.printStackTrace(new PrintWriter(stack));
        return stack.toString();
    }

    // region CrackBridge's methods

    static void log(String message) {
        Log.i(TAG, "[JS] " + message);
    }

    static boolean fileExists(String path) {
        return file(path).exists();
    }

    static String readFile(String path) throws IOException {
        try (InputStream in = new FileInputStream(file(path))) {
            return new String(readAll(in), StandardCharsets.UTF_8);
        }
    }

    static void writeFile(String path, String text) throws IOException {
        File file = file(path);
        File parent = file.getParentFile();
        //noinspection ResultOfMethodCallIgnored
        if (parent != null) parent.mkdirs();
        // Write a temporary file and rename it, so a crash mid-write never leaves half a file.
        File temp = new File(file.getPath() + ".tmp");
        try (OutputStream out = new FileOutputStream(temp)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
        if (!temp.renameTo(file)) throw new IOException("Cannot replace " + file);
    }

    static boolean deleteFile(String path) {
        return file(path).delete();
    }

    static String[] listFiles(String path) {
        String[] names = file(path).list();
        if (names != null) Arrays.sort(names);
        return names;
    }

    /** The texts the plugin build moves out of a plugin's bytecode, such as crack-inject/texts/<id>.json.gz. */
    static String readAssetText(String name) throws IOException {
        InputStream asset = ScriptLoader.context().getAssets().open(name);
        try (InputStream in = name.endsWith(".gz") ? new GZIPInputStream(asset) : asset) {
            return new String(readAll(in), StandardCharsets.UTF_8);
        }
    }

    static String saveTextToDownloads(String name, String text, String mimeType) throws IOException {
        return DownloadMethods.saveText(name, text, mimeType);
    }

    static int bytecodeVersion() throws IOException {
        return UrlPlugins.bytecodeVersion();
    }

    static int downloadPlugin(String url, String sha256, String id) throws Exception {
        return UrlPlugins.download(url, sha256, id);
    }

    static void runPlugin(String id) throws Exception {
        UrlPlugins.run(id);
    }

    static void hideRecents(boolean hide) {
        RecentsMethods.setHide(hide);
    }

    static byte[] utf8Encode(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    static String utf8Decode(byte[] bytes) {
        return new String(bytes, StandardCharsets.UTF_8);
    }

    static String base64Encode(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.NO_WRAP);
    }

    static byte[] base64Decode(String text) {
        return Base64.decode(text, Base64.DEFAULT);
    }

    static byte[] randomBytes(double count) {
        return BinaryMethods.randomBytes(integer(count));
    }

    static byte[] sha256(byte[] bytes) throws Exception {
        return BinaryMethods.sha256(bytes);
    }

    static byte[] pbkdf2Sha256(byte[] password, byte[] salt, double iterations, double keyBytes) throws Exception {
        return BinaryMethods.pbkdf2Sha256(password, salt, integer(iterations), integer(keyBytes));
    }

    static byte[] aesGcmEncrypt(byte[] key, byte[] iv, byte[] data) throws Exception {
        return BinaryMethods.aesGcm(Cipher.ENCRYPT_MODE, key, iv, data);
    }

    static byte[] aesGcmDecrypt(byte[] key, byte[] iv, byte[] data) throws Exception {
        return BinaryMethods.aesGcm(Cipher.DECRYPT_MODE, key, iv, data);
    }

    static byte[] gzip(byte[] bytes) throws Exception {
        return BinaryMethods.gzip(bytes);
    }

    static byte[] gunzip(byte[] bytes) throws Exception {
        return BinaryMethods.gunzip(bytes);
    }

    /** Answers the column names, a {@code String[]}, then the rows, an {@code Object[][]}. */
    static Object[] dbQuery(String id, String sql, Object[] args, double transaction) throws Exception {
        return DatabaseMethods.query(id, sql, args, transaction(transaction));
    }

    /** Runs each statement of {@code sql} with the arguments at its index in {@code args}. */
    static double dbExecute(String id, String[] sql, Object[][] args, double transaction) throws Exception {
        return DatabaseMethods.execute(id, sql, args, transaction(transaction));
    }

    static double dbBegin(String id) throws Exception {
        return DatabaseMethods.begin(id);
    }

    static void dbCommit(String id, double transaction) throws Exception {
        DatabaseMethods.commit(id, transaction(transaction));
    }

    static void dbRollback(String id, double transaction) throws Exception {
        DatabaseMethods.rollback(id, transaction(transaction));
    }

    static boolean holdBackground(String id, String title) {
        return BackgroundService.hold(id, title);
    }

    static void setBackgroundProgress(String id, String text, double done, double total) {
        BackgroundService.setProgress(id, text, (int) Math.max(0, done), (int) Math.max(0, total));
    }

    static void setBackgroundLink(String id, String link) {
        BackgroundService.setLink(id, link);
    }

    static void releaseBackground(String id) {
        BackgroundService.release(id);
    }

    static boolean ignoresBatteryOptimizations() {
        return BackgroundService.ignoresBatteryOptimizations();
    }

    static void requestIgnoreBatteryOptimizations() {
        BackgroundService.requestIgnoreBatteryOptimizations();
    }

    static boolean embedAvailable() {
        return EmbedMethods.available();
    }

    /** Answers the names of the pack's whole files, a {@code String[]}, then their sizes in bytes, a {@code double[]}. */
    static Object[] embedFiles(String pack) {
        return EmbedMethods.files(pack);
    }

    static void embedDownload(String url, String pack, String file, String sha256) throws Exception {
        EmbedMethods.download(url, pack, file, sha256);
    }

    /** Answers the bytes done and the total, or null when no download of the file runs. */
    static double[] embedProgress(String pack, String file) {
        return EmbedMethods.progress(pack, file);
    }

    static void embedCancel(String pack, String file) {
        EmbedMethods.cancel(pack, file);
    }

    static void embedRemove(String pack) {
        EmbedMethods.remove(pack);
    }

    static void embedLoad(String pack) {
        EmbedMethods.loadPack(pack);
    }

    static void embedUnload() {
        EmbedMethods.unload();
    }

    static float[] embedText(String pack, String text) {
        return EmbedMethods.embedText(pack, text);
    }

    // endregion

    /** JavaScript numbers arrive as doubles. */
    private static int integer(double number) {
        if (number != Math.rint(number) || Math.abs(number) > Integer.MAX_VALUE) {
            throw new IllegalArgumentException("Not an integer: " + number);
        }
        return (int) number;
    }

    private static long transaction(double number) {
        if (number != Math.rint(number) || number < 0 || number >= 0x1p53) {
            throw new IllegalArgumentException("Not a transaction number: " + number);
        }
        return (long) number;
    }

    /** A relative path is resolved against the app's files directory. */
    private static File file(String path) {
        File file = new File(path);
        return file.isAbsolute() ? file : new File(ScriptLoader.context().getFilesDir(), file.getPath());
    }
}
