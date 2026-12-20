package app.crack.extension;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Text encoders that run on the device, behind {@link Bridge}'s embed methods: downloading an encoder
 * pack's files, and turning a text into a vector with the pack that is loaded. The encoder is {@code libpalace_embed.so},
 * a tokenizer and the Tract inference engine, which only the patches that need it add to the app.
 * <p>
 * Packs are directories under {@code files/crack-inject/embed/}. One pack is loaded at a time, and
 * every call that touches it holds this class's lock, so a text is never run on a pack being released.
 */
final class EmbedMethods {
    private static final String LIBRARY = "palace_embed";
    private static final String ROOT = "crack-inject/embed";
    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]*");
    private static final int CONNECT_TIMEOUT_MS = 30_000;
    private static final int READ_TIMEOUT_MS = 60_000;
    private static final int MAX_REDIRECTS = 5;

    /** A download that is running: how far it is, and whether it was asked to stop. */
    private static final class Transfer {
        volatile long done;
        volatile long total = -1;
        volatile boolean cancelled;
    }

    private static final Map<String, Transfer> transfers = new ConcurrentHashMap<>();
    private static Boolean libraryLoaded;
    /** The loaded encoder's address in the native library, or 0. */
    private static long encoder;
    private static String loadedPack;

    private EmbedMethods() {
    }

    private static native long load(String directory);

    private static native float[] embed(long encoder, String text);

    private static native void release(long encoder);

    /** Whether the app carries the encoder library. Loads it on the first call. */
    static synchronized boolean available() {
        if (libraryLoaded == null) {
            try {
                System.loadLibrary(LIBRARY);
                libraryLoaded = true;
            } catch (UnsatisfiedLinkError e) {
                libraryLoaded = false;
            }
        }
        return libraryLoaded;
    }

    private static File packDirectory(String pack) {
        return new File(new File(ScriptLoader.context().getFilesDir(), ROOT), pack);
    }

    /**
     * Downloads {@code url} as the pack's file {@code name}. The file appears under that name only
     * once all of it has arrived with the SHA-256 {@code sha256}, in lower-case hex; until then it
     * is {@code name.part}, which a failed or cancelled download deletes.
     */
    static void download(String url, String pack, String name, String sha256) throws Exception {
        String key = name(pack) + "/" + name(name);
        Transfer transfer = new Transfer();
        if (transfers.putIfAbsent(key, transfer) != null) throw new IOException(key + " is already being downloaded");
        File directory = packDirectory(pack);
        File part = new File(directory, name + ".part");
        try {
            //noinspection ResultOfMethodCallIgnored
            directory.mkdirs();
            HttpURLConnection connection = open(url);
            try {
                transfer.total = connection.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                    byte[] buffer = new byte[256 * 1024];
                    for (int n; (n = in.read(buffer)) != -1; ) {
                        if (transfer.cancelled) throw new IOException("Cancelled");
                        digest.update(buffer, 0, n);
                        out.write(buffer, 0, n);
                        transfer.done += n;
                    }
                }
                StringBuilder hex = new StringBuilder();
                for (byte b : digest.digest()) hex.append(String.format("%02x", b));
                if (!hex.toString().equals(sha256)) throw new IOException(key + " has SHA-256 " + hex + ", not " + sha256);
            } finally {
                connection.disconnect();
            }
            File file = new File(directory, name);
            if (!part.renameTo(file)) throw new IOException("Cannot replace " + file);
        } finally {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            transfers.remove(key);
        }
    }

    /** Opens an HTTPS URL, following redirects to other hosts, which HttpURLConnection does not do by itself across protocols. */
    private static HttpURLConnection open(String url) throws IOException {
        for (int redirects = 0; ; redirects++) {
            URL parsed = new URL(url);
            if (!"https".equals(parsed.getProtocol())) throw new IOException("Not an HTTPS URL: " + url);
            HttpURLConnection connection = (HttpURLConnection) parsed.openConnection();
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setInstanceFollowRedirects(false);
            int status = connection.getResponseCode();
            if (status >= 300 && status < 400 && redirects < MAX_REDIRECTS) {
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                if (location == null) throw new IOException("Redirect without a location from " + url);
                url = new URL(parsed, location).toString();
                continue;
            }
            if (status != 200) {
                connection.disconnect();
                throw new IOException("HTTP " + status + " from " + url);
            }
            return connection;
        }
    }

    /** How far the download of the pack's file is, as the bytes done and the total, or null when none runs. A total of -1 is unknown. */
    static double[] progress(String pack, String name) {
        Transfer transfer = transfers.get(name(pack) + "/" + name(name));
        return transfer == null ? null : new double[]{transfer.done, transfer.total};
    }

    static void cancel(String pack, String name) {
        Transfer transfer = transfers.get(name(pack) + "/" + name(name));
        if (transfer != null) transfer.cancelled = true;
    }

    /** The names of the pack's whole files, sorted, then their sizes in bytes. */
    static Object[] files(String pack) {
        File[] files = packDirectory(name(pack)).listFiles(file -> file.isFile() && !file.getName().endsWith(".part"));
        if (files == null) files = new File[0];
        Arrays.sort(files);
        String[] names = new String[files.length];
        double[] sizes = new double[files.length];
        for (int i = 0; i < files.length; i++) {
            names[i] = files[i].getName();
            sizes[i] = files[i].length();
        }
        return new Object[]{names, sizes};
    }

    static synchronized void remove(String pack) {
        name(pack);
        if (pack.equals(loadedPack)) unload();
        File directory = packDirectory(pack);
        File[] files = directory.listFiles();
        if (files != null) {
            for (File file : files) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        }
        //noinspection ResultOfMethodCallIgnored
        directory.delete();
    }

    static synchronized void loadPack(String pack) {
        name(pack);
        if (pack.equals(loadedPack)) return;
        if (!available()) throw new IllegalStateException("The app has no encoder library");
        unload();
        encoder = load(packDirectory(pack).getPath());
        loadedPack = pack;
    }

    static synchronized void unload() {
        if (encoder != 0) release(encoder);
        encoder = 0;
        loadedPack = null;
    }

    /** The text's vector by the pack, which must be the one loaded: a pack switched since gives no vector of another space. */
    static synchronized float[] embedText(String pack, String text) {
        if (encoder == 0 || !name(pack).equals(loadedPack)) throw new IllegalStateException("The pack " + pack + " is not loaded");
        return embed(encoder, text);
    }

    /** Checks that a value names a pack or one of its files, so it cannot point outside the packs' directory. */
    private static String name(String value) {
        if (!NAME.matcher(value).matches()) throw new IllegalArgumentException("Not a pack or file name: " + value);
        return value;
    }
}
