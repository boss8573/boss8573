import org.jetbrains.kotlin.gradle.tasks.KotlinCompile

plugins {
    id("java")
    kotlin("jvm") version "1.8.22"
    id("org.jetbrains.intellij") version "1.13.3"
}

group = "com.huice.sql"
version = "1.2.1"

repositories {
    mavenCentral()
}

dependencies {
    implementation("com.google.code.gson:gson:2.10.1")
    testImplementation(kotlin("test"))
    testImplementation("org.junit.jupiter:junit-jupiter:5.9.3")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

java {
    sourceCompatibility = JavaVersion.VERSION_11
    targetCompatibility = JavaVersion.VERSION_11
}

tasks.withType<KotlinCompile> {
    kotlinOptions.jvmTarget = "11"
}

intellij {
    version.set("2022.2.3")
    type.set("IC")
    downloadSources.set(false)
}

tasks {
    patchPluginXml {
        sinceBuild.set("222")
        untilBuild.set("")
    }
    test {
        useJUnitPlatform()
    }
    buildSearchableOptions {
        enabled = false
    }
}
