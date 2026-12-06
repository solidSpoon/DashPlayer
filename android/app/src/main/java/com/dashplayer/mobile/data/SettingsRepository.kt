package com.dashplayer.mobile.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "dashplayer_prefs")

/**
 * 客户端持久化偏好设置。
 */
data class AppPreferences(
    val serverUrl: String = "",
    val darkTheme: Boolean = true,
    val showEnglish: Boolean = true,
    val showTranslation: Boolean = true,
    val autoPause: Boolean = false,
    val repeatCurrent: Boolean = false,
    val playbackSpeed: Float = 1.0f,
)

/**
 * 基于 DataStore 的本地设置仓库，负责保存服务器地址及播放习惯。
 */
class SettingsRepository(private val context: Context) {

    private object Keys {
        val SERVER_URL = stringPreferencesKey("server_url")
        val DARK_THEME = booleanPreferencesKey("dark_theme")
        val SHOW_ENGLISH = booleanPreferencesKey("show_english")
        val SHOW_TRANSLATION = booleanPreferencesKey("show_translation")
        val AUTO_PAUSE = booleanPreferencesKey("auto_pause")
        val REPEAT_CURRENT = booleanPreferencesKey("repeat_current")
        val PLAYBACK_SPEED = floatPreferencesKey("playback_speed")
    }

    /** 实时订阅全部偏好设置变化。 */
    val preferencesFlow: Flow<AppPreferences> = context.dataStore.data.map { prefs ->
        AppPreferences(
            serverUrl = prefs[Keys.SERVER_URL] ?: "",
            darkTheme = prefs[Keys.DARK_THEME] ?: true,
            showEnglish = prefs[Keys.SHOW_ENGLISH] ?: true,
            showTranslation = prefs[Keys.SHOW_TRANSLATION] ?: true,
            autoPause = prefs[Keys.AUTO_PAUSE] ?: false,
            repeatCurrent = prefs[Keys.REPEAT_CURRENT] ?: false,
            playbackSpeed = prefs[Keys.PLAYBACK_SPEED] ?: 1.0f,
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

    /** 保存句末自动暂停开关。 */
    suspend fun setAutoPause(enabled: Boolean) {
        context.dataStore.edit { it[Keys.AUTO_PAUSE] = enabled }
    }

    /** 保存单句循环开关。 */
    suspend fun setRepeatCurrent(enabled: Boolean) {
        context.dataStore.edit { it[Keys.REPEAT_CURRENT] = enabled }
    }

    /** 保存默认播放倍速。 */
    suspend fun setPlaybackSpeed(speed: Float) {
        context.dataStore.edit { it[Keys.PLAYBACK_SPEED] = speed }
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
