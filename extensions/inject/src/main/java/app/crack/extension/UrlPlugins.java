package app.crack.extension;

import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Palace plugins the user installed in the app from a URL, kept in
 * {@code files/crack-inject/url-plugins/}:
 * <ul>
 *     <li>{@code index.json}, the only record of what is installed:
 *     {@code { "plugins": [{ "id", "sha256", "enabled", ... }] }}. The plugin manager, a Palace
 *     plugin, writes it; this class only reads it.</li>
 *     <li>{@code <id>/<sha256>.hbc}, a plugin's Hermes bytecode, named by its SHA-256.</li>
 * </ul>
 * {@link ScriptLoader} runs every enabled plugin of the index before Crack's bundle. The plugin
 * manager reaches the rest through {@link Bridge}:
 * <ul>
 *     <li>{@code pluginStatus()}: {@code { bytecodeVersion }}, the Hermes bytecode version this app
 *     runs.</li>
 *     <li>{@code downloadPlugin(url, sha256, id)}: downloads a plugin and keeps it only when it has
 *     that SHA-256 and is bytecode of this app's version. Answers its size.</li>
 *     <li>{@code runPlugin(id)}: runs the plugin the index names in the running app.</li>
 * </ul>
 */
final class UrlPlugins {
    private static final String TAG = "CrackInject";
    private static final String DIRECTORY = "crack-inject/url-plugins";
    private static final Pattern ID = Pattern.compile("[a-z0-9][a-z0-9-]{0,63}");
    private static final Pattern SHA256 = Pattern.compile("[0-9a-f]{64}");
    /** The first eight bytes of Hermes bytecode, as a little-endian number. */
    private static final long HERMES_MAGIC = 0x1F1903C103BC1FC6L;
    /** The magic number, the version, the source hash, and the file's length. */
    private static final int HEADER_BYTES = 36;
    private static final int MAX_BYTES = 16 << 20;
    private static final int TIMEOUT_MS = 20_000;

    private UrlPlugins() {
    }

    /** Runs the plugin the index names in the running app. */
    static void run(String id) throws Exception {
        File file = installed(id);
        check(file);
        ScriptLoader.runNow(file);
    }

    /** The files of the enabled plugins, in the index's order. A plugin that cannot run is skipped. */
    static List<File> enabled() {
        List<File> files = new ArrayList<>();
        File index = new File(directory(), "index.json");
        if (!index.isFile()) return files;
        try {
            JSONArray plugins = new JSONObject(readText(index)).getJSONArray("plugins");
            for (int i = 0; i < plugins.length(); i++) {
                JSONObject plugin = plugins.getJSONObject(i);
                if (!plugin.optBoolean("enabled")) continue;
                try {
                    File file = file(plugin.getString("id"), plugin.getString("sha256"));
                    check(file);
                    files.add(file);
                } catch (Exception e) {
                    Log.e(TAG, "Skipping URL plugin " + plugin.optString("id"), e);
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "Cannot read " + index, e);
        }
        return files;
    }

    /** The file of the plugin as the index names it, enabled or not. */
    private static File installed(String id) throws Exception {
        JSONArray plugins = new JSONObject(readText(new File(directory(), "index.json"))).getJSONArray("plugins");
        for (int i = 0; i < plugins.length(); i++) {
            JSONObject plugin = plugins.getJSONObject(i);
            if (id.equals(plugin.optString("id"))) return file(id, plugin.getString("sha256"));
        }
        throw new IllegalArgumentException("No URL plugin " + id);
    }

    static int download(String url, String sha256, String id) throws Exception {
        if (!url.startsWith("https://")) throw new IllegalArgumentException("Not an https URL: " + url);
        File file = file(id, sha256);
        File directory = file.getParentFile();
        //noinspection ResultOfMethodCallIgnored
        directory.mkdirs();
        // A temporary file, so a download that is cut off or fails a check never has the plugin's name.
        File temp = new File(directory, file.getName() + ".tmp");
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            int code = connection.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + code + " from " + url);

            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            int size = 0;
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(temp)) {
                byte[] buffer = new byte[64 * 1024];
                for (int n; (n = in.read(buffer)) != -1; ) {
                    size += n;
                    if (size > MAX_BYTES) throw new IOException("Larger than " + MAX_BYTES + " bytes: " + url);
                    digest.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                }
            }
            String actual = hex(digest.digest());
            if (!actual.equals(sha256)) throw new IOException("SHA-256 is " + actual + ", expected " + sha256);
            check(temp);
            if (!temp.renameTo(file)) throw new IOException("Cannot replace " + file);
            Log.i(TAG, "Downloaded URL plugin " + id + " from " + url);
            return size;
        } finally {
            connection.disconnect();
            //noinspection ResultOfMethodCallIgnored
            temp.delete();
        }
    }

    /**
     * Throws unless the file is Hermes bytecode of the version this app runs. Hermes trusts
     * bytecode as it trusts native code, so a file that is not what it expects takes the app down.
     */
    private static void check(File file) throws IOException {
        byte[] header = new byte[HEADER_BYTES];
        try (InputStream in = new FileInputStream(file)) {
            if (!readFully(in, header)) throw new IOException("Not Hermes bytecode: " + file);
        }
        ByteBuffer fields = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN);
        if (fields.getLong(0) != HERMES_MAGIC) throw new IOException("Not Hermes bytecode: " + file);
        int version = fields.getInt(8);
        if (version != bytecodeVersion()) {
            throw new IOException("Hermes bytecode version " + version + ", this app runs " + bytecodeVersion() + ": " + file);
        }
        if ((fields.getInt(32) & 0xFFFFFFFFL) != file.length()) throw new IOException("Cut off: " + file);
    }

    private static int bytecodeVersion;

    /** The version of the bytecode in the APK's own bundle, which is the version its Hermes runs. */
    static synchronized int bytecodeVersion() throws IOException {
        if (bytecodeVersion == 0) {
            byte[] header = new byte[12];
            try (InputStream in = ScriptLoader.context().getAssets().open("index.android.bundle")) {
                if (!readFully(in, header)) throw new IOException("Crack's bundle is cut off");
            }
            ByteBuffer fields = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN);
            if (fields.getLong(0) != HERMES_MAGIC) throw new IOException("Crack's bundle is not Hermes bytecode");
            bytecodeVersion = fields.getInt(8);
        }
        return bytecodeVersion;
    }

    private static File directory() {
        return new File(ScriptLoader.context().getFilesDir(), DIRECTORY);
    }

    /** Where a plugin's bytecode is kept. The patterns keep the path inside the directory. */
    private static File file(String id, String sha256) {
        if (!ID.matcher(id).matches()) throw new IllegalArgumentException("Bad plugin ID: " + id);
        if (!SHA256.matcher(sha256).matches()) throw new IllegalArgumentException("Bad SHA-256: " + sha256);
        return new File(new File(directory(), id), sha256 + ".hbc");
    }

    private static boolean readFully(InputStream in, byte[] buffer) throws IOException {
        int read = 0;
        while (read < buffer.length) {
            int n = in.read(buffer, read, buffer.length - read);
            if (n == -1) return false;
            read += n;
        }
        return true;
    }

    private static String readText(File file) throws IOException {
        byte[] bytes = new byte[(int) file.length()];
        try (InputStream in = new FileInputStream(file)) {
            if (!readFully(in, bytes)) throw new IOException("Cut off: " + file);
        }
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private static String hex(byte[] bytes) {
        StringBuilder hex = new StringBuilder();
        for (byte b : bytes) hex.append(String.format("%02x", b));
        return hex.toString();
    }
}
