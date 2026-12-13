package com.dashplayer.mobile.ui.screens

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.RepeatOne
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.dashplayer.mobile.data.DashPlayerApi
import com.dashplayer.mobile.data.model.DictionaryResult
import com.dashplayer.mobile.data.model.MobileVocabularyClipItem
import com.dashplayer.mobile.data.model.MobileWanderWordItem
import com.dashplayer.mobile.data.model.MobileWordClipsDetail
import com.dashplayer.mobile.ui.components.ClickableEnglishText
import com.dashplayer.mobile.ui.components.DictionaryBottomSheet
import com.dashplayer.mobile.ui.components.KeepScreenOnEffect
import com.dashplayer.mobile.ui.components.SubtitleTimeIndex
import com.dashplayer.mobile.ui.theme.LocalDashColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.max

/** 漫游页跳句预卷提前量（秒）。 */
private const val WANDER_PREROLL_SEC = 0.08

/**
 * 从指定单词或随机词开始本次漫游，支持分级盲听、延后复习和按播放次数自动切换。
 * 会话状态随页面退出释放，只有熟悉标记写回电脑端。
 */
@androidx.annotation.OptIn(UnstableApi::class)
@Composable
fun VocabularyWanderScreen(
    api: DashPlayerApi,
    serverUrl: String,
    initialWord: String? = null,
    onConsumeInitialWord: () -> Unit = {},
    onOpenDrawer: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    val colors = LocalDashColors.current
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val snackbarHostState = remember { SnackbarHostState() }

    var allWords by remember { mutableStateOf<List<MobileWanderWordItem>>(emptyList()) }
    val shuffleBag = remember { mutableStateListOf<String>() }
    val wordHistory = remember { mutableStateListOf<Pair<String, Int>>() }

    var currentDetail by remember { mutableStateOf<MobileWordClipsDetail?>(null) }
    var clipIndex by remember { mutableIntStateOf(0) }
    var activeLineIndex by remember { mutableIntStateOf(0) }
    var singleSentenceLoop by remember { mutableStateOf(true) }
    var playbackSpeed by remember { mutableFloatStateOf(1.0f) }

    var loading by remember { mutableStateOf(true) }
    var switchingWord by remember { mutableStateOf(false) }
    var markingMastered by remember { mutableStateOf(false) }
    var confirmMastered by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    var isPlaying by remember { mutableStateOf(false) }
    var playWhenReady by remember { mutableStateOf(false) }
    var playbackState by remember { mutableIntStateOf(Player.STATE_IDLE) }
    var userPaused by remember { mutableStateOf(false) }
    var currentPosSec by remember { mutableDoubleStateOf(0.0) }
    var durationSec by remember { mutableDoubleStateOf(0.0) }
    var seekTargetIndex by remember { mutableStateOf<Int?>(null) }

    val session = remember(serverUrl) { WanderSession() }
    var mode by remember { mutableStateOf(ListeningMode.NORMAL) }
    var revealed by remember { mutableStateOf(false) }
    var plan by remember { mutableStateOf(WanderPlan()) }
    var panel by remember { mutableStateOf(false) }
    var visit by remember { mutableIntStateOf(0) }
    var clipNumber by remember { mutableIntStateOf(1) }
    var iteration by remember { mutableIntStateOf(1) }
    var waiting by remember { mutableStateOf(false) }
    var restart by remember { mutableIntStateOf(0) }
    val busy = loading || switchingWord || markingMastered
    val blind = mode == ListeningMode.AUDIO && !revealed

    var dictWord by remember { mutableStateOf<String?>(null) }
    var dictResult by remember { mutableStateOf<DictionaryResult?>(null) }
    var dictLoading by remember { mutableStateOf(false) }
    var dictError by remember { mutableStateOf<String?>(null) }

    val subtitleListState = rememberLazyListState()

    val exoPlayer = remember(context) {
        ExoPlayer.Builder(context).build().apply {
            repeatMode = Player.REPEAT_MODE_OFF
        }
    }

    val activeClip: MobileVocabularyClipItem? = currentDetail?.clips?.getOrNull(clipIndex)
    val mainSentenceIndex = remember(activeClip) {
        val lines = activeClip?.clipContent.orEmpty()
        if (lines.isEmpty()) 0
        else lines.indexOfFirst { it.isClip }.let { if (it >= 0) it else lines.size / 2 }
    }

    val subtitleIndex = remember(activeClip) {
        val lines = activeClip?.clipContent.orEmpty()
        SubtitleTimeIndex(lines.map { it.start to it.end })
    }

    // 播放及循环缓冲期间可靠保持屏幕常亮
    KeepScreenOnEffect(keepOn = waiting || isPlaying || (playWhenReady && playbackState == Player.STATE_BUFFERING))

    // 切词或超时 3 秒未二次点击时重置“已熟悉”确认态
    LaunchedEffect(currentDetail?.word) {
        confirmMastered = false
    }
    LaunchedEffect(confirmMastered) {
        if (confirmMastered) {
            delay(3000L)
            confirmMastered = false
        }
    }

    LaunchedEffect(playbackSpeed) {
        exoPlayer.playbackParameters = PlaybackParameters(playbackSpeed)
    }

    /** 用户主动跳句时取消尚未完成的自动切换。 */
    fun seekToClipLine(lineIdx: Int, autoPlay: Boolean) {
        val lines = activeClip?.clipContent.orEmpty()
        if (lineIdx !in lines.indices) return
        restart++
        seekTargetIndex = lineIdx
        activeLineIndex = lineIdx
        val targetMs = (max(0.0, subtitleIndex.startOf(lineIdx) - WANDER_PREROLL_SEC) * 1000).toLong()
        exoPlayer.seekTo(targetMs)
        if (autoPlay) {
            confirmMastered = false
            userPaused = false
            exoPlayer.play()
        }
    }

    DisposableEffect(exoPlayer) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
            }

            override fun onPlayWhenReadyChanged(ready: Boolean, reason: Int) {
                playWhenReady = ready
            }

            /** 只同步状态，播放结束统一交由当前片段的循环处理。 */
            override fun onPlaybackStateChanged(state: Int) {
                playbackState = state
                if (state == Player.STATE_READY) {
                    val durMs = exoPlayer.duration
                    if (durMs > 0 && durMs != C.TIME_UNSET) {
                        durationSec = durMs / 1000.0
                    }
                }
            }
        }
        exoPlayer.addListener(listener)
        onDispose {
            exoPlayer.removeListener(listener)
            exoPlayer.release()
        }
    }

    fun refillBag(lastWord: String?) {
        val shuffled = allWords.map { it.word }.shuffled().toMutableList()
        if (lastWord != null && shuffled.size > 1 && shuffled.first().equals(lastWord, ignoreCase = true)) {
            val swapIdx = (1 until shuffled.size).random()
            val tmp = shuffled[0]
            shuffled[0] = shuffled[swapIdx]
            shuffled[swapIdx] = tmp
        }
        shuffleBag.clear()
        shuffleBag.addAll(shuffled)
    }

    /** 成功载入后开始新一轮播放，即使新旧单词引用同一片段也重新定位。 */
    suspend fun loadWordDetail(
        word: String,
        preferredClipIndex: Int?,
        recordHistory: Boolean,
        initialLoad: Boolean = false,
    ) {
        val prevWord = currentDetail?.word
        val prevClipIdx = clipIndex
        exoPlayer.pause()
        if (initialLoad) loading = true else switchingWord = true
        error = null
        runCatching { api.getWordClips(word) }
            .onSuccess { detail ->
                if (recordHistory && prevWord != null && !prevWord.equals(word, ignoreCase = true)) {
                    wordHistory.add(prevWord to prevClipIdx)
                    if (wordHistory.size > 30) {
                        wordHistory.removeAt(0)
                    }
                }
                currentDetail = detail
                revealed = false
                visit++
                clipNumber = 1
                session.visited(detail.word)
                shuffleBag.remove(detail.word)
                confirmMastered = false
                clipIndex = when {
                    detail.clips.isEmpty() -> 0
                    preferredClipIndex != null -> preferredClipIndex.coerceIn(0, detail.clips.lastIndex)
                    else -> detail.clips.indices.random()
                }
            }
            .onFailure {
                val message = it.message ?: "加载词汇片段失败"
                error = message
                userPaused = true
                plan = plan.copy(enabled = false)
                if (currentDetail != null) scope.launch { snackbarHostState.showSnackbar(message) }
            }
        loading = false
        switchingWord = false
    }

    /** 优先复习到期单词，标记熟悉后不将该词记入回退历史。 */
    suspend fun pickNextWord(initialLoad: Boolean = false, history: Boolean = true) {
        if (allWords.isEmpty()) {
            currentDetail = null
            loading = false
            return
        }
        if (shuffleBag.isEmpty()) {
            refillBag(currentDetail?.word)
        }
        if (shuffleBag.size == 1 && shuffleBag.first() == currentDetail?.word && allWords.size > 1) {
            refillBag(currentDetail?.word)
        }
        val nextWord = session.draw(shuffleBag, currentDetail?.word)
        loadWordDetail(
            word = nextWord,
            preferredClipIndex = null,
            recordHistory = history && !initialLoad,
            initialLoad = initialLoad,
        )
    }

    /** 仅在成功返回历史单词后移除对应记录。 */
    fun pickPreviousWord() {
        if (wordHistory.isEmpty() || switchingWord) return
        val (prevWord, prevClipIdx) = wordHistory.last()
        scope.launch {
            loadWordDetail(
                word = prevWord,
                preferredClipIndex = prevClipIdx,
                recordHistory = false,
            )
            if (error == null && wordHistory.isNotEmpty()) wordHistory.removeAt(wordHistory.lastIndex)
        }
    }

    /** 写入成功后清除复习安排，撤销时同步恢复本次统计和原片段。 */
    fun markCurrentWordMastered() {
        val detail = currentDetail ?: return
        if (markingMastered || switchingWord) return
        val targetWord = detail.word
        val prevClipIdx = clipIndex
        val prevClipCount = detail.clips.size

        scope.launch {
            markingMastered = true
            runCatching { api.setWordMastered(targetWord, mastered = true) }
                .onSuccess {
                    allWords = allWords.filterNot { it.word.equals(targetWord, ignoreCase = true) }
                    shuffleBag.removeAll { it.equals(targetWord, ignoreCase = true) }
                    wordHistory.removeAll { it.first.equals(targetWord, ignoreCase = true) }

                    session.mastered.add(targetWord)
                    session.forgetReminder(targetWord)
                    pickNextWord(history = false)
                    markingMastered = false

                    val result = snackbarHostState.showSnackbar(
                        message = "已标记「$targetWord」为已熟悉",
                        actionLabel = "撤销",
                        duration = SnackbarDuration.Short,
                    )
                    if (result == SnackbarResult.ActionPerformed) {
                        markingMastered = true
                        runCatching { api.setWordMastered(targetWord, mastered = false) }
                            .onSuccess {
                                session.mastered.remove(targetWord)
                                if (allWords.none { it.word.equals(targetWord, ignoreCase = true) }) {
                                    allWords = allWords + MobileWanderWordItem(
                                        word = targetWord,
                                        clipCount = prevClipCount,
                                    )
                                }
                                loadWordDetail(
                                    word = targetWord,
                                    preferredClipIndex = prevClipIdx,
                                    recordHistory = false,
                                )
                            }
                            .onFailure { err ->
                                markingMastered = false
                                snackbarHostState.showSnackbar(err.message ?: "撤销失败")
                            }
                        markingMastered = false
                    }
                }
                .onFailure { err ->
                    markingMastered = false
                    snackbarHostState.showSnackbar(err.message ?: "标记已熟悉失败")
                }
        }
    }

    fun handleMasteredClick() {
        if (markingMastered || switchingWord) return
        if (!confirmMastered) {
            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            confirmMastered = true
        } else {
            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
            confirmMastered = false
            markCurrentWordMastered()
        }
    }

    /** 刷新可用词库，保留当次学习统计。 */
    fun reloadAll(preferredInitialWord: String? = null) {
        scope.launch {
            exoPlayer.pause()
            loading = true
            error = null
            wordHistory.clear()
            runCatching { api.listWanderWords() }
                .onSuccess { list ->
                    session.retainWords(list.map { it.word }.toSet())
                    allWords = list
                    shuffleBag.clear()
                    val target = preferredInitialWord?.trim()?.takeIf { it.isNotEmpty() }
                    if (target != null) {
                        onConsumeInitialWord()
                        loadWordDetail(
                            word = target,
                            preferredClipIndex = null,
                            recordHistory = false,
                            initialLoad = true,
                        )
                    } else if (list.isNotEmpty()) {
                        pickNextWord(initialLoad = true)
                    } else {
                        currentDetail = null
                        loading = false
                    }
                }
                .onFailure {
                    val message = it.message ?: "无法加载词汇列表"
                    error = message
                    userPaused = true
                    if (currentDetail != null) scope.launch { snackbarHostState.showSnackbar(message) }
                    loading = false
                }
        }
    }

    LaunchedEffect(serverUrl) {
        if (serverUrl.isNotBlank()) {
            reloadAll(preferredInitialWord = initialWord)
        } else {
            loading = false
        }
    }

    // 已在漫游页内收到新的外部跳转单词时直接切换加载
    LaunchedEffect(initialWord, serverUrl) {
        val target = initialWord?.trim()?.takeIf { it.isNotEmpty() } ?: return@LaunchedEffect
        if (serverUrl.isNotBlank() && !loading) {
            onConsumeInitialWord()
            loadWordDetail(
                word = target,
                preferredClipIndex = null,
                recordHistory = currentDetail != null,
            )
        }
    }

    /** 手动选择片段后重新计算本词自动播放的片段数。 */
    fun selectClip(index: Int) {
        confirmMastered = false
        clipNumber = 1
        clipIndex = index
    }

    LaunchedEffect(visit, clipIndex, activeClip?.key) {
        val clip = activeClip
        if (clip == null) {
            if (currentDetail != null && plan.enabled) {
                plan = plan.copy(enabled = false)
                scope.launch { snackbarHostState.showSnackbar("没有可播放片段，已停止自动漫游") }
            }
            exoPlayer.stop()
            exoPlayer.clearMediaItems()
            currentPosSec = 0.0
            durationSec = 0.0
            return@LaunchedEffect
        }

        val lines = clip.clipContent
        if (!plan.enabled) singleSentenceLoop = true
        val startIndex = if (singleSentenceLoop) mainSentenceIndex else 0
        activeLineIndex = startIndex
        seekTargetIndex = startIndex
        iteration = 1
        durationSec = 0.0

        exoPlayer.setMediaItem(MediaItem.fromUri(api.resolveUrl(clip.streamUrl)))
        exoPlayer.playbackParameters = PlaybackParameters(playbackSpeed)
        exoPlayer.prepare()
        if (singleSentenceLoop && startIndex in lines.indices) {
            val startMs = (max(0.0, subtitleIndex.startOf(startIndex) - WANDER_PREROLL_SEC) * 1000).toLong()
            exoPlayer.seekTo(startMs)
            currentPosSec = startMs / 1000.0
        }
    }

    // 盲听时没有字幕列表，滚动等待不能阻塞播放或切词。
    val landscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    LaunchedEffect(blind, visit, clipIndex, activeLineIndex, landscape) {
        if (!blind && !activeClip?.clipContent.isNullOrEmpty()) {
            subtitleListState.scrollToItem(if (landscape) activeLineIndex else max(0, activeLineIndex - 1))
        }
    }

    val blocked = busy || panel || dictWord != null || confirmMastered
    LaunchedEffect(blocked, userPaused, visit, clipIndex) {
        if (blocked || userPaused) exoPlayer.pause()
        else if (activeClip != null) exoPlayer.play()
    }

    LaunchedEffect(isPlaying, visit, clipIndex) {
        if (!isPlaying) return@LaunchedEffect
        val word = currentDetail?.word ?: return@LaunchedEffect
        val clip = activeClip ?: return@LaunchedEffect
        session.played.add(word to clip.key)
        val start = android.os.SystemClock.elapsedRealtime()
        try {
            kotlinx.coroutines.awaitCancellation()
        } finally {
            session.elapsedMs += android.os.SystemClock.elapsedRealtime() - start
        }
    }

    // 单句边界和媒体结束共用同一个计数入口，避免末句重复计数。
    LaunchedEffect(visit, clipIndex, singleSentenceLoop, plan, restart, blocked, userPaused) {
        waiting = false
        if (blocked || userPaused) return@LaunchedEffect
        val clip = activeClip ?: return@LaunchedEffect
        val lines = clip.clipContent
        val clips = currentDetail?.clips ?: return@LaunchedEffect
        while (isActive) {
            val pos = exoPlayer.currentPosition / 1000.0
            currentPosSec = pos
            val sentence = singleSentenceLoop && lines.isNotEmpty()
            var finished = exoPlayer.playbackState == Player.STATE_ENDED
            if (sentence) {
                val line = activeLineIndex.coerceIn(0, lines.lastIndex)
                if (pos >= subtitleIndex.startOf(line)) seekTargetIndex = null
                if (exoPlayer.isPlaying && seekTargetIndex == null && pos >= subtitleIndex.endOf(line) - 0.05) {
                    finished = true
                }
            } else if (lines.isNotEmpty()) {
                val (idx, guard) = subtitleIndex.resolveWithSeekGuard(pos, seekTargetIndex)
                seekTargetIndex = guard
                if (idx >= 0 && idx != activeLineIndex) {
                    activeLineIndex = idx
                }
            }
            if (finished && !userPaused && !panel && !switchingWord && !markingMastered) {
                if (plan.enabled && iteration >= plan.repeats) {
                    exoPlayer.pause()
                    waiting = true
                    delay(plan.pauseSeconds * 1000L)
                    waiting = false
                    if (userPaused || panel || switchingWord || markingMastered || confirmMastered || dictWord != null) {
                        return@LaunchedEffect
                    }
                    if (clipNumber < minOf(plan.clips ?: clips.size, clips.size)) {
                        clipNumber++
                        clipIndex = (clipIndex + 1) % clips.size
                    } else {
                        scope.launch { pickNextWord() }
                    }
                    return@LaunchedEffect
                }
                if (plan.enabled) iteration++
                val index = if (sentence) activeLineIndex else 0
                seekTargetIndex = index
                val start = if (sentence) max(0.0, subtitleIndex.startOf(index) - WANDER_PREROLL_SEC) else 0.0
                exoPlayer.seekTo((start * 1000).toLong())
                exoPlayer.play()
            }
            delay(50L)
        }
    }

    /** 点击字幕行定位并开始一轮新的重复计数。 */
    fun handlePickLine(idx: Int) {
        val lines = activeClip?.clipContent.orEmpty()
        if (idx !in lines.indices) return
        iteration = 1
        singleSentenceLoop = (idx == mainSentenceIndex)
        seekToClipLine(idx, autoPlay = true)
    }

    /** 切换循环范围时从头计数。 */
    fun handleToggleLoopMode() {
        iteration = 1
        val lines = activeClip?.clipContent.orEmpty()
        if (lines.isEmpty()) return
        if (singleSentenceLoop) {
            singleSentenceLoop = false
            seekToClipLine(0, autoPlay = true)
        } else {
            singleSentenceLoop = true
            seekToClipLine(mainSentenceIndex, autoPlay = true)
        }
    }

    fun openDictionary(word: String) {
        val clean = word.trim()
        if (clean.isEmpty()) return
        dictWord = clean
        dictResult = null
        dictError = null
        dictLoading = true
        scope.launch {
            runCatching { api.lookupWord(clean) }
                .onSuccess { dictResult = it }
                .onFailure { dictError = it.message ?: "查词失败" }
            dictLoading = false
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // 顶栏保留模式入口，低频操作收进更多菜单。
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 2.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    IconButton(onClick = onOpenDrawer) {
                        Icon(
                            imageVector = Icons.Rounded.Menu,
                            contentDescription = "打开菜单",
                            tint = colors.text,
                            modifier = Modifier.size(22.dp),
                        )
                    }
                    Text(
                        text = "词汇漫游",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                    )
                    Text(
                        when {
                            waiting -> "即将切换"
                            plan.enabled -> "自动 $iteration/${plan.repeats}"
                            else -> "本次 ${session.seen.size} 词"
                        },
                        color = if (plan.enabled) colors.accent else colors.muted,
                        fontSize = 12.sp,
                        maxLines = 1,
                    )
                }

                WanderMenu(
                    mode = mode,
                    onMode = { mode = it; revealed = false },
                    plan = plan,
                    onPlan = {
                        if (it.enabled && !plan.enabled && activeClip != null) {
                            userPaused = false
                            val index = if (singleSentenceLoop) activeLineIndex else 0
                            seekToClipLine(index, autoPlay = false)
                        }
                        plan = it
                        iteration = 1
                        clipNumber = 1
                    },
                    session = session,
                    canRefresh = !busy && serverUrl.isNotBlank(),
                    onRefresh = { reloadAll() },
                    onPanel = { panel = it },
                    panel = panel,
                )
            }

            when {
                loading && currentDetail == null -> {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = colors.accent)
                    }
                }

                error != null && currentDetail == null -> {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(24.dp),
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(error ?: "加载失败", color = MaterialTheme.colorScheme.error)
                        Spacer(modifier = Modifier.height(14.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Button(
                                onClick = { reloadAll() },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = colors.accent,
                                    contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                                ),
                            ) { Text("重试") }
                            OutlinedButton(onClick = onOpenSettings) { Text("检查地址") }
                        }
                    }
                }

                allWords.isEmpty() && currentDetail == null -> {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(32.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "暂无待学习的漫游词汇，可在桌面端词汇工坊生成新片段。",
                            color = colors.muted,
                        )
                    }
                }

                currentDetail != null -> {
                    val detail = currentDetail!!
                    val clips = detail.clips
                    val highlightForms = remember(detail.word, activeClip) {
                        val forms = mutableSetOf(detail.word)
                        activeClip?.vocabulary
                            ?.firstOrNull { it.word.equals(detail.word, ignoreCase = true) }
                            ?.matchedForms
                            ?.let { forms.addAll(it) }
                        forms
                    }

                    val loopProgress = remember(currentPosSec, durationSec, singleSentenceLoop, activeLineIndex, activeClip?.key) {
                        val lines = activeClip?.clipContent.orEmpty()
                        if (singleSentenceLoop && activeLineIndex in lines.indices) {
                            val start = subtitleIndex.startOf(activeLineIndex)
                            val end = subtitleIndex.endOf(activeLineIndex)
                            val span = (end - start).coerceAtLeast(0.2)
                            ((currentPosSec - start) / span).toFloat().coerceIn(0f, 1f)
                        } else if (durationSec > 0) {
                            (currentPosSec / durationSec).toFloat().coerceIn(0f, 1f)
                        } else {
                            0f
                        }
                    }

                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        WanderWordHeader(
                            detail = detail,
                            mode = mode,
                            revealed = revealed,
                            onReveal = { revealed = !revealed },
                            onPause = { userPaused = true; exoPlayer.pause() },
                            onError = { scope.launch { snackbarHostState.showSnackbar(it) } },
                            playing = isPlaying,
                        )

                        BoxWithConstraints(
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxWidth(),
                        ) {
                            val isWide = maxWidth >= 700.dp || maxWidth > maxHeight * 1.6f

                            val video: @Composable (Modifier) -> Unit = { layout ->
                                WanderVideoCard(
                                    exoPlayer = exoPlayer,
                                    hasClip = activeClip != null,
                                    isPlaying = isPlaying || waiting,
                                    loopProgress = loopProgress,
                                    modifier = layout,
                                    onTogglePlay = {
                                        confirmMastered = false
                                        userPaused = exoPlayer.playWhenReady || waiting
                                        if (userPaused) exoPlayer.pause() else exoPlayer.play()
                                    },
                                )
                            }
                            val subtitles: @Composable (Modifier) -> Unit = { layout ->
                                WanderSubtitleSection(
                                    clip = activeClip,
                                    activeLineIndex = activeLineIndex,
                                    mainSentenceIndex = mainSentenceIndex,
                                    singleSentenceLoop = singleSentenceLoop,
                                    playbackSpeed = playbackSpeed,
                                    hideChinese = mode != ListeningMode.NORMAL && !revealed,
                                    blind = blind,
                                    onReveal = { revealed = true },
                                    clipIndex = clipIndex,
                                    clipCount = clips.size,
                                    onSelectClip = { if (!busy) selectClip(it) },
                                    highlightForms = highlightForms,
                                    listState = subtitleListState,
                                    onToggleLoopMode = { handleToggleLoopMode() },
                                    onToggleSpeed = {
                                        playbackSpeed = if (playbackSpeed == 1.0f) 0.75f else 1.0f
                                    },
                                    onLineClick = { handlePickLine(it) },
                                    onWordClick = { openDictionary(it) },
                                    modifier = layout,
                                )
                            }
                            if (isWide) {
                                Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    video(Modifier.weight(1.08f).fillMaxHeight())
                                    subtitles(Modifier.weight(1f).fillMaxHeight())
                                }
                            } else {
                                val videoHeight = minOf(260.dp, maxHeight * 0.53f, maxWidth * 9 / 16)
                                Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    video(Modifier.fillMaxWidth().height(videoHeight))
                                    subtitles(Modifier.weight(1f).fillMaxWidth())
                                }
                            }
                        }

                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 8.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            WanderBottomBar(
                                canGoPrevWord = wordHistory.isNotEmpty(),
                                busy = busy,
                                confirm = confirmMastered,
                                canRevisit = allWords.size > 1,
                                onPrevWord = { pickPreviousWord() },
                                onMastered = { handleMasteredClick() },
                                onLater = {
                                    session.revisit(detail.word, allWords.size)
                                    scope.launch { pickNextWord() }
                                },
                                onNextWord = { scope.launch { pickNextWord() } },
                            )
                        }
                    }
                }
            }
        }

        SnackbarHost(
            hostState = snackbarHostState,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(horizontal = 20.dp, vertical = 82.dp),
        ) { data ->
            Snackbar(
                shape = RoundedCornerShape(14.dp),
                containerColor = colors.surfaceElevated,
                contentColor = colors.text,
                action = {
                    val actionLabel = data.visuals.actionLabel
                    if (actionLabel != null) {
                        TextButton(onClick = { data.performAction() }) {
                            Text(
                                text = actionLabel,
                                color = colors.accent,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                },
            ) {
                Text(text = data.visuals.message, fontSize = 13.sp)
            }
        }
    }

    if (dictWord != null) {
        DictionaryBottomSheet(
            word = dictWord!!,
            result = dictResult,
            loading = dictLoading,
            error = dictError,
            onDismiss = { dictWord = null },
        )
    }
}

/**
 * 纯享 16:9 片段播放器：无边框、无覆盖文字胶囊，仅保留点击播放/暂停与底边 2dp 进度线。
 */
@androidx.annotation.OptIn(UnstableApi::class)
@Composable
private fun WanderVideoCard(
    exoPlayer: ExoPlayer,
    hasClip: Boolean,
    isPlaying: Boolean,
    loopProgress: Float,
    modifier: Modifier = Modifier,
    onTogglePlay: () -> Unit,
) {
    val colors = LocalDashColors.current
    val tapInteraction = remember { MutableInteractionSource() }

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(Color.Black)
            .clickable(
                enabled = hasClip,
                interactionSource = tapInteraction,
                indication = null,
                onClick = onTogglePlay,
            ),
        contentAlignment = Alignment.Center,
    ) {
        if (!hasClip) {
            Text("该词暂无可播放片段", color = Color.White.copy(alpha = 0.65f))
        } else {
            AndroidView(
                factory = { ctx ->
                    PlayerView(ctx).apply {
                        player = exoPlayer
                        useController = false
                        keepScreenOn = true
                    }
                },
                update = { playerView ->
                    if (playerView.player !== exoPlayer) {
                        playerView.player = exoPlayer
                    }
                    playerView.keepScreenOn = true
                },
                modifier = Modifier.fillMaxSize(),
            )

            if (!isPlaying) {
                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.56f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Rounded.PlayArrow,
                        contentDescription = "播放",
                        tint = Color.White,
                        modifier = Modifier.size(32.dp),
                    )
                }
            }

            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .height(2.dp)
                    .background(Color.White.copy(alpha = 0.14f)),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(loopProgress)
                        .background(colors.accent),
                )
            }
        }
    }
}

/**
 * 字幕区提供片段选择和循环控制，纯盲听时用揭晓按钮替代字幕。
 */
@Composable
private fun WanderSubtitleSection(
    clip: MobileVocabularyClipItem?,
    activeLineIndex: Int,
    mainSentenceIndex: Int,
    singleSentenceLoop: Boolean,
    playbackSpeed: Float,
    hideChinese: Boolean,
    blind: Boolean,
    onReveal: () -> Unit,
    clipIndex: Int,
    clipCount: Int,
    onSelectClip: (Int) -> Unit,
    highlightForms: Set<String>,
    listState: LazyListState,
    onToggleLoopMode: () -> Unit,
    onToggleSpeed: () -> Unit,
    onLineClick: (Int) -> Unit,
    onWordClick: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalDashColors.current
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = colors.surface,
        modifier = modifier,
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // 翻页和播放设置分别靠左、靠右，页码位数和倍速文案不参与按钮定位。
            Row(
                Modifier.fillMaxWidth().height(48.dp).padding(start = 4.dp, end = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                BoxWithConstraints(Modifier.weight(1f)) {
                    if (clipCount > 0) {
                        val arrowSize = if (maxWidth < 130.dp) 32.dp else 40.dp
                        Row(
                            Modifier.widthIn(max = 150.dp).fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            IconButton(
                                onClick = { onSelectClip(clipIndex - 1) },
                                modifier = Modifier.size(arrowSize),
                                enabled = clipIndex > 0,
                            ) {
                                Icon(Icons.Rounded.ChevronLeft, "上一个片段")
                            }
                            Text(
                                text = "${clipIndex + 1} / $clipCount",
                                modifier = Modifier.weight(1f),
                                textAlign = TextAlign.Center,
                                fontSize = 12.sp,
                                maxLines = 1,
                                color = colors.text,
                            )
                            IconButton(
                                onClick = { onSelectClip(clipIndex + 1) },
                                modifier = Modifier.size(arrowSize),
                                enabled = clipIndex < clipCount - 1,
                            ) {
                                Icon(Icons.Rounded.ChevronRight, "下一个片段")
                            }
                        }
                    }
                }
                val pill = RoundedCornerShape(16.dp)
                Row(
                    modifier = Modifier.width(92.dp).height(32.dp)
                        .clip(pill)
                        .background(if (singleSentenceLoop) colors.accentSoft else colors.surfaceElevated)
                        .clickable(onClick = onToggleLoopMode),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
                ) {
                    Icon(
                        imageVector = if (singleSentenceLoop) Icons.Rounded.RepeatOne else Icons.Rounded.Repeat,
                        contentDescription = null,
                        tint = if (singleSentenceLoop) colors.accent else colors.muted,
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        text = if (singleSentenceLoop) "单句循环" else "整段循环",
                        fontSize = 12.sp,
                        maxLines = 1,
                        fontWeight = FontWeight.Medium,
                        color = if (singleSentenceLoop) colors.accent else colors.text,
                    )
                }
                Box(
                    modifier = Modifier.width(56.dp).height(32.dp)
                        .clip(pill)
                        .background(if (playbackSpeed != 1.0f) colors.accentSoft else colors.surfaceElevated)
                        .clickable(onClick = onToggleSpeed),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "${playbackSpeed}×",
                        fontSize = 12.sp,
                        maxLines = 1,
                        fontWeight = FontWeight.Medium,
                        color = if (playbackSpeed != 1.0f) colors.accent else colors.text,
                    )
                }
            }

            if (blind) {
                Box(Modifier.fillMaxSize().clickable(onClick = onReveal), contentAlignment = Alignment.Center) {
                    Text("轻点显示字幕", color = colors.muted)
                }
            } else if (clip == null || clip.clipContent.isEmpty()) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("该片段暂无字幕上下文", color = colors.muted)
                }
            } else {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.weight(1f),
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    itemsIndexed(clip.clipContent) { idx, line ->
                        val isTarget = line.isClip || idx == mainSentenceIndex
                        val isActive = idx == activeLineIndex
                        WanderSubtitleRow(
                            en = line.en,
                            zh = line.zh,
                            isTarget = isTarget,
                            isActive = isActive,
                            hideChinese = hideChinese,
                            highlightForms = highlightForms,
                            onLineClick = { onLineClick(idx) },
                            onWordClick = onWordClick,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun WanderSubtitleRow(
    en: String,
    zh: String,
    isTarget: Boolean,
    isActive: Boolean,
    hideChinese: Boolean,
    highlightForms: Set<String>,
    onLineClick: () -> Unit,
    onWordClick: (String) -> Unit,
) {
    val colors = LocalDashColors.current
    val bgColor = when {
        isActive -> colors.accentSoft
        isTarget -> colors.surfaceElevated.copy(alpha = 0.45f)
        else -> Color.Transparent
    }

    // 所有行保持恒定左对齐与内边距，去掉左侧竖线与图标，靠柔和底色与字阶区分当前播放句与目标句
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(bgColor)
            .clickable(onClick = onLineClick)
            .padding(horizontal = 14.dp, vertical = if (isTarget) 11.dp else 9.dp),
    ) {
        if (en.isNotBlank()) {
            val textStyle = MaterialTheme.typography.bodyLarge.copy(
                color = when {
                    isActive || isTarget -> colors.text
                    else -> colors.text.copy(alpha = 0.68f)
                },
                fontSize = if (isTarget) 16.5.sp else 14.5.sp,
                fontWeight = if (isTarget) FontWeight.SemiBold else FontWeight.Normal,
                lineHeight = if (isTarget) 24.sp else 21.sp,
            )
            if (isActive) {
                ClickableEnglishText(
                    text = en,
                    style = textStyle,
                    highlightForms = highlightForms,
                    highlightBgColor = colors.vocabHighlightBg,
                    onWordClick = onWordClick,
                    onNonWordClick = onLineClick,
                )
            } else {
                ClickableEnglishText(
                    text = en,
                    style = textStyle,
                    highlightForms = highlightForms,
                    highlightBgColor = colors.vocabHighlightBg,
                    onWordClick = { onLineClick() },
                    onNonWordClick = onLineClick,
                )
            }
        }
        if (!hideChinese && zh.isNotBlank()) {
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = zh,
                style = MaterialTheme.typography.bodySmall.copy(
                    fontSize = if (isTarget) 13.5.sp else 12.5.sp,
                    lineHeight = 19.sp,
                ),
                color = if (isTarget || isActive) colors.muted else colors.muted.copy(alpha = 0.72f),
            )
        }
    }
}



/** 两端同宽的文字按钮用于前后换词，中间固定保留复习操作。 */
@Composable
private fun WanderBottomBar(
    canGoPrevWord: Boolean,
    busy: Boolean,
    confirm: Boolean,
    canRevisit: Boolean,
    onPrevWord: () -> Unit,
    onMastered: () -> Unit,
    onLater: () -> Unit,
    onNextWord: () -> Unit,
) {
    val colors = LocalDashColors.current
    Row(
        Modifier.widthIn(max = 560.dp).fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        val cell = Modifier.weight(1f)
        val padding = PaddingValues(horizontal = 2.dp)
        Button(
            onClick = onPrevWord,
            modifier = cell,
            enabled = canGoPrevWord && !busy,
            contentPadding = padding,
            colors = ButtonDefaults.buttonColors(
                containerColor = colors.surfaceElevated,
                contentColor = colors.text,
                disabledContainerColor = colors.surface,
                disabledContentColor = colors.muted,
            ),
        ) {
            Text("上一个", maxLines = 1, fontWeight = FontWeight.Bold)
        }
        TextButton(onLater, cell, enabled = canRevisit && !busy, contentPadding = padding) {
            Text("稍后再看", fontSize = 13.sp, maxLines = 1)
        }
        TextButton(onMastered, cell, enabled = !busy, contentPadding = padding) {
            Text(if (confirm) "确认？" else "已熟悉", color = if (confirm) colors.accent else colors.text, maxLines = 1)
        }
        Button(
            onClick = onNextWord,
            modifier = cell,
            enabled = !busy,
            contentPadding = padding,
            colors = ButtonDefaults.buttonColors(
                containerColor = colors.accent,
                contentColor = if (colors.isDark) Color.Black else Color.White,
            ),
        ) {
            Text("下一个", maxLines = 1, fontWeight = FontWeight.Bold)
        }
    }
}
