import { useCallback, useEffect, useRef, useState } from 'react';
import { usePlayerState } from '@/fronted/features/player/playerState';
import useChatPanel from '@/fronted/features/chat/chatStore';
import { getRendererLogger } from '@/fronted/log/simple-logger';

const logger = getRendererLogger('OriginalAudioPreview');

/**
 * 独立视频原声片段试听控制器。
 *
 * 说明：内部维护一个离屏 `<video>` 元素播放 `[startTime, endTime]` 区间原声，
 * 避免与主播放器的 `PlayerEngine` 进度同步、看门狗和循环状态互相干扰。
 */
export function useOriginalAudioPreview() {
    const src = usePlayerState((state) => state.src);
    const learningVisible = useChatPanel((state) => state.learningVisible);
    const videoElRef = useRef<HTMLVideoElement | null>(null);
    const rangeEndRef = useRef<number | null>(null);
    const pollTimerRef = useRef<number | null>(null);
    const [playingState, setPlayingState] = useState<{ src: string; key: string } | null>(null);

    const effectivePlayingKey = learningVisible && src && playingState?.src === src
        ? playingState.key
        : null;

    const clearPollTimer = useCallback(() => {
        if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
        }
    }, []);

    const pauseElementOnly = useCallback(() => {
        clearPollTimer();
        rangeEndRef.current = null;
        const video = videoElRef.current;
        if (video && !video.paused) {
            video.pause();
        }
    }, [clearPollTimer]);

    /** 立即停止当前原声片段试听。 */
    const stop = useCallback(() => {
        pauseElementOnly();
        setPlayingState(null);
    }, [pauseElementOnly]);

    // 维护离屏媒体元素并随 src 同步，卸载时释放资源
    useEffect(() => {
        if (typeof document === 'undefined') {
            return undefined;
        }
        const video = document.createElement('video');
        video.preload = 'auto';
        video.playsInline = true;
        if (src) {
            video.src = src;
        }
        videoElRef.current = video;

        return () => {
            pauseElementOnly();
            video.removeAttribute('src');
            video.load();
            videoElRef.current = null;
        };
    }, [pauseElementOnly, src]);

    // 学习页关闭时立即停止外部媒体元素播放（状态由 effectivePlayingKey 自动收起）
    useEffect(() => {
        if (!learningVisible) {
            pauseElementOnly();
        }
    }, [learningVisible, pauseElementOnly]);

    /**
     * 播放或切换停止指定时间区间的视频原声。
     *
     * @param key 当前触发源的唯一标识（同一 key 再次点击即停止）。
     * @param startTime 起始时间（秒）。
     * @param endTime 结束时间（秒）。
     */
    const playRange = useCallback(async (key: string, startTime: number, endTime: number) => {
        if (effectivePlayingKey === key) {
            stop();
            return;
        }
        const video = videoElRef.current;
        if (!video || !src) {
            return;
        }
        clearPollTimer();
        const safeStart = Math.max(0, startTime);
        const safeEnd = Math.max(safeStart + 0.3, endTime);
        rangeEndRef.current = safeEnd;
        setPlayingState({ src, key });

        try {
            video.currentTime = safeStart;
            await video.play();
            pollTimerRef.current = window.setInterval(() => {
                const current = videoElRef.current;
                const targetEnd = rangeEndRef.current;
                if (!current || targetEnd === null) {
                    return;
                }
                if (current.currentTime >= targetEnd || current.ended) {
                    stop();
                }
            }, 60);
        } catch (error) {
            logger.warn('failed to preview original audio', {
                error: error instanceof Error ? error.message : String(error),
            });
            stop();
        }
    }, [clearPollTimer, effectivePlayingKey, src, stop]);

    return {
        canPreview: Boolean(src),
        playingKey: effectivePlayingKey,
        playRange,
        stop,
    };
}
