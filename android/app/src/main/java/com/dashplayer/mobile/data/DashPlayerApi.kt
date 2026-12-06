package com.dashplayer.mobile.data

import com.dashplayer.mobile.data.model.ApiErrorResponse
import com.dashplayer.mobile.data.model.DictionaryResponse
import com.dashplayer.mobile.data.model.DictionaryResult
import com.dashplayer.mobile.data.model.MobileRecentItem
import com.dashplayer.mobile.data.model.MobileVocabularyWordItem
import com.dashplayer.mobile.data.model.MobileWanderWordItem
import com.dashplayer.mobile.data.model.MobileWatchDetail
import com.dashplayer.mobile.data.model.MobileWordClipsDetail
import com.dashplayer.mobile.data.model.RecentListResponse
import com.dashplayer.mobile.data.model.SetWordMasteredRequest
import com.dashplayer.mobile.data.model.SetWordMasteredResponse
import com.dashplayer.mobile.data.model.TranslateRequest
import com.dashplayer.mobile.data.model.TranslateResponse
import com.dashplayer.mobile.data.model.VocabularyWordsResponse
import com.dashplayer.mobile.data.model.WanderWordsResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * DashPlayer 桌面端手机访问服务的 HTTP 客户端。
 *
 * 线程安全，支持运行时动态切换 `baseUrl`（例如用户在设置页更改 IP/端口）。
 */
class DashPlayerApi {

    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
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
                throw IOException(extractErrorMessage(response.code, response.body?.string()))
            }
        }
    }

    private inline fun <reified T> executeJsonRequest(request: Request): T {
        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IOException(extractErrorMessage(response.code, raw))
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
