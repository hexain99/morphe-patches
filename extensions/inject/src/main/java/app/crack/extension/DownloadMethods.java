package app.crack.extension;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Saves what a script made where the user finds it: the device's Download
 * folder, which the Files app shows. It is what a download is to a script in a browser.
 */
final class DownloadMethods {
    private DownloadMethods() {
    }

    /**
     * Saves text as a UTF-8 file named {@code name} and returns where it is, for showing to the user.
     * The MIME type must match the name's extension: MediaStore adds the type's extension to a name
     * whose own does not match it, so "pack.json" saved as text/plain becomes "pack.json.txt".
     * <p>
     * From Android 10 on the file goes to the shared Download folder through MediaStore, which
     * needs no permission and gives a file another name when its name is taken. Older versions need
     * a storage permission for that folder, so there the file goes to the app's own Download
     * folder on shared storage, replacing a file of the same name.
     */
    static String saveText(String name, String text, String mimeType) throws IOException {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        Context context = ScriptLoader.context();

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            File directory = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (directory == null) throw new IOException("Shared storage is not available");
            File file = new File(directory, name);
            try (OutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
            }
            return file.getPath();
        }

        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
        // Pending hides the file from other apps until it is whole.
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("Cannot create " + name + " in the Download folder");
        try {
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) throw new IOException("Cannot write " + name);
                out.write(bytes);
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, values, null, null);
        } catch (IOException | RuntimeException e) {
            resolver.delete(uri, null, null);
            throw e;
        }

        try (Cursor cursor = resolver.query(uri, new String[]{MediaStore.MediaColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) name = cursor.getString(0);
        }
        return Environment.DIRECTORY_DOWNLOADS + "/" + name;
    }
}
