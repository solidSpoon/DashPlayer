package com.dashplayer.mobile.data

import com.dashplayer.mobile.data.model.ApiErrorResponse
import com.dashplayer.mobile.data.model.CancelTranscriptionResponse
import com.dashplayer.mobile.data.model.DictionaryResponse
import com.dashplayer.mobile.data.model.DictionaryResult
import com.dashplayer.mobile.data.model.DownloadChoiceReply
import com.dashplayer.mobile.data.model.DownloadSessionListResponse
import com.dashplayer.mobile.data.model.MobileDownloadChoiceCard
import com.dashplayer.mobile.data.model.MobileDownloadContext
import com.dashplayer.mobile.data.model.MobileDownloadMediaCard
import com.dashplayer.mobile.data.model.MobileDownloadSessionDetail
import com.dashplayer.mobile.data.model.MobileDownloadSessionSummary
import com.dashplayer.mobile.data.model.MobileRecentItem
import com.dashplayer.mobile.data.model.MobileVideoTranscriptionStatus
import com.dashplayer.mobile.data.model.MobileVocabularyWordItem
import com.dashplayer.mobile.data.model.MobileWanderWordItem
import com.dashplayer.mobile.data.model.MobileWatchDetail
import com.dashplayer.mobile.data.model.MobileWordClipsDetail
import com.dashplayer.mobile.data.model.OpenDownloadedVideoRequest
import com.dashplayer.mobile.data.model.OpenDownloadedVideoResponse
import com.dashplayer.mobile.data.model.RecentListResponse
import com.dashplayer.mobile.data.model.RemotePlaybackModeConfig
import com.dashplayer.mobile.data.model.SendDownloadMessageRequest
import com.dashplayer.mobile.data.model.SetWordMasteredRequest
import com.dashplayer.mobile.data.model.SetWordMasteredResponse
import com.dashplayer.mobile.data.model.StartDownloadRequest
import com.dashplayer.mobile.data.model.StartTranscriptionRequest
import com.dashplayer.mobile.data.model.StartTranscriptionResponse
import com.dashplayer.mobile.data.model.TranslateRequest
import com.dashplayer.mobile.data.model.TranslateResponse
import com.dashplayer.mobile.data.model.VideoProgressResponse
import com.dashplayer.mobile.data.model.VocabularyWordsResponse
import com.dashplayer.mobile.data.model.WanderWordsResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * 手机端接口请求异常，保留 HTTP 状态码以便区分服务端不支持（404）与业务错误。
 */
class MobileApiException(
    val statusCode: Int,
    message: String,
) : IOException(message) {
    /** 当前连接的桌面端是否因为版本较旧而缺少该接口。 */
    val isUnsupportedEndpoint: Boolean
        get() = statusCode == 404
}

/**
 * 将请求异常转换为面向用户的提示文案；遇到旧版桌面端缺少接口（HTTP 404）时给出升级指引。
 */
fun Throwable.toFriendlyApiMessage(featureName: String, fallback: String): String {
    if (this is MobileApiException && isUnsupportedEndpoint) {
        return "当前连接的电脑端 DashPlayer 版本暂不支持「$featureName」，请升级或切换到新版电脑端后再试"
    }
    return message?.takeIf { it.isNotBlank() } ?: fallback
}

/**
 * DashPlayer 桌面端手机访问服务的 HTTP 客户端。
 *
 * 线程安全，支持运行时动态切换 `baseUrl`（例如用户在设置页更改 IP/端口）。
 */
class DashPlayerApi {

    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
        encodeDefaults = true
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var baseUrl: String = ""

    /** 更新当前桌面端服务根地址。 */
    fun updateBaseUrl(url: String) {
        baseUrl = SettingsRepository.normalizeServerUrl(url)
    }

    /** 将后端返回的相对资源路径拼接为完整 URL。 */
    fun resolveUrl(relativePath: String): String {
        if (relativePath.startsWith("http://") || relativePath.startsWith("https://")) {
            return relativePath
        }
        val root = baseUrl.trimEnd('/')
        val path = if (relativePath.startsWith("/")) relativePath else "/$relativePath"
        return "$root$path"
    }

    /** 根据已保存的地址查询电脑端版本，避免切换地址时读到上一个服务。 */
    suspend fun getDesktopVersion(serverUrl: String): String =
        getJson<VersionResponse>(requireBaseUrl(serverUrl) + "/api/version").version

    /** 电脑端返回的应用版本，字段缺失时拒绝解析。 */
    @kotlinx.serialization.Serializable
    private data class VersionResponse(val version: String)

    /** 拉取最近播放列表，并可用于测试服务连通性。 */
    suspend fun listRecent(overrideBaseUrl: String? = null): List<MobileRecentItem> {
        val root = overrideBaseUrl?.let { SettingsRepository.normalizeServerUrl(it) } ?: baseUrl
        val url = requireBaseUrl(root) + "/api/recent"
        return getJson<RecentListResponse>(url).items
    }

    /** 拉取指定观看记录的详情、视频流地址与字幕。 */
    suspend fun getWatchDetail(id: String): MobileWatchDetail {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/videos")
            .addPathSegment(id)
            .build()
            .toString()
        return getJson(url)
    }

    /** 读取服务端记录的最新播放进度（秒），用于切回前台或继续播放前同步电脑端进度。 */
    suspend fun getVideoProgress(id: String): Double {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/videos")
            .addPathSegment(id)
            .addPathSegment("progress")
            .build()
            .toString()
        return getJson<VideoProgressResponse>(url).position
    }

    /** 上报视频播放进度（秒）。 */
    suspend fun saveProgress(id: String, positionSeconds: Double) {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/videos")
            .addPathSegment(id)
            .addPathSegment("progress")
            .build()
            .toString()
        val payload = """{"position":$positionSeconds}"""
        postJsonUnit(url, payload)
    }

    /** 查询单个英文单词释义。 */
    suspend fun lookupWord(word: String): DictionaryResult? {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/dictionary")
            .addQueryParameter("word", word)
            .build()
            .toString()
        return getJson<DictionaryResponse>(url).result
    }

    /** 批量翻译字幕行（单次最多 50 行）。 */
    suspend fun translateTexts(texts: List<String>): List<String> {
        if (texts.isEmpty()) return emptyList()
        val root = requireBaseUrl(baseUrl)
        val url = "$root/api/translate"
        val body = json.encodeToString(TranslateRequest(texts))
        return postJson<TranslateResponse>(url, body).translations
    }

    /** 获取词汇工坊中可用于随机浏览的候选单词列表。 */
    suspend fun listWanderWords(): List<MobileWanderWordItem> {
        val root = requireBaseUrl(baseUrl)
        return getJson<WanderWordsResponse>("$root/api/vocabulary/wander-words").items
    }

    /** 获取指定单词的词典释义与有效学习片段列表。 */
    suspend fun getWordClips(word: String): MobileWordClipsDetail {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/vocabulary/word-clips")
            .addQueryParameter("word", word)
            .build()
            .toString()
        return getJson(url)
    }

    /** 切换指定单词的“已熟悉”状态。 */
    suspend fun setWordMastered(word: String, mastered: Boolean): SetWordMasteredResponse {
        val root = requireBaseUrl(baseUrl)
        val url = "$root/api/vocabulary/mastered"
        val body = json.encodeToString(SetWordMasteredRequest(word = word, mastered = mastered))
        return postJson(url, body)
    }

    /** 获取词表全部单词（含学习中与已掌握状态及片段数）。 */
    suspend fun listAllWords(): List<MobileVocabularyWordItem> {
        val root = requireBaseUrl(baseUrl)
        return getJson<VocabularyWordsResponse>("$root/api/vocabulary/words").items
    }

    /** 获取下载工作台就绪上下文。 */
    suspend fun getDownloadContext(): MobileDownloadContext {
        val root = requireBaseUrl(baseUrl)
        return getJson("$root/api/downloads/context")
    }

    /** 获取全部下载会话摘要。 */
    suspend fun listDownloadSessions(): List<MobileDownloadSessionSummary> {
        val root = requireBaseUrl(baseUrl)
        return getJson<DownloadSessionListResponse>("$root/api/downloads").items
    }

    /** 获取指定下载会话完整详情与对话时间线。 */
    suspend fun getDownloadSession(sessionId: String): MobileDownloadSessionDetail {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/downloads")
            .addPathSegment(sessionId)
            .build()
            .toString()
        return getJson(url)
    }

    /** 发起新的视频下载会话。 */
    suspend fun startDownload(targetUrl: String): MobileDownloadSessionDetail {
        val root = requireBaseUrl(baseUrl)
        val body = json.encodeToString(StartDownloadRequest(url = targetUrl))
        return postJson("$root/api/downloads", body)
    }

    /** 向指定下载会话发送追问或交互选择卡片回复。 */
    suspend fun sendDownloadMessage(
        sessionId: String,
        message: String,
        choiceReply: DownloadChoiceReply? = null,
    ) {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/downloads")
            .addPathSegment(sessionId)
            .addPathSegment("messages")
            .build()
            .toString()
        val body = json.encodeToString(
            SendDownloadMessageRequest(message = message, choiceReply = choiceReply),
        )
        postJsonUnit(url, body)
    }

    /** 中止指定下载会话当前回合。 */
    suspend fun abortDownloadSession(sessionId: String) {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/downloads")
            .addPathSegment(sessionId)
            .addPathSegment("abort")
            .build()
            .toString()
        postJsonUnit(url, "{}")
    }

    /** 删除指定下载会话及其历史记录。 */
    suspend fun deleteDownloadSession(sessionId: String) {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/downloads")
            .addPathSegment(sessionId)
            .build()
            .toString()
        deleteUnit(url)
    }

    /** 将下载完成的视频卡片关联为观看记录，返回观看记录标识。 */
    suspend fun openDownloadedVideo(sessionId: String, itemId: String): String {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/downloads")
            .addPathSegment(sessionId)
            .addPathSegment("open-video")
            .build()
            .toString()
        val body = json.encodeToString(OpenDownloadedVideoRequest(itemId = itemId))
        return postJson<OpenDownloadedVideoResponse>(url, body).watchId
    }

    /** 查询指定观看记录的字幕生成状态；附带当前播放位置时后端会优先识别附近分片。 */
    suspend fun getVideoTranscriptionStatus(
        videoId: String,
        currentPosition: Double? = null,
    ): MobileVideoTranscriptionStatus {
        val root = requireBaseUrl(baseUrl)
        val builder = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/videos")
            .addPathSegment(videoId)
            .addPathSegment("transcription")
        if (currentPosition != null && currentPosition.isFinite() && currentPosition >= 0.0) {
            builder.addQueryParameter("position", currentPosition.toString())
        }
        return getJson(builder.build().toString())
    }

    /** 为指定观看记录启动电脑端字幕生成。 */
    suspend fun startVideoTranscription(
        videoId: String,
        currentPosition: Double? = null,
    ): StartTranscriptionResponse {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/videos")
            .addPathSegment(videoId)
            .addPathSegment("transcription")
            .build()
            .toString()
        val body = json.encodeToString(StartTranscriptionRequest(currentPosition = currentPosition))
        return postJson(url, body)
    }

    /** 取消指定观看记录正在排队或运行中的字幕生成任务。 */
    suspend fun cancelVideoTranscription(videoId: String): Boolean {
        val root = requireBaseUrl(baseUrl)
        val url = root.toHttpUrlOrNull()!!.newBuilder()
            .addPathSegments("api/videos")
            .addPathSegment(videoId)
            .addPathSegment("transcription")
            .addPathSegment("cancel")
            .build()
            .toString()
        return postJson<CancelTranscriptionResponse>(url, "{}").cancelled
    }

    /** 读取电脑端统一持久化的播放模式预设列表。 */
    suspend fun getPlaybackModes(): RemotePlaybackModeConfig {
        val root = requireBaseUrl(baseUrl)
        return getJson("$root/api/playback-modes")
    }

    /** 将修改后的播放模式预设同步保存到电脑端配置文件。 */
    suspend fun savePlaybackModes(config: RemotePlaybackModeConfig) {
        val root = requireBaseUrl(baseUrl)
        val body = json.encodeToString(config)
        postJsonUnit("$root/api/playback-modes", body)
    }

    /** 解析时间线条目中的媒体卡片对象。 */
    fun parseMediaCard(card: JsonObject?): MobileDownloadMediaCard? {
        if (card == null) return null
        return runCatching { json.decodeFromJsonElement<MobileDownloadMediaCard>(card) }.getOrNull()
    }

    /** 解析时间线条目中的交互提问卡片对象。 */
    fun parseChoiceCard(card: JsonObject?): MobileDownloadChoiceCard? {
        if (card == null) return null
        return runCatching { json.decodeFromJsonElement<MobileDownloadChoiceCard>(card) }.getOrNull()
    }

    private fun requireBaseUrl(url: String): String {
        val trimmed = url.trimEnd('/')
        if (trimmed.isEmpty()) {
            throw IOException("尚未配置桌面端服务地址")
        }
        if (trimmed.toHttpUrlOrNull() == null) {
            throw IOException("服务地址格式无效：$trimmed")
        }
        return trimmed
    }

    private suspend inline fun <reified T> getJson(url: String): T = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(url).get().build()
        executeJsonRequest(request)
    }

    private suspend inline fun <reified T> postJson(url: String, jsonBody: String): T =
        withContext(Dispatchers.IO) {
            val body = jsonBody.toRequestBody(JSON_MEDIA_TYPE)
            val request = Request.Builder().url(url).post(body).build()
            executeJsonRequest(request)
        }

    private suspend fun postJsonUnit(url: String, jsonBody: String) = withContext(Dispatchers.IO) {
        val body = jsonBody.toRequestBody(JSON_MEDIA_TYPE)
        val request = Request.Builder().url(url).post(body).build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                throw MobileApiException(
                    response.code,
                    extractErrorMessage(response.code, response.body?.string()),
                )
            }
        }
    }

    private suspend fun deleteUnit(url: String) = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(url).delete().build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                throw MobileApiException(
                    response.code,
                    extractErrorMessage(response.code, response.body?.string()),
                )
            }
        }
    }

    private inline fun <reified T> executeJsonRequest(request: Request): T {
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw MobileApiException(
                    response.code,
                    extractErrorMessage(response.code, raw),
                )
            }
            return json.decodeFromString(raw)
        }
    }

    private fun extractErrorMessage(code: Int, rawBody: String?): String {
        if (!rawBody.isNullOrBlank()) {
            runCatching {
                val parsed = json.decodeFromString<ApiErrorResponse>(rawBody)
                if (parsed.error.isNotBlank()) return parsed.error
            }
        }
        return "请求失败（HTTP $code）"
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
