rootProject.name = "hexain99-morphe-patches"

pluginManagement {
    repositories {
        gradlePluginPortal()
        google()
    }
}

plugins {
    id("software.morphe.patches") version "2.3.0"
}

// R8 rules shared by all extensions. The file arrives with the Crack patches.
val extensionRules = rootProject.projectDir.resolve("extensions/proguard-rules.pro")
if (extensionRules.exists()) {
    configure<app.morphe.patches.gradle.SettingsExtension> {
        extensions {
            proguardFiles(extensionRules.toString())
        }
    }
}
