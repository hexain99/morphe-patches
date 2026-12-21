package app.crack.patches.palace

import app.morphe.patcher.patch.PatchException
import app.morphe.patcher.patch.listApkEntries
import app.morphe.patcher.patch.resourceFile
import org.tukaani.xz.XZInputStream

private const val RESOURCES = "crack-inject"
private const val ASSETS = "assets/crack-inject"

/** Reads a resource of this patches file, or null when it has none of that name. */
private fun patchResourceOrNull(name: String): ByteArray? =
    object {}.javaClass.classLoader.getResourceAsStream(name)?.use { it.readBytes() }

/** Reads a resource of this patches file. */
internal fun patchResource(name: String): ByteArray =
    patchResourceOrNull(name) ?: throw PatchException("Resource $name not found")

private fun writeAsset(path: String, content: ByteArray) =
    resourceFile("$ASSETS/$path", false).apply { parentFile.mkdirs() }.writeBytes(content)

/**
 * Unpacks the native library [name] for [abi], which the patches file carries as XZ, or gives null
 * when it has none. The reader checks the library against the checksum the stream ends with.
 */
private fun patchLibraryOrNull(abi: String, name: String): ByteArray? =
    object {}.javaClass.classLoader.getResourceAsStream("$RESOURCES/lib/$abi/$name.xz")?.use { XZInputStream(it).readBytes() }

/**
 * The native libraries the extension loads: `palace.native`'s Nitro module, and AndroidX
 * Bundled SQLite, the SQLite of the plugins' databases.
 */
private val NATIVE_LIBRARIES = listOf("libpalace.so", "libsqliteJni.so")

/** The ABIs the APK has native libraries for, the directories of `lib/`, sorted. */
private fun apkAbis() =
    listApkEntries("lib/").mapNotNull { it.removePrefix("lib/").split('/').takeIf { parts -> parts.size == 2 }?.first() }.toSortedSet()

/**
 * Adds the extension's native libraries to the APK's `lib/<abi>/` for each ABI the APK already has
 * libraries for. Android picks an app's ABI by the libraries it carries, so a library for another
 * ABI would make a device pick one that Crack's own libraries are missing from. The patcher stores
 * them uncompressed and aligned, as Crack's own, so Android loads them from the APK.
 */
internal fun embedNativeLibraries() {
    val abis = apkAbis()
    if (abis.isEmpty()) throw PatchException("The APK has no native libraries, so there is no ABI to add the extension's for")
    abis.forEach { abi ->
        NATIVE_LIBRARIES.forEach { name ->
            val library = patchLibraryOrNull(abi, name)
                ?: throw PatchException("The patches file has no $name for $abi")
            resourceFile("lib/$abi/$name", false).apply { parentFile.mkdirs() }.writeBytes(library)
        }
    }
}

/** The text encoders behind `palace.native`'s embed methods, a tokenizer and the Tract inference engine, built for arm64 only. */
private const val EMBED_LIBRARY = "libpalace_embed.so"

/**
 * Adds the encoder library to the APK for each of its ABIs the patches file has it for. On another
 * ABI the app runs without it, and `embedAvailable` answers false.
 */
internal fun embedEncoderLibrary() {
    apkAbis().forEach { abi ->
        patchLibraryOrNull(abi, EMBED_LIBRARY)?.let {
            resourceFile("lib/$abi/$EMBED_LIBRARY", false).apply { parentFile.mkdirs() }.writeBytes(it)
        }
    }
}

/**
 * Embeds Palace, the JavaScript runtime that plugins are written against, in the app. The Gradle
 * task `buildPalace` compiles its scripts, `src/main/palace/NN-*.js`, into one Hermes bytecode file,
 * the resource `crack-inject/palace.hbc`, which the extension runs before every plugin and before
 * Crack's bundle. Only the Palace patch calls this.
 */
internal fun embedPalace() = writeAsset("palace.hbc", patchResource("$RESOURCES/palace.hbc"))

/**
 * The plugin that holds the credentials of the model providers, which the user enters in its own
 * screen in the app's settings, and calls a provider with one of them. A patch whose plugin calls
 * a model embeds this one too; embedding it from several patches writes the same file.
 */
internal const val AI_PLUGIN = "ai"

/**
 * Embeds the Palace plugin `crack-inject/plugins/<id>.hbc` in the app. Call it from the `execute` block
 * of a patch that depends on [palacePatch]. The Gradle task `buildPlugins` builds that
 * resource, Hermes bytecode, from the plugin's sources in `crack/plugins/<id>`. When the plugin has
 * texts that the build moved out of its bytecode, `crack-inject/plugins/<id>.texts.json.gz`, they go to
 * `texts/<id>.json.gz`, where the plugin reads them with `palace.native.readAssetText`. They stay out of the
 * plugins directory, whose every file the extension runs as a script.
 *
 * The build builds what several plugins use, such as a library, once, into chunks, and lists the
 * ones a plugin requires in `crack-inject/plugins/<id>.chunks`, a file name a line. Those go to
 * `chunks/`, which the extension runs before the plugins; several plugins that require one chunk
 * write the same file.
 *
 * The plugin reads [options] as `api.options`.
 */
internal fun embedPalacePlugin(id: String, options: Map<String, String> = emptyMap()) {
    writeAsset("plugins/$id.hbc", patchResource("$RESOURCES/plugins/$id.hbc"))
    patchResourceOrNull("$RESOURCES/plugins/$id.texts.json.gz")?.let { writeAsset("texts/$id.json.gz", it) }
    patchResourceOrNull("$RESOURCES/plugins/$id.chunks")?.toString(Charsets.UTF_8)?.lines()?.filter { it.isNotEmpty() }?.forEach {
        writeAsset("chunks/$it", patchResource("$RESOURCES/plugins/chunks/$it"))
    }
    if (options.isNotEmpty()) {
        // Bytecode cannot be added to, so the options are a script of their own. Palace keeps
        // options until a plugin's first stage reads them, whichever of the two runs first.
        val json = options.entries.joinToString(",") { "${it.key.toJavaScript()}:${it.value.toJavaScript()}" }
        writeAsset("plugins/$id.options.js", "palace.plugins.configure(${id.toJavaScript()},{$json});\n".toByteArray(Charsets.UTF_8))
    }
}

/** This string as a JavaScript string literal. */
private fun String.toJavaScript() = buildString {
    append('"')
    this@toJavaScript.forEach {
        when {
            it == '"' || it == '\\' -> append('\\').append(it)
            // Control characters, and the two line separators a string literal cannot hold.
            it < ' ' || it == '\u2028' || it == '\u2029' -> append("\\u%04x".format(it.code))
            else -> append(it)
        }
    }
    append('"')
}
