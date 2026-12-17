// Palace plugins are TypeScript projects in crack/plugins, one directory each. Their build output is
// a resource of the patches file, crack-inject/plugins/<id>.hbc, where embedPalacePlugin finds it.
//
// crack/plugins is an npm workspace of the root package.json, so "npm install" in the repository
// root installs what the plugins build with, and hermesc, which compiles each plugin. The root
// .npmrc keeps the workspace's packages in crack/plugins/node_modules, where its scripts read them.
val pluginsProject = rootProject.layout.projectDirectory.dir("crack/plugins")
val hermesc = rootProject.layout.projectDirectory.file("node_modules/hermes-compiler/hermesc/linux64-bin/hermesc")
val pluginResources = layout.buildDirectory.dir("generated/plugins")

// The plugins arrive with the Crack patches. Until then there is nothing to build.
val hasPlugins = pluginsProject.file("build.mjs").asFile.exists()

val bundlePluginLibraries = tasks.register<Exec>("bundlePluginLibraries") {
    description = "Bundles the Node.js libraries the Palace plugins use into modules their build can take."
    onlyIf { hasPlugins }
    workingDir = pluginsProject.asFile
    inputs.files(pluginsProject.asFileTree.matching { include("vendor/**"); exclude("vendor/*.js") })
    inputs.files(pluginsProject.file("vendor.mjs"), rootProject.file("package-lock.json"))
    outputs.files(pluginsProject.asFileTree.matching { include("vendor/*.js") })
    doFirst {
        if (!pluginsProject.dir("node_modules").asFile.exists()) {
            throw GradleException("Run \"npm install\" in the repository root before building the Crack plugins.")
        }
    }
    commandLine("node", "vendor.mjs")
}

val buildPlugins = tasks.register<Exec>("buildPlugins") {
    description = "Builds every Palace plugin. Needs node, and npm install in the repository root."
    onlyIf { hasPlugins }
    dependsOn(bundlePluginLibraries)
    val output = pluginResources.map { it.dir("crack-inject/plugins") }
    workingDir = pluginsProject.asFile
    inputs.files(
        pluginsProject.asFileTree.matching {
            include("lib/**", "vendor/**", "*/src/**")
            exclude("node_modules/**")
        },
    )
    // package.json names the libraries whose licenses the about plugin shows, next to this LICENSE.
    inputs.files(pluginsProject.file("build.mjs"), pluginsProject.file("package.json"), rootProject.file("package-lock.json"))
    inputs.files(rootProject.layout.projectDirectory.file("crack/morphe-patches/LICENSE"))
    outputs.dir(output)
    doFirst { delete(output) }
    // HERMESC overrides the hermesc that npm installed.
    if (System.getenv("HERMESC") == null && hermesc.asFile.exists()) {
        environment("HERMESC", hermesc.asFile.absolutePath)
    }
    commandLine("node", "build.mjs", "--out-dir", output.get().asFile.absolutePath)
}

the<SourceSetContainer>()["main"].resources.srcDir(files(pluginResources).builtBy(buildPlugins))
