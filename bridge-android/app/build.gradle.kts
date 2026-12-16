plugins {
    id("com.android.application")
}

android {
    namespace = "com.charles.g2camerabridge"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.charles.g2camerabridge"
        minSdk = 29
        targetSdk = 36
        versionCode = 2
        versionName = "0.1.1"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // 개인 설치용: debug 키로 서명 (스토어 배포 시 별도 키 필요)
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    val camerax = "1.7.0"
    implementation("androidx.camera:camera-core:$camerax")
    implementation("androidx.camera:camera-camera2:$camerax")
    implementation("androidx.camera:camera-lifecycle:$camerax")
    implementation("androidx.lifecycle:lifecycle-service:2.11.1")
    implementation("org.nanohttpd:nanohttpd:2.3.1")
}
