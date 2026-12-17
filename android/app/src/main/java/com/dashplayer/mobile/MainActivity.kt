package com.dashplayer.mobile

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.util.Rational
import androidx.core.content.ContextCompat
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.TypedValue
import android.view.Display
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors

/**
 * DashPlayer Android 远程加载壳。
 *
 * 直接通过系统 WebView 加载电脑端局域网托管的手机网页版，无需随网页改动反复重装 APK；
 * 仅保留服务器地址配置、断连重试、视频全屏与返回键适配等极薄原生能力。
 */
class MainActivity : ComponentActivity() {

    private companion object {
        const val PREFS_NAME = "dashplayer_web_shell"
        const val KEY_SERVER_URL = "server_url"
        const val COLOR_BG = 0xFF0B0B0B.toInt()
        const val COLOR_SURFACE = 0xFF151515.toInt()
        const val COLOR_BORDER = 0x26FFFFFF
        const val COLOR_TEXT = 0xFFEDEDED.toInt()
        const val COLOR_MUTED = 0xFF8F8F8F.toInt()
        const val COLOR_ACCENT = 0xFFF5C518.toInt()
        const val COLOR_ACCENT_FG = 0xFF141103.toInt()
        const val COLOR_ERROR = 0xFFEF4444.toInt()
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var configOverlay: ScrollView
    private lateinit var errorOverlay: LinearLayout

    private lateinit var urlInput: EditText
    private lateinit var configErrorText: TextView
    private lateinit var connectButton: Button
    private lateinit var cancelConfigButton: Button
    private lateinit var errorMessageText: TextView

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var currentServerUrl: String = ""
    private var pendingSharedUrl: String? = null
    private var isVerifying: Boolean = false
    private var safeTopDp: Float = 0f
    private var safeRightDp: Float = 0f
    private var safeBottomDp: Float = 0f
    private var safeLeftDp: Float = 0f
    private var displayListener: DisplayManager.DisplayListener? = null

    private val pipSupported by lazy { packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE) }
    private var videoPlaying = false
    private val toggleAction = "com.dashplayer.mobile.PIP_TOGGLE"

    /** 系统小窗中的播放按钮只控制当前页面，沿用播放器自身的暂停和循环逻辑。 */
    private val pipReceiver = object : BroadcastReceiver() {
        /** 仅响应本应用小窗仍可见时发出的切换请求。 */
        override fun onReceive(context: Context, intent: Intent) {
            if (isInPictureInPictureMode && intent.action == toggleAction) {
                webView.evaluateJavascript("window.dispatchEvent(new Event('dash-pip-toggle'))", null)
            }
        }
    }

    /** 按当前播放状态配置系统小窗，安卓十二及以上交由系统处理回桌面手势。 */
    private fun pipParams(): PictureInPictureParams {
        val playing = videoPlaying && configOverlay.visibility != View.VISIBLE && errorOverlay.visibility != View.VISIBLE
        val action = PendingIntent.getBroadcast(
            this, 0, Intent(toggleAction).setPackage(packageName), PendingIntent.FLAG_IMMUTABLE,
        )
        val icon = Icon.createWithResource(this, if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play)
        val title = getString(if (playing) R.string.pip_pause else R.string.pip_play)
        val builder = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(16, 9))
            .setActions(listOf(RemoteAction(icon, title, title, action)))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(playing)
        }
        return builder.build()
    }

    /** 配置页或错误页盖住播放内容时禁止自动进入小窗。 */
    private fun refreshPictureInPicture() {
        if (pipSupported && !isFinishing && !isDestroyed) {
            setPictureInPictureParams(pipParams())
        }
    }

    /** 较早的安卓版本需要在用户主动离开时请求进入小窗。 */
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && pipSupported && videoPlaying &&
            !isFinishing && !isInPictureInPictureMode && configOverlay.visibility != View.VISIBLE &&
            errorOverlay.visibility != View.VISIBLE
        ) {
            enterPictureInPictureMode(pipParams())
        }
    }

    /** 切换网页布局时保留原视频节点和进度，退出小窗后恢复原页面。 */
    override fun onPictureInPictureModeChanged(inPip: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(inPip, newConfig)
        webView.evaluateJavascript("document.documentElement.toggleAttribute('data-pip', $inPip)", null)
    }

    /** 窗口完全不可见后停止播放，避免关闭小窗后仍有声音。 */
    override fun onStop() {
        super.onStop()
        webView.evaluateJavascript("document.querySelector('video')?.pause()", null)
    }

    /** 初始化播放器和小窗控制，仅在设备支持时注册接收器。 */
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // 启用边到边布局并允许延伸进挖孔区，由安全区 CSS 变量精准避让四向刘海/挖孔与系统栏。
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }

        // 保持观看学习期间屏幕常亮，系统栏统一使用透明底以便边到边展示。
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT

        pendingSharedUrl = extractSharedUrl(intent)
        currentServerUrl = readSavedServerUrl()

        buildViews()
        setContentView(rootContainer)
        setupDisplayCutoutInsets()
        setupBackNavigation()
        if (pipSupported) {
            ContextCompat.registerReceiver(this, pipReceiver, IntentFilter(toggleAction), ContextCompat.RECEIVER_NOT_EXPORTED)
        }

        if (currentServerUrl.isBlank()) {
            showConfigOverlay(allowCancel = false)
        } else {
            loadRemoteApp(currentServerUrl)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val shared = extractSharedUrl(intent) ?: return
        pendingSharedUrl = shared
        if (currentServerUrl.isNotBlank()) {
            loadRemoteApp(currentServerUrl)
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        rootContainer.post {
            ViewCompat.requestApplyInsets(rootContainer)
            refreshSafeAreaInsets()
        }
    }

    /** 销毁原生窗口时释放小窗接收器与浏览器资源。 */
    override fun onDestroy() {
        if (pipSupported) unregisterReceiver(pipReceiver)
        displayListener?.let { listener ->
            getSystemService(DisplayManager::class.java)?.unregisterDisplayListener(listener)
        }
        displayListener = null
        ioExecutor.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }

    /** 组装 WebView、原生服务器配置页、错误页与全屏视频容器。 */
    @SuppressLint("SetJavaScriptEnabled")
    private fun buildViews() {
        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(COLOR_BG)
        }

        webView = WebView(this).apply {
            setBackgroundColor(COLOR_BG)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.displayZoomControls = false
            overScrollMode = View.OVER_SCROLL_NEVER

            addJavascriptInterface(NativeBridge(), "DashPlayerNative")

            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    injectSafeAreaCssVars()
                    if (errorOverlay.visibility != View.VISIBLE && configOverlay.visibility != View.VISIBLE) {
                        webView.visibility = View.VISIBLE
                    }
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?,
                ) {
                    if (request?.isForMainFrame == true) {
                        val reason = error?.description?.toString().orEmpty()
                        showErrorOverlay(
                            if (reason.isNotBlank()) "无法连接到电脑端服务（$reason）" else "无法连接到电脑端服务",
                        )
                    }
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                    if (view == null) {
                        callback?.onCustomViewHidden()
                        return
                    }
                    if (customView != null) {
                        callback?.onCustomViewHidden()
                        return
                    }
                    customView = view
                    customViewCallback = callback
                    fullscreenContainer.addView(
                        view,
                        FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT,
                        ),
                    )
                    fullscreenContainer.visibility = View.VISIBLE
                    setImmersiveSystemBars(true)
                }

                override fun onHideCustomView() {
                    exitFullscreenVideo()
                }
            }
        }

        fullscreenContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }

        configOverlay = buildConfigOverlay()
        errorOverlay = buildErrorOverlay()

        val matchParent = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        rootContainer.addView(webView, matchParent)
        rootContainer.addView(errorOverlay, matchParent)
        rootContainer.addView(configOverlay, matchParent)
        rootContainer.addView(fullscreenContainer, matchParent)
    }

    /** 构建原生深色服务器地址配置页。 */
    private fun buildConfigOverlay(): ScrollView {
        val scroll = ScrollView(this).apply {
            setBackgroundColor(COLOR_BG)
            isFillViewport = true
            visibility = View.GONE
        }

        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(24), dp(48), dp(24), dp(32))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBox(COLOR_SURFACE, dp(16), COLOR_BORDER)
            setPadding(dp(20), dp(24), dp(20), dp(20))
        }

        val title = TextView(this).apply {
            text = "连接 DashPlayer 电脑端"
            setTextColor(COLOR_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            setTypeface(null, Typeface.BOLD)
        }

        val desc = TextView(this).apply {
            text = "请先在电脑端 DashPlayer 开启手机访问，确保手机与电脑在同一局域网，再输入显示的地址。网页更新后刷新即可同步，无需重装 App。"
            setTextColor(COLOR_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setLineSpacing(dp(3).toFloat(), 1f)
            setPadding(0, dp(8), 0, dp(18))
        }

        urlInput = EditText(this).apply {
            hint = "http://192.168.1.10:3456"
            setHintTextColor(COLOR_MUTED)
            setTextColor(COLOR_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            isSingleLine = true
            background = roundedBox(COLOR_BG, dp(10), COLOR_BORDER)
            setPadding(dp(14), dp(12), dp(14), dp(12))
        }

        configErrorText = TextView(this).apply {
            setTextColor(COLOR_ERROR)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(0, dp(10), 0, 0)
            visibility = View.GONE
        }

        connectButton = Button(this).apply {
            text = "连接并保存"
            isAllCaps = false
            setTextColor(COLOR_ACCENT_FG)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            setTypeface(null, Typeface.BOLD)
            background = roundedBox(COLOR_ACCENT, dp(12))
            setOnClickListener { verifyAndSaveServerUrl() }
        }

        cancelConfigButton = Button(this).apply {
            text = "返回"
            isAllCaps = false
            setTextColor(COLOR_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            background = null
            visibility = View.GONE
            setOnClickListener {
                configOverlay.visibility = View.GONE
                refreshPictureInPicture()
                if (errorOverlay.visibility != View.VISIBLE) {
                    webView.visibility = View.VISIBLE
                }
            }
        }

        card.addView(title)
        card.addView(desc)
        card.addView(
            urlInput,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)),
        )
        card.addView(configErrorText)
        card.addView(
            connectButton,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(46)).apply {
                topMargin = dp(16)
            },
        )
        card.addView(
            cancelConfigButton,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42)).apply {
                topMargin = dp(6)
            },
        )

        outer.addView(
            card,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT),
        )
        scroll.addView(outer)
        return scroll
    }

    /** 构建断连时的原生重试与切换服务器页面。 */
    private fun buildErrorOverlay(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(COLOR_BG)
            setPadding(dp(28), dp(32), dp(28), dp(32))
            visibility = View.GONE
        }

        val title = TextView(this).apply {
            text = "连接失败"
            setTextColor(COLOR_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 19f)
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
        }

        errorMessageText = TextView(this).apply {
            setTextColor(COLOR_MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, dp(22))
        }

        val retryBtn = Button(this).apply {
            text = "重新连接"
            isAllCaps = false
            setTextColor(COLOR_ACCENT_FG)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            setTypeface(null, Typeface.BOLD)
            background = roundedBox(COLOR_ACCENT, dp(12))
            setOnClickListener {
                if (currentServerUrl.isNotBlank()) {
                    loadRemoteApp(currentServerUrl)
                } else {
                    showConfigOverlay(allowCancel = false)
                }
            }
        }

        val changeBtn = Button(this).apply {
            text = "修改服务器地址"
            isAllCaps = false
            setTextColor(COLOR_TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            background = roundedBox(COLOR_SURFACE, dp(12), COLOR_BORDER)
            setOnClickListener { showConfigOverlay(allowCancel = true) }
        }

        layout.addView(title)
        layout.addView(errorMessageText)
        layout.addView(
            retryBtn,
            LinearLayout.LayoutParams(dp(200), dp(44)),
        )
        layout.addView(
            changeBtn,
            LinearLayout.LayoutParams(dp(200), dp(44)).apply {
                topMargin = dp(10)
            },
        )
        return layout
    }

    /** 校验用户输入的桌面端地址连通性并保存加载。 */
    private fun verifyAndSaveServerUrl() {
        if (isVerifying) return
        val normalized = normalizeServerUrl(urlInput.text?.toString().orEmpty())
        if (normalized == null) {
            showConfigError("地址格式无效，请输入如 http://192.168.1.10:3456 的局域网地址")
            return
        }

        isVerifying = true
        configErrorText.visibility = View.GONE
        connectButton.isEnabled = false
        connectButton.text = "正在连接…"

        ioExecutor.execute {
            val checkError = probeServerHealth(normalized)
            mainHandler.post {
                isVerifying = false
                connectButton.isEnabled = true
                connectButton.text = "连接并保存"

                if (checkError != null) {
                    showConfigError(checkError)
                } else {
                    saveServerUrl(normalized)
                    currentServerUrl = normalized
                    loadRemoteApp(normalized)
                }
            }
        }
    }

    /** 请求 `/api/capabilities` 验证目标地址是否为有效的 DashPlayer 电脑端服务。 */
    private fun probeServerHealth(origin: String): String? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$origin/api/capabilities").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5000
                readTimeout = 5000
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                return "服务响应异常（HTTP $code）"
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            if (!body.contains("\"capabilities\"")) {
                return "目标地址不是有效的 DashPlayer 电脑端服务"
            }
            null
        } catch (err: Exception) {
            val detail = err.message?.takeIf { it.isNotBlank() } ?: "请确认电脑端已开启手机访问且在同一局域网"
            "连接失败：$detail"
        } finally {
            conn?.disconnect()
        }
    }

    /** 在 WebView 中加载远端电脑托管的手机网页版。 */
    private fun loadRemoteApp(origin: String) {
        configOverlay.visibility = View.GONE
        errorOverlay.visibility = View.GONE
        webView.visibility = View.VISIBLE

        videoPlaying = false
        refreshPictureInPicture()
        val shared = pendingSharedUrl
        pendingSharedUrl = null
        val targetUrl = if (!shared.isNullOrBlank()) {
            val encoded = URLEncoder.encode(shared, Charsets.UTF_8.name())
            "$origin/#/download?url=$encoded"
        } else {
            "$origin/"
        }
        webView.loadUrl(targetUrl)
    }

    /** 打开服务器配置并暂停自动小窗。 */
    private fun showConfigOverlay(allowCancel: Boolean) {
        urlInput.setText(currentServerUrl)
        urlInput.setSelection(urlInput.text.length)
        configErrorText.visibility = View.GONE
        cancelConfigButton.visibility = if (allowCancel && currentServerUrl.isNotBlank()) View.VISIBLE else View.GONE
        configOverlay.visibility = View.VISIBLE
        refreshPictureInPicture()
    }

    private fun showConfigError(message: String) {
        configErrorText.text = message
        configErrorText.visibility = View.VISIBLE
    }

    /** 页面加载失败时清除旧页面的播放标记。 */
    private fun showErrorOverlay(message: String) {
        videoPlaying = false
        refreshPictureInPicture()
        errorMessageText.text = "$message\n当前地址：$currentServerUrl"
        errorOverlay.visibility = View.VISIBLE
        webView.visibility = View.INVISIBLE
    }

    /**
     * 从多路系统源读取当前物理挖孔与系统栏边距（像素），四边取最大值：
     * 1. `ViewCompat.getRootWindowInsets(view)?.displayCutout`
     * 2. API 29+ `Display.getCutout()`（含 API 31+ `boundingRectLeft/Top/Right/Bottom`，适配平板横屏挖孔）
     * 3. API 30+ `WindowInsets.getInsetsIgnoringVisibility(WindowInsets.Type.displayCutout())`
     * 4. `WindowInsetsCompat.Type.systemBars()`
     */
    private fun refreshSafeAreaInsets() {
        val view = rootContainer
        var left = 0
        var top = 0
        var right = 0
        var bottom = 0

        val rootCompatInsets = ViewCompat.getRootWindowInsets(view)
        rootCompatInsets?.getInsets(WindowInsetsCompat.Type.systemBars())?.let { sys ->
            left = maxOf(left, sys.left)
            top = maxOf(top, sys.top)
            right = maxOf(right, sys.right)
            bottom = maxOf(bottom, sys.bottom)
        }
        rootCompatInsets?.displayCutout?.let { cutout ->
            left = maxOf(left, cutout.safeInsetLeft)
            top = maxOf(top, cutout.safeInsetTop)
            right = maxOf(right, cutout.safeInsetRight)
            bottom = maxOf(bottom, cutout.safeInsetBottom)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val display: Display? = view.display
                ?: getSystemService(DisplayManager::class.java)?.getDisplay(Display.DEFAULT_DISPLAY)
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

        val density = resources.displayMetrics.density.coerceAtLeast(1f)
        safeTopDp = top / density
        safeRightDp = right / density
        safeBottomDp = bottom / density
        safeLeftDp = left / density
        injectSafeAreaCssVars()
    }

    /**
     * 监听系统栏、布局变化与屏幕旋转事件，实时刷新四向安全区并注入网页 `--safe-*` CSS 变量。
     */
    private fun setupDisplayCutoutInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { _, windowInsets ->
            rootContainer.post { refreshSafeAreaInsets() }
            windowInsets
        }
        rootContainer.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            refreshSafeAreaInsets()
        }

        val listener = object : DisplayManager.DisplayListener {
            override fun onDisplayAdded(displayId: Int) = Unit
            override fun onDisplayRemoved(displayId: Int) = Unit
            override fun onDisplayChanged(displayId: Int) {
                rootContainer.post {
                    ViewCompat.requestApplyInsets(rootContainer)
                    refreshSafeAreaInsets()
                }
            }
        }
        displayListener = listener
        getSystemService(DisplayManager::class.java)?.registerDisplayListener(listener, mainHandler)

        ViewCompat.requestApplyInsets(rootContainer)
        rootContainer.post { refreshSafeAreaInsets() }
    }

    /** 将原生四向安全区写入网页 `:root` 的 `--safe-*` CSS 变量。 */
    private fun injectSafeAreaCssVars() {
        val js = """
            (function() {
                var r = document.documentElement;
                if (!r) return;
                r.style.setProperty('--safe-top', '${safeTopDp}px');
                r.style.setProperty('--safe-right', '${safeRightDp}px');
                r.style.setProperty('--safe-bottom', '${safeBottomDp}px');
                r.style.setProperty('--safe-left', '${safeLeftDp}px');
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
    }

    /** 配置系统返回键行为：优先退出全屏、关闭配置页、回退网页历史。 */
    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                /** 退出配置页后重新按播放状态启用小窗。 */
                override fun handleOnBackPressed() {
                    if (customView != null) {
                        exitFullscreenVideo()
                        return
                    }
                    if (configOverlay.visibility == View.VISIBLE && currentServerUrl.isNotBlank()) {
                        configOverlay.visibility = View.GONE
                        refreshPictureInPicture()
                        return
                    }
                    val currentUrl = webView.url.orEmpty()
                    val isHome = currentUrl.endsWith("/") || currentUrl.endsWith("#/") || currentUrl.endsWith("#")
                    if (!isHome && webView.canGoBack()) {
                        webView.goBack()
                        return
                    }
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            },
        )
    }

    private fun exitFullscreenVideo() {
        val view = customView ?: return
        fullscreenContainer.removeView(view)
        fullscreenContainer.visibility = View.GONE
        customView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        setImmersiveSystemBars(false)
    }

    private fun setImmersiveSystemBars(immersive: Boolean) {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (immersive) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun readSavedServerUrl(): String {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_SERVER_URL, "")
            ?.trim()
            .orEmpty()
    }

    private fun saveServerUrl(url: String) {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SERVER_URL, url)
            .apply()
    }

    private fun normalizeServerUrl(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        val withScheme = if (trimmed.startsWith("http://", ignoreCase = true) ||
            trimmed.startsWith("https://", ignoreCase = true)
        ) {
            trimmed
        } else {
            "http://$trimmed"
        }
        return try {
            val uri = URI(withScheme)
            val scheme = uri.scheme?.lowercase()
            if (scheme != "http" && scheme != "https") return null
            val host = uri.host?.takeIf { it.isNotBlank() } ?: return null
            val portPart = if (uri.port > 0) ":${uri.port}" else ""
            "$scheme://$host$portPart"
        } catch (_: Exception) {
            null
        }
    }

    private fun extractSharedUrl(intent: Intent?): String? {
        if (intent?.action != Intent.ACTION_SEND) return null
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim() ?: return null
        val match = Regex("""https?://\S+""").find(text)?.value
        return match ?: Uri.parse(text).takeIf { it.scheme == "http" || it.scheme == "https" }?.toString()
    }

    private fun roundedBox(fillColor: Int, radiusPx: Int, strokeColor: Int? = null): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radiusPx.toFloat()
            setColor(fillColor)
            if (strokeColor != null) {
                setStroke(dp(1), strokeColor)
            }
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics,
        ).toInt()
    }

    /** 为手机网页提供服务器配置、触觉反馈和播放状态同步。 */
    private inner class NativeBridge {
        /** 仅为当前可见的服务器页面提供轻触反馈，遵守设备触觉设置。 */
        @JavascriptInterface
        fun tapFeedback() {
            mainHandler.post {
                if (isDestroyed || isFinishing || !webView.hasWindowFocus() || !webView.isShown) return@post
                if (!webView.url.orEmpty().startsWith("$currentServerUrl/")) return@post
                webView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            }
        }

        /** 只接受当前配置服务器的播放页和漫游页发来的播放状态。 */
        @JavascriptInterface
        fun setVideoPlaying(playing: Boolean) {
            mainHandler.post {
                if (isDestroyed || isFinishing) return@post
                val url = webView.url.orEmpty()
                val route = Uri.parse(url).fragment.orEmpty().substringBefore('?')
                videoPlaying = playing && url.startsWith("$currentServerUrl/") &&
                    (route.startsWith("/watch/") || route == "/wander" || route.startsWith("/wander/"))
                refreshPictureInPicture()
            }
        }

        @JavascriptInterface
        fun openServerConfig() {
            mainHandler.post {
                showConfigOverlay(allowCancel = true)
            }
        }
    }
}
