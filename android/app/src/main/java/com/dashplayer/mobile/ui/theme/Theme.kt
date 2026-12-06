package com.dashplayer.mobile.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/**
 * DashPlayer 语义化扩展色板，精确对齐网页端 `mobile.css` 视觉规范。
 */
@Immutable
data class DashColors(
    val bg: Color,
    val surface: Color,
    val surfaceElevated: Color,
    /** 抽屉菜单与药丸按钮的激活/按压底色。 */
    val surfaceActive: Color,
    val border: Color,
    val borderStrong: Color,
    val text: Color,
    val muted: Color,
    val accent: Color,
    val accentSoft: Color,
    /** 词汇漫游句内目标词高亮文字色。 */
    val vocabHighlight: Color,
    /** 词汇漫游句内目标词高亮底色。 */
    val vocabHighlightBg: Color,
    val dockBg: Color,
    val dockBorder: Color,
    val isDark: Boolean,
)

private val DarkDashColors = DashColors(
    bg = Color(0xFF0B0B0B),
    surface = Color(0xFF151515),
    surfaceElevated = Color(0xFF1D1D1D),
    surfaceActive = Color(0xFF2A2A2A),
    border = Color(0x14FFFFFF),
    borderStrong = Color(0x29FFFFFF),
    text = Color(0xFFEDEDED),
    muted = Color(0xFF8F8F8F),
    accent = Color(0xFFF5C518),
    accentSoft = Color(0x24F5C518),
    vocabHighlight = Color(0xFFF5C518),
    vocabHighlightBg = Color(0x33F5C518),
    dockBg = Color(0xD91E1E1E),
    dockBorder = Color(0x29FFFFFF),
    isDark = true,
)

private val LightDashColors = DashColors(
    bg = Color(0xFFF5F4F0),
    surface = Color(0xFFFFFFFF),
    surfaceElevated = Color(0xFFEBE9E3),
    surfaceActive = Color(0xFFE4E1D8),
    border = Color(0x1A141414),
    borderStrong = Color(0x2E141414),
    text = Color(0xFF1C1C1C),
    muted = Color(0xFF6F6C66),
    accent = Color(0xFFB07A00),
    accentSoft = Color(0x1FB07A00),
    vocabHighlight = Color(0xFFB07A00),
    vocabHighlightBg = Color(0x24B07A00),
    dockBg = Color(0xE6FFFFFF),
    dockBorder = Color(0x17000000),
    isDark = false,
)

val LocalDashColors = staticCompositionLocalOf { DarkDashColors }

private val DarkColorScheme = darkColorScheme(
    primary = DarkDashColors.accent,
    onPrimary = Color(0xFF141103),
    secondary = DarkDashColors.muted,
    background = DarkDashColors.bg,
    onBackground = DarkDashColors.text,
    surface = DarkDashColors.surface,
    onSurface = DarkDashColors.text,
    surfaceVariant = DarkDashColors.surfaceElevated,
    onSurfaceVariant = DarkDashColors.muted,
    outline = DarkDashColors.borderStrong,
)

private val LightColorScheme = lightColorScheme(
    primary = LightDashColors.accent,
    onPrimary = Color.White,
    secondary = LightDashColors.muted,
    background = LightDashColors.bg,
    onBackground = LightDashColors.text,
    surface = LightDashColors.surface,
    onSurface = LightDashColors.text,
    surfaceVariant = LightDashColors.surfaceElevated,
    onSurfaceVariant = LightDashColors.muted,
    outline = LightDashColors.borderStrong,
)

/**
 * DashPlayer 统一极简主题。
 */
@Composable
fun DashPlayerMobileTheme(
    darkTheme: Boolean = true,
    content: @Composable () -> Unit,
) {
    val dashColors = if (darkTheme) DarkDashColors else LightDashColors
    CompositionLocalProvider(LocalDashColors provides dashColors) {
        MaterialTheme(
            colorScheme = if (darkTheme) DarkColorScheme else LightColorScheme,
            content = content,
        )
    }
}
