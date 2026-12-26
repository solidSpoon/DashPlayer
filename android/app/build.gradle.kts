import groovy.json.JsonSlurper
import java.io.File

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * 解析发版版本号并转换为 Android `versionCode` / `versionName`。
 *
 * 优先读取 Gradle 参数 `-PappVersion`，未传时直接读取仓库根目录 `package.json` 的 `version`。
 * 若文件缺失或版本号格式非法，立即抛出异常而非静默回退默认值。
 */
fun resolveAppVersion(): Pair<Int, String> {
    val overrideVersion = (project.findProperty("appVersion") as String?)?.trim()?.takeIf { it.isNotEmpty() }
    val rawVersion = overrideVersion ?: run {
        val packageJsonFile = rootProject.file("../package.json")
        if (!packageJsonFile.isFile) {
            throw GradleException("找不到根目录 package.json（${packageJsonFile.absolutePath}），无法同步 Android 版本号")
        }
        val parsed = JsonSlurper().parse(packageJsonFile) as? Map<*, *>
            ?: throw GradleException("无法解析 ${packageJsonFile.absolutePath} 内容")
        (parsed["version"] as? String)?.trim()?.takeIf { it.isNotEmpty() }
            ?: throw GradleException("${packageJsonFile.absolutePath} 缺少有效的 version 字段")
    }

    val match = Regex("""^(\d+)\.(\d+)\.(\d+)(?:[-+].+)?$""").matchEntire(rawVersion)
        ?: throw GradleException("版本号格式无效（需满足 SemVer X.Y.Z）：$rawVersion")

    val major = match.groupValues[1].toInt()
    val minor = match.groupValues[2].toInt()
    val patch = match.groupValues[3].toInt()
    if (minor !in 0..99 || patch !in 0..99) {
        throw GradleException("次版本号与修订号必须在 0..99 之间以便编码 versionCode，当前为：$rawVersion")
    }

    val versionCode = major * 10000 + minor * 100 + patch
    return versionCode to rawVersion
}

/**
 * 读取发布签名环境变量；要么全部齐全，要么全部留空，禁止残缺配置静默跳过。
 */
data class ReleaseSigningEnv(
    val keystoreFile: File,
    val keystorePassword: String,
    val keyAlias: String,
    val keyPassword: String,
)

fun resolveReleaseSigningEnv(): ReleaseSigningEnv? {
    val envNames = listOf(
        "ANDROID_KEYSTORE_FILE",
        "ANDROID_KEYSTORE_PASSWORD",
        "ANDROID_KEY_ALIAS",
        "ANDROID_KEY_PASSWORD",
    )
    val values = envNames.associateWith { name -> System.getenv(name)?.trim().orEmpty() }
    val presentCount = values.values.count { it.isNotEmpty() }
    if (presentCount == 0) {
        return null
    }
    if (presentCount != envNames.size) {
        val missing = values.filterValues { it.isEmpty() }.keys.joinToString(", ")
        throw GradleException("Android 发布签名环境变量配置不完整，缺少：$missing")
    }

    val keystoreFile = File(values.getValue("ANDROID_KEYSTORE_FILE"))
    if (!keystoreFile.isFile) {
        throw GradleException("找不到 ANDROID_KEYSTORE_FILE 指定的签名证书：${keystoreFile.absolutePath}")
    }

    return ReleaseSigningEnv(
        keystoreFile = keystoreFile,
        keystorePassword = values.getValue("ANDROID_KEYSTORE_PASSWORD"),
        keyAlias = values.getValue("ANDROID_KEY_ALIAS"),
        keyPassword = values.getValue("ANDROID_KEY_PASSWORD"),
    )
}

val (resolvedVersionCode, resolvedVersionName) = resolveAppVersion()
val releaseSigning = resolveReleaseSigningEnv()

// 从品牌目录打包离线连接页用到的素材，避免在安卓工程维护另一套图片。
val starResources = tasks.register<Sync>("prepareConnectionStars") {
    from(rootProject.file("../assets/brand/star")) {
        include("duet-frames.webp", "search-frames.webp", "puzzled-frames.webp", "idle.png", "duet.png")
        rename { "star_" + it.replace('-', '_') }
        into("drawable-nodpi")
    }
    into(layout.buildDirectory.dir("generated/connectionStars"))
}

tasks.named("preBuild") { dependsOn(starResources) }

android {
    sourceSets["main"].res.srcDir(layout.buildDirectory.dir("generated/connectionStars"))
    namespace = "com.dashplayer.mobile"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.dashplayer.mobile"
        minSdk = 26
        targetSdk = 35
        versionCode = resolvedVersionCode
        versionName = resolvedVersionName
    }

    signingConfigs {
        if (releaseSigning != null) {
            create("release") {
                storeFile = releaseSigning.keystoreFile
                storePassword = releaseSigning.keystorePassword
                keyAlias = releaseSigning.keyAlias
                keyPassword = releaseSigning.keyPassword
            }
        }
    }

    buildTypes {
        release {
            if (releaseSigning != null) {
                signingConfig = signingConfigs.getByName("release")
            }
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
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
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
