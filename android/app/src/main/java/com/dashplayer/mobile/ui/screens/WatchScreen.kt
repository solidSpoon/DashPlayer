package com.dashplayer.mobile.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Fullscreen
import androidx.compose.material.icons.rounded.FullscreenExit
import androidx.compose.material.icons.rounded.Headphones
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.MyLocation
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.dashplayer.mobile.data.AppPreferences
import com.dashplayer.mobile.data.DashPlayerApi
import com.dashplayer.mobile.data.SettingsRepository
import com.dashplayer.mobile.data.model.DictionaryResult
import com.dashplayer.mobile.data.model.MobileSubtitleLine
import com.dashplayer.mobile.data.model.MobileWatchDetail
import com.dashplayer.mobile.ui.components.ClickableEnglishText
import com.dashplayer.mobile.ui.components.DictionaryBottomSheet
import com.dashplayer.mobile.ui.components.KeepScreenOnEffect
import com.dashplayer.mobile.ui.components.SubtitleTimeIndex
import com.dashplayer.mobile.ui.components.findActivity
import com.dashplayer.mobile.ui.components.rememberSafeCutoutPadding
import com.dashplayer.mobile.ui.components.rememberSafeSystemAndCutoutPadding
import com.dashplayer.mobile.ui.theme.LocalDashColors
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

private val SPEED_OPTIONS = listOf(0.75f, 1.0f, 1.25f, 1.5f, 2.0f)

private enum class FullscreenDragIntent {
    PREV_LINE,
    NEXT_LINE,
    EXIT_FULLSCREEN,
}

/**
 * 视频/音频学习播放页：
 * - 正常播放页顶部状态栏保持纯黑并避开横屏挖孔，全屏模式画面与控件均避开挖孔；
 * - 控制坞按惯用右手重排为「播放/暂停 · 上一句 · 重播 · 下一句」；
 * - 选中或播放中的字幕自动滚动至可视区靠中上位置（上方露出约两句，方便上下点按）；
 * - 全屏采用类似小说阅读的快速点击分区（左/中/右：上一句/重播/下一句，无双击延迟），暂停与菜单收在右上角低调胶囊。
 */
@androidx.annotation.OptIn(UnstableApi::class)
@Composable
fun WatchScreen(
    videoId: String,
    api: DashPlayerApi,
    settingsRepository: SettingsRepository,
    applicationScope: CoroutineScope,
    onBack: () -> Unit,
) {
    val colors = LocalDashColors.current
    val context = LocalContext.current
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val prefs by settingsRepository.preferencesFlow.collectAsState(initial = AppPreferences())

    var detail by remember { mutableStateOf<MobileWatchDetail?>(null) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var playerError by remember { mutableStateOf<String?>(null) }

    var currentPosSec by remember { mutableDoubleStateOf(0.0) }
    var durationSec by remember { mutableDoubleStateOf(0.0) }
    var isPlaying by remember { mutableStateOf(false) }
    var playWhenReady by remember { mutableStateOf(false) }
    var playbackState by remember { mutableIntStateOf(Player.STATE_IDLE) }

    var controllerVisible by remember { mutableStateOf(true) }
    var interactionSeq by remember { mutableIntStateOf(0) }
    var isScrubbing by remember { mutableStateOf(false) }
    var scrubPosSec by remember { mutableDoubleStateOf(0.0) }
    var isFullscreen by remember { mutableStateOf(false) }

    var currentIndex by remember { mutableIntStateOf(-1) }
    var seekTargetIndex by remember { mutableStateOf<Int?>(null) }
    var followMode by remember { mutableStateOf(true) }
    var isProgrammaticScroll by remember { mutableStateOf(false) }
    var settingsSheetOpen by remember { mutableStateOf(false) }

    val translatedMap = remember(videoId) { mutableStateMapOf<Int, String>() }
    val inFlightTranslationIndices = remember(videoId) { HashSet<Int>() }
    val completedTranslationIndices = remember(videoId) { HashSet<Int>() }

    var dictWord by remember { mutableStateOf<String?>(null) }
    var dictResult by remember { mutableStateOf<DictionaryResult?>(null) }
    var dictLoading by remember { mutableStateOf(false) }
    var dictError by remember { mutableStateOf<String?>(null) }

    val listState = rememberLazyListState()
    val exoPlayer = remember(context) { ExoPlayer.Builder(context).build() }

    val subtitleIndex = remember(detail) {
        val subs = detail?.subtitles.orEmpty()
        SubtitleTimeIndex(subs.map { it.start to it.end })
    }

    val isCurrentOutOfScreen by remember {
        derivedStateOf {
            val visible = listState.layoutInfo.visibleItemsInfo
            currentIndex >= 0 && visible.isNotEmpty() && visible.none { it.index == currentIndex }
        }
    }

    val hasActiveModes = prefs.repeatCurrent ||
        prefs.autoPause ||
        prefs.playbackSpeed != 1.0f ||
        !prefs.showEnglish ||
        !prefs.showTranslation

    BackHandler(enabled = isFullscreen) {
        isFullscreen = false
    }

    // 控制真全屏下系统状态栏与导航栏的沉浸式隐藏与退出恢复
    val insetsController = remember(context, view) {
        context.findActivity()?.window?.let { WindowCompat.getInsetsController(it, view) }
    }
    DisposableEffect(isFullscreen, insetsController) {
        if (insetsController != null) {
            insetsController.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (isFullscreen) {
                insetsController.hide(WindowInsetsCompat.Type.systemBars())
            } else {
                insetsController.show(WindowInsetsCompat.Type.systemBars())
            }
        }
        onDispose {
            if (isFullscreen && insetsController != null) {
                insetsController.show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    // 播放中及起播缓冲期间可靠保持屏幕常亮，避免单句循环或看视频时熄屏黑屏
    KeepScreenOnEffect(keepOn = isPlaying || (playWhenReady && playbackState == Player.STATE_BUFFERING))

    fun scrollToLineComfortably(targetIdx: Int) {
        if (targetIdx < 0) return
        scope.launch {
            isProgrammaticScroll = true
            try {
                val viewportH = listState.layoutInfo.viewportSize.height
                if (viewportH > 0) {
                    // 负偏移把目标句推到偏中上位置，上方约露出两句，方便点按上一句与下一句
                    listState.animateScrollToItem(
                        index = targetIdx,
                        scrollOffset = -(viewportH * 0.28f).toInt(),
                    )
                } else {
                    listState.animateScrollToItem(max(0, targetIdx - 2))
                }
            } finally {
                isProgrammaticScroll = false
            }
        }
    }

    fun loadMedia() {
        scope.launch {
            loading = true
            loadError = null
            playerError = null
            runCatching { api.getWatchDetail(videoId) }
                .onSuccess { loaded ->
                    detail = loaded
                    val streamUrl = api.resolveUrl(loaded.streamUrl)
                    exoPlayer.setMediaItem(MediaItem.fromUri(streamUrl))
                    exoPlayer.prepare()
                    if (loaded.currentPosition > 0) {
                        exoPlayer.seekTo((loaded.currentPosition * 1000).toLong().coerceAtLeast(0L))
                    }
                    exoPlayer.playbackParameters = PlaybackParameters(prefs.playbackSpeed)
                }
                .onFailure { loadError = it.message ?: "加载播放详情失败" }
            loading = false
        }
    }

    LaunchedEffect(videoId) {
        loadMedia()
    }

    LaunchedEffect(prefs.playbackSpeed) {
        exoPlayer.playbackParameters = PlaybackParameters(prefs.playbackSpeed)
    }

    // 播放中 3 秒无操作自动收起控制浮层；暂停或拖动进度条期间保持可见
    LaunchedEffect(isPlaying, controllerVisible, isScrubbing, interactionSeq) {
        if (isPlaying && controllerVisible && !isScrubbing) {
            delay(3000L)
            controllerVisible = false
        }
    }

    DisposableEffect(exoPlayer, videoId) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
                if (!playing) {
                    if (!isFullscreen) {
                        controllerVisible = true
                    }
                    if (detail != null) {
                        val posSec = exoPlayer.currentPosition / 1000.0
                        applicationScope.launch { runCatching { api.saveProgress(videoId, posSec) } }
                    }
                } else {
                    interactionSeq += 1
                }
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
                    playerError = null
                } else if (state == Player.STATE_ENDED) {
                    controllerVisible = true
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                playerError = "媒体解码或流加载失败，请检查网络连接或使用桌面端播放修复"
                controllerVisible = true
            }
        }
        exoPlayer.addListener(listener)
        onDispose {
            val posSec = exoPlayer.currentPosition / 1000.0
            if (detail != null) {
                applicationScope.launch { runCatching { api.saveProgress(videoId, posSec) } }
            }
            exoPlayer.removeListener(listener)
            exoPlayer.release()
        }
    }

    var lastAutoPausedIndex by remember(videoId) { mutableIntStateOf(-1) }
    LaunchedEffect(detail, subtitleIndex, prefs.repeatCurrent, prefs.autoPause) {
        val subtitles = detail?.subtitles.orEmpty()
        var lastReportMillis = System.currentTimeMillis()
        while (isActive) {
            val durMs = exoPlayer.duration
            if (durMs > 0 && durMs != C.TIME_UNSET) {
                durationSec = durMs / 1000.0
            }
            val posSec = exoPlayer.currentPosition / 1000.0
            currentPosSec = posSec

            if (subtitles.isNotEmpty()) {
                val (resolvedIdx, nextGuard) = subtitleIndex.resolveWithSeekGuard(posSec, seekTargetIndex)
                seekTargetIndex = nextGuard

                if (resolvedIdx >= 0 && resolvedIdx != currentIndex) {
                    currentIndex = resolvedIdx
                    if (followMode && !isFullscreen) {
                        val visible = listState.layoutInfo.visibleItemsInfo
                        val itemInfo = visible.firstOrNull { it.index == resolvedIdx }
                        val viewportHeight = listState.layoutInfo.viewportSize.height
                        val viewportEnd = listState.layoutInfo.viewportEndOffset
                        val needsScroll = visible.isNotEmpty() && (
                            itemInfo == null ||
                                itemInfo.offset < (viewportHeight * 0.08f).toInt() ||
                                itemInfo.offset + itemInfo.size > viewportEnd - itemInfo.size
                            )
                        if (needsScroll) {
                            scrollToLineComfortably(resolvedIdx)
                        }
                    }
                }

                val targetIdx = if (currentIndex in subtitles.indices) currentIndex else resolvedIdx
                if (targetIdx in subtitles.indices && exoPlayer.isPlaying && seekTargetIndex == null) {
                    val lineEnd = subtitleIndex.endOf(targetIdx)
                    if (posSec >= lineEnd - 0.06) {
                        if (prefs.repeatCurrent) {
                            seekTargetIndex = targetIdx
                            val seekMs = (max(0.0, subtitleIndex.startOf(targetIdx) - 0.15) * 1000).toLong()
                            exoPlayer.seekTo(seekMs)
                        } else if (prefs.autoPause && lastAutoPausedIndex != targetIdx) {
                            lastAutoPausedIndex = targetIdx
                            exoPlayer.pause()
                        }
                    }
                }
            }

            val now = System.currentTimeMillis()
            if (exoPlayer.isPlaying && now - lastReportMillis > 8000L) {
                lastReportMillis = now
                applicationScope.launch { runCatching { api.saveProgress(videoId, posSec) } }
            }
            delay(65L)
        }
    }

    // 异步按窗口加载译文，不因 currentIndex 变化取消在途请求
    LaunchedEffect(detail, currentIndex, prefs.showTranslation) {
        val subs = detail?.subtitles.orEmpty()
        if (!prefs.showTranslation || subs.isEmpty()) return@LaunchedEffect
        val anchor = currentIndex.coerceAtLeast(0)
        val probeEnd = min(subs.size, anchor + 8)
        val needsTrigger = (anchor until probeEnd).any { idx ->
            subs[idx].zh.isBlank() &&
                subs[idx].en.isNotBlank() &&
                !translatedMap.containsKey(idx) &&
                !completedTranslationIndices.contains(idx) &&
                !inFlightTranslationIndices.contains(idx)
        }
        if (!needsTrigger) return@LaunchedEffect

        val batchStart = max(0, anchor - 2)
        val batchEnd = min(subs.size, batchStart + 24)
        val batchIndices = (batchStart until batchEnd).filter { idx ->
            subs[idx].zh.isBlank() &&
                subs[idx].en.isNotBlank() &&
                !translatedMap.containsKey(idx) &&
                !completedTranslationIndices.contains(idx) &&
                !inFlightTranslationIndices.contains(idx)
        }.take(40)
        if (batchIndices.isEmpty()) return@LaunchedEffect

        inFlightTranslationIndices.addAll(batchIndices)
        scope.launch {
            try {
                val result = api.translateTexts(batchIndices.map { subs[it].en })
                batchIndices.forEachIndexed { i, subIdx ->
                    val translated = result.getOrNull(i).orEmpty()
                    if (translated.isNotBlank()) {
                        translatedMap[subIdx] = translated
                    }
                    completedTranslationIndices.add(subIdx)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                // 翻译服务暂时不可用时不标记完成，允许后续重新触发
            } finally {
                inFlightTranslationIndices.removeAll(batchIndices.toSet())
            }
        }
    }

    LaunchedEffect(listState.isScrollInProgress) {
        if (listState.isScrollInProgress && !isProgrammaticScroll) {
            followMode = false
        }
    }

    fun seekToLine(index: Int, autoPlay: Boolean = true) {
        val subs = detail?.subtitles.orEmpty()
        if (index !in subs.indices) return
        lastAutoPausedIndex = -1
        seekTargetIndex = index
        currentIndex = index
        followMode = true
        val seekMs = (max(0.0, subtitleIndex.startOf(index) - 0.15) * 1000).toLong()
        exoPlayer.seekTo(seekMs)
        if (autoPlay) exoPlayer.play()
        scrollToLineComfortably(index)
    }

    fun togglePlayPause() {
        interactionSeq += 1
        if (exoPlayer.isPlaying) {
            exoPlayer.pause()
        } else {
            exoPlayer.play()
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

    val safeArea = rememberSafeSystemAndCutoutPadding()
    val safeCutoutPadding = rememberSafeCutoutPadding()

    val renderWatchBody: @Composable (Modifier) -> Unit = { bodyModifier ->
        Box(
            modifier = bodyModifier,
        ) {
            when {
                loading -> {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = colors.accent)
                    }
                }

                loadError != null -> {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(24.dp),
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(loadError ?: "加载失败", color = MaterialTheme.colorScheme.error)
                        Spacer(modifier = Modifier.height(14.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Button(
                                onClick = { loadMedia() },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = colors.accent,
                                    contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                                ),
                            ) { Text("重试") }
                            Button(onClick = onBack) { Text("返回") }
                        }
                    }
                }

                detail != null -> {
                    val loaded = detail!!
                    val maxIdx = (loaded.subtitles.size - 1).coerceAtLeast(0)
                    val currentLine = loaded.subtitles.getOrNull(currentIndex)
                    val currentZh = currentLine?.let {
                        it.zh.ifBlank { translatedMap[currentIndex].orEmpty() }
                    }.orEmpty()
                    val showOverlay = if (isFullscreen) {
                        controllerVisible || playerError != null
                    } else {
                        !isPlaying || controllerVisible || playerError != null
                    }
                    val displayPosSec = if (isScrubbing) scrubPosSec else currentPosSec

                    val stepPrev: () -> Unit = {
                        if (loaded.subtitles.isNotEmpty()) {
                            seekToLine(max(0, currentIndex - 1))
                        }
                    }
                    val stepReplay: () -> Unit = {
                        if (loaded.subtitles.isNotEmpty()) {
                            val target = if (currentIndex in loaded.subtitles.indices) currentIndex else 0
                            seekToLine(target)
                        }
                    }
                    val stepNext: () -> Unit = {
                        if (loaded.subtitles.isNotEmpty()) {
                            seekToLine((currentIndex + 1).coerceAtMost(maxIdx))
                        }
                    }

                    val playerElement: @Composable (Modifier, Boolean) -> Unit = { playerModifier, rounded ->
                        WatchPlayerBox(
                            exoPlayer = exoPlayer,
                            title = loaded.title,
                            isAudio = loaded.isAudio,
                            isPlaying = isPlaying,
                            isFullscreen = isFullscreen,
                            hasActiveModes = hasActiveModes,
                            currentPosSec = displayPosSec,
                            durationSec = durationSec,
                            showOverlay = showOverlay,
                            playerError = playerError,
                            rounded = rounded,
                            currentLine = currentLine,
                            currentTranslation = currentZh,
                            showEnglish = prefs.showEnglish,
                            showTranslation = prefs.showTranslation,
                            hasSubtitles = loaded.subtitles.isNotEmpty(),
                            modifier = playerModifier,
                            onShowOverlay = {
                                controllerVisible = true
                                interactionSeq += 1
                            },
                            onToggleOverlay = {
                                controllerVisible = !controllerVisible
                                interactionSeq += 1
                            },
                            onTogglePlay = { togglePlayPause() },
                            onPrevLine = stepPrev,
                            onReplayLine = stepReplay,
                            onNextLine = stepNext,
                            onWordClick = { openDictionary(it) },
                            onScrubStart = { pos ->
                                isScrubbing = true
                                scrubPosSec = pos
                                interactionSeq += 1
                            },
                            onScrubEnd = { finalPos ->
                                seekTargetIndex = null
                                exoPlayer.seekTo((finalPos * 1000).toLong().coerceAtLeast(0L))
                                currentPosSec = finalPos
                                isScrubbing = false
                                interactionSeq += 1
                            },
                            onToggleFullscreen = {
                                val nextFull = !isFullscreen
                                isFullscreen = nextFull
                                // 进入全屏默认收起浮层，直接进入小说阅读器式点击态
                                controllerVisible = !nextFull
                                interactionSeq += 1
                            },
                            onBack = {
                                if (isFullscreen) {
                                    isFullscreen = false
                                    controllerVisible = true
                                } else {
                                    onBack()
                                }
                            },
                            onOpenSettings = { settingsSheetOpen = true },
                            onRetryMedia = { loadMedia() },
                        )
                    }

                    if (isFullscreen) {
                        // 全屏模式：外层纯黑铺满物理屏，内部整体使用显式挖孔边距避开左右挖孔
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(Color.Black)
                                .padding(safeCutoutPadding),
                        ) {
                            playerElement(Modifier.fillMaxSize(), false)
                        }
                    } else {
                        BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
                            val isWide = maxWidth >= 700.dp

                            if (isWide) {
                                // 平板横屏：左栏视频 + 主字幕卡片；右栏字幕流 + 右下角右手顺手四键控制坞
                                Row(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .padding(horizontal = 18.dp, vertical = 12.dp),
                                    horizontalArrangement = Arrangement.spacedBy(18.dp),
                                ) {
                                    Column(
                                        modifier = Modifier
                                            .weight(1.12f)
                                            .fillMaxHeight(),
                                        verticalArrangement = Arrangement.spacedBy(14.dp),
                                    ) {
                                        playerElement(
                                            Modifier
                                                .fillMaxWidth()
                                                .aspectRatio(16f / 9f),
                                            true,
                                        )

                                        Surface(
                                            shape = RoundedCornerShape(18.dp),
                                            color = colors.surface,
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .weight(1f)
                                                .border(1.dp, colors.border, RoundedCornerShape(18.dp)),
                                        ) {
                                            MainSubtitleSection(
                                                line = currentLine,
                                                translation = currentZh,
                                                showEnglish = prefs.showEnglish,
                                                showTranslation = prefs.showTranslation,
                                                hasActiveModes = hasActiveModes,
                                                showDivider = false,
                                                fillSpace = true,
                                                onWordClick = { openDictionary(it) },
                                                onOpenSettings = { settingsSheetOpen = true },
                                            )
                                        }
                                    }

                                    Surface(
                                        shape = RoundedCornerShape(20.dp),
                                        color = colors.surface,
                                        modifier = Modifier
                                            .weight(0.88f)
                                            .fillMaxHeight()
                                            .border(1.dp, colors.border, RoundedCornerShape(20.dp)),
                                    ) {
                                        Column(modifier = Modifier.fillMaxSize()) {
                                            Box(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .fillMaxWidth()
                                                    .padding(horizontal = 10.dp),
                                            ) {
                                                WatchSubtitleList(
                                                    subtitles = loaded.subtitles,
                                                    currentIndex = currentIndex,
                                                    showFollowButton = isCurrentOutOfScreen,
                                                    listState = listState,
                                                    bottomPadding = 12.dp,
                                                    followButtonBottomPadding = 12.dp,
                                                    onLineClick = { seekToLine(it) },
                                                    onFollowClick = {
                                                        followMode = true
                                                        scrollToLineComfortably(currentIndex)
                                                    },
                                                )
                                            }

                                            Box(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .padding(horizontal = 12.dp, vertical = 12.dp),
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                WatchControlDock(
                                                    hasSubtitles = loaded.subtitles.isNotEmpty(),
                                                    isPlaying = isPlaying,
                                                    onPrev = stepPrev,
                                                    onReplayCurrent = stepReplay,
                                                    onNext = stepNext,
                                                    onTogglePlay = { togglePlayPause() },
                                                )
                                            }
                                        }
                                    }
                                }
                            } else {
                                // 手机与竖屏平板：顶格播放器 -> 主字幕区 -> 字幕流 -> 限宽底部控制坞
                                Box(modifier = Modifier.fillMaxSize()) {
                                    Column(modifier = Modifier.fillMaxSize()) {
                                        playerElement(
                                            Modifier
                                                .fillMaxWidth()
                                                .aspectRatio(16f / 9f)
                                                .heightIn(max = 320.dp),
                                            false,
                                        )

                                        MainSubtitleSection(
                                            line = currentLine,
                                            translation = currentZh,
                                            showEnglish = prefs.showEnglish,
                                            showTranslation = prefs.showTranslation,
                                            hasActiveModes = hasActiveModes,
                                            showDivider = true,
                                            fillSpace = false,
                                            onWordClick = { openDictionary(it) },
                                            onOpenSettings = { settingsSheetOpen = true },
                                        )

                                        Box(
                                            modifier = Modifier
                                                .weight(1f)
                                                .fillMaxWidth()
                                                .padding(horizontal = 14.dp),
                                        ) {
                                            WatchSubtitleList(
                                                subtitles = loaded.subtitles,
                                                currentIndex = currentIndex,
                                                showFollowButton = isCurrentOutOfScreen,
                                                listState = listState,
                                                bottomPadding = 110.dp,
                                                followButtonBottomPadding = 104.dp,
                                                onLineClick = { seekToLine(it) },
                                                onFollowClick = {
                                                    followMode = true
                                                    scrollToLineComfortably(currentIndex)
                                                },
                                            )
                                        }
                                    }

                                    Box(
                                        modifier = Modifier
                                            .align(Alignment.BottomCenter)
                                            .widthIn(max = 440.dp)
                                            .padding(horizontal = 16.dp, vertical = 14.dp),
                                    ) {
                                        WatchControlDock(
                                            hasSubtitles = loaded.subtitles.isNotEmpty(),
                                            isPlaying = isPlaying,
                                            onPrev = stepPrev,
                                            onReplayCurrent = stepReplay,
                                            onNext = stepNext,
                                            onTogglePlay = { togglePlayPause() },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (isFullscreen) {
        renderWatchBody(
            Modifier
                .fillMaxSize()
                .background(Color.Black),
        )
    } else {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(colors.bg),
        ) {
            // 正常播放页顶部状态栏区域：无论深浅主题一律保持纯黑（与白色状态栏信号图标一致）
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(safeArea.top)
                    .background(Color.Black),
            )
            renderWatchBody(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(
                        start = safeArea.start,
                        end = safeArea.end,
                        bottom = safeArea.bottom,
                    ),
            )
        }
    }

    if (settingsSheetOpen) {
        WatchSettingsBottomSheet(
            prefs = prefs,
            onDismiss = { settingsSheetOpen = false },
            onToggleRepeat = {
                scope.launch { settingsRepository.setRepeatCurrent(!prefs.repeatCurrent) }
            },
            onToggleAutoPause = {
                scope.launch { settingsRepository.setAutoPause(!prefs.autoPause) }
            },
            onToggleEnglish = {
                scope.launch { settingsRepository.setShowEnglish(!prefs.showEnglish) }
            },
            onToggleTranslation = {
                scope.launch { settingsRepository.setShowTranslation(!prefs.showTranslation) }
            },
            onSelectSpeed = { rate ->
                scope.launch { settingsRepository.setPlaybackSpeed(rate) }
            },
            onToggleDarkTheme = {
                scope.launch { settingsRepository.setDarkTheme(!prefs.darkTheme) }
            },
        )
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
 * 自绘极简播放器容器：
 * - 非全屏支持轻点切浮层、中央播控、进度拖动与全屏切换；
 * - 真全屏支持类似小说阅读器的极速分区域点按（左 30% 上一句、中 40% 重播当前句、右 30% 下一句），
 *   无双击延迟；长按暂停/继续，下滑退出全屏，暂停与展开控制条收在右上角低调胶囊中。
 */
@androidx.annotation.OptIn(UnstableApi::class)
@Composable
private fun WatchPlayerBox(
    exoPlayer: ExoPlayer,
    title: String,
    isAudio: Boolean,
    isPlaying: Boolean,
    isFullscreen: Boolean,
    hasActiveModes: Boolean,
    currentPosSec: Double,
    durationSec: Double,
    showOverlay: Boolean,
    playerError: String?,
    rounded: Boolean,
    currentLine: MobileSubtitleLine?,
    currentTranslation: String,
    showEnglish: Boolean,
    showTranslation: Boolean,
    hasSubtitles: Boolean,
    modifier: Modifier = Modifier,
    onShowOverlay: () -> Unit,
    onToggleOverlay: () -> Unit,
    onTogglePlay: () -> Unit,
    onPrevLine: () -> Unit,
    onReplayLine: () -> Unit,
    onNextLine: () -> Unit,
    onWordClick: (String) -> Unit,
    onScrubStart: (Double) -> Unit,
    onScrubEnd: (Double) -> Unit,
    onToggleFullscreen: () -> Unit,
    onBack: () -> Unit,
    onOpenSettings: () -> Unit,
    onRetryMedia: () -> Unit,
) {
    val colors = LocalDashColors.current
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current
    val shape = if (rounded) RoundedCornerShape(18.dp) else RoundedCornerShape(0.dp)
    val tapInteraction = remember { MutableInteractionSource() }

    val latestIsPlaying by rememberUpdatedState(isPlaying)
    val latestShowOverlay by rememberUpdatedState(showOverlay)
    val latestHasSubtitles by rememberUpdatedState(hasSubtitles)
    val latestOnShowOverlay by rememberUpdatedState(onShowOverlay)
    val latestOnToggleOverlay by rememberUpdatedState(onToggleOverlay)
    val latestOnTogglePlay by rememberUpdatedState(onTogglePlay)
    val latestOnPrevLine by rememberUpdatedState(onPrevLine)
    val latestOnReplayLine by rememberUpdatedState(onReplayLine)
    val latestOnNextLine by rememberUpdatedState(onNextLine)
    val latestOnToggleFullscreen by rememberUpdatedState(onToggleFullscreen)

    val hThresholdPx = with(density) { 64.dp.toPx() }
    val vThresholdPx = with(density) { 56.dp.toPx() }

    fun resolveDragIntent(delta: Offset): FullscreenDragIntent? {
        val absX = abs(delta.x)
        val absY = abs(delta.y)
        return when {
            absX > absY * 1.2f && absX >= hThresholdPx -> {
                if (delta.x < 0f) FullscreenDragIntent.NEXT_LINE else FullscreenDragIntent.PREV_LINE
            }
            absY > absX * 1.2f && delta.y > 0f && absY >= vThresholdPx -> {
                FullscreenDragIntent.EXIT_FULLSCREEN
            }
            else -> null
        }
    }

    val gestureModifier = if (isFullscreen && playerError == null) {
        Modifier
            .pointerInput(Unit) {
                // 不配置 onDoubleTap，彻底消除约 300ms 等待延迟，实现小说阅读器般零延迟连续点击切句
                detectTapGestures(
                    onTap = { offset ->
                        if (latestShowOverlay) {
                            latestOnToggleOverlay()
                            return@detectTapGestures
                        }
                        if (!latestHasSubtitles) {
                            latestOnToggleOverlay()
                            return@detectTapGestures
                        }
                        val width = size.width.toFloat().coerceAtLeast(1f)
                        when {
                            offset.x < width * 0.30f -> {
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                latestOnPrevLine()
                            }
                            offset.x <= width * 0.70f -> {
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                latestOnReplayLine()
                            }
                            else -> {
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                latestOnNextLine()
                            }
                        }
                    },
                    onLongPress = {
                        val willPause = latestIsPlaying
                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                        latestOnTogglePlay()
                        if (willPause) {
                            latestOnShowOverlay()
                        }
                    },
                )
            }
            .pointerInput(hThresholdPx, vThresholdPx) {
                var totalDelta = Offset.Zero
                detectDragGestures(
                    onDragStart = {
                        totalDelta = Offset.Zero
                    },
                    onDrag = { change, dragAmount ->
                        change.consume()
                        totalDelta += dragAmount
                    },
                    onDragCancel = {
                        totalDelta = Offset.Zero
                    },
                    onDragEnd = {
                        val triggered = resolveDragIntent(totalDelta)
                        totalDelta = Offset.Zero
                        if (triggered != null) {
                            when (triggered) {
                                FullscreenDragIntent.PREV_LINE -> if (latestHasSubtitles) {
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    latestOnPrevLine()
                                }
                                FullscreenDragIntent.NEXT_LINE -> if (latestHasSubtitles) {
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    latestOnNextLine()
                                }
                                FullscreenDragIntent.EXIT_FULLSCREEN -> {
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    latestOnToggleFullscreen()
                                }
                            }
                        }
                    },
                )
            }
    } else {
        Modifier.clickable(
            interactionSource = tapInteraction,
            indication = null,
            onClick = onToggleOverlay,
        )
    }

    Box(
        modifier = modifier
            .clip(shape)
            .background(Color.Black)
            .then(gestureModifier),
        contentAlignment = Alignment.Center,
    ) {
        if (isAudio) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(
                    modifier = Modifier
                        .size(64.dp)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.08f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Headphones,
                        contentDescription = null,
                        tint = Color.White.copy(alpha = 0.78f),
                        modifier = Modifier.size(34.dp),
                    )
                }
                Spacer(modifier = Modifier.height(10.dp))
                Text(
                    text = formatSeconds(currentPosSec),
                    color = Color.White.copy(alpha = 0.88f),
                    style = MaterialTheme.typography.titleMedium,
                )
            }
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
        }

        if (playerError != null) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.84f))
                    .padding(20.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Icon(
                    imageVector = Icons.Rounded.ErrorOutline,
                    contentDescription = null,
                    tint = Color(0xFFFF6B6B),
                    modifier = Modifier.size(32.dp),
                )
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = playerError,
                    color = Color.White.copy(alpha = 0.9f),
                    style = MaterialTheme.typography.bodySmall,
                    textAlign = TextAlign.Center,
                )
                Spacer(modifier = Modifier.height(10.dp))
                Button(
                    onClick = onRetryMedia,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accent,
                        contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                    ),
                ) {
                    Text("重新加载", fontSize = 12.sp)
                }
            }
        }

        // 完整控制浮层（顶栏 + 中央播控 + 底部进度条）
        AnimatedVisibility(
            visible = showOverlay && playerError == null,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.fillMaxSize(),
        ) {
            Box(modifier = Modifier.fillMaxSize()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.TopCenter)
                        .background(
                            Brush.verticalGradient(
                                listOf(Color.Black.copy(alpha = 0.76f), Color.Transparent),
                            ),
                        )
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(
                        onClick = onBack,
                        modifier = Modifier
                            .size(36.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.45f)),
                    ) {
                        Icon(
                            Icons.AutoMirrored.Rounded.ArrowBack,
                            contentDescription = if (isFullscreen) "退出全屏" else "返回",
                            tint = Color.White,
                            modifier = Modifier.size(19.dp),
                        )
                    }
                    Spacer(modifier = Modifier.width(10.dp))
                    Text(
                        text = title,
                        color = Color.White,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Box {
                        IconButton(
                            onClick = onOpenSettings,
                            modifier = Modifier
                                .size(36.dp)
                                .clip(CircleShape)
                                .background(Color.Black.copy(alpha = 0.45f)),
                        ) {
                            Icon(
                                Icons.Rounded.Settings,
                                contentDescription = "播放设置",
                                tint = Color.White,
                                modifier = Modifier.size(19.dp),
                            )
                        }
                        if (hasActiveModes) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .padding(4.dp)
                                    .size(7.dp)
                                    .clip(CircleShape)
                                    .background(colors.accent),
                            )
                        }
                    }
                }

                IconButton(
                    onClick = onTogglePlay,
                    modifier = Modifier
                        .align(Alignment.Center)
                        .size(60.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.56f))
                        .border(1.dp, Color.White.copy(alpha = 0.22f), CircleShape),
                ) {
                    Icon(
                        imageVector = if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                        contentDescription = if (isPlaying) "暂停" else "播放",
                        tint = Color.White,
                        modifier = Modifier.size(34.dp),
                    )
                }

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.BottomCenter)
                        .background(
                            Brush.verticalGradient(
                                listOf(Color.Transparent, Color.Black.copy(alpha = 0.82f)),
                            ),
                        )
                        .padding(start = 14.dp, end = 8.dp, top = 16.dp, bottom = 8.dp),
                ) {
                    if (isFullscreen) {
                        Text(
                            text = "左/中/右轻点：上句 / 重播 / 下句 · 长按暂停 · 下滑退出",
                            color = Color.White.copy(alpha = 0.62f),
                            fontSize = 11.sp,
                            textAlign = TextAlign.Center,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 2.dp),
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = formatSeconds(currentPosSec),
                            color = Color.White.copy(alpha = 0.92f),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                        )
                        val maxSlider = max(durationSec, 1.0).toFloat()
                        Slider(
                            value = currentPosSec.toFloat().coerceIn(0f, maxSlider),
                            onValueChange = { onScrubStart(it.toDouble()) },
                            onValueChangeFinished = { onScrubEnd(currentPosSec) },
                            valueRange = 0f..maxSlider,
                            colors = SliderDefaults.colors(
                                thumbColor = colors.accent,
                                activeTrackColor = colors.accent,
                                inactiveTrackColor = Color.White.copy(alpha = 0.28f),
                            ),
                            modifier = Modifier
                                .weight(1f)
                                .padding(horizontal = 8.dp),
                        )
                        Text(
                            text = if (durationSec > 0) formatSeconds(durationSec) else "--:--",
                            color = Color.White.copy(alpha = 0.78f),
                            fontSize = 11.sp,
                        )
                        if (!isAudio) {
                            IconButton(
                                onClick = onToggleFullscreen,
                                modifier = Modifier.size(34.dp),
                            ) {
                                Icon(
                                    imageVector = if (isFullscreen) {
                                        Icons.Rounded.FullscreenExit
                                    } else {
                                        Icons.Rounded.Fullscreen
                                    },
                                    contentDescription = if (isFullscreen) "退出全屏" else "全屏播放",
                                    tint = Color.White,
                                    modifier = Modifier.size(20.dp),
                                )
                            }
                        } else {
                            Spacer(modifier = Modifier.width(6.dp))
                        }
                    }
                }
            }
        }

        // 全屏控制浮层收起时，右上角低调小胶囊收纳「暂停/播放」与「展开控制栏」，不干扰画面与阅读点击区
        if (isFullscreen && !showOverlay && playerError == null) {
            Row(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(top = 12.dp, end = 14.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(Color.Black.copy(alpha = 0.52f))
                    .padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(
                    onClick = {
                        val willPause = isPlaying
                        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        onTogglePlay()
                        if (willPause) {
                            onShowOverlay()
                        }
                    },
                    modifier = Modifier.size(34.dp),
                ) {
                    Icon(
                        imageVector = if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                        contentDescription = if (isPlaying) "暂停" else "播放",
                        tint = Color.White.copy(alpha = 0.88f),
                        modifier = Modifier.size(18.dp),
                    )
                }
                IconButton(
                    onClick = onShowOverlay,
                    modifier = Modifier.size(34.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.MoreHoriz,
                        contentDescription = "展开控制栏",
                        tint = Color.White.copy(alpha = 0.88f),
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }

        // 全屏双语字幕浮层：渲染在手势层之上，支持直接点词查词
        if (isFullscreen && playerError == null && currentLine != null && (showEnglish || showTranslation)) {
            val subtitleBottomPad by animateDpAsState(
                targetValue = if (showOverlay) 98.dp else 26.dp,
                label = "fullscreenSubtitleBottom",
            )
            val hasEn = showEnglish && currentLine.en.isNotBlank()
            val hasZh = showTranslation && currentTranslation.isNotBlank()
            if (hasEn || hasZh) {
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(horizontal = 24.dp)
                        .padding(bottom = subtitleBottomPad)
                        .widthIn(max = 760.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(Color.Black.copy(alpha = 0.68f))
                        .padding(horizontal = 18.dp, vertical = 10.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    if (hasEn) {
                        ClickableEnglishText(
                            text = currentLine.en,
                            style = MaterialTheme.typography.titleMedium.copy(
                                color = Color.White,
                                fontSize = 19.sp,
                                lineHeight = 26.sp,
                                fontWeight = FontWeight.Medium,
                                textAlign = TextAlign.Center,
                            ),
                            onWordClick = onWordClick,
                        )
                    }
                    if (hasZh) {
                        if (hasEn) Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = currentTranslation,
                            color = Color.White.copy(alpha = 0.82f),
                            fontSize = 14.sp,
                            lineHeight = 20.sp,
                            textAlign = TextAlign.Center,
                        )
                    }
                }
            }
        }
    }
}

/**
 * 主字幕区：聚焦展示当前句大号英文（支持点词查词）与中文译文，右上角提供零占高设置入口。
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MainSubtitleSection(
    line: MobileSubtitleLine?,
    translation: String,
    showEnglish: Boolean,
    showTranslation: Boolean,
    hasActiveModes: Boolean,
    showDivider: Boolean,
    fillSpace: Boolean,
    onWordClick: (String) -> Unit,
    onOpenSettings: () -> Unit,
) {
    val colors = LocalDashColors.current
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .then(if (fillSpace) Modifier.fillMaxSize() else Modifier.heightIn(min = 102.dp))
            .combinedClickable(
                onClick = {},
                onLongClick = onOpenSettings,
            ),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .then(if (fillSpace) Modifier.fillMaxSize() else Modifier.heightIn(min = 102.dp))
                .verticalScroll(rememberScrollState())
                .padding(start = 24.dp, end = 44.dp, top = 16.dp, bottom = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            if (line == null) {
                Text(
                    text = "播放视频即可同步当前句字幕（长按或点右上角图标调整模式）",
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.muted,
                    textAlign = TextAlign.Center,
                )
            } else {
                if (showEnglish && line.en.isNotBlank()) {
                    ClickableEnglishText(
                        text = line.en,
                        style = MaterialTheme.typography.titleMedium.copy(
                            color = colors.text,
                            fontSize = if (fillSpace) 21.sp else 19.sp,
                            lineHeight = if (fillSpace) 30.sp else 27.sp,
                            fontWeight = FontWeight.Medium,
                            textAlign = TextAlign.Center,
                        ),
                        onWordClick = onWordClick,
                    )
                }
                if (showTranslation && translation.isNotBlank()) {
                    if (showEnglish && line.en.isNotBlank()) {
                        Spacer(modifier = Modifier.height(8.dp))
                    }
                    Text(
                        text = translation,
                        style = MaterialTheme.typography.bodyMedium.copy(
                            fontSize = if (fillSpace) 15.sp else 14.sp,
                            lineHeight = 22.sp,
                        ),
                        color = colors.muted,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }

        Box(
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(top = 6.dp, end = 6.dp),
        ) {
            IconButton(
                onClick = onOpenSettings,
                modifier = Modifier.size(34.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.Tune,
                    contentDescription = "播放模式与设置",
                    tint = if (hasActiveModes) colors.accent else colors.muted,
                    modifier = Modifier.size(18.dp),
                )
            }
            if (hasActiveModes) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .size(6.dp)
                        .clip(CircleShape)
                        .background(colors.accent),
                )
            }
        }
    }
    if (showDivider) {
        HorizontalDivider(color = colors.border)
    }
}

/**
 * 底部控制坞（惯用右手排布）：从左到右依次为「播放/暂停 · 上一句 · 重播当前句 · 下一句」，
 * 把最高频的切句与重播放在右手自然握持区。
 */
@Composable
private fun WatchControlDock(
    hasSubtitles: Boolean,
    isPlaying: Boolean,
    onPrev: () -> Unit,
    onReplayCurrent: () -> Unit,
    onNext: () -> Unit,
    onTogglePlay: () -> Unit,
) {
    val colors = LocalDashColors.current
    val haptic = LocalHapticFeedback.current
    val dockInteraction = remember { MutableInteractionSource() }
    val dockShape = RoundedCornerShape(28.dp)
    val buttonShape = RoundedCornerShape(22.dp)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(72.dp)
            .shadow(14.dp, dockShape)
            .clip(dockShape)
            .background(colors.dockBg)
            .border(1.dp, colors.dockBorder, dockShape)
            .clickable(
                interactionSource = dockInteraction,
                indication = null,
                onClick = {},
            )
            .padding(6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        DockActionItem(
            icon = if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
            label = if (isPlaying) "暂停" else "播放",
            enabled = true,
            shape = buttonShape,
            modifier = Modifier
                .weight(1f)
                .fillMaxHeight(),
            onClick = {
                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onTogglePlay()
            },
        )

        DockActionItem(
            icon = Icons.Rounded.SkipPrevious,
            label = "上一句",
            enabled = hasSubtitles,
            shape = buttonShape,
            modifier = Modifier
                .weight(1f)
                .fillMaxHeight(),
            onClick = {
                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onPrev()
            },
        )

        Column(
            modifier = Modifier
                .weight(1.25f)
                .fillMaxHeight()
                .clip(buttonShape)
                .background(if (hasSubtitles) colors.accent else colors.surfaceElevated)
                .clickable(enabled = hasSubtitles) {
                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    onReplayCurrent()
                },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            val activeFg = if (colors.isDark) Color(0xFF141103) else Color.White
            val fg = if (hasSubtitles) activeFg else colors.muted
            Icon(
                imageVector = Icons.Rounded.Replay,
                contentDescription = "重播当前句",
                tint = fg,
                modifier = Modifier.size(26.dp),
            )
            Spacer(modifier = Modifier.height(2.dp))
            Text(
                text = "重播",
                color = fg,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
            )
        }

        DockActionItem(
            icon = Icons.Rounded.SkipNext,
            label = "下一句",
            enabled = hasSubtitles,
            shape = buttonShape,
            modifier = Modifier
                .weight(1f)
                .fillMaxHeight(),
            onClick = {
                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onNext()
            },
        )
    }
}

@Composable
private fun DockActionItem(
    icon: ImageVector,
    label: String,
    enabled: Boolean,
    shape: RoundedCornerShape,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val colors = LocalDashColors.current
    val tint = if (enabled) colors.text else colors.muted.copy(alpha = 0.4f)
    Column(
        modifier = modifier
            .clip(shape)
            .clickable(enabled = enabled, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = tint,
            modifier = Modifier.size(26.dp),
        )
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = label,
            color = if (enabled) colors.muted else colors.muted.copy(alpha = 0.4f),
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
        )
    }
}

/**
 * 紧凑字幕跳转列表（点击整行跳句并居偏中上位置，查词在主字幕区完成）。
 */
@Composable
private fun WatchSubtitleList(
    subtitles: List<MobileSubtitleLine>,
    currentIndex: Int,
    showFollowButton: Boolean,
    listState: LazyListState,
    bottomPadding: Dp,
    followButtonBottomPadding: Dp,
    onLineClick: (Int) -> Unit,
    onFollowClick: () -> Unit,
) {
    val colors = LocalDashColors.current
    Box(modifier = Modifier.fillMaxSize()) {
        if (subtitles.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("当前视频暂无字幕", color = colors.muted)
            }
        } else {
            LazyColumn(
                state = listState,
                contentPadding = PaddingValues(top = 8.dp, bottom = bottomPadding),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                itemsIndexed(subtitles) { index, line ->
                    val isCurrent = index == currentIndex
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (isCurrent) colors.accentSoft else Color.Transparent)
                            .clickable { onLineClick(index) }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                    ) {
                        Text(
                            text = line.en,
                            style = MaterialTheme.typography.bodyMedium.copy(
                                color = if (isCurrent) colors.accent else colors.muted,
                                fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                                lineHeight = 21.sp,
                            ),
                        )
                    }
                }
            }
        }

        if (showFollowButton) {
            Row(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = followButtonBottomPadding)
                    .shadow(10.dp, RoundedCornerShape(999.dp))
                    .clip(RoundedCornerShape(999.dp))
                    .background(colors.accent)
                    .clickable(onClick = onFollowClick)
                    .padding(horizontal = 15.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                val fg = if (colors.isDark) Color(0xFF141103) else Color.White
                Icon(
                    imageVector = Icons.Rounded.MyLocation,
                    contentDescription = null,
                    tint = fg,
                    modifier = Modifier.size(15.dp),
                )
                Text(
                    text = "回到当前",
                    color = fg,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

/**
 * 播放设置底部弹窗：统一收纳单句循环、句末自动暂停、中英显示与倍速调节。
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun WatchSettingsBottomSheet(
    prefs: AppPreferences,
    onDismiss: () -> Unit,
    onToggleRepeat: () -> Unit,
    onToggleAutoPause: () -> Unit,
    onToggleEnglish: () -> Unit,
    onToggleTranslation: () -> Unit,
    onSelectSpeed: (Float) -> Unit,
    onToggleDarkTheme: () -> Unit,
) {
    val colors = LocalDashColors.current
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        contentColor = colors.text,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 22.dp)
                .padding(bottom = 30.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(
                text = "播放模式与设置",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = colors.text,
            )

            Text(
                text = "播放倍速",
                style = MaterialTheme.typography.labelMedium,
                color = colors.muted,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SPEED_OPTIONS.forEach { rate ->
                    FilterChip(
                        selected = prefs.playbackSpeed == rate,
                        onClick = { onSelectSpeed(rate) },
                        label = { Text("${rate}x") },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = colors.accentSoft,
                            selectedLabelColor = colors.accent,
                        ),
                    )
                }
            }

            HorizontalDivider(color = colors.border)

            SettingSwitchRow("单句循环", "播完当前句自动跳回本句重播", prefs.repeatCurrent, onToggleRepeat)
            SettingSwitchRow("句末自动暂停", "每句结束时自动暂停等待跟读", prefs.autoPause, onToggleAutoPause)
            SettingSwitchRow("显示英文字幕", "在主字幕区显示英文原文", prefs.showEnglish, onToggleEnglish)
            SettingSwitchRow("显示中文译文", "在主字幕区显示中文翻译", prefs.showTranslation, onToggleTranslation)
            SettingSwitchRow("深色外观", "关闭后切换为暖白浅色主题", prefs.darkTheme, onToggleDarkTheme)
        }
    }
}

@Composable
private fun SettingSwitchRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: () -> Unit,
) {
    val colors = LocalDashColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onCheckedChange),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(text = title, style = MaterialTheme.typography.bodyLarge, color = colors.text)
            Text(text = subtitle, style = MaterialTheme.typography.bodySmall, color = colors.muted)
        }
        Switch(checked = checked, onCheckedChange = { onCheckedChange() })
    }
}
