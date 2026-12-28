plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "ru.razminka.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "ru.razminka.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 2
        versionName = "0.2"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.11.0")
}

/* Копируем веб-приложение в assets перед сборкой.
   Источник: <repo>/app, приёмник: android/app/src/main/assets */
val copyWeb by tasks.registering(Copy::class) {
    from(rootProject.file("../app"))
    into(layout.projectDirectory.dir("src/main/assets"))
}

tasks.named("preBuild") {
    dependsOn(copyWeb)
}
