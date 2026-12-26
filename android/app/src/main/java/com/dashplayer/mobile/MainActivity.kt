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
        const val COLOR_BG = 0xFF111216.toInt()
        const val COLOR_SURFACE = 0xFF1C1E24.toInt()
        const val COLOR_BORDER = 0x14FFFFFF
        const val COLOR_TEXT = 0xFFF4F4F6.toInt()
        const val COLOR_MUTED = 0xFFAAADB8.toInt()
        const val COLOR_ACCENT = 0xFFFFCA42.toInt()
        const val COLOR_ACCENT_FG = 0xFF29200E.toInt()
        const val COLOR_ERROR = 0xFFFF8880.toInt()
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var configOverlay: ScrollView
    private lateinit var statusOverlay: ScrollView
    private lateinit var statusTitle: TextView
    private lateinit var statusAddress: EditText
    private val statusStar by lazy { ConnectionStar(this) }
    private lateinit var retryButton: Button
    private var loading = false
    private val pageTimeout = Runnable {
        if (loading) {
            showErrorOverlay("连接超时了，请检查电脑是否在线。\n确认手机和电脑连上了同一网络。")
            webView.stopLoading()
        }
    }

    private lateinit var urlInput: EditText
    private lateinit var configHint: TextView
    private lateinit var connectButton: Button
    private lateinit var cancelConfigButton: Button
    private lateinit var statusHint: TextView

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var currentServerUrl: String = ""
    private var pendingSharedUrl: String? = null
    private var verificationId = 0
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
        val playing = videoPlaying && configOverlay.visibility != View.VISIBLE && statusOverlay.visibility != View.VISIBLE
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
            statusOverlay.visibility != View.VISIBLE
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

    /** 启动时按已保存地址连接，首次使用直接显示配置页。 */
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
        mainHandler.removeCallbacks(pageTimeout)
        ioExecutor.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }

    /** 在网页和全屏视频之间放置连接状态页与地址表单。 */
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
                /** 只在当前服务加载成功后撤下连接页，忽略失败后浏览器补发的完成事件。 */
                override fun onPageFinished(view: WebView, url: String) {
                    if (!url.startsWith("$currentServerUrl/")) return
                    injectSafeAreaCssVars()
                    if (!loading) return
                    loading = false
                    mainHandler.removeCallbacks(pageTimeout)
                    pendingSharedUrl = null
                    statusOverlay.visibility = View.GONE
                    syncStatusBarIcons()
                    refreshPictureInPicture()
                }

                /** 仅主文档断连时提示重试，图片和视频加载失败不打断网页。 */
                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame && request.url.toString().startsWith("$currentServerUrl/") &&
                        (loading || statusOverlay.visibility != View.VISIBLE)) {
                        showErrorOverlay("请确认电脑端已开启「手机访问」，\n并且手机和电脑连上了同一网络。")
                    }
                }

                /** 电脑端返回错误页面时保留重试入口。 */
                override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: android.webkit.WebResourceResponse) {
                    if (request.isForMainFrame && request.url.toString().startsWith("$currentServerUrl/")) {
                        showErrorOverlay("电脑端返回错误（${response.statusCode}）。请检查地址或重启手机访问服务。")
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
        statusOverlay = buildStatusOverlay()

        val matchParent = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        rootContainer.addView(webView, matchParent)
        rootContainer.addView(statusOverlay, matchParent)
        rootContainer.addView(configOverlay, matchParent)
        rootContainer.addView(fullscreenContainer, matchParent)
    }

    /** 将小星星与连接内容组合成自适应页面，避开键盘和系统栏。 */
    private fun connectionPage(star: ConnectionStar, content: LinearLayout.() -> Unit): ScrollView {
        val column = object : LinearLayout(this) {
            /** 限制平板和横屏时的行宽，窄屏使用全部可用空间。 */
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val width = MeasureSpec.getSize(widthMeasureSpec).coerceAtMost(dp(352))
                super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), heightMeasureSpec)
            }
        }.apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            content()
        }
        val outer = object : LinearLayout(this) {
            /** 宽屏把形象放在表单左侧，避免操作按钮被挤出可视区。 */
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val wide = MeasureSpec.getSize(widthMeasureSpec) >= dp(620)
                orientation = if (wide) HORIZONTAL else VERTICAL
                (star.layoutParams as LayoutParams).rightMargin = if (wide) dp(44) else 0
                super.onMeasure(widthMeasureSpec, heightMeasureSpec)
            }
        }.apply {
            gravity = Gravity.CENTER
            setPadding(dp(24), dp(16), dp(24), dp(16))
            addView(star, dp(140), dp(140))
            addView(column)
        }
        return ScrollView(this).apply {
            setBackgroundColor(COLOR_BG)
            isFillViewport = true
            visibility = View.GONE
            addView(outer)
            isClickable = true
        }
    }

    /** 创建标题、正文或辅助说明，字号跟随系统缩放。 */
    private fun label(value: String, size: Float, color: Int = COLOR_MUTED, bold: Boolean = false) =
        TextView(this).apply {
            gravity = Gravity.CENTER
            text = value
            textSize = size
            setTextColor(color)
            if (bold) setTypeface(null, Typeface.BOLD)
            setLineSpacing(dp(4).toFloat(), 1f)
        }

    /** 统一主次操作的触控区域和按压反馈。 */
    private fun action(title: String, primary: Boolean, click: () -> Unit) = Button(this).apply {
        text = title
        textSize = 15f
        stateListAnimator = null
        isAllCaps = false
        setTextColor(if (primary) COLOR_ACCENT_FG else COLOR_TEXT)
        background = android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(if (primary) 0x24000000 else 0x14FFFFFF),
            roundedBox(if (primary) COLOR_ACCENT else COLOR_BG, dp(14)), null,
        )
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(if (primary) 24 else 4) }
        minHeight = dp(50)
        setOnClickListener { click() }
    }

    /** 各状态共享标题、两行说明和地址栏，避免切换时改变整页的居中位置。 */
    private fun LinearLayout.addConnectionFields(title: TextView, hint: TextView, address: EditText) {
        addView(title, -1, -2)
        addView(hint.apply {
            minLines = 2
            setPadding(0, dp(10), 0, dp(26))
        }, -1, -2)
        addView(label("电脑端地址", 14f, COLOR_TEXT, true).apply {
            gravity = Gravity.START
            setPadding(dp(2), 0, 0, dp(8))
        }, -1, -2)
        addView(address, -1, -2)
    }

    /** 展示和编辑使用相同的地址栏，查看状态下点击地址即可进入编辑。 */
    private fun addressField(editable: Boolean) = EditText(this).apply {
        hint = "例如 192.168.1.10:27182"
        setHintTextColor(COLOR_MUTED)
        setTextColor(COLOR_TEXT)
        textSize = 16f
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        isSingleLine = true
        background = android.graphics.drawable.StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), roundedBox(COLOR_SURFACE, dp(14), COLOR_ACCENT))
            addState(intArrayOf(), roundedBox(COLOR_SURFACE, dp(14), COLOR_BORDER))
        }
        setPadding(dp(16), dp(16), dp(16), dp(16))
        if (!editable) {
            isFocusable = false
            isCursorVisible = false
            setOnClickListener { showConfigOverlay(allowCancel = true) }
            return@apply
        }
        imeOptions = android.view.inputmethod.EditorInfo.IME_ACTION_GO
        setOnEditorActionListener { _, id, _ ->
            if (id != android.view.inputmethod.EditorInfo.IME_ACTION_GO) false
            else { verifyAndSaveServerUrl(); true }
        }
    }

    /** 校验提示原位替换说明，首次使用时保留返回按钮占位。 */
    private fun buildConfigOverlay() = connectionPage(ConnectionStar(this)) {
        urlInput = addressField(editable = true)
        configHint = label(getString(R.string.connection_config_hint), 14f)
        addConnectionFields(label("连接 DashPlayer", 22f, COLOR_TEXT, true), configHint, urlInput)
        connectButton = action("连接电脑", true) { verifyAndSaveServerUrl() }
        cancelConfigButton = action("返回", false) { closeConfig() }
        addView(connectButton)
        addView(cancelConfigButton)
    }

    /** 等待和重试共用一个主按钮，修改地址始终留在同一位置。 */
    private fun buildStatusOverlay() = connectionPage(statusStar) {
        statusTitle = label("", 22f, COLOR_TEXT, true)
        statusHint = label("", 14f)
        statusAddress = addressField(editable = false)
        addConnectionFields(statusTitle, statusHint, statusAddress)
        retryButton = action("重新连接", true) { loadRemoteApp(currentServerUrl) }
        addView(retryButton)
        addView(action("修改地址", false) { showConfigOverlay(allowCancel = true) })
    }

    /** 退出配置时使未完成的校验失效，避免旧请求覆盖新地址。 */
    private fun closeConfig() {
        verificationId++
        setVerifying(false)
        configOverlay.visibility = View.GONE
        syncStatusBarIcons()
        WindowCompat.getInsetsController(window, rootContainer).hide(WindowInsetsCompat.Type.ime())
        refreshPictureInPicture()
    }

    /** 校验期间禁止改写正在提交的地址。 */
    private fun setVerifying(active: Boolean) {
        isVerifying = active
        urlInput.isEnabled = !active
        connectButton.isEnabled = !active
        connectButton.text = if (active) "正在连接…" else "连接电脑"
    }

    /** 校验用户输入的桌面端地址连通性并保存加载。 */
    private fun verifyAndSaveServerUrl() {
        if (isVerifying) return
        val normalized = normalizeServerUrl(urlInput.text?.toString().orEmpty())
        if (normalized == null) {
            showConfigError("请输入电脑端显示的地址，例如 192.168.1.10:27182")
            return
        }

        val attempt = ++verificationId
        setVerifying(true)
        configHint.setText(R.string.connection_config_hint)
        configHint.setTextColor(COLOR_MUTED)
        WindowCompat.getInsetsController(window, rootContainer).hide(WindowInsetsCompat.Type.ime())
        ioExecutor.execute {
            val checkError = probeServerHealth(normalized)
            mainHandler.post {
                if (isDestroyed || isFinishing || attempt != verificationId) return@post
                setVerifying(false)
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
        } catch (_: Exception) {
            "无法连接，请检查地址和网络，并确认电脑端已开启手机访问。"
        } finally {
            conn?.disconnect()
        }
    }

    /** 加载时禁用原位的重试按钮，超时后保留分享内容供重试。 */
    private fun loadRemoteApp(origin: String) {
        closeConfig()
        loading = true
        statusTitle.text = "正在连接电脑…"
        statusAddress.setText(origin)
        statusStar.show(ConnectionStar.Pose.WAITING)
        statusHint.setText(R.string.connection_waiting_hint)
        retryButton.isEnabled = false
        retryButton.text = "连接中…"
        retryButton.alpha = 0.55f
        statusOverlay.visibility = View.VISIBLE
        syncStatusBarIcons()
        mainHandler.removeCallbacks(pageTimeout)
        mainHandler.postDelayed(pageTimeout, 6000)

        videoPlaying = false
        refreshPictureInPicture()
        val shared = pendingSharedUrl
        val targetUrl = if (!shared.isNullOrBlank()) {
            val encoded = URLEncoder.encode(shared, Charsets.UTF_8.name())
            "$origin/#/download?url=$encoded"
        } else {
            "$origin/"
        }
        webView.loadUrl(targetUrl)
    }

    /** 打开服务器配置，首次连接时隐藏返回操作并保留占位。 */
    private fun showConfigOverlay(allowCancel: Boolean) {
        urlInput.setText(currentServerUrl)
        urlInput.setSelection(urlInput.text.length)
        configHint.setText(R.string.connection_config_hint)
        configHint.setTextColor(COLOR_MUTED)
        cancelConfigButton.visibility = if (allowCancel && currentServerUrl.isNotBlank()) View.VISIBLE else View.INVISIBLE
        configOverlay.visibility = View.VISIBLE
        syncStatusBarIcons()
        refreshPictureInPicture()
    }

    /** 在原说明区域显示校验错误，保持输入框和操作位置稳定。 */
    private fun showConfigError(message: String) {
        configHint.text = message
        configHint.setTextColor(COLOR_ERROR)
    }

    /** 失败后保持已保存的地址和待分享链接，等待用户重试。 */
    private fun showErrorOverlay(message: String) {
        loading = false
        mainHandler.removeCallbacks(pageTimeout)
        videoPlaying = false
        statusTitle.text = "未能连接电脑"
        statusAddress.setText(currentServerUrl)
        statusStar.show(ConnectionStar.Pose.ERROR)
        statusHint.text = message
        retryButton.isEnabled = true
        retryButton.text = "重新连接"
        retryButton.alpha = 1f
        statusOverlay.visibility = View.VISIBLE
        syncStatusBarIcons()
        refreshPictureInPicture()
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
     * 统一更新连接页边距和网页安全区，适配键盘、系统栏和屏幕旋转。
     */
    private fun setupDisplayCutoutInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { _, windowInsets ->
            // 提前同步隐藏页面的边距，避免切换时等下一次系统通知才对齐。
            val edges = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            configOverlay.setPadding(edges.left, edges.top, edges.right, edges.bottom)
            statusOverlay.setPadding(edges.left, edges.top, edges.right, edges.bottom)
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
                /** 关闭配置页时返回连接状态，避免退回浏览器错误页。 */
                override fun handleOnBackPressed() {
                    if (customView != null) {
                        exitFullscreenVideo()
                        return
                    }
                    if (configOverlay.visibility == View.VISIBLE && currentServerUrl.isNotBlank()) {
                        closeConfig()
                        return
                    }
                    val currentUrl = webView.url.orEmpty()
                    val isHome = currentUrl.endsWith("/") || currentUrl.endsWith("#/") || currentUrl.endsWith("#")
                    if (statusOverlay.visibility != View.VISIBLE && !isHome && webView.canGoBack()) {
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

    /** 补全省略的协议，只保留主机和有效端口。 */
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
            if (uri.port == 0 || uri.port > 65535) return null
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

    private var lightPage = false

    /** 系统栏底色由网页绘制，原生连接和配置页始终是深色背景。 */
    private fun syncStatusBarIcons() {
        WindowCompat.getInsetsController(window, rootContainer).isAppearanceLightStatusBars =
            lightPage && configOverlay.visibility != View.VISIBLE && statusOverlay.visibility != View.VISIBLE
    }

    /** 为手机网页提供服务器配置、状态栏配色、触觉反馈和播放状态同步。 */
    private inner class NativeBridge {
        /** 仅接收已连接页面的背景明暗状态，浅色背景配深色图标。 */
        @JavascriptInterface
        fun setLightStatusBar(light: Boolean) {
            mainHandler.post {
                if (!webView.url.orEmpty().startsWith("$currentServerUrl/")) return@post
                lightPage = light
                syncStatusBarIcons()
            }
        }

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
