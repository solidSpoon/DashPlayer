package com.dashplayer.mobile.ui.screens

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
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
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
import androidx.compose.material.icons.automirrored.rounded.Undo
import androidx.compose.material.icons.rounded.CheckCircleOutline
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.RepeatOne
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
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
 * 词汇工坊“随机漫游”沉浸式学习页，对齐桌面端 `VideoPlayerPane` 与 `useClipPlayerSync` 行为：
 * - 极简无边框舞台，字幕行统一左对齐无竖线，以柔和底色区分激活句；
 * - 默认开启**单句循环**，精准循环播放包含目标词的核心句子；点击非目标句上下文切入**整段循环**；
 * - 支持接收从独立词汇表页跳转来的指定单词（[initialWord]），以及带**二次点击确认**与撤销提示的“已熟悉”标记。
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

    var hideChinese by remember { mutableStateOf(false) }
    var peekChinese by remember { mutableStateOf(false) }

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
    val mainSentenceIndex = remember(activeClip?.key) {
        val lines = activeClip?.clipContent.orEmpty()
        if (lines.isEmpty()) 0
        else lines.indexOfFirst { it.isClip }.let { if (it >= 0) it else lines.size / 2 }
    }

    val subtitleIndex = remember(activeClip?.key) {
        val lines = activeClip?.clipContent.orEmpty()
        SubtitleTimeIndex(lines.map { it.start to it.end })
    }

    // 播放及循环缓冲期间可靠保持屏幕常亮
    KeepScreenOnEffect(keepOn = isPlaying || (playWhenReady && playbackState == Player.STATE_BUFFERING))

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

    fun seekToClipLine(lineIdx: Int, autoPlay: Boolean) {
        val lines = activeClip?.clipContent.orEmpty()
        if (lineIdx !in lines.indices) return
        seekTargetIndex = lineIdx
        activeLineIndex = lineIdx
        val targetMs = (max(0.0, subtitleIndex.startOf(lineIdx) - WANDER_PREROLL_SEC) * 1000).toLong()
        exoPlayer.seekTo(targetMs)
        if (autoPlay) {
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

            override fun onPlaybackStateChanged(state: Int) {
                playbackState = state
                if (state == Player.STATE_READY) {
                    val durMs = exoPlayer.duration
                    if (durMs > 0 && durMs != C.TIME_UNSET) {
                        durationSec = durMs / 1000.0
                    }
                } else if (state == Player.STATE_ENDED) {
                    val lines = activeClip?.clipContent.orEmpty()
                    if (lines.isNotEmpty() && !userPaused) {
                        val loopIdx = if (singleSentenceLoop) {
                            activeLineIndex.coerceIn(0, lines.lastIndex)
                        } else {
                            0
                        }
                        seekToClipLine(loopIdx, autoPlay = true)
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

    suspend fun loadWordDetail(
        word: String,
        preferredClipIndex: Int?,
        recordHistory: Boolean,
        initialLoad: Boolean = false,
    ) {
        val prevWord = currentDetail?.word
        val prevClipIdx = clipIndex
        if (recordHistory && prevWord != null && !prevWord.equals(word, ignoreCase = true)) {
            wordHistory.add(prevWord to prevClipIdx)
            if (wordHistory.size > 30) {
                wordHistory.removeAt(0)
            }
        }
        if (initialLoad) loading = true else switchingWord = true
        error = null
        runCatching { api.getWordClips(word) }
            .onSuccess { detail ->
                currentDetail = detail
                peekChinese = false
                confirmMastered = false
                clipIndex = when {
                    detail.clips.isEmpty() -> 0
                    preferredClipIndex != null -> preferredClipIndex.coerceIn(0, detail.clips.lastIndex)
                    else -> detail.clips.indices.random()
                }
            }
            .onFailure { error = it.message ?: "加载词汇片段失败" }
        loading = false
        switchingWord = false
    }

    suspend fun pickNextWord(initialLoad: Boolean = false) {
        if (allWords.isEmpty()) {
            currentDetail = null
            loading = false
            return
        }
        if (shuffleBag.isEmpty()) {
            refillBag(currentDetail?.word)
        }
        val nextWord = shuffleBag.removeAt(0)
        loadWordDetail(
            word = nextWord,
            preferredClipIndex = null,
            recordHistory = !initialLoad,
            initialLoad = initialLoad,
        )
    }

    fun pickPreviousWord() {
        if (wordHistory.isEmpty() || switchingWord) return
        val (prevWord, prevClipIdx) = wordHistory.removeAt(wordHistory.lastIndex)
        scope.launch {
            loadWordDetail(
                word = prevWord,
                preferredClipIndex = prevClipIdx,
                recordHistory = false,
            )
        }
    }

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

                    if (allWords.isNotEmpty()) {
                        if (shuffleBag.isEmpty()) {
                            refillBag(targetWord)
                        }
                        val nextWord = shuffleBag.removeAt(0)
                        loadWordDetail(
                            word = nextWord,
                            preferredClipIndex = null,
                            recordHistory = false,
                        )
                    } else {
                        currentDetail = null
                    }
                    markingMastered = false

                    val result = snackbarHostState.showSnackbar(
                        message = "已标记「$targetWord」为已熟悉",
                        actionLabel = "撤销",
                        duration = SnackbarDuration.Short,
                    )
                    if (result == SnackbarResult.ActionPerformed) {
                        runCatching { api.setWordMastered(targetWord, mastered = false) }
                            .onSuccess {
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
                                snackbarHostState.showSnackbar(err.message ?: "撤销失败")
                            }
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

    fun reloadAll(preferredInitialWord: String? = null) {
        scope.launch {
            loading = true
            error = null
            wordHistory.clear()
            runCatching { api.listWanderWords() }
                .onSuccess { list ->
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
                    error = it.message ?: "无法加载词汇列表"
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

    LaunchedEffect(activeClip?.key) {
        val clip = activeClip
        if (clip == null) {
            exoPlayer.stop()
            exoPlayer.clearMediaItems()
            currentPosSec = 0.0
            durationSec = 0.0
            return@LaunchedEffect
        }

        val lines = clip.clipContent
        val targetMainIdx = lines.indexOfFirst { it.isClip }.let {
            if (it >= 0) it else (lines.size / 2).coerceAtLeast(0)
        }
        singleSentenceLoop = true
        activeLineIndex = targetMainIdx
        seekTargetIndex = targetMainIdx
        durationSec = 0.0

        exoPlayer.setMediaItem(MediaItem.fromUri(api.resolveUrl(clip.streamUrl)))
        exoPlayer.playbackParameters = PlaybackParameters(playbackSpeed)
        exoPlayer.prepare()
        if (targetMainIdx in lines.indices) {
            val startMs = (max(0.0, subtitleIndex.startOf(targetMainIdx) - WANDER_PREROLL_SEC) * 1000).toLong()
            exoPlayer.seekTo(startMs)
            currentPosSec = startMs / 1000.0
            subtitleListState.scrollToItem(max(0, targetMainIdx - 1))
        }
        exoPlayer.playWhenReady = !userPaused
    }

    LaunchedEffect(activeClip?.key, singleSentenceLoop) {
        val clip = activeClip ?: return@LaunchedEffect
        val lines = clip.clipContent
        if (lines.isEmpty()) return@LaunchedEffect

        while (isActive) {
            val durMs = exoPlayer.duration
            if (durMs > 0 && durMs != C.TIME_UNSET) {
                durationSec = durMs / 1000.0
            }
            val posSec = exoPlayer.currentPosition / 1000.0
            currentPosSec = posSec

            if (singleSentenceLoop) {
                val loopIdx = activeLineIndex.coerceIn(0, lines.lastIndex)
                val targetStart = subtitleIndex.startOf(loopIdx)
                val targetEnd = subtitleIndex.endOf(loopIdx)

                if (seekTargetIndex != null && posSec >= targetStart) {
                    seekTargetIndex = null
                }

                if (exoPlayer.isPlaying && seekTargetIndex == null && posSec >= targetEnd - 0.05) {
                    seekTargetIndex = loopIdx
                    val seekMs = (max(0.0, targetStart - WANDER_PREROLL_SEC) * 1000).toLong()
                    exoPlayer.seekTo(seekMs)
                }
            } else {
                val (resolvedIdx, nextGuard) = subtitleIndex.resolveWithSeekGuard(posSec, seekTargetIndex)
                seekTargetIndex = nextGuard
                if (resolvedIdx >= 0 && resolvedIdx != activeLineIndex) {
                    activeLineIndex = resolvedIdx
                    subtitleListState.animateScrollToItem(max(0, resolvedIdx - 1))
                }
            }
            delay(50L)
        }
    }

    fun handlePickLine(idx: Int) {
        val lines = activeClip?.clipContent.orEmpty()
        if (idx !in lines.indices) return
        singleSentenceLoop = (idx == mainSentenceIndex)
        seekToClipLine(idx, autoPlay = true)
    }

    fun handleToggleLoopMode() {
        val lines = activeClip?.clipContent.orEmpty()
        if (lines.isEmpty()) return
        if (singleSentenceLoop) {
            singleSentenceLoop = false
            if (!exoPlayer.isPlaying) {
                userPaused = false
                exoPlayer.play()
            }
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
            // 极简顶栏：菜单键 + 标题，右侧盲听切换 + 刷新
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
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
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                    )
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(if (hideChinese) colors.accentSoft else Color.Transparent)
                            .clickable {
                                hideChinese = !hideChinese
                                peekChinese = false
                            }
                            .padding(horizontal = 10.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Icon(
                            imageVector = if (hideChinese) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                            contentDescription = if (hideChinese) "关闭盲听" else "开启盲听",
                            tint = if (hideChinese) colors.accent else colors.muted,
                            modifier = Modifier.size(18.dp),
                        )
                        Text(
                            text = "盲听",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = if (hideChinese) colors.accent else colors.muted,
                        )
                    }

                    IconButton(onClick = { reloadAll() }) {
                        Icon(
                            imageVector = Icons.Rounded.Refresh,
                            contentDescription = "刷新词库",
                            tint = colors.muted,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                }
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
                            .padding(horizontal = 22.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        WanderWordHeaderCard(
                            detail = detail,
                            hideChinese = hideChinese,
                            peekChinese = peekChinese,
                            confirmMastered = confirmMastered,
                            markingMastered = markingMastered,
                            onTogglePeek = { peekChinese = !peekChinese },
                            onMarkMasteredClick = { handleMasteredClick() },
                        )

                        BoxWithConstraints(
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxWidth(),
                        ) {
                            val isWide = maxWidth >= 700.dp

                            if (isWide) {
                                Row(
                                    modifier = Modifier.fillMaxSize(),
                                    horizontalArrangement = Arrangement.spacedBy(20.dp),
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .weight(1.08f)
                                            .fillMaxHeight(),
                                        contentAlignment = Alignment.TopCenter,
                                    ) {
                                        WanderVideoCard(
                                            exoPlayer = exoPlayer,
                                            hasClip = activeClip != null,
                                            isPlaying = isPlaying,
                                            loopProgress = loopProgress,
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .aspectRatio(16f / 9f),
                                            onTogglePlay = {
                                                if (exoPlayer.isPlaying) {
                                                    userPaused = true
                                                    exoPlayer.pause()
                                                } else {
                                                    userPaused = false
                                                    exoPlayer.play()
                                                }
                                            },
                                        )
                                    }

                                    WanderSubtitleSection(
                                        clip = activeClip,
                                        activeLineIndex = activeLineIndex,
                                        mainSentenceIndex = mainSentenceIndex,
                                        singleSentenceLoop = singleSentenceLoop,
                                        playbackSpeed = playbackSpeed,
                                        hideChinese = hideChinese && !peekChinese,
                                        highlightForms = highlightForms,
                                        listState = subtitleListState,
                                        onToggleLoopMode = { handleToggleLoopMode() },
                                        onToggleSpeed = {
                                            playbackSpeed = if (playbackSpeed == 1.0f) 0.75f else 1.0f
                                        },
                                        onLineClick = { handlePickLine(it) },
                                        onWordClick = { openDictionary(it) },
                                        modifier = Modifier
                                            .weight(0.95f)
                                            .fillMaxHeight(),
                                    )
                                }
                            } else {
                                Column(
                                    modifier = Modifier.fillMaxSize(),
                                    verticalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    WanderVideoCard(
                                        exoPlayer = exoPlayer,
                                        hasClip = activeClip != null,
                                        isPlaying = isPlaying,
                                        loopProgress = loopProgress,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .aspectRatio(16f / 9f)
                                            .heightIn(max = 260.dp),
                                        onTogglePlay = {
                                            if (exoPlayer.isPlaying) {
                                                userPaused = true
                                                exoPlayer.pause()
                                            } else {
                                                userPaused = false
                                                exoPlayer.play()
                                            }
                                        },
                                    )

                                    WanderSubtitleSection(
                                        clip = activeClip,
                                        activeLineIndex = activeLineIndex,
                                        mainSentenceIndex = mainSentenceIndex,
                                        singleSentenceLoop = singleSentenceLoop,
                                        playbackSpeed = playbackSpeed,
                                        hideChinese = hideChinese && !peekChinese,
                                        highlightForms = highlightForms,
                                        listState = subtitleListState,
                                        onToggleLoopMode = { handleToggleLoopMode() },
                                        onToggleSpeed = {
                                            playbackSpeed = if (playbackSpeed == 1.0f) 0.75f else 1.0f
                                        },
                                        onLineClick = { handlePickLine(it) },
                                        onWordClick = { openDictionary(it) },
                                        modifier = Modifier
                                            .weight(1f)
                                            .fillMaxWidth(),
                                    )
                                }
                            }
                        }

                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 14.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            WanderBottomBar(
                                canGoPrevWord = wordHistory.isNotEmpty() && !switchingWord,
                                clipIndex = clipIndex,
                                clipCount = clips.size,
                                hasLines = !activeClip?.clipContent.isNullOrEmpty(),
                                switchingWord = switchingWord,
                                onPrevWord = { pickPreviousWord() },
                                onPrevClip = { if (clipIndex > 0) clipIndex -= 1 },
                                onNextClip = { if (clipIndex < clips.lastIndex) clipIndex += 1 },
                                onReplayLine = {
                                    val target = activeLineIndex.coerceIn(0, (activeClip?.clipContent?.lastIndex ?: 0).coerceAtLeast(0))
                                    seekToClipLine(target, autoPlay = true)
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
 * 无边框极简单词头卡：左侧展示目标词、音标与精简释义，右侧“已熟悉”支持二次点击确认防误触。
 */
@Composable
private fun WanderWordHeaderCard(
    detail: MobileWordClipsDetail,
    hideChinese: Boolean,
    peekChinese: Boolean,
    confirmMastered: Boolean,
    markingMastered: Boolean,
    onTogglePeek: () -> Unit,
    onMarkMasteredClick: () -> Unit,
) {
    val colors = LocalDashColors.current
    val phonetic = detail.definition?.phonetic.orEmpty()
    val definitions = detail.definition?.definitions.orEmpty()

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 2.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = detail.word,
                    fontSize = 28.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.accent,
                    letterSpacing = (-0.5).sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (phonetic.isNotBlank()) {
                    Text(
                        text = "/$phonetic/",
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.muted,
                        maxLines = 1,
                    )
                }
            }

            if (hideChinese && !peekChinese) {
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(colors.surface)
                        .clickable(onClick = onTogglePeek)
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Visibility,
                        contentDescription = null,
                        tint = colors.muted,
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        text = "盲听中 · 轻点偷看释义",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.muted,
                    )
                }
            } else if (definitions.isNotEmpty()) {
                val summary = definitions.take(2).joinToString("；") { def ->
                    if (def.partOfSpeech.isNotBlank()) "${def.partOfSpeech} ${def.meaning}" else def.meaning
                }
                Text(
                    text = summary,
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.text.copy(alpha = 0.85f),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = if (hideChinese) Modifier.clickable(onClick = onTogglePeek) else Modifier,
                )
            }
        }

        Spacer(modifier = Modifier.width(12.dp))

        Row(
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .background(if (confirmMastered) colors.accentSoft else colors.surface)
                .clickable(enabled = !markingMastered, onClick = onMarkMasteredClick)
                .padding(horizontal = 13.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            if (markingMastered) {
                CircularProgressIndicator(
                    modifier = Modifier.size(15.dp),
                    strokeWidth = 2.dp,
                    color = colors.accent,
                )
            } else {
                Icon(
                    imageVector = Icons.Rounded.CheckCircleOutline,
                    contentDescription = if (confirmMastered) "再次点击确认已熟悉" else "标记为已熟悉",
                    tint = if (confirmMastered) colors.accent else colors.text.copy(alpha = 0.85f),
                    modifier = Modifier.size(17.dp),
                )
            }
            Text(
                text = if (confirmMastered) "再次点击确认" else "已熟悉",
                fontSize = 13.sp,
                fontWeight = if (confirmMastered) FontWeight.SemiBold else FontWeight.Medium,
                color = if (confirmMastered) colors.accent else colors.text.copy(alpha = 0.9f),
            )
        }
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
 * 无边框上下文字幕区：柔和底板，头部仅保留循环模式与语速两个轻量胶囊，字幕行统一左对齐无竖线。
 */
@Composable
private fun WanderSubtitleSection(
    clip: MobileVocabularyClipItem?,
    activeLineIndex: Int,
    mainSentenceIndex: Int,
    singleSentenceLoop: Boolean,
    playbackSpeed: Float,
    hideChinese: Boolean,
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
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(if (singleSentenceLoop) colors.accentSoft else colors.surfaceElevated)
                        .clickable(onClick = onToggleLoopMode)
                        .padding(horizontal = 11.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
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
                        fontWeight = FontWeight.Medium,
                        color = if (singleSentenceLoop) colors.accent else colors.text,
                    )
                }

                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(if (playbackSpeed != 1.0f) colors.accentSoft else colors.surfaceElevated)
                        .clickable(onClick = onToggleSpeed)
                        .padding(horizontal = 11.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Speed,
                        contentDescription = null,
                        tint = if (playbackSpeed != 1.0f) colors.accent else colors.muted,
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        text = "${playbackSpeed}x",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = if (playbackSpeed != 1.0f) colors.accent else colors.text,
                    )
                }
            }

            if (clip == null || clip.clipContent.isEmpty()) {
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

/**
 * 轻盈漫游底部操作栏：无硬边框与重阴影；仅多片段时才显示 `< 1 / N >` 片段切换器。
 */
@Composable
private fun WanderBottomBar(
    canGoPrevWord: Boolean,
    clipIndex: Int,
    clipCount: Int,
    hasLines: Boolean,
    switchingWord: Boolean,
    onPrevWord: () -> Unit,
    onPrevClip: () -> Unit,
    onNextClip: () -> Unit,
    onReplayLine: () -> Unit,
    onNextWord: () -> Unit,
) {
    val colors = LocalDashColors.current
    val haptic = LocalHapticFeedback.current
    val dockShape = RoundedCornerShape(999.dp)

    Row(
        modifier = Modifier
            .widthIn(max = 560.dp)
            .fillMaxWidth()
            .shadow(4.dp, dockShape)
            .clip(dockShape)
            .background(colors.surface)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            IconButton(
                onClick = {
                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    onPrevWord()
                },
                enabled = canGoPrevWord,
                modifier = Modifier.size(40.dp),
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Rounded.Undo,
                    contentDescription = "上一个词",
                    tint = if (canGoPrevWord) colors.text else colors.muted.copy(alpha = 0.35f),
                    modifier = Modifier.size(20.dp),
                )
            }

            if (clipCount > 1) {
                IconButton(
                    onClick = onPrevClip,
                    enabled = clipIndex > 0,
                    modifier = Modifier.size(38.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.ChevronLeft,
                        contentDescription = "上一个片段",
                        tint = if (clipIndex > 0) colors.text else colors.muted.copy(alpha = 0.35f),
                    )
                }
                Text(
                    text = "${clipIndex + 1} / $clipCount",
                    color = colors.muted,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(horizontal = 2.dp),
                )
                IconButton(
                    onClick = onNextClip,
                    enabled = clipIndex < clipCount - 1,
                    modifier = Modifier.size(38.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.ChevronRight,
                        contentDescription = "下一个片段",
                        tint = if (clipIndex < clipCount - 1) colors.text else colors.muted.copy(alpha = 0.35f),
                    )
                }
            }

            IconButton(
                onClick = {
                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    onReplayLine()
                },
                enabled = hasLines,
                modifier = Modifier.size(40.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.Replay,
                    contentDescription = "重播当前句",
                    tint = if (hasLines) colors.text else colors.muted.copy(alpha = 0.35f),
                    modifier = Modifier.size(20.dp),
                )
            }
        }

        val activeFg = if (colors.isDark) Color(0xFF141103) else Color.White
        Button(
            onClick = {
                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onNextWord()
            },
            enabled = !switchingWord,
            shape = RoundedCornerShape(999.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = colors.accent,
                contentColor = activeFg,
            ),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 0.dp),
            modifier = Modifier.height(46.dp),
        ) {
            if (switchingWord) {
                CircularProgressIndicator(
                    modifier = Modifier.size(16.dp),
                    strokeWidth = 2.dp,
                    color = activeFg,
                )
            } else {
                Icon(
                    imageVector = Icons.Rounded.Shuffle,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp),
                )
            }
            Spacer(modifier = Modifier.width(6.dp))
            Text("换一个词", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
        }
    }
}
