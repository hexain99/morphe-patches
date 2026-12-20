plugins {
    `kotlin-dsl`
}

group = "app.crack"

gradlePlugin {
    plugins {
        register("palacePlugins") {
            id = "app.crack.palace-plugins"
            implementationClass = "app.crack.gradle.PalacePluginsPlugin"
        }
    }
}
