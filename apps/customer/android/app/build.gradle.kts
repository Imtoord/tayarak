import java.net.URI
import java.util.Base64

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.example.tayarak_customer"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "com.example.tayarak_customer"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    buildTypes {
        release {
            // TODO: Add your own signing config for the release build.
            // Signing with the debug keys for now, so `flutter run --release` works.
            signingConfig = signingConfigs.getByName("debug")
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
