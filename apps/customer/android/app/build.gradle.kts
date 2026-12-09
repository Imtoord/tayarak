import java.net.URI
import java.util.Base64
import java.util.Properties

// Release signing (roadmap F6b). The owner creates and keeps the upload key; it is never committed (android/.gitignore
// ignores key.properties, *.jks and *.keystore). With android/key.properties holding storeFile, storePassword, keyAlias
// and keyPassword, a release is signed with that key. Without the file the release is unsigned, as in pull requests.
val keyProperties = Properties().apply {
    val file = rootProject.file("key.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.tayarak.customer"
    // Explicit levels (roadmap F6c), equal to the pinned Flutter 3.50.0 defaults, so an SDK upgrade cannot move them silently.
    compileSdk = 36
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // Owner decision D6 (9 December 2026): the IDs registered in Firebase. Never change them after the first Play upload.
        applicationId = "com.tayarak.customer"
        minSdk = 24
        targetSdk = 36
        // From pubspec.yaml `version: <name>+<code>`. Every upload to Play raises the code by one (docs/production/ANDROID_RELEASE.md).
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (!keyProperties.isEmpty()) {
            create("upload") {
                storeFile = rootProject.file(keyProperties.getProperty("storeFile"))
                storePassword = keyProperties.getProperty("storePassword")
                keyAlias = keyProperties.getProperty("keyAlias")
                keyPassword = keyProperties.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            // Never the debug key: a release is signed with the owner's upload key, or not at all.
            signingConfig = if (keyProperties.isEmpty()) null else signingConfigs.getByName("upload")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

// A release build must name the real HTTPS API. Without API_BASE_URL the app talks to this machine (the debug
// default), which no customer's or Rider's phone can reach. Flutter passes --dart-define values here as base64.
val releaseDefines: List<String> = (project.findProperty("dart-defines") as String?)
    ?.split(",")
    ?.filter { it.isNotBlank() }
    ?.map { encoded -> Base64.getDecoder().decode(encoded).toString(Charsets.UTF_8) }
    ?: emptyList()
val releaseApiBase: String? = releaseDefines.firstOrNull { it.startsWith("API_BASE_URL=") }?.removePrefix("API_BASE_URL=")
// The demo's switch for a local API must never reach a phone.
val releaseAllowsLocalApi: Boolean = releaseDefines.any { it == "ALLOW_LOCAL_API=true" }
tasks.matching { it.name == "preReleaseBuild" }.configureEach {
    doFirst {
        val uri: URI? = releaseApiBase?.let { value -> runCatching { URI(value) }.getOrNull() }
        val host = uri?.host?.lowercase()
        val local = setOf("localhost", "127.0.0.1", "10.0.2.2", "::1", "[::1]")
        if (releaseAllowsLocalApi || uri == null || uri.scheme != "https" || host == null || host in local || uri.userInfo != null || uri.query != null || uri.fragment != null) {
            throw GradleException("Release builds need --dart-define=API_BASE_URL=https://<reviewed API host>/api/ (HTTPS, not a local address, no credentials) and no ALLOW_LOCAL_API.")
        }
    }
}
