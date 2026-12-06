package com.dashplayer.mobile.ui.components

import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** 时间桶宽度（秒），与桌面端 `SrtTender` 保持一致。 */
private const val GROUP_SECONDS = 10.0

/**
 * 字幕时间轴索引：按 10 秒分桶并缓存上一次命中的下标，支持将句间空隙归属上一句，
 * 并提供跳句预卷（preroll）保护，避免刚跳句时时间点暂落在上一句尾部造成下标回弹。
 *
 * @property ranges 每句字幕对应的 `(start, end)` 时间范围（单位：秒）。
 */
class SubtitleTimeIndex(private val ranges: List<Pair<Double, Double>>) {

    private val buckets = HashMap<Int, MutableList<Int>>()
    private var cacheIndex: Int? = null
    private var backupIndex: Int = 0

    init {
        for (index in ranges.indices) {
            val s = start(index)
            val e = end(index)
            val n = nextStart(index)
            val minBucket = floor(min(s, n) / GROUP_SECONDS).toInt()
            val maxBucket = floor(max(e, n) / GROUP_SECONDS).toInt()
            for (bucket in minBucket..maxBucket) {
                val group = buckets.getOrPut(bucket) { ArrayList() }
                // 后写入的放前面，重叠时优先命中较晚的字幕句
                group.add(0, index)
            }
        }
    }

    /**
     * 查找指定播放时间对应的字幕下标。
     *
     * @param timeSec 当前播放位置，单位秒。
     * @return 命中的字幕下标；若字幕列表为空则返回 `-1`。
     */
    fun getIndexByTime(timeSec: Double): Int {
        if (ranges.isEmpty()) return -1

        val cached = cacheIndex
        if (cached != null && isCurrent(cached, timeSec)) {
            backupIndex = cached
            return cached
        }

        val bucketKey = floor(timeSec / GROUP_SECONDS).toInt()
        val bucket = buckets[bucketKey]
        if (bucket != null) {
            for (index in bucket) {
                if (isCurrent(index, timeSec)) {
                    cacheIndex = index
                    backupIndex = index
                    return index
                }
            }
        }
        return backupIndex
    }

    /**
     * 带跳句预卷保护的下标解析。
     *
     * 跳句时播放器常提前 `0.08~0.15s` 起播，期间位置短暂落在目标句 `start` 之前。
     * 若此时直接交还给时间轴索引，会把 `currentIndex` 弹回上一句并触发误判；
     * 因此在时间真正越过目标句 `start` 前锁定返回 `seekTargetIndex`。
     *
     * @param timeSec 当前播放时间（秒）。
     * @param seekTargetIndex 正在进行的程序化跳句目标下标；为空表示无锁定。
     * @return `(解析出的当前下标, 仍需继续锁定的目标下标)`。
     */
    fun resolveWithSeekGuard(
        timeSec: Double,
        seekTargetIndex: Int?,
    ): Pair<Int, Int?> {
        if (seekTargetIndex != null && seekTargetIndex in ranges.indices) {
            if (timeSec < start(seekTargetIndex)) {
                return seekTargetIndex to seekTargetIndex
            }
        }
        return getIndexByTime(timeSec) to null
    }

    /**
     * 获取指定句规范化后的起始时间（兼容 `start > end` 的异常数据）。
     *
     * @param index 字幕下标。
     * @return 起始时间（秒）。
     */
    fun startOf(index: Int): Double = start(index)

    /**
     * 获取指定句规范化后的结束时间（兼容 `start > end` 的异常数据）。
     *
     * @param index 字幕下标。
     * @return 结束时间（秒）。
     */
    fun endOf(index: Int): Double = end(index)

    private fun start(index: Int): Double {
        val pair = ranges[index]
        return min(pair.first, pair.second)
    }

    private fun end(index: Int): Double {
        val pair = ranges[index]
        return max(pair.first, pair.second)
    }

    private fun nextStart(index: Int): Double {
        return start(min(index + 1, ranges.lastIndex))
    }

    private fun isCurrent(index: Int, timeSec: Double): Boolean {
        val s = min(min(start(index), end(index)), nextStart(index))
        val e = max(max(start(index), end(index)), nextStart(index))
        return timeSec >= s && timeSec <= e
    }
}
