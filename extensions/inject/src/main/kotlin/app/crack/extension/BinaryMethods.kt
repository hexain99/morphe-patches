package app.crack.extension

import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.experimental.xor

/**
 * What Crack's Hermes runtime lacks, behind [Bridge]'s methods of the same names: hashing, key
 * derivation, authenticated encryption, gzip, and secure random bytes.
 *
 * The results match the Web Crypto API given the same inputs: AES-GCM output is the ciphertext followed
 * by the 16-byte tag, and PBKDF2 takes the password as bytes.
 *
 * This class uses only the JDK and the Kotlin standard library, so it also runs off the device.
 */
object BinaryMethods {
    private const val GCM_TAG_BITS = 128
    private val random = SecureRandom()

    fun randomBytes(length: Int): ByteArray {
        require(length in 0..(1 shl 20)) { "Bad length: $length" }
        return ByteArray(length).also(random::nextBytes)
    }

    fun sha256(data: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(data)

    /**
     * PBKDF2 with HMAC-SHA256 (RFC 8018). Written out because the platform's
     * `PBKDF2WithHmacSHA256` takes the password as characters, and how it turns them into
     * bytes differs between providers.
     */
    fun pbkdf2Sha256(password: ByteArray, salt: ByteArray, iterations: Int, keyLength: Int): ByteArray {
        require(iterations >= 1) { "Bad iteration count: $iterations" }
        require(keyLength in 1..1024) { "Bad key length: $keyLength" }

        val mac = Mac.getInstance("HmacSHA256")
        // An HMAC key may not be empty for SecretKeySpec; a single zero byte gives the same MAC.
        mac.init(SecretKeySpec(if (password.isEmpty()) ByteArray(1) else password, "HmacSHA256"))

        val key = ByteArray(keyLength)
        val blockLength = mac.macLength
        var block = 1
        var offset = 0
        while (offset < keyLength) {
            mac.update(salt)
            mac.update(byteArrayOf((block ushr 24).toByte(), (block ushr 16).toByte(), (block ushr 8).toByte(), block.toByte()))
            var u = mac.doFinal()
            val t = u.clone()
            for (i in 1 until iterations) {
                u = mac.doFinal(u)
                for (j in t.indices) t[j] = t[j] xor u[j]
            }
            t.copyInto(key, offset, 0, minOf(blockLength, keyLength - offset))
            block++
            offset += blockLength
        }
        return key
    }

    /** Throws `AEADBadTagException` when decrypting with the wrong key or changed data. */
    fun aesGcm(mode: Int, key: ByteArray, iv: ByteArray, data: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
        return cipher.doFinal(data)
    }

    fun gzip(data: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out).use { it.write(data) }
        return out.toByteArray()
    }

    fun gunzip(data: ByteArray): ByteArray = GZIPInputStream(data.inputStream()).use { it.readBytes() }
}
