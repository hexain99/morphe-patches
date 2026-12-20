package app.crack.extension;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * What Crack's Hermes runtime lacks, behind {@link Bridge}'s methods of the same names: hashing, key
 * derivation, authenticated encryption, gzip, and secure random bytes.
 * <p>
 * The results match the Web Crypto API given the same inputs: AES-GCM output is the ciphertext followed
 * by the 16-byte tag, and PBKDF2 takes the password as bytes.
 * <p>
 * This class uses only the JDK, so it also runs off the device.
 */
public final class BinaryMethods {
    private static final int GCM_TAG_BITS = 128;
    private static final SecureRandom random = new SecureRandom();

    private BinaryMethods() {
    }

    public static byte[] randomBytes(int length) {
        if (length < 0 || length > 1 << 20) throw new IllegalArgumentException("Bad length: " + length);
        byte[] out = new byte[length];
        random.nextBytes(out);
        return out;
    }

    public static byte[] sha256(byte[] data) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(data);
    }

    /**
     * PBKDF2 with HMAC-SHA256 (RFC 8018). Written out because the platform's
     * {@code PBKDF2WithHmacSHA256} takes the password as characters, and how it turns them into
     * bytes differs between providers.
     */
    public static byte[] pbkdf2Sha256(byte[] password, byte[] salt, int iterations, int keyLength) throws Exception {
        if (iterations < 1) throw new IllegalArgumentException("Bad iteration count: " + iterations);
        if (keyLength < 1 || keyLength > 1024) throw new IllegalArgumentException("Bad key length: " + keyLength);

        Mac mac = Mac.getInstance("HmacSHA256");
        // An HMAC key may not be empty for SecretKeySpec; a single zero byte gives the same MAC.
        mac.init(new SecretKeySpec(password.length == 0 ? new byte[1] : password, "HmacSHA256"));

        byte[] key = new byte[keyLength];
        int blockLength = mac.getMacLength();
        for (int block = 1, offset = 0; offset < keyLength; block++, offset += blockLength) {
            mac.update(salt);
            mac.update(new byte[]{(byte) (block >>> 24), (byte) (block >>> 16), (byte) (block >>> 8), (byte) block});
            byte[] u = mac.doFinal();
            byte[] t = u.clone();
            for (int i = 1; i < iterations; i++) {
                u = mac.doFinal(u);
                for (int j = 0; j < t.length; j++) t[j] ^= u[j];
            }
            System.arraycopy(t, 0, key, offset, Math.min(blockLength, keyLength - offset));
        }
        return key;
    }

    /** Throws {@code AEADBadTagException} when decrypting with the wrong key or changed data. */
    public static byte[] aesGcm(int mode, byte[] key, byte[] iv, byte[] data) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(GCM_TAG_BITS, iv));
        return cipher.doFinal(data);
    }

    public static byte[] gzip(byte[] data) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (GZIPOutputStream gzip = new GZIPOutputStream(out)) {
            gzip.write(data);
        }
        return out.toByteArray();
    }

    public static byte[] gunzip(byte[] data) throws Exception {
        try (GZIPInputStream gzip = new GZIPInputStream(new ByteArrayInputStream(data))) {
            return Streams.readAll(gzip);
        }
    }
}
