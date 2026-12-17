group = "app.hexain99"

patches {
    about {
        name = "hexain99 Patches"
        description = "Patches for NewX (X Lite, the Compose rewrite of X), designed to be applied alongside Piko"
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
}

tasks {
    register<JavaExec>("generatePatchesList") {
        description = "Build patch with patch list"

        dependsOn(build)

        classpath = sourceSets["main"].runtimeClasspath + patchListGeneratorClasspath
        mainClass.set("util.PatchListGeneratorKt")
    }

    // Run by .github/scripts/release.sh to build and sign the release.
    publish {
        dependsOn("generatePatchesList")
    }
}
