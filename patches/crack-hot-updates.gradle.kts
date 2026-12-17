// The record of the last-known-good bundle in crack/hot-updates is a resource of the patches file,
// crack-hot-updates/lkg.json, which the Pin last-known-good bundle patch reads when its option
// is empty. The record names the archive's URL and hash; the archive itself is not packed.
val hotUpdatesDir = rootProject.layout.projectDirectory.dir("crack/hot-updates")
val lastKnownGoodResources = layout.buildDirectory.dir("generated/hot-updates")

val packLastKnownGood = tasks.register<Sync>("packLastKnownGood") {
    description = "Copies the record of the last-known-good bundle into the patches file's resources."
    from(hotUpdatesDir) { include("lkg.json") }
    into(lastKnownGoodResources.map { it.dir("crack-hot-updates") })
}

the<SourceSetContainer>()["main"].resources.srcDir(files(lastKnownGoodResources).builtBy(packLastKnownGood))
