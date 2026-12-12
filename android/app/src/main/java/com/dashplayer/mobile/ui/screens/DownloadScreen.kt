package com.dashplayer.mobile.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.CheckBox
import androidx.compose.material.icons.rounded.CheckBoxOutlineBlank
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.RadioButtonChecked
import androidx.compose.material.icons.rounded.RadioButtonUnchecked
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Subtitles
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dashplayer.mobile.data.DashPlayerApi
import com.dashplayer.mobile.data.MobileApiException
import com.dashplayer.mobile.data.toFriendlyApiMessage
import com.dashplayer.mobile.data.model.DownloadChoiceReply
import com.dashplayer.mobile.data.model.MobileDownloadChoiceCard
import com.dashplayer.mobile.data.model.MobileDownloadContext
import com.dashplayer.mobile.data.model.MobileDownloadMediaCard
import com.dashplayer.mobile.data.model.MobileDownloadSessionDetail
import com.dashplayer.mobile.data.model.MobileDownloadSessionSummary
import com.dashplayer.mobile.data.model.MobileDownloadTimelineItem
import com.dashplayer.mobile.ui.theme.LocalDashColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * 手机端远程下载聊天页。
 *
 * 与电脑端下载工作台保持一致的对话与卡片交互：粘贴或通过系统分享导入链接后，
 * 由电脑端执行下载并实时回传进度、交互选择卡片和可播放视频卡片。
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DownloadScreen(
    api: DashPlayerApi,
    serverUrl: String,
    initialSharedUrl: String?,
    onConsumeSharedUrl: () -> Unit,
    onOpenDrawer: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenVideo: (watchId: String, autoStartTranscription: Boolean) -> Unit,
) {
    val colors = LocalDashColors.current
    val scope = rememberCoroutineScope()
    val clipboardManager = LocalClipboardManager.current

    var context by remember { mutableStateOf<MobileDownloadContext?>(null) }
    var sessions by remember { mutableStateOf<List<MobileDownloadSessionSummary>>(emptyList()) }
    var activeSessionId by rememberSaveable { mutableStateOf<String?>(null) }
    var activeDetail by remember { mutableStateOf<MobileDownloadSessionDetail?>(null) }

    var urlInput by rememberSaveable { mutableStateOf("") }
    var messageInput by rememberSaveable { mutableStateOf("") }
    var loadingInitial by remember { mutableStateOf(true) }
    var submitting by remember { mutableStateOf(false) }
    var openingItemId by remember { mutableStateOf<String?>(null) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var serverUnsupported by remember { mutableStateOf(false) }

    BackHandler(enabled = activeSessionId != null) {
        activeSessionId = null
        activeDetail = null
        errorMessage = null
    }

    suspend fun refreshOverview() {
        val loadedContext = runCatching { api.getDownloadContext() }.getOrNull()
        if (loadedContext != null) {
            context = loadedContext
        }
        val loadedSessions = runCatching { api.listDownloadSessions() }.getOrNull()
        if (loadedSessions != null) {
            sessions = loadedSessions
        }
    }

    suspend fun loadSessionDetail(sessionId: String) {
        val result = runCatching { api.getDownloadSession(sessionId) }
        result.onSuccess { detail ->
            activeDetail = detail
            errorMessage = null
        }.onFailure { err ->
            errorMessage = err.message ?: "加载下载会话失败"
        }
    }

    fun startNewDownload(targetUrl: String) {
        val cleaned = targetUrl.trim()
        if (cleaned.isEmpty() || submitting) return
        scope.launch {
            submitting = true
            errorMessage = null
            runCatching { api.startDownload(cleaned) }
                .onSuccess { detail ->
                    urlInput = ""
                    activeSessionId = detail.session.sessionId
                    activeDetail = detail
                    refreshOverview()
                }
                .onFailure { err ->
                    errorMessage = err.message ?: "发起下载失败"
                }
            submitting = false
        }
    }

    fun sendFollowUp(
        sessionId: String,
        message: String,
        choiceReply: DownloadChoiceReply? = null,
    ) {
        val cleaned = message.trim()
        if (cleaned.isEmpty() || submitting) return
        scope.launch {
            submitting = true
            errorMessage = null
            runCatching { api.sendDownloadMessage(sessionId, cleaned, choiceReply) }
                .onSuccess {
                    if (choiceReply == null) {
                        messageInput = ""
                    }
                    loadSessionDetail(sessionId)
                    refreshOverview()
                }
                .onFailure { err ->
                    errorMessage = err.message ?: "发送消息失败"
                }
            submitting = false
        }
    }

    fun openMediaCard(sessionId: String, itemId: String, autoStartTranscription: Boolean) {
        if (openingItemId != null) return
        scope.launch {
            openingItemId = itemId
            errorMessage = null
            runCatching { api.openDownloadedVideo(sessionId, itemId) }
                .onSuccess { watchId ->
                    onOpenVideo(watchId, autoStartTranscription)
                }
                .onFailure { err ->
                    errorMessage = err.message ?: "打开视频失败"
                }
            openingItemId = null
        }
    }

    // 初始加载就绪状态与会话列表
    LaunchedEffect(serverUrl) {
        if (serverUrl.isBlank()) {
            loadingInitial = false
            return@LaunchedEffect
        }
        loadingInitial = true
        errorMessage = null
        serverUnsupported = false
        runCatching {
            val ctx = api.getDownloadContext()
            val list = api.listDownloadSessions()
            context = ctx
            sessions = list
        }.onFailure { err ->
            if (err is MobileApiException && err.isUnsupportedEndpoint) {
                serverUnsupported = true
            } else {
                errorMessage = err.toFriendlyApiMessage("远程下载", "无法连接电脑端下载服务")
            }
        }
        loadingInitial = false
    }

    // 接收系统分享进来的链接：自动填入输入框；若链接合法且云端模型就绪则直接发起下载
    LaunchedEffect(initialSharedUrl, loadingInitial, context) {
        if (initialSharedUrl.isNullOrBlank() || loadingInitial) return@LaunchedEffect
        val shared = initialSharedUrl.trim()
        onConsumeSharedUrl()
        activeSessionId = null
        activeDetail = null
        urlInput = shared
        val isHttpUrl = shared.startsWith("http://") || shared.startsWith("https://")
        if (isHttpUrl && context?.aiReady == true && !submitting) {
            startNewDownload(shared)
        }
    }

    // 选中某个会话时拉取详情，运行中按固定间隔轮询更新对话流与进度
    LaunchedEffect(activeSessionId, serverUrl) {
        val sid = activeSessionId
        if (sid == null || serverUrl.isBlank()) {
            activeDetail = null
            return@LaunchedEffect
        }
        loadSessionDetail(sid)
        while (true) {
            val status = activeDetail?.session?.status
            val running = status == "starting" || status == "running"
            if (!running) {
                refreshOverview()
                break
            }
            delay(1300L)
            loadSessionDetail(sid)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .imePadding(),
    ) {
        // 顶部栏
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (activeSessionId != null) {
                IconButton(
                    onClick = {
                        activeSessionId = null
                        activeDetail = null
                        errorMessage = null
                    },
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                        contentDescription = "返回下载列表",
                        tint = colors.text,
                    )
                }
            } else {
                IconButton(onClick = onOpenDrawer) {
                    Icon(
                        imageVector = Icons.Rounded.Menu,
                        contentDescription = "菜单",
                        tint = colors.text,
                    )
                }
            }

            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = activeDetail?.session?.title?.takeIf { it.isNotBlank() } ?: "远程下载",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                val subtitleText = activeDetail?.session?.let { sessionStatusLabel(it.status) }
                    ?: "控制电脑端下载视频"
                Text(
                    text = subtitleText,
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.muted,
                    maxLines = 1,
                )
            }

            if (activeSessionId != null) {
                IconButton(
                    onClick = {
                        activeSessionId = null
                        activeDetail = null
                        errorMessage = null
                    },
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = "新建下载",
                        tint = colors.accent,
                    )
                }
            }
        }

        HorizontalDivider(color = colors.border)

        if (serverUrl.isBlank()) {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center,
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.padding(24.dp),
                ) {
                    Text("请先连接电脑端 DashPlayer", color = colors.text, fontWeight = FontWeight.Medium)
                    Button(onClick = onOpenSettings) {
                        Text("前往设置")
                    }
                }
            }
            return@Column
        }

        if (loadingInitial) {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator(color = colors.accent)
            }
            return@Column
        }

        if (serverUnsupported) {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center,
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.padding(28.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.ErrorOutline,
                        contentDescription = null,
                        tint = colors.accent,
                        modifier = Modifier.size(36.dp),
                    )
                    Text(
                        text = "当前电脑端暂不支持远程下载",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.text,
                    )
                    Text(
                        text = "你连接的可能是较旧版本的桌面端 DashPlayer，请更新电脑端或在设置中切换到新版服务地址。",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.muted,
                    )
                    Button(
                        onClick = onOpenSettings,
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.accent,
                            contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                        ),
                    ) {
                        Text("检查连接设置", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            return@Column
        }

        if (errorMessage != null) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0x22EF4444))
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.ErrorOutline,
                    contentDescription = null,
                    tint = Color(0xFFEF4444),
                    modifier = Modifier.size(18.dp),
                )
                Text(
                    text = errorMessage.orEmpty(),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.text,
                    modifier = Modifier.weight(1f),
                )
            }
        }

        val currentDetail = activeDetail
        if (activeSessionId == null || currentDetail == null) {
            // 新建下载与历史任务概览页
            DownloadLandingView(
                context = context,
                sessions = sessions,
                urlInput = urlInput,
                submitting = submitting,
                onUrlChange = { urlInput = it },
                onPasteClick = {
                    clipboardManager.getText()?.text?.trim()?.let { pasted ->
                        if (pasted.isNotEmpty()) {
                            urlInput = pasted
                        }
                    }
                },
                onStartDownload = { startNewDownload(urlInput) },
                onSelectSession = { sid -> activeSessionId = sid },
                onDeleteSession = { sid ->
                    scope.launch {
                        runCatching { api.deleteDownloadSession(sid) }
                            .onSuccess { refreshOverview() }
                            .onFailure { err -> errorMessage = err.message ?: "删除失败" }
                    }
                },
            )
        } else {
            // 类电脑端下载对话页
            DownloadChatView(
                api = api,
                detail = currentDetail,
                messageInput = messageInput,
                submitting = submitting,
                openingItemId = openingItemId,
                onMessageInputChange = { messageInput = it },
                onSendMessage = {
                    sendFollowUp(currentDetail.session.sessionId, messageInput)
                },
                onSubmitChoice = { choiceId, values, summaryText ->
                    sendFollowUp(
                        sessionId = currentDetail.session.sessionId,
                        message = summaryText,
                        choiceReply = DownloadChoiceReply(choiceId = choiceId, selectedValues = values),
                    )
                },
                onAbort = {
                    scope.launch {
                        runCatching { api.abortDownloadSession(currentDetail.session.sessionId) }
                            .onSuccess { loadSessionDetail(currentDetail.session.sessionId) }
                            .onFailure { err -> errorMessage = err.message ?: "中止失败" }
                    }
                },
                onOpenVideo = { itemId, startTranscription ->
                    openMediaCard(currentDetail.session.sessionId, itemId, startTranscription)
                },
            )
        }
    }
}

/**
 * 下载入口与最近下载任务概览。
 */
@Composable
private fun DownloadLandingView(
    context: MobileDownloadContext?,
    sessions: List<MobileDownloadSessionSummary>,
    urlInput: String,
    submitting: Boolean,
    onUrlChange: (String) -> Unit,
    onPasteClick: () -> Unit,
    onStartDownload: () -> Unit,
    onSelectSession: (String) -> Unit,
    onDeleteSession: (String) -> Unit,
) {
    val colors = LocalDashColors.current
    val aiReady = context?.aiReady ?: true

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (!aiReady) {
            item {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = Color(0x1FF59E0B),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, Color(0x55F59E0B), RoundedCornerShape(14.dp)),
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(
                            text = "电脑端下载助手尚未就绪",
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.SemiBold,
                            color = Color(0xFFF59E0B),
                        )
                        Text(
                            text = context?.aiIssue ?: "请先在电脑端 DashPlayer 设置云端模型凭据",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.text,
                        )
                    }
                }
            }
        }

        item {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = colors.surface,
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, colors.border, RoundedCornerShape(18.dp)),
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Download,
                            contentDescription = null,
                            tint = colors.accent,
                            modifier = Modifier.size(20.dp),
                        )
                        Text(
                            text = "发送链接到电脑下载",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.text,
                        )
                    }

                    Text(
                        text = "支持粘贴视频链接，也可以在其他 App 中点「分享 → DashPlayer」直接发送到电脑。",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.muted,
                    )

                    OutlinedTextField(
                        value = urlInput,
                        onValueChange = onUrlChange,
                        modifier = Modifier.fillMaxWidth(),
                        placeholder = {
                            Text("粘贴视频链接（如 YouTube / B站 等）", color = colors.muted)
                        },
                        singleLine = false,
                        maxLines = 3,
                        trailingIcon = {
                            IconButton(onClick = onPasteClick) {
                                Icon(
                                    imageVector = Icons.Rounded.ContentPaste,
                                    contentDescription = "粘贴链接",
                                    tint = colors.muted,
                                )
                            }
                        },
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = {
                            if (aiReady && urlInput.isNotBlank()) onStartDownload()
                        }),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = colors.accent,
                            unfocusedBorderColor = colors.border,
                            focusedTextColor = colors.text,
                            unfocusedTextColor = colors.text,
                        ),
                        shape = RoundedCornerShape(14.dp),
                    )

                    Button(
                        onClick = onStartDownload,
                        enabled = aiReady && urlInput.isNotBlank() && !submitting,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.accent,
                            contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                        ),
                    ) {
                        if (submitting) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = if (colors.isDark) Color(0xFF141103) else Color.White,
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("正在启动下载...", fontWeight = FontWeight.SemiBold)
                        } else {
                            Icon(
                                imageVector = Icons.Rounded.Download,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp),
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("开始在电脑端下载", fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }

        if (sessions.isNotEmpty()) {
            item {
                Text(
                    text = "最近下载任务",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.muted,
                    modifier = Modifier.padding(top = 4.dp, start = 4.dp),
                )
            }

            items(sessions, key = { it.sessionId }) { session ->
                SessionSummaryRow(
                    session = session,
                    selected = false,
                    onClick = { onSelectSession(session.sessionId) },
                    onDelete = { onDeleteSession(session.sessionId) },
                )
            }
        }
    }
}

/**
 * 类电脑端的下载对话时间线与底部追问输入区。
 */
@Composable
private fun DownloadChatView(
    api: DashPlayerApi,
    detail: MobileDownloadSessionDetail,
    messageInput: String,
    submitting: Boolean,
    openingItemId: String?,
    onMessageInputChange: (String) -> Unit,
    onSendMessage: () -> Unit,
    onSubmitChoice: (choiceId: String, values: List<String>, summaryText: String) -> Unit,
    onAbort: () -> Unit,
    onOpenVideo: (itemId: String, autoStartTranscription: Boolean) -> Unit,
) {
    val colors = LocalDashColors.current
    val listState = rememberLazyListState()
    val isRunning = detail.session.status == "starting" || detail.session.status == "running"
    val renderBlocks = remember(detail.items, isRunning) {
        buildDownloadRenderBlocks(detail.items, isRunning)
    }

    // 新消息到来时自动滚到底部
    LaunchedEffect(renderBlocks.size, detail.items.lastOrNull()?.text?.length) {
        if (renderBlocks.isNotEmpty()) {
            listState.animateScrollToItem(renderBlocks.lastIndex)
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        // 顶部实时进度条
        val progress = detail.session.progress
        if (isRunning || progress != null) {
            Surface(
                color = colors.surface,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.weight(1f),
                        ) {
                            if (isRunning) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(14.dp),
                                    strokeWidth = 2.dp,
                                    color = colors.accent,
                                )
                            }
                            Text(
                                text = phaseLabel(progress?.phase, detail.session.status),
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.text,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        if (progress?.percent != null) {
                            Text(
                                text = "${progress.percent.toInt()}%",
                                style = MaterialTheme.typography.labelMedium,
                                color = colors.accent,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                        if (isRunning) {
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "中止",
                                style = MaterialTheme.typography.labelMedium,
                                color = Color(0xFFEF4444),
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable(onClick = onAbort)
                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                        }
                    }

                    if (isRunning) {
                        val pct = progress?.percent
                        if (pct != null) {
                            LinearProgressIndicator(
                                progress = { (pct / 100.0).toFloat().coerceIn(0f, 1f) },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(4.dp)
                                    .clip(CircleShape),
                                color = colors.accent,
                                trackColor = colors.border,
                            )
                        } else {
                            LinearProgressIndicator(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(4.dp)
                                    .clip(CircleShape),
                                color = colors.accent,
                                trackColor = colors.border,
                            )
                        }
                    }

                    if (!progress?.detail.isNullOrBlank()) {
                        Text(
                            text = progress?.detail.orEmpty(),
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.muted,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
            HorizontalDivider(color = colors.border)
        }

        // 对话消息流（与桌面端 DownloadPage 保持一致：系统提示词与连续工具调用默认折叠）
        LazyColumn(
            state = listState,
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            items(renderBlocks.size, key = { idx -> renderBlocks[idx].key }) { idx ->
                val block = renderBlocks[idx]
                val isLastBlock = idx == renderBlocks.lastIndex
                when (block) {
                    is DownloadRenderBlock.ToolGroup -> {
                        ToolActivityGroupView(
                            tools = block.tools,
                            activeStageLabel = detail.session.progress?.phase?.let {
                                phaseLabel(it, detail.session.status)
                            },
                            isLastBlock = isLastBlock,
                            sessionRunning = isRunning,
                            sessionFailed = detail.session.status == "error",
                        )
                    }

                    is DownloadRenderBlock.SingleItem -> {
                        DownloadTimelineItemView(
                            api = api,
                            item = block.item,
                            submitting = submitting,
                            openingItemId = openingItemId,
                            onSubmitChoice = onSubmitChoice,
                            onOpenVideo = onOpenVideo,
                        )
                    }
                }
            }
        }

        HorizontalDivider(color = colors.border)

        // 底部对话输入栏
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(colors.surface)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = messageInput,
                onValueChange = onMessageInputChange,
                modifier = Modifier.weight(1f),
                placeholder = {
                    Text(
                        text = if (isRunning) "下载助手执行中..." else "输入补充要求（如指定画质、仅音频等）",
                        color = colors.muted,
                        fontSize = 14.sp,
                    )
                },
                maxLines = 3,
                enabled = !isRunning && !submitting,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = {
                    if (!isRunning && messageInput.isNotBlank()) onSendMessage()
                }),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedTextColor = colors.text,
                    unfocusedTextColor = colors.text,
                ),
                shape = RoundedCornerShape(14.dp),
            )

            if (isRunning) {
                IconButton(
                    onClick = onAbort,
                    modifier = Modifier
                        .size(46.dp)
                        .clip(CircleShape)
                        .background(Color(0x22EF4444)),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Stop,
                        contentDescription = "中止下载",
                        tint = Color(0xFFEF4444),
                    )
                }
            } else {
                IconButton(
                    onClick = onSendMessage,
                    enabled = messageInput.isNotBlank() && !submitting,
                    modifier = Modifier
                        .size(46.dp)
                        .clip(CircleShape)
                        .background(
                            if (messageInput.isNotBlank() && !submitting) colors.accent else colors.surfaceElevated,
                        ),
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.Send,
                        contentDescription = "发送",
                        tint = if (messageInput.isNotBlank() && !submitting) {
                            if (colors.isDark) Color(0xFF141103) else Color.White
                        } else {
                            colors.muted
                        },
                    )
                }
            }
        }
    }
}

/**
 * 对话流渲染块：将连续工具调用折叠为单一执行步骤组，过滤空助手占位与过时下载卡片。
 */
private sealed interface DownloadRenderBlock {
    val key: String

    data class SingleItem(
        override val key: String,
        val item: MobileDownloadTimelineItem,
    ) : DownloadRenderBlock

    data class ToolGroup(
        override val key: String,
        val tools: List<MobileDownloadTimelineItem>,
    ) : DownloadRenderBlock
}

/**
 * 与桌面端 `DownloadPage.tsx` 保持一致的时间线整理逻辑。
 */
private fun buildDownloadRenderBlocks(
    items: List<MobileDownloadTimelineItem>,
    isRunning: Boolean,
): List<DownloadRenderBlock> {
    val blocks = mutableListOf<DownloadRenderBlock>()
    val pendingTools = mutableListOf<MobileDownloadTimelineItem>()

    fun flushTools() {
        if (pendingTools.isEmpty()) return
        blocks += DownloadRenderBlock.ToolGroup(
            key = "tg-${pendingTools.first().id}",
            tools = pendingTools.toList(),
        )
        pendingTools.clear()
    }

    for (item in items) {
        if (item.kind == "tool") {
            pendingTools += item
            continue
        }
        // 跳过仅含空白或仅思考过程的空助手占位
        if (item.kind == "assistant" && item.text.isBlank()) {
            continue
        }
        // 非运行态下不再展示过时的 downloading 占位卡片
        if (item.kind == "media_card" && !isRunning) {
            val state = item.card?.get("state")?.toString()?.trim('"')
            if (state == "downloading") continue
        }
        flushTools()
        blocks += DownloadRenderBlock.SingleItem(key = item.id, item = item)
    }
    flushTools()
    return blocks
}

/**
 * 折叠展示连续工具调用步骤组（默认折叠，用户点击可展开查看详细命令输出）。
 */
@Composable
private fun ToolActivityGroupView(
    tools: List<MobileDownloadTimelineItem>,
    activeStageLabel: String?,
    isLastBlock: Boolean,
    sessionRunning: Boolean,
    sessionFailed: Boolean,
) {
    val colors = LocalDashColors.current
    var expanded by remember(tools.firstOrNull()?.id) { mutableStateOf(false) }
    val hasRunning = tools.any { it.status == "running" } || (isLastBlock && sessionRunning)
    val hasError = tools.any { it.status == "error" } || (isLastBlock && sessionFailed)

    val title = when {
        hasRunning -> activeStageLabel?.let { "$it..." } ?: "正在执行（${tools.size} 步）..."
        hasError -> "执行失败（${tools.size} 步）"
        else -> "已完成 ${tools.size} 个执行步骤"
    }

    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .clip(RoundedCornerShape(10.dp))
                .clickable { expanded = !expanded }
                .padding(horizontal = 6.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (hasRunning) {
                CircularProgressIndicator(
                    modifier = Modifier.size(13.dp),
                    strokeWidth = 2.dp,
                    color = colors.accent,
                )
            } else {
                Icon(
                    imageVector = if (hasError) Icons.Rounded.ErrorOutline else Icons.Rounded.CheckCircle,
                    contentDescription = null,
                    tint = if (hasError) Color(0xFFEF4444) else Color(0xFF22C55E),
                    modifier = Modifier.size(15.dp),
                )
            }
            Text(
                text = title,
                style = MaterialTheme.typography.labelMedium,
                color = colors.muted,
            )
            Icon(
                imageVector = if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                contentDescription = null,
                tint = colors.muted,
                modifier = Modifier.size(16.dp),
            )
        }

        AnimatedVisibility(visible = expanded) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 4.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                tools.forEach { tool ->
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = colors.surfaceElevated,
                        modifier = Modifier
                            .fillMaxWidth()
                            .border(1.dp, colors.border, RoundedCornerShape(10.dp)),
                    ) {
                        Column(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Icon(
                                    imageVector = when (tool.status) {
                                        "success" -> Icons.Rounded.CheckCircle
                                        "error" -> Icons.Rounded.ErrorOutline
                                        else -> Icons.Rounded.Build
                                    },
                                    contentDescription = null,
                                    tint = when (tool.status) {
                                        "success" -> Color(0xFF22C55E)
                                        "error" -> Color(0xFFEF4444)
                                        else -> colors.accent
                                    },
                                    modifier = Modifier.size(13.dp),
                                )
                                Text(
                                    text = tool.toolName,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.text,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            if (tool.output.isNotBlank()) {
                                Text(
                                    text = tool.output.takeLast(800),
                                    style = MaterialTheme.typography.bodySmall.copy(
                                        fontFamily = FontFamily.Monospace,
                                        fontSize = 11.sp,
                                    ),
                                    color = colors.muted,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * 单条下载对话时间线渲染器（对齐桌面端官方清爽风格）。
 */
@Composable
private fun DownloadTimelineItemView(
    api: DashPlayerApi,
    item: MobileDownloadTimelineItem,
    submitting: Boolean,
    openingItemId: String?,
    onSubmitChoice: (choiceId: String, values: List<String>, summaryText: String) -> Unit,
    onOpenVideo: (itemId: String, autoStartTranscription: Boolean) -> Unit,
) {
    val colors = LocalDashColors.current
    when {
        item.kind == "system" || (item.kind == "user" && item.isInitialPrompt) -> {
            if (item.text.isBlank()) return
            var expanded by remember(item.id) { mutableStateOf(false) }
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { expanded = !expanded }
                        .padding(horizontal = 6.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                        contentDescription = null,
                        tint = colors.muted,
                        modifier = Modifier.size(15.dp),
                    )
                    Text(
                        text = "系统提示词",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.muted,
                    )
                }
                AnimatedVisibility(visible = expanded) {
                    Text(
                        text = item.text,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.muted,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 4.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(colors.surfaceElevated)
                            .border(1.dp, colors.border, RoundedCornerShape(10.dp))
                            .padding(10.dp),
                    )
                }
            }
        }

        item.kind == "user" -> {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
            ) {
                Surface(
                    shape = RoundedCornerShape(18.dp, 18.dp, 4.dp, 18.dp),
                    color = colors.accent,
                ) {
                    Text(
                        text = item.text,
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (colors.isDark) Color(0xFF141103) else Color.White,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    )
                }
            }
        }

        item.kind == "assistant" -> {
            if (item.text.isBlank()) return
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 2.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = item.text.trim(),
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.text,
                    lineHeight = 23.sp,
                )
                if (item.streaming) {
                    Text(
                        text = "正在回复...",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.accent,
                    )
                }
            }
        }

        item.kind == "choice_card" -> {
            val card = remember(item.card) { api.parseChoiceCard(item.card) }
            if (card != null) {
                DownloadChoiceCardView(
                    card = card,
                    submitting = submitting,
                    onSubmit = onSubmitChoice,
                )
            }
        }

        item.kind == "media_card" -> {
            val card = remember(item.card) { api.parseMediaCard(item.card) }
            if (card != null) {
                DownloadMediaCardView(
                    card = card,
                    opening = openingItemId == item.id,
                    onWatchClick = { onOpenVideo(item.id, false) },
                    onTranscribeClick = { onOpenVideo(item.id, true) },
                )
            }
        }

        item.kind == "stderr" -> {
            if (item.text.isBlank()) return
            var expanded by remember(item.id) { mutableStateOf(false) }
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { expanded = !expanded }
                        .padding(horizontal = 6.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.ErrorOutline,
                        contentDescription = null,
                        tint = Color(0xFFF59E0B),
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        text = "诊断输出",
                        style = MaterialTheme.typography.labelSmall,
                        color = Color(0xFFF59E0B),
                    )
                    Icon(
                        imageVector = if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                        contentDescription = null,
                        tint = colors.muted,
                        modifier = Modifier.size(15.dp),
                    )
                }
                AnimatedVisibility(visible = expanded) {
                    Text(
                        text = item.text,
                        style = MaterialTheme.typography.bodySmall.copy(
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp,
                        ),
                        color = Color(0xFFF59E0B),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 4.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(Color(0x18F59E0B))
                            .padding(10.dp),
                    )
                }
            }
        }
    }
}

/**
 * 交互选择卡片（单选 / 多选），提交后进入只读已选态。
 */
@Composable
private fun DownloadChoiceCardView(
    card: MobileDownloadChoiceCard,
    submitting: Boolean,
    onSubmit: (choiceId: String, values: List<String>, summaryText: String) -> Unit,
) {
    val colors = LocalDashColors.current
    val answered = !card.selectedValues.isNullOrEmpty()
    val isMulti = card.selectionMode == "multiple"
    val selected = remember(card.choiceId, card.selectedValues) {
        mutableStateListOf<String>().apply {
            card.selectedValues?.let { addAll(it) }
        }
    }

    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, colors.accent.copy(alpha = 0.45f), RoundedCornerShape(16.dp)),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                text = card.question,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = colors.text,
            )
            if (!card.description.isNullOrBlank()) {
                Text(
                    text = card.description,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.muted,
                )
            }

            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                card.options.forEach { option ->
                    val isChecked = selected.contains(option.value)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(if (isChecked) colors.accentSoft else colors.bg)
                            .border(
                                1.dp,
                                if (isChecked) colors.accent else colors.border,
                                RoundedCornerShape(12.dp),
                            )
                            .clickable(enabled = !answered && !submitting) {
                                if (isMulti) {
                                    if (isChecked) selected.remove(option.value) else selected.add(option.value)
                                } else {
                                    selected.clear()
                                    selected.add(option.value)
                                }
                            }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(
                            imageVector = when {
                                isMulti && isChecked -> Icons.Rounded.CheckBox
                                isMulti -> Icons.Rounded.CheckBoxOutlineBlank
                                isChecked -> Icons.Rounded.RadioButtonChecked
                                else -> Icons.Rounded.RadioButtonUnchecked
                            },
                            contentDescription = null,
                            tint = if (isChecked) colors.accent else colors.muted,
                            modifier = Modifier.size(20.dp),
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = option.label,
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = if (isChecked) FontWeight.SemiBold else FontWeight.Normal,
                                color = colors.text,
                            )
                            if (!option.description.isNullOrBlank()) {
                                Text(
                                    text = option.description,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.muted,
                                )
                            }
                        }
                    }
                }
            }

            if (answered) {
                Text(
                    text = "已提交选择",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.muted,
                )
            } else {
                Button(
                    onClick = {
                        val chosenLabels = card.options
                            .filter { selected.contains(it.value) }
                            .joinToString("、") { it.label }
                        onSubmit(card.choiceId, selected.toList(), "我选择：$chosenLabels")
                    },
                    enabled = selected.isNotEmpty() && !submitting,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accent,
                        contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                    ),
                ) {
                    Text(
                        text = card.confirmLabel?.takeIf { it.isNotBlank() } ?: "确认选择",
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

/**
 * 下载中 / 下载完成媒体卡片，支持一键进入播放页或直接触发字幕生成。
 */
@Composable
private fun DownloadMediaCardView(
    card: MobileDownloadMediaCard,
    opening: Boolean,
    onWatchClick: () -> Unit,
    onTranscribeClick: () -> Unit,
) {
    val colors = LocalDashColors.current
    val isReady = card.state == "ready"

    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        modifier = Modifier
            .fillMaxWidth()
            .border(
                1.dp,
                if (isReady) Color(0x5522C55E) else colors.border,
                RoundedCornerShape(16.dp),
            ),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    imageVector = if (isReady) Icons.Rounded.CheckCircle else Icons.Rounded.Download,
                    contentDescription = null,
                    tint = if (isReady) Color(0xFF22C55E) else colors.accent,
                    modifier = Modifier.size(20.dp),
                )
                Text(
                    text = card.title.ifBlank { "视频文件" },
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.text,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
            }

            val metaParts = buildList {
                card.resolution?.takeIf { it.isNotBlank() }?.let { add(it) }
                card.durationText?.takeIf { it.isNotBlank() }?.let { add(it) }
                if (isReady) {
                    add(if (card.hasSubtitle) "已带字幕" else "暂无字幕")
                }
            }
            if (metaParts.isNotEmpty()) {
                Text(
                    text = metaParts.joinToString(" · "),
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.muted,
                )
            }

            if (!isReady) {
                val pct = card.percent
                if (pct != null) {
                    LinearProgressIndicator(
                        progress = { (pct / 100.0).toFloat().coerceIn(0f, 1f) },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(5.dp)
                            .clip(CircleShape),
                        color = colors.accent,
                        trackColor = colors.border,
                    )
                } else {
                    LinearProgressIndicator(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(5.dp)
                            .clip(CircleShape),
                        color = colors.accent,
                        trackColor = colors.border,
                    )
                }
                if (!card.detail.isNullOrBlank()) {
                    Text(
                        text = card.detail,
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.muted,
                    )
                }
            } else if (card.hasVideo) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Button(
                        onClick = onWatchClick,
                        enabled = !opening,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.accent,
                            contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                        ),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.PlayArrow,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("立即观看", fontWeight = FontWeight.SemiBold)
                    }

                    OutlinedButton(
                        onClick = onTranscribeClick,
                        enabled = !opening,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Subtitles,
                            contentDescription = null,
                            modifier = Modifier.size(17.dp),
                            tint = colors.text,
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("生成字幕", color = colors.text)
                    }
                }
            }
        }
    }
}

/**
 * 历史下载会话摘要条目。
 */
@Composable
private fun SessionSummaryRow(
    session: MobileDownloadSessionSummary,
    selected: Boolean,
    onClick: () -> Unit,
    onDelete: () -> Unit,
) {
    val colors = LocalDashColors.current
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = if (selected) colors.accentSoft else colors.surface,
        modifier = Modifier
            .fillMaxWidth()
            .border(
                1.dp,
                if (selected) colors.accent.copy(alpha = 0.5f) else colors.border,
                RoundedCornerShape(14.dp),
            )
            .clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = session.title?.takeIf { it.isNotBlank() } ?: session.url,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = sessionStatusLabel(session.status),
                        style = MaterialTheme.typography.labelSmall,
                        color = when (session.status) {
                            "running", "starting" -> colors.accent
                            "error" -> Color(0xFFEF4444)
                            else -> colors.muted
                        },
                    )
                    val pct = session.progress?.percent
                    if (pct != null && (session.status == "running" || session.status == "starting")) {
                        Text(
                            text = "${pct.toInt()}%",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.accent,
                        )
                    }
                }
            }

            IconButton(
                onClick = onDelete,
                modifier = Modifier.size(34.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.DeleteOutline,
                    contentDescription = "删除会话",
                    tint = colors.muted,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }
}

private fun sessionStatusLabel(status: String): String = when (status) {
    "starting" -> "正在启动"
    "running" -> "下载处理中"
    "idle" -> "已完成 / 待继续"
    "aborted" -> "已中止"
    "error" -> "发生错误"
    "closed" -> "已关闭"
    else -> status
}

private fun phaseLabel(phase: String?, status: String): String = when (phase) {
    "checking_env" -> "检查下载环境"
    "analyzing" -> "解析视频信息"
    "downloading" -> "正在下载媒体"
    "postprocessing" -> "正在封装处理"
    "completed" -> "下载完成"
    "error" -> "下载出错"
    else -> sessionStatusLabel(status)
}
