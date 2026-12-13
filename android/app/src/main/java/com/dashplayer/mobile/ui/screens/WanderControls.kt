package com.dashplayer.mobile.ui.screens

import android.content.res.Configuration
import android.speech.tts.TextToSpeech
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.ArrowDropDown
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dashplayer.mobile.data.model.MobileWordClipsDetail
import com.dashplayer.mobile.ui.theme.LocalDashColors
import java.util.Locale

/** 控制当前词揭晓前可见的文字。 */
internal enum class ListeningMode(val label: String) {
    NORMAL("正常"), ENGLISH("隐藏中文"), AUDIO("纯盲听")
}

/** 一次漫游的播放规则。片段数为空表示播放该词的全部片段。 */
internal data class WanderPlan(
    val enabled: Boolean = false,
    val repeats: Int = 2,
    val clips: Int? = 1,
    val pauseSeconds: Int = 0,
)

/** 会话内按词去重，播放时间只统计播放器实际播放的时段。 */
internal class WanderSession {
    val seen = mutableStateMapOf<String, Unit>()
    val mastered = mutableSetOf<String>()
    val played = mutableSetOf<Pair<String, String>>()
    var elapsedMs by mutableLongStateOf(0L)
    private val later = linkedMapOf<String, Int>()

    /** 将当前词安排在最多三个其他词之后，小词库缩短间隔。 */
    fun revisit(word: String, count: Int) {
        later[word] = minOf(3, count - 1)
    }

    /** 刷新词库后剔除已经不再可用的复习词。 */
    fun retainWords(words: Set<String>) {
        later.keys.retainAll(words)
    }

    /** 已展示或已掌握的词取消待复习安排。 */
    fun forgetReminder(word: String) {
        later.remove(word)
    }

    /** 优先取到期的复习词，词袋耗尽时由调用方重新打乱。 */
    fun draw(bag: MutableList<String>, current: String?): String {
        val due = later.keys.firstOrNull { it != current && later.getValue(it) <= 0 }
        val next = due ?: bag.firstOrNull { it != current && it !in later }
            ?: bag.firstOrNull { it != current } ?: bag.first()
        bag.remove(next)
        return next
    }

    /** 仅成功打开单词才推进复习间隔。 */
    fun visited(word: String) {
        seen[word] = Unit
        forgetReminder(word)
        later.keys.forEach { later[it] = later.getValue(it) - 1 }
    }
}

/** 在顶栏切换文字可见范围，更多菜单提供本次统计与自动播放规则。 */
@Composable
internal fun WanderMenu(
    mode: ListeningMode,
    onMode: (ListeningMode) -> Unit,
    plan: WanderPlan,
    onPlan: (WanderPlan) -> Unit,
    session: WanderSession,
    canRefresh: Boolean,
    onRefresh: () -> Unit,
    onPanel: (Boolean) -> Unit,
    panel: Boolean,
) {
    val colors = LocalDashColors.current
    var choosing by remember { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box {
            TextButton(onClick = { choosing = true }) {
                Text(mode.label, color = if (mode == ListeningMode.NORMAL) colors.muted else colors.accent)
                Icon(Icons.Rounded.ArrowDropDown, "选择听力模式", tint = colors.muted)
            }
            DropdownMenu(expanded = choosing, onDismissRequest = { choosing = false }) {
                ListeningMode.entries.forEach { item ->
                    DropdownMenuItem(
                        text = { Text(item.label) },
                        onClick = { choosing = false; onMode(item) },
                    )
                }
            }
        }
        IconButton(onClick = { onPanel(true) }) {
            Icon(Icons.Rounded.MoreHoriz, "漫游设置与本次统计", tint = colors.text)
        }
    }
    if (!panel) return
    AlertDialog(
        onDismissRequest = { onPanel(false) },
        containerColor = colors.surface,
        title = { Text("漫游设置", color = colors.text) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("自动漫游", Modifier.weight(1f), color = colors.text, fontWeight = FontWeight.Bold)
                    Switch(plan.enabled, { onPlan(plan.copy(enabled = it)) })
                }
                if (plan.enabled) {
                    Text("按当前循环模式播放，达到次数后切换。", color = colors.muted)
                    WanderChoice("每个片段播放次数", listOf(1, 2, 3), plan.repeats) {
                        onPlan(plan.copy(repeats = it))
                    }
                    WanderChoice("每个单词的片段数", listOf(1, 3, null), plan.clips) {
                        onPlan(plan.copy(clips = it))
                    }
                    WanderChoice("切换前停顿（秒）", listOf(0, 2, 5), plan.pauseSeconds) {
                        onPlan(plan.copy(pauseSeconds = it))
                    }
                }
                HorizontalDivider(color = colors.border)
                Text("本次漫游", color = colors.text, fontWeight = FontWeight.Bold)
                Text("已浏览 ${session.seen.size} 词 · 已熟悉 ${session.mastered.size} 词", color = colors.text)
                val seconds = session.elapsedMs / 1000
                Text("已播放 ${session.played.size} 个片段 · ${seconds / 60} 分 ${seconds % 60} 秒", color = colors.muted)
            }
        },
        dismissButton = {
            TextButton(enabled = canRefresh, onClick = { onPanel(false); onRefresh() }) { Text("刷新词库") }
        },
        confirmButton = { TextButton(onClick = { onPanel(false) }) { Text("完成") } },
    )
}

/** 展示一组互斥选项，空值代表全部片段。 */
@Composable
private fun <T> WanderChoice(label: String, values: List<T>, selected: T, select: (T) -> Unit) {
    val colors = LocalDashColors.current
    Text(label, color = colors.muted)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        values.forEach { value ->
            FilterChip(
                selected == value, { select(value) },
                label = { Text(value?.toString() ?: "全部") },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = colors.accentSoft,
                    selectedLabelColor = colors.accent,
                ),
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/** 为词头预留固定行数，避免翻页时移动视频和工具栏。纯盲听揭晓前隐藏全部答案。 */
@Composable
internal fun WanderWordHeader(
    detail: MobileWordClipsDetail,
    mode: ListeningMode,
    revealed: Boolean,
    onReveal: () -> Unit,
    onPause: () -> Unit,
    onError: (String) -> Unit,
    playing: Boolean,
) {
    val colors = LocalDashColors.current
    val context = LocalContext.current
    var voice by remember { mutableStateOf<TextToSpeech?>(null) }
    var status by remember { mutableStateOf<Int?>(null) }
    DisposableEffect(context) {
        val engine = TextToSpeech(context) { status = it }
        voice = engine
        onDispose { engine.shutdown() }
    }
    LaunchedEffect(detail.word, playing, mode) { voice?.stop() }
    val hidden = mode == ListeningMode.AUDIO && !revealed
    val lines = if (LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE) 1 else 2
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
        Column {
            Row(Modifier.height(48.dp), verticalAlignment = Alignment.CenterVertically) {
                if (!hidden) {
                    Text(detail.word, Modifier.weight(1f, fill = false), color = colors.accent,
                        fontSize = 24.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    IconButton(
                        modifier = Modifier.size(40.dp),
                        onClick = {
                            val engine = voice
                            when {
                                status == null -> onError("语音服务正在启动，请稍后再试")
                                engine == null || status != TextToSpeech.SUCCESS -> onError("系统语音服务不可用")
                                engine.setLanguage(Locale.US) < 0 -> onError("请先安装系统英语语音包")
                                else -> {
                                    onPause()
                                    if (engine.speak(detail.word, TextToSpeech.QUEUE_FLUSH, null, detail.word) == TextToSpeech.ERROR) {
                                        onError("单词发音失败，请检查系统语音设置")
                                    }
                                }
                            }
                        },
                    ) { Icon(Icons.AutoMirrored.Rounded.VolumeUp, "朗读单词", tint = colors.accent) }
                    if (mode != ListeningMode.NORMAL) {
                        TextButton(onClick = onReveal) {
                            Text(if (revealed) "收起" else "看释义", color = colors.accent)
                        }
                    }
                }
            }
            val summary = if (hidden) "" else wordSummary(detail, mode == ListeningMode.NORMAL || revealed)
            // 按字体缩放预留整行高度，避免中英文混排的实际行高相差几个像素。
            val summaryHeight = with(LocalDensity.current) { 21.sp.toDp() * lines }
            Text(
                text = summary,
                modifier = Modifier.height(summaryHeight),
                color = colors.muted,
                maxLines = lines,
                overflow = TextOverflow.Ellipsis,
                fontSize = 14.sp,
                lineHeight = 19.sp,
            )
        }
        if (hidden) {
            TextButton(onClick = onReveal, modifier = Modifier.matchParentSize()) {
                Text("先听一听，轻点揭晓单词和字幕", color = colors.accent)
            }
        }
    }
}

/** 合并音标与前两条释义。隐藏中文时只保留音标。 */
private fun wordSummary(detail: MobileWordClipsDetail, showMeaning: Boolean): String {
    val phonetic = detail.definition?.phonetic.orEmpty()
    val meaning = detail.definition?.definitions.orEmpty().take(2).joinToString("；") {
        "${it.partOfSpeech} ${it.meaning}".trim()
    }
    return listOfNotNull(
        phonetic.takeIf { it.isNotBlank() }?.let { "/$it/" },
        meaning.takeIf { showMeaning && it.isNotBlank() },
    ).joinToString("   ")
}
