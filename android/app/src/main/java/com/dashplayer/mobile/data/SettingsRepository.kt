package com.dashplayer.mobile.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.dashplayer.mobile.data.model.ActivePlaybackMode
import com.dashplayer.mobile.data.model.PlaybackGapSpec
import com.dashplayer.mobile.data.model.PlaybackModePreset
import com.dashplayer.mobile.data.model.PlaybackModeStoreState
import com.dashplayer.mobile.data.model.PlaybackRepeatSpec
import com.dashplayer.mobile.data.model.PlaybackSpeedSpec
import com.dashplayer.mobile.data.model.createBuiltinPlaybackPresets
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.util.UUID

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "dashplayer_prefs")

/**
 * 客户端持久化偏好设置。
 */
data class AppPreferences(
    val serverUrl: String = "",
    val darkTheme: Boolean = true,
    val showEnglish: Boolean = true,
    val showTranslation: Boolean = true,
    val playbackMode: PlaybackModeStoreState = PlaybackModeStoreState(),
)

/**
 * 基于 DataStore 的本地设置仓库，负责保存服务器地址、外观及完整播放模式预设。
 */
class SettingsRepository(private val context: Context) {

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private object Keys {
        val SERVER_URL = stringPreferencesKey("server_url")
        val DARK_THEME = booleanPreferencesKey("dark_theme")
        val SHOW_ENGLISH = booleanPreferencesKey("show_english")
        val SHOW_TRANSLATION = booleanPreferencesKey("show_translation")
        val AUTO_PAUSE = booleanPreferencesKey("auto_pause")
        val REPEAT_CURRENT = booleanPreferencesKey("repeat_current")
        val PLAYBACK_SPEED = floatPreferencesKey("playback_speed")
        val PLAYBACK_MODE_STATE = stringPreferencesKey("playback_mode_state")
    }

    /** 实时订阅全部偏好设置变化。 */
    val preferencesFlow: Flow<AppPreferences> = context.dataStore.data.map { prefs ->
        AppPreferences(
            serverUrl = prefs[Keys.SERVER_URL] ?: "",
            darkTheme = prefs[Keys.DARK_THEME] ?: true,
            showEnglish = prefs[Keys.SHOW_ENGLISH] ?: true,
            showTranslation = prefs[Keys.SHOW_TRANSLATION] ?: true,
            playbackMode = decodePlaybackModeState(prefs),
        )
    }

    /** 保存桌面端服务地址（自动去除末尾斜杠）。 */
    suspend fun setServerUrl(url: String) {
        val normalized = normalizeServerUrl(url)
        context.dataStore.edit { it[Keys.SERVER_URL] = normalized }
    }

    /** 保存深色/浅色主题偏好。 */
    suspend fun setDarkTheme(dark: Boolean) {
        context.dataStore.edit { it[Keys.DARK_THEME] = dark }
    }

    /** 保存英文字幕显示开关。 */
    suspend fun setShowEnglish(show: Boolean) {
        context.dataStore.edit { it[Keys.SHOW_ENGLISH] = show }
    }

    /** 保存中文翻译显示开关。 */
    suspend fun setShowTranslation(show: Boolean) {
        context.dataStore.edit { it[Keys.SHOW_TRANSLATION] = show }
    }

    /** 切换生效的播放模式预设，并将该预设的完整参数同步为当前实时生效值。 */
    suspend fun selectPlaybackPreset(presetId: String) {
        editPlaybackModeState { current ->
            val target = current.presets.find { it.id == presetId } ?: return@editPlaybackModeState current
            current.copy(
                active = ActivePlaybackMode(
                    activePresetId = target.id,
                    speed = target.speed,
                    repeat = target.repeat,
                    gap = target.gap,
                    skipGap = target.skipGap,
                    rewindOnResume = target.rewindOnResume,
                ),
            )
        }
    }

    /** 实时微调当前播放模式参数（立即生效，不覆盖已保存预设）。 */
    suspend fun updateActivePlaybackMode(transform: (ActivePlaybackMode) -> ActivePlaybackMode) {
        editPlaybackModeState { current ->
            current.copy(active = transform(current.active))
        }
    }

    /** 将当前实时参数覆写回指定预设。 */
    suspend fun updatePresetFromActive(presetId: String) {
        editPlaybackModeState { current ->
            val active = current.active
            val updated = current.presets.map { preset ->
                if (preset.id == presetId) {
                    preset.copy(
                        speed = active.speed,
                        repeat = active.repeat,
                        gap = active.gap,
                        skipGap = active.skipGap,
                        rewindOnResume = active.rewindOnResume,
                    )
                } else {
                    preset
                }
            }
            current.copy(presets = updated)
        }
    }

    /** 将当前实时参数另存为新的自定义预设并选中它。 */
    suspend fun saveActiveAsNewPreset(rawName: String) {
        editPlaybackModeState { current ->
            val active = current.active
            val trimmed = rawName.trim().ifEmpty { active.summaryText() }
            val newId = "custom-${UUID.randomUUID().toString().take(8)}"
            val created = PlaybackModePreset(
                id = newId,
                name = trimmed,
                builtin = false,
                speed = active.speed,
                repeat = active.repeat,
                gap = active.gap,
                skipGap = active.skipGap,
                rewindOnResume = active.rewindOnResume,
            )
            current.copy(
                active = active.copy(activePresetId = newId),
                presets = current.presets + created,
            )
        }
    }

    /** 删除指定预设（基线「常规观看」不可删除）。 */
    suspend fun deletePlaybackPreset(presetId: String) {
        if (presetId == "normal") return
        editPlaybackModeState { current ->
            val remaining = current.presets.filterNot { it.id == presetId }
            val nextActive = if (current.active.activePresetId == presetId) {
                val normal = remaining.find { it.id == "normal" } ?: createBuiltinPlaybackPresets().first()
                ActivePlaybackMode(
                    activePresetId = normal.id,
                    speed = normal.speed,
                    repeat = normal.repeat,
                    gap = normal.gap,
                    skipGap = normal.skipGap,
                    rewindOnResume = normal.rewindOnResume,
                )
            } else {
                current.active
            }
            current.copy(active = nextActive, presets = remaining)
        }
    }

    /** 将电脑端下发的共享预设同步到本地缓存（保留当前激活预设标识，若不存在则回落常规观看）。 */
    suspend fun syncPresetsFromServer(remotePresets: List<PlaybackModePreset>) {
        if (remotePresets.isEmpty()) return
        editPlaybackModeState { current ->
            val matched = remotePresets.find { it.id == current.active.activePresetId }
            val nextActive = if (matched != null) {
                current.active.copy(
                    speed = matched.speed,
                    repeat = matched.repeat,
                    gap = matched.gap,
                    skipGap = matched.skipGap,
                    rewindOnResume = matched.rewindOnResume,
                )
            } else {
                val normal = remotePresets.find { it.id == "normal" } ?: remotePresets.first()
                ActivePlaybackMode(
                    activePresetId = normal.id,
                    speed = normal.speed,
                    repeat = normal.repeat,
                    gap = normal.gap,
                    skipGap = normal.skipGap,
                    rewindOnResume = normal.rewindOnResume,
                )
            }
            current.copy(active = nextActive, presets = remotePresets)
        }
    }

    /** 读取当前持久化中的完整预设列表（用于修改后立即同步回电脑端）。 */
    suspend fun getPlaybackPresetsSnapshot(): List<PlaybackModePreset> {
        return preferencesFlow.first().playbackMode.presets
    }

    /** 恢复全部 6 套官方内置预设，同时保留用户自建的自定义预设。 */
    suspend fun restoreBuiltinPlaybackPresets() {
        editPlaybackModeState { current ->
            val builtins = createBuiltinPlaybackPresets()
            val customs = current.presets.filter { !it.builtin }
            val merged = builtins + customs
            val activePreset = merged.find { it.id == current.active.activePresetId } ?: builtins.first()
            current.copy(
                active = ActivePlaybackMode(
                    activePresetId = activePreset.id,
                    speed = activePreset.speed,
                    repeat = activePreset.repeat,
                    gap = activePreset.gap,
                    skipGap = activePreset.skipGap,
                    rewindOnResume = activePreset.rewindOnResume,
                ),
                presets = merged,
            )
        }
    }

    private suspend fun editPlaybackModeState(transform: (PlaybackModeStoreState) -> PlaybackModeStoreState) {
        context.dataStore.edit { prefs ->
            val current = decodePlaybackModeState(prefs)
            val next = transform(current)
            prefs[Keys.PLAYBACK_MODE_STATE] = json.encodeToString(next)
        }
    }

    private fun decodePlaybackModeState(prefs: Preferences): PlaybackModeStoreState {
        val raw = prefs[Keys.PLAYBACK_MODE_STATE]
        if (!raw.isNullOrBlank()) {
            val decoded = runCatching { json.decodeFromString<PlaybackModeStoreState>(raw) }.getOrNull()
            if (decoded != null && decoded.presets.isNotEmpty()) {
                return decoded
            }
        }
        // 首次升级迁移旧版的倍速 / 单句循环 / 句末自动暂停开关
        val legacySpeed = prefs[Keys.PLAYBACK_SPEED] ?: 1.0f
        val legacyRepeat = prefs[Keys.REPEAT_CURRENT] ?: false
        val legacyAutoPause = prefs[Keys.AUTO_PAUSE] ?: false
        val active = ActivePlaybackMode(
            activePresetId = "normal",
            speed = PlaybackSpeedSpec(mode = "fixed", rate = legacySpeed.coerceIn(0.25f, 4.0f)),
            repeat = if (legacyRepeat) PlaybackRepeatSpec(type = "infinite") else PlaybackRepeatSpec(type = "count", times = 1),
            gap = if (legacyAutoPause) PlaybackGapSpec(mode = "manual") else PlaybackGapSpec(mode = "off"),
        )
        return PlaybackModeStoreState(
            active = active,
            presets = createBuiltinPlaybackPresets(),
        )
    }

    companion object {
        /**
         * 规范化服务器地址：若用户未填协议头则默认补 `http://`，并去掉末尾 `/`。
         */
        fun normalizeServerUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isEmpty()) return ""
            return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                trimmed
            } else {
                "http://$trimmed"
            }
        }
    }
}
