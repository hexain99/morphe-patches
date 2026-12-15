// Palace plugins are TypeScript projects in crack/plugins, one directory each. Their build output is
// a resource of the patches file, crack-inject/plugins/<id>.js, where embedPalacePlugin finds it.
//
// crack/plugins is an npm workspace of the root package.json, so "npm install" in the repository
// root installs what the plugins build with, and hermesc, which checks each built plugin.
val pluginsProject = rootProject.layout.projectDirectory.dir("crack/plugins")
val nodeModules = rootProject.layout.projectDirectory.dir("node_modules")
val hermesc = nodeModules.file("hermes-compiler/hermesc/linux64-bin/hermesc")
val pluginResources = layout.buildDirectory.dir("generated/plugins")

// The plugins arrive with the Crack patches. Until then there is nothing to build.
val hasPlugins = pluginsProject.file("build.mjs").asFile.exists()

val buildPlugins = tasks.register<Exec>("buildPlugins") {
    onlyIf { hasPlugins }
    description = "Builds every Palace plugin. Needs node, and npm install in the repository root."
    val output = pluginResources.map { it.dir("crack-inject/plugins") }
    workingDir = pluginsProject.asFile
    inputs.files(
        pluginsProject.asFileTree.matching {
            include("lib/**", "*/src/**")
            exclude("node_modules/**")
        },
    )
    inputs.files(pluginsProject.file("build.mjs"), rootProject.file("package-lock.json"))
    outputs.dir(output)
    doFirst {
        if (!nodeModules.file(".package-lock.json").asFile.exists()) {
            throw GradleException("Run \"npm install\" in the repository root before building the Crack plugins.")
        }
        delete(output)
    }
    // HERMESC overrides the hermesc that npm installed.
    if (System.getenv("HERMESC") == null && hermesc.asFile.exists()) {
        environment("HERMESC", hermesc.asFile.absolutePath)
    }
    commandLine("node", "build.mjs", "--out-dir", output.get().asFile.absolutePath)
}

the<SourceSetContainer>()["main"].resources.srcDir(files(pluginResources).builtBy(buildPlugins))
