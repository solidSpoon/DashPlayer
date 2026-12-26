package com.dashplayer.mobile

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.view.View
import android.view.animation.LinearInterpolator

/** 连接页共用的电脑和小星星。每张帧图按八列四行排列，切换时只保留当前动作。 */
class ConnectionStar(context: Context) : View(context) {
    /** 每个动作的资源和单轮毫秒数。待机和等待循环，欢迎结束后进入待机。 */
    enum class Pose(val sheet: Int, val durationMs: Long) {
        WELCOME(R.drawable.star_connection_welcome_frames, 1450),
        REST(R.drawable.star_connection_rest_frames, 4300),
        WAITING(R.drawable.star_connection_waiting_frames, 1720),
        SUCCESS(R.drawable.star_connection_success_frames, 1350),
        ERROR(R.drawable.star_connection_error_frames, 1100),
    }

    private var pose = Pose.WELCOME
    private var waitingAfterGreeting = false
    private var image: Bitmap? = null
    private var animation: ValueAnimator? = null
    private var completion: (() -> Unit)? = null
    private val source = Rect()
    private val destination = Rect()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)

    /** 切换动作会撤销旧回调。校验和加载共用等待动作，不从头重播。 */
    fun show(next: Pose) {
        completion = null
        waitingAfterGreeting = next == Pose.WAITING && pose == Pose.WELCOME && animation != null
        if (waitingAfterGreeting) return
        if (next == pose && image != null) return
        pose = next
        if (isShown) render()
    }

    /** 当前动作自然播完才交接；没有动画时立即交接，不依赖固定延时。 */
    fun afterCycle(action: () -> Unit) {
        if (animation == null) action() else completion = action
    }

    /** 手动返回、编辑地址或开始新请求时，先撤销旧请求的后续动作。 */
    fun clearCompletion() {
        completion = null
    }

    /** 页面不可见时停止绘制，恢复后按当前状态继续，避免后台计时直接跳过成功动作。 */
    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        stop()
        if (isVisible) render() else image = null
    }

    /** 先移除结束监听，避免主动取消被当成自然播完。 */
    private fun stop() {
        animation?.removeAllListeners()
        animation?.cancel()
        animation = null
    }

    /** 为新动作读取帧图，系统关闭动效时仅绘制末帧。 */
    private fun render() {
        stop()
        image = BitmapFactory.decodeResource(resources, pose.sheet)
        if (ValueAnimator.areAnimatorsEnabled()) {
            playCycle()
        } else {
            selectFrame(31)
            finishCycle()
        }
    }

    /** 单轮结束后再决定是否继续，避免循环中途切到成功或失败。 */
    private fun playCycle() {
        val player = ValueAnimator.ofInt(0, 32)
        animation = player
        player.duration = pose.durationMs
        player.interpolator = LinearInterpolator()
        player.addUpdateListener { selectFrame((it.animatedValue as Int).coerceAtMost(31)) }
        player.addListener(object : AnimatorListenerAdapter() {
            /** 只处理自然结束的轮次。 */
            override fun onAnimationEnd(animation: Animator) {
                this@ConnectionStar.animation = null
                finishCycle()
            }
        })
        player.start()
    }

    /** 优先执行待处理的连接结果，否则继续待机或等待。 */
    private fun finishCycle() {
        // 用户一进页面就点连接时，网络照常请求，结果留到等待动作结束再显示。
        if (waitingAfterGreeting) {
            waitingAfterGreeting = false
            pose = Pose.WAITING
            render()
            return
        }
        val action = completion
        completion = null
        if (action != null) {
            action()
        } else if (ValueAnimator.areAnimatorsEnabled()) {
            when (pose) {
                Pose.WELCOME -> show(Pose.REST)
                Pose.REST, Pose.WAITING -> playCycle()
                else -> Unit
            }
        }
    }

    /** 根据帧号选取矩形，保留电脑底座和星角共同的地面。 */
    private fun selectFrame(frame: Int) {
        val bitmap = image ?: return
        val w = bitmap.width / 8
        val h = bitmap.height / 4
        val x = frame % 8 * w
        val y = frame / 8 * h
        source.set(x, y, x + w, y + h)
        invalidate()
    }

    /** 直接绘制当前帧，避免逐帧裁切分配新图片。 */
    override fun onDraw(canvas: Canvas) {
        val bitmap = image ?: return
        destination.set(0, 0, width, height)
        canvas.drawBitmap(bitmap, source, destination, paint)
    }
}
