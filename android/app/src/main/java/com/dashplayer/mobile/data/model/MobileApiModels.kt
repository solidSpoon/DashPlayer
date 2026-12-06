package com.dashplayer.mobile.data.model

import kotlinx.serialization.Serializable

/**
 * 最近播放条目，对应 `/api/recent`。
 */
@Serializable
data class MobileRecentItem(
    val id: String,
    val title: String,
    val subtitle: String,
    val isFolder: Boolean = false,
    val isAudio: Boolean = false,
    val updatedAt: String = "",
    val position: Double = 0.0,
    val thumbnailUrl: String = "",
)

/**
 * 最近播放列表响应包装。
 */
@Serializable
data class RecentListResponse(
    val items: List<MobileRecentItem> = emptyList(),
)

/**
 * 字幕行，对应 `/api/videos/{id}` 中的字幕列表。
 */
@Serializable
data class MobileSubtitleLine(
    val start: Double,
    val end: Double,
    val en: String,
    val zh: String = "",
)

/**
 * 视频播放详情，对应 `/api/videos/{id}`。
 */
@Serializable
data class MobileWatchDetail(
    val id: String,
    val title: String,
    val subtitle: String = "",
    val isAudio: Boolean = false,
    val streamUrl: String,
    val currentPosition: Double = 0.0,
    val subtitles: List<MobileSubtitleLine> = emptyList(),
    val subtitleMismatchSuspected: Boolean = false,
)

/**
 * 词典例句。
 */
@Serializable
data class DictionaryExample(
    val sentence: String = "",
    val translation: String = "",
)

/**
 * 词典释义项。
 */
@Serializable
data class DictionaryDefinition(
    val partOfSpeech: String = "",
    val meaning: String = "",
    val examples: List<DictionaryExample> = emptyList(),
)

/**
 * 词典查询结果，对应桌面端 `OpenAIDictionaryResult`。
 */
@Serializable
data class DictionaryResult(
    val word: String,
    val phonetic: String = "",
    val definitions: List<DictionaryDefinition> = emptyList(),
    val collins: Int? = null,
    val oxford: Int? = null,
    val tags: List<String> = emptyList(),
)

/**
 * 词典接口响应包装。
 */
@Serializable
data class DictionaryResponse(
    val result: DictionaryResult? = null,
)

/**
 * 批量翻译请求体。
 */
@Serializable
data class TranslateRequest(
    val texts: List<String>,
)

/**
 * 批量翻译响应体。
 */
@Serializable
data class TranslateResponse(
    val translations: List<String> = emptyList(),
)

/**
 * 词汇随机漫游候选单词条目。
 */
@Serializable
data class MobileWanderWordItem(
    val word: String,
    val clipCount: Int,
)

/**
 * 词汇随机漫游候选列表响应包装。
 */
@Serializable
data class WanderWordsResponse(
    val items: List<MobileWanderWordItem> = emptyList(),
)

/**
 * 词汇学习片段中的上下文字幕行。
 */
@Serializable
data class MobileVocabularyClipLine(
    val index: Int = 0,
    val start: Double = 0.0,
    val end: Double = 0.0,
    val en: String = "",
    val zh: String = "",
    val isClip: Boolean = false,
)

/**
 * 词汇学习片段关联的生词词形。
 */
@Serializable
data class ClipVocabularyEntry(
    val word: String,
    val matchedForms: List<String> = emptyList(),
)

/**
 * 词汇学习片段条目。
 */
@Serializable
data class MobileVocabularyClipItem(
    val key: String,
    val videoName: String = "",
    val streamUrl: String,
    val clipContent: List<MobileVocabularyClipLine> = emptyList(),
    val vocabulary: List<ClipVocabularyEntry> = emptyList(),
)

/**
 * 指定单词的词汇随机浏览详情，对应 `/api/vocabulary/word-clips`。
 */
@Serializable
data class MobileWordClipsDetail(
    val word: String,
    val definition: DictionaryResult? = null,
    val clips: List<MobileVocabularyClipItem> = emptyList(),
)

/**
 * 切换单词“已熟悉”状态请求体。
 */
@Serializable
data class SetWordMasteredRequest(
    val word: String,
    val mastered: Boolean,
)

/**
 * 切换单词“已熟悉”状态响应体。
 */
@Serializable
data class SetWordMasteredResponse(
    val word: String,
    val mastered: Boolean,
)

/**
 * 完整词汇表条目，对应 `/api/vocabulary/words`。
 */
@Serializable
data class MobileVocabularyWordItem(
    val word: String,
    val translate: String = "",
    val mastered: Boolean = false,
    val clipCount: Int = 0,
    val updatedAt: String = "",
)

/**
 * 完整词汇表响应包装。
 */
@Serializable
data class VocabularyWordsResponse(
    val items: List<MobileVocabularyWordItem> = emptyList(),
)

/**
 * 服务端通用错误响应体。
 */
@Serializable
data class ApiErrorResponse(
    val error: String = "",
)
