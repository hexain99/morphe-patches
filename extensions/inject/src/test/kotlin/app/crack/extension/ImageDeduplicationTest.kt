package app.crack.extension

import android.content.Context
import coil3.disk.DiskCache
import okio.Path.Companion.toOkioPath
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.mockito.Mockito.mock
import org.mockito.Mockito.`when`
import java.io.File
import java.util.concurrent.Callable
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors

/** Runs [ImageDeduplication] on Coil's own disk cache. */
class ImageDeduplicationTest {
    @get:Rule
    val temp = TemporaryFolder()

    private val imageDirectory by lazy { File(temp.root, "wrtn_image") }

    @Before
    fun startApp() {
        val context = mock(Context::class.java)
        `when`(context.cacheDir).thenReturn(temp.root)
        ScriptLoader.onApplicationCreate(context)
    }

    private fun openCoil() =
        DiskCache.Builder().directory(imageDirectory.toOkioPath()).maxSizeBytes(1_000_000).build()

    private class Image(val file: File, val bytes: String, val metadata: String)

    private fun DiskCache.Snapshot.image() = use {
        Image(data.toFile(), data.toFile().readText(), metadata.toFile().readText())
    }

    private fun DiskCache.Editor.save(bytes: String, type: String): Image {
        metadata.toFile().writeText(type)
        data.toFile().writeText(bytes)
        return commitAndOpenSnapshot()!!.image()
    }

    private fun DiskCache.save(address: String, bytes: String, type: String = "image/webp") =
        openEditor(address)!!.save(bytes, type)

    private fun DiskCache.read(address: String) = openSnapshot(address)?.image()

    private fun filesHolding(bytes: String) =
        imageDirectory.listFiles()!!.count { it.name != "journal" && it.readText() == bytes }

    @Test
    fun `addresses of the same image share its file and keep their own metadata`() {
        val cache = ImageDeduplication.deduplicate(openCoil())
        cache.save("a", "cat", "image/webp")
        cache.save("b", "cat", "image/png")
        cache.save("c", "dog")

        val (a, b, c) = listOf("a", "b", "c").map { cache.read(it)!! }
        assertEquals(a.file, b.file)
        assertNotEquals(a.file, c.file)
        assertEquals(listOf("cat", "cat", "dog"), listOf(a, b, c).map { it.bytes })
        assertEquals(listOf("image/webp", "image/png"), listOf(a, b).map { it.metadata })
        assertEquals(1, filesHolding("cat"))
    }

    @Test
    fun `a new image at one address leaves the others as they were`() {
        val cache = ImageDeduplication.deduplicate(openCoil())
        cache.save("a", "cat")
        cache.save("b", "cat")
        cache.openSnapshot("a")!!.closeAndOpenEditor()!!.save("dog", "image/gif")

        assertEquals("dog", cache.read("a")!!.bytes)
        assertEquals("cat", cache.read("b")!!.bytes)
    }

    @Test
    fun `the first launch clears images stored by address and later ones keep the cache`() {
        openCoil().apply { save("old", "cat") }.shutdown()

        val coil = openCoil()
        ImageDeduplication.deduplicate(coil).apply {
            assertEquals(0, filesHolding("cat"))
            save("a", "dog")
        }
        coil.shutdown()

        assertEquals("dog", ImageDeduplication.deduplicate(openCoil()).read("a")!!.bytes)
    }

    @Test
    fun `addresses loaded at once share one file`() {
        val cache = ImageDeduplication.deduplicate(openCoil())
        val threads = Executors.newFixedThreadPool(16)
        try {
            repeat(50) { round ->
                val start = CyclicBarrier(16)
                val files = threads.invokeAll(
                    (0 until 16).map { Callable { start.await(); cache.save("$round/$it", "image $round").file } },
                ).map { it.get() }
                assertEquals(1, files.distinct().size)
                assertEquals(1, filesHolding("image $round"))
            }
        } finally {
            threads.shutdown()
        }
    }

    @Test
    fun `an evicted or cleared image can be stored again`() {
        val cache = ImageDeduplication.deduplicate(openCoil())
        cache.save("a", "cat").file.delete()
        assertNull(cache.openSnapshot("a"))
        assertEquals("cat", cache.save("a", "cat").bytes)

        cache.clear()
        assertNull(cache.openSnapshot("a"))
        assertEquals("cat", cache.save("b", "cat").bytes)
    }
}
