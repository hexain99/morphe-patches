// The record of every last-known-good bundle in crack/hot-updates is a resource of the patches file,
// crack-hot-updates/<version>/lkg.json, which the Pin last-known-good bundle patch reads when its option
// is empty. The record names the archive's URL and hash; the archive itself is not packed.
val hotUpdatesDir = rootProject.layout.projectDirectory.dir("crack/hot-updates")
val lastKnownGoodResources = layout.buildDirectory.dir("generated/hot-updates")

val packLastKnownGood = tasks.register<Sync>("packLastKnownGood") {
    description = "Copies the records of the last-known-good bundles into the patches file's resources."
    from(hotUpdatesDir) { include("*/lkg.json") }
    into(lastKnownGoodResources.map { it.dir("crack-hot-updates") })
}

the<SourceSetContainer>()["main"].resources.srcDir(files(lastKnownGoodResources).builtBy(packLastKnownGood))
