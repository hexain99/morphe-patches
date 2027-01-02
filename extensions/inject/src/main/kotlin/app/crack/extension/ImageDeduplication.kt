package app.crack.extension

import coil3.disk.DiskCache
import okio.Path.Companion.toOkioPath
import java.io.File
import java.security.MessageDigest

/**
 * Makes the disk cache behind Crack's images keep one file per image, whatever addresses it came from.
 *
 * The Deduplicate cached images patch passes the cache that Crack builds through [deduplicate]. This code is
 * written against Coil and okio, and `extensions/coil-mapping.txt` gives it the names they have in Crack.
 */
@Suppress("unused")
object ImageDeduplication {
    private const val ADDRESSES_DIRECTORY = "wrtn_image_addresses"

    /** An address takes under 1 KB, so this is enough for the images of the largest cache the user can choose, 32 GB. */
    private const val ADDRESSES_MAX_BYTES = 256L * 1024 * 1024

    @JvmStatic
    fun deduplicate(images: DiskCache): DiskCache {
        val directory = File(ScriptLoader.context.cacheDir, ADDRESSES_DIRECTORY)
        // Without the addresses, the cache holds images that Crack stored by address, which nothing would find.
        if (!directory.exists()) images.clear()
        val addresses = DiskCache.Builder()
            .directory(directory.toOkioPath())
            .maxSizeBytes(ADDRESSES_MAX_BYTES)
            .build()
        return DeduplicatedDiskCache(images, addresses)
    }
}

/**
 * Keeps image files in [images], by the SHA-256 of their bytes, and in [addresses] the metadata and the
 * image's hash of each address. An address whose image was evicted counts as not cached.
 */
internal class DeduplicatedDiskCache(
    private val images: DiskCache,
    private val addresses: DiskCache,
) : DiskCache by images {
    override fun openSnapshot(key: String): DiskCache.Snapshot? = addresses.openSnapshot(key)?.let(::withImage)

    override fun openEditor(key: String): DiskCache.Editor? = addresses.openEditor(key)?.let(::Editor)

    override fun remove(key: String) = addresses.remove(key)

    override fun clear() {
        addresses.clear()
        images.clear()
    }

    private fun withImage(address: DiskCache.Snapshot): DiskCache.Snapshot? {
        val image = images.openSnapshot(address.data.toFile().readText())
        if (image == null) address.close()
        return image?.let { Snapshot(address, it) }
    }

    /** Moves [file] to the images, unless they have it. */
    @Synchronized
    private fun store(hash: String, file: File) {
        images.openSnapshot(hash)?.let { return it.close() }
        val editor = images.openEditor(hash) ?: return
        if (file.renameTo(editor.data.toFile())) editor.commitAndOpenSnapshot()?.close() else editor.abort()
    }

    private inner class Snapshot(
        private val address: DiskCache.Snapshot,
        private val image: DiskCache.Snapshot,
    ) : DiskCache.Snapshot by address {
        override val data get() = image.data

        override fun close() {
            image.close()
            address.close()
        }

        override fun closeAndOpenEditor(): DiskCache.Editor? {
            image.close()
            return address.closeAndOpenEditor()?.let(::Editor)
        }
    }

    /** Coil writes the image to the address's own file, since its hash is known only once it is complete. */
    private inner class Editor(private val address: DiskCache.Editor) : DiskCache.Editor by address {
        override fun commit() {
            commitAndOpenSnapshot()?.close()
        }

        override fun commitAndOpenSnapshot(): DiskCache.Snapshot? {
            val file = address.data.toFile()
            val hash = sha256(file)
            store(hash, file)
            file.writeText(hash)
            return address.commitAndOpenSnapshot()?.let(::withImage)
        }
    }
}

private fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.forEachBlock { bytes, count -> digest.update(bytes, 0, count) }
    return digest.digest().joinToString("") { "%02x".format(it) }
}
