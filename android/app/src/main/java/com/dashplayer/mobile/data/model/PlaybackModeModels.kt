package com.dashplayer.mobile.data.model

import kotlinx.serialization.Serializable
import kotlin.math.roundToInt

/**
 * 倍速策略：固定倍速或按每句遍数递进倍速。
 */
@Serializable
data class PlaybackSpeedSpec(
    /** 模式：`fixed`（固定倍速）或 `progressive`（递进倍速）。 */
    val mode: String = "fixed",
    /** 固定倍速值（0.25 ~ 4.0）。 */
    val rate: Float = 1.0f,
    /** 递进倍速序列（2 ~ 6 步）。 */
    val rates: List<Float> = listOf(0.75f, 1.0f, 1.25f),
)

/**
 * 每句遍数策略：固定遍数或单句无限循环。
 */
@Serializable
data class PlaybackRepeatSpec(
    /** 模式：`count`（固定遍数）或 `infinite`（单句无限循环）。 */
    val type: String = "count",
    /** 固定遍数（1 ~ 20）。 */
    val times: Int = 1,
)

/**
 * 句末停顿策略：关闭、固定秒数、按句长动态留白、手动继续。
 */
@Serializable
data class PlaybackGapSpec(
    /** 模式：`off` / `fixed` / `dynamic` / `manual`。 */
    val mode: String = "off",
    /** 固定停顿秒数（0.5 ~ 30.0）。 */
    val seconds: Float = 2.0f,
    /** 动态留白倍率（0.5 ~ 3.0）。 */
    val ratio: Float = 1.5f,
)

/**
 * 完整播放模式预设，与桌面端 `TrainingPreset` 对齐。
 */
@Serializable
data class PlaybackModePreset(
    val id: String,
    val name: String = "",
    val builtin: Boolean = false,
    val speed: PlaybackSpeedSpec = PlaybackSpeedSpec(),
    val repeat: PlaybackRepeatSpec = PlaybackRepeatSpec(),
    val gap: PlaybackGapSpec = PlaybackGapSpec(),
    val skipGap: Boolean = false,
    val rewindOnResume: Boolean = false,
    val inCycle: Boolean = true,
) {
    /** 预设展示名称（内置预设未自定义名称时返回默认中文名）。 */
    fun displayName(): String {
        if (name.isNotBlank()) return name
        return when (id) {
            "normal" -> "常规观看"
            "intensive-repeat" -> "精听复读"
            "shadowing" -> "影子跟读"
            "dictation" -> "逐句听写"
            "progressive-rates" -> "递进倍速"
            "binge-listening" -> "紧凑泛听"
            else -> "自定义预设"
        }
    }

    /** 预设配置是否与目标实时参数一致。 */
    fun matchesActive(active: ActivePlaybackMode): Boolean {
        val speedSame = if (speed.mode == "progressive" && active.speed.mode == "progressive") {
            speed.rates == active.speed.rates
        } else {
            speed.mode == active.speed.mode &&
                (speed.rate * 100).roundToInt() == (active.speed.rate * 100).roundToInt()
        }
        val repeatSame = if (speed.mode == "progressive") {
            true
        } else {
            repeat.type == active.repeat.type &&
                (repeat.type == "infinite" || repeat.times == active.repeat.times)
        }
        val gapSame = gap.mode == active.gap.mode && when (gap.mode) {
            "fixed" -> (gap.seconds * 10).roundToInt() == (active.gap.seconds * 10).roundToInt()
            "dynamic" -> (gap.ratio * 10).roundToInt() == (active.gap.ratio * 10).roundToInt()
            else -> true
        }
        return speedSame &&
            repeatSame &&
            gapSame &&
            skipGap == active.skipGap &&
            rewindOnResume == active.rewindOnResume
    }

    /** 生成简洁的预设摘要文案（如 `1.0x · 3遍 · 留白 1.5x`）。 */
    fun summaryText(): String = buildPlaybackSummary(speed, repeat, gap, skipGap, rewindOnResume)
}

/**
 * 当前生效的实时播放模式参数（每次切换预设或面板微调立即生效）。
 */
@Serializable
data class ActivePlaybackMode(
    val activePresetId: String = "normal",
    val speed: PlaybackSpeedSpec = PlaybackSpeedSpec(),
    val repeat: PlaybackRepeatSpec = PlaybackRepeatSpec(),
    val gap: PlaybackGapSpec = PlaybackGapSpec(),
    val skipGap: Boolean = false,
    val rewindOnResume: Boolean = false,
    val inCycle: Boolean = true,
) {
    /** 当前模式下单句总播放遍数；无限循环时返回 null。 */
    fun totalPasses(): Int? {
        if (speed.mode == "progressive") {
            return speed.rates.size.coerceAtLeast(2)
        }
        return if (repeat.type == "infinite") null else repeat.times.coerceIn(1, 20)
    }

    /** 获取指定遍数（从 0 开始）应使用的倍速。 */
    fun speedForPass(passIndex: Int): Float {
        if (speed.mode == "progressive") {
            val list = speed.rates.ifEmpty { listOf(0.75f, 1.0f, 1.25f) }
            return list[passIndex.coerceIn(0, list.lastIndex)].coerceIn(0.25f, 4.0f)
        }
        return speed.rate.coerceIn(0.25f, 4.0f)
    }

    /** 判断当前是否处于非基线「常规观看」的训练配置。 */
    fun isNonDefault(): Boolean {
        return speed.mode != "fixed" ||
            (speed.rate * 100).roundToInt() != 100 ||
            repeat.type != "count" ||
            repeat.times != 1 ||
            gap.mode != "off" ||
            skipGap ||
            rewindOnResume
    }

    /** 生成当前生效参数的摘要文案。 */
    fun summaryText(): String = buildPlaybackSummary(speed, repeat, gap, skipGap, rewindOnResume)
}

/**
 * 持久化到 DataStore 的完整播放模式状态。
 */
@Serializable
data class PlaybackModeStoreState(
    val active: ActivePlaybackMode = ActivePlaybackMode(),
    val presets: List<PlaybackModePreset> = createBuiltinPlaybackPresets(),
)

/**
 * 后端 `/api/playback-modes` 返回与保存的共享播放模式快照。
 */
@Serializable
data class RemotePlaybackModeConfig(
    val presets: List<PlaybackModePreset> = emptyList(),
    val activePresetId: String? = null,
    val initialized: Boolean = false,
)

/**
 * 构建与桌面端一致的 6 套出厂内置播放模式预设。
 */
fun createBuiltinPlaybackPresets(): List<PlaybackModePreset> = listOf(
    PlaybackModePreset(
        id = "normal",
        name = "",
        builtin = true,
        speed = PlaybackSpeedSpec(mode = "fixed", rate = 1.0f),
        repeat = PlaybackRepeatSpec(type = "count", times = 1),
        gap = PlaybackGapSpec(mode = "off"),
        skipGap = false,
        rewindOnResume = false,
    ),
    PlaybackModePreset(
        id = "intensive-repeat",
        name = "",
        builtin = true,
        speed = PlaybackSpeedSpec(mode = "fixed", rate = 1.0f),
        repeat = PlaybackRepeatSpec(type = "count", times = 3),
        gap = PlaybackGapSpec(mode = "fixed", seconds = 2.0f),
        skipGap = false,
        rewindOnResume = false,
    ),
    PlaybackModePreset(
        id = "shadowing",
        name = "",
        builtin = true,
        speed = PlaybackSpeedSpec(mode = "fixed", rate = 1.0f),
        repeat = PlaybackRepeatSpec(type = "count", times = 3),
        gap = PlaybackGapSpec(mode = "dynamic", ratio = 1.5f),
        skipGap = false,
        rewindOnResume = false,
    ),
    PlaybackModePreset(
        id = "dictation",
        name = "",
        builtin = true,
        speed = PlaybackSpeedSpec(mode = "fixed", rate = 0.85f),
        repeat = PlaybackRepeatSpec(type = "count", times = 2),
        gap = PlaybackGapSpec(mode = "manual"),
        skipGap = false,
        rewindOnResume = true,
    ),
    PlaybackModePreset(
        id = "progressive-rates",
        name = "",
        builtin = true,
        speed = PlaybackSpeedSpec(mode = "progressive", rates = listOf(0.75f, 1.0f, 1.25f)),
        repeat = PlaybackRepeatSpec(type = "count", times = 3),
        gap = PlaybackGapSpec(mode = "fixed", seconds = 1.0f),
        skipGap = false,
        rewindOnResume = false,
    ),
    PlaybackModePreset(
        id = "binge-listening",
        name = "",
        builtin = true,
        speed = PlaybackSpeedSpec(mode = "fixed", rate = 1.25f),
        repeat = PlaybackRepeatSpec(type = "count", times = 1),
        gap = PlaybackGapSpec(mode = "off"),
        skipGap = true,
        rewindOnResume = false,
    ),
)

/**
 * 格式化倍速数值（去掉多余的尾随 0）。
 */
fun formatSpeedRate(rate: Float): String {
    val hundredths = (rate * 100).roundToInt()
    return when {
        hundredths % 100 == 0 -> "${hundredths / 100}.0x"
        hundredths % 10 == 0 -> "${hundredths / 100}.${(hundredths % 100) / 10}x"
        else -> "${hundredths / 100}.${(hundredths % 100).toString().padStart(2, '0')}x"
    }
}

/**
 * 生成播放模式摘要文案。
 */
fun buildPlaybackSummary(
    speed: PlaybackSpeedSpec,
    repeat: PlaybackRepeatSpec,
    gap: PlaybackGapSpec,
    skipGap: Boolean,
    rewindOnResume: Boolean,
): String {
    val parts = mutableListOf<String>()
    if (speed.mode == "progressive") {
        parts += speed.rates.joinToString("→") { formatSpeedRate(it) }
    } else {
        parts += formatSpeedRate(speed.rate)
        parts += when (repeat.type) {
            "infinite" -> "单句循环"
            else -> "${repeat.times} 遍"
        }
    }
    when (gap.mode) {
        "fixed" -> parts += "停顿 ${formatOneDecimal(gap.seconds)}s"
        "dynamic" -> parts += "留白 ${formatOneDecimal(gap.ratio)}x"
        "manual" -> parts += "手动继续"
    }
    if (skipGap) parts += "跳空隙"
    if (rewindOnResume) parts += "回句首"
    return parts.joinToString(" · ")
}

private fun formatOneDecimal(value: Float): String {
    val tenths = (value * 10).roundToInt()
    return if (tenths % 10 == 0) "${tenths / 10}" else "${tenths / 10}.${tenths % 10}"
}
