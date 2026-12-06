package com.dashplayer.mobile.ui.components

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.View
import android.view.WindowManager
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.systemBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * 四边物理像素边距。
 */
@Immutable
data class EdgePx(
    val left: Int = 0,
    val top: Int = 0,
    val right: Int = 0,
    val bottom: Int = 0,
)

/**
 * 转换后的安全区 `Dp` 边距，直接用于 `Modifier.padding(...)` 以避免 `windowInsetsPadding` 被祖先消费。
 */
@Immutable
data class SafeAreaPadding(
    val start: Dp = 0.dp,
    val top: Dp = 0.dp,
    val end: Dp = 0.dp,
    val bottom: Dp = 0.dp,
)

/**
 * 沿 [ContextWrapper] 链安全查找当前宿主 [Activity]，避免直接强转导致异常。
 */
tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

/**
 * 从多路系统源读取当前物理挖孔边距（像素），对四边取最大值：
 * 1. `ViewCompat.getRootWindowInsets(view)?.displayCutout`
 * 2. API 29+ `Display.getCutout()`（含 API 31+ `boundingRectLeft/Top/Right/Bottom`）
 * 3. API 30+ `WindowInsets.getInsetsIgnoringVisibility(WindowInsets.Type.displayCutout())`
 */
private fun readHardwareCutoutPx(view: View, context: Context): EdgePx {
    var left = 0
    var top = 0
    var right = 0
    var bottom = 0

    ViewCompat.getRootWindowInsets(view)?.displayCutout?.let { compatCutout ->
        left = maxOf(left, compatCutout.safeInsetLeft)
        top = maxOf(top, compatCutout.safeInsetTop)
        right = maxOf(right, compatCutout.safeInsetRight)
        bottom = maxOf(bottom, compatCutout.safeInsetBottom)
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val display: Display? = view.display
            ?: context.getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY)
        val displayCutout = display?.cutout
        if (displayCutout != null) {
            left = maxOf(left, displayCutout.safeInsetLeft)
            top = maxOf(top, displayCutout.safeInsetTop)
            right = maxOf(right, displayCutout.safeInsetRight)
            bottom = maxOf(bottom, displayCutout.safeInsetBottom)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                left = maxOf(left, displayCutout.boundingRectLeft.width())
                top = maxOf(top, displayCutout.boundingRectTop.height())
                right = maxOf(right, displayCutout.boundingRectRight.width())
                bottom = maxOf(bottom, displayCutout.boundingRectBottom.height())
            }
        }
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val typeInsets = view.rootWindowInsets
            ?.getInsetsIgnoringVisibility(android.view.WindowInsets.Type.displayCutout())
        if (typeInsets != null) {
            left = maxOf(left, typeInsets.left)
            top = maxOf(top, typeInsets.top)
            right = maxOf(right, typeInsets.right)
            bottom = maxOf(bottom, typeInsets.bottom)
        }
    }

    return EdgePx(left = left, top = top, right = right, bottom = bottom)
}

/**
 * 读取系统栏（状态栏/导航栏）原生像素边距。
 */
private fun readNativeSystemBarsPx(view: View): EdgePx {
    val insets = ViewCompat.getRootWindowInsets(view)
        ?.getInsets(WindowInsetsCompat.Type.systemBars())
        ?: return EdgePx()
    return EdgePx(
        left = insets.left,
        top = insets.top,
        right = insets.right,
        bottom = insets.bottom,
    )
}

@Composable
private fun rememberLiveHardwareEdges(): Pair<EdgePx, EdgePx> {
    val view = LocalView.current
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    var cutoutPx by remember(view) { mutableStateOf(readHardwareCutoutPx(view, context)) }
    var sysBarsPx by remember(view) { mutableStateOf(readNativeSystemBarsPx(view)) }

    fun refreshNow() {
        val nextCutout = readHardwareCutoutPx(view, context)
        if (nextCutout != cutoutPx) cutoutPx = nextCutout
        val nextSys = readNativeSystemBarsPx(view)
        if (nextSys != sysBarsPx) sysBarsPx = nextSys
    }

    LaunchedEffect(view, configuration) {
        view.requestApplyInsets()
        refreshNow()
        view.post { refreshNow() }
    }

    DisposableEffect(view, context) {
        val layoutListener = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            refreshNow()
        }
        view.addOnLayoutChangeListener(layoutListener)

        val displayManager = context.getSystemService(DisplayManager::class.java)
        val mainHandler = Handler(Looper.getMainLooper())
        val displayListener = object : DisplayManager.DisplayListener {
            override fun onDisplayAdded(displayId: Int) = Unit
            override fun onDisplayRemoved(displayId: Int) = Unit
            override fun onDisplayChanged(displayId: Int) {
                view.post {
                    view.requestApplyInsets()
                    refreshNow()
                }
            }
        }
        displayManager?.registerDisplayListener(displayListener, mainHandler)

        onDispose {
            view.removeOnLayoutChangeListener(layoutListener)
            displayManager?.unregisterDisplayListener(displayListener)
        }
    }

    return cutoutPx to sysBarsPx
}

/**
 * 返回直接用于 `Modifier.padding(...)` 的纯屏幕挖孔安全边距（全屏模式专用）。
 */
@Composable
fun rememberSafeCutoutPadding(): PaddingValues {
    val density = LocalDensity.current
    val layoutDirection = LocalLayoutDirection.current
    val (hwCutout, _) = rememberLiveHardwareEdges()

    val composeCutout = WindowInsets.displayCutout
    val leftPx = maxOf(
        hwCutout.left,
        composeCutout.getLeft(density, LayoutDirection.Ltr),
    )
    val topPx = maxOf(
        hwCutout.top,
        composeCutout.getTop(density),
    )
    val rightPx = maxOf(
        hwCutout.right,
        composeCutout.getRight(density, LayoutDirection.Ltr),
    )
    val bottomPx = maxOf(
        hwCutout.bottom,
        composeCutout.getBottom(density),
    )

    val startPx = if (layoutDirection == LayoutDirection.Ltr) leftPx else rightPx
    val endPx = if (layoutDirection == LayoutDirection.Ltr) rightPx else leftPx

    return with(density) {
        PaddingValues(
            start = startPx.toDp(),
            top = topPx.toDp(),
            end = endPx.toDp(),
            bottom = bottomPx.toDp(),
        )
    }
}

/**
 * 返回系统栏与屏幕挖孔合并后的显式安全区 `Dp` 边距（非全屏页面专用），
 * 彻底绕开 `Modifier.windowInsetsPadding` 可能被祖先消费的问题。
 */
@Composable
fun rememberSafeSystemAndCutoutPadding(): SafeAreaPadding {
    val density = LocalDensity.current
    val layoutDirection = LocalLayoutDirection.current
    val (hwCutout, nativeSys) = rememberLiveHardwareEdges()

    val composeCutout = WindowInsets.displayCutout
    val composeSys = WindowInsets.systemBars

    val leftPx = maxOf(
        hwCutout.left,
        composeCutout.getLeft(density, LayoutDirection.Ltr),
        nativeSys.left,
        composeSys.getLeft(density, LayoutDirection.Ltr),
    )
    val topPx = maxOf(
        hwCutout.top,
        composeCutout.getTop(density),
        nativeSys.top,
        composeSys.getTop(density),
    )
    val rightPx = maxOf(
        hwCutout.right,
        composeCutout.getRight(density, LayoutDirection.Ltr),
        nativeSys.right,
        composeSys.getRight(density, LayoutDirection.Ltr),
    )
    val bottomPx = maxOf(
        hwCutout.bottom,
        composeCutout.getBottom(density),
        nativeSys.bottom,
        composeSys.getBottom(density),
    )

    val startPx = if (layoutDirection == LayoutDirection.Ltr) leftPx else rightPx
    val endPx = if (layoutDirection == LayoutDirection.Ltr) rightPx else leftPx

    return with(density) {
        SafeAreaPadding(
            start = startPx.toDp(),
            top = topPx.toDp(),
            end = endPx.toDp(),
            bottom = bottomPx.toDp(),
        )
    }
}

/**
 * 可靠的播放期屏幕常亮控制组件：
 * 同时设置窗口 `FLAG_KEEP_SCREEN_ON` 与视图 `keepScreenOn`，并在 [keepOn] 关闭或组件销毁时立即清理。
 *
 * @param keepOn 是否保持屏幕常亮。
 */
@Composable
fun KeepScreenOnEffect(keepOn: Boolean) {
    val view = LocalView.current
    val context = LocalContext.current
    val window = remember(context) { context.findActivity()?.window }

    DisposableEffect(view, window, keepOn) {
        view.keepScreenOn = keepOn
        if (keepOn) {
            window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        onDispose {
            view.keepScreenOn = false
            window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }
}
