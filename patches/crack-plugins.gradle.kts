// Palace plugins are TypeScript projects in crack/plugins, one directory each. The Gradle plugin
// app.crack.palace-plugins, in palace-gradle-plugin, installs their Node.js packages, builds them into
// resources of the patches file under crack-inject/plugins/, where embedPalacePlugin finds them, and
// adds the native libraries the Inject extension builds and packs. All of it arrives with the Crack
// patches, so patches/build.gradle.kts applies this file only once they are here.
//
// settings.gradle.kts includes palace-gradle-plugin as a build, which is where this classpath comes
// from. A plugins block would need the plugin before the Crack patches bring it.
buildscript {
    dependencies {
        classpath("app.crack:palace-gradle-plugin")
    }
}

apply<app.crack.gradle.PalacePluginsPlugin>()

configure<app.crack.gradle.PalacePluginsExtension> {
    source = rootProject.layout.projectDirectory.dir("crack/plugins")
}

dependencies {
    // The about plugin lists the libraries the Inject extension packs, and the patches file carries
    // its native libraries.
    "palaceExtensions"(project(":extensions:inject"))
}

// "npm ci" in the repository root installs the hermesc that compiles the plugins and the Palace
// runtime to bytecode. HERMESC overrides it. Without either, build.mjs takes hermesc from PATH.
val hermesc = rootProject.layout.projectDirectory.file("node_modules/hermes-compiler/hermesc/linux64-bin/hermesc")

fun Exec.useInstalledHermesc() {
    if (System.getenv("HERMESC") == null && hermesc.asFile.exists()) {
        environment("HERMESC", hermesc.asFile.absolutePath)
    }
}

tasks.named<Exec>("buildPlugins") {
    // build.mjs reads this LICENSE, a copy of the one the patches come with, for the about plugin.
    inputs.file(rootProject.layout.projectDirectory.file("crack/morphe-patches/LICENSE"))
    useInstalledHermesc()
}

// The Palace runtime, src/main/palace/NN-*.js, ships as one bytecode file compiled as the plugins
// are, the resource crack-inject/palace.hbc of the patches file, where embedPalace finds it.
val pluginsProject = rootProject.layout.projectDirectory.dir("crack/plugins")
val palaceSource = layout.projectDirectory.dir("src/main/palace")
val palaceResources = layout.buildDirectory.dir("generated/palace")

val buildPalace = tasks.register<Exec>("buildPalace") {
    description = "Compiles the Palace runtime to Hermes bytecode."
    dependsOn("installPluginDependencies")
    val output = palaceResources.map { it.dir("crack-inject") }
    workingDir(pluginsProject)
    inputs.dir(palaceSource)
    inputs.file(pluginsProject.file("build.mjs"))
    outputs.dir(palaceResources)
    useInstalledHermesc()
    doFirst {
        delete(palaceResources)
        commandLine("node", "build.mjs", "--palace", palaceSource.asFile.absolutePath, "--out-dir", output.get().asFile.absolutePath)
    }
}

the<SourceSetContainer>()["main"].resources.srcDir(files(palaceResources).builtBy(buildPalace))
