package com.dashplayer.mobile.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Remove
import androidx.compose.material.icons.rounded.Restore
import androidx.compose.material.icons.rounded.Save
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Subtitles
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import com.dashplayer.mobile.data.AppPreferences
import com.dashplayer.mobile.data.model.ActivePlaybackMode
import com.dashplayer.mobile.data.model.PlaybackModePreset
import com.dashplayer.mobile.data.model.PlaybackRepeatSpec
import com.dashplayer.mobile.data.model.formatSpeedRate
import com.dashplayer.mobile.ui.theme.LocalDashColors
import kotlin.math.roundToInt

private val QUICK_SPEED_OPTIONS = listOf(0.5f, 0.75f, 0.85f, 1.0f, 1.25f, 1.5f, 2.0f)
private val QUICK_REPEAT_OPTIONS = listOf(1, 2, 3, 5)
private val QUICK_GAP_SECONDS = listOf(1.0f, 2.0f, 3.0f, 5.0f)
private val QUICK_GAP_RATIOS = listOf(1.0f, 1.5f, 2.0f)

/**
 * 独立的播放模式与设置全屏页面。
 *
 * 布局稳定性约定：
 * - 预设芯片选中前后尺寸完全一致，不插入删除图标导致重排；删除统一改为长按弹窗确认；
 * - 「更新当前预设 / 存为新预设」操作栏固定常驻，不随微调状态增删高度；
 * - 句末停顿子选项预留统一高度，避免切换停顿模式时下方设置上下跳动。
 */
@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
fun PlaybackModeScreen(
    prefs: AppPreferences,
    safeArea: SafeAreaPadding,
    isTranscribing: Boolean,
    transcriptionBusy: Boolean,
    hasSubtitles: Boolean,
    onDismiss: () -> Unit,
    onSelectPreset: (String) -> Unit,
    onUpdateActiveMode: ((ActivePlaybackMode) -> ActivePlaybackMode) -> Unit,
    onUpdateCurrentPreset: (String) -> Unit,
    onSaveAsNewPreset: (String) -> Unit,
    onDeletePreset: (String) -> Unit,
    onRestoreBuiltinPresets: () -> Unit,
    onToggleEnglish: () -> Unit,
    onToggleTranslation: () -> Unit,
    onToggleDarkTheme: () -> Unit,
    onStartTranscription: () -> Unit,
    onCancelTranscription: () -> Unit,
) {
    val colors = LocalDashColors.current
    val haptic = LocalHapticFeedback.current
    val store = prefs.playbackMode
    val active = store.active
    val activePreset = store.presets.find { it.id == active.activePresetId }
    val isTweaked = activePreset != null && !activePreset.matchesActive(active)

    var showSaveDialog by remember { mutableStateOf(false) }
    var newPresetName by remember { mutableStateOf("") }
    var pendingDeletePreset by remember { mutableStateOf<PlaybackModePreset?>(null) }

    BackHandler(onBack = onDismiss)

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .padding(
                start = safeArea.start,
                top = safeArea.top,
                end = safeArea.end,
                bottom = safeArea.bottom,
            ),
    ) {
        // 顶部导航栏：右上角提供关闭按钮，与播放页右上角设置入口形成原位开合
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 18.dp, end = 8.dp, top = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "播放模式与设置",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                )
                Text(
                    text = if (isTweaked) "已基于预设微调，实时生效" else "所有调整实时生效 · 与电脑端同步",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (isTweaked) colors.accent else colors.muted,
                )
            }
            IconButton(onClick = onDismiss) {
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = "返回播放页",
                    tint = colors.text,
                )
            }
        }

        HorizontalDivider(color = colors.border)

        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            // 1. 预设方案列表（选中不改尺寸，长按删除）
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = "预设方案",
                            style = MaterialTheme.typography.labelMedium,
                            color = colors.muted,
                        )
                        Text(
                            text = "长按可删除",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.muted.copy(alpha = 0.7f),
                        )
                    }
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onRestoreBuiltinPresets)
                            .padding(horizontal = 6.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Restore,
                            contentDescription = null,
                            modifier = Modifier.size(14.dp),
                            tint = colors.muted,
                        )
                        Text("还原预设", fontSize = 12.sp, color = colors.muted)
                    }
                }

                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    store.presets.forEach { preset ->
                        val selected = preset.id == active.activePresetId
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = if (selected) colors.accentSoft else colors.surface,
                            modifier = Modifier
                                .border(
                                    1.dp,
                                    if (selected) colors.accent else colors.border,
                                    RoundedCornerShape(12.dp),
                                )
                                .clip(RoundedCornerShape(12.dp))
                                .combinedClickable(
                                    onClick = { onSelectPreset(preset.id) },
                                    onLongClick = {
                                        if (preset.id != "normal") {
                                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                            pendingDeletePreset = preset
                                        }
                                    },
                                ),
                        ) {
                            Column(
                                modifier = Modifier.padding(horizontal = 13.dp, vertical = 9.dp),
                            ) {
                                Text(
                                    text = preset.displayName(),
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.SemiBold,
                                    color = if (selected) colors.accent else colors.text,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = preset.summaryText(),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.muted,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }

                // 固定常驻预设保存操作栏，避免出现/消失导致下方内容跳动
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OutlinedButton(
                        onClick = { activePreset?.let { onUpdateCurrentPreset(it.id) } },
                        enabled = isTweaked && activePreset != null,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Save,
                            contentDescription = null,
                            modifier = Modifier.size(15.dp),
                        )
                        Spacer(modifier = Modifier.width(5.dp))
                        Text("更新当前预设", fontSize = 12.sp)
                    }
                    OutlinedButton(
                        onClick = {
                            newPresetName = ""
                            showSaveDialog = true
                        },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(10.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Add,
                            contentDescription = null,
                            modifier = Modifier.size(15.dp),
                            tint = colors.accent,
                        )
                        Spacer(modifier = Modifier.width(5.dp))
                        Text("存为新预设", fontSize = 12.sp, color = colors.accent)
                    }
                }
            }

            HorizontalDivider(color = colors.border)

            // 2. 倍速策略（固定 / 递进）
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("倍速", style = MaterialTheme.typography.labelMedium, color = colors.muted)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        ModeSegmentChip(
                            label = "固定倍速",
                            selected = active.speed.mode == "fixed",
                            onClick = {
                                onUpdateActiveMode { cur ->
                                    cur.copy(speed = cur.speed.copy(mode = "fixed"))
                                }
                            },
                        )
                        ModeSegmentChip(
                            label = "递进倍速",
                            selected = active.speed.mode == "progressive",
                            onClick = {
                                onUpdateActiveMode { cur ->
                                    val rates = cur.speed.rates.takeIf { it.size >= 2 }
                                        ?: listOf(0.75f, 1.0f, 1.25f)
                                    cur.copy(
                                        speed = cur.speed.copy(mode = "progressive", rates = rates),
                                        repeat = PlaybackRepeatSpec(type = "count", times = rates.size),
                                    )
                                }
                            },
                        )
                    }
                }

                if (active.speed.mode == "fixed") {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        QUICK_SPEED_OPTIONS.forEach { rate ->
                            val isSelected = (active.speed.rate * 100).roundToInt() == (rate * 100).roundToInt()
                            FilterChip(
                                selected = isSelected,
                                onClick = {
                                    onUpdateActiveMode { cur ->
                                        cur.copy(speed = cur.speed.copy(mode = "fixed", rate = rate))
                                    }
                                },
                                label = { Text(formatSpeedRate(rate)) },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = colors.accentSoft,
                                    selectedLabelColor = colors.accent,
                                ),
                            )
                        }
                    }
                } else {
                    val rates = active.speed.rates.ifEmpty { listOf(0.75f, 1.0f, 1.25f) }
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = "每句按以下倍速依次播放（共 ${rates.size} 遍）",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.muted,
                        )
                        rates.forEachIndexed { idx, stepRate ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(colors.surface)
                                    .border(1.dp, colors.border, RoundedCornerShape(10.dp))
                                    .padding(horizontal = 12.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    text = "第 ${idx + 1} 遍",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.muted,
                                )
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(
                                        onClick = {
                                            val next = ((stepRate - 0.05f) * 100).roundToInt() / 100f
                                            if (next >= 0.25f) {
                                                onUpdateActiveMode { cur ->
                                                    val updated = cur.speed.rates.toMutableList()
                                                    updated[idx] = next
                                                    cur.copy(speed = cur.speed.copy(rates = updated))
                                                }
                                            }
                                        },
                                        modifier = Modifier.size(32.dp),
                                    ) {
                                        Icon(Icons.Rounded.Remove, contentDescription = "减速", tint = colors.text, modifier = Modifier.size(16.dp))
                                    }
                                    Text(
                                        text = formatSpeedRate(stepRate),
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = FontWeight.SemiBold,
                                        color = colors.accent,
                                        modifier = Modifier.padding(horizontal = 8.dp),
                                    )
                                    IconButton(
                                        onClick = {
                                            val next = ((stepRate + 0.05f) * 100).roundToInt() / 100f
                                            if (next <= 4.0f) {
                                                onUpdateActiveMode { cur ->
                                                    val updated = cur.speed.rates.toMutableList()
                                                    updated[idx] = next
                                                    cur.copy(speed = cur.speed.copy(rates = updated))
                                                }
                                            }
                                        },
                                        modifier = Modifier.size(32.dp),
                                    ) {
                                        Icon(Icons.Rounded.Add, contentDescription = "加速", tint = colors.text, modifier = Modifier.size(16.dp))
                                    }
                                    if (rates.size > 2) {
                                        IconButton(
                                            onClick = {
                                                onUpdateActiveMode { cur ->
                                                    val updated = cur.speed.rates.toMutableList().apply { removeAt(idx) }
                                                    cur.copy(
                                                        speed = cur.speed.copy(rates = updated),
                                                        repeat = PlaybackRepeatSpec(type = "count", times = updated.size),
                                                    )
                                                }
                                            },
                                            modifier = Modifier.size(30.dp),
                                        ) {
                                            Icon(Icons.Rounded.DeleteOutline, contentDescription = "移除", tint = colors.muted, modifier = Modifier.size(16.dp))
                                        }
                                    }
                                }
                            }
                        }
                        if (rates.size < 6) {
                            TextButton(
                                onClick = {
                                    onUpdateActiveMode { cur ->
                                        val nextRate = (cur.speed.rates.lastOrNull()?.plus(0.25f) ?: 1.0f).coerceAtMost(4.0f)
                                        val updated = cur.speed.rates + nextRate
                                        cur.copy(
                                            speed = cur.speed.copy(rates = updated),
                                            repeat = PlaybackRepeatSpec(type = "count", times = updated.size),
                                        )
                                    }
                                },
                            ) {
                                Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp), tint = colors.accent)
                                Spacer(modifier = Modifier.width(4.dp))
                                Text("添加一步倍速", color = colors.accent, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }

            // 3. 每句遍数（固定高度槽位，避免切换倍速模式时跳动）
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("每句遍数", style = MaterialTheme.typography.labelMedium, color = colors.muted)
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    if (active.speed.mode == "progressive") {
                        Text(
                            text = "由递进倍速序列决定（共 ${active.speed.rates.size} 遍）",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.muted,
                        )
                    } else {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            QUICK_REPEAT_OPTIONS.forEach { times ->
                                FilterChip(
                                    selected = active.repeat.type == "count" && active.repeat.times == times,
                                    onClick = {
                                        onUpdateActiveMode { cur ->
                                            cur.copy(repeat = PlaybackRepeatSpec(type = "count", times = times))
                                        }
                                    },
                                    label = { Text("$times 遍") },
                                    colors = FilterChipDefaults.filterChipColors(
                                        selectedContainerColor = colors.accentSoft,
                                        selectedLabelColor = colors.accent,
                                    ),
                                )
                            }
                            FilterChip(
                                selected = active.repeat.type == "infinite",
                                onClick = {
                                    onUpdateActiveMode { cur ->
                                        cur.copy(repeat = PlaybackRepeatSpec(type = "infinite", times = cur.repeat.times))
                                    }
                                },
                                label = { Text("无限循环") },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = colors.accentSoft,
                                    selectedLabelColor = colors.accent,
                                ),
                            )
                        }
                    }
                }
            }

            // 4. 句末停顿（子选项预留固定最小高度，切换不跳动）
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("句末停顿", style = MaterialTheme.typography.labelMedium, color = colors.muted)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    val gapOptions = listOf(
                        "off" to "无停顿",
                        "fixed" to "固定秒数",
                        "dynamic" to "跟读留白",
                        "manual" to "手动继续",
                    )
                    gapOptions.forEach { (mode, label) ->
                        FilterChip(
                            selected = active.gap.mode == mode,
                            onClick = {
                                onUpdateActiveMode { cur ->
                                    cur.copy(gap = cur.gap.copy(mode = mode))
                                }
                            },
                            label = { Text(label) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = colors.accentSoft,
                                selectedLabelColor = colors.accent,
                            ),
                        )
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    when (active.gap.mode) {
                        "fixed" -> {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                QUICK_GAP_SECONDS.forEach { sec ->
                                    val selected = (active.gap.seconds * 10).roundToInt() == (sec * 10).roundToInt()
                                    FilterChip(
                                        selected = selected,
                                        onClick = {
                                            onUpdateActiveMode { cur ->
                                                cur.copy(gap = cur.gap.copy(mode = "fixed", seconds = sec))
                                            }
                                        },
                                        label = { Text("${sec.toInt()}s") },
                                        colors = FilterChipDefaults.filterChipColors(
                                            selectedContainerColor = colors.accentSoft,
                                            selectedLabelColor = colors.accent,
                                        ),
                                    )
                                }
                            }
                        }

                        "dynamic" -> {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                QUICK_GAP_RATIOS.forEach { ratio ->
                                    val selected = (active.gap.ratio * 10).roundToInt() == (ratio * 10).roundToInt()
                                    FilterChip(
                                        selected = selected,
                                        onClick = {
                                            onUpdateActiveMode { cur ->
                                                cur.copy(gap = cur.gap.copy(mode = "dynamic", ratio = ratio))
                                            }
                                        },
                                        label = { Text("句长 × ${ratio}x") },
                                        colors = FilterChipDefaults.filterChipColors(
                                            selectedContainerColor = colors.accentSoft,
                                            selectedLabelColor = colors.accent,
                                        ),
                                    )
                                }
                            }
                        }

                        "manual" -> {
                            Text(
                                text = "每遍播完后自动暂停，点播放或重播继续",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.muted,
                            )
                        }

                        else -> {
                            Text(
                                text = "播完当前遍后直接重播或进入下一句",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.muted,
                            )
                        }
                    }
                }
            }

            HorizontalDivider(color = colors.border)

            // 5. 辅助行为与字幕外观开关
            SheetSwitchRow(
                title = "跳过句间空隙",
                subtitle = "两句之间无字幕留白过长时自动快进到下一句",
                checked = active.skipGap,
                onCheckedChange = {
                    onUpdateActiveMode { cur -> cur.copy(skipGap = !cur.skipGap) }
                },
            )
            SheetSwitchRow(
                title = "暂停后回退句首",
                subtitle = "暂停再继续播放时，从当前句开头重新听",
                checked = active.rewindOnResume,
                onCheckedChange = {
                    onUpdateActiveMode { cur -> cur.copy(rewindOnResume = !cur.rewindOnResume) }
                },
            )
            SheetSwitchRow(
                title = "显示英文字幕",
                subtitle = "在主字幕区显示英文原文",
                checked = prefs.showEnglish,
                onCheckedChange = onToggleEnglish,
            )
            SheetSwitchRow(
                title = "显示中文译文",
                subtitle = "在主字幕区显示中文翻译",
                checked = prefs.showTranslation,
                onCheckedChange = onToggleTranslation,
            )
            SheetSwitchRow(
                title = "深色外观",
                subtitle = "关闭后切换为暖白浅色主题",
                checked = prefs.darkTheme,
                onCheckedChange = onToggleDarkTheme,
            )

            HorizontalDivider(color = colors.border)

            // 6. 电脑端生成字幕入口
            if (isTranscribing) {
                OutlinedButton(
                    onClick = onCancelTranscription,
                    enabled = !transcriptionBusy,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Stop,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                        tint = colors.text,
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("取消电脑端字幕生成", color = colors.text)
                }
            } else {
                OutlinedButton(
                    onClick = onStartTranscription,
                    enabled = !transcriptionBusy,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Subtitles,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                        tint = colors.accent,
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = if (hasSubtitles) "重新在电脑端生成字幕" else "在电脑端生成字幕",
                        color = colors.text,
                    )
                }
            }

            Spacer(modifier = Modifier.height(12.dp))
        }
    }

    // 存为新预设弹窗
    if (showSaveDialog) {
        AlertDialog(
            onDismissRequest = { showSaveDialog = false },
            containerColor = colors.surface,
            titleContentColor = colors.text,
            textContentColor = colors.text,
            title = { Text("存为新预设", fontWeight = FontWeight.SemiBold) },
            text = {
                OutlinedTextField(
                    value = newPresetName,
                    onValueChange = { newPresetName = it },
                    singleLine = true,
                    placeholder = { Text("留空则按当前参数自动命名", color = colors.muted) },
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = colors.accent,
                        unfocusedBorderColor = colors.border,
                        focusedTextColor = colors.text,
                        unfocusedTextColor = colors.text,
                    ),
                    shape = RoundedCornerShape(12.dp),
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        onSaveAsNewPreset(newPresetName)
                        showSaveDialog = false
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accent,
                        contentColor = if (colors.isDark) Color(0xFF141103) else Color.White,
                    ),
                ) {
                    Text("保存", fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showSaveDialog = false }) {
                    Text("取消", color = colors.muted)
                }
            },
        )
    }

    // 长按删除预设确认弹窗
    pendingDeletePreset?.let { preset ->
        AlertDialog(
            onDismissRequest = { pendingDeletePreset = null },
            containerColor = colors.surface,
            titleContentColor = colors.text,
            textContentColor = colors.text,
            title = { Text("删除预设", fontWeight = FontWeight.SemiBold) },
            text = { Text("确定删除预设「${preset.displayName()}」吗？") },
            confirmButton = {
                Button(
                    onClick = {
                        onDeletePreset(preset.id)
                        pendingDeletePreset = null
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Color(0xFFEF4444),
                        contentColor = Color.White,
                    ),
                ) {
                    Text("删除", fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeletePreset = null }) {
                    Text("取消", color = colors.muted)
                }
            },
        )
    }
}

@Composable
private fun ModeSegmentChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val colors = LocalDashColors.current
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) colors.accentSoft else colors.surface)
            .border(1.dp, if (selected) colors.accent else colors.border, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 5.dp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            color = if (selected) colors.accent else colors.muted,
        )
    }
}

@Composable
private fun SheetSwitchRow(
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
