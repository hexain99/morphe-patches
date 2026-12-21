package app.crack.gradle

import org.tukaani.xz.ARM64Options
import org.tukaani.xz.ARMThumbOptions
import org.tukaani.xz.FilterOptions
import org.tukaani.xz.LZMA2Options
import org.tukaani.xz.X86Options
import org.tukaani.xz.XZOutputStream
import java.io.File

/** The largest dictionary a library is compressed with, which is what unpacking it takes in memory. */
private const val MAX_DICTIONARY = 64 shl 20

/**
 * Writes the native library [source], built for [abi], to [target] as XZ. The filter for the ABI's
 * machine code turns relative branch targets into absolute ones, which repeat, and the dictionary
 * spans the whole library. The stream names its filters, so whoever unpacks it needs only an XZ reader.
 */
internal fun compressLibrary(source: File, target: File, abi: String) {
    val library = source.readBytes()
    val machineCode: FilterOptions? = when (abi) {
        "arm64-v8a" -> ARM64Options()
        "armeabi-v7a" -> ARMThumbOptions()
        "x86", "x86_64" -> X86Options()
        else -> null
    }
    val lzma = LZMA2Options(LZMA2Options.PRESET_MAX).apply {
        dictSize = library.size.coerceIn(LZMA2Options.DICT_SIZE_MIN, MAX_DICTIONARY)
    }
    target.parentFile.mkdirs()
    XZOutputStream(target.outputStream(), listOfNotNull(machineCode, lzma).toTypedArray()).use { it.write(library) }
}
