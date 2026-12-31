import React from 'react';
import type { MobileSubtitleLine } from '@/common/contracts/mobile-web';
import type { ActivePlaybackMode } from './playbackMode';

/** 逐句训练使用播放器现有的时间轴定位与跳转，所有时间均为秒。 */
interface SentencePlaybackOptions {
    videoRef: React.RefObject<HTMLVideoElement | null>;
    indexRef: React.RefObject<number>;
    lines: MobileSubtitleLine[];
    mode: ActivePlaybackMode;
    paused: boolean;
    dictionaryOpen: boolean;
    onResumeError: (error: Error) => void;
    jump: (index: number, start: number) => void;
}

/**
 * 逐句执行播放模式。手动跳转和切换模式会取消等待并从第一遍开始。
 * 训练模式和查词循环在播放时逐帧检查句末，避免高倍速下低频进度事件跨过短句。
 */
export function useSentencePlayback({ videoRef, indexRef, lines, mode, paused, dictionaryOpen, jump, onResumeError }: SentencePlaybackOptions) {
    // 未查词时为未定义，暂停查词时为空，播放查词时保存所选原句。
    const dictionaryLine = React.useRef<MobileSubtitleLine | null | undefined>(undefined);
    const pass = React.useRef(0);
    const finished = React.useRef(false);
    const pending = React.useRef<(() => void) | null>(null);
    const timer = React.useRef<number | null>(null);
    const { speed, repeat, gap, skipGap } = mode;
    const firstRate = speed.mode === 'fixed' ? speed.rate : speed.rates[0];
    const passes = speed.mode === 'progressive' ? speed.rates.length
        : repeat.type === 'infinite' ? Infinity : repeat.times;

    /** 取消定时续播，同时撤销手动等待中的下一步。 */
    const cancelWait = React.useCallback(() => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = null;
        pending.current = null;
    }, []);

    /** 开始新的句子或模式，恢复初始倍速。 */
    const reset = React.useCallback(() => {
        cancelWait();
        pass.current = 0;
        finished.current = false;
        const video = videoRef.current;
        if (video && video.playbackRate !== firstRate) video.playbackRate = firstRate;
    }, [cancelWait, firstRate, videoRef]);

    React.useLayoutEffect(() => {
        reset();
        return cancelWait;
    }, [reset, cancelWait, mode]);

    /** 手动继续与定时继续走同一入口，每次等待最多消费一次。 */
    const resume = React.useCallback(() => {
        const action = pending.current;
        cancelWait();
        action?.();
    }, [cancelWait]);

    /** 首次查词决定是否循环；暂停时撤销定时续播，保留手动继续要执行的动作。 */
    const beginLookup = React.useCallback((index: number) => {
        const video = videoRef.current;
        if (dictionaryLine.current === undefined && (!video || video.paused)) {
            dictionaryLine.current = null;
            if (timer.current !== null) window.clearTimeout(timer.current);
            timer.current = null;
        }
        if (!video || dictionaryLine.current === null) return;
        const line = lines[index];
        dictionaryLine.current = line;
        jump(index, line.start);
    }, [jump, lines, videoRef]);

    /** 收起词卡只解除临时循环，不改动播放位置、训练遍数和倍速。 */
    const endLookup = React.useCallback(() => {
        dictionaryLine.current = undefined;
    }, []);

    /** 在播放器推进当前句之前执行句末动作，返回是否应暂缓字幕换句。 */
    const checkEnd = React.useCallback((): boolean => {
        const lookup = dictionaryLine.current;
        if (pending.current) return true;
        if (!lookup && (finished.current || (passes === 1 && gap.mode === 'off' && !skipGap))) return false;
        const video = videoRef.current;
        if (!video || video.seeking || (video.paused && !(lookup && video.ended))) return false;
        // 分片补齐可能改变下标，按原句时间定位，避免循环到邻句。
        const index = lookup && lines[indexRef.current]?.start !== lookup.start
            ? lines.findIndex(item => item.start === lookup.start) : indexRef.current;
        const line = lines[index];
        if (!line) return false;
        const next = lines[index + 1];
        const end = next ? Math.min(line.end, next.start) : Math.min(line.end, video.duration);
        if (video.currentTime < end - 0.025 || video.currentTime < line.start) return false;
        if (lookup) {
            const ended = video.ended;
            jump(index, line.start);
            if (ended) void video.play().catch(onResumeError);
            return true;
        }
        finished.current = true;
        const replay = pass.current + 1 < passes;

        /** 重播时更新递进倍速，最后一遍结束后按模式保留或跳过自然空隙。 */
        const advance = () => {
            if (replay) {
                pass.current += 1;
                finished.current = false;
                if (speed.mode === 'progressive') video.playbackRate = speed.rates[pass.current];
                jump(index, line.start);
            } else {
                if (speed.mode === 'progressive') video.playbackRate = firstRate;
                if (skipGap && next && next.start > video.currentTime) jump(index + 1, next.start);
            }
        };
        if (gap.mode === 'off') {
            advance();
            return video.seeking;
        }
        pending.current = advance;
        video.pause();
        if (gap.mode !== 'manual') {
            const seconds = gap.mode === 'fixed' ? gap.seconds : (line.end - line.start) * gap.ratio;
            timer.current = window.setTimeout(() => {
                timer.current = null;
                if (pending.current && video.isConnected && document.visibilityState === 'visible') {
                    void video.play().catch(onResumeError);
                }
            }, Math.min(30, Math.max(.5, seconds)) * 1000);
        }
        return true;
    }, [videoRef, indexRef, lines, jump, speed, firstRate, passes, skipGap, gap, onResumeError]);

    React.useEffect(() => {
        if (paused || !lines.length || (!dictionaryOpen && passes === 1 && gap.mode === 'off' && !skipGap)) return;
        let frame: number;
        /** 每帧只检查时间边界，正常播放不在这里更新界面。 */
        const tick = () => {
            checkEnd();
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [checkEnd, paused, dictionaryOpen, lines.length, passes, gap.mode, skipGap]);

    return { checkEnd, reset, resume, firstRate, beginLookup, endLookup };
}
