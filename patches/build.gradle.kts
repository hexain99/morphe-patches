import com.android.tools.r8.CompilationMode
import com.android.tools.r8.D8
import com.android.tools.r8.D8Command
import com.android.tools.r8.OutputMode
import com.android.tools.r8.utils.ArchiveResourceProvider
import com.googlecode.pngtastic.core.processing.zopfli.Options
import com.googlecode.pngtastic.core.processing.zopfli.Zopfli
import org.apache.commons.compress.archivers.zip.ZipArchiveEntry
import org.apache.commons.compress.archivers.zip.ZipArchiveOutputStream
import ru.vyarus.gradle.plugin.animalsniffer.AnimalSniffer
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.zip.CRC32
import java.util.zip.Inflater
import java.util.zip.InflaterInputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipFile

buildscript {
    repositories {
        mavenCentral()
    }
    dependencies {
        // Zopfli, and the zip writer that takes what it wrote, recompress the patches file (recompressArchive).
        classpath(libs.pngtastic)
        classpath(libs.commons.compress)
    }
}

plugins {
    // Fails the build if the patches file uses JDK APIs that do not exist on Android.
    alias(libs.plugins.animalsniffer)
}

group = "app.hexain99"

patches {
    about {
        name = "hexain99 Patches"
        description = "Patches by hexain99 for use with Morphe"
        source = "git@github.com:hexain99/morphe-patches.git"
        author = "hexain99"
        contact = "na"
        website = "https://github.com/hexain99/morphe-patches"
        license = "GPLv3"
    }
}

// Separate configuration so gson is available at runtime for the
// generatePatchesList task but never bundled into the APK.
val patchListGeneratorClasspath = configurations.create("patchListGeneratorClasspath")

dependencies {
    compileOnly(libs.gson)
    patchListGeneratorClasspath(libs.gson)

    // Android API level 26 is the minimum API the patches are compiled for (see buildAndroid).
    signature(libs.android.api.signature) { artifact { type = "signature" } }
}

animalsniffer {
    // Checking only the compiled sources would miss bundled dependencies,
    // so the whole patches file is checked by checkAndroidApi below.
    sourceSets = emptyList()
}

// Builds the Crack plugins, the Palace runtime and the record of Crack's last-known-good bundle into
// resources of the patches file.
if (rootProject.file("crack/plugins/build.mjs").exists()) {
    apply(from = "crack-plugins.gradle.kts")
}

/**
 * Rewrites the zip [archive] with every entry deflated by Zopfli, which writes the same format in
 * fewer bytes than zlib, or stored when deflating does not shrink it, as with a library that is
 * already compressed. Entries keep their order, names, and times. Each deflated entry is inflated
 * again and compared before the archive is replaced.
 */
fun recompressArchive(archive: File) {
    val zopfli = Zopfli(8 shl 20)
    val options = Options(Options.OutputFormat.DEFLATE, Options.BlockSplitting.FIRST, 15)
    val rewritten = File(archive.parentFile, "${archive.name}.zopfli")
    ZipFile(archive).use { source ->
        ZipArchiveOutputStream(rewritten).use { output ->
            for (entry in source.entries()) {
                val content = source.getInputStream(entry).use { it.readBytes() }
                val deflated = ByteArrayOutputStream().also { if (content.isNotEmpty()) zopfli.compress(options, content, it) }.toByteArray()
                val stored = content.isEmpty() || deflated.size >= content.size
                if (!stored && !inflate(deflated).contentEquals(content)) {
                    throw GradleException("Zopfli wrote ${entry.name} of ${archive.name} so that it does not inflate to what it was")
                }
                val rewrittenEntry = ZipArchiveEntry(entry.name).apply {
                    method = if (stored) ZipEntry.STORED else ZipEntry.DEFLATED
                    size = content.size.toLong()
                    compressedSize = if (stored) content.size.toLong() else deflated.size.toLong()
                    crc = CRC32().apply { update(content) }.value
                    time = entry.time
                }
                output.addRawArchiveEntry(rewrittenEntry, ByteArrayInputStream(if (stored) content else deflated))
            }
        }
    }
    Files.move(rewritten.toPath(), archive.toPath(), StandardCopyOption.REPLACE_EXISTING)
}

fun inflate(deflated: ByteArray): ByteArray {
    val inflater = Inflater(true)
    try {
        return InflaterInputStream(ByteArrayInputStream(deflated), inflater).readBytes()
    } finally {
        inflater.end()
    }
}

tasks {
    val patchesFile = jar.flatMap { it.archiveFile }

    jar {
        // After the Morphe plugin has written the index of the patch classes into the patches file.
        // buildAndroid adds classes.dex and signs the file afterwards, so that entry keeps zlib's
        // compression.
        doLast { recompressArchive(archiveFile.get().asFile) }
    }

    register<JavaExec>("generatePatchesList") {
        description = "Build patch with patch list"

        dependsOn(build)

        classpath = sourceSets["main"].runtimeClasspath + patchListGeneratorClasspath
        mainClass.set("util.PatchListGeneratorKt")
        argumentProviders.add(CommandLineArgumentProvider {
            listOf(patchesFile.get().asFile.absolutePath)
        })
    }

    // Runs D8 on every class in the patches file (the patches and all bundled dependencies)
    // but outputs class files instead of dex, so the check sees the code as it runs on Android,
    // after D8 has replaced methods it backports such as List.of() and Optional.isEmpty().
    val desugarPatchesClasses = register("desugarPatchesClasses") {
        val classpath = sourceSets["main"].compileClasspath
        val output = layout.buildDirectory.file("animalsniffer/patches-desugared.jar")

        inputs.file(patchesFile)
        inputs.files(classpath)
        outputs.file(output)

        doLast {
            val patchesPath = patchesFile.get().asFile.toPath()
            val outputPath = output.get().asFile.toPath()

            D8.run(
                D8Command.builder()
                    .addProgramResourceProvider(ArchiveResourceProvider.fromArchive(patchesPath, true))
                    .addClasspathFiles(classpath.files.filter { it.exists() }.map { it.toPath() })
                    .setMode(CompilationMode.DEBUG)
                    .setMinApiLevel(26)
                    .setOutput(outputPath, OutputMode.ClassFile)
                    .build()
            )
        }
    }

    val extractPatchesClasses = register<Sync>("extractPatchesClasses") {
        from(desugarPatchesClasses.map { zipTree(it.outputs.files.singleFile) }) {
            include("**/*.class")
        }
        into(layout.buildDirectory.dir("animalsniffer/patches-classes"))
    }

    val checkAndroidApi = register<AnimalSniffer>("checkAndroidApi") {
        description = "Checks that the patches file only uses APIs available on Android."
        group = "verification"

        source(extractPatchesClasses)
        classpath = sourceSets["main"].compileClasspath
        animalsnifferSignatures = configurations["signature"]
        animalsnifferClasspath = configurations["animalsniffer"]
        // Only used to show source lines in the report.
        sourcesDirs = sourceSets["main"].allSource.sourceDirectories
        reports.text.outputLocation = layout.buildDirectory.file("reports/animalsniffer/patches.text")
        reports.csv.outputLocation = layout.buildDirectory.file("reports/animalsniffer/patches.csv")
    }

    check {
        dependsOn(checkAndroidApi)
    }

    // buildAndroid does not depend on check.
    named("buildAndroid") {
        dependsOn(checkAndroidApi)
    }

    // Run by .github/scripts/release.sh to build and sign the release.
    publish {
        dependsOn("generatePatchesList")
    }
}
