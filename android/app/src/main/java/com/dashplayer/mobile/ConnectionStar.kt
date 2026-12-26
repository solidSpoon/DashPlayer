package com.dashplayer.mobile

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.view.View
import android.view.animation.LinearInterpolator

/** 使用移动端共用的八列四行帧图，只在连接页面可见时持有图片并播放动画。 */
class ConnectionStar(context: Context) : View(context) {
    /** 配置时打招呼一次，等待时左右张望，失败时歪头。 */
    enum class Pose { WELCOME, WAITING, ERROR }

    private var pose = Pose.WELCOME
    private var image: Bitmap? = null
    private var animation: ValueAnimator? = null
    private val source = Rect()
    private val destination = Rect()
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)

    /** 根据当前连接状态切换动作，重复设置同一动作时保留进度。 */
    fun show(next: Pose) {
        if (pose == next) return
        pose = next
        if (isShown) render(true)
    }

    /** 随页面和窗口可见性释放或恢复动画。 */
    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        render(isVisible)
    }

    /** 系统关闭动画时直接使用静态造型，失败姿态与移动端错误页保持一致。 */
    private fun render(visible: Boolean) {
        animation?.cancel()
        animation = null
        image = null
        if (!visible) return
        val motion = ValueAnimator.areAnimatorsEnabled()
        val resource = when (pose) {
            Pose.WELCOME -> if (motion) R.drawable.star_duet_frames else R.drawable.star_duet
            Pose.WAITING -> if (motion) R.drawable.star_search_frames else R.drawable.star_idle
            Pose.ERROR -> if (motion) R.drawable.star_puzzled_frames else R.drawable.star_idle
        }
        val bitmap = BitmapFactory.decodeResource(resources, resource)
        image = bitmap
        rotation = if (!motion && pose == Pose.ERROR) -14f else 0f
        source.set(0, 0, bitmap.width, bitmap.height)
        if (motion) {
            val side = bitmap.width / 8
            source.set(0, 0, side, side)
            animation = ValueAnimator.ofInt(0, 32).apply {
                duration = when (pose) {
                    Pose.WELCOME -> 1280L
                    Pose.WAITING -> 1920L
                    Pose.ERROR -> 800L
                }
                interpolator = LinearInterpolator()
                if (pose == Pose.WAITING) repeatCount = ValueAnimator.INFINITE
                addUpdateListener {
                    val frame = (it.animatedValue as Int).coerceAtMost(31)
                    source.offsetTo(frame % 8 * side, frame / 8 * side)
                    invalidate()
                }
                start()
            }
        }
        invalidate()
    }

    /** 直接绘制当前帧，避免逐帧裁切分配新图片。 */
    override fun onDraw(canvas: Canvas) {
        val bitmap = image ?: return
        destination.set(0, 0, width, height)
        canvas.drawBitmap(bitmap, source, destination, paint)
    }
}
