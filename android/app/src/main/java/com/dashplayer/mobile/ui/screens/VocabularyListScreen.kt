package com.dashplayer.mobile.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Undo
import androidx.compose.material.icons.rounded.Book
import androidx.compose.material.icons.rounded.CheckCircleOutline
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Snackbar
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dashplayer.mobile.data.DashPlayerApi
import com.dashplayer.mobile.data.model.DictionaryResult
import com.dashplayer.mobile.data.model.MobileVocabularyWordItem
import com.dashplayer.mobile.ui.components.DictionaryBottomSheet
import com.dashplayer.mobile.ui.theme.LocalDashColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private enum class VocabularyStatusTab(val label: String) {
    LEARNING("学习中"),
    MASTERED("已掌握"),
}

/**
 * 独立词汇表页面：
 * - 支持「学习中 / 已掌握」分段切换与实时计数；
 * - 学习中默认按片段数降序、已掌握按最近标记时间倒序，支持中英文实时搜索与“仅有片段”筛选；
 * - 学习中卡片支持二次点击确认标记「已熟悉」，已掌握卡片支持一键「恢复学习」（均附带撤销提示）；
 * - 点击带片段词卡可直接跳入词汇漫游播放，无片段词卡可弹出词典查看释义。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun VocabularyListScreen(
    api: DashPlayerApi,
    serverUrl: String,
    onOpenDrawer: () -> Unit,
    onOpenWordInWander: (String) -> Unit,
    onOpenSettings: () -> Unit,
) {
    val colors = LocalDashColors.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val snackbarHostState = remember { SnackbarHostState() }

    var allWords by remember { mutableStateOf<List<MobileVocabularyWordItem>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var refreshing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    var activeTab by remember { mutableStateOf(VocabularyStatusTab.LEARNING) }
    var searchQuery by remember { mutableStateOf("") }
    var onlyWithClips by remember { mutableStateOf(false) }

    var confirmMasteredWord by remember { mutableStateOf<String?>(null) }
    var submittingWord by remember { mutableStateOf<String?>(null) }

    var dictWord by remember { mutableStateOf<String?>(null) }
    var dictResult by remember { mutableStateOf<DictionaryResult?>(null) }
    var dictLoading by remember { mutableStateOf(false) }
    var dictError by remember { mutableStateOf<String?>(null) }

    // 3 秒无二次点击自动复位确认态
    LaunchedEffect(confirmMasteredWord) {
        if (confirmMasteredWord != null) {
            delay(3000L)
            confirmMasteredWord = null
        }
    }

    fun loadWords(isPullRefresh: Boolean = false) {
        scope.launch {
            if (isPullRefresh) refreshing = true else loading = true
            error = null
            runCatching { api.listAllWords() }
                .onSuccess { allWords = it }
                .onFailure { error = it.message ?: "无法加载词汇表" }
            loading = false
            refreshing = false
        }
    }

    LaunchedEffect(serverUrl) {
        if (serverUrl.isNotBlank()) {
            loadWords()
        } else {
            loading = false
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

    fun submitWordMastered(targetWord: String, nextMastered: Boolean) {
        if (submittingWord != null) return
        scope.launch {
            submittingWord = targetWord
            runCatching { api.setWordMastered(targetWord, mastered = nextMastered) }
                .onSuccess { updated ->
                    allWords = allWords.map { item ->
                        if (item.word.equals(targetWord, ignoreCase = true)) {
                            item.copy(mastered = updated.mastered)
                        } else {
                            item
                        }
                    }
                    submittingWord = null
                    val message = if (nextMastered) {
                        "已将「$targetWord」移入已掌握"
                    } else {
                        "已将「$targetWord」恢复到学习中"
                    }
                    val result = snackbarHostState.showSnackbar(
                        message = message,
                        actionLabel = "撤销",
                        duration = SnackbarDuration.Short,
                    )
                    if (result == SnackbarResult.ActionPerformed) {
                        runCatching { api.setWordMastered(targetWord, mastered = !nextMastered) }
                            .onSuccess { reverted ->
                                allWords = allWords.map { item ->
                                    if (item.word.equals(targetWord, ignoreCase = true)) {
                                        item.copy(mastered = reverted.mastered)
                                    } else {
                                        item
                                    }
                                }
                            }
                            .onFailure { err ->
                                snackbarHostState.showSnackbar(err.message ?: "撤销失败")
                            }
                    }
                }
                .onFailure { err ->
                    submittingWord = null
                    snackbarHostState.showSnackbar(err.message ?: "更新状态失败")
                }
        }
    }

    fun handleMasteredButtonClick(item: MobileVocabularyWordItem) {
        if (submittingWord != null) return
        if (item.mastered) {
            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            submitWordMastered(item.word, nextMastered = false)
            return
        }
        if (!confirmMasteredWord.equals(item.word, ignoreCase = true)) {
            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            confirmMasteredWord = item.word
        } else {
            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
            confirmMasteredWord = null
            submitWordMastered(item.word, nextMastered = true)
        }
    }

    val learningCount = remember(allWords) { allWords.count { !it.mastered } }
    val masteredCount = remember(allWords) { allWords.count { it.mastered } }

    val visibleWords = remember(allWords, activeTab, searchQuery, onlyWithClips) {
        val q = searchQuery.trim()
        val base = allWords.filter { item ->
            val tabMatches = if (activeTab == VocabularyStatusTab.LEARNING) !item.mastered else item.mastered
            val clipMatches = if (activeTab == VocabularyStatusTab.LEARNING && onlyWithClips) {
                item.clipCount > 0
            } else {
                true
            }
            val queryMatches = q.isEmpty() ||
                item.word.contains(q, ignoreCase = true) ||
                item.translate.contains(q, ignoreCase = true)
            tabMatches && clipMatches && queryMatches
        }
        if (activeTab == VocabularyStatusTab.LEARNING) {
            base.sortedWith(
                compareByDescending<MobileVocabularyWordItem> { it.clipCount }
                    .thenBy { it.word.lowercase() },
            )
        } else {
            base.sortedWith(
                compareByDescending<MobileVocabularyWordItem> { it.updatedAt }
                    .thenBy { it.word.lowercase() },
            )
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // 统一极简顶栏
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
                        text = "词汇表",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                    )
                }

                IconButton(onClick = { loadWords() }) {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = "刷新词表",
                        tint = colors.muted,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }

            when {
                loading && allWords.isEmpty() -> {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = colors.accent)
                    }
                }

                error != null && allWords.isEmpty() -> {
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
                                onClick = { loadWords() },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = colors.accent,
                                    contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                                ),
                            ) { Text("重试") }
                            OutlinedButton(onClick = onOpenSettings) { Text("检查地址") }
                        }
                    }
                }

                allWords.isEmpty() -> {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(32.dp),
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Book,
                            contentDescription = null,
                            tint = colors.muted.copy(alpha = 0.7f),
                            modifier = Modifier.size(40.dp),
                        )
                        Spacer(modifier = Modifier.height(12.dp))
                        Text(
                            text = "桌面端词表暂无单词",
                            style = MaterialTheme.typography.titleSmall,
                            color = colors.text,
                        )
                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = "在桌面端看视频点词收藏或导入词表后，下拉即可同步到此处",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.muted,
                        )
                    }
                }

                else -> {
                    // 控制栏：学习中 / 已掌握分段切换 + 搜索框 + 仅有片段筛选
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp)
                            .padding(bottom = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(colors.surface)
                                    .padding(4.dp),
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                VocabularyStatusTab.entries.forEach { tab ->
                                    val selected = tab == activeTab
                                    val count = if (tab == VocabularyStatusTab.LEARNING) {
                                        learningCount
                                    } else {
                                        masteredCount
                                    }
                                    Row(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .background(if (selected) colors.accentSoft else Color.Transparent)
                                            .clickable {
                                                activeTab = tab
                                                confirmMasteredWord = null
                                            }
                                            .padding(horizontal = 14.dp, vertical = 7.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Text(
                                            text = "${tab.label} ($count)",
                                            fontSize = 13.sp,
                                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                            color = if (selected) colors.accent else colors.muted,
                                        )
                                    }
                                }
                            }

                            if (activeTab == VocabularyStatusTab.LEARNING) {
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(999.dp))
                                        .background(if (onlyWithClips) colors.accentSoft else colors.surface)
                                        .clickable { onlyWithClips = !onlyWithClips }
                                        .padding(horizontal = 12.dp, vertical = 7.dp),
                                ) {
                                    Text(
                                        text = "仅有片段",
                                        fontSize = 12.sp,
                                        fontWeight = if (onlyWithClips) FontWeight.SemiBold else FontWeight.Medium,
                                        color = if (onlyWithClips) colors.accent else colors.muted,
                                    )
                                }
                            }
                        }

                        OutlinedTextField(
                            value = searchQuery,
                            onValueChange = { searchQuery = it },
                            placeholder = {
                                Text("搜索单词或中文释义", fontSize = 13.sp, color = colors.muted)
                            },
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Rounded.Search,
                                    contentDescription = null,
                                    tint = colors.muted,
                                    modifier = Modifier.size(18.dp),
                                )
                            },
                            trailingIcon = {
                                if (searchQuery.isNotEmpty()) {
                                    IconButton(onClick = { searchQuery = "" }) {
                                        Icon(
                                            imageVector = Icons.Rounded.Close,
                                            contentDescription = "清空",
                                            tint = colors.muted,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    }
                                }
                            },
                            singleLine = true,
                            shape = RoundedCornerShape(14.dp),
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedBorderColor = colors.accent.copy(alpha = 0.55f),
                                unfocusedBorderColor = Color.Transparent,
                                focusedContainerColor = colors.surface,
                                unfocusedContainerColor = colors.surface,
                            ),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }

                    PullToRefreshBox(
                        isRefreshing = refreshing,
                        onRefresh = { loadWords(isPullRefresh = true) },
                        modifier = Modifier.weight(1f),
                    ) {
                        if (visibleWords.isEmpty()) {
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(32.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    text = if (searchQuery.isNotBlank()) {
                                        "没有找到匹配的单词"
                                    } else if (activeTab == VocabularyStatusTab.LEARNING) {
                                        "太棒了，当前没有待学习的单词"
                                    } else {
                                        "还没有标为已掌握的单词"
                                    },
                                    color = colors.muted,
                                )
                            }
                        } else {
                            LazyVerticalGrid(
                                columns = GridCells.Adaptive(minSize = 320.dp),
                                contentPadding = PaddingValues(
                                    start = 20.dp,
                                    end = 20.dp,
                                    top = 4.dp,
                                    bottom = 28.dp,
                                ),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                                modifier = Modifier.fillMaxSize(),
                            ) {
                                items(visibleWords, key = { it.word }) { item ->
                                    VocabularyWordCard(
                                        item = item,
                                        isConfirming = confirmMasteredWord.equals(item.word, ignoreCase = true),
                                        isSubmitting = submittingWord.equals(item.word, ignoreCase = true),
                                        onCardClick = {
                                            if (item.clipCount > 0) {
                                                onOpenWordInWander(item.word)
                                            } else {
                                                openDictionary(item.word)
                                            }
                                        },
                                        onActionClick = { handleMasteredButtonClick(item) },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        SnackbarHost(
            hostState = snackbarHostState,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(horizontal = 20.dp, vertical = 18.dp),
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

@Composable
private fun VocabularyWordCard(
    item: MobileVocabularyWordItem,
    isConfirming: Boolean,
    isSubmitting: Boolean,
    onCardClick: () -> Unit,
    onActionClick: () -> Unit,
) {
    val colors = LocalDashColors.current
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .clickable(onClick = onCardClick),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 14.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = item.word,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (item.clipCount > 0) {
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(colors.accentSoft)
                                .padding(horizontal = 7.dp, vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.PlayArrow,
                                contentDescription = null,
                                tint = colors.accent,
                                modifier = Modifier.size(12.dp),
                            )
                            Text(
                                text = "${item.clipCount}",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.accent,
                            )
                        }
                    }
                }

                Text(
                    text = item.translate.ifBlank { "暂无中文释义 · 点击查词" },
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.muted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            Spacer(modifier = Modifier.width(12.dp))

            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (isConfirming) colors.accentSoft else colors.surfaceElevated)
                    .clickable(enabled = !isSubmitting, onClick = onActionClick)
                    .padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                if (isSubmitting) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(14.dp),
                        strokeWidth = 2.dp,
                        color = colors.accent,
                    )
                } else {
                    Icon(
                        imageVector = if (item.mastered) {
                            Icons.AutoMirrored.Rounded.Undo
                        } else {
                            Icons.Rounded.CheckCircleOutline
                        },
                        contentDescription = null,
                        tint = if (isConfirming) colors.accent else colors.muted,
                        modifier = Modifier.size(15.dp),
                    )
                }
                Text(
                    text = when {
                        item.mastered -> "恢复学习"
                        isConfirming -> "确认?"
                        else -> "已熟悉"
                    },
                    fontSize = 12.sp,
                    fontWeight = if (isConfirming) FontWeight.SemiBold else FontWeight.Medium,
                    color = if (isConfirming) colors.accent else colors.text.copy(alpha = 0.88f),
                )
            }
        }
    }
}
