package com.dashplayer.mobile

import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color as AndroidColor
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.FormatListBulleted
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.LightMode
import androidx.compose.material.icons.rounded.PlayCircle
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.Badge
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.dashplayer.mobile.data.AppPreferences
import com.dashplayer.mobile.data.VersionStatus
import com.dashplayer.mobile.data.checkVersion
import com.dashplayer.mobile.ui.components.SafeAreaPadding
import com.dashplayer.mobile.ui.components.rememberSafeSystemAndCutoutPadding
import com.dashplayer.mobile.ui.screens.DownloadScreen
import com.dashplayer.mobile.ui.screens.RecentScreen
import com.dashplayer.mobile.ui.screens.SettingsScreen
import com.dashplayer.mobile.ui.screens.VocabularyListScreen
import com.dashplayer.mobile.ui.screens.VocabularyWanderScreen
import com.dashplayer.mobile.ui.screens.WatchScreen
import com.dashplayer.mobile.ui.theme.DashPlayerMobileTheme
import com.dashplayer.mobile.ui.theme.LocalDashColors
import kotlinx.coroutines.launch

private enum class MainTab(val label: String, val icon: ImageVector) {
    RECENT("最近学习", Icons.Rounded.PlayCircle),
    DOWNLOAD("下载视频", Icons.Rounded.Download),
    WANDER("词汇漫游", Icons.Rounded.Shuffle),
    VOCABULARY("词汇表", Icons.AutoMirrored.Rounded.FormatListBulleted),
    SETTINGS("连接与设置", Icons.Rounded.Settings),
}

/**
 * 从系统分享 Intent 中提取链接文本。
 *
 * 常见视频平台分享文案会包含标题与网址，优先提取第一条 HTTP(S) 链接；
 * 未匹配到链接时返回去首尾空白后的原文，便于用户手动调整。
 */
private fun extractSharedText(intent: Intent?): String? {
    if (intent?.action != Intent.ACTION_SEND) return null
    val raw = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim() ?: return null
    if (raw.isEmpty()) return null
    val urlMatch = Regex("""https?://[^\s<>"]+""").find(raw)
    return urlMatch?.value?.trimEnd(')', ']', '}', '，', '。', '！', '？', ',', '.') ?: raw
}

/**
 * DashPlayer Android 客户端主入口 Activity。
 */
class MainActivity : ComponentActivity() {
    private val pendingSharedUrlState = mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        extractSharedText(intent)?.let { shared ->
            pendingSharedUrlState.value = shared
        }
        val defaultDarkStyle = SystemBarStyle.dark(AndroidColor.rgb(11, 11, 11))
        enableEdgeToEdge(
            statusBarStyle = defaultDarkStyle,
            navigationBarStyle = defaultDarkStyle,
        )

        val app = application as DashPlayerApp
        setContent {
            // 初始为 null，避免 DataStore 未读取完毕前闪烁到设置页
            val prefsState by app.settingsRepository.preferencesFlow.collectAsState(initial = null)
            val prefs = prefsState
            val pendingSharedUrl by pendingSharedUrlState

            LaunchedEffect(prefs?.serverUrl) {
                if (prefs != null) {
                    app.api.updateBaseUrl(prefs.serverUrl)
                }
            }

            DashPlayerMobileTheme(darkTheme = prefs?.darkTheme ?: true) {
                if (prefs == null) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(LocalDashColors.current.bg),
                    )
                } else {
                    DashPlayerRoot(
                        app = app,
                        prefs = prefs,
                        pendingSharedUrl = pendingSharedUrl,
                        onConsumeSharedUrl = { pendingSharedUrlState.value = null },
                        onUpdateSystemBars = { forceDarkStatusBar ->
                            val isDark = prefs.darkTheme
                            val statusStyle = if (forceDarkStatusBar || isDark) {
                                SystemBarStyle.dark(
                                    if (forceDarkStatusBar) AndroidColor.BLACK else AndroidColor.rgb(11, 11, 11),
                                )
                            } else {
                                SystemBarStyle.light(
                                    AndroidColor.rgb(245, 244, 240),
                                    AndroidColor.rgb(245, 244, 240),
                                )
                            }
                            val navStyle = if (isDark) {
                                SystemBarStyle.dark(AndroidColor.rgb(11, 11, 11))
                            } else {
                                SystemBarStyle.light(
                                    AndroidColor.rgb(245, 244, 240),
                                    AndroidColor.rgb(245, 244, 240),
                                )
                            }
                            enableEdgeToEdge(statusBarStyle = statusStyle, navigationBarStyle = navStyle)
                        },
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractSharedText(intent)?.let { shared ->
            pendingSharedUrlState.value = shared
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // 横竖屏旋转后主动触发根视图重新分发挖孔与系统栏 insets
        window.decorView.requestApplyInsets()
    }
}

/** 管理页面导航和当前地址的版本检查，回到前台或重新连接时刷新。 */
@Composable
private fun DashPlayerRoot(
    app: DashPlayerApp,
    prefs: AppPreferences,
    pendingSharedUrl: String?,
    onConsumeSharedUrl: () -> Unit,
    onUpdateSystemBars: (forceDarkStatusBar: Boolean) -> Unit,
) {
    val colors = LocalDashColors.current
    val scope = rememberCoroutineScope()
    val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)

    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var reconnect by remember { mutableStateOf(0) }
    var version by remember(prefs.serverUrl) {
        mutableStateOf(VersionStatus(if (prefs.serverUrl.isBlank()) "未连接" else "查询中", ""))
    }
    LaunchedEffect(lifecycle, prefs.serverUrl, reconnect) {
        if (prefs.serverUrl.isBlank()) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            version = app.api.checkVersion(prefs.serverUrl)
        }
    }

    var activeVideoId by rememberSaveable { mutableStateOf<String?>(null) }
    var autoStartTranscription by rememberSaveable { mutableStateOf(false) }
    var currentTab by rememberSaveable {
        mutableStateOf(if (prefs.serverUrl.isBlank()) MainTab.SETTINGS else MainTab.RECENT)
    }
    var pendingWanderWord by rememberSaveable { mutableStateOf<String?>(null) }
    var recentRefreshTrigger by remember { mutableIntStateOf(0) }

    // 收到系统分享的链接时，若已配置桌面端地址则自动切到下载页
    LaunchedEffect(pendingSharedUrl, prefs.serverUrl) {
        if (!pendingSharedUrl.isNullOrBlank() && prefs.serverUrl.isNotBlank()) {
            activeVideoId = null
            autoStartTranscription = false
            currentTab = MainTab.DOWNLOAD
            if (drawerState.isOpen) {
                drawerState.close()
            }
        }
    }

    // 正常播放页顶部始终保持黑色状态栏样式（白色图标），退出播放页后恢复跟随主题
    LaunchedEffect(activeVideoId != null, prefs.darkTheme) {
        onUpdateSystemBars(activeVideoId != null)
    }

    val openDrawer: () -> Unit = {
        scope.launch { drawerState.open() }
    }

    val exitWatchScreen: () -> Unit = {
        activeVideoId = null
        autoStartTranscription = false
        recentRefreshTrigger += 1
    }

    // 统一系统返回键行为：先关抽屉 -> 再退播放页 -> 再回最近页
    BackHandler(
        enabled = drawerState.isOpen ||
            activeVideoId != null ||
            (currentTab != MainTab.RECENT && prefs.serverUrl.isNotBlank()),
    ) {
        when {
            drawerState.isOpen -> scope.launch { drawerState.close() }
            activeVideoId != null -> exitWatchScreen()
            else -> currentTab = MainTab.RECENT
        }
    }

    val safeArea = rememberSafeSystemAndCutoutPadding()

    ModalNavigationDrawer(
        drawerState = drawerState,
        gesturesEnabled = activeVideoId == null,
        drawerContent = {
            DashDrawerContent(
                showVersionBadge = version.showBadge,
                currentTab = currentTab,
                serverUrl = prefs.serverUrl,
                darkTheme = prefs.darkTheme,
                safeArea = safeArea,
                onSelectTab = { tab ->
                    currentTab = tab
                    scope.launch { drawerState.close() }
                },
                onToggleDarkTheme = {
                    scope.launch { app.settingsRepository.setDarkTheme(!prefs.darkTheme) }
                },
            )
        },
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(colors.bg)
                .then(
                    if (activeVideoId == null) {
                        // 直接应用基于硬件挖孔与系统栏取并集的显式边距，确保横屏彻底避开挖孔
                        Modifier.padding(
                            start = safeArea.start,
                            top = safeArea.top,
                            end = safeArea.end,
                            bottom = safeArea.bottom,
                        )
                    } else {
                        Modifier
                    },
                ),
        ) {
            if (activeVideoId != null) {
                WatchScreen(
                    videoId = activeVideoId!!,
                    api = app.api,
                    settingsRepository = app.settingsRepository,
                    applicationScope = app.applicationScope,
                    autoStartTranscription = autoStartTranscription,
                    onConsumeAutoStartTranscription = { autoStartTranscription = false },
                    onBack = exitWatchScreen,
                )
            } else {
                when (currentTab) {
                    MainTab.RECENT -> RecentScreen(
                        api = app.api,
                        serverUrl = prefs.serverUrl,
                        darkTheme = prefs.darkTheme,
                        refreshTrigger = recentRefreshTrigger,
                        onOpenDrawer = openDrawer,
                        onToggleTheme = {
                            scope.launch { app.settingsRepository.setDarkTheme(!prefs.darkTheme) }
                        },
                        onOpenVideo = { id ->
                            autoStartTranscription = false
                            activeVideoId = id
                        },
                        onOpenSettings = { currentTab = MainTab.SETTINGS },
                    )

                    MainTab.DOWNLOAD -> DownloadScreen(
                        api = app.api,
                        serverUrl = prefs.serverUrl,
                        initialSharedUrl = pendingSharedUrl,
                        onConsumeSharedUrl = onConsumeSharedUrl,
                        onOpenDrawer = openDrawer,
                        onOpenSettings = { currentTab = MainTab.SETTINGS },
                        onOpenVideo = { watchId, startTranscription ->
                            // 从下载页进入播放页后，返回时固定回到播放列表（最近学习）
                            currentTab = MainTab.RECENT
                            autoStartTranscription = startTranscription
                            activeVideoId = watchId
                        },
                    )

                    MainTab.WANDER -> VocabularyWanderScreen(
                        api = app.api,
                        serverUrl = prefs.serverUrl,
                        initialWord = pendingWanderWord,
                        onConsumeInitialWord = { pendingWanderWord = null },
                        onOpenDrawer = openDrawer,
                        onOpenSettings = { currentTab = MainTab.SETTINGS },
                    )

                    MainTab.VOCABULARY -> VocabularyListScreen(
                        api = app.api,
                        serverUrl = prefs.serverUrl,
                        onOpenDrawer = openDrawer,
                        onOpenWordInWander = { word ->
                            pendingWanderWord = word
                            currentTab = MainTab.WANDER
                        },
                        onOpenSettings = { currentTab = MainTab.SETTINGS },
                    )

                    MainTab.SETTINGS -> SettingsScreen(
                        api = app.api,
                        prefs = prefs,
                        settingsRepository = app.settingsRepository,
                        onOpenDrawer = openDrawer,
                        version = version,
                        onConnected = {
                            reconnect++
                            currentTab = MainTab.RECENT
                        },
                    )
                }
            }
        }
    }
}

/**
 * 需要核对版本时在设置入口标红。折叠侧边抽屉菜单内容：展示品牌与连接状态、主页面切换项和快捷外观开关，显式避开横屏挖孔边距。
 */
@Composable
private fun DashDrawerContent(
    showVersionBadge: Boolean,
    currentTab: MainTab,
    serverUrl: String,
    darkTheme: Boolean,
    safeArea: SafeAreaPadding,
    onSelectTab: (MainTab) -> Unit,
    onToggleDarkTheme: () -> Unit,
) {
    val colors = LocalDashColors.current
    val hasServer = serverUrl.isNotBlank()
    val hostText = remember(serverUrl) {
        serverUrl.removePrefix("http://").removePrefix("https://").trimEnd('/')
    }

    ModalDrawerSheet(
        modifier = Modifier.width(280.dp + safeArea.start),
        drawerContainerColor = colors.surface,
        drawerContentColor = colors.text,
        windowInsets = WindowInsets(0, 0, 0, 0),
    ) {
        Column(
            modifier = Modifier
                .fillMaxHeight()
                .padding(
                    start = safeArea.start + 16.dp,
                    top = safeArea.top + 20.dp,
                    end = 16.dp,
                    bottom = safeArea.bottom + 20.dp,
                ),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            Column {
                // 抽屉品牌头部
                Column(modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp)) {
                    Text(
                        text = "DashPlayer",
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                        letterSpacing = (-0.5).sp,
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(7.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(
                                    if (hasServer) Color(0xFF34C759) else colors.muted.copy(alpha = 0.5f),
                                ),
                        )
                        Text(
                            text = if (hasServer) hostText else "未配置桌面端地址",
                            style = MaterialTheme.typography.labelMedium,
                            color = colors.muted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }

                Spacer(modifier = Modifier.height(16.dp))
                HorizontalDivider(color = colors.border)
                Spacer(modifier = Modifier.height(14.dp))

                // 主导航列表
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    MainTab.entries.forEach { tab ->
                        val selected = tab == currentTab
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(14.dp))
                                .background(if (selected) colors.accentSoft else Color.Transparent)
                                .then(
                                    if (selected) {
                                        Modifier.border(
                                            1.dp,
                                            colors.accent.copy(alpha = 0.35f),
                                            RoundedCornerShape(14.dp),
                                        )
                                    } else {
                                        Modifier
                                    },
                                )
                                .clickable { onSelectTab(tab) }
                                .padding(horizontal = 14.dp, vertical = 13.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            val warn = tab == MainTab.SETTINGS && showVersionBadge
                            Box {
                                Icon(
                                    imageVector = tab.icon,
                                    contentDescription = if (warn) "请检查两端版本" else tab.label,
                                    tint = if (selected) colors.accent else colors.muted,
                                    modifier = Modifier.size(21.dp),
                                )
                                if (warn) {
                                    Badge(
                                        modifier = Modifier.align(Alignment.TopEnd).size(8.dp),
                                        containerColor = Color(0xFFEF4444),
                                    )
                                }
                            }
                            Spacer(modifier = Modifier.width(12.dp))
                            Text(
                                text = tab.label,
                                fontSize = 15.sp,
                                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                color = if (selected) colors.accent else colors.text,
                            )
                        }
                    }
                }
            }

            // 底部快捷深浅模式切换
            Column {
                HorizontalDivider(color = colors.border)
                Spacer(modifier = Modifier.height(12.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .clickable(onClick = onToggleDarkTheme)
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(
                            imageVector = if (darkTheme) Icons.Rounded.DarkMode else Icons.Rounded.LightMode,
                            contentDescription = null,
                            tint = colors.muted,
                            modifier = Modifier.size(20.dp),
                        )
                        Text(
                            text = "深色外观",
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                            color = colors.text,
                        )
                    }
                    Switch(
                        checked = darkTheme,
                        onCheckedChange = { onToggleDarkTheme() },
                    )
                }
            }
        }
    }
}
