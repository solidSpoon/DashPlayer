package com.dashplayer.mobile.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dashplayer.mobile.data.AppPreferences
import com.dashplayer.mobile.data.DashPlayerApi
import com.dashplayer.mobile.BuildConfig
import com.dashplayer.mobile.data.VersionStatus
import com.dashplayer.mobile.data.SettingsRepository
import com.dashplayer.mobile.ui.theme.LocalDashColors
import kotlinx.coroutines.launch

/**
 * 客户端设置页展示当前连接的版本检查结果，配置桌面端连接地址与外观主题，统一顶栏抽屉入口并支持横屏/软键盘弹出时滚动。
 */
@Composable
fun SettingsScreen(
    api: DashPlayerApi,
    prefs: AppPreferences,
    version: VersionStatus,
    settingsRepository: SettingsRepository,
    onOpenDrawer: () -> Unit,
    onConnected: () -> Unit = {},
) {
    val colors = LocalDashColors.current
    val scope = rememberCoroutineScope()
    var urlInput by remember { mutableStateOf(prefs.serverUrl) }
    var testing by remember { mutableStateOf(false) }
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var isError by remember { mutableStateOf(false) }

    LaunchedEffect(prefs.serverUrl) {
        if (urlInput.isBlank() && prefs.serverUrl.isNotBlank()) {
            urlInput = prefs.serverUrl
        }
    }

    /** 测试输入地址，成功保存后通知主页面刷新版本。 */
    fun testAndSave() {
        val normalized = SettingsRepository.normalizeServerUrl(urlInput)
        if (normalized.isBlank()) {
            isError = true
            statusMessage = "请输入桌面端局域网或组网地址，例如 http://192.168.1.10:27182"
            return
        }
        scope.launch {
            testing = true
            isError = false
            statusMessage = "正在测试连接..."
            runCatching { api.listRecent(overrideBaseUrl = normalized) }
                .onSuccess { items ->
                    settingsRepository.setServerUrl(normalized)
                    api.updateBaseUrl(normalized)
                    isError = false
                    statusMessage = "连接成功，已发现 ${items.size} 条最近播放记录"
                    onConnected()
                }
                .onFailure { err ->
                    isError = true
                    statusMessage = "连接失败：${err.message ?: "请检查电脑端是否开启手机访问"}"
                }
            testing = false
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
    ) {
        // 统一顶栏
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            IconButton(
                onClick = onOpenDrawer,
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(colors.surface)
                    .border(1.dp, colors.border, CircleShape),
            ) {
                Icon(
                    imageVector = Icons.Rounded.Menu,
                    contentDescription = "打开菜单",
                    tint = colors.text,
                    modifier = Modifier.size(20.dp),
                )
            }
            Text(
                text = "连接与设置",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = colors.text,
            )
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 580.dp)
                    .fillMaxWidth()
                    .padding(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = colors.surface,
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, colors.border, RoundedCornerShape(18.dp)),
                ) {
                    Column(
                        modifier = Modifier.padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(
                            text = "桌面端手机访问地址",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.text,
                        )
                        Text(
                            text = "请在电脑端 DashPlayer 设置中开启「手机访问」，然后将展示的地址填在下方（支持局域网 IP 或异地组网地址）。",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.muted,
                        )

                        OutlinedTextField(
                            value = urlInput,
                            onValueChange = { urlInput = it },
                            label = { Text("服务器地址") },
                            placeholder = { Text("http://192.168.1.10:27182") },
                            singleLine = true,
                            shape = RoundedCornerShape(12.dp),
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.Uri,
                                imeAction = ImeAction.Done,
                            ),
                            keyboardActions = KeyboardActions(onDone = { testAndSave() }),
                            modifier = Modifier.fillMaxWidth(),
                        )

                        Button(
                            onClick = { testAndSave() },
                            enabled = !testing,
                            shape = RoundedCornerShape(999.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = colors.accent,
                                contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp),
                        ) {
                            Text(
                                text = if (testing) "正在连接..." else "测试连接并保存",
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 14.sp,
                            )
                        }

                        if (statusMessage != null) {
                            Text(
                                text = statusMessage!!,
                                color = if (isError) MaterialTheme.colorScheme.error else colors.accent,
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                    }
                }

                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = colors.surface,
                    modifier = Modifier.fillMaxWidth()
                        .border(1.dp, colors.border, RoundedCornerShape(18.dp)),
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text("版本信息", color = colors.text, fontWeight = FontWeight.SemiBold)
                        Text("手机端    ${BuildConfig.VERSION_NAME}", color = colors.text)
                        Text("电脑端    ${version.desktop}", color = colors.text)
                        if (version.message.isNotEmpty()) {
                            Text(
                                version.message,
                                color = if (version.showBadge) MaterialTheme.colorScheme.error else colors.muted,
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                    }
                }

                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = colors.surface,
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, colors.border, RoundedCornerShape(18.dp)),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp, vertical = 16.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "深色外观",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.text,
                            )
                            Spacer(modifier = Modifier.height(2.dp))
                            Text(
                                text = "关闭后切换为暖白浅色主题",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.muted,
                            )
                        }
                        Switch(
                            checked = prefs.darkTheme,
                            onCheckedChange = { dark ->
                                scope.launch { settingsRepository.setDarkTheme(dark) }
                            },
                        )
                    }
                }
            }
        }
    }
}
